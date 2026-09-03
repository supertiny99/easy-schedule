import { resolve } from 'node:path';
import { resolveWorkspacePath } from './common.js';
import { createProjectService } from './modules/project-service.js';
import { createStaffGroupService } from './modules/staff-group-service.js';
import { createCalendarService } from './modules/calendar-service.js';
import { createScheduleFlowService } from './modules/schedule-flow-service.js';
import { createFeishuService } from './modules/feishu-service.js';
import { createBundleVersionService } from './modules/bundle-version-service.js';
import type {
  CreateProjectInput,
  DeleteRuleInput,
  DeleteRuleResult,
  DeleteScheduleOutputInput,
  DeleteScheduleOutputResult,
  DeleteSlotInput,
  DeleteSlotResult,
  DeleteTemplateInput,
  DeleteTemplateResult,
  DescribeMonthInput,
  DescribeMonthResult,
  ExportBundleInput,
  ExportBundleResult,
  ExportExcelInput,
  ExportExcelResult,
  ExportIcsInput,
  ExportIcsResult,
  FeishuConfigResult,
  FeishuDiagnosisResult,
  FeishuIntegrationOptions,
  FeishuStaffMatchesResult,
  FeishuSyncProgressPayload,
  GenerateScheduleInput,
  GenerateScheduleResult,
  ImportBundleInput,
  ImportBundleResult,
  ImportHolidayCalendarInput,
  ImportHolidayCalendarResult,
  ImportStaffNamesInput,
  ImportStaffNamesResult,
  InitFeishuBitableInput,
  InitFeishuBitableResult,
  InitializeProjectOptions,
  InitializeProjectResult,
  ParsedBundleSummary,
  PreviewHolidayCalendarInput,
  PreviewHolidayCalendarResult,
  PreviewScheduleInput,
  PreviewScheduleResult,
  ProjectFilePaths,
  ReadCalendarResult,
  ReadProjectResult,
  ReadScheduleResult,
  RemoveCalendarDateInput,
  RemoveCalendarDateResult,
  ScheduleOutputsResult,
  SetMonthArchivedInput,
  SetMonthArchivedResult,
  SkipAndShiftInput,
  SkipAndShiftResult,
  StaffListResult,
  SyncFeishuBitableInput,
  SyncFeishuBitableResult,
  SyncFeishuCalendarInput,
  SyncFeishuCalendarResult,
  SyncFeishuMetadataInput,
  SyncFeishuMetadataResult,
  SyncHolidayCalendarInput,
  SyncHolidayCalendarResult,
  UndoScheduleInput,
  UndoScheduleResult,
  UpdateFeishuConfigInput,
  UpsertCalendarDateInput,
  UpsertCalendarDateResult,
  UpsertGroupInput,
  UpsertGroupResult,
  UpsertRuleInput,
  UpsertRuleResult,
  UpsertSlotInput,
  UpsertSlotResult,
  UpsertStaffInput,
  UpsertStaffResult,
  UpsertTemplateInput,
  UpsertTemplateResult,
  ValidateProjectInput,
  SaveFeishuStaffMatchInput,
  SaveFeishuStaffMatchResult,
  WorkspaceSetup,
} from './types.js';

export {
  DEFAULT_CONFIG_PATH,
  DEFAULT_CALENDAR_PATH,
  DEFAULT_STATE_PATH,
  DEFAULT_ARCHIVES_PATH,
  DEFAULT_HISTORY_DIR,
  DEFAULT_EXPORT_DIR,
  DEFAULT_FEISHU_CONFIG_PATH,
  DEFAULT_FEISHU_STAFF_MAP_PATH,
  DEFAULT_FEISHU_SYNC_STATE_PATH,
  resolveWorkspacePath,
} from './common.js';

export {
  decodeBundlePayload,
  normalizeScheduleBundle,
  type NormalizedScheduleBundle,
} from './modules/bundle-version-service.js';

export {
  readFeishuConfig,
  writeFeishuConfig,
  type FeishuConfigFile,
} from './modules/feishu-service.js';

