import type { CalendarConfig, DayContext, DayType, RotationState, RuleCondition, ScheduleAssignment, ScheduleConfig, ScheduleExplanation, Weekday } from '../core/types.js';
import type { FeishuClientLike } from '../core/feishu-client.js';
import type { FeishuUserSummary } from '../core/feishu.js';

export type RuleConditionPreset =
  | 'workday'
  | 'rest_day'
  | 'saturday_rest_day'
  | 'sunday_rest_day'
  | 'ordinary_holiday'
  | 'major_holiday'
  | 'custom';

/** 结构化日期条件：各数组为空表示该维度不限 */
export interface RuleConditionDraft {
  dayTypes: DayType[];
  weekdays: Weekday[];
  includeTags: string[];
  excludeTags: string[];
}

export type WorkspaceSetupStatus = 'missing_project' | 'missing_staff' | 'missing_groups' | 'missing_rules' | 'ready';

export interface WorkspaceSetup {
  status: WorkspaceSetupStatus;
  workspace: string;
  missingFiles: string[];
}

export interface ProjectFilePaths {
  configPath?: string;
  calendarPath?: string;
}

export interface InitializeProjectOptions {
  holidayYear?: number;
  fetchHolidayCalendar?: (year: number) => Promise<CalendarConfig>;
}

export interface InitializeProjectResult {
  workspace: string;
  holidaySource: 'cached' | 'fetched' | 'empty';
}

export interface CreateProjectInput {
  dir: string;
  holidayYear?: number;
}

export interface StaffSummary {
  id: string;
  name: string;
  active: boolean;
}

export interface GroupSummary {
  name: string;
  members: StaffSummary[];
}

export interface StaffListResult {
  staff: StaffSummary[];
  groups: GroupSummary[];
}

export interface ImportStaffNamesInput {
  namesText: string;
  configPath?: string;
}

export interface ImportStaffNamesResult {
  created: Array<{ id: string; name: string }>;
}

export interface UpsertStaffInput {
  name: string;
  id?: string;
  active?: boolean;
  configPath?: string;
}

export interface UpsertStaffResult {
  staff: StaffSummary;
}

export interface UpsertGroupInput {
  name: string;
  members: string[];
  configPath?: string;
}

export interface UpsertGroupResult {
  name: string;
  members: string[];
}

export interface UpsertTemplateInput {
  templateKey?: string;
  name: string;
  configPath?: string;
}

export interface UpsertTemplateResult {
  templateKey: string;
  name: string;
}

export interface DeleteTemplateInput {
  templateKey: string;
  configPath?: string;
}

export interface DeleteTemplateResult {
  templateKey: string;
}

export interface UpsertSlotInput {
  templateKey: string;
  slotName: string;
  originalSlotName?: string;
  configPath?: string;
}

export interface UpsertSlotResult {
  templateKey: string;
  slotName: string;
}

export interface DeleteSlotInput {
  templateKey: string;
  slotName: string;
  configPath?: string;
}

export interface DeleteSlotResult {
  templateKey: string;
  slotName: string;
}

export interface UpsertRuleInput {
  templateKey?: string;
  template: string;
  slot: string;
  /** 稳定唯一 key；仅新建时可指定，缺省自动生成。编辑时通过 originalRuleId 定位，此字段被忽略，id 保持不变 */
  ruleId?: string;
  /** 编辑时定位已有规则 */
  originalRuleId?: string;
  /** 展示名称，可重复，仅用于界面显示与导出 */
  name?: string;
  condition: RuleConditionPreset | RuleConditionDraft;
  group: string;
  count: number;
  configPath?: string;
}

export interface UpsertRuleResult {
  ruleId: string;
  name?: string;
}

export interface DeleteRuleInput {
  templateKey?: string;
  template?: string;
  slot: string;
  ruleId: string;
  configPath?: string;
}

export interface DeleteRuleResult {
  ruleId: string;
}

export interface ValidateProjectInput extends ProjectFilePaths {
  month: string;
}

export interface ValidateProjectResult {
  month: string;
}

export interface ReadProjectResult {
  schedule: string;
  calendar: string;
}

export interface ScheduleOutputFile {
  path: string;
  month: string;
  format: string;
  size: number;
  updatedAt: string;
}

