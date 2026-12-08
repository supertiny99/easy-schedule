import type {
  DeleteRuleInput,

  DeleteSlotInput,
  DeleteTemplateInput,
  DescribeMonthResult,
  ExportBundleInput,
  ExportBundleResult,
  ExportIcsResult,
  FeishuStaffMatchesResult,
  ImportBundleInput,
  ImportBundleResult,
  ImportHolidayCalendarInput,
  ImportHolidayCalendarResult,
  ImportStaffNamesResult,
  ParsedBundleSummary,
  PreviewHolidayCalendarInput,
  PreviewHolidayCalendarResult,
  PreviewScheduleResult,
  RuleConditionPreset,
  SaveFeishuStaffMatchInput,
  SaveFeishuStaffMatchResult,
  ScheduleOutputsResult,
  StaffListResult,
  SyncFeishuCalendarResult,
  SyncHolidayCalendarInput,
  SyncHolidayCalendarResult,
  UpsertRuleInput,
  UpsertSlotInput,
  UpsertTemplateInput,
  WorkspaceSetup,
} from '../../src/services/types.js';

import type { CalendarConfig, DayType, ScheduleConfig } from '../../src/core/types.js';

export interface RecentWorkspace {
  path: string;
  name: string;
  openedAt: string;
}

export interface FeatureFlags {
  feishuEnabled: boolean;
  agentEnabled: boolean;
}

