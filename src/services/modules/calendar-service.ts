import { access, copyFile } from 'node:fs/promises';
import { readCalendarConfig, updateCalendarConfig } from '../../core/calendar-store.js';
import {
  diffHolidayCalendars,
  fetchChineseHolidayCalendarWithMeta,
  getAvailableOfflineYears,
  parseHolidayContent,
  renderCalendarYaml,
} from '../../core/holidays.js';
import { writeTextFileAtomic } from '../../core/schedule-store.js';
import { UserError } from '../../core/errors.js';
import type { CalendarConfig } from '../../core/types.js';
import { healSchedulesForCalendarChange } from './schedule-flow-service.js';
import {
  DEFAULT_CALENDAR_PATH,
  DEFAULT_STATE_PATH,
  assertCalendarDate,
  resolveWorkspacePath,
} from '../common.js';
import type {
  ImportHolidayCalendarInput,
  ImportHolidayCalendarResult,
  PreviewHolidayCalendarInput,
  PreviewHolidayCalendarResult,
  RemoveCalendarDateInput,
  RemoveCalendarDateResult,
  SyncHolidayCalendarInput,
  SyncHolidayCalendarResult,
  UpsertCalendarDateInput,
  UpsertCalendarDateResult,
} from '../types.js';

export function createCalendarService(workspace: string) {
  const scoped = (path: string | undefined, fallback: string) => resolveWorkspacePath(workspace, path ?? fallback);

  // 日历写入后自愈：把与新旧日历矛盾的已生成月份（如补班日曾被按节假日排班）自动重排。
  // 自愈失败不阻断日历写入本身（排班规则文件可能暂不可用，日历变更依然生效）。
  const healAfterCalendarWrite = async (description: string): Promise<string[] | undefined> => {
    try {
      const { healedMonths } = await healSchedulesForCalendarChange(workspace, DEFAULT_STATE_PATH, description);
      return healedMonths.length > 0 ? healedMonths : undefined;
    } catch {
      return undefined;
    }
  };

  return {
    upsertCalendarDate: async (input: UpsertCalendarDateInput): Promise<UpsertCalendarDateResult> => {
      const calendarPath = scoped(input.calendarPath, DEFAULT_CALENDAR_PATH);
      const tags = [...(input.tags ?? [])];
      await updateCalendarConfig(calendarPath, (calendar) => {
        assertCalendarDate(calendar, input.date);
        calendar.dates[input.date] = { day_type: input.dayType, tags };
      });
      const healedMonths = await healAfterCalendarWrite(`日历日期 ${input.date} 已更新`);
      return { date: input.date, dayType: input.dayType, tags, ...(healedMonths ? { healedMonths } : {}) };
    },

    removeCalendarDate: async (input: RemoveCalendarDateInput): Promise<RemoveCalendarDateResult> => {
      const calendarPath = scoped(input.calendarPath, DEFAULT_CALENDAR_PATH);
      let revertedToInference = false;
      await updateCalendarConfig(calendarPath, (calendar) => {
        revertedToInference = input.date in calendar.dates;
        delete calendar.dates[input.date];
      });
      const healedMonths = await healAfterCalendarWrite(`日历日期 ${input.date} 已移除`);
      return { date: input.date, revertedToInference, ...(healedMonths ? { healedMonths } : {}) };
    },

    syncHolidayCalendar: async (input?: SyncHolidayCalendarInput): Promise<SyncHolidayCalendarResult> => {
      const calendarPath = scoped(input?.calendarPath, DEFAULT_CALENDAR_PATH);
      let targetYear = input?.year;

      if (!targetYear) {
        try {
          const currentCalendar = await readCalendarConfig(calendarPath);
          targetYear = currentCalendar.year;
        } catch {
          targetYear = new Date().getFullYear();
        }
      }

      const meta = await fetchChineseHolidayCalendarWithMeta(targetYear, {
        provider: input?.provider,
        sourceUrl: input?.sourceUrl,
      });

      let backupPath: string | undefined;
      if (input?.createBackup !== false) {
        try {
          await access(calendarPath);
          backupPath = `${calendarPath}.bak`;
          await copyFile(calendarPath, backupPath);
        } catch {
          // original file does not exist, skip backup
        }
      }

      await writeTextFileAtomic(calendarPath, renderCalendarYaml(meta.calendar));
      const healedMonths = await healAfterCalendarWrite(`已同步 ${targetYear} 年节假日日历（来源：${meta.provider}）`);

      return {
        year: targetYear,
        calendar: meta.calendar,
        provider: meta.provider,
        sourceUrl: meta.sourceUrl,
        holidayDaysCount: meta.holidayDaysCount,
        adjustedWorkdaysCount: meta.adjustedWorkdaysCount,
        calendarPath,
        backupPath,
        ...(healedMonths ? { healedMonths } : {}),
      };
    },

    importHolidayCalendar: async (input: ImportHolidayCalendarInput): Promise<ImportHolidayCalendarResult> => {
      const calendarPath = scoped(input.calendarPath, DEFAULT_CALENDAR_PATH);
      const calendar = parseHolidayContent(input.content, input.year);

      let holidayDaysCount = 0;
      let adjustedWorkdaysCount = 0;
      for (const dateConfig of Object.values(calendar.dates || {})) {
        if (dateConfig.day_type === 'holiday') {
          holidayDaysCount += 1;
        } else if (dateConfig.day_type === 'workday' && dateConfig.tags.includes('adjusted_workday')) {
          adjustedWorkdaysCount += 1;
        }
      }

      if (holidayDaysCount === 0 && adjustedWorkdaysCount === 0) {
        throw new UserError(`导入数据未包含任何 ${calendar.year} 年的有效节假日或调休安排。已终止写入。`);
      }

      let backupPath: string | undefined;
      if (input.createBackup !== false) {
        try {
          await access(calendarPath);
          backupPath = `${calendarPath}.bak`;
          await copyFile(calendarPath, backupPath);
        } catch {
          // original file does not exist, skip backup
        }
      }

      await writeTextFileAtomic(calendarPath, renderCalendarYaml(calendar));
      const healedMonths = await healAfterCalendarWrite(`已导入 ${calendar.year} 年节假日日历`);

      return {
        year: calendar.year,
        calendar,
        holidayDaysCount,
        adjustedWorkdaysCount,
        calendarPath,
        sourceName: input.sourceName ?? '自定义离线导入',
        backupPath,
        ...(healedMonths ? { healedMonths } : {}),
      };
    },

    previewHolidayCalendar: async (input: PreviewHolidayCalendarInput): Promise<PreviewHolidayCalendarResult> => {
      const calendarPath = scoped(input.calendarPath, DEFAULT_CALENDAR_PATH);
      let existingCalendar: CalendarConfig | undefined;
      try {
        existingCalendar = await readCalendarConfig(calendarPath);
      } catch {
        // no existing calendar
      }

      let calendar: CalendarConfig;
      let sourceName: string;
      let holidayDaysCount = 0;
      let adjustedWorkdaysCount = 0;

      if (input.content) {
        calendar = parseHolidayContent(input.content, input.year);
        sourceName = input.sourceName ?? '离线文件/文本导入';
        for (const dateConfig of Object.values(calendar.dates || {})) {
          if (dateConfig.day_type === 'holiday') {
            holidayDaysCount += 1;
          } else if (dateConfig.day_type === 'workday' && dateConfig.tags.includes('adjusted_workday')) {
            adjustedWorkdaysCount += 1;
          }
        }
      } else {
        let targetYear = input.year;
        if (!targetYear) {
          targetYear = existingCalendar?.year ?? new Date().getFullYear();
        }
        const meta = await fetchChineseHolidayCalendarWithMeta(targetYear, {
          provider: input.provider,
          sourceUrl: input.sourceUrl,
        });
        calendar = meta.calendar;
        sourceName = meta.provider;
        holidayDaysCount = meta.holidayDaysCount;
        adjustedWorkdaysCount = meta.adjustedWorkdaysCount;
      }

      if (holidayDaysCount === 0 && adjustedWorkdaysCount === 0) {
        throw new UserError(`该数据源未解析出任何 ${calendar.year} 年的有效节假日或调休安排（可能尚未公布该年份数据）。已终止导入。`);
      }

      const diff = diffHolidayCalendars(existingCalendar, calendar);

      const sampleDates = Object.entries(calendar.dates || {})
        .slice(0, 15)
        .map(([date, conf]) => ({
          date,
          day_type: conf.day_type,
          tags: conf.tags,
        }));

      return {
        year: calendar.year,
        calendar,
        holidayDaysCount,
        adjustedWorkdaysCount,
        sourceName,
        diff,
        currentYear: existingCalendar?.year,
        sampleDates,
      };
    },

    getBuiltinHolidayYears: async (): Promise<{ years: number[] }> => {
      return { years: getAvailableOfflineYears() };
    },
  };
}
