#!/usr/bin/env node
import { createProgram } from '../commands/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await createProgram().parseAsync(process.argv);
}
