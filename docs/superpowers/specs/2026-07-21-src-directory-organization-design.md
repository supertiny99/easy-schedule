# src Directory Organization Design

## Context

The project currently keeps core scheduling modules at `src/`, the standard CLI entry at `src/cli.ts`, and the conversational agent entry at `src/agent-cli.ts`. Agent terminal UI code is already grouped under `src/agent/cli/`.

This layout works, but upcoming Lark bot support would add another chat adapter. Without clearer boundaries, new entry points may keep accumulating at the root of `src/`. The design should also avoid multiple directories named `cli`, because that makes the architecture look like several competing CLIs instead of one binary layer plus distinct adapters.

## Goals

- Keep public package binaries compatible: `easy-schedule` and `easy-schedule-agent` should continue to point to `dist/cli.js` and `dist/agent-cli.js`.
- Separate core scheduling logic from command-line and chat adapter code.
- Make room for future Lark bot integration without mixing it into the terminal CLI harness.
- Keep the refactor mechanical and low risk.

## Proposed Structure

```text
src/
  bin/
    cli.ts
    agent-cli.ts
  commands/
    index.ts
  agent/
    index.ts
    runtime.ts
    tools.ts
    prompt.ts
    env.ts
    adapters/
      terminal/
        harness.ts
        local-messages.ts
        pending-actions.ts
        tool-runner.ts
        workspace.ts
        formatters.ts
        types.ts
  core/
    calendar.ts
    config.ts
    errors.ts
    exporters.ts
    generate.ts
    holidays.ts
    init.ts
    rotation.ts
    rules.ts
    schedule-store.ts
    state.ts
    types.ts
  cli.ts
  agent-cli.ts
```

`src/cli.ts` and `src/agent-cli.ts` stay as thin compatibility shims so package output paths remain stable. `src/bin/` owns the executable entry modules, `src/commands/` owns the standard `easy-schedule` command definitions, and `src/agent/index.ts` becomes the agent-facing module entry and re-export surface. Terminal chat interaction moves to `src/agent/adapters/terminal/`.

Development scripts should keep targeting the root shims (`tsx src/cli.ts` and `tsx src/agent-cli.ts`) in this refactor. That keeps local development aligned with the package binary paths.

## Module Boundaries

- `src/core/` owns pure scheduling behavior, project file parsing, state files, exports, and domain errors.
- `src/bin/` owns executable entry modules only. These files should stay thin.
- `src/commands/` owns the `easy-schedule` command definitions and terminal-specific output for the non-agent command surface.
- `src/agent/` owns the schedule agent runtime, prompt, tools, environment loading, and chat-oriented behavior.
- `src/agent/adapters/terminal/` owns the terminal adapter for the agent. Future Lark support should become a separate adapter, such as `src/agent/adapters/lark/`, instead of being added to the terminal adapter.

## Migration Plan

1. Move root domain modules into `src/core/` and update imports.
2. Move the current `src/cli.ts` command implementation into `src/commands/index.ts`.
3. Create `src/bin/cli.ts` and keep root `src/cli.ts` as a compatibility shim for the existing `dist/cli.js` binary path.
4. Move the current `src/agent-cli.ts` exported surface into `src/agent/index.ts`.
5. Move `src/agent/cli/` to `src/agent/adapters/terminal/` and update imports.
6. Create `src/bin/agent-cli.ts` and keep root `src/agent-cli.ts` as a compatibility shim for the existing `dist/agent-cli.js` binary path.
7. Update tests that import `../src/agent-cli.js` only if the shim no longer exports the same symbols. Prefer preserving those exports to reduce test churn.
8. Verify the root shims preserve current exports and executable behavior, including shebang-compatible emitted files for `dist/cli.js` and `dist/agent-cli.js`.
9. Run the full test/build checks.

## Non-Goals

- Do not implement Lark bot support in this refactor.
- Do not change CLI flags, output text, generated file locations, or package binary names.
- Do not redesign `ScheduleAgent` behavior or conversation state.
- Do not add persistence for agent messages as part of this directory cleanup.
- Do not change `package.json` binary paths in this refactor; root shims preserve compatibility.
- Do not change `package.json` development scripts in this refactor; they should keep exercising the compatibility shims.

## Testing

- Run `npm test`.
- Run `npm run build`.
- Run package-level checks if the mechanical move affects published files or binary output.
- Optionally run `npm run check` as final verification because it includes tests, build, and package dry-run.

## Acceptance Criteria

- Existing tests pass without behavior changes.
- `npm run dev -- --help` still works.
- `npm run agent -- --help` still works.
- Built package still exposes `dist/cli.js` and `dist/agent-cli.js`.
- New code placement makes future Lark chat adapter placement obvious without another root-level entry point.
