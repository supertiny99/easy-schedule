import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { expandMonthDays } from '../../core/calendar.js';
import { loadConfigBundle, resolveCalendarForYear } from '../../core/config.js';
import { readCalendarConfig } from '../../core/calendar-store.js';
import {
  assignmentsToIcsCalendar,
  countIcsEvents,
  csvToMarkdown,
  exportScheduleToExcelBuffer,
  exportYearScheduleToExcelBuffer,
  parseCsvToAssignments,
  toCsv,
} from '../../core/exporters.js';
import { generateSchedule } from '../../core/generate.js';
import { readScheduleConfig, writeTextFileAtomic } from '../../core/schedule-store.js';
import { selectFromGroup } from '../../core/rotation.js';
import { matchRulesForDay } from '../../core/rules.js';
import { withStateLock, writeState } from '../../core/state.js';
import { UserError } from '../../core/errors.js';
import type {
  CalendarConfig,
  GroupConfig,
  RotationState,
  ScheduleAssignment,
  ScheduleConfig,
} from '../../core/types.js';
import {
  DEFAULT_ARCHIVES_PATH,
  DEFAULT_CALENDAR_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_EXPORT_DIR,
  DEFAULT_HISTORY_DIR,
  DEFAULT_STATE_PATH,
  defaultHolidayYear,
  defaultScheduleOutputPath,
  inferFormat,
  resolveWorkspacePath,
  scanScheduleOutputDir,
} from '../common.js';
import type {
  DescribeMonthInput,
  DescribeMonthResult,
  ExportExcelInput,
  ExportExcelResult,
  ExportIcsInput,
  ExportIcsResult,
  GenerateScheduleInput,
  GenerateScheduleResult,
  PreviewScheduleInput,
  PreviewScheduleResult,
  SetMonthArchivedInput,
  SetMonthArchivedResult,
  SkipAndShiftInput,
  SkipAndShiftResult,
  UndoScheduleInput,
  UndoScheduleResult,
} from '../types.js';

export interface ScheduleSnapshot {
  id: string;
  timestamp: string;
  description: string;
  csvContent: string | null;
  /** 旧版快照遗留字段，仅作兼容保留；轮转缓存一律以归档链重算为准 */
  state?: RotationState;
}

export interface BuildScheduleInput {
  workspace: string;
  configPath: string;
  calendarPath: string;
  month: string;
}