export interface ScheduleOutputsResult {
  latestMonth?: string;
  schedules: ScheduleOutputFile[];
  state:
    | { exists: true; path: string; size: number; updatedAt: string }
    | { exists: false; path: string };
}

export interface DeleteScheduleOutputInput {
  path?: string;
  month?: string;
}

export interface DeleteScheduleOutputResult {
  deletedCount: number;
  files: string[];
  /** 删除月份归档后按新轮次级联重排的后续月份 */
  cascadedMonths: string[];
}

export interface PreviewScheduleInput extends ProjectFilePaths {
  month: string;
  statePath?: string;
  format?: 'md' | 'csv' | 'json';
}

export interface PreviewScheduleResult {
  format: 'md' | 'csv' | 'json';
  content: string;
  assignments: ScheduleAssignment[];
  nextState: { rotation: Record<string, number> };
  explanations: ScheduleExplanation[];
}

export interface GenerateScheduleInput extends ProjectFilePaths {
  month: string;
  outPath?: string;
  statePath?: string;
  format?: 'csv' | 'md' | 'json';
  cleanFuture?: boolean;
}

export interface GenerateScheduleResult {
  outPath: string;
  statePath: string;
  format: 'csv' | 'md' | 'json';
  cleanedFutureMonths?: string[];
  /** 跨月生成时自动补齐落盘的中间未生成月份（升序），保证轮转链无空洞 */
  filledMonths?: string[];
}

export interface DescribeMonthInput extends ProjectFilePaths {
  month: string;
  preferArchive?: boolean;
}

export type ScheduleMonthStatus = 'draft' | 'scheduled' | 'archived';

export interface SkipAndShiftInput extends ProjectFilePaths {
  month: string;
  date: string;
  slot: string;
  ruleId?: string;
  staffId: string;
  statePath?: string;
  cascade?: boolean;
}

export interface SkipAndShiftResult {
  month: string;
  skippedDate: string;
  slot: string;
  skippedStaffId: string;
  skippedStaffName: string;
  nextDutyDate?: string;
  updatedAssignmentsCount: number;
  cascadedMonths?: string[];
}

export interface SetMonthArchivedInput {
  month: string;
  archived: boolean;
}

export interface SetMonthArchivedResult {
  month: string;
  archived: boolean;
}

export interface UndoScheduleInput extends ProjectFilePaths {
  month: string;
  statePath?: string;
}

export interface UndoScheduleResult {
  month: string;
  restoredDescription: string;
  canUndo: boolean;
  cascadedRestoredMonths?: string[];
}

export interface DescribeMonthResult {
  month: string;
  calendarYear: number;
  days: DayContext[];
  assignments: ScheduleAssignment[];
  explanations: ScheduleExplanation[];
  status: ScheduleMonthStatus;
  isScheduled: boolean;
  isArchived: boolean;
  canUndo: boolean;
  /** 已生成月份中，排班记录的 day_type 与当前日历不一致的日期（如节假日订正为调休补班日后） */
  staleDates?: string[];
  archivedAt?: string;
  archivePath?: string;
}

export interface UpsertCalendarDateInput {
  date: string;
  dayType: DayType;
  tags?: string[];
  calendarPath?: string;
}

export interface UpsertCalendarDateResult {
  date: string;
  dayType: DayType;
  tags: string[];
  /** 因日历变更自动重排的月份（含级联） */
  healedMonths?: string[];
}

export interface RemoveCalendarDateInput {
  date: string;
  calendarPath?: string;
}

export interface RemoveCalendarDateResult {
  date: string;
  revertedToInference: boolean;
  /** 因日历变更自动重排的月份（含级联） */
  healedMonths?: string[];
}

export interface ReadCalendarResult {
  calendar: CalendarConfig;
}

export type { HolidayCalendarDiff, HolidayCalendarDiffItem } from '../core/holidays.js';

export interface PreviewHolidayCalendarInput {
  content?: string;
  year?: number;
  provider?: string;
  sourceUrl?: string;
  sourceName?: string;
  calendarPath?: string;
}

export interface PreviewHolidayCalendarResult {
  year: number;
  calendar: CalendarConfig;
  holidayDaysCount: number;
  adjustedWorkdaysCount: number;
  sourceName: string;
  diff: import('../core/holidays.js').HolidayCalendarDiff;
  currentYear?: number;
  sampleDates: Array<{ date: string; day_type: string; tags: string[] }>;
}

