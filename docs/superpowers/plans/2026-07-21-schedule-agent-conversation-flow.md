# Schedule Agent Conversation Flow Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the first usable version of the approved scheduling Agent conversation flow: confirmed initialization, conservative pending-action handling, local rule drafting, and project summary.

**Architecture:** Keep the terminal adapter as the deterministic conversation state owner. The model may remain available for fallback conversation, but local handlers own onboarding, pending actions, confirmation parsing, rule drafts, and write execution. Reuse existing schedule tools and core config validation instead of introducing new storage or direct YAML edits in the adapter.

**Tech Stack:** TypeScript, Node.js `node:test`, `tsx`, Commander, YAML parser, existing Easy Schedule core modules and Agent tools.

---

## File Structure

- Modify `src/agent/adapters/terminal/types.ts`
  - Add `PendingInitProject`.
  - Add rule draft and rule pending action types.
  - Add a `DraftRuleReview` type if the implementation keeps draft review separate from `PendingAction`.
- Modify `src/agent/adapters/terminal/harness.ts`
  - Route `初始化` into `PendingInitProject` instead of writing immediately.
  - Run deterministic `--message` local read/write handlers before API-key validation.
  - Reject mixed confirmation input while pending.
  - Add draft-review handling before rule pending actions.
  - Let `missing_rules` attempt local rule draft handling before falling back to onboarding.
  - Re-check workspace setup after each confirmed write.
- Modify `src/agent/adapters/terminal/pending-actions.ts`
  - Execute `init_project`.
  - Execute `upsert_rule`.
  - Format rule pending details.
- Modify `src/agent/adapters/terminal/local-messages.ts`
  - Make confirmation/detail/cancel parsing exact and conservative.
  - Add local project summary handling.
  - Add local rule draft preparation for common first-version patterns.
- Modify `src/agent/adapters/terminal/workspace.ts`
  - Export helpers needed for rule draft validation only if necessary.
  - Keep onboarding text aligned with confirmed initialization.
- Modify `src/agent/adapters/terminal/formatters.ts`
  - Add formatters for init confirmation, rule draft review, rule final confirmation, rule write result, and project summary.
- Modify `src/agent/prompt.ts`
  - Tighten prompt language so the model produces drafts and does not execute writes.
- Modify `test/agent.test.ts`
  - Add terminal journey tests and parser/formatter tests near existing Agent tests.

Do not modify core scheduling algorithms in this plan.

## Task 1: Confirmed Empty Project Initialization

**Files:**
- Modify: `src/agent/adapters/terminal/types.ts`
- Modify: `src/agent/adapters/terminal/harness.ts`
- Modify: `src/agent/adapters/terminal/pending-actions.ts`
- Modify: `src/agent/adapters/terminal/formatters.ts`
- Test: `test/agent.test.ts`

- [ ] **Step 1: Write the failing test for interactive initialization requiring confirmation**

Add or replace the current direct-initialization behavior test in `test/agent.test.ts`:

```ts
test('interactive agent CLI asks for confirmation before initializing an empty workspace', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-init-confirm-')), 'qf');

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '初始化\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /准备初始化空排班项目/);
  assert.match(result.stdout, /请回复“确认”/);
  await assert.rejects(() => stat(join(dir, 'schedule.yml')), /ENOENT/);
});

test('interactive agent CLI initializes an empty workspace after confirmation', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-init-confirmed-')), 'qf');

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '初始化\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /准备初始化空排班项目/);
  assert.match(result.stdout, /已初始化空排班项目/);
  await stat(join(dir, 'schedule.yml'));
  await stat(join(dir, 'calendar.yml'));
  await stat(join(dir, '.easy-schedule', 'state.json'));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- test/agent.test.ts`

Expected: FAIL because `初始化` currently writes immediately.

- [ ] **Step 3: Add `PendingInitProject`**

In `src/agent/adapters/terminal/types.ts`, add:

```ts
export interface PendingInitProject {
  type: 'init_project';
}
```

Add it to the `PendingAction` union.

- [ ] **Step 4: Add init confirmation formatter**

In `src/agent/adapters/terminal/formatters.ts`, add:

