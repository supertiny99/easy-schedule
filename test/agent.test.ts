import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initProject } from '../src/core/init.js';
import { createScheduleAgent, resolveAgentApiKey } from '../src/agent/runtime.js';
import { createScheduleTools } from '../src/agent/tools.js';
import { scheduleAgentSystemPrompt } from '../src/agent/prompt.js';
import {
  formatAgentError,
  formatLocalFallbackMessage,
  formatMissingApiKeyError,
  formatWorkspaceOnboarding,
  inspectWorkspaceSetup,
  tryHandleLocalReadOnlyMessage,
  tryPrepareLocalWriteMessage,
} from '../src/agent-cli.js';
import { initializeEmptyWorkspace } from '../src/agent/adapters/terminal/workspace.js';

const repoRoot = process.cwd();
const tsxLoader = join(repoRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
const agentCliEntry = join(repoRoot, 'src', 'agent-cli.ts');
const binAgentCliEntry = join(repoRoot, 'src', 'bin', 'agent-cli.ts');

test('schedule agent system prompt requires confirmation before writes', () => {
  assert.match(scheduleAgentSystemPrompt, /确认/);
  assert.match(scheduleAgentSystemPrompt, /不要直接修改 YAML/);
  assert.match(scheduleAgentSystemPrompt, /预览/);
});

test('createScheduleTools exposes specialized schedule tools', () => {
  const tools = createScheduleTools({ workspace: process.cwd() });

  assert.deepEqual(
    tools.map((tool) => tool.name),
    [
      'list_staff',
      'list_schedule_outputs',
      'read_project',
      'validate_project',
      'preview_schedule',
      'export_ics',
      'create_project',
      'import_staff_names',
      'upsert_staff',
      'upsert_group',
      'draft_rule',
      'generate_schedule',
      'sync_feishu_bitable',
      'sync_feishu_calendar',
      'sync_feishu_metadata',
      'init_feishu_bitable',
    ],
  );
});

test('createScheduleTools in readonly mode only exposes read-only query and preview tools', () => {
  const tools = createScheduleTools({ workspace: process.cwd(), mode: 'readonly' });

  assert.deepEqual(
    tools.map((tool) => tool.name),
    [
      'list_staff',
      'list_schedule_outputs',
      'read_project',
      'validate_project',
      'preview_schedule',
      'export_ics',
    ],
  );
});

test('schedule tools default to the current workspace project files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-defaults-'));
  await initProject(dir);
  const tools = createScheduleTools({ workspace: dir });
  const listStaffTool = tools.find((tool) => tool.name === 'list_staff');
  const readProjectTool = tools.find((tool) => tool.name === 'read_project');
  assert.ok(listStaffTool);
  assert.ok(readProjectTool);

  const staffResult = await listStaffTool.execute('tool-1', {}, new AbortController().signal);
  assert.match(staffResult.content[0].text, /张一/);

  const projectResult = await readProjectTool.execute('tool-2', {}, new AbortController().signal);
  assert.match(projectResult.content[0].text, /schedule/);
  assert.match(projectResult.content[0].text, /calendar/);
});

test('schedule tools modify project through workspace-safe paths', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-tools-'));
  await initProject(dir);
  const tools = createScheduleTools({ workspace: dir });
  const importTool = tools.find((tool) => tool.name === 'import_staff_names');
  const groupTool = tools.find((tool) => tool.name === 'upsert_group');
  const ruleTool = tools.find((tool) => tool.name === 'draft_rule');
  assert.ok(importTool);
  assert.ok(groupTool);
  assert.ok(ruleTool);

  await importTool.execute('tool-1', { configPath: 'schedule.yml', namesText: '新同事A\n新同事B' }, new AbortController().signal);
  await groupTool.execute(
    'tool-2',
    { configPath: 'schedule.yml', name: '临时值班组', members: ['staff-017', 'staff-018'] },
    new AbortController().signal,
  );
  await ruleTool.execute(
    'tool-3',
    {
      configPath: 'schedule.yml',
      template: '假期值班',
      slot: '假期值班',
      ruleId: '临时重大节假日值班',
      condition: 'major_holiday',
      group: '临时值班组',
      count: 1,
    },
    new AbortController().signal,
  );

  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /新同事A/);
  assert.match(schedule, /临时重大节假日值班/);
});

