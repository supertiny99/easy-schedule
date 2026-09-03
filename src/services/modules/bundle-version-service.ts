import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { readCalendarConfig, writeCalendarConfig } from '../../core/calendar-store.js';
import { readScheduleConfig, writeScheduleConfig } from '../../core/schedule-store.js';
import { readState, writeState } from '../../core/state.js';
import { UserError } from '../../core/errors.js';
import type {
  CalendarConfig,
  DayType,
  GroupConfig,
  RotationState,
  RuleConfig,
  ScheduleConfig,
  TemplateConfig,
} from '../../core/types.js';
import {
  DEFAULT_CALENDAR_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_EXPORT_DIR,
  DEFAULT_STATE_PATH,
  fileExists,
  resolveWorkspacePath,
} from '../common.js';
import {
  readArchives,
  writeArchives,
} from './schedule-flow-service.js';
import {
  readFeishuConfig,
  readFeishuStaffMap,
  readFeishuSyncState,
  writeFeishuConfig,
  writeFeishuStaffMap,
  writeFeishuSyncState,
} from './feishu-service.js';
import type {
  ExportBundleInput,
  ExportBundleResult,
  FeishuIntegrationOptions,
  ImportBundleInput,
  ImportBundleResult,
  ParsedBundleSummary,
  WorkspaceBundle,
  WorkspaceBundleFeishu,
} from '../types.js';

/**
 * 将备份包编码为非明文格式：JSON → encodeURIComponent → Base64。
 * 包装层仅保留少量明文元信息（项目名/导出时间）便于识别文件，
 * 解码与 decodeBundlePayload 的 _encoded 分支配对，导入链路无需感知。
 */
export function encodeBundlePayload(bundle: WorkspaceBundle): string {
  const wrapper = {
    _encoded: true,
    format: 'easy-schedule-bundle',
    bundleVersion: bundle.version,
    projectName: bundle.projectName,
    exportedAt: bundle.exportedAt,
    data: Buffer.from(encodeURIComponent(JSON.stringify(bundle)), 'utf8').toString('base64'),
  };
  return `${JSON.stringify(wrapper, null, 2)}\n`;
}

