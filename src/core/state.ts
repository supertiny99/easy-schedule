import { mkdir, readFile, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { UserError } from './errors.js';
import { writeTextFileAtomic } from './schedule-store.js';
import type { RotationState } from './types.js';

const stateSchema = z.object({
  rotation: z.record(z.string().min(1), z.number().int().nonnegative()),
});

export async function readState(path: string): Promise<RotationState> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as unknown;
    const result = stateSchema.safeParse(parsed);
    if (!result.success) {
      throw new UserError(`invalid state file ${path}: ${result.error.issues.map((issue) => issue.message).join('; ')}`);
    }

    return result.data;
  } catch (error) {
    if (isMissingFileError(error)) {
      return { rotation: {} };
    }

    if (error instanceof SyntaxError) {
      throw new UserError(`invalid state file ${path}: ${error.message}`);
    }

    throw error;
  }
}

export async function writeState(path: string, state: RotationState): Promise<void> {
  const result = stateSchema.safeParse(state);
  if (!result.success) {
    throw new UserError(`invalid state value for ${path}: ${result.error.issues.map((issue) => issue.message).join('; ')}`);
  }

  await writeTextFileAtomic(path, `${JSON.stringify(result.data, null, 2)}\n`);
}

export async function withStateLock<T>(statePath: string, action: () => Promise<T>): Promise<T> {
  const lockPath = `${statePath}.lock`;
  await mkdir(dirname(statePath), { recursive: true });
  try {
    await mkdir(lockPath);
  } catch (error) {
    if (isFileExistsError(error)) {
      throw new UserError(`state file is locked: ${statePath}`);
    }

    throw error;
  }

  try {
    return await action();
  } finally {
    await rmdir(lockPath).catch(() => undefined);
  }
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isFileExistsError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}
