import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export interface LoadAgentEnvOptions {
  workspace: string;
  defaultEnvFile?: string;
  envFile?: string;
}

export interface LoadAgentEnvResult {
  files: Array<{ path: string; loaded: boolean; keys: string[] }>;
  loadedFiles: string[];
  keys: string[];
}

export async function loadAgentEnv(options: LoadAgentEnvOptions): Promise<LoadAgentEnvResult> {
  const defaultEnvPath = resolve(options.defaultEnvFile ?? '.env');
  const workspaceEnvPath = resolve(options.envFile ?? resolve(options.workspace, '.env'));
  const paths = defaultEnvPath === workspaceEnvPath ? [defaultEnvPath] : [defaultEnvPath, workspaceEnvPath];
  const files: LoadAgentEnvResult['files'] = [];
  const keys: string[] = [];

  for (const path of paths) {
    const result = await loadOneEnvFile(path, Boolean(options.defaultEnvFile || path === workspaceEnvPath && options.envFile));
    files.push(result);
    keys.push(...result.keys);
  }

  return {
    files,
    loadedFiles: files.filter((file) => file.loaded).map((file) => file.path),
    keys,
  };
}

async function loadOneEnvFile(path: string, required: boolean): Promise<{ path: string; loaded: boolean; keys: string[] }> {
  let content = '';
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT' && !required) {
      return { path, loaded: false, keys: [] };
    }

    throw error;
  }

  const keys: string[] = [];
  for (const [key, value] of parseEnv(content)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
      keys.push(key);
    }
  }

  return { path, loaded: true, keys };
}

function parseEnv(content: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trimStart() : trimmed;
    const separatorIndex = withoutExport.indexOf('=');
    if (separatorIndex <= 0) {
      continue;
    }

    const key = withoutExport.slice(0, separatorIndex).trim();
    const rawValue = withoutExport.slice(separatorIndex + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    entries.push([key, unquoteValue(rawValue)]);
  }

  return entries;
}

function unquoteValue(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  const commentIndex = value.indexOf(' #');
  return commentIndex >= 0 ? value.slice(0, commentIndex).trimEnd() : value;
}
