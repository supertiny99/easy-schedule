import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { PendingGenerateSchedule } from './types.js';
import type { AgentExecutionMode } from '../../tools.js';
import { executeScheduleTool } from './tool-runner.js';
import { formatCompactGeneratePreview, formatPreviewSchedule, formatScheduleOutputs, formatStaffList } from './formatters.js';

export async function tryHandleLocalReadOnlyMessage(message: string, workspace: string): Promise<string | undefined> {
  const normalized = message.trim();
  if (!normalized) {
    return undefined;
  }

  if (isStaffListQuestion(normalized)) {
    const result = await executeScheduleTool(workspace, 'list_staff', {});
    return formatStaffList(result);
  }

  const previewMonth = await parsePreviewMonth(normalized, workspace);
  if (previewMonth) {
    const result = await executeScheduleTool(workspace, 'preview_schedule', {
      month: previewMonth,
      format: 'json',
    });
    return formatPreviewSchedule(previewMonth, result);
  }

  if (isExportExcelRequest(normalized)) {
    const month = await parseScheduleMonth(normalized, workspace);
    const { createScheduleServices } = await import('../../../services/schedule-services.js');
    const svc = createScheduleServices({ workspace });
    if (month) {
      const result = await svc.exportExcel({ month });
      return `📄 已成功为您生成【${month}】标准打印版 Excel：\n\`${result.outPath}\`\n\n已按标准打印版格式规范排版。`;
    }
    const result = await svc.exportExcel({});
    return `📑 已成功为您生成【${result.year ?? 2026} 全年汇总】标准打印版 Excel（包含 12 个月份分表）：\n\`${result.outPath}\``;
  }

  const icsReply = await tryExportIcsReply(normalized, workspace);
  if (icsReply) {
    return icsReply;
  }

  if (isScheduleProgressQuestion(normalized)) {
    const result = await executeScheduleTool(workspace, 'list_schedule_outputs', {});
    return formatScheduleOutputs(result);
  }

  return undefined;
}

export async function tryPrepareLocalWriteMessage(
  message: string,
  workspace: string,
  mode?: AgentExecutionMode,
): Promise<{ text: string; action?: PendingGenerateSchedule } | undefined> {
  const normalized = message.trim();
  if (!isGenerateScheduleRequest(normalized)) {
    return undefined;
  }

  if (mode === 'readonly') {
    return {
      text: '🛡️ 当前处于【只读模式】，已阻止排班生成及数据修改操作。\n\n如需正式生成排班或修改数据，请在右上角将模式切换为【编辑模式】。',
    };
  }

  const month = await parseScheduleMonth(normalized, workspace);
  if (!month) {
    // 月份不明确时不再用固定话术拦截，交给大模型（或离线兜底话术）继续澄清
    return undefined;
  }

  const action = {
    type: 'generate_schedule' as const,
    month,
    outPath: `exports/schedule-${month}.csv`,
    statePath: '.easy-schedule/state.json',
    fullPreview: '',
  };
  const previewJson = await executeScheduleTool(workspace, 'preview_schedule', {
    month,
    format: 'json',
  });
  const fullPreview = await executeScheduleTool(workspace, 'preview_schedule', {
    month,
    format: 'md',
  });
  action.fullPreview = formatPreviewSchedule(month, fullPreview);

  return {
    action,
    text: [
      `准备正式生成 ${month} 排班。`,
      `输出文件：${action.outPath}`,
      `轮转状态：${action.statePath}`,
      '',
      '生成前快速预览：',
      formatCompactGeneratePreview(month, previewJson),
      '',
      '这会写入排班文件并更新轮转状态。请回复“确认”继续，“详情”查看完整逐日排班，或回复“取消”。',
    ].join('\n'),
  };
}

function isStaffListQuestion(message: string): boolean {
  return /(成员|人员|员工|名单)/.test(message) && /(哪些|有谁|查看|查一下|查询|列出|多少)/.test(message);
}

function isScheduleProgressQuestion(message: string): boolean {
  return /排班/.test(message) && !isGenerateScheduleRequest(message) && /(当前|现在|目前|已经|到几月|到几月份|进度|情况|文件|数据)/.test(message);
}

function isGenerateScheduleRequest(message: string): boolean {
  if (isExportFormatRequest(message)) {
    return false;
  }

  return /排班/.test(message) && /(生成|正式生成|导出|保存)/.test(message);
}

// “导出某种格式的文件”与“正式生成排班”是两类意图，后者才会进入待确认写流程
function isExportFormatRequest(message: string): boolean {
  return /(ics|ical|日历|excel|xlsx|csv|json|表格|打印版)/i.test(message);
}

export function isInitializeWorkspaceMessage(message: string): boolean {
  return ['初始化', '初始化项目', '创建项目', '新建项目'].includes(message.trim());
}

export function isConfirmMessage(message: string): boolean {
  return ['确认', '确定', '好的', '好', '继续', '执行', '生成'].includes(message.trim());
}

export function isCancelMessage(message: string): boolean {
  return ['取消', '算了', '不要', '停止'].includes(message.trim());
}

export function isDetailMessage(message: string): boolean {
  return ['详情', '详细', '完整', '完整预览', '查看详情'].includes(message.trim());
}

