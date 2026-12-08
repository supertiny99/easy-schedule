import { parse as parseYaml } from 'yaml';
import { UserError } from './errors.js';
import { getAvailableOfflineYears, getBuiltinOfflineHolidayCalendar } from './offline-holidays.js';
import type { CalendarConfig, CalendarDateConfig } from './types.js';

export { getAvailableOfflineYears, getBuiltinOfflineHolidayCalendar };

export interface ChineseHolidaySourceItem {
  name: string;
  range: string[];
  type: 'holiday' | 'workingday';
}

export interface HolidayCnSourceDay {
  name: string;
  date: string;
  isOffDay: boolean;
}

export interface HolidayCnSourceData {
  year?: number;
  days?: HolidayCnSourceDay[];
}

export interface TimorHolidayItem {
  holiday: boolean;
  name: string;
  wage?: number;
  date?: string;
}

export interface TimorHolidaySourceData {
  code?: number;
  holiday?: Record<string, TimorHolidayItem>;
}

export type HolidayProvider = 'auto' | 'builtin' | 'holiday-cn' | 'holiday-cn-github' | 'chinese-holidays' | 'timor';

export interface FetchChineseHolidayCalendarOptions {
  provider?: HolidayProvider | string;
  version?: string;
  sourceUrl?: string;
  fetchImpl?: (url: string) => Promise<FetchLikeResponse>;
}

export interface FetchChineseHolidayResult {
  calendar: CalendarConfig;
  sourceUrl: string;
  provider: string;
  holidayDaysCount: number;
  adjustedWorkdaysCount: number;
}

export interface HolidayCalendarDiffItem {
  date: string;
  oldType?: string;
  newType?: string;
  oldTags?: string[];
  newTags?: string[];
  action: 'added' | 'modified' | 'removed';
}

export interface HolidayCalendarDiff {
  isYearChanged: boolean;
  oldYear?: number;
  newYear: number;
  addedDates: string[];
  modifiedDates: Array<{
    date: string;
    oldType: string;
    newType: string;
    oldTags: string[];
    newTags: string[];
  }>;
  removedDates: string[];
  totalChanges: number;
  items: HolidayCalendarDiffItem[];
}

export function diffHolidayCalendars(
  oldCalendar: CalendarConfig | null | undefined,
  newCalendar: CalendarConfig,
): HolidayCalendarDiff {
  const isYearChanged = oldCalendar ? oldCalendar.year !== newCalendar.year : false;
  const oldDates = oldCalendar?.dates || {};
  const newDates = newCalendar.dates || {};

  const addedDates: string[] = [];
  const modifiedDates: Array<{
    date: string;
    oldType: string;
    newType: string;
    oldTags: string[];
    newTags: string[];
  }> = [];
  const removedDates: string[] = [];
  const items: HolidayCalendarDiffItem[] = [];

  const allKeys = new Set([...Object.keys(oldDates), ...Object.keys(newDates)]);
  const sortedDates = [...allKeys].sort();

  for (const date of sortedDates) {
    const oldConfig = oldDates[date];
    const newConfig = newDates[date];

    if (!oldConfig && newConfig) {
      addedDates.push(date);
      items.push({
        date,
        newType: newConfig.day_type,
        newTags: newConfig.tags,
        action: 'added',
      });
    } else if (oldConfig && !newConfig) {
      removedDates.push(date);
      items.push({
        date,
        oldType: oldConfig.day_type,
        oldTags: oldConfig.tags,
        action: 'removed',
      });
    } else if (oldConfig && newConfig) {
      const typeChanged = oldConfig.day_type !== newConfig.day_type;
      const oldSorted = [...oldConfig.tags].sort().join(',');
      const newSorted = [...newConfig.tags].sort().join(',');
      const tagsChanged = oldSorted !== newSorted;

      if (typeChanged || tagsChanged) {
        modifiedDates.push({
          date,
          oldType: oldConfig.day_type,
          newType: newConfig.day_type,
          oldTags: oldConfig.tags,
          newTags: newConfig.tags,
        });
        items.push({
          date,
          oldType: oldConfig.day_type,
          newType: newConfig.day_type,
          oldTags: oldConfig.tags,
          newTags: newConfig.tags,
          action: 'modified',
        });
      }
    }
  }

  return {
    isYearChanged,
    oldYear: oldCalendar?.year,
    newYear: newCalendar.year,
    addedDates,
    modifiedDates,
    removedDates,
    totalChanges: addedDates.length + modifiedDates.length + removedDates.length,
    items,
  };
}

export interface FetchLikeResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

const defaultPackageVersion = '1.8.0';
const fetchAttemptsPerSource = 2;

