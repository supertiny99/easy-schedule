import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface RecentWorkspace {
  path: string;
  name: string;
  openedAt: string;
}

export type AgentExecutionMode = 'readonly' | 'edit';

export interface AgentSettings {
  useLlm?: boolean;
  mode?: AgentExecutionMode;
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}

export interface FeishuSettings {
  appId?: string;
  appSecret?: string;
}

export interface FeatureFlags {
  feishuEnabled: boolean;
  agentEnabled: boolean;
}

export interface AppSettingsData {
  recentWorkspaces: RecentWorkspace[];
  features?: Partial<FeatureFlags>;
  agent?: AgentSettings;
  feishu?: FeishuSettings;
}

export interface AppSettingsStore {
  load(): Promise<AppSettingsData>;
  addRecentWorkspace(path: string): Promise<AppSettingsData>;
  removeRecentWorkspace(path: string): Promise<AppSettingsData>;
  updateFeatureFlags(features: Partial<FeatureFlags>): Promise<AppSettingsData>;
  updateAgentSettings(settings: AgentSettings): Promise<AppSettingsData>;
  updateFeishuSettings(settings: FeishuSettings): Promise<AppSettingsData>;
}

const maxRecentWorkspaces = 8;

export function createAppSettingsStore(filePath: string): AppSettingsStore {
  const read = async (): Promise<AppSettingsData> => {
    try {
      const parsed = JSON.parse(await readFile(filePath, 'utf8')) as Partial<AppSettingsData>;
      if (Array.isArray(parsed.recentWorkspaces)) {
        return {
          recentWorkspaces: parsed.recentWorkspaces.filter(isRecentWorkspace),
          features: {
            feishuEnabled: Boolean(parsed.features?.feishuEnabled),
            agentEnabled: Boolean(parsed.features?.agentEnabled),
          },
          agent: parsed.agent && typeof parsed.agent === 'object' ? parsed.agent : undefined,
          feishu: parsed.feishu && typeof parsed.feishu === 'object' ? parsed.feishu : undefined,
        };
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return { recentWorkspaces: [], features: { feishuEnabled: false, agentEnabled: false } };
      }

      throw error;
    }

    return { recentWorkspaces: [], features: { feishuEnabled: false, agentEnabled: false } };
  };

  const write = async (data: AppSettingsData): Promise<void> => {
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  };

  return {
    load: read,
    addRecentWorkspace: async (path) => {
      const data = await read();
      const entry: RecentWorkspace = {
        path,
        name: basename(path),
        openedAt: new Date().toISOString(),
      };
      const rest = data.recentWorkspaces.filter((item) => item.path !== path);
      return writeAndReturn({ ...data, recentWorkspaces: [entry, ...rest].slice(0, maxRecentWorkspaces) }, write);
    },
    removeRecentWorkspace: async (path) => {
      const data = await read();
      return writeAndReturn({ ...data, recentWorkspaces: data.recentWorkspaces.filter((item) => item.path !== path) }, write);
    },
    updateFeatureFlags: async (features) => {
      const data = await read();
      const nextFeatures: FeatureFlags = {
        feishuEnabled: features.feishuEnabled !== undefined ? features.feishuEnabled : Boolean(data.features?.feishuEnabled),
        agentEnabled: features.agentEnabled !== undefined ? features.agentEnabled : Boolean(data.features?.agentEnabled),
      };
      return writeAndReturn({ ...data, features: nextFeatures }, write);
    },
    updateAgentSettings: async (agentSettings) => {
      const data = await read();
      return writeAndReturn({ ...data, agent: { ...data.agent, ...agentSettings } }, write);
    },
    updateFeishuSettings: async (feishuSettings) => {
      const data = await read();
      // appId 以传入值为准；appSecret 留空表示保持原值（界面不回显密钥）
      const appId = feishuSettings.appId?.trim() || undefined;
      const appSecret = feishuSettings.appSecret?.trim() || data.feishu?.appSecret;
      const feishu = appId || appSecret ? { ...(appId ? { appId } : {}), ...(appSecret ? { appSecret } : {}) } : undefined;
      return writeAndReturn({ ...data, feishu }, write);
    },
  };
}

async function writeAndReturn(data: AppSettingsData, write: (data: AppSettingsData) => Promise<void>): Promise<AppSettingsData> {
  await write(data);
  return data;
}

function isRecentWorkspace(value: unknown): value is RecentWorkspace {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as RecentWorkspace).path === 'string' &&
    typeof (value as RecentWorkspace).name === 'string' &&
    typeof (value as RecentWorkspace).openedAt === 'string'
  );
}

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '');
  const index = normalized.lastIndexOf('/');
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}