async function parsePreviewMonth(message: string, workspace: string): Promise<string | undefined> {
  if (!/(预览|查看|看一下|读取).*(排班)|排班.*(预览|查看|看一下)/.test(message)) {
    return undefined;
  }

  return parseScheduleMonth(message, workspace);
}

async function parseScheduleMonth(message: string, workspace: string): Promise<string | undefined> {
  const explicitYearMonth = parseExplicitYearMonth(message);
  if (explicitYearMonth) {
    return explicitYearMonth;
  }

  const month = parseMonthOnly(message);
  if (!month) {
    return undefined;
  }

  const year = await readWorkspaceCalendarYear(workspace);
  return `${year}-${String(month).padStart(2, '0')}`;
}

function parseExplicitYearMonth(message: string): string | undefined {
  const chineseMonth = message.match(/(\d{4})\s*年\s*(十[一二]?|[一二三四五六七八九]|\d{1,2})\s*月/);
  const dashedMonth = message.match(/(\d{4})-(\d{1,2})/);
  const match = chineseMonth ?? dashedMonth;
  if (!match) {
    return undefined;
  }

  const month = parseMonthValue(match[2]);
  if (!month) {
    return undefined;
  }

  return `${match[1]}-${String(month).padStart(2, '0')}`;
}

function parseMonthOnly(message: string): number | undefined {
  const numericMonth = message.match(/(?:^|[^\d])(\d{1,2})\s*月(?:份)?/);
  if (numericMonth) {
    return parseMonthValue(numericMonth[1]);
  }

  const chineseMonth = message.match(/(十[一二]?|[一二三四五六七八九])\s*月(?:份)?/);
  return chineseMonth ? parseMonthValue(chineseMonth[1]) : undefined;
}

function parseMonthValue(value: string): number | undefined {
  const chineseNumbers: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
    十一: 11,
    十二: 12,
  };
  const month = chineseNumbers[value] ?? Number(value);
  return Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined;
}

async function readWorkspaceCalendarYear(workspace: string): Promise<number> {
  const calendar = parseYaml(await readFile(resolve(workspace, 'calendar.yml'), 'utf8')) as { year?: unknown };
  if (typeof calendar.year !== 'number' || !Number.isInteger(calendar.year)) {
    throw new Error('calendar.yml missing numeric year');
  }

  return calendar.year;
}

function isExportExcelRequest(message: string): boolean {
  return /(?:导出|下载|生成).*(?:excel|xlsx|打印版|表格)/i.test(message);
}

async function tryExportIcsReply(message: string, workspace: string): Promise<string | undefined> {
  if (!/(?:ics|ical|日历)/i.test(message) || !/(?:导出|下载|生成|保存|转成|转换)/.test(message)) {
    return undefined;
  }

  try {
    const { createScheduleServices } = await import('../../../services/schedule-services.js');
    const svc = createScheduleServices({ workspace });
    const staffList = await svc.listStaff();
    const mentioned = staffList.staff.filter((member) => member.active && message.includes(member.name));
    const staffName = mentioned.length === 1 ? mentioned[0].name : undefined;
    const month = await parseScheduleMonth(message, workspace);
    const result = await svc.exportIcs({ month, staffName });
    const target = result.staffName ? `【${result.staffName}】的` : '';
    return [
      `📅 已成功导出${target}【${result.month}】排班日历（共 ${result.eventCount} 个值班日事件）：`,
      `\`${result.outPath}\``,
      '',
      '可直接导入 iOS/Android 日历、Google Calendar 或 Outlook。',
    ].join('\n');
  } catch {
    // 本地快速通道无法确定月份或人员时放行，交给大模型或离线兜底话术继续处理
    return undefined;
  }
}

// 大模型不可用（离线模式 / 未配置 API Key）时的兜底回复；确定性意图仍然给出精确提示
export function formatLocalFallbackMessage(message: string, mode: AgentExecutionMode, reason: 'offline' | 'missing-api-key'): string {
  if (isGenerateScheduleRequest(message.trim())) {
    return '请告诉我要生成哪一个月份的排班，例如“生成 2026 年 8 月排班”。';
  }

  const header =
    reason === 'missing-api-key'
      ? '已开启大模型，但尚未配置 API Key。'
      : `当前处于【本地离线模式】（运行模式：${mode === 'readonly' ? '🛡️ 只读' : '✏️ 编辑'}）。`;
  const footer =
    reason === 'missing-api-key'
      ? '如需使用大模型，请前往左下角“设置”页面配置 API Key。'
      : '如需使用大模型理解复杂自然语言，请打开顶部的【使用大模型】开关并配置 API Key。';

  return [
    header,
    '',
    '💡 您可以直接使用以下本地智能指令（零延迟/零 Token）：',
    '- “查一下当前有哪些人员”',
    '- “目前排班进度如何”',
    '- “帮我预览 2026 年 11 月排班”',
    '- “导出 2026 年 5 月排班日历（ics）”',
    ...(mode === 'edit' ? ['- “生成 2026 年 11 月排班”'] : []),
    '',
    footer,
  ].join('\n');
}