test('upsert_staff can deactivate an existing staff member', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-staff-active-'));
  await initProject(dir);
  const tools = createScheduleTools({ workspace: dir });
  const staffTool = tools.find((tool) => tool.name === 'upsert_staff');
  const listTool = tools.find((tool) => tool.name === 'list_staff');
  assert.ok(staffTool);
  assert.ok(listTool);

  const result = await staffTool.execute(
    'tool-1',
    { configPath: 'schedule.yml', id: 'staff-011', name: '钱十一', active: false },
    new AbortController().signal,
  );
  const listed = await listTool.execute('tool-2', { configPath: 'schedule.yml' }, new AbortController().signal);

  assert.match(result.content[0].text, /"active": false/);
  assert.match(await readFile(join(dir, 'schedule.yml'), 'utf8'), /active: false/);
  assert.match(listed.content[0].text, /"active": false/);
});

test('schedule tools validate candidate schedule before writing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-validated-write-'));
  await initProject(dir);
  const tools = createScheduleTools({ workspace: dir });
  const ruleTool = tools.find((tool) => tool.name === 'draft_rule');
  assert.ok(ruleTool);
  const before = await readFile(join(dir, 'schedule.yml'), 'utf8');

  await assert.rejects(
    () =>
      ruleTool.execute(
        'tool-1',
        {
          configPath: 'schedule.yml',
          template: '假期值班',
          slot: '假期值班',
          ruleId: 'invalid-too-many-staff',
          condition: 'major_holiday',
          group: '周六值班组',
          count: 2,
        },
        new AbortController().signal,
      ),
    /requires 2 staff from 周六值班组/,
  );

  assert.equal(await readFile(join(dir, 'schedule.yml'), 'utf8'), before);
});

test('generate_schedule refuses to run while rotation state is locked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-state-lock-'));
  await initProject(dir);
  await mkdir(join(dir, '.easy-schedule', 'state.json.lock'));
  const tools = createScheduleTools({ workspace: dir });
  const generateTool = tools.find((tool) => tool.name === 'generate_schedule');
  assert.ok(generateTool);

  await assert.rejects(
    () =>
      generateTool.execute(
        'tool-1',
        { month: '2026-08', outPath: 'exports/schedule-2026-08.csv' },
        new AbortController().signal,
      ),
    /state file is locked/,
  );
});

test('schedule tools reject paths outside workspace', async () => {
  const tools = createScheduleTools({ workspace: process.cwd() });
  const readTool = tools.find((tool) => tool.name === 'read_project');
  assert.ok(readTool);

  await assert.rejects(
    () => readTool.execute('tool-1', { configPath: '../schedule.yml', calendarPath: 'demo/calendar.yml' }, new AbortController().signal),
    /outside workspace/,
  );
});

test('createScheduleAgent builds a Pi agent with schedule tools', () => {
  const agent = createScheduleAgent({
    workspace: process.cwd(),
    provider: 'openai',
    model: 'gpt-4o-mini',
  });

  assert.equal(agent.state.systemPrompt, scheduleAgentSystemPrompt);
  assert.ok(agent.state.tools.some((tool) => tool.name === 'preview_schedule'));
});

test('createScheduleAgent can use a custom OpenAI-compatible base URL', () => {
  const previousKey = process.env.EASY_SCHEDULE_AGENT_API_KEY;
  process.env.EASY_SCHEDULE_AGENT_API_KEY = 'test-key';
  const agent = createScheduleAgent({
    workspace: process.cwd(),
    provider: 'openai-compatible',
    model: 'qwen2.5-72b',
    baseUrl: 'https://llm-gateway.example.com/v1',
  });

  assert.equal(agent.state.model.provider, 'openai-compatible');
  assert.equal(agent.state.model.id, 'qwen2.5-72b');
  assert.equal(agent.state.model.baseUrl, 'https://llm-gateway.example.com/v1');
  assert.equal(agent.state.model.headers?.authorization, 'Bearer test-key');
  assert.equal(agent.getApiKey?.('openai-compatible'), 'test-key');
  if (previousKey === undefined) {
    delete process.env.EASY_SCHEDULE_AGENT_API_KEY;
  } else {
    process.env.EASY_SCHEDULE_AGENT_API_KEY = previousKey;
  }
});


