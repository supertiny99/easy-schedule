#!/usr/bin/env node
import { runScheduleAgentCli } from '../agent/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await runScheduleAgentCli();
}