```ts
export function formatInitProjectConfirmation(): string {
  return [
    '准备初始化空排班项目。',
    '',
    '这会创建 schedule.yml、calendar.yml、.easy-schedule/state.json。',
    '请回复“确认”继续，或回复“取消”。',
  ].join('\n');
}
```

- [ ] **Step 5: Route interactive `初始化` into pending**

In `src/agent/adapters/terminal/harness.ts`, change the interactive `isInitializeWorkspaceMessage(message)` branch so it sets:

```ts
pendingAction = { type: 'init_project' };
process.stdout.write(`${formatInitProjectConfirmation()}\n`);
```

Then write the prompt and return. Do not call `initializeEmptyWorkspace` in that branch.

For `--message 初始化`, keep single-shot behavior read-only by printing the confirmation text and exiting without writing.

- [ ] **Step 6: Execute confirmed init**

In `src/agent/adapters/terminal/pending-actions.ts`, handle:

```ts
if (action.type === 'init_project') {
  return initializeEmptyWorkspace(workspace);
}
```

Also update `formatPendingActionTitle` and `formatPendingActionBody` for `init_project`.

- [ ] **Step 7: Run tests**

Run: `npm test -- test/agent.test.ts`

Expected: PASS for the new initialization tests and existing onboarding/import tests.

- [ ] **Step 8: Commit**

```bash
git add src/agent/adapters/terminal/types.ts src/agent/adapters/terminal/harness.ts src/agent/adapters/terminal/pending-actions.ts src/agent/adapters/terminal/formatters.ts test/agent.test.ts
git commit -m "feat: confirm schedule agent initialization"
```

## Task 2: Conservative Pending Confirmation Parsing

**Files:**
- Modify: `src/agent/adapters/terminal/local-messages.ts`
- Modify: `src/agent/adapters/terminal/harness.ts`
- Test: `test/agent.test.ts`

- [ ] **Step 1: Write failing tests for mixed confirmation input**

Add:

```ts
test('interactive agent CLI rejects mixed confirmation text while pending', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-mixed-confirm-')), 'qf');

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '张三、李四\n确认但去掉李四\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /当前有一项待确认操作/);
  assert.match(result.stdout, /已导入 2 位人员/);
});

test('interactive agent CLI does not treat generate as pending confirmation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-generate-not-confirm-'));
  await initProject(dir);

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '生成 8 月份排班。\n生成\n取消\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        OPENAI_API_KEY: 'test-key',
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /准备正式生成 2026-08 排班/);
  assert.match(result.stdout, /当前有一项待确认操作/);
  assert.match(result.stdout, /已取消本次生成/);
  await assert.rejects(() => stat(join(dir, 'exports', 'schedule-2026-08.csv')), /ENOENT/);
});
```

- [ ] **Step 2: Run the test to verify it fails if mixed input confirms**

Run: `npm test -- test/agent.test.ts`

Expected: FAIL if mixed text is treated as confirmation, otherwise PASS after Task 1 may already satisfy part of this.

- [ ] **Step 3: Make confirm/detail/cancel exact**

In `src/agent/adapters/terminal/local-messages.ts`, keep the word lists aligned with the spec and normalize by trimming only. Do not use substring matching.

The exact confirmation list must be:

```ts
['确认', '确定', '好的', '好', '继续', '执行']
```

Remove `生成` from `isConfirmMessage`. `生成 8 月份排班` remains a generate request only when no `pendingAction` exists.

The exact detail list must be:

```ts
['详情', '详细', '完整', '完整预览', '查看详情']
```

The exact cancel list must be:

```ts
['取消', '算了', '不要', '停止']
```

If needed, add:

```ts
function normalizeControlMessage(message: string): string {
  return message.trim();
}
```

Use the normalized exact value for `isConfirmMessage`, `isCancelMessage`, and `isDetailMessage`.

- [ ] **Step 4: Keep pending guard before draft/model fallback**

In `src/agent/adapters/terminal/harness.ts`, confirm the `pendingAction` guard runs before setup handling, local write handling, local read-only handling, and model fallback. If a pending action exists and the input is not exact confirm/detail/cancel, write:

```text
当前有一项待确认操作。请回复“确认”继续，“详情”查看内容，或“取消”。
```

- [ ] **Step 5: Run tests**

