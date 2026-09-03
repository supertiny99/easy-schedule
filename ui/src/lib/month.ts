import { conditionMatchesDay } from '../../../src/core/rules.js';
import type { DayContext, DayType, RuleCondition, RuleConfig, ScheduleConfig, Weekday } from '../../../src/core/types.js';

export const weekdayOrder: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export interface MonthCell {
  day: DayContext | null;
  leading: boolean;
}

export function buildMonthGrid(days: DayContext[]): MonthCell[][] {
  if (days.length === 0) {
    return [];
  }

  const firstIndex = weekdayOrder.indexOf(days[0].weekday);
  const cells: MonthCell[] = [
    ...Array.from({ length: firstIndex }, () => ({ day: null, leading: true })),
    ...days.map((day) => ({ day, leading: false })),
  ];

  const weeks: MonthCell[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7));
  }

  const lastWeek = weeks.at(-1);
  if (lastWeek && lastWeek.length < 7) {
    lastWeek.push(...Array.from({ length: 7 - lastWeek.length }, () => ({ day: null, leading: true })));
  }

  return weeks;
}

export interface RuleSummary {
  templateKey: string;
  templateName: string;
  slotName: string;
  rule: RuleConfig;
}

export function collectRules(schedule: ScheduleConfig): RuleSummary[] {
  const summaries: RuleSummary[] = [];
  for (const [templateKey, template] of Object.entries(schedule.templates)) {
    for (const slot of template.slots) {
      for (const rule of slot.rules) {
        summaries.push({ templateKey, templateName: template.name, slotName: slot.name, rule });
      }
    }
  }

  return summaries;
}

export const weekdayLabels: Record<Weekday, string> = {
  monday: '一',
  tuesday: '二',
  wednesday: '三',
  thursday: '四',
  friday: '五',
  saturday: '六',
  sunday: '日',
};

export const dayTypeLabels: Record<DayType, string> = {
  workday: '工作日',
  rest_day: '休息日',
  holiday: '节假日',
};

export const holidayTagLabels: Record<string, string> = {
  spring_festival: '春节',
  national_day: '国庆',
  mid_autumn: '中秋',
  dragon_boat: '端午',
  labor_day: '劳动节',
  qingming: '清明',
  tomb_sweeping: '清明',
  new_year: '元旦',
  victory_day: '抗战胜利日',
  major_holiday: '重大节日',
  adjusted_workday: '调休',
};

/** 弹窗勾选用的节日标签选项 */
export const holidayTagOptions = [
  { value: 'spring_festival', label: holidayTagLabels.spring_festival },
  { value: 'national_day', label: holidayTagLabels.national_day },
  { value: 'labor_day', label: holidayTagLabels.labor_day },
  { value: 'mid_autumn', label: holidayTagLabels.mid_autumn },
  { value: 'dragon_boat', label: holidayTagLabels.dragon_boat },
  { value: 'qingming', label: holidayTagLabels.qingming },
  { value: 'new_year', label: holidayTagLabels.new_year },
];

export function getHolidayBadgeLabel(day: DayContext): string {
  for (const tag of day.tags) {
    if (tag !== 'adjusted_workday' && holidayTagLabels[tag]) {
      return holidayTagLabels[tag];
    }
  }
  if (day.tags.length > 0) {
    return holidayTagLabels[day.tags[0]] ?? day.tags[0];
  }
  return '休';
}

/** 弹窗勾选用的结构化条件：各数组为空表示该维度不限 */
export interface ConditionForm {
  dayTypes: DayType[];
  weekdays: Weekday[];
  includeTags: string[];
  excludeTags: string[];
}