export const holidayTagByName: Record<string, string> = {
  元旦: 'new_year',
  春节: 'spring_festival',
  清明节: 'qingming',
  清明: 'qingming',
  劳动节: 'labor_day',
  五一: 'labor_day',
  端午节: 'dragon_boat',
  端午: 'dragon_boat',
  中秋节: 'mid_autumn',
  中秋: 'mid_autumn',
  国庆节: 'national_day',
  国庆: 'national_day',
  抗战胜利日: 'victory_day',
};

export function getHolidayProviderUrls(year: number, version = defaultPackageVersion): Array<{ provider: string; url: string }> {
  return [
    {
      provider: 'holiday-cn (jsDelivr CDN)',
      url: `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
    },
    {
      provider: 'holiday-cn (GitHub Raw)',
      url: `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
    },
    {
      provider: 'chinese-holidays (unpkg)',
      url: `https://unpkg.com/chinese-holidays@${version}/data/${year}.json`,
    },
    {
      provider: 'timor.tech 节假日 API',
      url: `https://timor.tech/api/holiday/year/${year}`,
    },
  ];
}

export async function fetchChineseHolidayCalendar(
  year: number,
  options: FetchChineseHolidayCalendarOptions = {},
): Promise<CalendarConfig> {
  const result = await fetchChineseHolidayCalendarWithMeta(year, options);
  return result.calendar;
}

export async function fetchChineseHolidayCalendarWithMeta(
  year: number,
  options: FetchChineseHolidayCalendarOptions = {},
): Promise<FetchChineseHolidayResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const version = options.version ?? defaultPackageVersion;

  if (options.sourceUrl) {
    const calendar = await fetchAndParseUrl(options.sourceUrl, year, fetchImpl);
    return buildResult(calendar, options.sourceUrl, 'custom');
  }

  const providerKey = (options.provider ?? 'auto').toLowerCase();

  if (providerKey === 'builtin' || providerKey === 'offline') {
    const builtinCal = getBuiltinOfflineHolidayCalendar(year);
    if (!builtinCal) {
      const availableYears = getAvailableOfflineYears().join('、');
      throw new UserError(`客户端内置离线库暂未收录 ${year} 年数据（当前已收录年份：${availableYears}）。建议选择在线同步或从文件导入。`);
    }
    return buildResult(builtinCal, 'builtin', '内置离线数据库');
  }

  const allProviders = getHolidayProviderUrls(year, version);

  let targetList: Array<{ provider: string; url: string }>;
  if (providerKey === 'auto') {
    targetList = allProviders;
  } else if (providerKey === 'holiday-cn' || providerKey === 'holiday-cn-jsdelivr') {
    targetList = [allProviders[0], allProviders[1]];
  } else if (providerKey === 'holiday-cn-github') {
    targetList = [allProviders[1]];
  } else if (providerKey === 'chinese-holidays') {
    targetList = [allProviders[2]];
  } else if (providerKey === 'timor') {
    targetList = [allProviders[3]];
  } else {
    targetList = allProviders;
  }

  const errors: string[] = [];

  for (const item of targetList) {
    try {
      const calendar = await fetchAndParseUrl(item.url, year, fetchImpl);
      const res = buildResult(calendar, item.url, item.provider);
      if (res.holidayDaysCount === 0 && res.adjustedWorkdaysCount === 0) {
        throw new Error('未包含任何有效的节假日数据（数据源可能尚未收录该年份）');
      }
      return res;
    } catch (error) {
      errors.push(`${item.provider} (${item.url})：${formatCause(error)}`);
    }
  }

  // 如果所有网络源都失败或均无数据，尝试兜底内置离线数据库
  const builtinFallback = getBuiltinOfflineHolidayCalendar(year);
  if (builtinFallback) {
    return buildResult(builtinFallback, 'builtin', '内置离线数据库（离线兜底）');
  }

  // 国务院办公厅通常于前一年的 11~12 月发布次年安排，因此只对「当前年份 + 1」之后的年份
  // 给出「尚未发布」的友好提示；窗口内的年份即使拉取失败也可能只是数据源暂未收录，
  // 此时保留各数据源的原始错误便于排查。
  const maxPlausiblyPublishedYear = new Date().getFullYear() + 1;
  if (year > maxPlausiblyPublishedYear) {
    throw new UserError(
      `国务院办公厅尚未发布 ${year} 年中国法定节假日及调休安排（通常于前一年的 11~12 月发布）。目前各大公共数据源及内置离线库均暂无该年份官方数据。`,
    );
  }

  throw new UserError(`无法从任何公共数据源获取 ${year} 年中国节假日数据：\n${errors.join('\n')}`);
}

