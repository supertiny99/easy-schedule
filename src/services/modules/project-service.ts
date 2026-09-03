import { mkdir, readFile, stat, unlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { readCalendarConfig } from '../../core/calendar-store.js';
import { loadConfigBundle } from '../../core/config.js';
import { fetchChineseHolidayCalendar, renderCalendarYaml } from '../../core/holidays.js';
import { initProject } from '../../core/init.js';
import { readScheduleConfig } from '../../core/schedule-store.js';
import { withStateLock } from '../../core/state.js';
import { UserError } from '../../core/errors.js';
import { cascadeRegenerateFutureMonths, syncRotationState } from './schedule-flow-service.js';
import {
  DEFAULT_CALENDAR_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_EXPORT_DIR,
  DEFAULT_HISTORY_DIR,
  DEFAULT_STATE_PATH,
  defaultHolidayYear,
  fetchAndCacheHolidayCalendar,
  fileExists,
  readCachedHolidayCalendar,
  resolveWorkspacePath,
  scanScheduleOutputDir,
  writeFileIfMissing,
} from '../common.js';
import type {
  CreateProjectInput,
  DeleteScheduleOutputInput,
  DeleteScheduleOutputResult,
  InitializeProjectOptions,
  InitializeProjectResult,
  ProjectFilePaths,
  ReadCalendarResult,
  ReadProjectResult,
  ReadScheduleResult,
  ScheduleOutputsResult,
  WorkspaceSetup,
} from '../types.js';

export function createProjectService(workspace: string) {
  const scoped = (path: string | undefined, fallback: string) => resolveWorkspacePath(workspace, path ?? fallback);

  return {
    createProject: async (input: CreateProjectInput): Promise<{ dir: string; holidayYear: number }> => {
      const holidayYear = input.holidayYear ?? defaultHolidayYear;
      const calendarContent = renderCalendarYaml(await fetchChineseHolidayCalendar(holidayYear));
      await initProject(resolveWorkspacePath(workspace, input.dir), { calendarContent });
      return { dir: input.dir, holidayYear };
    },

    initializeProject: async (projectOptions?: InitializeProjectOptions): Promise<InitializeProjectResult> => {
      const holidayYear = projectOptions?.holidayYear ?? defaultHolidayYear;
      const fetchHolidayCalendar = projectOptions?.fetchHolidayCalendar ?? fetchChineseHolidayCalendar;
      const holidayCachePath = join(workspace, '.easy-schedule', 'holidays', `${holidayYear}.calendar.yml`);
      const cached = await readCachedHolidayCalendar(holidayCachePath);
      let holidaySource: InitializeProjectResult['holidaySource'] = 'empty';
      let calendarContent = cached;

      if (cached !== undefined) {
        holidaySource = 'cached';
      } else {
        const fetched = await fetchAndCacheHolidayCalendar(holidayYear, holidayCachePath, fetchHolidayCalendar);
        if (fetched !== undefined) {
          holidaySource = 'fetched';
          calendarContent = fetched;
        }
      }

      calendarContent ??= [`year: ${holidayYear}`, 'dates: {}', ''].join('\n');

      await mkdir(join(workspace, '.easy-schedule'), { recursive: true });
      await writeFileIfMissing(
        join(workspace, DEFAULT_CONFIG_PATH),
        ['staff: {}', 'groups: {}', 'templates: {}', ''].join('\n'),
      );
      await writeFileIfMissing(join(workspace, DEFAULT_CALENDAR_PATH), calendarContent);
      await writeFileIfMissing(join(workspace, DEFAULT_STATE_PATH), `${JSON.stringify({ rotation: {} }, null, 2)}\n`);

      return { workspace, holidaySource };
    },

    inspectWorkspace: async (): Promise<WorkspaceSetup> => {
      const missingFiles: string[] = [];
      for (const file of [DEFAULT_CONFIG_PATH, DEFAULT_CALENDAR_PATH]) {
        if (!(await fileExists(join(workspace, file)))) {
          missingFiles.push(file);
        }
      }

      if (missingFiles.length > 0) {
        return { status: 'missing_project', workspace, missingFiles };
      }

      const schedule = parseYaml(await readFile(join(workspace, DEFAULT_CONFIG_PATH), 'utf8')) as {
        staff?: Record<string, unknown>;
        groups?: Record<string, unknown>;
        templates?: Record<string, { slots?: Array<{ rules?: unknown[] }> }>;
      } | null;

      if (!schedule?.staff || Object.keys(schedule.staff).length === 0) {
        return { status: 'missing_staff', workspace, missingFiles: [] };
      }

      if (!schedule.groups || Object.keys(schedule.groups).length === 0) {
        return { status: 'missing_groups', workspace, missingFiles: [] };
      }

      const hasRules = Object.values(schedule.templates ?? {}).some((template) =>
        (template.slots ?? []).some((slot) => (slot.rules ?? []).length > 0),
      );
      if (!hasRules) {
        return { status: 'missing_rules', workspace, missingFiles: [] };
      }

      return { status: 'ready', workspace, missingFiles: [] };
    },

    readProjectFiles: async (paths?: ProjectFilePaths): Promise<ReadProjectResult> => {
      const [schedule, calendar] = await Promise.all([
        readFile(scoped(paths?.configPath, DEFAULT_CONFIG_PATH), 'utf8'),
        readFile(scoped(paths?.calendarPath, DEFAULT_CALENDAR_PATH), 'utf8'),
      ]);
      return { schedule, calendar };
    },

    readSchedule: async (configPath?: string): Promise<ReadScheduleResult> => {
      return { schedule: await readScheduleConfig(scoped(configPath, DEFAULT_CONFIG_PATH)) };
    },

    readCalendar: async (calendarPath?: string): Promise<ReadCalendarResult> => {
      return { calendar: await readCalendarConfig(scoped(calendarPath, DEFAULT_CALENDAR_PATH)) };
    },

    validateProject: async (input: ProjectFilePaths & { month: string }): Promise<{ month: string }> => {
      await loadConfigBundle({
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
        month: input.month,
      });
      return { month: input.month };
    },

    listScheduleOutputs: async (dir?: string): Promise<ScheduleOutputsResult> => {
      const root = resolveWorkspacePath(workspace, dir ?? '.');
      const files = await Promise.all([scanScheduleOutputDir(root, root), scanScheduleOutputDir(join(root, DEFAULT_EXPORT_DIR), root)]);
      const schedules = files
        .flat()
        .filter((file): file is NonNullable<typeof file> => Boolean(file))
        .sort((a, b) => a.month.localeCompare(b.month) || a.format.localeCompare(b.format));
      const latestMonth = schedules.at(-1)?.month;
      const statePath = join(root, DEFAULT_STATE_PATH);
      let state: ScheduleOutputsResult['state'];

      try {
        const stateStat = await stat(statePath);
        state = {
          exists: true,
          path: DEFAULT_STATE_PATH,
          size: stateStat.size,
          updatedAt: stateStat.mtime.toISOString(),
        };
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          state = { exists: false, path: DEFAULT_STATE_PATH };
        } else {
          throw error;
        }
      }

      return { latestMonth, schedules, state };
    },

    deleteScheduleOutput: async (input: DeleteScheduleOutputInput): Promise<DeleteScheduleOutputResult> => {
      const deletedFiles: string[] = [];
      const exportDir = scoped(undefined, DEFAULT_EXPORT_DIR);
      let deletedCsvMonth: string | undefined;

      if (input.path) {
        const targetPath = scoped(input.path, '');
        const rel = relative(workspace, targetPath).replaceAll('\\', '/');
        if (rel.startsWith('..') || !rel.startsWith(`${DEFAULT_EXPORT_DIR}/`)) {
          throw new UserError('只能删除 exports 目录下的归档排班文件。');
        }

        try {
          await unlink(targetPath);
          deletedFiles.push(rel);
          const monthMatch = /^schedule-(\d{4}-\d{2})\.csv$/.exec(rel.slice(DEFAULT_EXPORT_DIR.length + 1));
          if (monthMatch) {
            deletedCsvMonth = monthMatch[1];
          }
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
            throw error;
          }
        }
      } else if (input.month) {
        for (const ext of ['csv', 'md', 'json']) {
          const targetPath = join(exportDir, `schedule-${input.month}.${ext}`);
          const rel = relative(workspace, targetPath).replaceAll('\\', '/');
          try {
            await unlink(targetPath);
            deletedFiles.push(rel);
            if (ext === 'csv') {
              deletedCsvMonth = input.month;
            }
          } catch (error) {
            if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
              throw error;
            }
          }
        }

        if (!deletedCsvMonth) {
          // 当月 CSV 早已不存在（如此前被单独删除），但该月已无归档时同样需要校正轮转缓存
          try {
            await stat(join(exportDir, `schedule-${input.month}.csv`));
          } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
              deletedCsvMonth = input.month;
            } else {
              throw error;
            }
          }
        }
      }

      let cascadedMonths: string[] = [];
      if (deletedCsvMonth) {
        const statePath = join(workspace, DEFAULT_STATE_PATH);
        cascadedMonths = await withStateLock(statePath, async () => {
          await unlink(resolveWorkspacePath(workspace, join(DEFAULT_HISTORY_DIR, `${deletedCsvMonth}.json`))).catch(
            () => undefined,
          );
          const cascaded = await cascadeRegenerateFutureMonths(workspace, deletedCsvMonth, statePath);
          await syncRotationState(workspace, statePath);
          return cascaded;
        });
      }

      return {
        deletedCount: deletedFiles.length,
        files: deletedFiles,
        cascadedMonths,
      };
    },
  };
}