export {
  resolveInitialStateForMonth,
  cascadeRegenerateFutureMonths,
} from './modules/schedule-flow-service.js';

export interface ScheduleServices {
  readonly workspace: string;
  resolvePath(path: string): string;
  createProject(input: CreateProjectInput): Promise<{ dir: string; holidayYear: number }>;
  initializeProject(options?: InitializeProjectOptions): Promise<InitializeProjectResult>;
  inspectWorkspace(): Promise<WorkspaceSetup>;
  readProjectFiles(paths?: ProjectFilePaths): Promise<ReadProjectResult>;
  readSchedule(configPath?: string): Promise<ReadScheduleResult>;
  readCalendar(calendarPath?: string): Promise<ReadCalendarResult>;
  validateProject(input: ProjectFilePaths & { month: string }): Promise<{ month: string }>;
  listScheduleOutputs(dir?: string): Promise<ScheduleOutputsResult>;
  listStaff(configPath?: string): Promise<StaffListResult>;
  importStaffNames(input: ImportStaffNamesInput): Promise<ImportStaffNamesResult>;
  upsertStaff(input: UpsertStaffInput): Promise<UpsertStaffResult>;
  upsertGroup(input: UpsertGroupInput): Promise<UpsertGroupResult>;
  upsertTemplate(input: UpsertTemplateInput): Promise<UpsertTemplateResult>;
  deleteTemplate(input: DeleteTemplateInput): Promise<DeleteTemplateResult>;
  upsertSlot(input: UpsertSlotInput): Promise<UpsertSlotResult>;
  deleteSlot(input: DeleteSlotInput): Promise<DeleteSlotResult>;
  upsertRule(input: UpsertRuleInput): Promise<UpsertRuleResult>;
  deleteRule(input: DeleteRuleInput): Promise<DeleteRuleResult>;
  previewSchedule(input: PreviewScheduleInput): Promise<PreviewScheduleResult>;
  generateSchedule(input: GenerateScheduleInput): Promise<GenerateScheduleResult>;
  describeMonth(input: DescribeMonthInput): Promise<DescribeMonthResult>;
  skipAndShift(input: SkipAndShiftInput): Promise<SkipAndShiftResult>;
  undoSchedule(input: UndoScheduleInput): Promise<UndoScheduleResult>;
  setMonthArchived(input: SetMonthArchivedInput): Promise<SetMonthArchivedResult>;
  upsertCalendarDate(input: UpsertCalendarDateInput): Promise<UpsertCalendarDateResult>;
  removeCalendarDate(input: RemoveCalendarDateInput): Promise<RemoveCalendarDateResult>;
  syncHolidayCalendar(input?: SyncHolidayCalendarInput): Promise<SyncHolidayCalendarResult>;
  importHolidayCalendar(input: ImportHolidayCalendarInput): Promise<ImportHolidayCalendarResult>;
  previewHolidayCalendar(input: PreviewHolidayCalendarInput): Promise<PreviewHolidayCalendarResult>;
  getBuiltinHolidayYears(): Promise<{ years: number[] }>;
  deleteScheduleOutput(input: DeleteScheduleOutputInput): Promise<DeleteScheduleOutputResult>;
  exportExcel(input?: ExportExcelInput): Promise<ExportExcelResult>;
  exportIcs(input?: ExportIcsInput): Promise<ExportIcsResult>;
  syncFeishuCalendar(
    input?: SyncFeishuCalendarInput,
    onProgress?: (progress: FeishuSyncProgressPayload) => void,
  ): Promise<SyncFeishuCalendarResult>;
  syncFeishuBitable(input: SyncFeishuBitableInput): Promise<SyncFeishuBitableResult>;
  syncFeishuMetadata(input: SyncFeishuMetadataInput): Promise<SyncFeishuMetadataResult>;
  initFeishuBitable(input?: InitFeishuBitableInput): Promise<InitFeishuBitableResult>;
  listFeishuStaffMatches(): Promise<FeishuStaffMatchesResult>;
  saveFeishuStaffMatch(input: SaveFeishuStaffMatchInput): Promise<SaveFeishuStaffMatchResult>;
  readFeishuConfig(): Promise<FeishuConfigResult>;
  updateFeishuConfig(input: UpdateFeishuConfigInput): Promise<FeishuConfigResult>;
  diagnoseFeishu(): Promise<FeishuDiagnosisResult>;
  exportBundle(input?: ExportBundleInput): Promise<ExportBundleResult>;
  parseBundle(jsonContent: string | Record<string, unknown>): ParsedBundleSummary;
  importBundle(input: ImportBundleInput): Promise<ImportBundleResult>;
}

