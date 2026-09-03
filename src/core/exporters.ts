import type { ScheduleAssignment, ScheduleExplanation } from './types.js';

const csvColumns: Array<keyof ScheduleAssignment> = [
  'date',
  'weekday',
  'day_type',
  'tags',
  'template',
  'slot',
  'rule_id',
  'rule_name',
  'group',
  'staff_id',
  'staff_name',
];

export function toCsv(assignments: ScheduleAssignment[]): string {
  const lines = [
    csvColumns.join(','),
    ...assignments.map((assignment) =>
      csvColumns.map((column) => escapeCsvCell(formatCsvValue(assignment[column]))).join(','),
    ),
  ];

  return `${lines.join('\n')}\n`;
}

export function parseCsvToAssignments(csv: string): ScheduleAssignment[] {
  const rows = parseCsv(csv);
  if (rows.length <= 1) {
    return [];
  }

  const headers = rows[0];
  return rows.slice(1).filter((row) => row.length > 1).map((row) => {
    const record = rowToRecord(headers, row);
    return {
      date: record.date ?? '',
      weekday: (record.weekday ?? 'monday') as ScheduleAssignment['weekday'],
      day_type: (record.day_type ?? 'workday') as ScheduleAssignment['day_type'],
      tags: record.tags ? record.tags.split('|').filter(Boolean) : [],
      template: record.template ?? '',
      slot: record.slot ?? '',
      rule_id: record.rule_id ?? '',
      rule_name: record.rule_name || undefined,
      group: record.group ?? '',
      staff_id: record.staff_id ?? '',
      staff_name: record.staff_name ?? '',
    };
  });
}

export function csvToMarkdown(csv: string): string {
  const rows = parseCsv(csv);
  if (rows.length === 0) {
    return '';
  }

  const assignments = rows.slice(1).filter((row) => row.length > 1);
  const sections: string[] = ['# 排班表'];
  let currentDate = '';
  let currentTemplate = '';

  for (const row of assignments) {
    const record = rowToRecord(rows[0], row);
    if (record.date !== currentDate) {
      currentDate = record.date;
      currentTemplate = '';
      sections.push('', `## ${record.date}`);
    }

    if (record.template !== currentTemplate) {
      currentTemplate = record.template;
      sections.push('', `### ${escapeMarkdownText(record.template)}`, '', '| 班次 | 规则 | 分组 | 值班人员 |', '| --- | --- | --- | --- |');
    }

    sections.push(
      `| ${escapeMarkdownText(record.slot)} | ${escapeMarkdownText(record.rule_name || record.rule_id)} | ${escapeMarkdownText(record.group)} | ${escapeMarkdownText(record.staff_name)} |`,
    );
  }

  return `${sections.join('\n')}\n`;
}

export function explanationsToMarkdown(explanations: ScheduleExplanation[]): string {
  if (explanations.length === 0) {
    return '';
  }

  const sections: string[] = ['# 排班说明', '', '| 日期 | 规则 | 分组 | 起始游标 | 下个游标 | 选中人员 | 跳过人员 |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const explanation of explanations) {
    sections.push(
      [
        explanation.date,
        escapeMarkdownText(explanation.rule_name ?? explanation.rule_id),
        escapeMarkdownText(explanation.group),
        String(explanation.start_cursor),
        String(explanation.next_cursor),
        escapeMarkdownText(explanation.selected_staff_ids.join('、') || '-'),
        escapeMarkdownText(explanation.skipped_staff_ids.join('、') || '-'),
      ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'),
    );
  }

  return `${sections.join('\n')}\n`;
}

function formatCsvValue(value: ScheduleAssignment[keyof ScheduleAssignment]): string {
  if (value === undefined) {
    return '';
  }
  return Array.isArray(value) ? value.join('|') : String(value);
}

function escapeCsvCell(value: string): string {
  if (!/[",\n]/.test(value)) {
    return value;
  }

  return `"${value.replaceAll('"', '""')}"`;
}

function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    const next = csv[index + 1];

    if (char === '"' && inQuotes && next === '"') {
      cell += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
      continue;
    }

    if (char === '\n' && !inQuotes) {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    if (char !== '\r') {
      cell += char;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function rowToRecord(headers: string[], row: string[]): Record<string, string> {
  return Object.fromEntries(headers.map((header, index) => [header, row[index] ?? '']));
}

function escapeMarkdownText(value: string): string {
  return value.replaceAll(/\s+/g, ' ').replaceAll('|', '\\|').trim();
}

export * from './excel-exporter.js';
export * from './ics.js';