export function parseHolidayContent(content: string, requestedYear?: number): CalendarConfig {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new UserError('节假日配置内容不能为空。');
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(trimmed);
  } catch {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new UserError('无法解析节假日内容：既不是合法的 YAML 格式也不是合法的 JSON 格式。');
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new UserError('节假日内容必须是对象或数组格式。');
  }

  // 1. 如果本身就是标准 CalendarConfig 格式
  if ('year' in (parsed as Record<string, unknown>) && 'dates' in (parsed as Record<string, unknown>)) {
    const cal = parsed as CalendarConfig;
    if (typeof cal.year !== 'number' || typeof cal.dates !== 'object' || cal.dates === null) {
      throw new UserError('日历配置缺少有效的 year 或 dates 字段。');
    }
    if (requestedYear !== undefined && cal.year !== requestedYear) {
      throw new UserError(`日历配置年份 ${cal.year} 与目标年份 ${requestedYear} 不一致。`);
    }
    return cal;
  }

  // 2. 其它格式：holiday-cn / chinese-holidays / timor
  let targetYear = requestedYear;
  if (!targetYear) {
    if ('year' in (parsed as Record<string, unknown>) && typeof (parsed as any).year === 'number') {
      targetYear = (parsed as any).year;
    } else if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0]?.range?.[0] === 'string') {
      const match = /^(\d{4})-\d{2}-\d{2}$/.exec(parsed[0].range[0]);
      if (match) targetYear = Number(match[1]);
    } else if (Array.isArray((parsed as any)?.days) && (parsed as any).days.length > 0) {
      const match = /^(\d{4})-\d{2}-\d{2}$/.exec((parsed as any).days[0]?.date || '');
      if (match) targetYear = Number(match[1]);
    }
  }

  if (!targetYear) {
    targetYear = new Date().getFullYear();
  }

  return parseAnyHolidayData(targetYear, parsed);
}

async function fetchAndParseUrl(
  url: string,
  year: number,
  fetchImpl: (url: string) => Promise<FetchLikeResponse>,
): Promise<CalendarConfig> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= fetchAttemptsPerSource; attempt += 1) {
    try {
      const response = await fetchImpl(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      return parseAnyHolidayData(year, data);
    } catch (error) {
      lastError = error;
    }
  }

  throw new UserError(`数据源连接失败（${url}）：${formatCause(lastError)}`);
}

function buildResult(calendar: CalendarConfig, sourceUrl: string, provider: string): FetchChineseHolidayResult {
  let holidayDaysCount = 0;
  let adjustedWorkdaysCount = 0;

  for (const dateConfig of Object.values(calendar.dates)) {
    if (dateConfig.day_type === 'holiday') {
      holidayDaysCount += 1;
    } else if (dateConfig.day_type === 'workday' && dateConfig.tags.includes('adjusted_workday')) {
      adjustedWorkdaysCount += 1;
    }
  }

  return {
    calendar,
    sourceUrl,
    provider,
    holidayDaysCount,
    adjustedWorkdaysCount,
  };
}

export function parseAnyHolidayData(year: number, data: unknown): CalendarConfig {
  if (isHolidayCnSourceData(data)) {
    return buildFromHolidayCnData(year, data);
  }

  if (isChineseHolidaySourceData(data)) {
    return buildChineseHolidayCalendar(year, data);
  }

  if (isTimorHolidaySourceData(data)) {
    return buildFromTimorData(year, data);
  }

  throw new UserError(`无法识别的节假日数据格式（年份：${year}）。`);
}

export function buildFromHolidayCnData(year: number, data: HolidayCnSourceData): CalendarConfig {
  const dates: Record<string, CalendarDateConfig> = {};
  const days = data.days || [];

  for (const item of days) {
    if (!item.date || !item.date.startsWith(`${year}-`)) {
      continue;
    }

    const cleanName = item.name.replace(/(调休|放假|补班)/g, '').trim() || item.name;
    const tag = holidayTagByName[cleanName] ?? cleanName;

    if (item.isOffDay) {
      dates[item.date] = {
        day_type: 'holiday',
        tags: [tag],
      };
    } else {
      dates[item.date] = {
        day_type: 'workday',
        tags: ['adjusted_workday', tag],
      };
    }
  }

  return {
    year,
    dates: Object.fromEntries(Object.entries(dates).sort(([left], [right]) => left.localeCompare(right))),
  };
}