export interface SyncHolidayCalendarInput {
  year?: number;
  provider?: string;
  sourceUrl?: string;
  calendarPath?: string;
  dryRun?: boolean;
  createBackup?: boolean;
}

export interface SyncHolidayCalendarResult {
  year: number;
  calendar: CalendarConfig;
  provider: string;
  sourceUrl: string;
  holidayDaysCount: number;
  adjustedWorkdaysCount: number;
  calendarPath: string;
  backupPath?: string;
  /** 因日历变更自动重排的月份（含级联） */
  healedMonths?: string[];
}

export interface ImportHolidayCalendarInput {
  content: string;
  year?: number;
  calendarPath?: string;
  sourceName?: string;
  dryRun?: boolean;
  createBackup?: boolean;
}

export interface ImportHolidayCalendarResult {
  year: number;
  calendar: CalendarConfig;
  holidayDaysCount: number;
  adjustedWorkdaysCount: number;
  calendarPath: string;
  sourceName: string;
  backupPath?: string;
  /** 因日历变更自动重排的月份（含级联） */
  healedMonths?: string[];
}

export interface ReadScheduleResult {
  schedule: ScheduleConfig;
}

export interface ExportExcelInput {
  month?: string;
  year?: number;
  outPath?: string;
  configPath?: string;
  calendarPath?: string;
  organizationName?: string;
}

export interface ExportExcelResult {
  outPath: string;
  month?: string;
  year?: number;
  rowCount: number;
}

export interface ExportIcsInput {
  month?: string;
  staffName?: string;
  outPath?: string;
  configPath?: string;
  calendarPath?: string;
}

export interface ExportIcsResult {
  outPath: string;
  month: string;
  staffName?: string;
  eventCount: number;
}

export interface FeishuCredentials {
  appId: string;
  appSecret: string;
}

export interface FeishuIntegrationOptions {
  getCredentials?: () => Promise<FeishuCredentials | undefined>;
  createClient?: (credentials: FeishuCredentials) => FeishuClientLike;
}

export interface SyncFeishuCalendarInput extends ProjectFilePaths {
  month?: string;
}

export interface FeishuUnmatchedStaff {
  staffId: string;
  staffName: string;
  reason: 'ambiguous' | 'not_found';
  candidates: FeishuUserSummary[];
}

export interface FeishuMatchedStaff {
  staffId: string;
  staffName: string;
  feishuName: string;
}

export interface FeishuSyncProgressPayload {
  month: string;
  stage: 'auth' | 'directory' | 'calendar' | 'cleanup' | 'creating' | 'done' | 'error';
  current: number;
  total: number;
  message: string;
}

export interface SyncFeishuCalendarResult {
  status: 'synced';
  month: string;
  calendarId: string;
  syncedCalendars: Array<{ template: string; calendarId: string; count: number }>;
  eventCount: number;
  createdCount: number;
  deletedCount: number;
  deleteFailures: number;
  attendeeFailures: number;
  createFailures: Array<{ date: string; staffName: string; message: string }>;
  autoMatched: FeishuMatchedStaff[];
  unmatchedStaff: FeishuUnmatchedStaff[];
  personalInvitedCount: number;
  syncedAt: string;
}

export interface FeishuStaffMatchView {
  staffId: string;
  staffName: string;
  active: boolean;
  openId?: string;
  feishuName?: string;
}

export interface FeishuStaffMatchesResult {
  staff: FeishuStaffMatchView[];
  candidates: Array<{ staffId: string; staffName: string; candidates: FeishuUserSummary[] }>;
  allFeishuUsers: FeishuUserSummary[];
}

export interface SaveFeishuStaffMatchInput {
  staffId: string;
  openId: string | null;
  feishuName?: string;
}

export interface SaveFeishuStaffMatchResult {
  staffId: string;
  openId: string | null;
}

export interface FeishuConfigResult {
  appId?: string;
  hasSecret: boolean;
}

export interface UpdateFeishuConfigInput {
  appId?: string;
  appSecret?: string;
}

export interface FeishuDiagnosisStep {
  name: string;
  status: 'ok' | 'fail' | 'warn';
  message: string;
  raw?: unknown;
}

