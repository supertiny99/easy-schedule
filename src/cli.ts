#!/usr/bin/env node
export { createProgram } from './commands/index.js';

import { createProgram } from './commands/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await createProgram().parseAsync(process.argv);
}
