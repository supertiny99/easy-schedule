# src Directory Organization Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganize `src/` so core scheduling, standard commands, executable shims, and agent terminal adapter code have clear boundaries while preserving current package binary compatibility.

**Architecture:** Keep root `src/cli.ts` and `src/agent-cli.ts` as compatibility shims for `dist/cli.js` and `dist/agent-cli.js`. Move reusable scheduling modules into `src/core/`, standard command implementation into `src/commands/`, executable entry modules into `src/bin/`, and agent terminal interaction into `src/agent/adapters/terminal/`.

**Tech Stack:** TypeScript ESM with `moduleResolution: NodeNext`, Commander, Node test runner, `tsx`, npm scripts.

---

## File Structure

- Create: `src/core/`
  - Owns current root domain modules: `calendar.ts`, `config.ts`, `errors.ts`, `exporters.ts`, `generate.ts`, `holidays.ts`, `init.ts`, `rotation.ts`, `rules.ts`, `schedule-store.ts`, `state.ts`, `types.ts`.
- Create: `src/commands/index.ts`
  - Owns the current `easy-schedule` command implementation from `src/cli.ts`, including `createProgram()`.
- Create: `src/bin/cli.ts`
  - Thin executable entry for the standard CLI.
- Modify: `src/cli.ts`
  - Compatibility shim that re-exports `createProgram` and runs the standard CLI when executed.
- Create: `src/agent/index.ts`
  - Agent-facing module entry and re-export surface currently provided by `src/agent-cli.ts`.
- Move: `src/agent/cli/*` to `src/agent/adapters/terminal/*`
  - Owns the terminal adapter for the agent.
- Create: `src/bin/agent-cli.ts`
  - Thin executable entry for the agent CLI.
- Modify: `src/agent-cli.ts`
  - Compatibility shim that re-exports the agent surface and runs the agent terminal adapter when executed.
- Modify: tests under `test/`
  - Keep behavior-focused assertions, update imports to `src/core/*` where domain modules move, and add minimal checks for shims/bin/adapters.

---

### Task 1: Add Structure Guard Tests

**Files:**
- Modify: `test/package.test.ts`
- Modify: `test/agent.test.ts`
- Modify: `test/cli.test.ts`

- [ ] **Step 1: Add package/script compatibility assertions**

In `test/package.test.ts`, add assertions to the existing package tests:

```ts
assert.equal(packageJson.bin['easy-schedule'], 'dist/cli.js');
assert.equal(packageJson.bin['easy-schedule-agent'], 'dist/agent-cli.js');
assert.equal(packageJson.scripts.dev, 'tsx src/cli.ts');
assert.equal(packageJson.scripts.agent, 'tsx src/agent-cli.ts');
```

Expected: the package tests explicitly lock both binary paths and both development scripts to the root shims.

- [ ] **Step 2: Add source entry constants for future moved files**

In `test/cli.test.ts`, keep `cliEntry = join(repoRoot, 'src', 'cli.ts')`. Add:

```ts
const binCliEntry = join(repoRoot, 'src', 'bin', 'cli.ts');
```

In `test/agent.test.ts`, keep `agentCliEntry = join(repoRoot, 'src', 'agent-cli.ts')`. Add:

```ts
const binAgentCliEntry = join(repoRoot, 'src', 'bin', 'agent-cli.ts');
```

- [ ] **Step 3: Add CLI bin smoke tests**

In `test/cli.test.ts`, add a test:

```ts
test('bin CLI entry shows help through command implementation', () => {
  const result = spawnSync(process.execPath, ['--import', tsxLoader, binCliEntry, '--help'], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /easy-schedule/);
  assert.match(result.stdout, /preview/);
});
```

- [ ] **Step 4: Add agent bin smoke test**

In `test/agent.test.ts`, add a test:

```ts
test('bin agent CLI entry can list tools without calling a model', () => {
  const result = spawnSync(process.execPath, ['--import', tsxLoader, binAgentCliEntry, '--workspace', process.cwd(), '--list-tools'], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /preview_schedule/);
  assert.match(result.stdout, /generate_schedule/);
});
```

- [ ] **Step 5: Run new tests to verify they fail before implementation**

Run: `npm test -- test/package.test.ts test/cli.test.ts test/agent.test.ts`

Expected: FAIL because `src/bin/cli.ts` and `src/bin/agent-cli.ts` do not exist yet.

- [ ] **Step 6: Keep failing tests uncommitted**

