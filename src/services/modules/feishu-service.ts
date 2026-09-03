import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { FeishuClient, type FeishuClientLike } from '../../core/feishu-client.js';
import { assignmentsToFeishuEvents, matchStaffByFeishuName } from '../../core/feishu.js';
import {
  BITABLE_TABLE_SCHEMAS,
  assignmentsToBitableRecords,
  groupsToBitableRecords,
  rulesToBitableRecords,
  staffToBitableRecords,
} from '../../core/feishu-bitable.js';
import { readScheduleConfig, writeTextFileAtomic } from '../../core/schedule-store.js';
import { readState } from '../../core/state.js';
import { UserError } from '../../core/errors.js';
import type { ScheduleAssignment } from '../../core/types.js';
import {
  DEFAULT_CALENDAR_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_FEISHU_CONFIG_PATH,
  DEFAULT_FEISHU_STAFF_MAP_PATH,
  DEFAULT_FEISHU_SYNC_STATE_PATH,
  DEFAULT_STATE_PATH,
  feishuConcurrency,
  resolveWorkspacePath,
} from '../common.js';
import {
  loadMonthAssignmentsForExport,
  resolveLatestArchivedMonth,
} from './schedule-flow-service.js';
import type {
  FeishuConfigResult,
  FeishuDiagnosisResult,
  FeishuIntegrationOptions,
  FeishuMatchedStaff,
  FeishuStaffMatchesResult,
  FeishuStaffMatchView,
  FeishuSyncProgressPayload,
  FeishuUnmatchedStaff,
  InitFeishuBitableInput,
  InitFeishuBitableResult,
  SaveFeishuStaffMatchInput,
  SaveFeishuStaffMatchResult,
  SyncFeishuBitableInput,
  SyncFeishuBitableResult,
  SyncFeishuCalendarInput,
  SyncFeishuCalendarResult,
  SyncFeishuMetadataInput,
  SyncFeishuMetadataResult,
  UpdateFeishuConfigInput,
} from '../types.js';

export interface FeishuConfigFile {
  appId?: string;
  appSecret?: string;
}

interface FeishuStaffMapFile {
  mappings: Record<string, { openId: string; name: string; matchedAt: string }>;
}

interface FeishuSyncCalendarEntry {
  calendarId: string;
  name: string;
}

interface FeishuSyncEventEntry {
  calendarId: string;
  template: string;
  eventId: string;
  date: string;
  staffId: string;
  staffName: string;
}

interface FeishuSyncStateFile {
  calendars?: Record<string, FeishuSyncCalendarEntry>;
  calendarId?: string;
  months: Record<string, { syncedAt: string; events: FeishuSyncEventEntry[] }>;
}

export async function readFeishuConfig(workspace: string): Promise<FeishuConfigFile> {
  try {
    const parsed = JSON.parse(await readFile(join(workspace, DEFAULT_FEISHU_CONFIG_PATH), 'utf8')) as Partial<FeishuConfigFile>;
    return {
      appId: typeof parsed?.appId === 'string' ? parsed.appId : undefined,
      appSecret: typeof parsed?.appSecret === 'string' ? parsed.appSecret : undefined,
    };
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }

    return {};
  }
}