export interface ScheduleApiBridge {
  getDefaultWorkspaceDir(): Promise<string>;
  getAppVersion(): Promise<string>;
  selectDirectory(): Promise<string | null>;
  selectImportFile(): Promise<{ filePath: string; fileName: string; content: string } | null>;
  selectHolidayFile(): Promise<{ filePath: string; fileName: string; content: string } | null>;
  selectExportPath(defaultName?: string): Promise<string | null>;
  listRecentWorkspaces(): Promise<{ recentWorkspaces: RecentWorkspace[] }>;
  removeRecentWorkspace(path: string): Promise<{ recentWorkspaces: RecentWorkspace[] }>;
  getFeatureFlags(): Promise<FeatureFlags>;
  updateFeatureFlags(features: Partial<FeatureFlags>): Promise<FeatureFlags>;
  openWorkspace(path: string): Promise<WorkspaceSetup>;
  createWorkspace(parentDir: string, name: string): Promise<WorkspaceSetup>;
  importAsNewWorkspace(input: {
    parentDir: string;
    name: string;
    bundleData: string | Record<string, unknown>;
    restoreState?: boolean;
    restoreOutputs?: boolean;
  }): Promise<{ setup: WorkspaceSetup; importResult: ImportBundleResult }>;
  getWorkspaceStatus(): Promise<WorkspaceSetup>;
  initializeProject(holidayYear?: number): Promise<{ workspace: string; holidaySource: 'cached' | 'fetched' | 'empty' }>;
  readProjectFiles(): Promise<{ schedule: string; calendar: string }>;
  readSchedule(): Promise<{ schedule: ScheduleConfig }>;
  readCalendar(): Promise<{ calendar: CalendarConfig }>;
  validateProject(month: string): Promise<{ month: string }>;
  listScheduleOutputs(): Promise<ScheduleOutputsResult>;
  listStaff(): Promise<StaffListResult>;
  importStaffNames(namesText: string): Promise<ImportStaffNamesResult>;
  upsertStaff(input: { id?: string; name: string; active?: boolean }): Promise<{ staff: { id: string; name: string; active: boolean } }>;
  upsertGroup(input: { name: string; members: string[] }): Promise<{ name: string; members: string[] }>;
  upsertTemplate(input: Omit<UpsertTemplateInput, 'configPath'>): Promise<{ templateKey: string; name: string }>;
  deleteTemplate(input: Omit<DeleteTemplateInput, 'configPath'>): Promise<{ templateKey: string }>;
  upsertSlot(input: Omit<UpsertSlotInput, 'configPath'>): Promise<{ templateKey: string; slotName: string }>;
  deleteSlot(input: Omit<DeleteSlotInput, 'configPath'>): Promise<{ templateKey: string; slotName: string }>;
  upsertRule(input: Omit<UpsertRuleInput, 'configPath'>): Promise<{ ruleId: string }>;
  deleteRule(input: Omit<DeleteRuleInput, 'configPath'>): Promise<{ ruleId: string }>;
  describeMonth(month: string, preferArchive?: boolean): Promise<DescribeMonthResult>;
  skipAndShift(input: {
    month: string;
    date: string;
    slot: string;
    ruleId?: string;
    staffId: string;
  }): Promise<import('../../src/services/types.js').SkipAndShiftResult>;
  undoSchedule(input: { month: string }): Promise<import('../../src/services/types.js').UndoScheduleResult>;
  setMonthArchived(input: { month: string; archived: boolean }): Promise<import('../../src/services/types.js').SetMonthArchivedResult>;
  previewSchedule(month: string, format?: 'md' | 'csv' | 'json'): Promise<PreviewScheduleResult>;
  generateSchedule(month: string, format?: 'csv' | 'md' | 'json'): Promise<{ outPath: string; statePath: string; format: string; filledMonths?: string[] }>;
  upsertCalendarDate(input: { date: string; dayType: DayType; tags?: string[] }): Promise<{ date: string; dayType: DayType; tags: string[] }>;
  removeCalendarDate(date: string): Promise<{ date: string; revertedToInference: boolean }>;
  syncHolidayCalendar(input?: SyncHolidayCalendarInput): Promise<SyncHolidayCalendarResult>;
  importHolidayCalendar(input: ImportHolidayCalendarInput): Promise<ImportHolidayCalendarResult>;
  previewHolidayCalendar(input: PreviewHolidayCalendarInput): Promise<PreviewHolidayCalendarResult>;
  getBuiltinHolidayYears(): Promise<{ years: number[] }>;
  deleteScheduleOutput(input: { path?: string; month?: string }): Promise<{ deletedCount: number; files: string[]; cascadedMonths: string[] }>;
  exportExcel(input?: { month?: string; year?: number; outPath?: string; organizationName?: string }): Promise<{
    outPath: string;
    month?: string;
    year?: number;
    rowCount: number;
  }>;
  exportIcs(input?: { month?: string; staffName?: string }): Promise<ExportIcsResult>;
  syncFeishu(input?: { month?: string }): Promise<SyncFeishuCalendarResult>;
  syncFeishuBitable?(input: import('../../src/services/types.js').SyncFeishuBitableInput): Promise<import('../../src/services/types.js').SyncFeishuBitableResult>;
  syncFeishuMetadata?(input: import('../../src/services/types.js').SyncFeishuMetadataInput): Promise<import('../../src/services/types.js').SyncFeishuMetadataResult>;
  initFeishuBitable?(input?: import('../../src/services/types.js').InitFeishuBitableInput): Promise<import('../../src/services/types.js').InitFeishuBitableResult>;
  onFeishuSyncProgress?(callback: (progress: import('../../src/services/types.js').FeishuSyncProgressPayload) => void): () => void;
  feishuStaffMatches(): Promise<FeishuStaffMatchesResult>;
  saveFeishuStaffMatch(input: SaveFeishuStaffMatchInput): Promise<SaveFeishuStaffMatchResult>;
  getFeishuConfig(): Promise<{ appId: string; hasSecret: boolean }>;
  updateFeishuConfig(input: { appId?: string; appSecret?: string }): Promise<{ ok: boolean }>;
  testFeishuConnection(input?: { appId?: string; appSecret?: string }): Promise<{ ok: boolean }>;
  diagnoseFeishu(input?: { appId?: string; appSecret?: string }): Promise<import('../../src/services/types.js').FeishuDiagnosisResult>;
  exportBundle(input?: ExportBundleInput & { targetFilePath?: string }): Promise<ExportBundleResult & { savedFilePath?: string }>;
  parseBundle(jsonContent: string | Record<string, unknown>): Promise<ParsedBundleSummary>;
  importBundle(input: ImportBundleInput): Promise<ImportBundleResult>;
  agentSendMessage(message: string, mode?: 'readonly' | 'edit'): Promise<{
    text: string;
    previewMonth?: string;
    action?: {
      type: 'generate_schedule';
      month: string;
      outPath: string;
      statePath: string;
      fullPreview: string;
    };
  }>;
  agentConfirmAction(action: { type: 'generate_schedule'; month: string; outPath: string; statePath: string }): Promise<{
    text: string;
    outPath: string;
    statePath: string;
  }>;
  agentResetSession(): Promise<{ ok: boolean }>;
  getAgentConfig(): Promise<{ useLlm: boolean; mode?: 'readonly' | 'edit'; provider: string; model: string; baseUrl?: string; hasApiKey: boolean }>;
  updateAgentConfig(config: { useLlm?: boolean; mode?: 'readonly' | 'edit'; provider?: string; model?: string; baseUrl?: string; apiKey?: string }): Promise<{ ok: boolean }>;
  revealPath(relativePath: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  onWorkspaceChanged(callback: (payload: { files: string[] }) => void): () => void;
}

declare global {
  interface Window {
    scheduleApi?: ScheduleApiBridge;
  }
}

export function getApi(): ScheduleApiBridge {
  if (!window.scheduleApi) {
    throw new Error('桌面 API 不可用：请在 Easy Schedule 桌面应用中打开本页面。');
  }

  return window.scheduleApi;
}

export type { RuleConditionPreset };
