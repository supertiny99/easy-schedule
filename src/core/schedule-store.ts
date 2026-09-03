import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { validateScheduleConfig } from './config.js';
import type { ScheduleConfig } from './types.js';

export async function readScheduleConfig(path: string): Promise<ScheduleConfig> {
  return validateScheduleConfig(parseYaml(await readFile(path, 'utf8')));
}

export async function updateScheduleConfig(
  path: string,
  update: (schedule: ScheduleConfig) => void | Promise<void>,
): Promise<ScheduleConfig> {
  const schedule = await readScheduleConfig(path);
  await update(schedule);
  const validated = validateScheduleConfig(schedule);
  await writeScheduleConfig(path, validated);
  return validated;
}

export async function writeScheduleConfig(path: string, schedule: ScheduleConfig): Promise<void> {
  const validated = validateScheduleConfig(schedule);
  await writeTextFileAtomic(path, stringifyYaml(validated));
}

export async function writeTextFileAtomic(path: string, value: string): Promise<void> {
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await mkdir(dirname(path), { recursive: true });

  try {
    await writeFile(tempPath, value, 'utf8');
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}