test('easy-schedule-agent CLI can list tools without calling a model', () => {
  const result = spawnSync(process.execPath, ['--import', tsxLoader, agentCliEntry, '--workspace', process.cwd(), '--list-tools'], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /preview_schedule/);
  assert.match(result.stdout, /generate_schedule/);
});

test('bin agent CLI entry can list tools without calling a model', () => {
  const result = spawnSync(process.execPath, ['--import', tsxLoader, binAgentCliEntry, '--workspace', process.cwd(), '--list-tools'], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /preview_schedule/);
  assert.match(result.stdout, /generate_schedule/);
});

test('easy-schedule-agent CLI loads provider and model from workspace .env', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-env-'));
  await writeFile(
    join(dir, '.env'),
    [
      'EASY_SCHEDULE_AGENT_PROVIDER=openai',
      'EASY_SCHEDULE_AGENT_MODEL=gpt-4o-mini',
      'EASY_SCHEDULE_AGENT_BASE_URL=https://llm-gateway.example.com/v1',
      'OPENAI_API_KEY=env-file-key',
      '',
    ].join('\n'),
  );

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir, '--show-config'],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  const config = JSON.parse(result.stdout);
  assert.equal(config.provider, 'openai');
  assert.equal(config.model, 'gpt-4o-mini');
  assert.equal(config.baseUrl, 'https://llm-gateway.example.com/v1');
  assert.equal(config.envFile, join(dir, '.env'));
  assert.equal(config.hasApiKey, true);
});

test('easy-schedule-agent CLI loads default .env before workspace .env', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-layered-env-'));
  const defaultEnvFile = join(dir, 'common.env');
  const workspace = join(dir, 'project');
  await initProject(workspace);
  await writeFile(
    defaultEnvFile,
    [
      'EASY_SCHEDULE_AGENT_PROVIDER=openai',
      'EASY_SCHEDULE_AGENT_MODEL=gpt-4o-mini',
      'OPENAI_API_KEY=common-key',
      '',
    ].join('\n'),
  );
  await writeFile(join(workspace, '.env'), ['EASY_SCHEDULE_AGENT_MODEL=gpt-4o', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    [
      '--import',
      tsxLoader,
      agentCliEntry,
      '--workspace',
      workspace,
      '--default-env-file',
      defaultEnvFile,
      '--show-config',
    ],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  const config = JSON.parse(result.stdout);
  assert.equal(config.provider, 'openai');
  assert.equal(config.model, 'gpt-4o-mini');
  assert.deepEqual(config.envFiles, [defaultEnvFile, join(workspace, '.env')]);
  assert.equal(config.hasApiKey, true);
});

test('easy-schedule-agent CLI supports explicit --env-file and CLI override precedence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-env-file-'));
  const envFile = join(dir, 'agent.env');
  await writeFile(
    envFile,
    [
      'EASY_SCHEDULE_AGENT_PROVIDER=anthropic',
      'EASY_SCHEDULE_AGENT_MODEL=claude-3-5-haiku-20241022',
      'ANTHROPIC_API_KEY=env-file-key',
      '',
    ].join('\n'),
  );

  const result = spawnSync(
    process.execPath,
    [
      '--import',
      tsxLoader,
      agentCliEntry,
      '--workspace',
      dir,
      '--env-file',
      envFile,
      '--provider',
      'openai',
      '--model',
      'gpt-4o-mini',
      '--show-config',
    ],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  const config = JSON.parse(result.stdout);
  assert.equal(config.provider, 'openai');
  assert.equal(config.model, 'gpt-4o-mini');
  assert.equal(config.envFile, envFile);
});

test('formatAgentError makes silent Pi run failures visible', () => {
  assert.equal(
    formatAgentError('401 Unauthorized'),
    'Agent 调用失败：401 Unauthorized',
  );
});

test('resolveAgentApiKey supports custom OpenAI-compatible provider key', () => {
  const previousScheduleKey = process.env.EASY_SCHEDULE_AGENT_API_KEY;
  const previousOpenAIKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.EASY_SCHEDULE_AGENT_API_KEY = 'custom-key';

  assert.equal(resolveAgentApiKey('openai-compatible'), 'custom-key');

  if (previousScheduleKey === undefined) {
    delete process.env.EASY_SCHEDULE_AGENT_API_KEY;
  } else {
    process.env.EASY_SCHEDULE_AGENT_API_KEY = previousScheduleKey;
  }
  if (previousOpenAIKey === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = previousOpenAIKey;
  }
});