Run: `npm test -- test/agent.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/agent/adapters/terminal/local-messages.ts src/agent/adapters/terminal/harness.ts test/agent.test.ts
git commit -m "fix: require exact pending confirmations"
```

## Task 3: Single-Shot Deterministic Messages Before API Key Validation

**Files:**
- Modify: `src/agent/adapters/terminal/harness.ts`
- Test: `test/agent.test.ts`

- [ ] **Step 1: Write failing tests for local `--message` without API key**

Add:

```ts
test('single-shot agent CLI handles local summary without API key', async () => {
  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', join(repoRoot, 'demo'), '--message', '查看当前有哪些人员'],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /当前工作空间共有/);
  assert.doesNotMatch(result.stderr, /API key/);
});

test('single-shot agent CLI handles local preview without API key', async () => {
  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', join(repoRoot, 'demo'), '--message', '预览 2026 年 8 月排班'],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /2026-08 排班预览/);
  assert.doesNotMatch(result.stderr, /API key/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/agent.test.ts`

Expected: FAIL because single-shot mode checks API key before deterministic local handlers.

- [ ] **Step 3: Move local handlers before API-key validation**

In `src/agent/adapters/terminal/harness.ts`, inside the `if (options.message)` block:

1. Resolve setup.
2. For `isInitializeWorkspaceMessage(options.message)`, print `formatInitProjectConfirmation()` and return without writing.
3. If setup is incomplete and not `missing_rules`, keep onboarding behavior.
4. Run `tryPrepareLocalWriteMessage(options.message, workspace)` and print its text if matched.
5. Run `tryHandleLocalReadOnlyMessage(options.message, workspace)` and print its reply if matched.
6. Only after those deterministic paths fail, check `resolveAgentApiKey(provider)` before model fallback.

Keep the existing behavior that single-shot `--message` does not hold an interactive pending action across process exit.

- [ ] **Step 4: Run tests**

Run: `npm test -- test/agent.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/agent/adapters/terminal/harness.ts test/agent.test.ts
git commit -m "fix: allow local agent messages without api key"
```

## Task 4: Local Rule Draft Review and Rule Pending Action

**Files:**
- Modify: `src/agent/adapters/terminal/types.ts`
- Modify: `src/agent/adapters/terminal/local-messages.ts`
- Modify: `src/agent/adapters/terminal/harness.ts`
- Modify: `src/agent/adapters/terminal/pending-actions.ts`
- Modify: `src/agent/adapters/terminal/formatters.ts`
- Modify: `src/agent/prompt.ts`
- Test: `test/agent.test.ts`

- [ ] **Step 1: Write failing test for common workday rule journey**

Add:

```ts
test('interactive agent CLI drafts and confirms a workday rotation rule', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-rule-workday-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      '  staff-002:',
      '    name: 李四',
      'settings:',
      '  allow_same_day_duplicates: false',
      'groups:',
      '  大堂A组:',
      '    members: [staff-001, staff-002]',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '工作日大厅值班每天 1 人，从大堂A组轮转\n确认\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /我理解为新增这条规则/);
  assert.match(result.stdout, /班次：大厅值班/);
  assert.match(result.stdout, /日期：工作日/);
  assert.match(result.stdout, /准备写入排班规则/);
  assert.match(result.stdout, /已写入排班规则/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /大厅值班/);
  assert.match(schedule, /group: 大堂A组/);
  assert.match(schedule, /count: 1/);
});
```

- [ ] **Step 2: Write failing test for invalid rule draft validation**

Add:

```ts
test('local rule draft rejects unknown groups before pending confirmation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-rule-unknown-group-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      'settings:',
      '  allow_same_day_duplicates: false',
      'groups:',
      '  大堂A组:',
      '    members: [staff-001]',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '工作日大厅值班每天 1 人，从不存在组轮转\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /没有找到分组/);
  assert.doesNotMatch(result.stdout, /准备写入排班规则/);
});
```

- [ ] **Step 3: Write failing tests for invalid rule counts**

Add:

```ts
test('local rule draft rejects non-positive and excessive headcount before pending confirmation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-rule-invalid-count-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      'settings:',
      '  allow_same_day_duplicates: false',
      'groups:',
      '  大堂A组:',
      '    members: [staff-001]',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const excessive = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '工作日大厅值班每天 2 人，从大堂A组轮转\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(excessive.status, 0);
  assert.match(excessive.stdout, /人数超过分组可用成员数/);
  assert.doesNotMatch(excessive.stdout, /准备写入排班规则/);
});
```

