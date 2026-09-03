import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { UserError } from './errors.js';
import { getBuiltinOfflineHolidayCalendar } from './offline-holidays.js';
import type { CalendarConfig, ConfigBundle, LoadConfigOptions, ScheduleConfig } from './types.js';

const dayTypeSchema = z.enum(['workday', 'rest_day', 'holiday']);
const weekdaySchema = z.enum([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);
const strategySchema = z.enum(['rotation', 'group_rotation']);
const nonEmptyStringSchema = z.string().min(1);

const conditionSchema = z.object({
  day_types: z.array(dayTypeSchema).optional(),
  weekdays: z.array(weekdaySchema).optional(),
  /** 旧格式字段，仅读取兼容 */
  rest_day: z.boolean().optional(),
  holiday: z.boolean().optional(),
  weekday: weekdaySchema.optional(),
  include_tags: z.array(nonEmptyStringSchema).optional(),
  exclude_tags: z.array(nonEmptyStringSchema).optional(),
});

const ruleSchema = z.object({
  id: nonEmptyStringSchema,
  name: nonEmptyStringSchema.optional(),
  when: conditionSchema.optional(),
  group: nonEmptyStringSchema,
  count: z.number().int().positive(),
  /** 已废弃字段，仅读取兼容 */
  strategy: strategySchema.optional(),
});

const slotSchema = z.object({
  name: nonEmptyStringSchema,
  rules: z.array(ruleSchema),
});

const templateSchema = z.object({
  name: nonEmptyStringSchema,
  slots: z.array(slotSchema),
});

const scheduleSchema = z.object({
  staff: z.record(nonEmptyStringSchema, z.object({ name: nonEmptyStringSchema, active: z.boolean().optional() })),
  groups: z.record(nonEmptyStringSchema, z.object({ members: z.array(nonEmptyStringSchema) })),
  templates: z.record(nonEmptyStringSchema, templateSchema),
});

const calendarSchema = z.object({
  year: z.number().int(),
  dates: z
    .record(
      nonEmptyStringSchema,
      z.object({
        day_type: dayTypeSchema,
        tags: z.array(nonEmptyStringSchema).default([]),
      }),
    )
    .nullable()
    .optional()
    .transform((val) => val ?? {}),
});

export function resolveCalendarForYear(year: number, baseCalendar?: CalendarConfig): CalendarConfig {
  if (baseCalendar && baseCalendar.year === year) {
    return baseCalendar;
  }

  const builtin = getBuiltinOfflineHolidayCalendar(year);
  if (builtin) {
    return builtin;
  }

  return {
    year,
    dates: {},
  };
}

export async function loadConfigBundle(options: LoadConfigOptions): Promise<ConfigBundle> {
  const [scheduleRaw, calendarRaw] = await Promise.all([
    readYamlFile(options.configPath),
    readYamlFile(options.calendarPath),
  ]);

  const schedule = validateScheduleConfig(scheduleRaw);
  let calendar = validateCalendarConfig(calendarRaw);

  const monthYear = validateMonthFormat(options.month);
  if (calendar.year !== monthYear) {
    calendar = resolveCalendarForYear(monthYear, calendar);
  }

  validateCalendarDates(calendar);

  return { schedule, calendar };
}

async function readYamlFile(path: string): Promise<unknown> {
  try {
    return parseYaml(await readFile(path, 'utf8'));
  } catch (error) {
    if (error instanceof Error) {
      throw new UserError(`failed to read ${path}: ${error.message}`);
    }

    throw error;
  }
}

export function validateScheduleConfig(input: unknown): ScheduleConfig {
  migrateLegacyTemplateConditions(input);
  const result = scheduleSchema.safeParse(input);
  if (!result.success) {
    throw new UserError(formatZodError(result.error));
  }

  validateScheduleSemantics(result.data);
  return result.data;
}

/** 旧格式条件归一化：rest_day/holiday 布尔并入 day_types，weekday 单值并入 weekdays */
function normalizeConditionShape(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }

  const source = raw as Record<string, unknown>;
  const dayTypes = new Set<string>(Array.isArray(source.day_types) ? (source.day_types as string[]) : []);
  if (source.rest_day === true) {
    dayTypes.add('rest_day');
  }
  if (source.holiday === true) {
    dayTypes.add('holiday');
  }

  const rawWeekdays = Array.isArray(source.weekdays) && source.weekdays.length > 0
    ? (source.weekdays as string[])
    : source.weekday
      ? [source.weekday as string]
      : [];

  const normalized: Record<string, unknown> = {};
  if (dayTypes.size > 0) {
    normalized.day_types = [...dayTypes];
  }
  if (rawWeekdays.length > 0) {
    normalized.weekdays = [...new Set(rawWeekdays)];
  }
  if (Array.isArray(source.include_tags) && source.include_tags.length > 0) {
    normalized.include_tags = [...(source.include_tags as string[])];
  }
  if (Array.isArray(source.exclude_tags) && source.exclude_tags.length > 0) {
    normalized.exclude_tags = [...(source.exclude_tags as string[])];
  }
  return normalized;
}

