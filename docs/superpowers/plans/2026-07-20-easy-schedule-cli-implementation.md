# Easy Schedule CLI 实现计划

> **给 agentic workers：** 必须使用 `superpowers:subagent-driven-development`（如可用）或 `superpowers:executing-plans` 执行本计划。步骤使用 checkbox（`- [ ]`）语法跟踪。

**目标：** 搭建一个本地配置文件驱动的排班 CLI，支持初始化示例、配置校验、月度生成、预览和 Markdown 导出。

**架构：** 使用 Node.js + TypeScript 构建 ESM CLI。业务核心拆成配置加载、日历展开、规则匹配、轮转分配、生成编排和导出模块；CLI 层只负责解析参数、调用核心模块和呈现错误。

**技术栈：** Node.js 22、TypeScript、Commander、YAML、Zod、Node 内置测试框架、tsx 测试运行 TypeScript。

---

## 文件结构

- `package.json`：项目元数据、bin 入口、scripts、依赖声明。
- `tsconfig.json`：TypeScript 编译配置。
- `README.md`：中文使用说明。
- `src/types.ts`：共享类型定义。
- `src/errors.ts`：用户可读错误类型和错误格式化。
- `src/config.ts`：YAML/JSON 文件读取、schema 校验和语义校验。
- `src/calendar.ts`：月份日期展开、星期计算、日历缺省推断。
- `src/rules.ts`：模板和规则匹配。
- `src/rotation.ts`：确定性轮转选择和状态游标更新。
- `src/generate.ts`：排班生成主流程。
- `src/exporters.ts`：CSV 与 Markdown 输出。
- `src/init.ts`：示例配置文件内容与创建逻辑。
- `src/cli.ts`：Commander 命令定义和命令处理。
- `test/fixtures/`：测试夹具配置。
- `test/*.test.ts`：单元与集成测试。

## Task 1：项目骨架与配置校验

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/types.ts`
- Create: `src/errors.ts`
- Create: `src/config.ts`
- Create: `test/config.test.ts`
- Create: `test/fixtures/schedule.yml`
- Create: `test/fixtures/missing-group.schedule.yml`
- Create: `test/fixtures/invalid-rule.schedule.yml`
- Create: `test/fixtures/invalid-calendar.yml`
- Create: `test/fixtures/calendar.yml`

- [ ] **Step 1: 写失败测试**

在 `test/config.test.ts` 中覆盖：

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfigBundle } from '../src/config.js';

test('读取并校验有效配置，补齐默认设置', async () => {
  const bundle = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  assert.equal(bundle.schedule.settings.allow_same_day_duplicates, false);
  assert.deepEqual(bundle.schedule.groups['group-a'].members.slice(0, 2), ['staff-001', 'staff-002']);
  assert.equal(bundle.calendar.year, 2026);
});

test('当规则引用不存在的分组时返回用户可读错误', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/missing-group.schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: '2026-08',
    }),
    /references unknown group group-missing/,
  );
});

test('校验规则 id、count 和 strategy', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/invalid-rule.schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: '2026-08',
    }),
    /rule id|count|strategy/,
  );
});

test('校验日历日期年份和 month 年份', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: '2027-08',
    }),
    /month year 2027 must match calendar year 2026/,
  );

  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/schedule.yml',
      calendarPath: 'test/fixtures/invalid-calendar.yml',
      month: '2026-08',
    }),
    /calendar date .* must match declared year/,
  );
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- test/config.test.ts`
Expected: 因项目脚本或模块尚不存在而失败。

- [ ] **Step 3: 安装依赖并写最小实现**

安装依赖：

```bash
npm install commander yaml zod
npm install --save-dev typescript @types/node tsx
```

实现：

- `package.json` 使用 `"type": "module"`，`bin.easy-schedule` 指向 `dist/cli.js`。
- `package.json` scripts：
  - `"test": "node --test --import tsx"`
  - `"build": "tsc -p tsconfig.json"`
- `tsconfig.json` 输出到 `dist`，使用 `moduleResolution: "NodeNext"`。
- `src/types.ts` 定义 `ScheduleConfig`、`CalendarConfig`、`RuleConfig`、`DayType`、`RotationState` 等类型。
- `src/config.ts` 使用 `yaml` 解析 YAML，使用 `zod` 做 schema 校验，再做语义校验：
  - group member 必须存在于 staff。
  - rule group 必须存在。
  - group 成员数至少满足 `count`。
  - month 年份必须等于 calendar year。
  - rule id 必填且非空。
  - count 必须是正整数。
  - strategy 只能是 `rotation` 或 `group_rotation`。
  - weekday 只能是 `monday` 到 `sunday`。
  - calendar 日期必须合法，并且与声明年份一致。
  - tag 只校验为非空字符串。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -- test/config.test.ts`
Expected: 配置测试通过。

- [ ] **Step 5: 提交**

```bash
git add package.json package-lock.json tsconfig.json src test
git commit -m "feat: add config validation foundation"
```

## Task 2：日历展开与规则匹配

**Files:**
- Create: `src/calendar.ts`
- Create: `src/rules.ts`
- Create: `test/calendar-rules.test.ts`
- Modify: `src/types.ts`

- [ ] **Step 1: 写失败测试**

覆盖：

- 未显式配置日期按星期推断为 `workday` 或 `rest_day`。
- 显式节假日覆盖默认推断。
- `holiday + include_tags` 匹配国庆/春节。
- `holiday + exclude_tags` 匹配普通节假日。
- 规则按模板、slot、rule 声明顺序输出。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- test/calendar-rules.test.ts`
Expected: 因 `expandMonthDays`、`matchRulesForDay` 不存在而失败。