The parser should treat missing or invalid counts as no draft. A separate direct parser unit test is optional if the helper is exported; otherwise the CLI journey above is enough for the first implementation.

- [ ] **Step 4: Run tests to verify they fail**

Run: `npm test -- test/agent.test.ts`

Expected: FAIL because there is no local rule draft journey.

- [ ] **Step 5: Add rule types**

In `src/agent/adapters/terminal/types.ts`, add:

```ts
export interface RuleDraft {
  template: string;
  slot: string;
  ruleId: string;
  condition: 'workday' | 'rest_day' | 'saturday_rest_day' | 'sunday_rest_day' | 'ordinary_holiday' | 'major_holiday';
  group: string;
  count: number;
  strategy: 'rotation' | 'group_rotation';
}

export interface PendingUpsertRule {
  type: 'upsert_rule';
  rule: RuleDraft;
}

export interface RuleDraftReview {
  type: 'rule_draft_review';
  rule: RuleDraft;
}
```

Add `PendingUpsertRule` to `PendingAction`.

- [ ] **Step 6: Add rule formatters**

In `src/agent/adapters/terminal/formatters.ts`, add:

```ts
export function formatRuleDraftReview(rule: RuleDraft): string {
  return [
    '我理解为新增这条规则：',
    '',
    `班次：${rule.slot}`,
    `日期：${formatRuleCondition(rule.condition)}`,
    `人员来源：${rule.group}`,
    `人数：每天 ${rule.count} 人`,
    `方式：${rule.strategy === 'group_rotation' ? '按分组顺序轮转' : '轮转'}`,
    '',
    '如果理解不对，可以继续说明要改哪里。',
    '如果理解正确，请回复“确认”，我会准备写入前的最终确认。',
  ].join('\n');
}

export function formatRuleConfirmation(rule: RuleDraft): string {
  return [
    '准备写入排班规则：',
    '',
    `规则：${rule.ruleId}`,
    `模板：${rule.template}`,
    `班次：${rule.slot}`,
    `日期：${formatRuleCondition(rule.condition)}`,
    `分组：${rule.group}`,
    `人数：${rule.count}`,
    '',
    '这会写入 schedule.yml。',
    '请回复“确认”继续，或回复“取消”。',
  ].join('\n');
}
```

Use ASCII identifiers and import `RuleDraft` as a type from `types.ts`. Add a local helper:

```ts
function formatRuleCondition(condition: RuleDraft['condition']): string {
  const labels: Record<RuleDraft['condition'], string> = {
    workday: '工作日',
    rest_day: '休息日',
    saturday_rest_day: '周六休息日',
    sunday_rest_day: '周日休息日',
    ordinary_holiday: '普通节假日',
    major_holiday: '春节/国庆',
  };
  return labels[condition];
}
```

- [ ] **Step 7: Implement local rule draft parser**

In `src/agent/adapters/terminal/local-messages.ts`, add and export:

```ts
export async function tryPrepareLocalRuleDraftMessage(
  message: string,
  workspace: string,
): Promise<{ text: string; draft?: RuleDraftReview } | undefined> {
  const normalized = message.trim();
  if (!/值班|早晚班|排班/.test(normalized) || !/轮转|每天|每日/.test(normalized)) {
    return undefined;
  }

  const condition = parseRuleCondition(normalized);
  const count = parseRuleCount(normalized);
  const group = await parseExistingGroup(normalized, workspace);
  const slot = parseRuleSlot(normalized);

  if (!condition || !count || !slot) {
    return undefined;
  }

  if (!group) {
    return { text: '没有找到分组。请使用已有分组名称，或先创建分组。' };
  }

  if (count > group.members.length) {
    return { text: `人数超过分组可用成员数：${group.name} 只有 ${group.members.length} 人。请调整人数或先增加分组成员。` };
  }

  const rule: RuleDraft = {
    template: slot,
    slot,
    ruleId: slugRuleId(`${slot}-${condition}-${group.name}`),
    condition,
    group: group.name,
    count,
    strategy: 'rotation',
  };

  return {
    draft: { type: 'rule_draft_review', rule },
    text: formatRuleDraftReview(rule),
  };
}
```

