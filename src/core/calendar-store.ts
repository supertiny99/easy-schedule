import { readFile } from 'node:fs/promises';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { validateCalendarConfig } from './config.js';
import { writeTextFileAtomic } from './schedule-store.js';
import type { CalendarConfig } from './types.js';

export async function readCalendarConfig(path: string): Promise<CalendarConfig> {
  return validateCalendarConfig(parseYaml(await readFile(path, 'utf8')));
}

export async function updateCalendarConfig(
  path: string,
  update: (calendar: CalendarConfig) => void | Promise<void>,
): Promise<CalendarConfig> {
  const calendar = await readCalendarConfig(path);
  await update(calendar);
  const validated = validateCalendarConfig(calendar);
  await writeCalendarConfig(path, validated);
  return validated;
}

export async function writeCalendarConfig(path: string, calendar: CalendarConfig): Promise<void> {
  const validated = validateCalendarConfig(calendar);
  await writeTextFileAtomic(path, stringifyYaml(validated));
}
