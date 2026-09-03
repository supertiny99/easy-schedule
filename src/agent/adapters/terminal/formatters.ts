import type { ScheduleAssignment } from '../../../core/types.js';
import type { PendingGenerateSchedule, PendingUpsertGroup } from './types.js';

export function formatAgentError(message: string): string {
  return `Agent 调用失败：${message}`;
}

export function formatMissingApiKeyError(provider: string): string {
  return [
    `Agent 配置不完整：provider=${provider} 未找到可用 API key。`,
    '请在当前目录 .env 或 --workspace/.env 中配置 EASY_SCHEDULE_AGENT_API_KEY；如果使用 openai，也可以配置 OPENAI_API_KEY。',
  ].join('\n');
}

export function formatAgentConfigSummary(config: {
  provider: string;
  model: string;
  baseUrl?: string;
  hasApiKey: boolean;
}): string {
  return [
    `Agent 配置：provider=${config.provider}, model=${config.model}`,
    config.baseUrl ? `baseUrl=${config.baseUrl}` : undefined,
    `apiKey=${config.hasApiKey ? '已配置' : '未配置'}`,
  ]
    .filter(Boolean)
    .join(', ');
}

export function formatGroupMemberSelection(groupName: string, staff: Array<{ id: string; name: string }>): string {
  return [
    `请选择“${groupName}”的成员：`,
    ...staff.map((member, index) => `${index + 1}. ${member.name}`),
    '',
    '请输入成员编号，例如“1 2 3”。',
  ].join('\n');
}

export function formatGroupConfirmation(action: PendingUpsertGroup): string {
  return [
    '我识别到这个分组：',
    `${action.groupName}：${action.members.map((member) => member.name).join('、')}`,
    '',
    '这会写入 schedule.yml。',
    '请回复“确认”继续，或回复“取消”。',
  ].join('\n');
}

export function formatStaffList(result: unknown): string {
  const data = unwrapToolData<{
    staff: Array<{ id: string; name: string; active?: boolean }>;
    groups: Array<{ name: string; members: Array<{ id: string; name: string | null; active?: boolean }> }>;
  }>(result);
  const activeStaff = data.staff.filter((s) => s.active !== false);
  const inactiveStaff = data.staff.filter((s) => s.active === false);

  const staffLines = data.staff.map((staff, index) => `${index + 1}. ${formatStaffName(staff)}`);
  const groupLines = data.groups.map((group) => `- ${group.name} (${group.members.length}人)：${group.members.map(formatStaffName).join('、')}`);

  return [
    `👥 当前工作空间共有 ${data.staff.length} 位人员（在职 ${activeStaff.length} 人${inactiveStaff.length ? `，停用 ${inactiveStaff.length} 人` : ''}）：`,
    ...staffLines,
    '',
    `🏷️ 分组共 ${data.groups.length} 个：`,
    ...groupLines,
  ].join('\n');
}

function formatStaffName(staff: { id: string; name: string | null; active?: boolean }): string {
  const name = staff.name ?? staff.id;
  return staff.active === false ? `${name}（停用）` : name;
}

export function formatPreviewSchedule(month: string, result: unknown): string {
  const data = unwrapToolData<{ assignments?: ScheduleAssignment[]; content?: string }>(result);
  if (data.assignments && Array.isArray(data.assignments)) {
    const assignments = data.assignments;
    const dates = [...new Set(assignments.map((a) => a.date))].sort();
    const dayTypeCounts = new Map<string, Set<string>>();
    for (const a of assignments) {
      const set = dayTypeCounts.get(a.day_type) ?? new Set<string>();
      set.add(a.date);
      dayTypeCounts.set(a.day_type, set);
    }

    const dayRows = formatFirstDaysPreview(assignments, dates.length);

    return [
      `📊 ${month} 排班预览（共 ${dates.length} 天 / ${assignments.length} 班次人次）：`,
      '',
      '【统计摘要】',
      `- 工作日 ${dayTypeCounts.get('workday')?.size ?? 0} 天 / 休息日 ${dayTypeCounts.get('rest_day')?.size ?? 0} 天 / 节假日 ${dayTypeCounts.get('holiday')?.size ?? 0} 天`,
      `- 人员排班频次：`,
      ...formatStaffWorkload(assignments).slice(0, 10),
      ...(formatStaffWorkload(assignments).length > 10 ? [`- ...等共 ${new Set(assignments.map((a) => a.staff_name)).size} 人`] : []),
      '',
      '【逐日排班明细】',
      ...dayRows,
    ].join('\n');
  }

  return [`${month} 排班预览：`, data.content ?? ''].join('\n');
}