export function buildFromTimorData(year: number, data: TimorHolidaySourceData): CalendarConfig {
  const dates: Record<string, CalendarDateConfig> = {};
  const holidays = data.holiday || {};

  for (const [key, item] of Object.entries(holidays)) {
    const fullDate = item.date || (key.startsWith(`${year}-`) ? key : `${year}-${key}`);
    if (!fullDate.startsWith(`${year}-`)) {
      continue;
    }

    const cleanName = (item.name || '').replace(/(调休|放假|补班)/g, '').trim() || item.name || '节假日';
    const tag = holidayTagByName[cleanName] ?? cleanName;

    if (item.holiday) {
      dates[fullDate] = {
        day_type: 'holiday',
        tags: [tag],
      };
    } else {
      dates[fullDate] = {
        day_type: 'workday',
        tags: ['adjusted_workday', tag],
      };
    }
  }

  return {
    year,
    dates: Object.fromEntries(Object.entries(dates).sort(([left], [right]) => left.localeCompare(right))),
  };
}

export function buildChineseHolidayCalendar(year: number, items: ChineseHolidaySourceItem[]): CalendarConfig {
  const dates: Record<string, CalendarDateConfig> = {};

  for (const item of items) {
    const [startDate, endDate] = normalizeRange(item.range);
    for (const date of expandDateRange(startDate, endDate)) {
      if (!date.startsWith(`${year}-`)) {
        throw new UserError(`holiday date ${date} must match requested year ${year}`);
      }

      const tags = [holidayTagByName[item.name] ?? item.name];
      if (item.type === 'workingday') {
        tags.unshift('adjusted_workday');
      }

      dates[date] = {
        day_type: item.type === 'holiday' ? 'holiday' : 'workday',
        tags,
      };
    }
  }

  return {
    year,
    dates: Object.fromEntries(Object.entries(dates).sort(([left], [right]) => left.localeCompare(right))),
  };
}

export function renderCalendarYaml(calendar: CalendarConfig): string {
  const lines = [
    `# ${calendar.year} 年中国节假日候选日历`,
    '# 来源：中国公共法定节假日数据。请结合国务院办公厅当年节假日通知人工确认后使用。',
    '# 注意：未列出的日期会由 easy-schedule 按周一至周五 workday、周六周日 rest_day 自动推断。',
    `year: ${calendar.year}`,
  ];

  const dateEntries = Object.entries(calendar.dates || {});
  if (dateEntries.length === 0) {
    lines.push('dates: {}');
  } else {
    lines.push('dates:');
    for (const [date, config] of dateEntries) {
      lines.push(`  "${date}":`);
      lines.push(`    day_type: ${config.day_type}`);
      lines.push(`    tags: [${config.tags.join(', ')}]`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function normalizeRange(range: string[]): [string, string] {
  if (range.length === 1) {
    return [range[0], range[0]];
  }

  if (range.length === 2) {
    return [range[0], range[1]];
  }

  throw new UserError(`holiday range must contain 1 or 2 dates`);
}

function expandDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const start = parseIsoDate(startDate);
  const end = parseIsoDate(endDate);

  if (start > end) {
    throw new UserError(`holiday range start ${startDate} must not be after end ${endDate}`);
  }

  for (let current = start; current <= end; current = addUtcDay(current)) {
    dates.push(current.toISOString().slice(0, 10));
  }

  return dates;
}

function parseIsoDate(date: string): Date {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new UserError(`invalid holiday date ${date}`);
  }

  return parsed;
}

function addUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}

function isHolidayCnSourceData(data: unknown): data is HolidayCnSourceData {
  return (
    typeof data === 'object' &&
    data !== null &&
    'days' in data &&
    Array.isArray((data as HolidayCnSourceData).days) &&
    (data as HolidayCnSourceData).days!.every(
      (d) =>
        typeof d === 'object' &&
        d !== null &&
        typeof d.name === 'string' &&
        typeof d.date === 'string' &&
        typeof d.isOffDay === 'boolean',
    )
  );
}

function isChineseHolidaySourceData(data: unknown): data is ChineseHolidaySourceItem[] {
  return (
    Array.isArray(data) &&
    data.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ChineseHolidaySourceItem).name === 'string' &&
        Array.isArray((item as ChineseHolidaySourceItem).range) &&
        (item as ChineseHolidaySourceItem).range.every((date) => typeof date === 'string') &&
        ((item as ChineseHolidaySourceItem).type === 'holiday' || (item as ChineseHolidaySourceItem).type === 'workingday'),
    )
  );
}

function isTimorHolidaySourceData(data: unknown): data is TimorHolidaySourceData {
  return (
    typeof data === 'object' &&
    data !== null &&
    'holiday' in data &&
    typeof (data as TimorHolidaySourceData).holiday === 'object' &&
    (data as TimorHolidaySourceData).holiday !== null
  );
}

function formatCause(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const cause = 'cause' in error ? error.cause : undefined;
  if (cause === undefined) {
    return error.message;
  }

  return `${error.message}：${formatCause(cause)}`;
}