export async function readArchives(workspace: string): Promise<string[]> {
  const p = resolveWorkspacePath(workspace, DEFAULT_ARCHIVES_PATH);
  try {
    const raw = await readFile(p, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeArchives(workspace: string, archives: string[]): Promise<void> {
  const p = resolveWorkspacePath(workspace, DEFAULT_ARCHIVES_PATH);
  await mkdir(dirname(p), { recursive: true });
  await writeTextFileAtomic(p, `${JSON.stringify([...new Set(archives)].sort(), null, 2)}\n`);
}

export async function readSnapshots(workspace: string, month: string): Promise<ScheduleSnapshot[]> {
  const p = resolveWorkspacePath(workspace, join(DEFAULT_HISTORY_DIR, `${month}.json`));
  try {
    const raw = await readFile(p, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeSnapshots(workspace: string, month: string, snapshots: ScheduleSnapshot[]): Promise<void> {
  const p = resolveWorkspacePath(workspace, join(DEFAULT_HISTORY_DIR, `${month}.json`));
  await mkdir(dirname(p), { recursive: true });
  const capped = snapshots.slice(-20);
  await writeTextFileAtomic(p, `${JSON.stringify(capped, null, 2)}\n`);
}

export async function recordSnapshot(workspace: string, month: string, desc: string): Promise<void> {
  const csvPath = resolveWorkspacePath(workspace, join(DEFAULT_EXPORT_DIR, `schedule-${month}.csv`));
  let csvContent: string | null = null;
  try {
    csvContent = await readFile(csvPath, 'utf8');
  } catch {
    csvContent = null;
  }
  const snapshots = await readSnapshots(workspace, month);
  snapshots.push({
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    description: desc,
    csvContent,
  });
  await writeSnapshots(workspace, month, snapshots);
}

export async function resolveLatestArchivedMonth(workspace: string): Promise<string | undefined> {
  const root = resolveWorkspacePath(workspace, '.');
  const files = await Promise.all([scanScheduleOutputDir(root, root), scanScheduleOutputDir(join(root, DEFAULT_EXPORT_DIR), root)]);
  return files
    .flat()
    .filter((file): file is NonNullable<typeof file> => Boolean(file))
    .map((file) => file.month)
    .sort()
    .at(-1);
}

export async function loadMonthAssignmentsForExport(
  workspace: string,
  month: string,
  paths: { configPath: string; calendarPath: string },
): Promise<ScheduleAssignment[]> {
  const csvPath = join(workspace, DEFAULT_EXPORT_DIR, `schedule-${month}.csv`);
  try {
    return parseCsvToAssignments(await readFile(csvPath, 'utf8'));
  } catch {
    // 没有归档文件时退回动态预览（不写入轮转状态）
  }

  // 没有归档文件时退回链式动态预览（与草稿预览一致，不写入轮转状态）
  return (
    await buildChainedSchedule({
      workspace,
      configPath: paths.configPath,
      calendarPath: paths.calendarPath,
      month,
    })
  ).assignments;
}

interface ArchiveRuleRef {
  id: string;
  group: string;
}

// exports 目录下已生成排班的月份（schedule-YYYY-MM.csv，升序）。
async function listGeneratedMonths(workspace: string): Promise<string[]> {
  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
  let dirents: Dirent[] = [];
  try {
    dirents = await readdir(exportDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const months: string[] = [];
  for (const dirent of dirents) {
    if (!dirent.isFile()) continue;
    const match = /^schedule-(\d{4}-\d{2})\.csv$/.exec(dirent.name);
    if (match) months.push(match[1]);
  }
  return months.sort();
}

// YYYY-MM 的下一个月（跨年进位）。
function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const monthIdx = Number(month.slice(5, 7));
  return monthIdx === 12 ? `${year + 1}-01` : `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
}

function collectRuleRefs(schedule: ScheduleConfig): ArchiveRuleRef[] {
  const allRules: ArchiveRuleRef[] = [];
  for (const template of Object.values(schedule.templates)) {
    for (const slot of template.slots) {
      for (const rule of slot.rules) {
        allRules.push({ id: rule.id, group: rule.group });
      }
    }
  }
  return allRules;
}

// 从归档 CSV 链推导各规则的轮转游标：按月份从新到旧扫描，取最近一份包含该规则
// 记录的归档，游标 = 最后一名入选者的下一位（选满 count 时游标恰好停在最后一名
// 入选者之后，中间跳过的人员不影响该等式，因此推导是精确的）；链上没有任何记录
// 的规则从 0 起。归档链是轮转的唯一真相来源。
async function deriveRotationFromArchives(
  workspace: string,
  schedule: ScheduleConfig,
  beforeMonth?: string,
): Promise<RotationState> {
  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
  let months: string[] = [];
  try {
    const dirents = await readdir(exportDir, { withFileTypes: true });
    for (const d of dirents) {
      if (!d.isFile()) continue;
      const match = /^schedule-(\d{4}-\d{2})\.csv$/.exec(d.name);
      if (match && (beforeMonth === undefined || match[1] < beforeMonth)) {
        months.push(match[1]);
      }
    }
  } catch {
    // exports directory may not exist
  }

  months.sort().reverse(); // 最近的排在最前

  const allRules = collectRuleRefs(schedule);
  const resultRotation: Record<string, number> = {};
  const unresolvedRules = new Set(allRules.map((r) => r.id));

  for (const month of months) {
    if (unresolvedRules.size === 0) break;
    try {
      const csvContent = await readFile(join(exportDir, `schedule-${month}.csv`), 'utf8');
      const assignments = parseCsvToAssignments(csvContent);
      for (const rule of allRules) {
        if (!unresolvedRules.has(rule.id)) continue;
        const group = schedule.groups[rule.group];
        if (!group || group.members.length === 0) continue;

        const ruleAssignments = assignments.filter((a) => a.rule_id === rule.id);
        if (ruleAssignments.length > 0) {
          const lastOne = ruleAssignments[ruleAssignments.length - 1];
          const lastIdx = group.members.indexOf(lastOne.staff_id);
          if (lastIdx !== -1) {
            resultRotation[rule.id] = (lastIdx + 1) % group.members.length;
            unresolvedRules.delete(rule.id);
          }
        }
      }
    } catch {
      // ignore unreadable csv
    }
  }

  for (const ruleId of unresolvedRules) {
    resultRotation[ruleId] = 0;
  }

  return { rotation: resultRotation };
}

// 进入 month 月的轮转起点：只由该月之前已存在的归档决定（不含该月自身），
// 不读取任何增量状态，因此重排任意月份（包括链上第一个月）都是幂等的。
export async function resolveInitialStateForMonth(
  workspace: string,
  month: string,
  schedule: ScheduleConfig,
): Promise<RotationState> {
  return deriveRotationFromArchives(workspace, schedule, month);
}

// 用剩余的全部归档重算轮转游标，供删除归档、同步缓存等场景使用。
export async function recomputeRotationFromArchives(
  workspace: string,
  schedule: ScheduleConfig,
): Promise<RotationState> {
  return deriveRotationFromArchives(workspace, schedule);
}

// state.json 是可随时从归档链重建的缓存，这是全项目唯一的缓存写入口：
// 任何归档 CSV 变更（生成/重排/调班/轮空/删除/撤销）落盘后调用一次。
// 调用方需持有 withStateLock。
export async function syncRotationState(workspace: string, statePath: string): Promise<RotationState> {
  const schedule = await readScheduleConfig(resolveWorkspacePath(workspace, DEFAULT_CONFIG_PATH));
  const state = await recomputeRotationFromArchives(workspace, schedule);
  await writeState(statePath, state);
  return state;
}

export async function cascadeRegenerateFutureMonths(
  workspace: string,
  fromMonth: string,
  statePath: string,
  targetRuleId?: string,
): Promise<string[]> {
  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
  const archives = await readArchives(workspace);
  const archivesSet = new Set(archives);

  let dirents: Dirent[] = [];
  try {
    dirents = await readdir(exportDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const futureMonths: string[] = [];
  for (const d of dirents) {
    if (!d.isFile()) continue;
    const match = /^schedule-(\d{4}-\d{2})\.csv$/.exec(d.name);
    if (match && match[1] > fromMonth) {
      futureMonths.push(match[1]);
    }
  }

  futureMonths.sort(); // 严格按时间先后依次重新推导

  const regeneratedMonths: string[] = [];
  for (const m of futureMonths) {
    if (archivesSet.has(m)) {
      continue;
    }

    const csvPath = join(exportDir, `schedule-${m}.csv`);

    // 记录快照以便可撤销
    await recordSnapshot(workspace, m, `因 ${fromMonth} 调整自动级联更新 ${m} 排班`);

    if (targetRuleId) {
      // 单规则精准级联顺延：只重新推导 targetRuleId 的排班，其他规则 100% 保持不动
      const bundle = await loadConfigBundle({
        configPath: resolveWorkspacePath(workspace, DEFAULT_CONFIG_PATH),
        calendarPath: resolveWorkspacePath(workspace, DEFAULT_CALENDAR_PATH),
        month: m,
      });
      const initialState = await resolveInitialStateForMonth(workspace, m, bundle.schedule);

      let existingAssignments: ScheduleAssignment[] = [];
      try {
        const csvContent = await readFile(csvPath, 'utf8');
        existingAssignments = parseCsvToAssignments(csvContent);
      } catch {
        // 如果文件不存在则跳过
      }

      const otherRuleAssignments = existingAssignments.filter((a) => a.rule_id !== targetRuleId);
      const allDays = expandMonthDays(m, bundle.calendar);
      let currentCursor = initialState.rotation[targetRuleId] ?? 0;
      const targetNewAssignments: ScheduleAssignment[] = [];

      for (const day of allDays) {
        const matched = matchRulesForDay(bundle.schedule, day).find((match) => match.rule.id === targetRuleId);
        if (!matched) {
          continue;
        }

        const group = bundle.schedule.groups[matched.rule.group];
        if (!group) continue;
        const unavailableStaffIds = new Set(
          group.members.filter((staffId) => bundle.schedule.staff[staffId]?.active === false),
        );
        const selection = selectFromGroup({
          date: day.date,
          ruleId: matched.rule.id,
          groupId: matched.rule.group,
          members: group.members,
          count: matched.rule.count,
          unavailableStaffIds,
          state: { rotation: { [targetRuleId]: currentCursor } },
        });

        currentCursor = selection.nextCursor;

        for (const staffId of selection.selectedStaffIds) {
          const staff = bundle.schedule.staff[staffId];
          targetNewAssignments.push({
            date: day.date,
            weekday: day.weekday,
            day_type: day.day_type,
            tags: day.tags,
            template: matched.templateName,
            slot: matched.slotName,
            rule_id: matched.rule.id,
            group: matched.rule.group,
            staff_id: staffId,
            staff_name: staff ? staff.name : staffId,
          });
        }
      }

      const ruleOrderMap = new Map<string, number>();
      let orderIdx = 0;
      for (const template of Object.values(bundle.schedule.templates)) {
        for (const slot of template.slots) {
          for (const rule of slot.rules) {
            ruleOrderMap.set(rule.id, orderIdx++);
          }
        }
      }

      const combinedAssignments = [...otherRuleAssignments, ...targetNewAssignments].sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        const orderA = ruleOrderMap.get(a.rule_id) ?? 999;
        const orderB = ruleOrderMap.get(b.rule_id) ?? 999;
        return orderA - orderB;
      });

      await writeTextFileAtomic(csvPath, toCsv(combinedAssignments));
      regeneratedMonths.push(m);
    } else {
      // 重新推导该月份排班（buildSchedule 会自动通过 resolveInitialStateForMonth 从其前一个已排月份提取最新交接棒）
      const result = await buildSchedule({
        workspace,
        configPath: resolveWorkspacePath(workspace, DEFAULT_CONFIG_PATH),
        calendarPath: resolveWorkspacePath(workspace, DEFAULT_CALENDAR_PATH),
        month: m,
      });

      await writeTextFileAtomic(csvPath, toCsv(result.assignments));
      regeneratedMonths.push(m);
    }
  }

  return regeneratedMonths;
}

export async function buildSchedule(input: BuildScheduleInput) {
  const bundle = await loadConfigBundle(input);
  const state: RotationState = await resolveInitialStateForMonth(input.workspace, input.month, bundle.schedule);
  return generateSchedule({ ...bundle, month: input.month, state });
}

// 草稿月的链式推导：从最后一个已生成月的月末游标起，把中间所有未生成月依次纯函数
// 推进到目标月，使任意草稿月都衔接上一份草稿——与"依次正式生成到该月"（生成时会
// 自动补齐中间月）的结果严格一致。归档链仍是轮转的唯一真相，本函数只用于预览展示，
// 从不落盘；对已生成月和更早月份，行为与 buildSchedule 完全相同。
export async function buildChainedSchedule(input: BuildScheduleInput) {
  const bundle = await loadConfigBundle(input);
  let state: RotationState = await resolveInitialStateForMonth(input.workspace, input.month, bundle.schedule);
  const lastGenerated = (await listGeneratedMonths(input.workspace)).at(-1);
  if (lastGenerated !== undefined && lastGenerated < input.month) {
    const archives = new Set(await readArchives(input.workspace));
    for (let m = nextMonth(lastGenerated); m < input.month; m = nextMonth(m)) {
      if (archives.has(m)) continue; // 归档月 CSV 缺失属异常数据，不模拟锁定月份
      const intermediate = await loadConfigBundle({ ...input, month: m });
      state = generateSchedule({ ...intermediate, month: m, state }).nextState;
    }
  }
  return generateSchedule({ ...bundle, month: input.month, state });
}

// 跨月正式生成时自动补齐 (lastGenerated, month) 之间缺失的月份并落盘，保证已生成链
// 无空洞、草稿只存在于链条末端，跨月生成才能精确衔接上月月末游标。返回实际补齐的
// 月份（升序）。调用方需持有 withStateLock。
async function fillGeneratedMonthGaps(
  workspace: string,
  month: string,
  configPath: string,
  calendarPath: string,
): Promise<string[]> {
  const lastGenerated = (await listGeneratedMonths(workspace)).at(-1);
  if (lastGenerated === undefined || lastGenerated >= month) return [];
  const archives = new Set(await readArchives(workspace));
  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
  const filled: string[] = [];
  for (let m = nextMonth(lastGenerated); m < month; m = nextMonth(m)) {
    if (archives.has(m)) continue; // 归档月被外部删除 CSV 属异常数据，不回写锁定月份
    const result = await buildSchedule({ workspace, configPath, calendarPath, month: m });
    await writeTextFileAtomic(join(exportDir, `schedule-${m}.csv`), toCsv(result.assignments));
    filled.push(m);
  }
  return filled;
}

/**
 * 修复历史导入的排班明细中缺失或失效的规则引用。
 * 旧版备份导入的 CSV 不带 rule_id/group（或已不在当前配置中），轮空顺延等依赖规则
 * 身份的操作会报"未找到规则对应的分组"。这里按"当天条件匹配的规则 + 人员分组成员
 * 关系"反推回填（与导入转换同语义），跳过已归档月份。返回修复过的月份。
 */
export async function repairLegacyRuleReferences(workspace: string): Promise<string[]> {
  let schedule: ScheduleConfig;
  try {
    schedule = await readScheduleConfig(resolveWorkspacePath(workspace, DEFAULT_CONFIG_PATH));
  } catch {
    return [];
  }
  let calendar: CalendarConfig | undefined;
  try {
    calendar = await readCalendarConfig(resolveWorkspacePath(workspace, DEFAULT_CALENDAR_PATH));
  } catch {
    calendar = undefined;
  }

  const configRuleIds = new Set<string>();
  for (const template of Object.values(schedule.templates)) {
    for (const slot of template.slots) {
      for (const rule of slot.rules) {
        configRuleIds.add(rule.id);
      }
    }
  }

  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
  let dirents: Dirent[] = [];
  try {
    dirents = await readdir(exportDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const archives = new Set(await readArchives(workspace));
  const months = dirents
    .filter((d) => d.isFile())
    .map((d) => /^schedule-(\d{4}-\d{2})\.csv$/.exec(d.name)?.[1])
    .filter((m): m is string => Boolean(m))
    .filter((m) => !archives.has(m))
    .sort();

  const repairedMonths: string[] = [];
  for (const month of months) {
    const csvPath = join(exportDir, `schedule-${month}.csv`);
    let assignments: ScheduleAssignment[];
    try {
      assignments = parseCsvToAssignments(await readFile(csvPath, 'utf8'));
    } catch {
      continue;
    }
    if (assignments.length === 0) continue;

    const unknown = assignments.filter((a) => !a.rule_id || !configRuleIds.has(a.rule_id));
    if (unknown.length === 0) continue;

    const monthYear = Number(month.slice(0, 4));
    const monthCalendar = calendar && calendar.year === monthYear ? calendar : resolveCalendarForYear(monthYear, calendar);
    const dayByDate = new Map(expandMonthDays(month, monthCalendar).map((day) => [day.date, day]));

    let changed = false;
    for (const assignment of unknown) {
      const day = dayByDate.get(assignment.date);
      if (!day) continue;
      const candidates = matchRulesForDay(schedule, day).filter(
        (match) => schedule.groups[match.rule.group]?.members.includes(assignment.staff_id),
      );
      if (candidates.length === 0) continue;
      const picked =
        candidates.find((m) => m.templateName === assignment.template && m.slotName === assignment.slot) ??
        candidates.find((m) => m.templateName === assignment.template) ??
        candidates.find((m) => m.slotName === assignment.slot);
      // 模板与班次都对不上时不强行改写，宁可保留原样
      if (!picked) continue;
      assignment.rule_id = picked.rule.id;
      assignment.group = picked.rule.group;
      changed = true;
    }

    if (changed) {
      await recordSnapshot(workspace, month, `修复 ${month} 排班中缺失的规则引用`);
      await writeTextFileAtomic(csvPath, toCsv(assignments));
      repairedMonths.push(month);
    }
  }

  if (repairedMonths.length > 0) {
    const resolvedStatePath = resolveWorkspacePath(workspace, DEFAULT_STATE_PATH);
    await withStateLock(resolvedStatePath, async () => {
      await syncRotationState(workspace, resolvedStatePath);
    });
  }

  return repairedMonths;
}

export interface CalendarStaleMonth {
  month: string;
  /** 该月内排班记录的 day_type 与当前日历不一致的日期 */
  dates: string[];
}

/**
 * 扫描已生成的月份排班，找出与当前日历矛盾的记录。
 * 典型场景：生成时某天还是节假日（排了假期值班），之后日历订正为调休补班的工作日，
 * 旧 CSV 不会自我修正，需要检测出来提醒或自动重排。
 */
export async function detectStaleScheduleMonths(
  workspace: string,
  calendar: CalendarConfig,
  candidateMonths?: string[],
): Promise<CalendarStaleMonth[]> {
  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
  let dirents: Dirent[] = [];
  try {
    dirents = await readdir(exportDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const months = dirents
    .filter((d) => d.isFile())
    .map((d) => /^schedule-(\d{4}-\d{2})\.csv$/.exec(d.name)?.[1])
    .filter((m): m is string => Boolean(m))
    .filter((m) => !candidateMonths || candidateMonths.includes(m))
    .sort();

  const staleMonths: CalendarStaleMonth[] = [];
  for (const month of months) {
    let assignments: ScheduleAssignment[];
    try {
      assignments = parseCsvToAssignments(await readFile(join(exportDir, `schedule-${month}.csv`), 'utf8'));
    } catch {
      continue;
    }
    if (assignments.length === 0) continue;

    // 与 loadConfigBundle 一致：跨年月份按内置离线库解析日历，避免误报
    const monthYear = Number(month.slice(0, 4));
    const monthCalendar = calendar.year === monthYear ? calendar : resolveCalendarForYear(monthYear, calendar);
    const dayTypeByDate = new Map(expandMonthDays(month, monthCalendar).map((day) => [day.date, day.day_type]));
    const dates = [
      ...new Set(
        assignments
          .filter((a) => dayTypeByDate.get(a.date) !== undefined && a.day_type !== dayTypeByDate.get(a.date))
          .map((a) => a.date),
      ),
    ].sort();
    if (dates.length > 0) {
      staleMonths.push({ month, dates });
    }
  }

  return staleMonths;
}

export interface CalendarHealResult {
  /** 检测到的与当前日历矛盾的月份（含已归档、未处理的） */
  staleMonths: CalendarStaleMonth[];
  /** 实际重排过的月份（含级联重排的后续月份） */
  healedMonths: string[];
}

/**
 * 日历写入（同步/导入/单日编辑）后调用：把与当前日历矛盾的已生成月份自动重排。
 * 最早的矛盾月未归档则重排它；无论它是否归档，其后的未归档月份全部级联重排，
 * 保证归档链推导的轮转游标前后衔接。已归档月份保持只读，由 describeMonth 报告 staleDates。
 */
export async function healSchedulesForCalendarChange(
  workspace: string,
  statePath: string,
  description: string,
): Promise<CalendarHealResult> {
  const resolvedStatePath = resolveWorkspacePath(workspace, statePath);
  const calendar = await readCalendarConfig(resolveWorkspacePath(workspace, DEFAULT_CALENDAR_PATH));
  const staleMonths = await detectStaleScheduleMonths(workspace, calendar);
  if (staleMonths.length === 0) {
    return { staleMonths, healedMonths: [] };
  }

  const archives = new Set(await readArchives(workspace));
  const healedMonths: string[] = [];
  const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);

  await withStateLock(resolvedStatePath, async () => {
    // 找到最早的矛盾月：未归档则重排它，作为级联起点
    const first = staleMonths[0];
    if (!archives.has(first.month)) {
      await recordSnapshot(workspace, first.month, `${description}：自动重排 ${first.month} 以匹配新日历`);
      const result = await buildSchedule({
        workspace,
        configPath: resolveWorkspacePath(workspace, DEFAULT_CONFIG_PATH),
        calendarPath: resolveWorkspacePath(workspace, DEFAULT_CALENDAR_PATH),
        month: first.month,
      });
      await writeTextFileAtomic(join(exportDir, `schedule-${first.month}.csv`), toCsv(result.assignments));
      healedMonths.push(first.month);
    }
    const cascadeFrom = first.month;

    // 起点之后的未归档月份（含其余矛盾月）统一级联重排，保持轮转衔接
    const cascaded = await cascadeRegenerateFutureMonths(workspace, cascadeFrom, resolvedStatePath);
    healedMonths.push(...cascaded.filter((m) => !healedMonths.includes(m)));

    await syncRotationState(workspace, resolvedStatePath);
  });

  return { staleMonths, healedMonths };
}

export function createScheduleFlowService(workspace: string) {
  const scoped = (path: string | undefined, fallback: string) => resolveWorkspacePath(workspace, path ?? fallback);

  return {
    previewSchedule: async (input: PreviewScheduleInput): Promise<PreviewScheduleResult> => {
      const result = await buildChainedSchedule({
        workspace,
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
        month: input.month,
      });
      const csv = toCsv(result.assignments);
      const format = input.format ?? 'md';
      const content = format === 'json' ? '' : format === 'csv' ? csv : csvToMarkdown(csv);
      return { format, content, assignments: result.assignments, nextState: result.nextState, explanations: result.explanations };
    },

    generateSchedule: async (input: GenerateScheduleInput): Promise<GenerateScheduleResult> => {
      const outPath = input.outPath ?? defaultScheduleOutputPath(input.month, input.format ?? 'csv');
      const resolvedOutPath = resolveWorkspacePath(workspace, outPath);
      const format = input.format ?? inferFormat(resolvedOutPath);
      const statePath = input.statePath ?? DEFAULT_STATE_PATH;
      const resolvedStatePath = scoped(statePath, DEFAULT_STATE_PATH);

      let cleanedFutureMonths: string[] = [];
      const filledMonths: string[] = [];
      await withStateLock(resolvedStatePath, async () => {
        // 如果之前已经存在该月排班，记录快照以便可撤销
        const csvPath = scoped(undefined, join(DEFAULT_EXPORT_DIR, `schedule-${input.month}.csv`));
        try {
          const statRes = await stat(csvPath);
          if (statRes.isFile()) {
            await recordSnapshot(workspace, input.month, `重新生成 ${input.month} 排班`);
          }
        } catch {
          // not found, no previous snapshot needed
        }

        // 跨月生成先自动补齐中间未生成月份，保证轮转链无空洞（草稿只允许在链条末端）
        filledMonths.push(
          ...(await fillGeneratedMonthGaps(
            workspace,
            input.month,
            scoped(input.configPath, DEFAULT_CONFIG_PATH),
            scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
          )),
        );

        const result = await buildSchedule({
          workspace,
          configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
          calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
          month: input.month,
        });
        const csv = toCsv(result.assignments);
        const content =
          format === 'json'
            ? `${JSON.stringify({ assignments: result.assignments, nextState: result.nextState, explanations: result.explanations }, null, 2)}\n`
            : format === 'md'
              ? csvToMarkdown(csv)
              : csv;

        await writeTextFileAtomic(resolvedOutPath, content);

        // 如果启用 cleanFuture（默认 true），扫描并清理大于 input.month 的排班文件与记录
        const shouldCleanFuture = input.cleanFuture ?? true;
        if (shouldCleanFuture) {
          const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
          try {
            const dirents = await readdir(exportDir, { withFileTypes: true });
            const archives = await readArchives(workspace);
            let archivesChanged = false;
            const archivesSet = new Set(archives);

            for (const dirent of dirents) {
              if (!dirent.isFile()) continue;
              const match = /^schedule-(\d{4}-\d{2})\.csv$/.exec(dirent.name);
              if (match) {
                const m = match[1];
                if (m > input.month) {
                  cleanedFutureMonths.push(m);
                  await unlink(join(exportDir, dirent.name)).catch(() => undefined);
                  if (archivesSet.delete(m)) {
                    archivesChanged = true;
                  }
                  // 清理对应月份的历史快照
                  const histPath = resolveWorkspacePath(workspace, join(DEFAULT_HISTORY_DIR, `${m}.json`));
                  await unlink(histPath).catch(() => undefined);
                }
              }
            }

            if (archivesChanged) {
              await writeArchives(workspace, [...archivesSet]);
            }
          } catch {
            // exports directory may not exist
          }
        }

        // 归档链已变更，从剩余归档重建轮转缓存（state.json 只是可重建的缓存）
        await syncRotationState(workspace, resolvedStatePath);
      });
      return { outPath, statePath, format, cleanedFutureMonths: cleanedFutureMonths.sort(), filledMonths };
    },

    describeMonth: async (input: DescribeMonthInput): Promise<DescribeMonthResult> => {
      const bundle = await loadConfigBundle({
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
        month: input.month,
      });

      const days = expandMonthDays(input.month, bundle.calendar);
      const preferArchive = input.preferArchive ?? true;
      const csvPath = scoped(undefined, join(DEFAULT_EXPORT_DIR, `schedule-${input.month}.csv`));
      const archives = await readArchives(workspace);
      const isMonthArchived = archives.includes(input.month);
      const snapshots = await readSnapshots(workspace, input.month);
      const canUndo = snapshots.length > 0 && !isMonthArchived;

      if (preferArchive) {
        try {
          const csvStat = await stat(csvPath);
          if (csvStat.isFile()) {
            const csvContent = await readFile(csvPath, 'utf8');
            const assignments = parseCsvToAssignments(csvContent);
            // 已生成月份按 CSV 展示，但日历可能在其生成后发生过订正（如补班日曾按节假日排班）；
            // 报告与当前日历 day_type 不一致的日期，供 UI 提示修正
            const dayTypeByDate = new Map(days.map((day) => [day.date, day.day_type]));
            const staleDates = [
              ...new Set(
                assignments
                  .filter((a) => dayTypeByDate.get(a.date) !== undefined && a.day_type !== dayTypeByDate.get(a.date))
                  .map((a) => a.date),
              ),
            ].sort();
            return {
              month: input.month,
              calendarYear: bundle.calendar.year,
              days,
              assignments,
              explanations: [],
              status: isMonthArchived ? 'archived' : 'scheduled',
              isScheduled: true,
              isArchived: isMonthArchived,
              canUndo,
              staleDates,
              archivedAt: csvStat.mtime.toISOString(),
              archivePath: relative(workspace, csvPath),
            };
          }
        } catch {
          // archive not found or unreadable, fallback to dynamic preview
        }
      }

      // 草稿预览按链式模拟：衔接之前所有未生成月的月末游标，
      // 与"依次正式生成到该月"的结果严格一致（生成会自动补齐中间月）
      const result = await buildChainedSchedule({
        workspace,
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
        month: input.month,
      });
      return {
        month: input.month,
        calendarYear: bundle.calendar.year,
        days,
        assignments: result.assignments,
        explanations: result.explanations,
        status: 'draft',
        isScheduled: false,
        isArchived: false,
        canUndo: false,
      };
    },

    skipAndShift: async (input: SkipAndShiftInput): Promise<SkipAndShiftResult> => {
      const configPath = scoped(input.configPath, DEFAULT_CONFIG_PATH);
      const calendarPath = scoped(input.calendarPath, DEFAULT_CALENDAR_PATH);
      const statePath = scoped(input.statePath, DEFAULT_STATE_PATH);
      const csvPath = scoped(undefined, join(DEFAULT_EXPORT_DIR, `schedule-${input.month}.csv`));

      // 旧版导入的明细可能缺失规则引用，先自愈再操作，避免"未找到规则对应的分组"
      await repairLegacyRuleReferences(workspace);

      let csvContent: string;
      try {
        csvContent = await readFile(csvPath, 'utf8');
      } catch {
        throw new UserError(`未找到 ${input.month} 的排班记录，请先正式生成排班。`);
      }

      const archives = await readArchives(workspace);
      if (archives.includes(input.month)) {
        throw new UserError(`${input.month} 排班已归档锁定，如需修改请先解除归档。`);
      }

      const bundle = await loadConfigBundle({ configPath, calendarPath, month: input.month });
      const allDays = expandMonthDays(input.month, bundle.calendar);
      const existingAssignments = parseCsvToAssignments(csvContent);

      const targetAssignment = existingAssignments.find(
        (a) =>
          a.date === input.date &&
          a.slot === input.slot &&
          a.staff_id === input.staffId &&
          (!input.ruleId || a.rule_id === input.ruleId),
      );

      if (!targetAssignment) {
        throw new UserError(`未找到 ${input.date} 班次【${input.slot}】对应人员 ${input.staffId} 的排班记录。`);
      }

      const targetRuleId = targetAssignment.rule_id;
      let targetGroup: GroupConfig | undefined;
      for (const t of Object.values(bundle.schedule.templates)) {
        for (const slot of t.slots) {
          const r = slot.rules.find((rule) => rule.id === targetRuleId);
          if (r) {
            targetGroup = bundle.schedule.groups[r.group];
            break;
          }
        }
      }
      if (!targetGroup) {
        throw new UserError(
          targetRuleId
            ? `未找到规则【${targetRuleId}】对应的分组，该规则可能已被删除或重命名，请检查排班配置。`
            : `该排班记录缺少规则信息且无法自动识别，请检查排班配置（模板【${targetAssignment.template}】）或重新导入备份。`,
        );
      }
      const startIndex = targetGroup.members.indexOf(input.staffId);
      if (startIndex === -1) {
        throw new UserError(`员工 ${targetAssignment.staff_name} 不属于规则 ${targetRuleId} 对应的分组成员中。`);
      }

      let updatedCount = 0;
      let nextDutyDate: string | undefined;
      let cascadedMonths: string[] = [];

      await withStateLock(statePath, async () => {
        // 记录轮空前快照以便撤销
        await recordSnapshot(
          workspace,
          input.month,
          `轮空顺延：${input.date}【${targetRuleId}】${targetAssignment.staff_name} 轮空并顺延`,
        );

        // 严格按规则隔离：其他规则的所有排班记录保持 100% 不变
        const otherRuleAssignments = existingAssignments.filter((a) => a.rule_id !== targetRuleId);
        const targetBeforeAssignments = existingAssignments.filter(
          (a) => a.rule_id === targetRuleId && a.date < input.date,
        );
        const targetOnDayKeptAssignments = existingAssignments.filter(
          (a) => a.rule_id === targetRuleId && a.date === input.date && a !== targetAssignment,
        );
        const targetAfterNewAssignments: ScheduleAssignment[] = [];

        // 目标规则在 input.date 当天轮空，游标保持为 startIndex（即指向被轮空的 input.staffId）
        let currentCursor = startIndex;

        // input.date 之后的每一天，如果命中目标规则，则依次选人推进
        for (const day of allDays) {
          if (day.date <= input.date) {
            continue;
          }

          const matched = matchRulesForDay(bundle.schedule, day).find((m) => m.rule.id === targetRuleId);
          if (!matched) {
            continue;
          }

          if (!nextDutyDate) {
            nextDutyDate = day.date;
          }

          const group = bundle.schedule.groups[matched.rule.group];
          const unavailableStaffIds = new Set(
            group.members.filter((staffId) => bundle.schedule.staff[staffId]?.active === false),
          );
          const selection = selectFromGroup({
            date: day.date,
            ruleId: matched.rule.id,
            groupId: matched.rule.group,
            members: group.members,
            count: matched.rule.count,
            unavailableStaffIds,
            state: { rotation: { [targetRuleId]: currentCursor } },
          });

          currentCursor = selection.nextCursor;

          for (const staffId of selection.selectedStaffIds) {
            const staff = bundle.schedule.staff[staffId];
            targetAfterNewAssignments.push({
              date: day.date,
              weekday: day.weekday,
              day_type: day.day_type,
              tags: day.tags,
              template: matched.templateName,
              slot: matched.slotName,
              rule_id: matched.rule.id,
              group: matched.rule.group,
              staff_id: staffId,
              staff_name: staff.name,
            });
          }
        }

        const ruleOrderMap = new Map<string, number>();
        let orderIdx = 0;
        for (const template of Object.values(bundle.schedule.templates)) {
          for (const slot of template.slots) {
            for (const rule of slot.rules) {
              ruleOrderMap.set(rule.id, orderIdx++);
            }
          }
        }

        const combinedAssignments = [
          ...otherRuleAssignments,
          ...targetBeforeAssignments,
          ...targetOnDayKeptAssignments,
          ...targetAfterNewAssignments,
        ].sort((a, b) => {
          if (a.date !== b.date) return a.date.localeCompare(b.date);
          const orderA = ruleOrderMap.get(a.rule_id) ?? 999;
          const orderB = ruleOrderMap.get(b.rule_id) ?? 999;
          return orderA - orderB;
        });

        updatedCount = targetAfterNewAssignments.length;

        await writeTextFileAtomic(csvPath, toCsv(combinedAssignments));

        // 级联自动更新后续所有已生成的排班月份
        const cascade = input.cascade ?? true;
        if (cascade) {
          cascadedMonths = await cascadeRegenerateFutureMonths(workspace, input.month, statePath, targetRuleId);
        } else {
          const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
          try {
            const dirents = await readdir(exportDir, { withFileTypes: true });
            for (const d of dirents) {
              if (!d.isFile()) continue;
              const match = /^schedule-(\d{4}-\d{2})\.csv$/.exec(d.name);
              if (match && match[1] > input.month && !archives.includes(match[1])) {
                await unlink(join(exportDir, d.name)).catch(() => undefined);
              }
            }
          } catch {
            // ignore
          }
        }

        // 归档链已变更，从剩余归档重建轮转缓存
        await syncRotationState(workspace, statePath);
      });

      return {
        month: input.month,
        skippedDate: input.date,
        slot: input.slot,
        skippedStaffId: input.staffId,
        skippedStaffName: targetAssignment.staff_name,
        nextDutyDate,
        updatedAssignmentsCount: updatedCount,
        cascadedMonths,
      };
    },

    undoSchedule: async (input: UndoScheduleInput): Promise<UndoScheduleResult> => {
      const statePath = scoped(input.statePath, DEFAULT_STATE_PATH);
      const csvPath = scoped(undefined, join(DEFAULT_EXPORT_DIR, `schedule-${input.month}.csv`));
      const archives = await readArchives(workspace);
      if (archives.includes(input.month)) {
        throw new UserError(`${input.month} 排班已归档锁定，无法撤销修改。`);
      }

      const snapshots = await readSnapshots(workspace, input.month);
      if (snapshots.length === 0) {
        throw new UserError(`当前月份【${input.month}】没有可撤销的操作步骤。`);
      }

      const lastSnapshot = snapshots.pop()!;
      const cascadedRestoredMonths: string[] = [];

      await withStateLock(statePath, async () => {
        if (lastSnapshot.csvContent !== null) {
          await writeTextFileAtomic(csvPath, lastSnapshot.csvContent);
        } else {
          await unlink(csvPath).catch(() => undefined);
        }
        await writeSnapshots(workspace, input.month, snapshots);

        // 联动撤销因本月级联产生的未来月份快照
        const exportDir = resolveWorkspacePath(workspace, DEFAULT_EXPORT_DIR);
        try {
          const historyDir = resolveWorkspacePath(workspace, DEFAULT_HISTORY_DIR);
          const dirents = await readdir(historyDir, { withFileTypes: true });
          for (const d of dirents) {
            if (!d.isFile()) continue;
            const match = /^(\d{4}-\d{2})\.json$/.exec(d.name);
            if (match && match[1] > input.month) {
              const futureMonth = match[1];
              const futureSnaps = await readSnapshots(workspace, futureMonth);
              if (futureSnaps.length > 0) {
                const topSnap = futureSnaps[futureSnaps.length - 1];
                if (topSnap.description.startsWith(`因 ${input.month} 调整自动级联更新`)) {
                  futureSnaps.pop();
                  const futureCsv = join(exportDir, `schedule-${futureMonth}.csv`);
                  if (topSnap.csvContent !== null) {
                    await writeTextFileAtomic(futureCsv, topSnap.csvContent);
                  } else {
                    await unlink(futureCsv).catch(() => undefined);
                  }
                  await writeSnapshots(workspace, futureMonth, futureSnaps);
                  cascadedRestoredMonths.push(futureMonth);
                }
              }
            }
          }
        } catch {
          // history directory may not exist
        }

        // 归档链已变更，从剩余归档重建轮转缓存（而不是还原快照里的旧缓存）
        await syncRotationState(workspace, statePath);
      });

      return {
        month: input.month,
        restoredDescription: lastSnapshot.description,
        canUndo: snapshots.length > 0,
        cascadedRestoredMonths,
      };
    },

    setMonthArchived: async (input: SetMonthArchivedInput): Promise<SetMonthArchivedResult> => {
      const archives = await readArchives(workspace);
      const set = new Set(archives);
      if (input.archived) {
        set.add(input.month);
      } else {
        set.delete(input.month);
      }
      await writeArchives(workspace, [...set]);
      return { month: input.month, archived: input.archived };
    },

    exportExcel: async (input: ExportExcelInput = {}): Promise<ExportExcelResult> => {
      const configPath = scoped(input.configPath, DEFAULT_CONFIG_PATH);
      const calendarPath = scoped(input.calendarPath, DEFAULT_CALENDAR_PATH);
      const calendar = await readCalendarConfig(calendarPath);
      const exportDir = scoped(undefined, DEFAULT_EXPORT_DIR);
      await mkdir(exportDir, { recursive: true });

      const orgName = input.organizationName ?? '';

      if (input.month) {
        const month = input.month;
        const csvPath = join(exportDir, `schedule-${month}.csv`);
        let assignments: ScheduleAssignment[] = [];
        try {
          const csvContent = await readFile(csvPath, 'utf8');
          assignments = parseCsvToAssignments(csvContent);
        } catch {
          const generated = await buildSchedule({ workspace, configPath, calendarPath, month });
          assignments = generated.assignments;
        }

        const buffer = await exportScheduleToExcelBuffer(month, assignments, calendar, { organizationName: orgName });
        const [yearStr, monthStr] = month.split('-');
        const defaultFileName = `${yearStr}年值班表-${parseInt(monthStr, 10)}月.xlsx`;
        const outFullPath = input.outPath ? scoped(input.outPath, defaultFileName) : join(exportDir, defaultFileName);

        await writeFile(outFullPath, buffer);
        return {
          outPath: relative(workspace, outFullPath).replaceAll('\\', '/'),
          month,
          rowCount: assignments.length,
        };
      }

      const year = input.year ?? calendar.year ?? defaultHolidayYear;
      const monthAssignmentsMap = new Map<string, ScheduleAssignment[]>();

      for (let m = 1; m <= 12; m++) {
        const month = `${year}-${String(m).padStart(2, '0')}`;
        const csvPath = join(exportDir, `schedule-${month}.csv`);
        try {
          const csvContent = await readFile(csvPath, 'utf8');
          monthAssignmentsMap.set(month, parseCsvToAssignments(csvContent));
        } catch {
          try {
            const generated = await buildSchedule({ workspace, configPath, calendarPath, month });
            monthAssignmentsMap.set(month, generated.assignments);
          } catch {
            monthAssignmentsMap.set(month, []);
          }
        }
      }

      const buffer = await exportYearScheduleToExcelBuffer(year, monthAssignmentsMap, calendar, { organizationName: orgName });
      const defaultFileName = `${year}年值班表-全年打印版.xlsx`;
      const outFullPath = input.outPath ? scoped(input.outPath, defaultFileName) : join(exportDir, defaultFileName);

      await writeFile(outFullPath, buffer);
      return {
        outPath: relative(workspace, outFullPath).replaceAll('\\', '/'),
        year,
        rowCount: Array.from(monthAssignmentsMap.values()).reduce((sum, list) => sum + list.length, 0),
      };
    },

    exportIcs: async (input: ExportIcsInput = {}): Promise<ExportIcsResult> => {
      const exportDir = scoped(undefined, DEFAULT_EXPORT_DIR);
      let month = input.month;
      if (!month) {
        month = await resolveLatestArchivedMonth(workspace);
        if (!month) {
          throw new UserError('当前工作区还没有已生成的排班文件。请指定月份（例如 2026-05），或先在编辑模式下生成排班。');
        }
      }

      const assignments = await loadMonthAssignmentsForExport(workspace, month, {
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
      });

      let filtered = assignments;
      let staffName: string | undefined;
      if (input.staffName) {
        const query = input.staffName;
        const exactMatches = assignments.filter((assignment) => assignment.staff_name === query);
        const fuzzyMatches = exactMatches.length > 0 ? [] : assignments.filter((assignment) => assignment.staff_name.includes(query));
        const target = exactMatches.length > 0 ? exactMatches : fuzzyMatches;
        const names = [...new Set(target.map((assignment) => assignment.staff_name))];

        if (names.length !== 1) {
          const available = [...new Set(assignments.map((assignment) => assignment.staff_name))];
          if (names.length === 0) {
            throw new UserError(`在 ${month} 排班中未找到人员「${query}」。当月参与排班的人员：${available.join('、')}。`);
          }

          throw new UserError(`「${query}」匹配到多位人员：${names.join('、')}。请使用完整姓名。`);
        }

        filtered = target;
        staffName = names[0];
      }

      const defaultFileName = staffName ? `schedule-${month}-${staffName}.ics` : `schedule-${month}.ics`;
      const outFullPath = input.outPath ? scoped(input.outPath, defaultFileName) : join(exportDir, defaultFileName);
      await mkdir(exportDir, { recursive: true });
      const content = assignmentsToIcsCalendar(filtered, {
        calendarName: staffName ? `${month} 排班 - ${staffName}` : `${month} 排班`,
      });
      await writeFile(outFullPath, content, 'utf8');

      return {
        outPath: relative(workspace, outFullPath).replaceAll('\\', '/'),
        month,
        ...(staffName ? { staffName } : {}),
        eventCount: countIcsEvents(filtered),
      };
    },
  };
}
