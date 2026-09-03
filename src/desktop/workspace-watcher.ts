import { watch, type FSWatcher } from 'node:fs';

export interface WorkspaceWatcher {
  stop(): void;
}

const relevantFilePattern = /(^|\/)(schedule\.yml|calendar\.yml|state\.json(\.lock)?|schedule-\d{4}-\d{2}\.(csv|md|json))$/;
const debounceMs = 250;

export function createWorkspaceWatcher(workspace: string, onChange: (files: string[]) => void): WorkspaceWatcher {
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  const pending = new Set<string>();

  const flush = () => {
    timer = undefined;
    if (pending.size === 0) {
      return;
    }

    const files = [...pending];
    pending.clear();
    onChange(files);
  };

  try {
    watcher = watch(workspace, { recursive: true }, (_event, filename) => {
      if (!filename) {
        return;
      }

      const normalized = filename.replaceAll('\\', '/');
      if (!relevantFilePattern.test(normalized)) {
        return;
      }

      pending.add(normalized);
      if (timer === undefined) {
        timer = setTimeout(flush, debounceMs);
      }
    });
  } catch {
    return { stop: () => undefined };
  }

  return {
    stop: () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }

      pending.clear();
      watcher?.close();
      watcher = undefined;
    },
  };
}
