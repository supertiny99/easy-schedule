import { createHash } from 'node:crypto';
import type { ScheduleAssignment } from './types.js';

/** 飞书通讯录用户（仅保留排班同步需要的最小字段，ID 统一为 open_id） */
export interface FeishuUserSummary {
  openId: string;
  name: string;
}

/** 一条待创建的飞书日程（每人每天合并为一条，时间段覆盖首末班次） */
export interface FeishuEventDraft {
  idempotencyKey: string;
  template: string;
  summary: string;
  description: string;
  date: string;
  startTime: string;
  endTime: string;
  reminderMinutes?: number;
  staffId: string;
  staffName: string;
}

export interface FeishuEventDraftOptions {
  month: string;
  /** 幂等 key 的命名空间（同一工作区同一月份同一条值班生成稳定 key） */
  scope: string;
}

export interface DutyTimeSlot {
  period: 'morning' | 'afternoon';
  periodLabel: string;
  startTime: string;
  endTime: string;
  reminderMinutes?: number;
}

/** 计算某模板在某天的作息时间段（支持夏令时 5-9 月 / 冬令时 10-次年4 月） */
export function resolveDutyTimeSlots(templateName: string, date: string): DutyTimeSlot[] {
  const monthNum = parseInt(date.slice(5, 7), 10);
  const isSummer = monthNum >= 5 && monthNum <= 9;
  const isMorningEvening = templateName.includes('早晚') || templateName.includes('早班') || templateName.includes('晚班');

  if (isMorningEvening) {
    return [
      {
        period: 'morning',
        periodLabel: '早班',
        startTime: '08:00',
        endTime: '11:30',
        reminderMinutes: 930, // 提前一天的下午 16:30 提醒（距离当天 08:00 提前 15.5 小时 = 930 分钟）
      },
      {
        period: 'afternoon',
        periodLabel: '晚班',
        startTime: isSummer ? '15:30' : '15:00',
        endTime: isSummer ? '18:00' : '17:30',
        reminderMinutes: isSummer ? 1380 : 1350, // 提前一天的下午 16:30 提醒（夏令时提前 23h=1380m，冬令时提前 22.5h=1350m）
      },
    ];
  }

  // 日常值班 / 大厅值班 / 假期值班
  return [
    {
      period: 'morning',
      periodLabel: '上午',
      startTime: '08:30',
      endTime: '11:30',
      reminderMinutes: undefined,
    },
    {
      period: 'afternoon',
      periodLabel: '下午',
      startTime: isSummer ? '14:00' : '13:30',
      endTime: isSummer ? '17:30' : '17:00',
      reminderMinutes: undefined,
    },
  ];
}

export function assignmentsToFeishuEvents(
  assignments: ScheduleAssignment[],
  options: FeishuEventDraftOptions,
): FeishuEventDraft[] {
  const runKey = options.scope;
  const drafts: FeishuEventDraft[] = [];

  for (const group of groupAssignmentsForFeishu(assignments)) {
    const slots = resolveDutyTimeSlots(group.template, group.date);
    const first = slots[0];
    const last = slots[slots.length - 1];
    const slotDesc = group.slots.map((slot) => `${slot.slot}（${slot.group}）`).join('\n');
    const periodDesc = slots.map((slot) => `${slot.periodLabel}（${slot.startTime} - ${slot.endTime}）`).join('、');

    // 每人每天只生成一条日程（跨午休的整段时间），分段时段写入描述，避免日历一天出现两条
    drafts.push({
      idempotencyKey: feishuIdempotencyKey(
        `${runKey}|${options.month}|${group.template}|${group.date}|${group.staffId}`,
      ),
      template: group.template,
      summary: group.template,
      description: `值班人员：${group.staffName}\n时段：${periodDesc}\n班次：${slotDesc}\n来源：Easy Schedule 排班同步`,
      date: group.date,
      startTime: toTimestampSeconds(group.date, first.startTime),
      endTime: toTimestampSeconds(group.date, last.endTime),
      reminderMinutes: slots.find((slot) => typeof slot.reminderMinutes === 'number')?.reminderMinutes,
      staffId: group.staffId,
      staffName: group.staffName,
    });
  }

  return drafts;
}

export function countFeishuEvents(assignments: ScheduleAssignment[]): number {
  return assignmentsToFeishuEvents(assignments, { month: '2000-01', scope: 'count' }).length;
}

export interface StaffMatchTarget {
  staffId: string;
  staffName: string;
}

export interface StaffNameMatchResult {
  /** 姓名唯一命中的映射结果 */
  matched: Record<string, FeishuUserSummary>;
  /** 重名（多个候选）或未找到，需要人工确认 */
  unmatched: Array<{ staffId: string; staffName: string; reason: 'ambiguous' | 'not_found'; candidates: FeishuUserSummary[] }>;
}

/** 按姓名在飞书通讯录中匹配员工：唯一同名自动命中；重名/未命中返回候选列表交给人工确认 */
export function matchStaffByFeishuName(targets: StaffMatchTarget[], users: FeishuUserSummary[]): StaffNameMatchResult {
  const result: StaffNameMatchResult = { matched: {}, unmatched: [] };
  for (const target of targets) {
    const exact = users.filter((user) => user.name === target.staffName);
    if (exact.length === 1) {
      result.matched[target.staffId] = exact[0];
      continue;
    }

    if (exact.length > 1) {
      result.unmatched.push({ staffId: target.staffId, staffName: target.staffName, reason: 'ambiguous', candidates: exact });
      continue;
    }

    const fuzzy = users.filter((user) => user.name.includes(target.staffName) || target.staffName.includes(user.name));
    result.unmatched.push({ staffId: target.staffId, staffName: target.staffName, reason: 'not_found', candidates: fuzzy.slice(0, 10) });
  }

  return result;
}

interface FeishuAssignmentGroup {
  template: string;
  date: string;
  staffId: string;
  staffName: string;
  slots: Array<{ slot: string; group: string }>;
}

function groupAssignmentsForFeishu(assignments: ScheduleAssignment[]): FeishuAssignmentGroup[] {
  const groups = new Map<string, FeishuAssignmentGroup>();
  for (const assignment of assignments) {
    const templateName = assignment.template || '通用排班';
    const key = `${templateName}|${assignment.date}|${assignment.staff_id}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        template: templateName,
        date: assignment.date,
        staffId: assignment.staff_id,
        staffName: assignment.staff_name,
        slots: [],
      };
      groups.set(key, group);
    }

    if (!group.slots.some((slot) => slot.slot === assignment.slot)) {
      group.slots.push({ slot: assignment.slot, group: assignment.group });
    }
  }

  return [...groups.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.template.localeCompare(b.template, 'zh-CN') || a.staffName.localeCompare(b.staffName),
  );
}

function feishuIdempotencyKey(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
}

function toTimestampSeconds(date: string, time: string): string {
  const iso = `${date}T${time}:00+08:00`;
  return String(Math.floor(new Date(iso).getTime() / 1000));
}