test('formatMissingApiKeyError points users to .env setup', () => {
  assert.match(formatMissingApiKeyError('openai-compatible'), /EASY_SCHEDULE_AGENT_API_KEY/);
  assert.match(formatMissingApiKeyError('openai-compatible'), /--workspace\/\.env/);
});

test('workspace onboarding detects a missing schedule project', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-onboarding-')), 'qf');

  const setup = await inspectWorkspaceSetup(dir);
  const message = formatWorkspaceOnboarding(setup);

  assert.equal(setup.status, 'missing_project');
  assert.match(message, /当前工作区还不是排班项目/);
  assert.match(message, /回复“初始化”/);
  assert.match(message, /添加人员/);
  assert.match(message, /创建分组/);
  assert.match(message, /设置规则/);
});

test('workspace onboarding guides incomplete schedule configuration step by step', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-incomplete-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff: {}',
      'groups: {}',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const noStaff = await inspectWorkspaceSetup(dir);
  assert.equal(noStaff.status, 'missing_staff');
  assert.match(formatWorkspaceOnboarding(noStaff), /还没有人员/);
  assert.match(formatWorkspaceOnboarding(noStaff), /一行一个人/);

  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      'groups: {}',
      'templates: {}',
      '',
    ].join('\n'),
  );
  const noGroups = await inspectWorkspaceSetup(dir);
  assert.equal(noGroups.status, 'missing_groups');
  assert.match(formatWorkspaceOnboarding(noGroups), /还没有分组/);

  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      'groups:',
      '  大厅A组:',
      '    members: [staff-001]',
      'templates: {}',
      '',
    ].join('\n'),
  );
  const noRules = await inspectWorkspaceSetup(dir);
  assert.equal(noRules.status, 'missing_rules');
  assert.match(formatWorkspaceOnboarding(noRules), /还没有排班规则/);
});

test('interactive agent CLI initializes an empty workspace before calling the model', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-init-empty-')), 'qf');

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
  assert.match(result.stdout, /当前工作区还不是排班项目/);
  assert.match(result.stdout, /已初始化空排班项目/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /staff: \{\}/);
  assert.doesNotMatch(schedule, /张一/);
  await stat(join(dir, 'calendar.yml'));
  await stat(join(dir, '.easy-schedule', 'state.json'));
});

test('workspace initialization defaults to cached or fetched holiday calendar', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-init-holiday-cache-')), 'qf');

  await initializeEmptyWorkspace(dir, {
    holidayYear: 2026,
    fetchHolidayCalendar: async () => ({
      year: 2026,
      dates: {
        '2026-01-01': {
          day_type: 'holiday',
          tags: ['new_year'],
        },
      },
    }),
  });

  const calendar = await readFile(join(dir, 'calendar.yml'), 'utf8');
  assert.match(calendar, /# 2026 年中国节假日候选日历/);
  assert.match(calendar, /"2026-01-01":/);
  assert.match(calendar, /tags: \[new_year\]/);
});

test('workspace initialization reads cached holiday calendar before fetching', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-init-cached-holidays-')), 'qf');
  await mkdir(join(dir, '.easy-schedule', 'holidays'), { recursive: true });
  await writeFile(
    join(dir, '.easy-schedule', 'holidays', '2026.calendar.yml'),
    [
      '# 2026 年中国节假日候选日历',
      'year: 2026',
      'dates:',
      '  "2026-10-01":',
      '    day_type: holiday',
      '    tags: [national_day]',
      '',
    ].join('\n'),
  );

  await initializeEmptyWorkspace(dir, {
    holidayYear: 2026,
    fetchHolidayCalendar: async () => {
      throw new Error('should not fetch when cache exists');
    },
  });

  const calendar = await readFile(join(dir, 'calendar.yml'), 'utf8');
  assert.match(calendar, /"2026-10-01":/);
  assert.match(calendar, /tags: \[national_day\]/);
});

