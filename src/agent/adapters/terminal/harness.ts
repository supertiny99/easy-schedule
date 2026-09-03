import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Command } from 'commander';
import { loadAgentEnv } from '../../env.js';
import { createScheduleAgent, resolveAgentApiKey } from '../../runtime.js';
import { createScheduleTools } from '../../tools.js';
import type { PendingAction } from './types.js';
import { formatAgentConfigSummary, formatAgentError, formatGroupConfirmation, formatMissingApiKeyError } from './formatters.js';
import { isCancelMessage, isConfirmMessage, isDetailMessage, isInitializeWorkspaceMessage, tryHandleLocalReadOnlyMessage, tryPrepareLocalWriteMessage } from './local-messages.js';
import { executePendingAction, formatPendingActionDetail, parseSelectedGroupMembers } from './pending-actions.js';
import { formatWorkspaceOnboarding, initializeEmptyWorkspace, inspectWorkspaceSetup, resolveAgentWorkspacePath, tryPrepareGuidedSetupMessage } from './workspace.js';

export async function runScheduleAgentCli(argv = process.argv): Promise<void> {
  const program = new Command();

  program
    .name('easy-schedule-agent')
    .description('基于 Pi 的专门化排班 Agent')
    .option('--workspace <path>', '排班工作目录', process.cwd())
    .option('--default-env-file <path>', '公共环境变量文件；默认读取当前目录 .env')
    .option('--env-file <path>', '项目环境变量文件；默认读取 workspace 下的 .env')
    .option('--provider <provider>', 'Pi 模型 provider')
    .option('--model <model>', 'Pi 模型名称')
    .option('--base-url <url>', '自定义 OpenAI-compatible 模型请求地址')
    .option('--message <text>', '发送一条消息后退出')
    .option('--show-config', '显示 Agent 配置后退出，不调用模型')
    .option('--list-tools', '列出 Agent 内置排班工具后退出');

  program.parse(argv);
  const options = program.opts<{
    workspace: string;
    defaultEnvFile?: string;
    envFile?: string;
    provider: string;
    model: string;
    baseUrl?: string;
    message?: string;
    showConfig?: boolean;
    listTools?: boolean;
  }>();
  const workspace = await resolveAgentWorkspacePath(options.workspace);
  const env = await loadAgentEnv({ workspace, defaultEnvFile: options.defaultEnvFile, envFile: options.envFile });
  const provider = options.provider ?? process.env.EASY_SCHEDULE_AGENT_PROVIDER ?? 'openai';
  const model = options.model ?? process.env.EASY_SCHEDULE_AGENT_MODEL ?? 'gpt-4o-mini';
  const baseUrl = options.baseUrl ?? process.env.EASY_SCHEDULE_AGENT_BASE_URL;

  if (options.listTools) {
    for (const tool of createScheduleTools({ workspace })) {
      console.log(`${tool.name}\t${tool.description}`);
    }
    return;
  }

  if (options.showConfig) {
    console.log(
      JSON.stringify(
        {
          workspace,
          envFile: env.loadedFiles.at(-1),
          envFiles: env.loadedFiles,
          provider,
          model,
          baseUrl,
          hasApiKey: Boolean(resolveAgentApiKey(provider)),
        },
        null,
        2,
      ),
    );
    return;
  }

  let agent: ReturnType<typeof createScheduleAgent> | undefined;
  const getAgent = () => {
    if (!agent) {
      agent = createScheduleAgent({
        workspace,
        provider,
        model,
        baseUrl,
      });
      agent.subscribe((event) => {
        if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
          process.stdout.write(event.assistantMessageEvent.delta);
        }
      });
    }
    return agent;
  };

  if (options.message) {
    const setup = await inspectWorkspaceSetup(workspace);
    if (isInitializeWorkspaceMessage(options.message)) {
      process.stdout.write(`${await initializeEmptyWorkspace(workspace)}\n`);
      return;
    }
    if (setup.status !== 'ready') {
      process.stdout.write(`${formatWorkspaceOnboarding(setup)}\n`);
      return;
    }

    if (!resolveAgentApiKey(provider)) {
      console.error(formatMissingApiKeyError(provider));
      process.exitCode = 1;
      return;
    }

    const writeReply = await tryPrepareLocalWriteMessage(options.message, workspace);
    if (writeReply) {
      process.stdout.write(`${writeReply.text}\n`);
      return;
    }

    const localReply = await tryHandleLocalReadOnlyMessage(options.message, workspace);
    if (localReply) {
      process.stdout.write(`${localReply}\n`);
      return;
    }

    const activeAgent = getAgent();
    await activeAgent.prompt(options.message);
    if (activeAgent.state.errorMessage) {
      console.error(formatAgentError(activeAgent.state.errorMessage));
      process.exitCode = 1;
      return;
    }

    process.stdout.write('\n');
    return;
  }

  let pendingAction: PendingAction | undefined;
  let setup = await inspectWorkspaceSetup(workspace);
  const writePrompt = () => output.write('排班> ');

  const handleMessage = async (message: string): Promise<boolean> => {
    if (['exit', 'quit', '退出'].includes(message.trim().toLowerCase())) {
      return false;
    }

    if (message.trim()) {
      if (isInitializeWorkspaceMessage(message)) {
        process.stdout.write(`${await initializeEmptyWorkspace(workspace)}\n`);
        setup = await inspectWorkspaceSetup(workspace);
        if (setup.status !== 'ready') {
          process.stdout.write(`${formatWorkspaceOnboarding(setup)}\n`);
        }
        writePrompt();
        return true;
      }

      if (pendingAction && isCancelMessage(message)) {
        const cancelText = pendingAction.type === 'generate_schedule' ? '已取消本次生成。' : '已取消。';
        pendingAction = undefined;
        process.stdout.write(`${cancelText}\n`);
        writePrompt();
        return true;
      }

      if (pendingAction && isDetailMessage(message)) {
        process.stdout.write(`${formatPendingActionDetail(pendingAction)}\n`);
        writePrompt();
        return true;
      }

      if (pendingAction?.type === 'select_group_members') {
        const members = parseSelectedGroupMembers(message, pendingAction.staff);
        if (members.length === 0) {
          process.stdout.write('没有识别到有效成员。请输入编号，例如“1 2 3”，或回复“取消”。\n');
          writePrompt();
          return true;
        }

        pendingAction = {
          type: 'upsert_group',
          groupName: pendingAction.groupName,
          members,
        };
        process.stdout.write(`${formatGroupConfirmation(pendingAction)}\n`);
        writePrompt();
        return true;
      }

      if (pendingAction && isConfirmMessage(message)) {
        process.stdout.write(`${await executePendingAction(workspace, pendingAction)}\n`);
        pendingAction = undefined;
        setup = await inspectWorkspaceSetup(workspace);
        if (setup.status !== 'ready') {
          process.stdout.write(`${formatWorkspaceOnboarding(setup)}\n`);
        }
        writePrompt();
        return true;
      }

      if (pendingAction) {
        process.stdout.write('当前有一项待确认操作。请回复“确认”继续，“详情”查看内容，或“取消”。\n');
        writePrompt();
        return true;
      }

      setup = await inspectWorkspaceSetup(workspace);
      if (setup.status !== 'ready') {
        const guidedSetup = await tryPrepareGuidedSetupMessage(message, setup, workspace);
        if (guidedSetup) {
          pendingAction = guidedSetup.action;
          process.stdout.write(`${guidedSetup.text}\n`);
          writePrompt();
          return true;
        }

        process.stdout.write(`${formatWorkspaceOnboarding(setup)}\n`);
        writePrompt();
        return true;
      }

      const writeReply = await tryPrepareLocalWriteMessage(message, workspace);
      if (writeReply?.action) {
        pendingAction = writeReply.action;
        process.stdout.write(`${writeReply.text}\n`);
        writePrompt();
        return true;
      }
      if (writeReply) {
        process.stdout.write(`${writeReply.text}\n`);
        writePrompt();
        return true;
      }

      const localReply = await tryHandleLocalReadOnlyMessage(message, workspace);
      if (localReply) {
        process.stdout.write(`${localReply}\n`);
        writePrompt();
        return true;
      }

      if (!resolveAgentApiKey(provider)) {
        console.error(formatMissingApiKeyError(provider));
        writePrompt();
        return true;
      }

      const activeAgent = getAgent();
      await activeAgent.prompt(message);
      if (activeAgent.state.errorMessage) {
        console.error(formatAgentError(activeAgent.state.errorMessage));
      }
      process.stdout.write('\n');
      writePrompt();
    }

    return true;
  };

  console.log(formatAgentConfigSummary({ provider, model, baseUrl, hasApiKey: Boolean(resolveAgentApiKey(provider)) }));
  if (setup.status !== 'ready') {
    console.log(formatWorkspaceOnboarding(setup));
  }

  if (!input.isTTY) {
    const pipedInput = await readStdinText();
    writePrompt();
    for (const message of pipedInput.split(/\r?\n/)) {
      if (!(await handleMessage(message))) {
        return;
      }
    }
    return;
  }

  const rl = createInterface({ input, output });
  try {
    writePrompt();
    for await (const message of rl) {
      if (!(await handleMessage(message))) {
        break;
      }
    }
  } finally {
    rl.close();
  }
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString('utf8');
}
