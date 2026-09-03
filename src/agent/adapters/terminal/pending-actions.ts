import type { PendingAction, PendingGenerateSchedule } from './types.js';
import { initializeEmptyWorkspace } from './workspace.js';
import { executeScheduleTool } from './tool-runner.js';
import { formatFullPendingPreview, formatGroupMemberSelection, unwrapToolData } from './formatters.js';

export async function executePendingAction(workspace: string, action: PendingAction): Promise<string> {
  if (action.type === 'generate_schedule') {
    return executePendingGenerateSchedule(workspace, action);
  }

  if (action.type === 'upsert_group') {
    await executeScheduleTool(workspace, 'upsert_group', {
      name: action.groupName,
      members: action.members.map((member) => member.id),
    });
    return `已创建分组：${action.groupName}（${action.members.map((member) => member.name).join('、')}）`;
  }

  if (action.type === 'select_group_members') {
    throw new Error('group member selection is incomplete');
  }

  const lines: string[] = [];
  if (action.type === 'init_import_staff') {
    lines.push(await initializeEmptyWorkspace(workspace));
  }

  const result = await executeScheduleTool(workspace, 'import_staff_names', {
    namesText: action.namesText,
  });
  const data = unwrapToolData<{ created: Array<{ id: string; name: string }> }>(result);
  lines.push(`已导入 ${data.created.length} 位人员：${data.created.map((staff) => staff.name).join('、')}`);
  return lines.join('\n');
}

export function formatPendingActionDetail(action: PendingAction): string {
  if (action.type === 'generate_schedule') {
    return formatFullPendingPreview(action);
  }

  return [
    formatPendingActionTitle(action),
    formatPendingActionBody(action),
    '',
    '查看完后，请回复“确认”继续，或回复“取消”。',
  ].join('\n');
}

function formatPendingActionTitle(action: PendingAction): string {
  if (action.type === 'generate_schedule') {
    return `待确认：生成 ${action.month} 排班`;
  }

  if (action.type === 'init_import_staff') {
    return '待确认：初始化空项目并导入人员';
  }

  if (action.type === 'import_staff') {
    return '待确认：导入人员';
  }

  if (action.type === 'upsert_group') {
    return `待确认：创建分组 ${action.groupName}`;
  }

  return `待确认：选择“${action.groupName}”的成员`;
}

function formatPendingActionBody(action: Exclude<PendingAction, PendingGenerateSchedule>): string {
  if (action.type === 'upsert_group') {
    return `${action.groupName}：${action.members.map((member) => member.name).join('、')}`;
  }

  if (action.type === 'select_group_members') {
    return formatGroupMemberSelection(action.groupName, action.staff);
  }

  return action.staffNames.join('、');
}

export function parseSelectedGroupMembers(message: string, staff: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  const indexes = parseSelectedMemberIndexes(message, staff.length);
  const seen = new Set<number>();
  return indexes
    .filter((index) => {
      if (seen.has(index)) {
        return false;
      }
      seen.add(index);
      return true;
    })
    .map((index) => staff[index - 1]);
}

function parseSelectedMemberIndexes(message: string, maxIndex: number): number[] {
  const [includeText, ...excludeTexts] = message.split(/(?:除了|除开|不含|不要|排除|去掉)/);
  const includedIndexes = parseMemberIndexExpression(includeText ?? '', maxIndex);
  const excludedIndexes = excludeTexts.flatMap((text) => parseMemberIndexExpression(text, maxIndex));
  if (excludedIndexes.length === 0) {
    return includedIndexes;
  }

  const excluded = new Set(excludedIndexes);
  return includedIndexes.filter((index) => !excluded.has(index));
}

function parseMemberIndexExpression(message: string, maxIndex: number): number[] {
  const normalized = message
    .trim()
    .replace(/[至到~～—–]/g, '-')
    .replace(/[和与及]/g, ' ');
  const indexes: number[] = [];

  for (const token of normalized.split(/[\r\n,，、\s]+/).filter(Boolean)) {
    const range = /^(\d+)-(\d+)$/.exec(token);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (Number.isInteger(start) && Number.isInteger(end)) {
        const step = start <= end ? 1 : -1;
        for (let index = start; index !== end + step; index += step) {
          indexes.push(index);
        }
      }
      continue;
    }

    indexes.push(Number(token));
  }

  return indexes.filter((value) => Number.isInteger(value) && value >= 1 && value <= maxIndex);
}

async function executePendingGenerateSchedule(workspace: string, action: PendingGenerateSchedule): Promise<string> {
  const result = await executeScheduleTool(workspace, 'generate_schedule', {
    month: action.month,
    format: 'csv',
  });
  const data = unwrapToolData<{ outPath: string; statePath: string; format: string }>(result);
  return [
    `已生成 ${action.month} 排班。`,
    `输出文件：${data.outPath}`,
    `轮转状态：${data.statePath}`,
    `格式：${data.format}`,
  ].join('\n');
}