Do not commit the failing tests by themselves. Leave them in the working tree and continue to the implementation tasks. They should be committed together with the first task that makes them pass.

---

### Task 2: Move Core Scheduling Modules

**Files:**
- Create/move: `src/core/*.ts`
- Modify: all imports in `src/`, `test/`
- Keep as absent after move: current root domain module files listed in File Structure

- [ ] **Step 1: Move root domain modules into `src/core/`**

Move these files mechanically:

```text
src/calendar.ts -> src/core/calendar.ts
src/config.ts -> src/core/config.ts
src/errors.ts -> src/core/errors.ts
src/exporters.ts -> src/core/exporters.ts
src/generate.ts -> src/core/generate.ts
src/holidays.ts -> src/core/holidays.ts
src/init.ts -> src/core/init.ts
src/rotation.ts -> src/core/rotation.ts
src/rules.ts -> src/core/rules.ts
src/schedule-store.ts -> src/core/schedule-store.ts
src/state.ts -> src/core/state.ts
src/types.ts -> src/core/types.ts
```

- [ ] **Step 2: Update imports inside moved core files**

Because files moved together, most relative imports inside `src/core/` should stay same-depth:

```ts
import { UserError } from './errors.js';
import type { RotationState } from './types.js';
```

Expected: core files should not import from `../core/*`.

- [ ] **Step 3: Update non-core imports**

Update imports in `src/cli.ts`, `src/agent/tools.ts`, `src/agent/cli/*`, and tests from root modules to core modules:

```ts
import { loadConfigBundle } from './core/config.js';
import { generateSchedule } from './core/generate.js';
```

For files under `src/agent/`, use:

```ts
import { readState } from '../core/state.js';
```

For files under `src/agent/adapters/terminal/` after Task 4, this will become:

```ts
import { readState } from '../../../core/state.js';
```

- [ ] **Step 4: Run core-related tests**

Run: `npm test -- test/config.test.ts test/generate.test.ts test/calendar-rules.test.ts test/holidays.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit core move**

```bash
git add src test
git commit -m "refactor: move scheduling core modules"
```

---

### Task 3: Split Standard Command Implementation from Root CLI Shim

**Files:**
- Create: `src/commands/index.ts`
- Create: `src/bin/cli.ts`
- Modify: `src/cli.ts`

- [ ] **Step 1: Move `src/cli.ts` implementation into `src/commands/index.ts`**

Move the current command implementation, including `createProgram()`, helper functions, and imports, into `src/commands/index.ts`.

Update command imports to core paths:

```ts
import { loadConfigBundle } from '../core/config.js';
import { formatError, UserError } from '../core/errors.js';
```

- [ ] **Step 2: Create `src/bin/cli.ts`**

```ts
#!/usr/bin/env node
import { createProgram } from '../commands/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await createProgram().parseAsync(process.argv);
}
```

- [ ] **Step 3: Replace `src/cli.ts` with compatibility shim**

```ts
#!/usr/bin/env node
export { createProgram } from './commands/index.js';