test('interactive agent CLI stores a new simple relative workspace under workspace directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-relative-workspace-'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', './qf'],
    {
      cwd: dir,
      input: '初始化\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /已初始化空排班项目/);
  await stat(join(dir, 'workspace', 'qf', 'schedule.yml'));
  await stat(join(dir, 'workspace', 'qf', 'calendar.yml'));
  await assert.rejects(() => stat(join(dir, 'qf', 'schedule.yml')), /ENOENT/);
});

test('interactive agent CLI can initialize and import pasted staff names in one guided step', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-init-staff-')), 'qf');

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '张三、李四、王五\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /我可以先初始化空排班项目，再导入这些人员/);
  assert.match(result.stdout, /张三、李四、王五/);
  assert.match(result.stdout, /已初始化空排班项目/);
  assert.match(result.stdout, /已导入 3 位人员/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /name: 张三/);
  assert.match(schedule, /name: 李四/);
  assert.match(schedule, /name: 王五/);
});

test('interactive agent CLI creates a group by selecting existing staff numbers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-group-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      '  staff-002:',
      '    name: 李四',
      '  staff-003:',
      '    name: 王五',
      'groups: {}',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '大厅\n1 2\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /请选择“大厅”的成员/);
  assert.match(result.stdout, /1\. 张三/);
  assert.match(result.stdout, /2\. 李四/);
  assert.match(result.stdout, /3\. 王五/);
  assert.match(result.stdout, /大厅：张三、李四/);
  assert.match(result.stdout, /已创建分组：大厅/);
  assert.match(result.stdout, /当前项目已有人员和分组，但还没有排班规则/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /大厅:/);
  assert.match(schedule, /members:\n\s+- staff-001\n\s+- staff-002/);
});

test('interactive agent CLI accepts range syntax when selecting group members', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-group-range-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      '  staff-002:',
      '    name: 李四',
      '  staff-003:',
      '    name: 王五',
      'groups: {}',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '大厅\n1-3\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /大厅：张三、李四、王五/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /members:\n\s+- staff-001\n\s+- staff-002\n\s+- staff-003/);
});

test('interactive agent CLI accepts range exclusion syntax when selecting group members', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-group-range-exclusion-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      '  staff-002:',
      '    name: 李四',
      '  staff-003:',
      '    name: 王五',
      'groups: {}',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '大厅\n1到3除了2\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /大厅：张三、王五/);
  assert.doesNotMatch(result.stdout, /没有识别到有效成员/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /members:\n\s+- staff-001\n\s+- staff-003/);
});

test('interactive agent CLI accepts natural connector syntax when selecting group members', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-group-natural-'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(dir, 'schedule.yml'),
    [
      'staff:',
      '  staff-001:',
      '    name: 张三',
      '  staff-002:',
      '    name: 李四',
      '  staff-003:',
      '    name: 王五',
      'groups: {}',
      'templates: {}',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'calendar.yml'), ['year: 2026', 'dates: {}', ''].join('\n'));

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '大厅\n1和3\n确认\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /大厅：张三、王五/);
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /members:\n\s+- staff-001\n\s+- staff-003/);
});

test('local read-only message handler lists staff from the current workspace', async () => {
  const reply = await tryHandleLocalReadOnlyMessage('查一下当前有哪些人员', join(repoRoot, 'demo'));

  assert.ok(reply);
  assert.match(reply, /当前工作空间共有/);
  assert.match(reply, /张一/);
  assert.doesNotMatch(reply, /项目目录路径/);
});

test('local read-only staff list marks inactive staff', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-inactive-list-'));
  await initProject(dir);
  const tools = createScheduleTools({ workspace: dir });
  const staffTool = tools.find((tool) => tool.name === 'upsert_staff');
  assert.ok(staffTool);
  await staffTool.execute(
    'tool-1',
    { configPath: 'schedule.yml', id: 'staff-011', name: '钱十一', active: false },
    new AbortController().signal,
  );

  const reply = await tryHandleLocalReadOnlyMessage('查一下当前有哪些人员', dir);

  assert.ok(reply);
  assert.match(reply, /钱十一（停用）/);
  assert.match(reply, /大厅A组/);
});

