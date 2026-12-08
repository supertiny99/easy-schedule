import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  ExportBundleInput,
  ExportBundleResult,
  ImportBundleInput,
  ImportBundleResult,
  ParsedBundleSummary,
  WorkspaceSetup,
} from '../services/types.js';
import { createScheduleServices, type ScheduleServices } from '../services/schedule-services.js';
import { createAppSettingsStore, type AppSettingsStore, type AgentSettings, type FeishuSettings, type FeatureFlags } from './app-settings.js';

import { FeishuClient } from '../core/feishu-client.js';
import { createWorkspaceWatcher, type WorkspaceWatcher } from './workspace-watcher.js';
import { formatLocalFallbackMessage, tryHandleLocalReadOnlyMessage, tryPrepareLocalWriteMessage } from '../agent/adapters/terminal/local-messages.js';
import { createScheduleAgent } from '../agent/runtime.js';
import { loadAgentEnv } from '../agent/env.js';
import { formatAgentError } from '../agent/adapters/terminal/formatters.js';

const appRootDir = import.meta.dirname;
const uiDistDir = join(appRootDir, '../../ui/dist');

// Linux / 国产操作系统兼容性开关
if (process.platform === 'linux') {
  if (process.env.NO_SANDBOX === '1' || process.env.ELECTRON_NO_SANDBOX === '1' || process.argv.includes('--no-sandbox')) {
    app.commandLine.appendSwitch('no-sandbox');
  }
  if (process.env.DISABLE_GPU === '1' || process.argv.includes('--disable-gpu')) {
    app.commandLine.appendSwitch('disable-gpu');
  }
}

// file:// 下 ES module 脚本受 CORS 限制，用自定义标准协议提供 UI 静态资源。
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function registerUiProtocol(): void {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!relativePath || relativePath.includes('..')) {
      return new Response('not found', { status: 404 });
    }

    return net.fetch(pathToFileURL(join(uiDistDir, relativePath)).toString());
  });
}

interface IpcError {
  message: string;
  name: string;
}

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError };

let mainWindow: BrowserWindow | undefined;
let services: ScheduleServices | undefined;
let watcher: WorkspaceWatcher | undefined;
let settings: AppSettingsStore | undefined;
let cachedScheduleAgent: { key: string; agent: ReturnType<typeof createScheduleAgent> } | undefined;

// 大模型会话按 workspace/模型/模式缓存，保证多轮对话（如追问月份后用户回复“8月”）能延续上下文
function getOrCreateScheduleAgent(options: {
  workspace: string;
  provider: string;
  model: string;
  baseUrl?: string;
  mode: 'readonly' | 'edit';
}): ReturnType<typeof createScheduleAgent> {
  const key = JSON.stringify([options.workspace, options.provider, options.model, options.baseUrl ?? null, options.mode]);
  if (!cachedScheduleAgent || cachedScheduleAgent.key !== key) {
    cachedScheduleAgent = { key, agent: createScheduleAgent(options) };
  }

  return cachedScheduleAgent.agent;
}

function requireSettings(): AppSettingsStore {
  settings ??= createAppSettingsStore(join(app.getPath('userData'), 'settings.json'));
  return settings;
}

function requireServices(): ScheduleServices {
  if (!services) {
    throw new Error('尚未打开排班项目，请先在启动页选择或创建项目目录。');
  }

  return services;
}

function handle<TArg, TResult>(channel: string, handler: (arg: TArg) => Promise<TResult> | TResult): void {
  ipcMain.handle(channel, async (_event, arg: TArg): Promise<IpcResult<TResult>> => {
    try {
      return { ok: true, data: await handler(arg) };
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: { message, name } };
    }
  });
}