export function createScheduleServices(options: { workspace: string; feishu?: FeishuIntegrationOptions }): ScheduleServices {
  const workspace = resolve(options.workspace);

  const projectService = createProjectService(workspace);
  const staffGroupService = createStaffGroupService(workspace);
  const calendarService = createCalendarService(workspace);
  const scheduleFlowService = createScheduleFlowService(workspace);
  const feishuService = createFeishuService(workspace, options.feishu);
  const bundleVersionService = createBundleVersionService(workspace, options);

  return {
    workspace,
    resolvePath: (path: string) => resolveWorkspacePath(workspace, path),

    // Project Service
    createProject: projectService.createProject,
    initializeProject: projectService.initializeProject,
    inspectWorkspace: projectService.inspectWorkspace,
    readProjectFiles: projectService.readProjectFiles,
    readSchedule: projectService.readSchedule,
    readCalendar: projectService.readCalendar,
    validateProject: projectService.validateProject,
    listScheduleOutputs: projectService.listScheduleOutputs,
    deleteScheduleOutput: projectService.deleteScheduleOutput,

    // Staff & Group & Rule Service
    listStaff: staffGroupService.listStaff,
    importStaffNames: staffGroupService.importStaffNames,
    upsertStaff: staffGroupService.upsertStaff,
    upsertGroup: staffGroupService.upsertGroup,
    upsertTemplate: staffGroupService.upsertTemplate,
    deleteTemplate: staffGroupService.deleteTemplate,
    upsertSlot: staffGroupService.upsertSlot,
    deleteSlot: staffGroupService.deleteSlot,
    upsertRule: staffGroupService.upsertRule,
    deleteRule: staffGroupService.deleteRule,

    // Calendar Service
    upsertCalendarDate: calendarService.upsertCalendarDate,
    removeCalendarDate: calendarService.removeCalendarDate,
    syncHolidayCalendar: calendarService.syncHolidayCalendar,
    importHolidayCalendar: calendarService.importHolidayCalendar,
    previewHolidayCalendar: calendarService.previewHolidayCalendar,
    getBuiltinHolidayYears: calendarService.getBuiltinHolidayYears,

    // Schedule Flow Service
    previewSchedule: scheduleFlowService.previewSchedule,
    generateSchedule: scheduleFlowService.generateSchedule,
    describeMonth: scheduleFlowService.describeMonth,
    skipAndShift: scheduleFlowService.skipAndShift,
    undoSchedule: scheduleFlowService.undoSchedule,
    setMonthArchived: scheduleFlowService.setMonthArchived,
    exportExcel: scheduleFlowService.exportExcel,
    exportIcs: scheduleFlowService.exportIcs,

    // Feishu Service
    syncFeishuCalendar: feishuService.syncFeishuCalendar,
    syncFeishuBitable: feishuService.syncFeishuBitable,
    syncFeishuMetadata: feishuService.syncFeishuMetadata,
    initFeishuBitable: feishuService.initFeishuBitable,
    listFeishuStaffMatches: feishuService.listFeishuStaffMatches,
    saveFeishuStaffMatch: feishuService.saveFeishuStaffMatch,
    readFeishuConfig: feishuService.readFeishuConfig,
    updateFeishuConfig: feishuService.updateFeishuConfig,
    diagnoseFeishu: feishuService.diagnoseFeishu,

    // Bundle & Version Service
    exportBundle: bundleVersionService.exportBundle,
    parseBundle: bundleVersionService.parseBundle,
    importBundle: bundleVersionService.importBundle,
  };
}