test('local read-only message handler previews schedule month from the current workspace', async () => {
  const reply = await tryHandleLocalReadOnlyMessage('帮我读取当前排班项目，并预览 2026 年 8 月排班。', join(repoRoot, 'demo'));

  assert.ok(reply);
  assert.match(reply, /2026-08 排班预览/);
  assert.match(reply, /2026-08-01/);
  assert.match(reply, /班次/);
  assert.doesNotMatch(reply, /项目目录路径/);
});

test('local read-only message handler reports generated schedule progress', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-root-outputs-'));
  await initProject(dir);
  await writeFile(join(dir, 'schedule-2026-08.csv'), 'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name\n');
  await writeFile(join(dir, 'schedule-2026-08.md'), '# 排班表\n');

  const reply = await tryHandleLocalReadOnlyMessage('当前排班到几月份了', dir);

  assert.ok(reply);
  assert.match(reply, /已生成到 2026-08/);
  assert.match(reply, /schedule-2026-08\.csv/);
  assert.match(reply, /schedule-2026-08\.md/);
  assert.match(reply, /\.easy-schedule\/state\.json/);
});

test('local read-only message handler finds schedule files in exports directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-exports-'));
  await initProject(dir);
  await mkdir(join(dir, 'exports'));
  await writeFile(join(dir, 'exports', 'schedule-2026-09.csv'), 'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name\n');

  const reply = await tryHandleLocalReadOnlyMessage('当前排班到几月份了', dir);

  assert.ok(reply);
  assert.match(reply, /已生成到 2026-09/);
  assert.match(reply, /exports\/schedule-2026-09\.csv/);
});

test('local read-only handler does not treat generate requests as progress queries', async () => {
  const reply = await tryHandleLocalReadOnlyMessage('生成 8 月份排班。', join(repoRoot, 'demo'));

  assert.equal(reply, undefined);
});

test('local write handler prepares confirmed schedule generation using calendar year', async () => {
  const reply = await tryPrepareLocalWriteMessage('生成 8 月份排班。', join(repoRoot, 'demo'));

  assert.ok(reply);
  assert.match(reply.text, /准备正式生成 2026-08 排班/);
  assert.match(reply.text, /exports\/schedule-2026-08\.csv/);
  assert.match(reply.text, /生成前快速预览/);
  assert.match(reply.text, /总排班记录/);
  assert.match(reply.text, /人员排班次数/);
  assert.match(reply.text, /前 7 天预览/);
  assert.match(reply.text, /2026-08-01/);
  assert.match(reply.text, /班次/);
  assert.doesNotMatch(reply.text, /# 排班表/);
  assert.match(reply.text, /请回复“确认”/);
  assert.match(reply.text, /详情/);
  assert.equal(reply.action?.month, '2026-08');
});

test('local write handler supports Chinese month names', async () => {
  const reply = await tryPrepareLocalWriteMessage('生成八月份排班。', join(repoRoot, 'demo'));

  assert.ok(reply);
  assert.match(reply.text, /准备正式生成 2026-08 排班/);
  assert.match(reply.text, /生成前快速预览/);
  assert.equal(reply.action?.month, '2026-08');
});

test('local write handler in readonly mode blocks generate request', async () => {
  const reply = await tryPrepareLocalWriteMessage('生成八月份排班。', join(repoRoot, 'demo'), 'readonly');

  assert.ok(reply);
  assert.match(reply.text, /只读模式/);
  assert.match(reply.text, /已阻止排班生成/);
  assert.equal(reply.action, undefined);
});

test('local read-only preview supports Chinese month names with workspace year', async () => {
  const reply = await tryHandleLocalReadOnlyMessage('预览八月份排班。', join(repoRoot, 'demo'));

  assert.ok(reply);
  assert.match(reply, /2026-08 排班预览/);
  assert.match(reply, /2026-08-01/);
});

test('interactive agent CLI confirms then generates schedule into exports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-generate-confirm-'));
  await initProject(dir);

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '生成 8 月份排班。\n确认\n退出\n',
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
  assert.match(result.stdout, /生成前快速预览/);
  assert.match(result.stdout, /2026-08-01/);
  assert.match(result.stdout, /已生成 2026-08 排班/);
  await stat(join(dir, 'exports', 'schedule-2026-08.csv'));
  await stat(join(dir, '.easy-schedule', 'state.json'));
});