export async function writeFeishuConfig(workspace: string, config: FeishuConfigFile): Promise<void> {
  const path = join(workspace, DEFAULT_FEISHU_CONFIG_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeTextFileAtomic(path, `${JSON.stringify(config, null, 2)}\n`);
}

export function createFeishuClientProvider(workspace: string, feishu: FeishuIntegrationOptions | undefined): () => Promise<FeishuClientLike> {
  let cached: { key: string; client: FeishuClientLike } | undefined;
  return async () => {
    let credentials = feishu?.getCredentials ? await feishu.getCredentials() : undefined;
    if (!credentials) {
      const cfg = await readFeishuConfig(workspace);
      if (cfg.appId && cfg.appSecret) {
        credentials = { appId: cfg.appId, appSecret: cfg.appSecret };
      }
    }

    if (!credentials?.appId || !credentials?.appSecret) {
      throw new UserError('尚未配置飞书应用凭证。请先在「设置 → 飞书日历同步」中填写当前项目的 App ID / App Secret 并保存。');
    }

    const key = `${credentials.appId}|${credentials.appSecret}`;
    if (!cached || cached.key !== key) {
      cached = { key, client: feishu?.createClient ? feishu.createClient(credentials) : new FeishuClient(credentials) };
    }

    return cached.client;
  };
}

export async function readFeishuStaffMap(workspace: string): Promise<FeishuStaffMapFile> {
  try {
    const parsed = JSON.parse(await readFile(join(workspace, DEFAULT_FEISHU_STAFF_MAP_PATH), 'utf8')) as Partial<FeishuStaffMapFile>;
    if (parsed && typeof parsed === 'object' && parsed.mappings && typeof parsed.mappings === 'object') {
      return { mappings: parsed.mappings };
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }
  }

  return { mappings: {} };
}

export async function writeFeishuStaffMap(workspace: string, staffMap: FeishuStaffMapFile): Promise<void> {
  const path = join(workspace, DEFAULT_FEISHU_STAFF_MAP_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeTextFileAtomic(path, `${JSON.stringify(staffMap, null, 2)}\n`);
}

export async function readFeishuSyncState(workspace: string): Promise<FeishuSyncStateFile> {
  try {
    const parsed = JSON.parse(await readFile(join(workspace, DEFAULT_FEISHU_SYNC_STATE_PATH), 'utf8')) as Partial<FeishuSyncStateFile>;
    const months = parsed?.months && typeof parsed.months === 'object' ? parsed.months : {};
    const calendars = parsed?.calendars && typeof parsed.calendars === 'object' ? parsed.calendars : {};
    const calendarId = typeof parsed?.calendarId === 'string' ? parsed.calendarId : undefined;
    return { calendars, calendarId, months };
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }

    return { calendars: {}, months: {} };
  }
}

export async function writeFeishuSyncState(workspace: string, state: FeishuSyncStateFile): Promise<void> {
  const path = join(workspace, DEFAULT_FEISHU_SYNC_STATE_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeTextFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
}

export function uniqueStaffFromAssignments(assignments: ScheduleAssignment[]): Array<{ staffId: string; staffName: string }> {
  const names = new Map<string, string>();
  for (const assignment of assignments) {
    if (!names.has(assignment.staff_id)) {
      names.set(assignment.staff_id, assignment.staff_name);
    }
  }

  return [...names.entries()].map(([staffId, staffName]) => ({ staffId, staffName }));
}

export async function mapWithConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index];
      index += 1;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export function createFeishuService(workspace: string, feishuOptions?: FeishuIntegrationOptions) {
  const scoped = (path: string | undefined, fallback: string) => resolveWorkspacePath(workspace, path ?? fallback);
  const getFeishuClient = createFeishuClientProvider(workspace, feishuOptions);

  return {
    readFeishuConfig: async (): Promise<FeishuConfigResult> => {
      const cfg = await readFeishuConfig(workspace);
      return {
        appId: cfg.appId,
        hasSecret: Boolean(cfg.appSecret),
      };
    },

    updateFeishuConfig: async (input: UpdateFeishuConfigInput): Promise<FeishuConfigResult> => {
      const current = await readFeishuConfig(workspace);
      const appId = input.appId?.trim() || undefined;
      const appSecret = input.appSecret?.trim() || current.appSecret;
      const next: FeishuConfigFile = {
        ...(appId ? { appId } : {}),
        ...(appSecret ? { appSecret } : {}),
      };
      await writeFeishuConfig(workspace, next);
      return {
        appId: next.appId,
        hasSecret: Boolean(next.appSecret),
      };
    },

    diagnoseFeishu: async (): Promise<FeishuDiagnosisResult> => {
      const cfg = await readFeishuConfig(workspace);
      if (!cfg.appId || !cfg.appSecret) {
        return {
          ok: false,
          steps: [
            {
              name: '飞书应用凭据配置',
              status: 'fail',
              message: '尚未配置 App ID 与 App Secret。请先在「设置 → 飞书日历同步」中填写并保存。',
            },
          ],
          usersFound: 0,
          error: '尚未配置飞书应用凭据。',
        };
      }

      const client = new FeishuClient({ appId: cfg.appId, appSecret: cfg.appSecret });
      return client.diagnose();
    },

    listFeishuStaffMatches: async (): Promise<FeishuStaffMatchesResult> => {
      const client = await getFeishuClient();
      const schedule = await readScheduleConfig(scoped(undefined, DEFAULT_CONFIG_PATH));
      const staffMap = await readFeishuStaffMap(workspace);
      const staffTargets = Object.entries(schedule.staff).map(([id, staff]) => ({
        staffId: id,
        staffName: staff.name,
      }));

      const pendingTargets = staffTargets.filter((target) => !staffMap.mappings[target.staffId]);
      const users = await client.listUsers();
      let matchResult: ReturnType<typeof matchStaffByFeishuName> | undefined;

      if (pendingTargets.length > 0) {
        matchResult = matchStaffByFeishuName(pendingTargets, users);
        const matchedAt = new Date().toISOString();
        let changed = false;
        for (const target of pendingTargets) {
          const user = matchResult.matched[target.staffId];
          if (user) {
            staffMap.mappings[target.staffId] = { openId: user.openId, name: user.name, matchedAt };
            changed = true;
          }
        }
        if (changed) {
          await writeFeishuStaffMap(workspace, staffMap);
        }
      }

      const staff: FeishuStaffMatchView[] = Object.entries(schedule.staff).map(([id, item]) => {
        const mapping = staffMap.mappings[id];
        return {
          staffId: id,
          staffName: item.name,
          active: item.active !== false,
          ...(mapping ? { openId: mapping.openId, feishuName: mapping.name } : {}),
        };
      });

      const unmapped = staff.filter((item) => !item.openId).map((item) => ({ staffId: item.staffId, staffName: item.staffName }));
      let candidates: FeishuStaffMatchesResult['candidates'] = [];
      if (unmapped.length > 0) {
        matchResult ??= matchStaffByFeishuName(unmapped, users);
        candidates = matchResult.unmatched.map((item) => ({
          staffId: item.staffId,
          staffName: item.staffName,
          candidates: item.candidates.length > 0 ? item.candidates : users.slice(0, 30),
        }));
      }

      return { staff, candidates, allFeishuUsers: users };
    },

    saveFeishuStaffMatch: async (input: SaveFeishuStaffMatchInput): Promise<SaveFeishuStaffMatchResult> => {
      const schedule = await readScheduleConfig(scoped(undefined, DEFAULT_CONFIG_PATH));
      const staff = schedule.staff[input.staffId];
      if (!staff) {
        throw new UserError(`未找到人员 ${input.staffId}，人员配置可能已变更，请刷新后重试。`);
      }

      const staffMap = await readFeishuStaffMap(workspace);
      if (input.openId === null) {
        delete staffMap.mappings[input.staffId];
      } else {
        staffMap.mappings[input.staffId] = {
          openId: input.openId,
          name: input.feishuName ?? staff.name,
          matchedAt: new Date().toISOString(),
        };
      }

      await writeFeishuStaffMap(workspace, staffMap);
      return { staffId: input.staffId, openId: input.openId };
    },

    syncFeishuCalendar: async (
      input: SyncFeishuCalendarInput = {},
      onProgress?: (progress: FeishuSyncProgressPayload) => void,
    ): Promise<SyncFeishuCalendarResult> => {
      let month = input.month;
      if (!month) {
        month = await resolveLatestArchivedMonth(workspace);
        if (!month) {
          throw new UserError('当前工作区还没有已生成的排班文件。请指定月份（例如 2026-05），或先在编辑模式下生成排班。');
        }
      }
      if (!/^\d{4}-\d{2}$/.test(month)) {
        throw new UserError(`月份格式必须为 YYYY-MM，当前为：${month}`);
      }

      onProgress?.({
        month,
        stage: 'auth',
        current: 0,
        total: 100,
        message: '正在连接飞书开放平台身份认证...',
      });

      const client = await getFeishuClient();

      const assignments = await loadMonthAssignmentsForExport(workspace, month, {
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
      });
      if (assignments.length === 0) {
        throw new UserError(`${month} 没有排班记录，无法同步。请先生成该月排班。`);
      }

      // 1. 员工 → 飞书用户：优先用已有映射，缺的按姓名在通讯录自动匹配
      const staffTargets = uniqueStaffFromAssignments(assignments);
      const staffMap = await readFeishuStaffMap(workspace);
      const pendingTargets = staffTargets.filter((target) => !staffMap.mappings[target.staffId]);
      const autoMatched: FeishuMatchedStaff[] = [];
      let unmatched: FeishuUnmatchedStaff[] = [];

      if (pendingTargets.length > 0) {
        onProgress?.({
          month,
          stage: 'directory',
          current: 10,
          total: 100,
          message: `正在从飞书通讯录匹配未绑定员工（${pendingTargets.length} 位）...`,
        });
        const users = await client.listUsers();
        const matchResult = matchStaffByFeishuName(pendingTargets, users);
        const matchedAt = new Date().toISOString();
        for (const target of pendingTargets) {
          const user = matchResult.matched[target.staffId];
          if (user) {
            staffMap.mappings[target.staffId] = { openId: user.openId, name: user.name, matchedAt };
            autoMatched.push({ staffId: target.staffId, staffName: target.staffName, feishuName: user.name });
          }
        }
        unmatched = matchResult.unmatched;
        if (autoMatched.length > 0) {
          await writeFeishuStaffMap(workspace, staffMap);
        }
      }

      // 未匹配的员工继续保留在 unmatched 中以供汇总提示，不阻塞日历同步
      const finalUnmatched: FeishuUnmatchedStaff[] = staffTargets
        .filter((target) => !staffMap.mappings[target.staffId])
        .map((target) => ({ staffId: target.staffId, staffName: target.staffName, reason: 'not_found' as const, candidates: [] }));

      // 2. 提取排班草稿，识别涉及的所有排班模板
      const drafts = assignmentsToFeishuEvents(assignments, { month, scope: `${workspace}|${randomUUID()}` });
      const templatesUsed = [...new Set(drafts.map((d) => d.template))];

      onProgress?.({
        month,
        stage: 'calendar',
        current: 25,
        total: 100,
        message: `正在准备飞书排班日历（共 ${templatesUsed.length} 个模板：${templatesUsed.join('、')}）...`,
      });

      const syncState = await readFeishuSyncState(workspace);
      if (!syncState.calendars) {
        syncState.calendars = {};
      }

      // 为每个排班模板准备承载日历（不对任何人共享，仅作为日程容器；
      // 日程通过参与人邀请推送到当班员工的个人日历，每人只收到本人的值班）
      const calendarMap = new Map<string, string>(); // template -> calendarId
      for (const tpl of templatesUsed) {
        let entry = syncState.calendars[tpl];
        if (!entry || !entry.calendarId) {
          const calSummary = templatesUsed.length === 1 && (tpl === '通用排班' || tpl === '默认排班')
            ? '值班排班日历'
            : `值班日历 - ${tpl}`;
          const calDesc = `由 Easy Schedule 排班工具创建的【${tpl}】排班日历。日历本身不共享，当班员工会以日程邀请方式收到本人的值班安排。`;
          const calId = await client.createCalendar(calSummary, calDesc, 'private');
          entry = { calendarId: calId, name: calSummary };
          syncState.calendars[tpl] = entry;
          await writeFeishuSyncState(workspace, syncState);
        }
        calendarMap.set(tpl, entry.calendarId);
      }

      const primaryCalendarId = calendarMap.get(templatesUsed[0]) || syncState.calendarId || '';

      // 3. 清理该月旧日程（重新同步 = 先删后建，保证幂等）
      const previous = syncState.months[month];
      let deletedCount = 0;
      let deleteFailures = 0;
      if (previous && previous.events.length > 0) {
        const totalOld = previous.events.length;
        let cleaned = 0;
        await mapWithConcurrency(previous.events, feishuConcurrency, async (event) => {
          try {
            const targetCalId = event.calendarId || syncState.calendarId || primaryCalendarId;
            if (targetCalId) {
              await client.deleteEvent(targetCalId, event.eventId);
              deletedCount += 1;
            }
          } catch {
            deleteFailures += 1;
          }
          cleaned += 1;
          onProgress?.({
            month,
            stage: 'cleanup',
            current: 25 + Math.floor((cleaned / totalOld) * 15),
            total: 100,
            message: `正在清理历史旧日程 (${cleaned}/${totalOld})...`,
          });
        });
      }

      // 4. 按模板创建日程并向已绑定员工发送个人日历邀请
      const openIdByStaff = new Map(staffTargets.map((target) => [target.staffId, staffMap.mappings[target.staffId]?.openId]));
      const createdEvents: Array<{ calendarId: string; template: string; eventId: string; date: string; staffId: string; staffName: string }> = [];
      const createFailures: Array<{ date: string; staffName: string; message: string }> = [];
      let attendeeFailures = 0;
      let personalInvitedCount = 0;
      const totalDrafts = drafts.length;
      let completedDrafts = 0;

      onProgress?.({
        month,
        stage: 'creating',
        current: 40,
        total: 100,
        message: `开始同步当月 ${totalDrafts} 条排班日程至飞书（${templatesUsed.length} 个模板日历）...`,
      });

      await mapWithConcurrency(drafts, feishuConcurrency, async (draft) => {
        const calId = calendarMap.get(draft.template) || primaryCalendarId;
        try {
          const eventId = await client.createEvent({
            calendarId: calId,
            idempotencyKey: draft.idempotencyKey,
            summary: draft.summary,
            description: draft.description,
            date: draft.date,
            startTime: draft.startTime,
            endTime: draft.endTime,
            reminderMinutes: draft.reminderMinutes,
          });
          createdEvents.push({
            calendarId: calId,
            template: draft.template,
            eventId,
            date: draft.date,
            staffId: draft.staffId,
            staffName: draft.staffName,
          });

          const openId = openIdByStaff.get(draft.staffId);
          // 日程只推送给当班员工本人：以参与人邀请送入其个人日历，员工看不到他人值班
          if (openId) {
            try {
              await client.addAttendee(calId, eventId, openId);
              personalInvitedCount += 1;
            } catch {
              attendeeFailures += 1;
            }
          }
        } catch (error) {
          createFailures.push({ date: draft.date, staffName: draft.staffName, message: error instanceof Error ? error.message : String(error) });
        } finally {
          completedDrafts += 1;
          onProgress?.({
            month,
            stage: 'creating',
            current: 40 + Math.floor((completedDrafts / totalDrafts) * 55),
            total: 100,
            message: `正在同步日程 (${completedDrafts}/${totalDrafts})：已写入 ${createdEvents.length} 条...`,
          });
        }
      });

      if (createdEvents.length === 0 && createFailures.length > 0) {
        throw new UserError(`同步 ${month} 到飞书失败：${createFailures[0].message}`);
      }

      const syncedAt = new Date().toISOString();
      syncState.months[month] = { syncedAt, events: createdEvents };
      await writeFeishuSyncState(workspace, syncState);

      const templateCounts = new Map<string, number>();
      for (const e of createdEvents) {
        templateCounts.set(e.template, (templateCounts.get(e.template) ?? 0) + 1);
      }
      const syncedCalendars = templatesUsed.map((tpl) => ({
        template: tpl,
        calendarId: calendarMap.get(tpl) || '',
        count: templateCounts.get(tpl) ?? 0,
      }));

      onProgress?.({
        month,
        stage: 'done',
        current: 100,
        total: 100,
        message: `同步完成！已写入 ${createdEvents.length} 条日程，当班员工将各自收到本人的值班日程邀请。`,
      });

      return {
        status: 'synced',
        month,
        calendarId: primaryCalendarId,
        syncedCalendars,
        eventCount: drafts.length,
        createdCount: createdEvents.length,
        deletedCount,
        deleteFailures,
        attendeeFailures,
        createFailures,
        autoMatched,
        unmatchedStaff: finalUnmatched,
        personalInvitedCount,
        syncedAt,
      };
    },

    syncFeishuBitable: async (input: SyncFeishuBitableInput): Promise<SyncFeishuBitableResult> => {
      if (!input.appToken || !input.appToken.trim()) {
        throw new UserError('未指定飞书多维表格 App Token（appToken）。');
      }
      if (!input.tableId || !input.tableId.trim()) {
        throw new UserError('未指定飞书多维表格数据表 Table ID（tableId）。');
      }
      const appToken = input.appToken.trim();
      const tableId = input.tableId.trim();
      const mode = input.mode ?? 'replace';

      let month = input.month;
      if (!month) {
        month = await resolveLatestArchivedMonth(workspace);
        if (!month) {
          throw new UserError('当前工作区还没有已生成的排班文件。请指定月份（例如 2026-05），或先在编辑模式下生成排班。');
        }
      }
      if (!/^\d{4}-\d{2}$/.test(month)) {
        throw new UserError(`月份格式必须为 YYYY-MM，当前为：${month}`);
      }

      const client = await getFeishuClient();

      const assignments = await loadMonthAssignmentsForExport(workspace, month, {
        configPath: scoped(input.configPath, DEFAULT_CONFIG_PATH),
        calendarPath: scoped(input.calendarPath, DEFAULT_CALENDAR_PATH),
      });

      if (assignments.length === 0) {
        throw new UserError(`未找到 ${month} 月的有效排班数据。`);
      }

      const staffMap = await readFeishuStaffMap(workspace);
      const mappings: Record<string, { openId: string; name?: string }> = {};
      for (const [staffId, mapping] of Object.entries(staffMap.mappings)) {
        if (mapping?.openId) {
          mappings[staffId] = { openId: mapping.openId, name: mapping.name };
        }
      }

      const records = assignmentsToBitableRecords(assignments, {
        month,
        staffMap: mappings,
      });

      let deletedCount = 0;
      if (mode === 'replace') {
        try {
          const existingRecords = await client.listBitableRecords(appToken, tableId);
          const toDelete = existingRecords
            .filter((r) => {
              const f = r.fields as Record<string, unknown>;
              return f['月份'] === month || f['month'] === month;
            })
            .map((r) => r.record_id);

          if (toDelete.length > 0) {
            await client.batchDeleteBitableRecords(appToken, tableId, toDelete);
            deletedCount = toDelete.length;
          }
        } catch (err) {
          if (err instanceof UserError) throw err;
          throw new UserError(`读取或清理多维表格历史数据失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const createdIds = await client.batchCreateBitableRecords(appToken, tableId, records);

      return {
        status: 'synced',
        month,
        appToken,
        tableId,
        syncedCount: createdIds.length,
        deletedCount,
        syncedAt: new Date().toISOString(),
      };
    },

    syncFeishuMetadata: async (input: SyncFeishuMetadataInput): Promise<SyncFeishuMetadataResult> => {
      if (!input.appToken || !input.appToken.trim()) {
        throw new UserError('未指定飞书多维表格 App Token（appToken）。');
      }
      const appToken = input.appToken.trim();
      const mode = input.mode ?? 'replace';
      const staffTableId = input.staffTableId?.trim();
      const groupTableId = input.groupTableId?.trim();
      const ruleTableId = input.ruleTableId?.trim();

      if (!staffTableId && !groupTableId && !ruleTableId) {
        throw new UserError('请至少指定一个目标数据表 ID（staffTableId、groupTableId 或 ruleTableId）。');
      }

      const client = await getFeishuClient();
      const schedule = await readScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH));
      const state = await readState(scoped(undefined, DEFAULT_STATE_PATH));
      const staffMap = await readFeishuStaffMap(workspace);
      const mappings: Record<string, { openId: string; name?: string }> = {};
      for (const [staffId, mapping] of Object.entries(staffMap.mappings)) {
        if (mapping?.openId) {
          mappings[staffId] = { openId: mapping.openId, name: mapping.name };
        }
      }

      let syncedStaff = 0;
      let syncedGroups = 0;
      let syncedRules = 0;

      if (staffTableId) {
        const records = staffToBitableRecords(schedule, state, mappings);
        if (mode === 'replace') {
          const existing = await client.listBitableRecords(appToken, staffTableId);
          const toDelete = existing.map((r) => r.record_id);
          if (toDelete.length > 0) {
            await client.batchDeleteBitableRecords(appToken, staffTableId, toDelete);
          }
        }
        const created = await client.batchCreateBitableRecords(appToken, staffTableId, records);
        syncedStaff = created.length;
      }

      if (groupTableId) {
        const records = groupsToBitableRecords(schedule);
        if (mode === 'replace') {
          const existing = await client.listBitableRecords(appToken, groupTableId);
          const toDelete = existing.map((r) => r.record_id);
          if (toDelete.length > 0) {
            await client.batchDeleteBitableRecords(appToken, groupTableId, toDelete);
          }
        }
        const created = await client.batchCreateBitableRecords(appToken, groupTableId, records);
        syncedGroups = created.length;
      }

      if (ruleTableId) {
        const records = rulesToBitableRecords(schedule, state);
        if (mode === 'replace') {
          const existing = await client.listBitableRecords(appToken, ruleTableId);
          const toDelete = existing.map((r) => r.record_id);
          if (toDelete.length > 0) {
            await client.batchDeleteBitableRecords(appToken, ruleTableId, toDelete);
          }
        }
        const created = await client.batchCreateBitableRecords(appToken, ruleTableId, records);
        syncedRules = created.length;
      }

      return {
        status: 'synced',
        appToken,
        syncedStaff,
        syncedGroups,
        syncedRules,
        syncedAt: new Date().toISOString(),
      };
    },

    initFeishuBitable: async (input: InitFeishuBitableInput = {}): Promise<InitFeishuBitableResult> => {
      const client = await getFeishuClient();
      const baseName = input.name?.trim() || 'Easy Schedule 排班管理系统';

      // 1. 创建多维表格 Base
      const app = await client.createBitableApp(baseName, input.folderToken);
      const appToken = app.appToken;

      // 2. 依次创建 4 张标准子表
      const scheduleTableId = await client.createBitableTable(appToken, {
        name: BITABLE_TABLE_SCHEMAS.schedule.name,
        fields: BITABLE_TABLE_SCHEMAS.schedule.fields as unknown as Array<{ field_name: string; type: number }>,
      });

      const staffTableId = await client.createBitableTable(appToken, {
        name: BITABLE_TABLE_SCHEMAS.staff.name,
        fields: BITABLE_TABLE_SCHEMAS.staff.fields as unknown as Array<{ field_name: string; type: number }>,
      });

      const groupTableId = await client.createBitableTable(appToken, {
        name: BITABLE_TABLE_SCHEMAS.group.name,
        fields: BITABLE_TABLE_SCHEMAS.group.fields as unknown as Array<{ field_name: string; type: number }>,
      });

      const ruleTableId = await client.createBitableTable(appToken, {
        name: BITABLE_TABLE_SCHEMAS.rule.name,
        fields: BITABLE_TABLE_SCHEMAS.rule.fields as unknown as Array<{ field_name: string; type: number }>,
      });

      // 3. 清理默认空表
      try {
        if (app.defaultTableId && ![scheduleTableId, staffTableId, groupTableId, ruleTableId].includes(app.defaultTableId)) {
          await client.deleteBitableTable(appToken, app.defaultTableId);
        } else {
          const allTables = await client.listBitableTables(appToken);
          const defaultTable = allTables.find((t) => ![scheduleTableId, staffTableId, groupTableId, ruleTableId].includes(t.table_id));
          if (defaultTable) {
            await client.deleteBitableTable(appToken, defaultTable.table_id);
          }
        }
      } catch {
        // 忽略默认表清理异常
      }

      // 4. 自动执行元数据首批同步
      let syncedStaff = 0;
      let syncedGroups = 0;
      let syncedRules = 0;
      try {
        const schedule = await readScheduleConfig(scoped(undefined, DEFAULT_CONFIG_PATH));
        const state = await readState(scoped(undefined, DEFAULT_STATE_PATH));
        const staffMap = await readFeishuStaffMap(workspace);
        const mappings: Record<string, { openId: string; name?: string }> = {};
        for (const [staffId, mapping] of Object.entries(staffMap.mappings)) {
          if (mapping?.openId) {
            mappings[staffId] = { openId: mapping.openId, name: mapping.name };
          }
        }

        const staffRecords = staffToBitableRecords(schedule, state, mappings);
        const groupRecords = groupsToBitableRecords(schedule);
        const ruleRecords = rulesToBitableRecords(schedule, state);

        const createdStaff = await client.batchCreateBitableRecords(appToken, staffTableId, staffRecords);
        const createdGroups = await client.batchCreateBitableRecords(appToken, groupTableId, groupRecords);
        const createdRules = await client.batchCreateBitableRecords(appToken, ruleTableId, ruleRecords);

        syncedStaff = createdStaff.length;
        syncedGroups = createdGroups.length;
        syncedRules = createdRules.length;
      } catch {
        // 忽略初始同步数据异常
      }

      return {
        status: 'initialized',
        appToken,
        url: app.url,
        scheduleTableId,
        staffTableId,
        groupTableId,
        ruleTableId,
        syncedStaff,
        syncedGroups,
        syncedRules,
      };
    },
  };
}
