import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize as normalizePath, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { PendingImportStaff, PendingInitImportStaff, PendingSelectGroupMembers, PendingUpsertGroup, WorkspaceSetup } from './types.js';
import { formatGroupConfirmation, formatGroupMemberSelection } from './formatters.js';
import { createScheduleServices } from '../../../services/schedule-services.js';
import type { InitializeProjectOptions } from '../../../services/types.js';

export type { InitializeProjectOptions };

export async function resolveAgentWorkspacePath(workspacePath: string): Promise<string> {
  const requested = workspacePath.trim() || process.cwd();
  const resolved = resolve(requested);
  if (isAbsolute(requested) || (await fileExists(resolved))) {
    return resolved;
  }

  const normalized = normalizePath(requested).replace(/^\.[/\\]/, '');
  if (
    normalized &&
    normalized !== '.' &&
    !normalized.startsWith('..') &&
    !normalized.includes('/') &&
    !normalized.includes('\\')
  ) {
    return resolve('workspace', normalized);
  }

  return resolved;
}

export async function inspectWorkspaceSetup(workspace: string): Promise<WorkspaceSetup> {
  return createScheduleServices({ workspace }).inspectWorkspace();
}

export function formatWorkspaceOnboarding(setup: WorkspaceSetup): string {
  if (setup.status === 'missing_project') {
    return [
      '当前工作区还不是排班项目：缺少基础配置文件。',
      setup.missingFiles.length > 0 ? `缺少：${setup.missingFiles.join('、')}` : undefined,
      '',
      '可以回复“初始化”创建空项目。',
      '然后我会引导你按三步补齐：',
      '1. 添加人员：直接粘贴姓名，一行一个人',
      '2. 创建分组：例如“大堂A组：张三、李四、王五”',
      '3. 设置规则：例如“工作日大厅值班每天 1 人，从大堂A组轮转”',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (setup.status === 'missing_staff') {
    return '当前项目已初始化，但还没有人员。\n请直接粘贴人员名单，一行一个人；我会整理后请你确认再写入。';
  }

  if (setup.status === 'missing_groups') {
    return '当前项目已有人员，但还没有分组。\n请输入分组名称，例如“大堂A组”；我会列出已有人员供你选择。';
  }

  if (setup.status === 'missing_rules') {
    return '当前项目已有人员和分组，但还没有排班规则。\n请描述规则，例如“工作日大厅值班每天 1 人，从大堂A组轮转”。';
  }

  return '当前排班项目配置已完整，可以预览或生成排班。';
}

export async function initializeEmptyWorkspace(workspace: string, options: InitializeProjectOptions = {}): Promise<string> {
  await createScheduleServices({ workspace }).initializeProject(options);
  return [
    '已初始化空排班项目。',
    '已创建：schedule.yml、calendar.yml、.easy-schedule/state.json',
  ].join('\n');
}

export async function tryPrepareGuidedSetupMessage(
  message: string,
  setup: WorkspaceSetup,
  workspace: string,
): Promise<{ text: string; action: PendingInitImportStaff | PendingImportStaff | PendingUpsertGroup | PendingSelectGroupMembers } | undefined> {
  if (setup.status === 'missing_groups') {
    return tryPrepareGroupSetupMessage(message, workspace);
  }

  const staffNames = parsePastedStaffNames(message);
  if (staffNames.length === 0) {
    return undefined;
  }

  if (setup.status === 'missing_project') {
    return {
      action: { type: 'init_import_staff', namesText: message, staffNames },
      text: [
        '我可以先初始化空排班项目，再导入这些人员：',
        staffNames.join('、'),
        '',
        '这会创建 schedule.yml、calendar.yml、.easy-schedule/state.json，并写入人员名单。',
        '请回复“确认”继续，或回复“取消”。',
      ].join('\n'),
    };
  }

  if (setup.status === 'missing_staff') {
    return {
      action: { type: 'import_staff', namesText: message, staffNames },
      text: [
        '我识别到这些人员：',
        staffNames.join('、'),
        '',
        '这会写入 schedule.yml。',
        '请回复“确认”继续，或回复“取消”。',
      ].join('\n'),
    };
  }

  return undefined;
}

async function tryPrepareGroupSetupMessage(
  message: string,
  workspace: string,
): Promise<{ text: string; action: PendingUpsertGroup | PendingSelectGroupMembers } | undefined> {
  const staff = await readWorkspaceStaff(workspace);
  const match = /^(.+?)[:：](.+)$/.exec(message.trim());
  if (!match) {
    const groupName = parseGroupName(message);
    if (!groupName || staff.length === 0) {
      return undefined;
    }

    return {
      action: { type: 'select_group_members', groupName, staff },
      text: formatGroupMemberSelection(groupName, staff),
    };
  }

  const groupName = match[1].trim();
  const memberText = match[2].trim();
  if (!groupName || !memberText) {
    return undefined;
  }

  const members = parseGroupMembers(memberText, staff);
  if (members.length === 0) {
    return undefined;
  }

  return {
    action: { type: 'upsert_group', groupName, members },
    text: formatGroupConfirmation({ type: 'upsert_group', groupName, members }),
  };
}

function parseGroupName(message: string): string | undefined {
  const groupName = message.trim();
  if (!groupName || /(排班|规则|初始化|创建|生成|预览|查看|查询|确认|取消)/.test(groupName)) {
    return undefined;
  }

  return groupName.length <= 30 ? groupName : undefined;
}

async function readWorkspaceStaff(workspace: string): Promise<Array<{ id: string; name: string }>> {
  const schedule = parseYaml(await readFile(join(resolve(workspace), 'schedule.yml'), 'utf8')) as {
    staff?: Record<string, { name?: string }>;
  } | null;
  return Object.entries(schedule?.staff ?? {})
    .map(([id, staff]) => ({ id, name: staff.name ?? id }))
    .filter((staff) => Boolean(staff.name));
}

function parseGroupMembers(memberText: string, staff: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  const explicitNames = memberText
    .split(/[\r\n,，、\s]+/)
    .map((name) => name.trim())
    .filter(Boolean);

  const candidates = explicitNames.length > 1 ? explicitNames : splitConcatenatedStaffNames(memberText, staff);
  const byName = new Map(staff.map((item) => [item.name, item]));
  const members: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();
  for (const name of candidates) {
    const member = byName.get(name);
    if (member && !seen.has(member.id)) {
      members.push(member);
      seen.add(member.id);
    }
  }

  return members;
}

function splitConcatenatedStaffNames(text: string, staff: Array<{ id: string; name: string }>): string[] {
  let remaining = text.trim();
  const namesByLength = staff.map((item) => item.name).sort((a, b) => b.length - a.length);
  const names: string[] = [];
  while (remaining) {
    const matched = namesByLength.find((name) => remaining.startsWith(name));
    if (!matched) {
      return [];
    }
    names.push(matched);
    remaining = remaining.slice(matched.length).trim();
  }

  return names;
}

function parsePastedStaffNames(message: string): string[] {
  const normalized = message.trim();
  if (
    !normalized ||
    /[:：]/.test(normalized) ||
    /(排班|规则|分组|初始化|创建|生成|预览|查看|查询)/.test(normalized)
  ) {
    return [];
  }

  const names = normalized
    .split(/[\r\n,，、\s]+/)
    .map((name) => name.trim())
    .filter(Boolean);
  return names.length > 0 && names.every((name) => /^[\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9_-]{0,19}$/u.test(name))
    ? [...new Set(names)]
    : [];
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}
