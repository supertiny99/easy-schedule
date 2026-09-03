import { Agent } from '@earendil-works/pi-agent-core';
import { createModels, createProvider, type Model } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { getScheduleAgentSystemPrompt } from './prompt.js';
import { createScheduleTools, type AgentExecutionMode } from './tools.js';

export interface CreateScheduleAgentOptions {
  workspace: string;
  provider: string;
  model: string;
  baseUrl?: string;
  thinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  mode?: AgentExecutionMode;
}

export function createScheduleAgent(options: CreateScheduleAgentOptions): Agent {
  const model = resolveModel(options);
  if (!model) {
    throw new Error(`unknown Pi model: ${options.provider}/${options.model}`);
  }

  const mode = options.mode ?? 'edit';

  return new Agent({
    initialState: {
      systemPrompt: getScheduleAgentSystemPrompt(mode),
      model,
      thinkingLevel: options.thinkingLevel ?? 'medium',
      tools: createScheduleTools({ workspace: options.workspace, mode }),
      messages: [],
    },
    getApiKey: (provider) => resolveAgentApiKey(provider),
    toolExecution: 'sequential',
  });
}

export function resolveAgentApiKey(provider: string): string | undefined {
  const keysByProvider: Record<string, string[]> = {
    'openai-compatible': ['EASY_SCHEDULE_AGENT_API_KEY', 'OPENAI_API_KEY'],
    openai: ['OPENAI_API_KEY'],
    anthropic: ['ANTHROPIC_API_KEY', 'ANTHROPIC_OAUTH_TOKEN'],
    google: ['GEMINI_API_KEY'],
    mistral: ['MISTRAL_API_KEY'],
    openrouter: ['OPENROUTER_API_KEY'],
    deepseek: ['DEEPSEEK_API_KEY'],
    groq: ['GROQ_API_KEY'],
    xai: ['XAI_API_KEY'],
  };

  for (const key of keysByProvider[provider] ?? []) {
    if (process.env[key]) {
      return process.env[key];
    }
  }

  return undefined;
}

function resolveModel(options: CreateScheduleAgentOptions) {
  if (!options.baseUrl) {
    return builtinModels().getModel(options.provider, options.model);
  }

  const apiKey = process.env.EASY_SCHEDULE_AGENT_API_KEY ?? process.env.OPENAI_API_KEY;
  const model: Model<'openai-completions'> = {
    id: options.model,
    name: options.model,
    api: 'openai-completions',
    provider: options.provider,
    baseUrl: options.baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 32000,
    ...(apiKey ? { headers: { authorization: `Bearer ${apiKey}` } } : {}),
    compat: {
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
    },
  };
  const models = createModels();
  models.setProvider(
    createProvider({
      id: options.provider,
      name: options.provider,
      baseUrl: options.baseUrl,
      auth: {
        apiKey: {
          name: 'Schedule agent API key',
          resolve: async () => {
            const apiKey = process.env.EASY_SCHEDULE_AGENT_API_KEY ?? process.env.OPENAI_API_KEY;
            return apiKey ? { auth: { apiKey }, source: 'process.env' } : undefined;
          },
        },
      },
      models: [model],
      api: openAICompletionsApi(),
    }),
  );

  return models.getModel(options.provider, options.model);
}