Keep parser scope intentionally narrow for this task:

- `工作日` maps to `workday`.
- `周六` maps to `saturday_rest_day`.
- `周日` maps to `sunday_rest_day`.
- `普通节假日` maps to `ordinary_holiday`.
- `春节` or `国庆` maps to `major_holiday`.
- `每天 1 人`, `每日 1 人`, or `1 人` maps to count.
- Count must be a positive integer.
- The group must exactly match an existing group name from `schedule.yml`.
- Count must be less than or equal to that group's member count before draft review is created.
- Slot defaults to `大厅值班` if the text contains `大厅`; `早晚班` if it contains `早晚班`; otherwise use the first `...值班` phrase.

Do not support batch rules in this task; leave batch for a later plan task unless needed by tests.

- [ ] **Step 8: Wire draft review in harness**

In `src/agent/adapters/terminal/harness.ts`:

- Add `let ruleDraftReview: RuleDraftReview | undefined;` next to `pendingAction`.
- If `ruleDraftReview` exists and the user sends exact cancel, clear it.
- If `ruleDraftReview` exists and the user sends exact confirm, convert it to:

```ts
pendingAction = { type: 'upsert_rule', rule: ruleDraftReview.rule };
ruleDraftReview = undefined;
process.stdout.write(`${formatRuleConfirmation(pendingAction.rule)}\n`);
```

- If `ruleDraftReview` exists and user sends other text, call `tryPrepareLocalRuleDraftMessage` with the new text. If it returns a draft, replace the draft and print the updated draft. Otherwise ask the user to revise the rule or cancel.
- When setup is `missing_rules`, call `tryPrepareLocalRuleDraftMessage` before falling back to `formatWorkspaceOnboarding(setup)`.
- When setup is `ready`, call `tryPrepareLocalRuleDraftMessage` before model fallback.

The `setup.status !== 'ready'` branch must not blindly return onboarding for `missing_rules`; it needs this order:

```ts
if (setup.status !== 'ready') {
  const guidedSetup = await tryPrepareGuidedSetupMessage(message, setup, workspace);
  if (guidedSetup) {
    // existing guided setup handling
  }

  if (setup.status === 'missing_rules') {
    const ruleReply = await tryPrepareLocalRuleDraftMessage(message, workspace);
    if (ruleReply?.draft) {
      ruleDraftReview = ruleReply.draft;
      process.stdout.write(`${ruleReply.text}\n`);
      writePrompt();
      return true;
    }
    if (ruleReply) {
      process.stdout.write(`${ruleReply.text}\n`);
      writePrompt();
      return true;
    }
  }

  process.stdout.write(`${formatWorkspaceOnboarding(setup)}\n`);
  writePrompt();
  return true;
}
```

- [ ] **Step 9: Execute pending rule writes**

In `src/agent/adapters/terminal/pending-actions.ts`, handle:

```ts
if (action.type === 'upsert_rule') {
  await executeScheduleTool(workspace, 'draft_rule', action.rule);
  return `已写入排班规则：${action.rule.ruleId}`;
}
```

Update detail formatting so `详情` on an `upsert_rule` pending action shows `formatRuleConfirmation(action.rule)`.

- [ ] **Step 10: Tighten model prompt**

In `src/agent/prompt.ts`, replace wording that implies the model can execute writes after confirmation with:

```text
- 复杂规则可以先整理成结构化草稿；终端适配层负责确认和写入。不要在没有终端 pending action 的情况下主动调用写入工具。
```

Keep existing “不要直接修改 YAML” and “写入前确认” rules.

- [ ] **Step 11: Run focused tests**

Run: `npm test -- test/agent.test.ts`

Expected: PASS.

- [ ] **Step 12: Commit**

```bash
git add src/agent/adapters/terminal/types.ts src/agent/adapters/terminal/local-messages.ts src/agent/adapters/terminal/harness.ts src/agent/adapters/terminal/pending-actions.ts src/agent/adapters/terminal/formatters.ts src/agent/prompt.ts test/agent.test.ts
git commit -m "feat: add local schedule rule drafting"
```

## Task 5: Current Project Summary