export interface FeishuDiagnosisResult {
  ok: boolean;
  steps: FeishuDiagnosisStep[];
  usersFound: number;
  userSamples?: string[];
  error?: string;
}

export interface SyncFeishuBitableInput extends ProjectFilePaths {
  month?: string;
  appToken: string;
  tableId: string;
  mode?: 'replace' | 'append';
}

export interface SyncFeishuBitableResult {
  status: 'synced';
  month: string;
  appToken: string;
  tableId: string;
  syncedCount: number;
  deletedCount: number;
  syncedAt: string;
}

export interface SyncFeishuMetadataInput extends ProjectFilePaths {
  appToken: string;
  staffTableId?: string;
  groupTableId?: string;
  ruleTableId?: string;
  mode?: 'replace' | 'append';
}

export interface SyncFeishuMetadataResult {
  status: 'synced';
  appToken: string;
  syncedStaff: number;
  syncedGroups: number;
  syncedRules: number;
  syncedAt: string;
}

export interface InitFeishuBitableInput {
  name?: string;
  folderToken?: string;
}

export interface InitFeishuBitableResult {
  status: 'initialized';
  appToken: string;
  url?: string;
  scheduleTableId: string;
  staffTableId: string;
  groupTableId: string;
  ruleTableId: string;
  syncedStaff: number;
  syncedGroups: number;
  syncedRules: number;
}

export type BundleScope = 'full' | 'template_only';

export interface WorkspaceBundleFeishuEventEntry {
  calendarId: string;
  template: string;
  eventId: string;
  date: string;
  staffId: string;
  staffName: string;
}

/** 备份包中携带的飞书集成配置（凭证 + 人员绑定 + 日历同步状态） */
export interface WorkspaceBundleFeishu {
  appId?: string;
  appSecret?: string;
  staffMappings?: Record<string, { openId: string; name: string; matchedAt: string }>;
  syncState?: {
    calendarId?: string;
    calendars?: Record<string, { calendarId: string; name: string }>;
    months?: Record<string, { syncedAt: string; events: WorkspaceBundleFeishuEventEntry[] }>;
  };
}

export interface WorkspaceBundle {
  version: '2.0.0';
  generator: 'easy-schedule';
  exportedAt: string;
  scope: BundleScope;
  projectName?: string;
  schedule: ScheduleConfig;
  calendar?: CalendarConfig;
  state?: RotationState;
  outputs?: Array<{ name: string; content: string }>;
  feishu?: WorkspaceBundleFeishu;
}

export interface ExportBundleInput extends ProjectFilePaths {
  scope?: BundleScope;
  includeStaff?: boolean;
  includeOutputs?: boolean;
  includeFeishu?: boolean;
  projectName?: string;
}

export interface ExportBundleResult {
  bundle: WorkspaceBundle;
  json: string;
  suggestedFileName: string;
  summary: {
    staffCount: number;
    groupCount: number;
    templateCount: number;
    ruleCount: number;
    hasCalendar: boolean;
    hasState: boolean;
    outputCount: number;
    hasFeishu: boolean;
  };
}

export interface ParsedBundleSummary {
  version: string;
  scope: BundleScope;
  format: 'native' | 'legacy_json';
  projectName?: string;
  staffCount: number;
  groupCount: number;
  templateCount: number;
  ruleCount: number;
  calendarYear?: number;
  hasState: boolean;
  outputCount: number;
  hasFeishu?: boolean;
  months?: string[];
  scheduleRecordsCount?: number;
}

export interface ImportBundleInput extends ProjectFilePaths {
  bundleData: WorkspaceBundle | Record<string, unknown>;
  targetWorkspace?: string;
  createBackup?: boolean;
  overrideCalendar?: boolean;
  restoreState?: boolean;
  restoreOutputs?: boolean;
  restoreFeishu?: boolean;
}

export interface ImportBundleResult {
  status: 'imported';
  workspace: string;
  backupPath?: string;
  summary: {
    staffCount: number;
    groupCount: number;
    templateCount: number;
    ruleCount: number;
    calendarYear?: number;
    restoredState: boolean;
    restoredOutputsCount: number;
    restoredFeishu: boolean;
  };
}