export function decodeBundlePayload(rawData: unknown): Record<string, unknown> {
  let parsed: unknown = rawData;
  if (typeof rawData === 'string') {
    const trimmed = rawData.trim();
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      try {
        const urlDecoded = Buffer.from(trimmed, 'base64').toString('utf-8');
        parsed = JSON.parse(decodeURIComponent(urlDecoded));
      } catch {
        throw new UserError('导入文件内容不是合法的 JSON 格式。');
      }
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new UserError('导入文件内容不是合法的 JSON 对象。');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj._encoded === true && typeof obj.data === 'string') {
    try {
      const urlDecoded = Buffer.from(obj.data, 'base64').toString('utf-8');
      let jsonStr: string;
      try {
        jsonStr = decodeURIComponent(urlDecoded);
      } catch {
        jsonStr = decodeURIComponent(urlDecoded.replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
      }
      return JSON.parse(jsonStr) as Record<string, unknown>;
    } catch (err) {
      throw new UserError(`解密历史排班备份数据失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return obj;
}

export interface NormalizedScheduleBundle {
  format: 'native' | 'legacy_json';
  version: string;
  projectName?: string;
  schedule: ScheduleConfig;
  calendar?: CalendarConfig;
  state?: RotationState;
  feishu?: WorkspaceBundleFeishu;
  outputs: Array<{ name: string; content: string }>;
  archivedMonths: string[];
  months: string[];
  scheduleRecordsCount: number;
  summary: {
    staffCount: number;
    groupCount: number;
    templateCount: number;
    ruleCount: number;
    calendarYear?: number;
    hasState: boolean;
    outputCount: number;
    hasFeishu: boolean;
    months: string[];
    scheduleRecordsCount: number;
  };
}

export function normalizeScheduleBundle(inputData: unknown): NormalizedScheduleBundle {
  const data = decodeBundlePayload(inputData);

  // 1. Native WorkspaceBundle 格式
  if ('schedule' in data && typeof data.schedule === 'object' && data.schedule !== null) {
    const nativeBundle = data as unknown as WorkspaceBundle;
    const schedule = nativeBundle.schedule || { staff: {}, groups: {}, templates: {} };
    const staffCount = Object.keys(schedule.staff || {}).length;
    const groupCount = Object.keys(schedule.groups || {}).length;
    const templateCount = Object.keys(schedule.templates || {}).length;
    const ruleCount = Object.values(schedule.templates || {}).reduce(
      (sum, t) => sum + (t.slots || []).reduce((sSum, s) => sSum + (s.rules || []).length, 0),
      0,
    );
    const outputs = Array.isArray(nativeBundle.outputs) ? nativeBundle.outputs : [];
    const months = outputs
      .map((o) => {
        const m = o.name.match(/schedule-(\d{4}-\d{2})\.(?:csv|json)/);
        return m ? m[1] : undefined;
      })
      .filter((m): m is string => Boolean(m));

    return {
      format: 'native',
      version: nativeBundle.version || '2.0.0',
      projectName: nativeBundle.projectName,
      schedule,
      calendar: nativeBundle.calendar,
      state: nativeBundle.state,
      feishu:
        nativeBundle.feishu && typeof nativeBundle.feishu === 'object'
          ? (nativeBundle.feishu as WorkspaceBundleFeishu)
          : undefined,
      outputs,
      archivedMonths: [],
      months: [...new Set(months)].sort(),
      scheduleRecordsCount: outputs.length,
      summary: {
        staffCount,
        groupCount,
        templateCount,
        ruleCount,
        calendarYear: nativeBundle.calendar?.year,
        hasState: Boolean(nativeBundle.state && Object.keys(nativeBundle.state.rotation || {}).length > 0),
        outputCount: outputs.length,
        hasFeishu: Boolean(nativeBundle.feishu && typeof nativeBundle.feishu === 'object'),
        months: [...new Set(months)].sort(),
        scheduleRecordsCount: outputs.length,
      },
    };
  }

  // 2. Legacy JSON (如 easy-schedule-backup-2026-05-26.json)
  if ('staff' in data && Array.isArray(data.staff)) {
    // 2.1 Staff
    const staffMap: Record<string, { name: string; active?: boolean }> = {};
    const staffNameById: Record<string, string> = {};
    for (const s of (data.staff as Array<{ id?: string; name: string; status?: string; active?: boolean }>) || []) {
      const id = s.id || `STAFF_${randomUUID().slice(0, 8)}`;
      const active = s.active !== false && s.status !== 'inactive';
      staffMap[id] = {
        name: s.name,
        ...(active ? {} : { active: false }),
      };
      staffNameById[id] = s.name;
    }

    // 2.2 Groups
    const groupsMap: Record<string, GroupConfig> = {};
    const groupIdToName: Record<string, string> = {};
    for (const g of (data.groups as Array<{ id?: string; name: string; members?: string[] }>) || []) {
      const name = (g.name || g.id || '分组').trim();
      if (g.id) groupIdToName[g.id] = name;
      groupIdToName[name] = name;
      groupsMap[name] = {
        members: g.members || [],
      };
    }

    // 2.3 Templates & Rules
    const templatesMap: Record<string, TemplateConfig> = {};
    const templateNameById: Record<string, string> = {};
    const seenRuleIds = new Set<string>();
    const legacyRuleIdMap = new Map<string, string>();

    const generateFriendlyRuleId = (
      templateName: string,
      slotName: string,
      groupName: string,
      rawRule: any,
    ): string => {
      const originalId = (rawRule.id || '').trim();
      const isMachineId =
        !originalId ||
        /^rule-\d+-[a-z0-9]+$/i.test(originalId) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(originalId) ||
        /^rule-[a-z0-9]{6,12}$/i.test(originalId);

      if (!isMachineId && !seenRuleIds.has(originalId)) {
        seenRuleIds.add(originalId);
        return originalId;
      }

      const df = rawRule.dateFilter || rawRule.when || {};
      let condLabel = '';
      const weekdayMap: Record<string, string> = {
        monday: '周一',
        tuesday: '周二',
        wednesday: '周三',
        thursday: '周四',
        friday: '周五',
        saturday: '周六',
        sunday: '周日',
      };

      if (df.weekdays?.length === 1 || df.weekday) {
        const wd = df.weekdays?.[0] || df.weekday;
        condLabel = `${weekdayMap[wd] || wd}休息日`;
      } else if (df.holidayCategories?.includes('major_holidays') || (df.tags && df.tags.includes('major_holidays'))) {
        condLabel = '重大节日';
      } else if (df.dayTypes?.includes('holiday') || df.holiday) {
        condLabel = '节假日';
      } else if (df.dayTypes?.includes('restday') || df.rest_day) {
        condLabel = '休息日';
      } else if (df.dayTypes?.includes('workday')) {
        condLabel = '工作日';
      }

      const basePart = groupName || slotName || templateName || '规则';
      const candidate = condLabel ? `${basePart}·${condLabel}` : (groupName ? `${groupName}轮转` : `${slotName || templateName}规则`);

      let uniqueId = candidate;
      let counter = 2;
      while (seenRuleIds.has(uniqueId)) {
        uniqueId = `${candidate}-${counter++}`;
      }
      seenRuleIds.add(uniqueId);
      return uniqueId;
    };

    const legacyTemplateSlug = (t: { id?: string; name: string }): string => {
      if (t.name === '大厅值班') return 'lobby_duty';
      if (t.name === '假期值班') return 'holiday_duty';
      if (t.name === '早晚班') return 'morning_evening';
      if (t.id && /^[a-zA-Z0-9_-]+$/.test(t.id)) return t.id;
      return t.name.replace(/\s+/g, '_');
    };

    for (const t of (data.templates as Array<any>) || []) {
      const key = legacyTemplateSlug(t);
      if (t.id) templateNameById[t.id] = t.name;
      templateNameById[key] = t.name;

      if (Array.isArray(t.slots) && t.slots.length > 0) {
        templatesMap[key] = {
          name: t.name,
          slots: t.slots.map((s: any) => ({
            name: s.name,
            rules: (s.rules || []).map((r: any) => {
              const groupName = groupIdToName[r.group || r.groupId || ''] || r.group || Object.keys(groupsMap)[0] || '';
              const ruleId = generateFriendlyRuleId(t.name, s.name, groupName, r);
              if (r.id) legacyRuleIdMap.set(r.id, ruleId);
              return {
                id: ruleId,
                group: groupName,
                count: r.count ?? 1,
                when: r.when,
              };
            }),
          })),
        };
      } else {
        const rawRules = Array.isArray(t.rules) ? t.rules : [];

        const convertedRules = rawRules.map((r: any) => {
          const groupName =
            groupIdToName[r.selectedGroups?.[0]] ||
            r.selectedGroups?.[0] ||
            r.group ||
            Object.keys(groupsMap)[0] ||
            '';

          const ruleId = generateFriendlyRuleId(t.name, t.name, groupName, r);
          if (r.id) legacyRuleIdMap.set(r.id, ruleId);

          const ruleObj: any = {
            id: ruleId,
          };

          const df = r.dateFilter || r.when;
          if (df) {
            const when: any = {};
            const dayTypes: string[] = [];
            if (df.dayTypes?.includes('restday') || df.rest_day) {
              dayTypes.push('rest_day');
            }
            if (df.dayTypes?.includes('holiday') || df.holiday) {
              dayTypes.push('holiday');
            }
            if (df.dayTypes?.includes('workday') && !df.rest_day && !df.holiday) {
              dayTypes.push('workday');
            }
            if (dayTypes.length > 0) {
              when.day_types = dayTypes;
            }
            const weekdays = df.weekdays?.length ? df.weekdays : df.weekday ? [df.weekday] : [];
            if (weekdays.length > 0) {
              when.weekdays = weekdays;
            }
            if (df.holidayCategories?.length) {
              when.include_tags = df.holidayCategories;
            }
            if (df.excludeHolidayCategories?.length) {
              when.exclude_tags = df.excludeHolidayCategories;
            }
            if (Object.keys(when).length > 0) {
              ruleObj.when = when;
            }
          }

          ruleObj.group = groupName;
          ruleObj.count = r.staffConfig?.count ?? r.count ?? 1;

          return ruleObj;
        });

        templatesMap[key] = {
          name: t.name,
          slots: [
            {
              name: t.name,
              rules: convertedRules,
            },
          ],
        };
      }
    }

    const schedule: ScheduleConfig = {
      staff: staffMap,
      groups: groupsMap,
      templates: templatesMap,
    };

    // 2.4 Extract Schedule Months & Year
    const rawSchedules = Array.isArray(data.schedules) ? (data.schedules as Array<any>) : [];
    const scheduleMonths = [...new Set(rawSchedules.map((s) => s.month || (s.date ? s.date.slice(0, 7) : '')).filter(Boolean))].sort();

    // 2.5 Calendar
    let calendar: CalendarConfig | undefined;
    if (Array.isArray(data.holidays)) {
      let primaryYear = 2026;
      if (scheduleMonths.length > 0) {
        const parsedYear = parseInt(scheduleMonths[0].slice(0, 4), 10);
        if (!isNaN(parsedYear)) {
          primaryYear = parsedYear;
        }
      } else {
        const yearsFound = (data.holidays as Array<{ date?: string }>)
          .map((h) => (h.date ? parseInt(h.date.slice(0, 4), 10) : NaN))
          .filter((y) => !isNaN(y));
        if (yearsFound.length > 0) {
          primaryYear = Math.max(...yearsFound);
        }
      }
      const dates: Record<string, { day_type: DayType; tags: string[] }> = {};
      for (const h of data.holidays as Array<{ date?: string; isWorkday?: boolean; category?: string; tags?: string[] }>) {
        if (!h.date) continue;
        const year = parseInt(h.date.slice(0, 4), 10);
        if (year === primaryYear) {
          if (h.isWorkday) {
            dates[h.date] = {
              day_type: 'workday',
              tags: ['adjusted_workday'],
            };
          } else {
            dates[h.date] = {
              day_type: 'holiday',
              tags: [h.category, ...(h.tags || [])].filter((t): t is string => Boolean(t)),
            };
          }
        }
      }
      calendar = {
        year: primaryYear,
        dates,
      };
    } else if (data.holidays && typeof data.holidays === 'object') {
      const h = data.holidays as { year?: number; dates?: Record<string, any> };
      calendar = {
        year: h.year || new Date().getFullYear(),
        dates: h.dates || {},
      };
    } else if (data.calendar && typeof data.calendar === 'object') {
      calendar = data.calendar as CalendarConfig;
    }

    // 2.6 Schedules to CSV Outputs
    const outputs: Array<{ name: string; content: string }> = [];
    const archivedMonthsSet = new Set<string>();
    const monthsMap = new Map<string, Array<any>>();

    const weekdayCnToEn: Record<string, string> = {
      '周一': 'monday',
      '周二': 'tuesday',
      '周三': 'wednesday',
      '周四': 'thursday',
      '周五': 'friday',
      '周六': 'saturday',
      '周日': 'sunday',
      '星期一': 'monday',
      '星期二': 'tuesday',
      '星期三': 'wednesday',
      '星期四': 'thursday',
      '星期五': 'friday',
      '星期六': 'saturday',
      '星期日': 'sunday',
    };

    const weekdayFromDate = (dateStr: string): string => {
      const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      const d = new Date(dateStr);
      return days[d.getDay()] || 'monday';
    };

    // 旧版明细（schedules）不记录规则 id，需按模板 + 日期条件 + 人员分组成员关系反推
    const templateConfigByName = new Map<string, TemplateConfig>();
    const configRuleIds = new Set<string>();
    const configRulesGroupById = new Map<string, string>();
    for (const t of Object.values(templatesMap)) {
      templateConfigByName.set(t.name, t);
      for (const s of t.slots) {
        for (const r of s.rules) {
          configRuleIds.add(r.id);
          configRulesGroupById.set(r.id, r.group);
        }
      }
    }

    const legacyRuleMatchesDay = (rule: RuleConfig, dayType: DayType, weekday: string, tags: string[]): boolean => {
      const when = rule.when;
      if (!when) {
        return true;
      }
      if (when.day_types?.length && !when.day_types.includes(dayType)) {
        return false;
      }
      if (when.rest_day !== undefined && when.rest_day !== (dayType === 'rest_day')) {
        return false;
      }
      if (when.holiday !== undefined && when.holiday !== (dayType === 'holiday')) {
        return false;
      }
      if (when.weekdays?.length && !(when.weekdays as string[]).includes(weekday)) {
        return false;
      }
      if (when.weekday && when.weekday !== weekday) {
        return false;
      }
      if (when.include_tags?.length && !when.include_tags.some((t) => tags.includes(t))) {
        return false;
      }
      if (when.exclude_tags?.length && when.exclude_tags.some((t) => tags.includes(t))) {
        return false;
      }
      return true;
    };

    const inferLegacyRule = (
      templateName: string,
      staffId: string,
      dayType: DayType,
      weekday: string,
      tags: string[],
    ): RuleConfig | undefined => {
      const template = templateConfigByName.get(templateName);
      if (!template) {
        return undefined;
      }
      const rules = template.slots.flatMap((s) => s.rules);
      const dayMatched = rules.filter((r) => legacyRuleMatchesDay(r, dayType, weekday, tags));
      let candidates = dayMatched.length > 0 ? dayMatched : rules;
      const groupMatched = candidates.filter((r) => groupsMap[r.group]?.members.includes(staffId));
      if (groupMatched.length > 0) {
        candidates = groupMatched;
      }
      return candidates[0];
    };

    for (const item of rawSchedules) {
      if (!item.date) continue;
      const month = item.month || item.date.slice(0, 7);
      if (!monthsMap.has(month)) {
        monthsMap.set(month, []);
      }
      monthsMap.get(month)!.push(item);
      if (item.archived) {
        archivedMonthsSet.add(month);
      }
    }

    const sortedMonths = Array.from(monthsMap.keys()).sort();
    for (const month of sortedMonths) {
      const items = monthsMap.get(month)!;
      items.sort((a, b) => a.date.localeCompare(b.date));
      const lines = ['date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name'];
      for (const it of items) {
        const weekday = weekdayCnToEn[it.weekday] || weekdayFromDate(it.date);
        const dayType = it.dayType === 'workday' ? 'workday' : (it.dayType === 'holiday' ? 'holiday' : 'rest_day');
        const tags = it.holidayName ? it.holidayName.replace(/,/g, ' ') : (calendar?.dates[it.date]?.tags.join(';') || '');
        const tName = templateNameById[it.templateId] || it.template || it.shiftType || '排班';
        const slotName = it.slot || tName;
        const staffName = staffNameById[it.staffId] || it.staffName || it.staffId;

        const rawRuleId = it.rule_id || it.ruleId || '';
        let ruleId = legacyRuleIdMap.get(rawRuleId) || rawRuleId;
        let groupName = groupIdToName[it.group] || it.group || '';
        if (!configRuleIds.has(ruleId)) {
          // 明细没有（或已失效的）规则 id：按模板 + 日期条件 + 人员所属分组反推
          const resolved = inferLegacyRule(
            tName,
            it.staffId,
            dayType,
            weekday,
            calendar?.dates[it.date]?.tags ?? [],
          );
          if (resolved) {
            ruleId = resolved.id;
            groupName = resolved.group;
          }
        } else if (!groupName) {
          groupName = configRulesGroupById.get(ruleId) ?? '';
        }
        lines.push(`${it.date},${weekday},${dayType},${tags},${tName},${slotName},${ruleId},${groupName},${it.staffId},${staffName}`);
      }
      outputs.push({
        name: `schedule-${month}.csv`,
        content: lines.join('\n') + '\n',
      });
    }

    // 2.7 State
    let state: RotationState | undefined;
    if (data.rotationState && typeof data.rotationState === 'object') {
      const rawRot = data.rotationState as Record<string, unknown>;
      if (rawRot.rotation && typeof rawRot.rotation === 'object') {
        const rot: Record<string, number> = {};
        for (const [rKey, rVal] of Object.entries(rawRot.rotation as Record<string, number>)) {
          const ruleId = rKey.replace(/-group:.*$/, '');
          const mappedRuleId = legacyRuleIdMap.get(ruleId) || legacyRuleIdMap.get(rKey) || ruleId;
          rot[mappedRuleId] = rVal;
        }
        state = { rotation: rot };
      } else {
        const rot: Record<string, number> = {};
        for (const [topKey, topVal] of Object.entries(rawRot)) {
          if (typeof topVal === 'number') {
            const mappedRuleId = legacyRuleIdMap.get(topKey) || topKey;
            rot[mappedRuleId] = topVal;
          } else if (topVal && typeof topVal === 'object') {
            if (/^\d{4}-\d{2}$/.test(topKey)) {
              for (const [rKey, rVal] of Object.entries(topVal as Record<string, unknown>)) {
                const ruleId = rKey.replace(/-group:.*$/, '');
                const mappedRuleId = legacyRuleIdMap.get(ruleId) || legacyRuleIdMap.get(rKey) || ruleId;
                if (typeof rVal === 'number') {
                  rot[mappedRuleId] = rVal;
                } else if (rVal && typeof rVal === 'object') {
                  rot[mappedRuleId] = Object.values(rVal as Record<string, number>).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
                }
              }
            } else {
              const months = Object.keys(topVal).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();
              if (months.length > 0) {
                const latestMonth = months[months.length - 1];
                const monthState = (topVal as Record<string, unknown>)[latestMonth];
                if (monthState && typeof monthState === 'object') {
                  for (const [rKey, rVal] of Object.entries(monthState as Record<string, unknown>)) {
                    const ruleId = rKey.replace(/-group:.*$/, '');
                    const mappedRuleId = legacyRuleIdMap.get(ruleId) || legacyRuleIdMap.get(rKey) || ruleId;
                    if (typeof rVal === 'number') {
                      rot[mappedRuleId] = rVal;
                    } else if (rVal && typeof rVal === 'object') {
                      rot[mappedRuleId] = Object.values(rVal as Record<string, number>).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
                    }
                  }
                }
              }
            }
          }
        }
        if (Object.keys(rot).length > 0) {
          state = { rotation: rot };
        }
      }
    }

    const staffCount = Object.keys(schedule.staff).length;
    const groupCount = Object.keys(schedule.groups).length;
    const templateCount = Object.keys(schedule.templates).length;
    const ruleCount = Object.values(schedule.templates).reduce(
      (sum, t) => sum + (t.slots || []).reduce((sSum, s) => sSum + (s.rules || []).length, 0),
      0,
    );

    return {
      format: 'legacy_json',
      version: String(data.version || '1.0.0'),
      projectName: undefined,
      schedule,
      calendar,
      state,
      feishu: undefined,
      outputs,
      archivedMonths: Array.from(archivedMonthsSet).sort(),
      months: sortedMonths,
      scheduleRecordsCount: rawSchedules.length,
      summary: {
        staffCount,
        groupCount,
        templateCount,
        ruleCount,
        calendarYear: calendar?.year,
        hasState: Boolean(state && Object.keys(state.rotation || {}).length > 0),
        outputCount: outputs.length,
        hasFeishu: false,
        months: sortedMonths,
        scheduleRecordsCount: rawSchedules.length,
      },
    };
  }

  throw new UserError('未知的排班导入文件格式：既不包含 schedule 配置字段，也不包含通用的 staff 列表。');
}

export function createBundleVersionService(
  workspace: string,
  _options?: { feishu?: FeishuIntegrationOptions },
) {
  const scoped = (path: string | undefined, fallback: string) => resolveWorkspacePath(workspace, path ?? fallback);

  const exportBundleInternal = async (input?: ExportBundleInput): Promise<ExportBundleResult> => {
    const configPath = scoped(input?.configPath, DEFAULT_CONFIG_PATH);
    const calendarPath = scoped(input?.calendarPath, DEFAULT_CALENDAR_PATH);
    const statePath = scoped(undefined, DEFAULT_STATE_PATH);
    const scope = input?.scope ?? 'full';
    const projectName = input?.projectName || basename(workspace);

    const rawSchedule = await readScheduleConfig(configPath);
    const schedule: ScheduleConfig = JSON.parse(JSON.stringify(rawSchedule));
    if ((schedule as any).feishu) {
      delete (schedule as any).feishu.appSecret;
    }

    if (scope === 'template_only' && input?.includeStaff === false) {
      schedule.staff = {};
      for (const group of Object.values(schedule.groups)) {
        group.members = [];
      }
    }

    let calendar: CalendarConfig | undefined;
    try {
      calendar = await readCalendarConfig(calendarPath);
    } catch {
      // optional
    }

    let state: RotationState | undefined;
    if (scope === 'full') {
      try {
        state = await readState(statePath);
      } catch {
        state = { rotation: {} };
      }
    }

    const outputs: Array<{ name: string; content: string }> = [];
    if (scope === 'full' && input?.includeOutputs !== false) {
      const exportsDir = join(workspace, DEFAULT_EXPORT_DIR);
      try {
        const files = await readdir(exportsDir, { withFileTypes: true });
        for (const file of files) {
          if (file.isFile() && (file.name.endsWith('.csv') || file.name.endsWith('.md'))) {
            const content = await readFile(join(exportsDir, file.name), 'utf8');
            outputs.push({ name: file.name, content });
          }
        }
      } catch {
        // ignore
      }
    }

    // 全量导出时携带飞书集成配置：应用凭证、人员绑定、日历同步状态
    let feishu: WorkspaceBundleFeishu | undefined;
    if (scope === 'full' && input?.includeFeishu !== false) {
      const [feishuConfig, staffMap, syncState] = await Promise.all([
        readFeishuConfig(workspace),
        readFeishuStaffMap(workspace),
        readFeishuSyncState(workspace),
      ]);
      const hasCredentials = Boolean(feishuConfig.appId || feishuConfig.appSecret);
      const hasStaffMappings = Object.keys(staffMap.mappings).length > 0;
      const hasSyncState =
        Boolean(syncState.calendarId) ||
        Object.keys(syncState.calendars ?? {}).length > 0 ||
        Object.keys(syncState.months ?? {}).length > 0;
      if (hasCredentials || hasStaffMappings || hasSyncState) {
        feishu = {
          ...(hasCredentials ? { appId: feishuConfig.appId, appSecret: feishuConfig.appSecret } : {}),
          ...(hasStaffMappings ? { staffMappings: staffMap.mappings } : {}),
          ...(hasSyncState
            ? {
                syncState: {
                  ...(syncState.calendarId ? { calendarId: syncState.calendarId } : {}),
                  calendars: syncState.calendars ?? {},
                  months: syncState.months ?? {},
                },
              }
            : {}),
        };
      }
    }

    const bundle: WorkspaceBundle = {
      version: '2.0.0',
      generator: 'easy-schedule',
      exportedAt: new Date().toISOString(),
      scope,
      projectName,
      schedule,
      calendar,
      state,
      outputs: outputs.length > 0 ? outputs : undefined,
      feishu,
    };

    const json = encodeBundlePayload(bundle);
    const dateStr = new Date().toISOString().slice(0, 10);
    const safeProjectName = (projectName || 'workspace').replace(/[\\/:*?"<>|]/g, '_');
    const suggestedFileName = `easy-schedule-${safeProjectName}-${scope === 'template_only' ? 'template' : 'bundle'}-${dateStr}.json`;

    const staffCount = Object.keys(schedule.staff).length;
    const groupCount = Object.keys(schedule.groups).length;
    const templateCount = Object.keys(schedule.templates).length;
    const ruleCount = Object.values(schedule.templates).reduce(
      (sum, t) => sum + (t.slots || []).reduce((sSum, s) => sSum + (s.rules || []).length, 0),
      0,
    );

    return {
      bundle,
      json,
      suggestedFileName,
      summary: {
        staffCount,
        groupCount,
        templateCount,
        ruleCount,
        hasCalendar: Boolean(calendar),
        hasState: Boolean(state && Object.keys(state.rotation).length > 0),
        outputCount: outputs.length,
        hasFeishu: Boolean(feishu),
      },
    };
  };

  const importBundleInternal = async (input: ImportBundleInput): Promise<ImportBundleResult> => {
    const targetWorkspace = resolve(input.targetWorkspace ?? workspace);
    const normalized = normalizeScheduleBundle(input.bundleData);

    await mkdir(targetWorkspace, { recursive: true });
    await mkdir(join(targetWorkspace, '.easy-schedule'), { recursive: true });

    let backupPath: string | undefined;
    const targetConfigPath = join(targetWorkspace, DEFAULT_CONFIG_PATH);
    const targetCalendarPath = join(targetWorkspace, DEFAULT_CALENDAR_PATH);
    const targetStatePath = join(targetWorkspace, DEFAULT_STATE_PATH);

    if (input.createBackup !== false && (await fileExists(targetConfigPath))) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupDir = join(targetWorkspace, '.easy-schedule', 'backups', `backup-${timestamp}`);
      await mkdir(backupDir, { recursive: true });
      if (await fileExists(targetConfigPath)) {
        await writeFile(join(backupDir, 'schedule.yml'), await readFile(targetConfigPath, 'utf8'));
      }
      if (await fileExists(targetCalendarPath)) {
        await writeFile(join(backupDir, 'calendar.yml'), await readFile(targetCalendarPath, 'utf8'));
      }
      if (await fileExists(targetStatePath)) {
        await writeFile(join(backupDir, 'state.json'), await readFile(targetStatePath, 'utf8'));
      }
      backupPath = backupDir;
    }

    await writeScheduleConfig(targetConfigPath, normalized.schedule);

    if (normalized.calendar && input.overrideCalendar !== false) {
      await writeCalendarConfig(targetCalendarPath, normalized.calendar);
    } else if (!(await fileExists(targetCalendarPath))) {
      const defaultYear = normalized.calendar?.year ?? new Date().getFullYear();
      await writeCalendarConfig(targetCalendarPath, { year: defaultYear, dates: {} });
    }

    if (input.restoreState !== false && normalized.state) {
      await writeState(targetStatePath, normalized.state);
    } else if (!(await fileExists(targetStatePath))) {
      await writeState(targetStatePath, { rotation: {} });
    }

    let restoredOutputsCount = 0;
    if (input.restoreOutputs !== false && normalized.outputs.length > 0) {
      const exportsDir = join(targetWorkspace, DEFAULT_EXPORT_DIR);
      await mkdir(exportsDir, { recursive: true });
      for (const out of normalized.outputs) {
        const safeName = basename(out.name);
        await writeFile(join(exportsDir, safeName), out.content, 'utf8');
        restoredOutputsCount += 1;
      }
    }

    if (normalized.archivedMonths.length > 0) {
      const currentArchives = await readArchives(targetWorkspace);
      await writeArchives(targetWorkspace, [...currentArchives, ...normalized.archivedMonths]);
    }

    // 还原飞书集成配置（凭证 / 人员绑定 / 日历同步状态）
    let restoredFeishu = false;
    const feishuBundle = normalized.feishu;
    if (input.restoreFeishu !== false && feishuBundle) {
      if (feishuBundle.appId || feishuBundle.appSecret) {
        await writeFeishuConfig(targetWorkspace, {
          appId: feishuBundle.appId,
          appSecret: feishuBundle.appSecret,
        });
        restoredFeishu = true;
      }
      if (feishuBundle.staffMappings && Object.keys(feishuBundle.staffMappings).length > 0) {
        await writeFeishuStaffMap(targetWorkspace, { mappings: feishuBundle.staffMappings });
        restoredFeishu = true;
      }
      if (feishuBundle.syncState) {
        await writeFeishuSyncState(targetWorkspace, {
          calendars: feishuBundle.syncState.calendars ?? {},
          ...(feishuBundle.syncState.calendarId ? { calendarId: feishuBundle.syncState.calendarId } : {}),
          months: feishuBundle.syncState.months ?? {},
        });
        restoredFeishu = true;
      }
    }

    return {
      status: 'imported',
      workspace: targetWorkspace,
      backupPath,
      summary: {
        staffCount: normalized.summary.staffCount,
        groupCount: normalized.summary.groupCount,
        templateCount: normalized.summary.templateCount,
        ruleCount: normalized.summary.ruleCount,
        calendarYear: normalized.summary.calendarYear,
        restoredState: Boolean(input.restoreState !== false && normalized.state),
        restoredOutputsCount,
        restoredFeishu,
      },
    };
  };

  return {
    exportBundle: exportBundleInternal,

    parseBundle: (jsonContent: string | Record<string, unknown>): ParsedBundleSummary => {
      const normalized = normalizeScheduleBundle(jsonContent);
      return {
        version: normalized.version,
        scope: 'full',
        format: normalized.format,
        projectName: normalized.projectName,
        staffCount: normalized.summary.staffCount,
        groupCount: normalized.summary.groupCount,
        templateCount: normalized.summary.templateCount,
        ruleCount: normalized.summary.ruleCount,
        calendarYear: normalized.summary.calendarYear,
        hasState: normalized.summary.hasState,
        outputCount: normalized.summary.outputCount,
        hasFeishu: normalized.summary.hasFeishu,
        months: normalized.summary.months,
        scheduleRecordsCount: normalized.summary.scheduleRecordsCount,
      };
    },

    importBundle: importBundleInternal,
  };
}
