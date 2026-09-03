import { createHash } from 'node:crypto';
import type { DayType, RotationState, RuleCondition, ScheduleAssignment, ScheduleConfig, Weekday } from './types.js';

export interface FeishuBitableRecordPayload {
  fields: Record<string, unknown>;
}

export interface BitableStaffMapping {
  openId: string;
  name?: string;
}

export interface ConvertToBitableOptions {
  month: string;
  staffMap?: Record<string, BitableStaffMapping>;
  scope?: string;
}

export const BitableFieldType = {
  Text: 1,
  Number: 2,
  SingleSelect: 3,
  MultiSelect: 4,
  DateTime: 5,
  Checkbox: 7,
  User: 11,
} as const;

export const BITABLE_TABLE_SCHEMAS = {
  schedule: {
    name: '排班明细',
    fields: [
      { field_name: '唯一标识', type: BitableFieldType.Text },
      { field_name: '月份', type: BitableFieldType.Text },
      { field_name: '日期', type: BitableFieldType.DateTime },
      { field_name: '星期', type: BitableFieldType.Text },
      { field_name: '日期类型', type: BitableFieldType.Text },
      { field_name: '排班模板', type: BitableFieldType.Text },
      { field_name: '班次', type: BitableFieldType.Text },
      { field_name: '所属分组', type: BitableFieldType.Text },
      { field_name: '人员工号', type: BitableFieldType.Text },
      { field_name: '人员姓名', type: BitableFieldType.Text },
      { field_name: '值班人员', type: BitableFieldType.User },
      { field_name: '同步时间', type: BitableFieldType.DateTime },
    ],
  },
  staff: {
    name: '人员与状态',
    fields: [
      { field_name: '员工工号', type: BitableFieldType.Text },
      { field_name: '员工姓名', type: BitableFieldType.Text },
      { field_name: '在职状态', type: BitableFieldType.Text },
      { field_name: '飞书账号', type: BitableFieldType.User },
      { field_name: '所属分组', type: BitableFieldType.Text },
      { field_name: '累计值班次数', type: BitableFieldType.Number },
      { field_name: '同步时间', type: BitableFieldType.DateTime },
    ],
  },
  group: {
    name: '人员分组',
    fields: [
      { field_name: '分组名称', type: BitableFieldType.Text },
      { field_name: '成员人数', type: BitableFieldType.Number },
      { field_name: '成员顺序名单', type: BitableFieldType.Text },
      { field_name: '关联模板', type: BitableFieldType.Text },
      { field_name: '同步时间', type: BitableFieldType.DateTime },
    ],
  },
  rule: {
    name: '模板与规则',
    fields: [
      { field_name: '规则标识', type: BitableFieldType.Text },
      { field_name: '排班模板', type: BitableFieldType.Text },
      { field_name: '班次时段', type: BitableFieldType.Text },
      { field_name: '生效条件', type: BitableFieldType.Text },
      { field_name: '值班分组', type: BitableFieldType.Text },
      { field_name: '每班所需人数', type: BitableFieldType.Number },
      { field_name: '轮转策略', type: BitableFieldType.Text },
      { field_name: '允许同日重复', type: BitableFieldType.Text },
      { field_name: '当前轮转游标', type: BitableFieldType.Number },
      { field_name: '下一位轮转人员', type: BitableFieldType.Text },
      { field_name: '同步时间', type: BitableFieldType.DateTime },
    ],
  },
} as const;

const weekdayZhMap: Record<Weekday, string> = {
  monday: '星期一',
  tuesday: '星期二',
  wednesday: '星期三',
  thursday: '星期四',
  friday: '星期五',
  saturday: '星期六',
  sunday: '星期日',
};

const dayTypeZhMap: Record<DayType, string> = {
  workday: '工作日',
  rest_day: '休息日',
  holiday: '节假日',
};

export function toWeekdayZh(weekday: Weekday): string {
  return weekdayZhMap[weekday] ?? weekday;
}

export function toDayTypeZh(dayType: DayType): string {
  return dayTypeZhMap[dayType] ?? dayType;
}

export function generateBitableIdempotencyKey(
  scope: string,
  month: string,
  assignment: ScheduleAssignment,
): string {
  const seed = `${scope}|${month}|${assignment.date}|${assignment.template}|${assignment.slot}|${assignment.staff_id}`;
  return createHash('sha256').update(seed).digest('hex').slice(0, 24);
}

/** 将生成的排班明细转为飞书多维表格记录 */
export function assignmentsToBitableRecords(
  assignments: ScheduleAssignment[],
  options: ConvertToBitableOptions,
): FeishuBitableRecordPayload[] {
  const scope = options.scope ?? 'easy-schedule';
  const now = Date.now();

  return assignments.map((assignment) => {
    const key = generateBitableIdempotencyKey(scope, options.month, assignment);
    const dateObj = new Date(`${assignment.date}T00:00:00+08:00`);
    const dateTimestamp = dateObj.getTime();
    const mappedStaff = options.staffMap?.[assignment.staff_id];

    const fields: Record<string, unknown> = {
      唯一标识: key,
      月份: options.month,
      日期: dateTimestamp,
      星期: toWeekdayZh(assignment.weekday),
      日期类型: toDayTypeZh(assignment.day_type),
      排班模板: assignment.template,
      班次: assignment.slot,
      所属分组: assignment.group,
      人员工号: assignment.staff_id,
      人员姓名: assignment.staff_name,
      同步时间: now,
    };

    if (mappedStaff?.openId) {
      fields['值班人员'] = [{ id: mappedStaff.openId }];
    }

    return { fields };
  });
}