export function emptyConditionForm(): ConditionForm {
  return { dayTypes: [], weekdays: [], includeTags: [], excludeTags: [] };
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/** 旧格式（weekday 单值、rest_day/holiday 布尔）归一化为 day_types/weekdays 集合 */
export function normalizeCondition(when?: RuleCondition): ConditionForm {
  const form = emptyConditionForm();
  if (!when) {
    return form;
  }

  const dayTypes = new Set(when.day_types ?? []);
  if (when.rest_day === true) {
    dayTypes.add('rest_day');
  }
  if (when.holiday === true) {
    dayTypes.add('holiday');
  }
  form.dayTypes = [...dayTypes];
  form.weekdays = when.weekdays?.length ? [...when.weekdays] : when.weekday ? [when.weekday] : [];
  form.includeTags = [...(when.include_tags ?? [])];
  form.excludeTags = [...(when.exclude_tags ?? [])];
  return form;
}

/** 勾选状态回写为存储格式；全部为空时不生成条件（不限，跟随模板） */
export function whenFromConditionForm(form: ConditionForm): RuleCondition | undefined {
  const when: RuleCondition = {};
  if (form.dayTypes.length > 0) {
    when.day_types = [...form.dayTypes];
  }
  if (form.weekdays.length > 0) {
    when.weekdays = [...form.weekdays];
  }
  if (form.includeTags.length > 0) {
    when.include_tags = [...form.includeTags];
  }
  if (form.excludeTags.length > 0) {
    when.exclude_tags = [...form.excludeTags];
  }
  return Object.keys(when).length > 0 ? when : undefined;
}

export function toggleConditionDayType(form: ConditionForm, dayType: DayType): ConditionForm {
  return { ...form, dayTypes: toggle(form.dayTypes, dayType) };
}

export function toggleConditionWeekday(form: ConditionForm, weekday: Weekday): ConditionForm {
  return { ...form, weekdays: toggle(form.weekdays, weekday) };
}

export function conditionFormsEqual(a: ConditionForm, b: ConditionForm): boolean {
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((value, index) => y[index] === value);
  return same(a.dayTypes, b.dayTypes) && same(a.weekdays, b.weekdays) && same(a.includeTags, b.includeTags) && same(a.excludeTags, b.excludeTags);
}

/** 条件的人话描述，例如「工作日 + 周六」「节假日（除 春节、国庆）」；空条件返回「不限」 */
export function formatConditionSummary(condition?: RuleCondition): string {
  const form = normalizeCondition(condition);
  const parts: string[] = [];
  if (form.dayTypes.length > 0) {
    parts.push(form.dayTypes.map((type) => dayTypeLabels[type] ?? type).join('、'));
  }
  if (form.weekdays.length > 0) {
    parts.push(form.weekdays.map((weekday) => `周${weekdayLabels[weekday]}`).join('、'));
  }
  if (form.includeTags.length > 0) {
    parts.push(`含 ${form.includeTags.map((tag) => holidayTagLabels[tag] ?? tag).join('、')}`);
  }
  if (form.excludeTags.length > 0) {
    parts.push(`除 ${form.excludeTags.map((tag) => holidayTagLabels[tag] ?? tag).join('、')} 外`);
  }
  return parts.length > 0 ? parts.join(' + ') : '不限';
}

export function describeRuleCondition(rule: RuleConfig): string {
  return formatConditionSummary(rule.when);
}

/** 统计某月满足条件的日期天数 */
export function countMatchingDays(days: DayContext[], ruleForm: ConditionForm): number {
  const ruleWhen = whenFromConditionForm(ruleForm);
  return days.filter((day) => !ruleWhen || conditionMatchesDay(ruleWhen, day)).length;
}

/** 汇总一组规则覆盖的日期类型，用于模板卡片徽章 */
export function summarizeTemplateDays(rules: Array<{ when?: RuleCondition }>): string {
  const dayTypes = new Set<DayType>();
  let unrestricted = false;
  for (const rule of rules) {
    const form = normalizeCondition(rule.when);
    if (form.dayTypes.length === 0) {
      unrestricted = true;
    }
    for (const dayType of form.dayTypes) {
      dayTypes.add(dayType);
    }
  }
  if (unrestricted || dayTypes.size === 0) {
    return '全部日期';
  }
  return [...dayTypes].map((type) => dayTypeLabels[type] ?? type).join('、');
}

export function parseNamesText(namesText: string): string[] {
  return [...new Set(namesText.split(/[\r\n,，、\s]+/).map((name) => name.trim()).filter(Boolean))];
}

export function monthValue(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function currentMonthOf(year: number): number {
  const now = new Date();
  return now.getFullYear() === year ? now.getMonth() + 1 : 1;
}
