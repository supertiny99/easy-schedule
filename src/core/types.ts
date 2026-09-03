export type DayType = 'workday' | 'rest_day' | 'holiday';

export type Weekday =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export type RotationStrategy = 'rotation' | 'group_rotation';

export interface StaffConfig {
  name: string;
  active?: boolean;
}

export interface GroupConfig {
  members: string[];
}

export interface RuleCondition {
  day_types?: DayType[];
  weekdays?: Weekday[];
  /** 旧格式单值星期，仅读取兼容，新写入一律使用 weekdays */
  weekday?: Weekday;
  /** 旧格式布尔条件，仅读取兼容，新写入一律使用 day_types */
  rest_day?: boolean;
  holiday?: boolean;
  include_tags?: string[];
  exclude_tags?: string[];
}

export interface RuleConfig {
  /** 稳定唯一 key，创建后不变；轮转游标等状态以它为键 */
  id: string;
  /** 展示名称，可重复、可随时修改；缺省时界面回退显示 id */
  name?: string;
  when?: RuleCondition;
  group: string;
  count: number;
  /** 已废弃：历史上区分顺序/整组轮转，实际引擎从未区分，仅读取兼容 */
  strategy?: RotationStrategy;
}

export interface SlotConfig {
  name: string;
  rules: RuleConfig[];
}

export interface TemplateConfig {
  name: string;
  slots: SlotConfig[];
}

export interface ScheduleConfig {
  staff: Record<string, StaffConfig>;
  groups: Record<string, GroupConfig>;
  templates: Record<string, TemplateConfig>;
}

export interface CalendarDateConfig {
  day_type: DayType;
  tags: string[];
}

export interface CalendarConfig {
  year: number;
  dates: Record<string, CalendarDateConfig>;
}

export interface DayContext {
  date: string;
  weekday: Weekday;
  day_type: DayType;
  tags: string[];
}

export interface MatchedRule {
  templateKey: string;
  templateName: string;
  slotName: string;
  rule: RuleConfig;
}

export interface ConfigBundle {
  schedule: ScheduleConfig;
  calendar: CalendarConfig;
}

export interface LoadConfigOptions {
  configPath: string;
  calendarPath: string;
  month: string;
}

export interface RotationState {
  rotation: Record<string, number>;
}

export interface ScheduleAssignment {
  date: string;
  weekday: Weekday;
  day_type: DayType;
  tags: string[];
  template: string;
  slot: string;
  rule_id: string;
  rule_name?: string;
  group: string;
  staff_id: string;
  staff_name: string;
}

export interface GenerateScheduleOptions {
  month: string;
  schedule: ScheduleConfig;
  calendar: CalendarConfig;
  state: RotationState;
}

export interface GenerateScheduleResult {
  assignments: ScheduleAssignment[];
  nextState: RotationState;
  explanations: ScheduleExplanation[];
}

export interface ScheduleExplanation {
  date: string;
  template: string;
  slot: string;
  rule_id: string;
  rule_name?: string;
  group: string;
  start_cursor: number;
  next_cursor: number;
  selected_staff_ids: string[];
  skipped_staff_ids: string[];
}
