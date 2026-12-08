import { contextBridge, ipcRenderer } from 'electron';

interface IpcResult<T> {
  ok: boolean;
  data?: T;
  error?: { message: string; name: string };
}

async function invoke<T>(channel: string, arg?: unknown): Promise<T> {
  const payload = arg !== undefined ? JSON.parse(JSON.stringify(arg)) : undefined;
  const result = (await ipcRenderer.invoke(channel, payload)) as IpcResult<T>;
  if (result && result.ok) {
    return result.data as T;
  }

  const message = result?.error?.message ?? '调用失败';
  throw new Error(message);
}

const api = {
  getDefaultWorkspaceDir: () => invoke<string>('app:defaultWorkspaceDir'),
  getAppVersion: () => invoke<string>('app:version'),
  selectDirectory: () => invoke<string | null>('app:selectDirectory'),
  selectImportFile: () => invoke<{ filePath: string; fileName: string; content: string } | null>('app:selectImportFile'),
  selectHolidayFile: () => invoke<{ filePath: string; fileName: string; content: string } | null>('app:selectHolidayFile'),
  selectExportPath: (defaultName?: string) => invoke<string | null>('app:selectExportPath', { defaultName }),
  listRecentWorkspaces: () => invoke('app:recents'),
  removeRecentWorkspace: (path: string) => invoke('app:removeRecent', { path }),
  getFeatureFlags: () => invoke<{ feishuEnabled: boolean; agentEnabled: boolean }>('features:get'),
  updateFeatureFlags: (features: { feishuEnabled?: boolean; agentEnabled?: boolean }) =>
    invoke<{ feishuEnabled: boolean; agentEnabled: boolean }>('features:update', features),

  openWorkspace: (path: string) => invoke('workspace:open', { path }),
  createWorkspace: (parentDir: string, name: string) => invoke('workspace:create', { parentDir, name }),
  importAsNewWorkspace: (input: {
    parentDir: string;
    name: string;
    bundleData: string | Record<string, unknown>;
    restoreState?: boolean;
    restoreOutputs?: boolean;
  }) =>
    invoke<{ setup: import('../services/types.js').WorkspaceSetup; importResult: import('../services/types.js').ImportBundleResult }>(
      'workspace:importAsNew',
      input,
    ),
  getWorkspaceStatus: () => invoke('workspace:status'),

  initializeProject: (holidayYear?: number) => invoke('svc:initializeProject', { holidayYear }),
  readProjectFiles: () => invoke('svc:readProjectFiles'),
  readSchedule: () => invoke('svc:readSchedule'),
  readCalendar: () => invoke('svc:readCalendar'),
  validateProject: (month: string) => invoke('svc:validateProject', { month }),
  listScheduleOutputs: () => invoke('svc:listScheduleOutputs'),
  listStaff: () => invoke('svc:listStaff'),
  importStaffNames: (namesText: string) => invoke('svc:importStaffNames', { namesText }),
  upsertStaff: (input: { id?: string; name: string; active?: boolean }) => invoke('svc:upsertStaff', input),
  upsertGroup: (input: { name: string; members: string[] }) => invoke('svc:upsertGroup', input),
  upsertTemplate: (input: { templateKey?: string; name: string }) => invoke('svc:upsertTemplate', input),
  deleteTemplate: (input: { templateKey: string }) => invoke('svc:deleteTemplate', input),
  upsertSlot: (input: { templateKey: string; slotName: string; originalSlotName?: string }) => invoke('svc:upsertSlot', input),
  deleteSlot: (input: { templateKey: string; slotName: string }) => invoke('svc:deleteSlot', input),
  upsertRule: (input: Record<string, unknown>) => invoke('svc:upsertRule', input),
  deleteRule: (input: { templateKey?: string; template?: string; slot: string; ruleId: string }) => invoke('svc:deleteRule', input),
  describeMonth: (month: string, preferArchive?: boolean) => invoke('svc:describeMonth', { month, preferArchive }),
  skipAndShift: (input: { month: string; date: string; slot: string; ruleId?: string; staffId: string }) =>
    invoke('svc:skipAndShift', input),
  undoSchedule: (input: { month: string }) =>
    invoke('svc:undoSchedule', input),
  setMonthArchived: (input: { month: string; archived: boolean }) =>
    invoke('svc:setMonthArchived', input),
  previewSchedule: (month: string, format?: 'md' | 'csv' | 'json') => invoke('svc:previewSchedule', { month, format }),
  generateSchedule: (month: string, format?: 'csv' | 'md' | 'json') => invoke('svc:generateSchedule', { month, format }),
  upsertCalendarDate: (input: { date: string; dayType: string; tags?: string[] }) => invoke('svc:upsertCalendarDate', input),
  removeCalendarDate: (date: string) => invoke('svc:removeCalendarDate', { date }),
  syncHolidayCalendar: (input?: import('../services/types.js').SyncHolidayCalendarInput) =>
    invoke<import('../services/types.js').SyncHolidayCalendarResult>('svc:syncHolidayCalendar', input ?? {}),
  importHolidayCalendar: (input: import('../services/types.js').ImportHolidayCalendarInput) =>
    invoke<import('../services/types.js').ImportHolidayCalendarResult>('svc:importHolidayCalendar', input),
  previewHolidayCalendar: (input: import('../services/types.js').PreviewHolidayCalendarInput) =>
    invoke<import('../services/types.js').PreviewHolidayCalendarResult>('svc:previewHolidayCalendar', input),
  getBuiltinHolidayYears: () => invoke<{ years: number[] }>('svc:getBuiltinHolidayYears'),
  deleteScheduleOutput: (input: { path?: string; month?: string }) => invoke('svc:deleteScheduleOutput', input),
  exportExcel: (input?: { month?: string; year?: number; outPath?: string; organizationName?: string }) =>
    invoke<{ outPath: string; month?: string; year?: number; rowCount: number }>('svc:exportExcel', input ?? {}),
  exportIcs: (input?: { month?: string; staffName?: string }) =>
    invoke<{ outPath: string; month: string; staffName?: string; eventCount: number }>('svc:exportIcs', input ?? {}),
  syncFeishu: (input?: { month?: string }) => invoke('svc:syncFeishu', input ?? {}),
  syncFeishuBitable: (input: import('../services/types.js').SyncFeishuBitableInput) =>
    invoke<import('../services/types.js').SyncFeishuBitableResult>('svc:syncFeishuBitable', input),
  syncFeishuMetadata: (input: import('../services/types.js').SyncFeishuMetadataInput) =>
    invoke<import('../services/types.js').SyncFeishuMetadataResult>('svc:syncFeishuMetadata', input),
  initFeishuBitable: (input?: import('../services/types.js').InitFeishuBitableInput) =>
    invoke<import('../services/types.js').InitFeishuBitableResult>('svc:initFeishuBitable', input ?? {}),
  onFeishuSyncProgress: (callback: (progress: import('../services/types.js').FeishuSyncProgressPayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: import('../services/types.js').FeishuSyncProgressPayload) => callback(payload);
    ipcRenderer.on('feishu:syncProgress', handler);
    return () => ipcRenderer.removeListener('feishu:syncProgress', handler);
  },
  feishuStaffMatches: () => invoke('svc:feishuStaffMatches'),
  saveFeishuStaffMatch: (input: { staffId: string; openId: string | null; feishuName?: string }) =>
    invoke('svc:saveFeishuStaffMatch', input),

  getFeishuConfig: () => invoke<{ appId: string; hasSecret: boolean }>('feishu:getConfig'),
  updateFeishuConfig: (input: { appId?: string; appSecret?: string }) => invoke<{ ok: boolean }>('feishu:updateConfig', input),
  testFeishuConnection: (input?: { appId?: string; appSecret?: string }) => invoke<{ ok: boolean }>('feishu:testConnection', input ?? {}),
  diagnoseFeishu: (input?: { appId?: string; appSecret?: string }) =>
    invoke<import('../services/types.js').FeishuDiagnosisResult>('feishu:diagnose', input ?? {}),

  exportBundle: (input?: import('../services/types.js').ExportBundleInput & { targetFilePath?: string }) =>
    invoke<import('../services/types.js').ExportBundleResult & { savedFilePath?: string }>('svc:exportBundle', input),
  parseBundle: (jsonContent: string | Record<string, unknown>) =>
    invoke<import('../services/types.js').ParsedBundleSummary>('svc:parseBundle', jsonContent),
  importBundle: (input: import('../services/types.js').ImportBundleInput) =>
    invoke<import('../services/types.js').ImportBundleResult>('svc:importBundle', input),


  agentSendMessage: (message: string, mode?: 'readonly' | 'edit') =>
    invoke<{
      text: string;
      previewMonth?: string;
      action?: {
        type: 'generate_schedule';
        month: string;
        outPath: string;
        statePath: string;
        fullPreview: string;
      };
    }>('agent:sendMessage', { message, mode }),
  agentConfirmAction: (action: { type: 'generate_schedule'; month: string; outPath: string; statePath: string }) =>
    invoke<{ text: string; outPath: string; statePath: string }>('agent:confirmAction', { action }),
  agentResetSession: () => invoke<{ ok: boolean }>('agent:resetSession'),
  getAgentConfig: () => invoke<{ useLlm: boolean; mode?: 'readonly' | 'edit'; provider: string; model: string; baseUrl?: string; hasApiKey: boolean }>('agent:getConfig'),
  updateAgentConfig: (config: { useLlm?: boolean; mode?: 'readonly' | 'edit'; provider?: string; model?: string; baseUrl?: string; apiKey?: string }) =>
    invoke<{ ok: boolean }>('agent:updateConfig', config),

  revealPath: (relativePath: string) => invoke('shell:revealPath', { relativePath }),
  openExternal: (url: string) => invoke('shell:openExternal', { url }),

  onWorkspaceChanged(callback: (payload: { files: string[] }) => void): () => void {
    const listener = (_event: unknown, payload: { files: string[] }) => callback(payload);
    ipcRenderer.on('workspace:changed', listener);
    return () => ipcRenderer.removeListener('workspace:changed', listener);
  },
};

contextBridge.exposeInMainWorld('scheduleApi', api);

export type ScheduleApi = typeof api;
