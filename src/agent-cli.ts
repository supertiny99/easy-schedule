#!/usr/bin/env node
export {
  createScheduleAgent,
  createScheduleTools,
  formatAgentConfigSummary,
  formatAgentError,
  formatLocalFallbackMessage,
  formatMissingApiKeyError,
  formatWorkspaceOnboarding,
  inspectWorkspaceSetup,
  resolveAgentApiKey,
  runScheduleAgentCli,
  tryHandleLocalReadOnlyMessage,
  tryPrepareLocalWriteMessage,
} from './agent/index.js';

import { runScheduleAgentCli } from './agent/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await runScheduleAgentCli();
}