test('interactive agent CLI can show full preview details before confirmation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-generate-detail-'));
  await initProject(dir);

  const result = spawnSync(
    process.execPath,
    ['--import', tsxLoader, agentCliEntry, '--workspace', dir],
    {
      input: '生成八月份排班。\n详情\n取消\n退出\n',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        OPENAI_API_KEY: 'test-key',
      },
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /生成前快速预览/);
  assert.match(result.stdout, /完整预览/);
  assert.match(result.stdout, /# 排班表/);
  assert.match(result.stdout, /已取消本次生成/);
});

test('local write handler no longer intercepts month-less or export-format requests', async () => {
  // 导出 ics 属于导出意图，不应被“生成排班”写流程误拦截后反问月份
  const icsReply = await tryPrepareLocalWriteMessage('你能帮我导出王小明的排班，并且生成一个 ics 文件吗', join(repoRoot, 'demo'));
  assert.equal(icsReply, undefined);

  // 未说明月份的生成请求交给大模型继续澄清，而不是固定话术短路
  const monthlessReply = await tryPrepareLocalWriteMessage('帮我生成排班', join(repoRoot, 'demo'));
  assert.equal(monthlessReply, undefined);

  // 只读模式下导出意图同样不应被“已阻止生成”话术拦截（导出是只读安全操作）
  const readonlyReply = await tryPrepareLocalWriteMessage('你能帮我导出王小明的排班，并且生成一个 ics 文件吗', join(repoRoot, 'demo'), 'readonly');
  assert.equal(readonlyReply, undefined);
});

test('local read-only handler exports a staff ics calendar from archived schedules', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-agent-ics-'));
  await initProject(dir);
  const tools = createScheduleTools({ workspace: dir, mode: 'edit' });
  const staffTool = tools.find((tool) => tool.name === 'upsert_staff');
  assert.ok(staffTool);
  await staffTool.execute('tool-1', { configPath: 'schedule.yml', name: '王小明' }, new AbortController().signal);

  const header = 'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name';
  await mkdir(join(dir, 'exports'), { recursive: true });
  await writeFile(
    join(dir, 'exports', 'schedule-2026-04.csv'),
    `${header}\n2026-04-01,friday,workday,"","大厅值班","大厅值班","rule-1","大厅A组","staff-001","张一"\n`,
  );
  await writeFile(
    join(dir, 'exports', 'schedule-2026-05.csv'),
    [
      header,
      '2026-05-01,friday,workday,"","大厅值班","大厅值班","rule-1","大厅A组","staff-100","王小明"',
      '2026-05-01,friday,workday,"","大厅值班","大厅值班","rule-1","大厅A组","staff-001","张一"',
      '2026-05-02,saturday,rest_day,"","早晚班","早晚班","rule-2","周五,例行","staff-100","王小明"',
    ].join('\n') + '\n',
  );

  const reply = await tryHandleLocalReadOnlyMessage('你能帮我导出王小明的排班，并且生成一个 ics 文件吗', dir);

  assert.ok(reply);
  assert.match(reply, /已成功导出【王小明】的【2026-05】排班日历/);
  const ics = await readFile(join(dir, 'exports', 'schedule-2026-05-王小明.ics'), 'utf8');
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /X-WR-CALNAME:2026-05 排班 - 王小明/);
  assert.match(ics, /SUMMARY:王小明 值班/);
  assert.match(ics, /DTSTART;VALUE=DATE:20260501/);
  assert.match(ics, /DTEND;VALUE=DATE:20260502/);
  assert.match(ics, /周五\\,例行/);
  assert.equal(ics.includes('张一'), false);
});

test('formatLocalFallbackMessage keeps precise hints for known intents', () => {
  const monthHint = formatLocalFallbackMessage('帮我生成排班', 'edit', 'offline');
  assert.match(monthHint, /请告诉我要生成哪一个月份的排班/);

  const offline = formatLocalFallbackMessage('你好', 'readonly', 'offline');
  assert.match(offline, /本地离线模式/);
  assert.match(offline, /排班日历（ics）/);

  const missingKey = formatLocalFallbackMessage('你好', 'edit', 'missing-api-key');
  assert.match(missingKey, /尚未配置 API Key/);
  assert.match(missingKey, /排班日历（ics）/);
});