/** 将人员名单与状态转为飞书多维表格记录 */
export function staffToBitableRecords(
  schedule: ScheduleConfig,
  state?: RotationState,
  staffMap?: Record<string, BitableStaffMapping>,
): FeishuBitableRecordPayload[] {
  const now = Date.now();
  const staffGroups: Record<string, string[]> = {};
  for (const [groupName, groupConfig] of Object.entries(schedule.groups ?? {})) {
    for (const memberId of groupConfig.members ?? []) {
      staffGroups[memberId] = staffGroups[memberId] ?? [];
      staffGroups[memberId].push(groupName);
    }
  }

  return Object.entries(schedule.staff ?? {}).map(([staffId, staff]) => {
    const mapped = staffMap?.[staffId];
    const groups = staffGroups[staffId] ?? [];
    const count = state?.rotation?.[staffId] ?? 0;

    const fields: Record<string, unknown> = {
      员工工号: staffId,
      员工姓名: staff.name,
      在职状态: staff.active !== false ? '正常排班' : '暂停排班',
      所属分组: groups.join('、'),
      累计值班次数: count,
      同步时间: now,
    };

    if (mapped?.openId) {
      fields['飞书账号'] = [{ id: mapped.openId }];
    }

    return { fields };
  });
}

/** 将人员分组转为飞书多维表格记录 */
export function groupsToBitableRecords(schedule: ScheduleConfig): FeishuBitableRecordPayload[] {
  const now = Date.now();
  const groupTemplates: Record<string, string[]> = {};
  for (const [templateName, templateConfig] of Object.entries(schedule.templates ?? {})) {
    for (const slot of templateConfig.slots ?? []) {
      for (const rule of slot.rules ?? []) {
        if (rule.group) {
          groupTemplates[rule.group] = groupTemplates[rule.group] ?? [];
          if (!groupTemplates[rule.group].includes(templateName)) {
            groupTemplates[rule.group].push(templateName);
          }
        }
      }
    }
  }

  return Object.entries(schedule.groups ?? {}).map(([groupName, group]) => {
    const members = group.members ?? [];
    const memberNames = members.map((id, index) => {
      const name = schedule.staff?.[id]?.name ?? id;
      return `${index + 1}. ${name}`;
    });

    const templates = groupTemplates[groupName] ?? [];

    const fields: Record<string, unknown> = {
      分组名称: groupName,
      成员人数: members.length,
      成员顺序名单: memberNames.join('\n'),
      关联模板: templates.join('、'),
      同步时间: now,
    };

    return { fields };
  });
}

/** 将排班模板与业务规则（含当前轮转游标与下一位接力人员）转为飞书多维表格记录 */
export function rulesToBitableRecords(
  schedule: ScheduleConfig,
  state?: RotationState,
): FeishuBitableRecordPayload[] {
  const now = Date.now();
  const records: FeishuBitableRecordPayload[] = [];

  for (const [templateName, templateConfig] of Object.entries(schedule.templates ?? {})) {
    for (const slot of templateConfig.slots ?? []) {
      for (const rule of slot.rules ?? []) {
        const ruleKey = `${templateName}|${slot.name}|${rule.id}`;
        const conditionDesc = formatRuleConditionDesc(rule.when);
        const cursor = state?.rotation?.[rule.id] ?? 0;
        const groupMembers = schedule.groups?.[rule.group]?.members ?? [];
        const nextCandidate = getNextCandidateNames(groupMembers, schedule, cursor, rule.count);

        const fields: Record<string, unknown> = {
          规则标识: ruleKey,
          排班模板: templateName,
          班次时段: slot.name,
          生效条件: conditionDesc,
          值班分组: rule.group,
          每班所需人数: rule.count,
          轮转策略: rule.strategy === 'group_rotation' ? '整组轮转' : '顺序轮转',
          当前轮转游标: cursor,
          下一位轮转人员: nextCandidate,
          同步时间: now,
        };

        records.push({ fields });
      }
    }
  }

  return records;
}

function getNextCandidateNames(
  groupMembers: string[],
  schedule: ScheduleConfig,
  cursor: number,
  count: number,
): string {
  if (groupMembers.length === 0) return '无分组成员';
  const activeMembers = groupMembers.filter((id) => schedule.staff?.[id]?.active !== false);
  if (activeMembers.length === 0) return '无活跃成员';
  const selected: string[] = [];
  for (let i = 0; i < count; i++) {
    const idx = (cursor + i) % activeMembers.length;
    const staffId = activeMembers[idx];
    const name = schedule.staff?.[staffId]?.name ?? staffId;
    selected.push(name);
  }
  return selected.join('、');
}

function formatRuleConditionDesc(when?: RuleCondition): string {
  if (!when) return '通用（全量匹配）';
  const parts: string[] = [];
  if (when.day_types && when.day_types.length > 0) {
    parts.push(when.day_types.map(toDayTypeZh).join('/'));
  }
  if (when.rest_day !== undefined) {
    parts.push(when.rest_day ? '休息日' : '非休息日');
  }
  if (when.holiday !== undefined) {
    parts.push(when.holiday ? '节假日' : '非节假日');
  }
  if (when.weekdays && when.weekdays.length > 0) {
    parts.push(when.weekdays.map(toWeekdayZh).join('/'));
  }
  if (when.weekday) {
    parts.push(toWeekdayZh(when.weekday));
  }
  if (when.include_tags && when.include_tags.length > 0) {
    parts.push(`包含标签[${when.include_tags.join(',')}]`);
  }
  if (when.exclude_tags && when.exclude_tags.length > 0) {
    parts.push(`排除标签[${when.exclude_tags.join(',')}]`);
  }
  return parts.length > 0 ? parts.join(' 且 ') : '通用';
}