async function openWorkspace(path: string): Promise<WorkspaceSetup> {
  const resolved = path.trim();
  if (!resolved) {
    throw new Error('项目目录不能为空。');
  }

  try {
    const info = await stat(resolved);
    if (!info.isDirectory()) {
      throw new Error(`所选路径不是目录：${resolved}`);
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`目录不存在：${resolved}`);
    }

    throw error;
  }

  services = createScheduleServices({
    workspace: resolved,
  });
  await requireSettings().addRecentWorkspace(resolved);

  watcher?.stop();
  watcher = createWorkspaceWatcher(resolved, (files) => {
    mainWindow?.webContents.send('workspace:changed', { files });
  });

  return services.inspectWorkspace();
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Easy Schedule',
    icon: join(appRootDir, '../../build/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(appRootDir, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) {
      void shell.openExternal(url);
    }

    return { action: 'deny' };
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadURL('app://local/index.html');
  }

  mainWindow.on('closed', () => {
    mainWindow = undefined;
  });

  if (process.argv.includes('--smoke')) {
    mainWindow.webContents.on('did-finish-load', () => {
      const checkOnce = async (): Promise<{ api: string; appMounted: boolean }> => {
        return (await mainWindow?.webContents.executeJavaScript(
          `({
            api: typeof window.scheduleApi,
            appMounted: Boolean(document.querySelector('#app') && document.querySelector('#app').childElementCount > 0),
          })`,
        )) as { api: string; appMounted: boolean };
      };

      const poll = async (attempt: number) => {
        const check = await checkOnce();
        if (check.api === 'object' && check.appMounted) {
          console.log(`[smoke] ${JSON.stringify(check)}`);
          await runWorkspaceSmoke();
          return;
        }

        if (attempt >= 20) {
          console.log(`[smoke] ${JSON.stringify(check)}`);
          app.exit(1);
          return;
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
        await poll(attempt + 1);
      };

      const runWorkspaceSmoke = async () => {
        const workspaceArg = process.argv.find((arg) => arg.startsWith('--smoke-workspace='));
        if (!workspaceArg || !mainWindow) {
          app.exit(0);
          return;
        }

        const workspace = workspaceArg.slice('--smoke-workspace='.length);
        try {
          const result = (await mainWindow.webContents.executeJavaScript(`(async () => {
            const setup = await window.scheduleApi.openWorkspace(${JSON.stringify(workspace)});
            const staff = await window.scheduleApi.listStaff();
            return { status: setup.status, staffCount: staff.staff.length };
          })()`)) as { status: string; staffCount: number };
          const passed = result.status === 'ready' && result.staffCount > 0;
          console.log(`[smoke] workspace ${JSON.stringify(result)}`);
          app.exit(passed ? 0 : 1);
        } catch (error) {
          console.error(`[smoke] workspace failed: ${error instanceof Error ? error.message : String(error)}`);
          app.exit(1);
        }
      };

      poll(0).catch((error: unknown) => {
        console.error(`[smoke] failed: ${error instanceof Error ? error.message : String(error)}`);
        app.exit(1);
      });
    });
  }
}