- [ ] **Step 3: 写最小实现**

- `src/calendar.ts` 导出 `expandMonthDays(month, calendar)`，返回目标月份每日 `DayContext`。
- `src/rules.ts` 导出 `matchRulesForDay(schedule, day)`，按声明顺序返回 `{ templateKey, templateName, slotName, rule }`。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -- test/calendar-rules.test.ts`
Expected: 日历和规则匹配测试通过。

- [ ] **Step 5: 提交**

```bash
git add src test
git commit -m "feat: add calendar expansion and rule matching"
```

## Task 3：轮转分配与生成流程

**Files:**
- Create: `src/rotation.ts`
- Create: `src/generate.ts`
- Create: `test/generate.test.ts`
- Modify: `src/types.ts`

- [ ] **Step 1: 写失败测试**

覆盖：

- 从游标位置轮转选人，并更新规则游标。
- 同一天默认跳过已分配人员。
- `allow_same_day_duplicates: true` 时允许同日重复人员。
- 候选人不足时抛出包含日期、规则、分组、需要人数的错误。
- 生成一个示例月份并返回 CSV 所需元数据。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- test/generate.test.ts`
Expected: 因 `selectFromGroup`、`generateSchedule` 不存在而失败。

- [ ] **Step 3: 写最小实现**

- `src/rotation.ts` 导出 `selectFromGroup`，只处理确定性轮转。
- `src/generate.ts` 编排 `expandMonthDays`、`matchRulesForDay` 和 `selectFromGroup`，返回 `assignments` 与 `nextState`。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -- test/generate.test.ts`
Expected: 生成流程测试通过。

- [ ] **Step 5: 提交**

```bash
git add src test
git commit -m "feat: add schedule generation"
```

## Task 4：导出、初始化和 CLI 命令

**Files:**
- Create: `src/exporters.ts`
- Create: `src/init.ts`
- Create: `src/cli.ts`
- Create: `test/cli.test.ts`
- Modify: `package.json`

- [ ] **Step 1: 写失败测试**

覆盖：

- CSV 输出包含规格字段。
- Markdown 输出按日期和模板聚合。
- `init` 创建 `schedule.yml`、`calendar.yml`、`.easy-schedule/state.json` 示例。
- `init --dir` 在指定目录创建示例文件。
- `validate --month` 成功时 exit 0，配置错误时 exit 1 并输出用户可读错误。
- `preview` 不写 state。
- `generate` 写 CSV 并在成功后写 state。
- 省略 `--state` 时：
  - `preview` 读取 `.easy-schedule/state.json`，不存在时按游标 `0` 预览，不创建文件。
  - `generate` 读取 `.easy-schedule/state.json`，不存在时按游标 `0` 生成，成功后创建该文件。
- `export --format md` 从 CSV 写 Markdown。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- test/cli.test.ts`
Expected: 因导出器、init、CLI 不存在而失败。

- [ ] **Step 3: 写最小实现**

- `src/exporters.ts` 导出 `toCsv`、`csvToMarkdown`。
- `src/init.ts` 写入中文注释/说明友好的示例文件。
- `src/cli.ts` 用 Commander 定义 `init`、`validate`、`generate`、`preview`、`export` 和全局 `--debug`。
- `init` 支持可选 `--dir`，默认当前目录。
- `validate` 必须接收 `--month`，用于执行 month/calendar year 校验。
- state 默认路径解析为当前工作目录下 `.easy-schedule/state.json`。
- CLI expected user errors 输出 message 并设置 `process.exitCode = 1`。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -- test/cli.test.ts`
Expected: CLI 行为测试通过。

- [ ] **Step 5: 提交**

```bash
git add src test package.json
git commit -m "feat: add CLI commands and exporters"
```

## Task 5：中文文档与全量验证

**Files:**
- Create: `README.md`
- Modify: `docs/superpowers/specs/2026-07-20-easy-schedule-cli-design.md`（仅在实现发现规格需澄清时）

- [ ] **Step 1: 写/更新中文 README**

README 包含：

- 工具用途。
- 安装与本地开发命令。
- `init`、`validate`、`preview`、`generate`、`export` 示例。
- `schedule.yml`、`calendar.yml`、`state.json` 简要说明。
- 第一版范围限制。

- [ ] **Step 2: 运行全量验证**

Run: `npm test`
Expected: 全部测试通过。

Run: `npm run build`
Expected: TypeScript 编译通过。

- [ ] **Step 3: 手动冒烟测试**

Run:

```bash
node dist/cli.js init --dir /tmp/easy-schedule-smoke
node dist/cli.js validate --config /tmp/easy-schedule-smoke/schedule.yml --calendar /tmp/easy-schedule-smoke/calendar.yml --month 2026-08
node dist/cli.js preview --config /tmp/easy-schedule-smoke/schedule.yml --calendar /tmp/easy-schedule-smoke/calendar.yml --month 2026-08
node dist/cli.js generate --config /tmp/easy-schedule-smoke/schedule.yml --calendar /tmp/easy-schedule-smoke/calendar.yml --month 2026-08 --out /tmp/easy-schedule-smoke/schedule-2026-08.csv
node dist/cli.js export --input /tmp/easy-schedule-smoke/schedule-2026-08.csv --format md --out /tmp/easy-schedule-smoke/schedule-2026-08.md
```

Expected: 命令全部 exit 0，并产生 CSV、Markdown、state 文件。

- [ ] **Step 4: 提交**

```bash
git add README.md docs src test package.json package-lock.json tsconfig.json
git commit -m "docs: add Chinese CLI usage guide"
```
