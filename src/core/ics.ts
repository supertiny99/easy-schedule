import type { ScheduleAssignment } from './types.js';

export interface IcsCalendarOptions {
  calendarName?: string;
}

export function assignmentsToIcsCalendar(assignments: ScheduleAssignment[], options: IcsCalendarOptions = {}): string {
  const groups = groupAssignments(assignments);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Easy Schedule//排班日历导出//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  if (options.calendarName) {
    lines.push(`X-WR-CALNAME:${escapeIcsText(options.calendarName)}`);
  }

  const timestamp = formatIcsTimestamp(new Date());
  for (const group of groups) {
    const slotsText = group.slots
      .map((slot) => `${slot.template}·${slot.slot}（${slot.group}）`)
      .join('\\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:${group.date}-${sanitizeIcsToken(group.staffId)}@easy-schedule`,
      `DTSTAMP:${timestamp}`,
      `DTSTART;VALUE=DATE:${formatIcsDate(group.date)}`,
      `DTEND;VALUE=DATE:${formatIcsDate(nextDay(group.date))}`,
      `SUMMARY:${escapeIcsText(`${group.staffName} 值班`)}`,
      `DESCRIPTION:${escapeIcsText(slotsText)}`,
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

export function countIcsEvents(assignments: ScheduleAssignment[]): number {
  return groupAssignments(assignments).length;
}

interface AssignmentGroup {
  date: string;
  staffId: string;
  staffName: string;
  slots: Array<{ template: string; slot: string; group: string }>;
}

function groupAssignments(assignments: ScheduleAssignment[]): AssignmentGroup[] {
  const groups = new Map<string, AssignmentGroup>();
  for (const assignment of assignments) {
    const key = `${assignment.date}|${assignment.staff_id}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        date: assignment.date,
        staffId: assignment.staff_id,
        staffName: assignment.staff_name,
        slots: [],
      };
      groups.set(key, group);
    }

    if (!group.slots.some((slot) => slot.template === assignment.template && slot.slot === assignment.slot)) {
      group.slots.push({ template: assignment.template, slot: assignment.slot, group: assignment.group });
    }
  }

  return [...groups.values()].sort((a, b) => a.date.localeCompare(b.date) || a.staffName.localeCompare(b.staffName));
}

function nextDay(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1;
  const day = Number(date.slice(8, 10));
  const next = new Date(Date.UTC(year, month, day + 1));
  return formatIcsDate(
    `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`,
  );
}

function formatIcsDate(date: string): string {
  return date.replaceAll('-', '');
}

function formatIcsTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function escapeIcsText(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\r\n', '\\n')
    .replaceAll('\n', '\\n');
}

function sanitizeIcsToken(value: string): string {
  return value.replaceAll(/[^\w.-]+/g, '_');
}

// RFC 5545 要求单行不超过 75 个八位字节；按 UTF-8 字节数折行，续行以空格开头。
function foldIcsLine(line: string): string {
  const bytes = (text: string) => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x7f ? 3 : 1), 0);

  if (bytes(line) <= 75) {
    return line;
  }

  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of line) {
    const charBytes = char.charCodeAt(0) > 0x7f ? 3 : 1;
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + charBytes > limit) {
      parts.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }

  if (current) {
    parts.push(current);
  }

  return parts.join('\r\n ');
}