import { createProgram } from './commands/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await createProgram().parseAsync(process.argv);
}
```

- [ ] **Step 4: Run CLI tests**

Run: `npm test -- test/cli.test.ts test/package.test.ts`

Expected: PASS for root shim and `src/bin/cli.ts` smoke coverage.

- [ ] **Step 5: Commit command split**

```bash
git add src/commands src/bin/cli.ts src/cli.ts test/cli.test.ts test/package.test.ts
git commit -m "refactor: split command implementation from cli shim"
```

---

### Task 4: Move Agent Terminal Adapter and Add Agent Entry Modules

**Files:**
- Create: `src/agent/index.ts`
- Create: `src/bin/agent-cli.ts`
- Move: `src/agent/cli/*` to `src/agent/adapters/terminal/*`
- Modify: `src/agent-cli.ts`
- Modify: `src/agent/tools.ts`
- Modify: `test/agent.test.ts`

- [ ] **Step 1: Move terminal adapter files**

Move:

```text
src/agent/cli/formatters.ts -> src/agent/adapters/terminal/formatters.ts
src/agent/cli/harness.ts -> src/agent/adapters/terminal/harness.ts
src/agent/cli/local-messages.ts -> src/agent/adapters/terminal/local-messages.ts
src/agent/cli/pending-actions.ts -> src/agent/adapters/terminal/pending-actions.ts
src/agent/cli/tool-runner.ts -> src/agent/adapters/terminal/tool-runner.ts
src/agent/cli/types.ts -> src/agent/adapters/terminal/types.ts
src/agent/cli/workspace.ts -> src/agent/adapters/terminal/workspace.ts
```

- [ ] **Step 2: Update adapter-relative imports**

Inside moved files, update imports to account for the deeper path. Examples:

```ts
import { loadAgentEnv } from '../../env.js';
import { createScheduleAgent, resolveAgentApiKey } from '../../runtime.js';
import { createScheduleTools } from '../../tools.js';
```

For core imports from terminal adapter files, use:

```ts
import { initProject } from '../../../core/init.js';
```

- [ ] **Step 3: Create `src/agent/index.ts`**

```ts
export { runScheduleAgentCli } from './adapters/terminal/harness.js';
export { formatAgentConfigSummary, formatAgentError, formatMissingApiKeyError } from './adapters/terminal/formatters.js';
export { tryHandleLocalReadOnlyMessage, tryPrepareLocalWriteMessage } from './adapters/terminal/local-messages.js';
export { formatWorkspaceOnboarding, inspectWorkspaceSetup } from './adapters/terminal/workspace.js';
export { createScheduleAgent, resolveAgentApiKey } from './runtime.js';
export { createScheduleTools } from './tools.js';
```

- [ ] **Step 4: Create `src/bin/agent-cli.ts`**

```ts
#!/usr/bin/env node
import { runScheduleAgentCli } from '../agent/index.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  await runScheduleAgentCli();
}
```

- [ ] **Step 5: Replace `src/agent-cli.ts` with compatibility shim**

```ts
#!/usr/bin/env node
export {
  createScheduleAgent,
  createScheduleTools,
  formatAgentConfigSummary,
  formatAgentError,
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
```

- [ ] **Step 6: Update tests only where necessary**

Keep `test/agent.test.ts` imports from `../src/agent-cli.js` to prove compatibility shim exports remain intact. Add or keep direct smoke test coverage for `src/bin/agent-cli.ts`.

Update the existing direct import for `initializeEmptyWorkspace` from:

```ts
import { initializeEmptyWorkspace } from '../src/agent/cli/workspace.js';
```

to:

```ts
import { initializeEmptyWorkspace } from '../src/agent/adapters/terminal/workspace.js';
```

- [ ] **Step 7: Run agent tests**

Run: `npm test -- test/agent.test.ts test/package.test.ts`

Expected: PASS.

- [ ] **Step 8: Commit agent adapter move**

```bash
git add src/agent src/bin/agent-cli.ts src/agent-cli.ts test/agent.test.ts test/package.test.ts
git commit -m "refactor: move agent terminal adapter"
```

---

### Task 5: Full Verification and Cleanup

**Files:**
- Modify only if verification exposes missed imports or stale references.

- [ ] **Step 1: Search for stale import paths**

Run:

```bash
rg -n "src/agent/cli|\\.\\./src/(calendar|config|errors|exporters|generate|holidays|init|rotation|rules|schedule-store|state|types)\\.js|from './(calendar|config|errors|exporters|generate|holidays|init|rotation|rules|schedule-store|state|types)\\.js'|from '../(calendar|config|errors|exporters|generate|holidays|init|rotation|rules|schedule-store|state|types)\\.js'" src test docs package.json
```

Expected: no stale source import paths. Mentions in historical design docs are acceptable only if they describe the previous state, but implementation-facing docs should reflect the new structure.

- [ ] **Step 2: Run full tests**

Run: `npm test`

Expected: PASS.

- [ ] **Step 3: Run TypeScript build**

Run: `npm run build`

Expected: PASS and `dist/cli.js`, `dist/agent-cli.js`, `dist/bin/cli.js`, and `dist/bin/agent-cli.js` exist.

- [ ] **Step 4: Verify built root shims**

Run:

```bash
node dist/cli.js --help
node dist/agent-cli.js --list-tools
```

Expected: both commands exit 0. `dist/cli.js --help` prints `easy-schedule`; `dist/agent-cli.js --list-tools` prints `preview_schedule` and `generate_schedule`.

- [ ] **Step 5: Run package dry-run check**

Run: `npm run check`

Expected: PASS. The dry-run package includes `dist` and `README.md` and keeps package binaries at `dist/cli.js` and `dist/agent-cli.js`.

- [ ] **Step 6: Commit verification fixes if needed**

If verification required import or test fixes:

```bash
git add src test docs package.json
git commit -m "chore: verify src directory organization"
```

If no fixes were needed, do not create an empty commit.
