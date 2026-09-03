import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { renderCalendarYaml } from '../core/holidays.js';
import { UserError } from '../core/errors.js';
import type { CalendarConfig, RuleCondition, ScheduleConfig } from '../core/types.js';
import type { RuleConditionDraft, RuleConditionPreset } from './types.js';

export type RuleConditionInput = RuleConditionPreset | RuleConditionDraft;

export const DEFAULT_CONFIG_PATH = 'schedule.yml';
export const DEFAULT_CALENDAR_PATH = 'calendar.yml';
export const DEFAULT_STATE_PATH = '.easy-schedule/state.json';
export const DEFAULT_ARCHIVES_PATH = '.easy-schedule/archives.json';
export const DEFAULT_HISTORY_DIR = '.easy-schedule/history';
export const DEFAULT_EXPORT_DIR = 'exports';

export const DEFAULT_FEISHU_CONFIG_PATH = '.easy-schedule/feishu-config.json';
export const DEFAULT_FEISHU_STAFF_MAP_PATH = '.easy-schedule/feishu-staff-map.json';
export const DEFAULT_FEISHU_SYNC_STATE_PATH = '.easy-schedule/feishu-sync-state.json';

export const defaultHolidayYear = 2026;
export const feishuConcurrency = 4;

export function resolveWorkspacePath(workspace: string, path: string): string {
  const resolved = resolve(workspace, path);
  const normalizedWorkspace = workspace.endsWith(sep) ? workspace : `${workspace}${sep}`;

  if (resolved !== workspace && !resolved.startsWith(normalizedWorkspace)) {
    throw new Error(`path is outside workspace: ${path}`);
  }

  return resolved;
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

export async function writeFileIfMissing(path: string, content: string): Promise<void> {
  try {
    await writeFile(path, content, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      return;
    }

    throw error;
  }
}

export async function readCachedHolidayCalendar(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }
}

export async function fetchAndCacheHolidayCalendar(
  year: number,
  cachePath: string,
  fetchHolidayCalendar: (year: number) => Promise<CalendarConfig>,
): Promise<string | undefined> {
  try {
    const content = renderCalendarYaml(await fetchHolidayCalendar(year));
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFileIfMissing(cachePath, content);
    return content;
  } catch {
    return undefined;
  }
}

export function assertCalendarDate(calendar: CalendarConfig, date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new UserError(`calendar date must use YYYY-MM-DD format: ${date}`);
  }

  const year = Number(date.slice(0, 4));
  if (year !== calendar.year) {
    throw new UserError(`calendar date ${date} must match declared year ${calendar.year}`);
  }
}

export function defaultScheduleOutputPath(month: string, format: 'csv' | 'md' | 'json'): string {
  return join(DEFAULT_EXPORT_DIR, `schedule-${month}.${format}`);
}

export function inferFormat(path: string): 'csv' | 'md' | 'json' {
  if (path.endsWith('.json')) {
    return 'json';
  }

  if (path.endsWith('.md')) {
    return 'md';
  }

  return 'csv';
}

function isRuleConditionDraft(condition: RuleConditionInput): condition is RuleConditionDraft {
  return typeof condition === 'object' && condition !== null;
}

export function conditionToWhen(condition: RuleConditionInput): RuleCondition | undefined {
  if (isRuleConditionDraft(condition)) {
    const when: RuleCondition = {};
    if (condition.dayTypes.length > 0) {
      when.day_types = [...condition.dayTypes];
    }
    if (condition.weekdays.length > 0) {
      when.weekdays = [...condition.weekdays];
    }
    if (condition.includeTags.length > 0) {
      when.include_tags = [...condition.includeTags];
    }
    if (condition.excludeTags.length > 0) {
      when.exclude_tags = [...condition.excludeTags];
    }
    return Object.keys(when).length > 0 ? when : undefined;
  }

  const conditions: Record<Exclude<RuleConditionPreset, 'custom'>, RuleCondition> = {
    workday: { day_types: ['workday'] },
    rest_day: { day_types: ['rest_day'] },
    saturday_rest_day: { day_types: ['rest_day'], weekdays: ['saturday'] },
    sunday_rest_day: { day_types: ['rest_day'], weekdays: ['sunday'] },
    ordinary_holiday: { day_types: ['holiday'], exclude_tags: ['spring_festival', 'national_day'] },
    major_holiday: { day_types: ['holiday'], include_tags: ['spring_festival', 'national_day'] },
  };

  return condition === 'custom' ? undefined : conditions[condition];
}

export function slugKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, '_')
    .replaceAll(/[^\p{Letter}\p{Number}_-]/gu, '') || 'template';
}

/** 规则唯一 key 用机器生成 id（名称可重复，不承担唯一性） */
export function generateRuleId(existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  let id = '';
  do {
    id = `rule-${randomBytes(5).toString('hex')}`;
  } while (taken.has(id));
  return id;
}

export function findTemplateKey(schedule: ScheduleConfig, templateName: string): string | undefined {
  return Object.entries(schedule.templates).find(([, template]) => template.name === templateName)?.[0];
}

export function nextStaffId(schedule: ScheduleConfig): string {
  const numbers = Object.keys(schedule.staff)
    .map((id) => /^staff-(\d+)$/.exec(id)?.[1])
    .filter((value): value is string => value !== undefined)
    .map(Number);
  return `staff-${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}`;
}

export async function scanScheduleOutputDir(dir: string, workspace: string) {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }

    throw error;
  }

  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const match = entry.name.match(/^schedule-(\d{4}-\d{2})\.(csv|md|json)$/);
        if (!match) {
          return undefined;
        }

        const filePath = resolve(dir, entry.name);
        const fileStat = await stat(filePath);
        return {
          path: relative(workspace, filePath),
          month: match[1],
          format: match[2],
          size: fileStat.size,
          updatedAt: fileStat.mtime.toISOString(),
        };
      }),
  );
}