function registerIpcHandlers(): void {
  handle('app:defaultWorkspaceDir', async () => {
    const dir = join(app.getPath('documents'), 'EasySchedule');
    await mkdir(dir, { recursive: true });
    return dir;
  });

  handle('app:version', () => app.getVersion());

  handle('app:selectDirectory', async () => {
    const options = {
      title: '选择排班项目文件夹',
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  handle('app:selectImportFile', async () => {
    const options = {
      title: '选择要导入的排班备份文件',
      filters: [
        { name: 'Easy Schedule 备份包 (*.json, *.easyschedule)', extensions: ['json', 'easyschedule'] },
        { name: '所有文件', extensions: ['*'] },
      ],
      properties: ['openFile'] as Array<'openFile'>,
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) {
      return null;
    }

    const filePath = result.filePaths[0];
    const fileName = basename(filePath);
    const content = await readFile(filePath, 'utf8');
    return { filePath, fileName, content };
  });

  handle('app:selectHolidayFile', async () => {
    const options = {
      title: '选择节假日离线数据文件',
      filters: [
        { name: '节假日数据文件 (*.json, *.yml, *.yaml)', extensions: ['json', 'yml', 'yaml'] },
        { name: '所有文件', extensions: ['*'] },
      ],
      properties: ['openFile'] as Array<'openFile'>,
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) {
      return null;
    }

    const filePath = result.filePaths[0];
    const fileName = basename(filePath);
    const content = await readFile(filePath, 'utf8');
    return { filePath, fileName, content };
  });

  handle<{ defaultName?: string }, string | null>('app:selectExportPath', async (arg) => {
    const options = {
      title: '选择排班备份导出保存位置',
      defaultPath: arg?.defaultName || 'easy-schedule-bundle.json',
      filters: [
        { name: 'Easy Schedule 备份包 (*.json)', extensions: ['json'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    };
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
    return result.canceled ? null : (result.filePath ?? null);
  });

  handle<{ path: string }, Awaited<ReturnType<AppSettingsStore['removeRecentWorkspace']>>>('app:removeRecent', async (arg) => {
    return requireSettings().removeRecentWorkspace(arg.path);
  });

  handle('app:recents', () => requireSettings().load());

  handle('features:get', async (): Promise<FeatureFlags> => {
    const data = await requireSettings().load();
    return {
      feishuEnabled: Boolean(data.features?.feishuEnabled),
      agentEnabled: Boolean(data.features?.agentEnabled),
    };
  });

  handle<Partial<FeatureFlags>, FeatureFlags>('features:update', async (arg) => {
    const data = await requireSettings().updateFeatureFlags(arg);
    return {
      feishuEnabled: Boolean(data.features?.feishuEnabled),
      agentEnabled: Boolean(data.features?.agentEnabled),
    };
  });

  handle<{ path: string }, WorkspaceSetup>('workspace:open', async (arg) => openWorkspace(arg.path));

  handle<{ parentDir: string; name: string }, WorkspaceSetup>('workspace:create', async (arg) => {
    const name = arg.name.trim();
    if (!name || /[\\/]/.test(name)) {
      throw new Error('项目名称不能包含斜杠，且不能为空。');
    }

    const dir = join(arg.parentDir, name);
    await mkdir(dir, { recursive: true });
    return openWorkspace(dir);
  });

  handle<
    {
      parentDir: string;
      name: string;
      bundleData: string | Record<string, unknown>;
      restoreState?: boolean;
      restoreOutputs?: boolean;
    },
    { setup: WorkspaceSetup; importResult: ImportBundleResult }
  >('workspace:importAsNew', async (arg) => {
    const name = arg.name.trim();
    if (!name || /[\\/]/.test(name)) {
      throw new Error('项目名称不能包含斜杠，且不能为空。');
    }

    const dir = join(arg.parentDir, name);
    await mkdir(dir, { recursive: true });
    const tempServices = createScheduleServices({ workspace: dir });
    const importResult = await tempServices.importBundle({
      bundleData: arg.bundleData as any,
      targetWorkspace: dir,
      createBackup: false,
      restoreState: arg.restoreState,
      restoreOutputs: arg.restoreOutputs,
    });

    const setup = await openWorkspace(dir);
    return { setup, importResult };
  });

  handle('workspace:status', () => requireServices().inspectWorkspace());

  handle<{ holidayYear?: number }, Awaited<ReturnType<ScheduleServices['initializeProject']>>>('svc:initializeProject', (arg) =>
    requireServices().initializeProject(arg ?? {}),
  );

  handle<ExportBundleInput & { targetFilePath?: string }, ExportBundleResult & { savedFilePath?: string }>(
    'svc:exportBundle',
    async (arg) => {
      const result = await requireServices().exportBundle(arg);
      if (arg?.targetFilePath) {
        await writeFile(arg.targetFilePath, result.json, 'utf8');
        return { ...result, savedFilePath: arg.targetFilePath };
      }
      return result;
    },
  );

  handle<string | Record<string, unknown>, ParsedBundleSummary>('svc:parseBundle', (arg) =>
    requireServices().parseBundle(arg),
  );

  handle<ImportBundleInput, ImportBundleResult>('svc:importBundle', (arg) =>
    requireServices().importBundle(arg),
  );




  handle('svc:readProjectFiles', () => requireServices().readProjectFiles());
  handle('svc:readSchedule', () => requireServices().readSchedule());
  handle('svc:readCalendar', () => requireServices().readCalendar());
  handle<{ month: string }, { month: string }>('svc:validateProject', (arg) => requireServices().validateProject(arg));
  handle('svc:listScheduleOutputs', () => requireServices().listScheduleOutputs());
  handle('svc:listStaff', () => requireServices().listStaff());

  handle<{ namesText: string }, Awaited<ReturnType<ScheduleServices['importStaffNames']>>>('svc:importStaffNames', (arg) =>
    requireServices().importStaffNames(arg),
  );

  handle('svc:upsertStaff', (arg: Parameters<ScheduleServices['upsertStaff']>[0]) => requireServices().upsertStaff(arg));
  handle('svc:upsertGroup', (arg: Parameters<ScheduleServices['upsertGroup']>[0]) => requireServices().upsertGroup(arg));
  handle('svc:upsertTemplate', (arg: Parameters<ScheduleServices['upsertTemplate']>[0]) => requireServices().upsertTemplate(arg));
  handle('svc:deleteTemplate', (arg: Parameters<ScheduleServices['deleteTemplate']>[0]) => requireServices().deleteTemplate(arg));
  handle('svc:upsertSlot', (arg: Parameters<ScheduleServices['upsertSlot']>[0]) => requireServices().upsertSlot(arg));
  handle('svc:deleteSlot', (arg: Parameters<ScheduleServices['deleteSlot']>[0]) => requireServices().deleteSlot(arg));
  handle('svc:upsertRule', (arg: Parameters<ScheduleServices['upsertRule']>[0]) => requireServices().upsertRule(arg));
  handle('svc:deleteRule', (arg: Parameters<ScheduleServices['deleteRule']>[0]) => requireServices().deleteRule(arg));
  handle('svc:describeMonth', (arg: Parameters<ScheduleServices['describeMonth']>[0]) => requireServices().describeMonth(arg));
  handle('svc:skipAndShift', (arg: Parameters<ScheduleServices['skipAndShift']>[0]) => requireServices().skipAndShift(arg));
  handle('svc:undoSchedule', (arg: Parameters<ScheduleServices['undoSchedule']>[0]) => requireServices().undoSchedule(arg));
  handle('svc:setMonthArchived', (arg: Parameters<ScheduleServices['setMonthArchived']>[0]) => requireServices().setMonthArchived(arg));
  handle('svc:previewSchedule', (arg: { month: string; format?: 'md' | 'csv' | 'json' }) => requireServices().previewSchedule(arg));
  handle('svc:generateSchedule', (arg: { month: string; format?: 'csv' | 'md' | 'json' }) => requireServices().generateSchedule(arg));
  handle('svc:upsertCalendarDate', (arg: Parameters<ScheduleServices['upsertCalendarDate']>[0]) =>
    requireServices().upsertCalendarDate(arg),
  );
  handle('svc:removeCalendarDate', (arg: { date: string }) => requireServices().removeCalendarDate(arg));
  handle('svc:syncHolidayCalendar', (arg: Parameters<ScheduleServices['syncHolidayCalendar']>[0]) =>
    requireServices().syncHolidayCalendar(arg),
  );
  handle('svc:importHolidayCalendar', (arg: Parameters<ScheduleServices['importHolidayCalendar']>[0]) =>
    requireServices().importHolidayCalendar(arg),
  );
  handle('svc:previewHolidayCalendar', (arg: Parameters<ScheduleServices['previewHolidayCalendar']>[0]) =>
    requireServices().previewHolidayCalendar(arg),
  );
  handle('svc:getBuiltinHolidayYears', () => requireServices().getBuiltinHolidayYears());
  handle('svc:deleteScheduleOutput', (arg: Parameters<ScheduleServices['deleteScheduleOutput']>[0]) =>
    requireServices().deleteScheduleOutput(arg),
  );
  handle('svc:exportExcel', (arg: Parameters<ScheduleServices['exportExcel']>[0]) =>
    requireServices().exportExcel(arg),
  );
  handle('svc:exportIcs', (arg: Parameters<ScheduleServices['exportIcs']>[0]) => requireServices().exportIcs(arg ?? {}));
  handle('svc:syncFeishu', (arg: Parameters<ScheduleServices['syncFeishuCalendar']>[0]) =>
    requireServices().syncFeishuCalendar(arg ?? {}, (progress) => {
      mainWindow?.webContents.send('feishu:syncProgress', progress);
    }),
  );
  handle('svc:syncFeishuBitable', (arg: Parameters<ScheduleServices['syncFeishuBitable']>[0]) =>
    requireServices().syncFeishuBitable(arg),
  );
  handle('svc:syncFeishuMetadata', (arg: Parameters<ScheduleServices['syncFeishuMetadata']>[0]) =>
    requireServices().syncFeishuMetadata(arg),
  );
  handle('svc:initFeishuBitable', (arg: Parameters<ScheduleServices['initFeishuBitable']>[0]) =>
    requireServices().initFeishuBitable(arg),
  );
  handle('svc:feishuStaffMatches', () => requireServices().listFeishuStaffMatches());
  handle('svc:saveFeishuStaffMatch', (arg: Parameters<ScheduleServices['saveFeishuStaffMatch']>[0]) =>
    requireServices().saveFeishuStaffMatch(arg),
  );

  handle<{ relativePath: string }, void>('shell:revealPath', async (arg) => {
    const absolutePath = requireServices().resolvePath(arg.relativePath);
    shell.showItemInFolder(absolutePath);
  });

  handle<{ url: string }, void>('shell:openExternal', async (arg) => {
    if (!/^https:\/\//.test(arg.url)) {
      throw new Error(`仅允许打开 https 链接：${arg.url}`);
    }

    await shell.openExternal(arg.url);
  });

  handle<
    { message: string; mode?: 'readonly' | 'edit' },
    {
      text: string;
      previewMonth?: string;
      action?: { type: 'generate_schedule'; month: string; outPath: string; statePath: string; fullPreview: string };
    }
  >('agent:sendMessage', async (arg) => {
    const currentServices = requireServices();
    const workspace = currentServices.workspace;
    const message = arg.message.trim();
    const appSettings = await requireSettings().load();
    const mode = arg.mode ?? appSettings.agent?.mode ?? 'readonly';

    // 1. 本地只读快速通道：仅处理确定性意图（查人员/预览/进度/导出 Excel 或 ICS），命中即返回
    const readOnlyReply = await tryHandleLocalReadOnlyMessage(message, workspace);
    if (readOnlyReply) {
      const previewMatch = readOnlyReply.match(/(\d{4}-\d{2})\s*排班预览/);
      return { text: readOnlyReply, previewMonth: previewMatch ? previewMatch[1] : undefined };
    }

    // 2. 本地写操作准备：仅在明确“生成某月排班”时拦截；月份不明确时返回 undefined 继续走大模型
    const writeReply = await tryPrepareLocalWriteMessage(message, workspace, mode);
    if (writeReply) {
      return { text: writeReply.text, action: writeReply.action };
    }

    // 3. 云端大模型：本地规则无法确定意图的自然语言请求全部交由大模型处理
    const useLlm = appSettings.agent?.useLlm ?? false;

    await loadAgentEnv({ workspace });
    const provider = appSettings.agent?.provider || process.env.EASY_SCHEDULE_AGENT_PROVIDER || 'openai-compatible';
    const model = appSettings.agent?.model || process.env.EASY_SCHEDULE_AGENT_MODEL || 'gpt-4o-mini';
    const baseUrl = appSettings.agent?.baseUrl || process.env.EASY_SCHEDULE_AGENT_BASE_URL;
    const apiKey = appSettings.agent?.apiKey || process.env.EASY_SCHEDULE_AGENT_API_KEY || process.env.OPENAI_API_KEY;

    if (useLlm && apiKey) {
      process.env.EASY_SCHEDULE_AGENT_API_KEY = apiKey;
      process.env.OPENAI_API_KEY = apiKey;

      try {
        const agent = getOrCreateScheduleAgent({ workspace, provider, model, baseUrl, mode });
        await agent.prompt(message);

        if (agent.state.errorMessage) {
          return { text: `AI 助手调用失败: ${formatAgentError(agent.state.errorMessage)}` };
        }

        const lastMessage = agent.state.messages.at(-1);
        let text = '已完成处理。';
        if (lastMessage?.role === 'assistant') {
          const content = lastMessage.content;
          if (typeof content === 'string') {
            text = content;
          } else if (Array.isArray(content)) {
            text = content
              .map((c) => (typeof c === 'string' ? c : 'text' in c ? (c as { text: string }).text : ''))
              .filter(Boolean)
              .join('\n');
          }
        }
        return { text };
      } catch (error) {
        const errMessage = error instanceof Error ? error.message : String(error);
        return { text: `AI 助手调用失败: ${formatAgentError(errMessage)}` };
      }
    }

    // 4. 大模型不可用（未开启开关 / 未配置 API Key）时的兜底回复
    return { text: formatLocalFallbackMessage(message, mode, useLlm ? 'missing-api-key' : 'offline') };
  });

  handle<{ action: { type: 'generate_schedule'; month: string; outPath: string; statePath: string } }, { text: string; outPath: string; statePath: string }>(
    'agent:confirmAction',
    async (arg) => {
      const appSettings = await requireSettings().load();
      const mode = appSettings.agent?.mode ?? 'readonly';
      if (mode === 'readonly') {
        throw new Error('当前处于【只读模式】，已阻止排班写入。请先在右上角切换为【编辑模式】后再确认。');
      }

      const currentServices = requireServices();
      const res = await currentServices.generateSchedule({
        month: arg.action.month,
        format: 'csv',
      });
      return {
        text: `✅ 已成功生成 ${arg.action.month} 排班并更新轮转状态！`,
        outPath: res.outPath,
        statePath: res.statePath,
      };
    },
  );

  handle('agent:resetSession', async () => {
    cachedScheduleAgent = undefined;
    return { ok: true };
  });

  handle('agent:getConfig', async () => {
    const appSettings = await requireSettings().load();
    const currentServices = services;
    if (currentServices) {
      await loadAgentEnv({ workspace: currentServices.workspace });
    }
    const useLlm = appSettings.agent?.useLlm ?? false;
    const mode = appSettings.agent?.mode ?? 'readonly';
    const provider = appSettings.agent?.provider || process.env.EASY_SCHEDULE_AGENT_PROVIDER || 'openai-compatible';
    const model = appSettings.agent?.model || process.env.EASY_SCHEDULE_AGENT_MODEL || 'gpt-4o-mini';
    const baseUrl = appSettings.agent?.baseUrl || process.env.EASY_SCHEDULE_AGENT_BASE_URL;
    const hasApiKey = Boolean(appSettings.agent?.apiKey || process.env.EASY_SCHEDULE_AGENT_API_KEY || process.env.OPENAI_API_KEY);
    return { useLlm, mode, provider, model, baseUrl, hasApiKey };
  });

  handle<AgentSettings, { ok: boolean }>('agent:updateConfig', async (arg) => {
    await requireSettings().updateAgentSettings(arg);
    if (arg.apiKey) {
      process.env.EASY_SCHEDULE_AGENT_API_KEY = arg.apiKey;
      process.env.OPENAI_API_KEY = arg.apiKey;
    }
    return { ok: true };
  });

  handle('feishu:getConfig', async () => {
    return requireServices().readFeishuConfig();
  });

  handle<FeishuSettings, { ok: boolean }>('feishu:updateConfig', async (arg) => {
    await requireServices().updateFeishuConfig(arg);
    return { ok: true };
  });

  handle<{ appId?: string; appSecret?: string } | undefined, { ok: boolean }>('feishu:testConnection', async (arg) => {
    let appId = arg?.appId?.trim();
    let appSecret = arg?.appSecret?.trim();

    if (!appId || !appSecret) {
      const saved = await requireServices().readFeishuConfig();
      appId ||= saved.appId;
      if (!appSecret && saved.hasSecret) {
        const fullSaved = await import('../services/schedule-services.js').then((m) => m.readFeishuConfig(requireServices().workspace));
        appSecret = fullSaved.appSecret;
      }
    }

    if (!appId || !appSecret) {
      throw new Error('请先填写 App ID 与 App Secret，再测试连接。');
    }

    const client = new FeishuClient({ appId, appSecret });
    await client.getTenantAccessToken();
    return { ok: true };
  });

  handle<{ appId?: string; appSecret?: string } | undefined, import('../services/types.js').FeishuDiagnosisResult>('feishu:diagnose', async (arg) => {
    let appId = arg?.appId?.trim();
    let appSecret = arg?.appSecret?.trim();

    if (!appId || !appSecret) {
      const saved = await requireServices().readFeishuConfig();
      appId ||= saved.appId;
      if (!appSecret && saved.hasSecret) {
        const fullSaved = await import('../services/schedule-services.js').then((m) => m.readFeishuConfig(requireServices().workspace));
        appSecret = fullSaved.appSecret;
      }
    }

    if (!appId || !appSecret) {
      return {
        ok: false,
        steps: [
          {
            name: '飞书应用凭据配置',
            status: 'fail',
            message: '尚未配置 App ID 与 App Secret。请先在「设置 → 飞书日历同步」中填写并保存。',
          },
        ],
        usersFound: 0,
        error: '尚未配置飞书应用凭据。',
      };
    }

    const client = new FeishuClient({ appId, appSecret });
    return client.diagnose();
  });
}

void app.whenReady().then(() => {
  app.setAboutPanelOptions({
    applicationName: 'Easy Schedule',
    applicationVersion: app.getVersion(),
    copyright: '以 MIT 协议开源',
  });
  registerUiProtocol();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  watcher?.stop();
  watcher = undefined;
  app.quit();
});

app.on('before-quit', () => {
  watcher?.stop();
  watcher = undefined;
});