export function formatCompactGeneratePreview(month: string, result: unknown): string {
  const data = unwrapToolData<{ assignments: ScheduleAssignment[] }>(result);
  const assignments = data.assignments;
  const dates = [...new Set(assignments.map((assignment) => assignment.date))].sort();
  const dayTypeCounts = new Map<string, Set<string>>();
  for (const assignment of assignments) {
    const datesForType = dayTypeCounts.get(assignment.day_type) ?? new Set<string>();
    datesForType.add(assignment.date);
    dayTypeCounts.set(assignment.day_type, datesForType);
  }

  return [
    '摘要',
    `- 月份：${month}`,
    `- 范围：${dates[0] ?? month} 到 ${dates.at(-1) ?? month}`,
    `- 总排班记录：${assignments.length} 条`,
    `- 工作日：${dayTypeCounts.get('workday')?.size ?? 0} 天`,
    `- 休息日：${dayTypeCounts.get('rest_day')?.size ?? 0} 天`,
    `- 节假日：${dayTypeCounts.get('holiday')?.size ?? 0} 天`,
    '',
    '人员排班次数',
    ...formatStaffWorkload(assignments),
    '',
    '前 7 天预览',
    ...formatFirstDaysPreview(assignments, 7),
  ].join('\n');
}

function formatStaffWorkload(assignments: ScheduleAssignment[]): string[] {
  const counts = new Map<string, number>();
  for (const assignment of assignments) {
    counts.set(assignment.staff_name, (counts.get(assignment.staff_name) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([name, count]) => `- ${name}：${count} 次`);
}

function formatFirstDaysPreview(assignments: ScheduleAssignment[], limit: number): string[] {
  const dates = [...new Set(assignments.map((assignment) => assignment.date))].sort().slice(0, limit);
  return dates.map((date) => {
    const items = assignments.filter((assignment) => assignment.date === date);
    const weekday = weekdayLabel(items[0]?.weekday);
    const dayType = dayTypeLabel(items[0]?.day_type);
    const slots = new Map<string, string[]>();
    for (const item of items) {
      const names = slots.get(item.slot) ?? [];
      names.push(item.staff_name);
      slots.set(item.slot, names);
    }
    const slotText = [...slots.entries()].map(([slot, names]) => `${slot}：${names.join(' / ')}`).join('；');
    return `- ${date} ${weekday} ${dayType} 班次：${slotText}`;
  });
}

function weekdayLabel(weekday: ScheduleAssignment['weekday'] | undefined): string {
  const labels: Record<ScheduleAssignment['weekday'], string> = {
    monday: '一',
    tuesday: '二',
    wednesday: '三',
    thursday: '四',
    friday: '五',
    saturday: '六',
    sunday: '日',
  };
  return weekday ? labels[weekday] : '';
}

function dayTypeLabel(dayType: ScheduleAssignment['day_type'] | undefined): string {
  const labels: Record<ScheduleAssignment['day_type'], string> = {
    workday: '工作日',
    rest_day: '休息日',
    holiday: '节假日',
  };
  return dayType ? labels[dayType] : '';
}

export function formatScheduleOutputs(result: unknown): string {
  const data = unwrapToolData<{
    latestMonth?: string;
    schedules: Array<{ path: string; month: string; format: string; size: number; updatedAt: string }>;
    state: { exists: boolean; path: string; size?: number; updatedAt?: string };
  }>(result);

  if (data.schedules.length === 0) {
    return data.state.exists
      ? `当前工作空间还没有找到已生成的 schedule-YYYY-MM 排班文件。\n已找到轮转状态：${data.state.path}，更新时间 ${formatDateTime(data.state.updatedAt)}。`
      : '当前工作空间还没有找到已生成的 schedule-YYYY-MM 排班文件，也没有找到轮转状态文件。';
  }

  const fileLines = data.schedules.map(
    (file) => `- ${file.month}：${file.path}（${file.format}，${formatBytes(file.size)}，更新于 ${formatDateTime(file.updatedAt)}）`,
  );
  const stateLine = data.state.exists
    ? `轮转状态：${data.state.path}，更新于 ${formatDateTime(data.state.updatedAt)}。`
    : `轮转状态：未找到 ${data.state.path}。`;

  return [
    `当前工作空间已生成到 ${data.latestMonth}。`,
    '已找到排班文件：',
    ...fileLines,
    stateLine,
  ].join('\n');
}

export function formatFullPendingPreview(action: PendingGenerateSchedule): string {
  return [
    `${action.month} 完整预览：`,
    action.fullPreview,
    '',
    '查看完后，请回复“确认”生成，或回复“取消”。',
  ].join('\n');
}

function formatDateTime(value?: string): string {
  if (!value) {
    return '未知时间';
  }

  return value.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function formatBytes(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }

  return `${(size / 1024).toFixed(1)} KB`;
}

export function unwrapToolData<T>(result: unknown): T {
  if (
    typeof result === 'object' &&
    result !== null &&
    'ok' in result &&
    'data' in result &&
    (result as { ok: unknown }).ok === true
  ) {
    return (result as { data: T }).data;
  }

  throw new Error('unexpected schedule tool result');
}