/** 与匹配语义一致的 AND 合并：day_types/weekdays 取交集，标签取并集 */
function mergeConditionsWithApplies(applies: Record<string, unknown>, when: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!when) {
    return { ...applies };
  }

  const intersect = (a?: string[], b?: string[]): string[] | undefined => {
    if (!a) {
      return b ? [...b] : undefined;
    }
    if (!b) {
      return [...a];
    }
    return a.filter((value) => b.includes(value));
  };

  const merged: Record<string, unknown> = {};
  const dayTypes = intersect(applies.day_types as string[] | undefined, when.day_types as string[] | undefined);
  if (dayTypes !== undefined) {
    merged.day_types = dayTypes;
  }
  const weekdays = intersect(applies.weekdays as string[] | undefined, when.weekdays as string[] | undefined);
  if (weekdays !== undefined) {
    merged.weekdays = weekdays;
  }
  const includeTags = [...((applies.include_tags as string[]) ?? []), ...((when.include_tags as string[]) ?? [])];
  if (includeTags.length > 0) {
    merged.include_tags = [...new Set(includeTags)];
  }
  const excludeTags = [...((applies.exclude_tags as string[]) ?? []), ...((when.exclude_tags as string[]) ?? [])];
  if (excludeTags.length > 0) {
    merged.exclude_tags = [...new Set(excludeTags)];
  }
  return merged;
}

/**
 * 加载时自愈迁移：旧版把日期限定挂在模板 applies 上（或规则用旧布尔/单星期格式）。
 * 迁移后规则一律自带 when，模板 applies 摘除，匹配语义保持不变（applies ∩ when）。
 */
function migrateLegacyTemplateConditions(input: unknown): void {
  if (!input || typeof input !== 'object') {
    return;
  }

  const templates = (input as Record<string, unknown>).templates;
  if (!templates || typeof templates !== 'object') {
    return;
  }

  for (const template of Object.values(templates as Record<string, unknown>)) {
    if (!template || typeof template !== 'object') {
      continue;
    }

    const record = template as Record<string, unknown>;
    const applies = normalizeConditionShape(record.applies);
    const slots = Array.isArray(record.slots) ? record.slots : [];
    for (const slot of slots) {
      if (!slot || typeof slot !== 'object') {
        continue;
      }
      const slotRecord = slot as Record<string, unknown>;
      if (!Array.isArray(slotRecord.rules)) {
        continue;
      }
      for (const rule of slotRecord.rules) {
        if (!rule || typeof rule !== 'object') {
          continue;
        }
        const target = rule as Record<string, unknown>;
        const when = normalizeConditionShape(target.when);
        if (applies) {
          const merged = mergeConditionsWithApplies(applies, when);
          if (Object.keys(merged).length > 0) {
            target.when = merged;
          }
        } else if (when) {
          target.when = when;
        }
      }
    }
    delete record.applies;
  }
}

export function validateCalendarConfig(input: unknown): CalendarConfig {
  const result = calendarSchema.safeParse(input);
  if (!result.success) {
    throw new UserError(formatZodError(result.error));
  }

  return result.data;
}

export function validateMonthFormat(month: string): number {
  const match = /^(?<year>\d{4})-(?<month>0[1-9]|1[0-2])$/.exec(month);
  if (!match?.groups) {
    throw new UserError(`month must use YYYY-MM format: ${month}`);
  }

  return Number(match.groups.year);
}

function validateMonthYear(month: string, calendarYear: number): void {
  const monthYear = validateMonthFormat(month);
  if (monthYear !== calendarYear) {
    throw new UserError(`month year ${monthYear} must match calendar year ${calendarYear}`);
  }
}

function validateCalendarDates(calendar: CalendarConfig): void {
  for (const date of Object.keys(calendar.dates)) {
    if (!isValidIsoDate(date)) {
      throw new UserError(`calendar date ${date} must be a valid ISO date`);
    }

    const year = Number(date.slice(0, 4));
    if (year !== calendar.year) {
      throw new UserError(`calendar date ${date} must match declared year ${calendar.year}`);
    }
  }
}

function validateScheduleSemantics(schedule: ScheduleConfig): void {
  for (const [groupId, group] of Object.entries(schedule.groups)) {
    const seenStaffIds = new Set<string>();
    for (const staffId of group.members) {
      if (seenStaffIds.has(staffId)) {
        throw new UserError(`group ${groupId} contains duplicate staff ${staffId}`);
      }

      seenStaffIds.add(staffId);

      if (!schedule.staff[staffId]) {
        throw new UserError(`group ${groupId} references unknown staff ${staffId}`);
      }
    }
  }

  const seenRuleIds = new Set<string>();
  for (const template of Object.values(schedule.templates)) {
    for (const slot of template.slots) {
      for (const rule of slot.rules) {
        if (seenRuleIds.has(rule.id)) {
          throw new UserError(`duplicate rule id ${rule.id}`);
        }

        seenRuleIds.add(rule.id);

        const group = schedule.groups[rule.group];
        if (!group) {
          throw new UserError(`rule ${rule.id} references unknown group ${rule.group}`);
        }

        if (group.members.length < rule.count) {
          throw new UserError(
            `rule ${rule.id} requires ${rule.count} staff from ${rule.group}, but the group only has ${group.members.length}`,
          );
        }

        const activeMemberCount = group.members.filter((staffId) => schedule.staff[staffId]?.active !== false).length;
        if (activeMemberCount < rule.count) {
          throw new UserError(
            `rule ${rule.id} requires ${rule.count} active staff from ${rule.group}, but the group only has ${activeMemberCount}`,
          );
        }
      }
    }
  }
}

function isValidIsoDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }

  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join('.') || 'root';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}