**Files:**
- Modify: `src/agent/adapters/terminal/local-messages.ts`
- Modify: `src/agent/adapters/terminal/formatters.ts`
- Test: `test/agent.test.ts`

- [ ] **Step 1: Write failing test for project summary**

Add:

```ts
test('local read-only message handler summarizes current project configuration', async () => {
  const reply = await tryHandleLocalReadOnlyMessage('查看当前配置', join(repoRoot, 'demo'));

  assert.ok(reply);
  assert.match(reply, /当前项目/);
  assert.match(reply, /人员：\d+ 人/);
  assert.match(reply, /分组：\d+ 个/);
  assert.match(reply, /规则：\d+ 条/);
  assert.match(reply, /下一步可以/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/agent.test.ts`

Expected: FAIL because the local read-only handler does not summarize the project yet.

- [ ] **Step 3: Add summary formatter**

In `src/agent/adapters/terminal/formatters.ts`, add:

```ts
export interface ProjectSummary {
  staffCount: number;
  groupCount: number;
  ruleCount: number;
  latestMonth?: string;
}

export function formatProjectSummary(summary: ProjectSummary): string {
  return [
    '当前项目：',
    `人员：${summary.staffCount} 人`,
    `分组：${summary.groupCount} 个`,
    `规则：${summary.ruleCount} 条`,
    summary.latestMonth ? `已生成排班：截至 ${summary.latestMonth}` : '已生成排班：暂未找到',
    '',
    '下一步可以：预览月份、修改规则、正式生成排班。',
  ].join('\n');
}
```

- [ ] **Step 4: Detect summary questions**

In `src/agent/adapters/terminal/local-messages.ts`, add a predicate before staff-list detection:

```ts
function isProjectSummaryQuestion(message: string): boolean {
  return /(当前配置|项目摘要|当前项目|配置情况)/.test(message) && /(查看|查询|看一下|当前|项目)/.test(message);
}
```

When matched, read `schedule.yml` and return a summary containing:

- Staff count.
- Group count.
- Rule count across all template slots.
- Latest generated schedule month by reusing `list_schedule_outputs` and `unwrapToolData`.

Use concrete parsing in `local-messages.ts`:

```ts
const schedule = parseYaml(await readFile(resolve(workspace, 'schedule.yml'), 'utf8')) as {
  staff?: Record<string, unknown>;
  groups?: Record<string, unknown>;
  templates?: Record<string, { slots?: Array<{ rules?: unknown[] }> }>;
} | null;

const outputs = unwrapToolData<{ latestMonth?: string }>(
  await executeScheduleTool(workspace, 'list_schedule_outputs', {}),
);

return formatProjectSummary({
  staffCount: Object.keys(schedule?.staff ?? {}).length,
  groupCount: Object.keys(schedule?.groups ?? {}).length,
  ruleCount: Object.values(schedule?.templates ?? {}).reduce(
    (total, template) => total + (template.slots ?? []).reduce((slotTotal, slot) => slotTotal + (slot.rules ?? []).length, 0),
    0,
  ),
  latestMonth: outputs.latestMonth,
});
```

- [ ] **Step 5: Run tests**

Run: `npm test -- test/agent.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/agent/adapters/terminal/local-messages.ts src/agent/adapters/terminal/formatters.ts test/agent.test.ts
git commit -m "feat: summarize schedule agent project"
```

## Task 6: Full Verification

**Files:**
- Modify only if verification exposes a defect in previous tasks.

- [ ] **Step 1: Run full test suite**

Run: `npm test`

Expected: PASS.

- [ ] **Step 2: Run build**

Run: `npm run build`

Expected: PASS.

- [ ] **Step 3: Smoke test terminal journeys**

Run:

```bash
npm run agent -- --workspace ./demo --message "查看当前配置"
npm run agent -- --workspace ./demo --message "预览 2026 年 8 月排班"
npm run agent -- --workspace ./demo --message "生成 2026 年 8 月排班"
```

Expected:

- The first command prints a project summary without requiring an API key.
- The second command prints a preview without writing state.
- The third command prints a generate confirmation and exits without writing because `--message` cannot complete an interactive pending confirmation.

- [ ] **Step 4: Inspect git status**

Run: `git status --short`

Expected: clean, except for any intentionally uncommitted user changes that existed before execution.
