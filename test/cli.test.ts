import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadConfigBundle } from '../src/core/config.js';
import { generateSchedule } from '../src/core/generate.js';
import { toCsv, csvToMarkdown } from '../src/core/exporters.js';
import { initProject } from '../src/core/init.js';

const repoRoot = process.cwd();
const tsxLoader = join(repoRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
const cliEntry = join(repoRoot, 'src', 'cli.ts');
const binCliEntry = join(repoRoot, 'src', 'bin', 'cli.ts');

test('CSV 输出包含规格字段', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });
  const result = generateSchedule({ month: '2026-08', schedule, calendar, state: { rotation: {} } });

  const csv = toCsv(result.assignments.filter((assignment) => assignment.rule_id === 'lobby-c').slice(0, 1));

  assert.match(csv, /^date,weekday,day_type,tags,template,slot,rule_id,rule_name,group,staff_id,staff_name\n/);
  assert.match(csv, /2026-08-03,monday,workday,,大厅值班,大厅值班,lobby-c,,group-c,staff-011,staff-011/);
});

test('bin CLI entry shows help through command implementation', () => {
  const result = spawnSync(process.execPath, ['--import', tsxLoader, binCliEntry, '--help'], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /easy-schedule/);
  assert.match(result.stdout, /preview/);
});

test('Markdown 输出按日期和模板聚合', async () => {
  const csv = [
    'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name',
    '2026-08-03,monday,workday,,大厅值班,大厅值班,大厅A组轮转,大厅A组,staff-011,钱十一',
    '2026-08-03,monday,workday,,早晚班,早晚班,工作日早晚班,假期A组,staff-010,孙十',
  ].join('\n');

  const markdown = csvToMarkdown(csv);

  assert.match(markdown, /## 2026-08-03/);
  assert.match(markdown, /### 大厅值班/);
  assert.match(markdown, /\| 班次 \| 规则 \| 分组 \| 值班人员 \|/);
  assert.match(markdown, /\| 大厅值班 \| 大厅A组轮转 \| 大厅A组 \| 钱十一 \|/);
});

test('Markdown 表格转义管道符并规整换行', () => {
  const csv = [
    'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name',
    '2026-08-03,monday,workday,,大厅|值班,"大厅\n值班",lobby-c,group-c,staff-011,"张|三"',
  ].join('\n');

  const markdown = csvToMarkdown(csv);

  assert.match(markdown, /### 大厅\\\|值班/);
  assert.match(markdown, /\| 大厅 值班 \| lobby-c \| group-c \| 张\\\|三 \|/);
});

test('init 在指定目录创建示例文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-init-'));

  await initProject(dir);

  await stat(join(dir, 'schedule.yml'));
  await stat(join(dir, 'calendar.yml'));
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /name: 张一/);
  assert.match(schedule, /大厅A组:/);
  assert.match(schedule, /group: 大厅A组/);
  assert.match(schedule, /id: 大厅A组轮转/);
  const state = JSON.parse(await readFile(join(dir, '.easy-schedule', 'state.json'), 'utf8'));
  assert.deepEqual(state, { rotation: {} });
});

test('init 可按指定年份拉取中国节假日候选日历', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-init-holidays-'));
  const sourceUrl = holidaySourceDataUrl([
    {
      name: '元旦',
      range: ['2026-01-01'],
      type: 'holiday',
    },
  ]);

  const result = runCli(['init', '--dir', dir, '--holiday-year', '2026', '--holiday-source-url', sourceUrl]);

  assert.equal(result.status, 0);
  const calendar = await readFile(join(dir, 'calendar.yml'), 'utf8');
  assert.match(calendar, /# 2026 年中国节假日候选日历/);
  assert.match(calendar, /"2026-01-01":/);
  assert.match(calendar, /tags: \[new_year\]/);
});

test('init 不覆盖已有配置文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-init-existing-'));
  await initProject(dir);

  await assert.rejects(() => initProject(dir), /refusing to overwrite existing file/);
});

test('validate 命令成功时 exit 0，配置错误时 exit 1', () => {
  const ok = runCli([
    'validate',
    '--config',
    'test/fixtures/schedule.yml',
    '--calendar',
    'test/fixtures/calendar.yml',
    '--month',
    '2026-08',
  ]);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /配置校验通过/);

  const failed = runCli([
    'validate',
    '--config',
    'test/fixtures/missing-group.schedule.yml',
    '--calendar',
    'test/fixtures/calendar.yml',
    '--month',
    '2026-08',
  ]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /references unknown group group-missing/);
});

test('holidays fetch 拉取并写入指定年份 calendar.yml', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-holidays-'));
  const out = join(dir, 'calendar.yml');
  const sourceUrl = holidaySourceDataUrl([
    {
      name: '春节',
      range: ['2026-02-15', '2026-02-16'],
      type: 'holiday',
    },
  ]);

  const result = runCli(['holidays', 'fetch', '--year', '2026', '--out', out, '--source-url', sourceUrl]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /已生成 2026 年中国节假日候选日历/);
  const calendar = await readFile(out, 'utf8');
  assert.match(calendar, /# 2026 年中国节假日候选日历/);
  assert.match(calendar, /"2026-02-15":/);
  assert.match(calendar, /"2026-02-16":/);
  assert.match(calendar, /tags: \[spring_festival\]/);
});

test('holidays sync 一键更新当前工作区 calendar.yml', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-holidays-sync-'));
  await initProject(dir);
  const sourceUrl = holidaySourceDataUrl([
    {
      name: '国庆节',
      range: ['2026-10-01', '2026-10-03'],
      type: 'holiday',
    },
    {
      name: '国庆节',
      range: ['2026-10-10'],
      type: 'workingday',
    },
  ]);

  const result = runCli(['holidays', 'sync', '--dir', dir, '--year', '2026', '--source-url', sourceUrl]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /成功同步 2026 年法定节假日与调休数据/);
  assert.match(result.stdout, /法定节假日天数：3 天/);
  assert.match(result.stdout, /调休工作日天数：1 天/);

  const calendar = await readFile(join(dir, 'calendar.yml'), 'utf8');
  assert.match(calendar, /"2026-10-01":/);
  assert.match(calendar, /"2026-10-10":/);
  assert.match(calendar, /tags: \[adjusted_workday, national_day\]/);
});

test('holidays import 从离线文件导入并更新 calendar.yml', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-holidays-import-'));
  await initProject(dir);

  const importFilePath = join(dir, '2026-holiday.json');
  await writeFile(
    importFilePath,
    JSON.stringify({
      year: 2026,
      days: [
        { name: '元旦', date: '2026-01-01', isOffDay: true },
        { name: '元旦', date: '2026-01-04', isOffDay: false },
      ],
    }),
    'utf8',
  );

  const result = runCli(['holidays', 'import', '--dir', dir, '--file', importFilePath]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /成功导入 2026 年节假日数据/);
  assert.match(result.stdout, /法定节假日天数：1 天/);
  assert.match(result.stdout, /调休工作日天数：1 天/);

  const calendar = await readFile(join(dir, 'calendar.yml'), 'utf8');
  assert.match(calendar, /"2026-01-01":/);
  assert.match(calendar, /"2026-01-04":/);
});

test('holidays import --dry-run 输出预检分析且不修改 calendar.yml', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-holidays-import-dry-'));
  await initProject(dir);

  const importFilePath = join(dir, '2027-mock.json');
  await writeFile(
    importFilePath,
    JSON.stringify({
      year: 2027,
      days: [
        { name: '元旦', date: '2027-01-01', isOffDay: true },
      ],
    }),
    'utf8',
  );

  const result = runCli(['holidays', 'import', '--dir', dir, '--file', importFilePath, '--dry-run']);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Dry Run 预检报告/);
  assert.match(result.stdout, /拟导入年份：2027 年/);
  assert.match(result.stdout, /当前处于 --dry-run 预检模式，未修改磁盘上的任何配置文件/);

  // 验证原日历未被更改
  const cal = await readFile(join(dir, 'calendar.yml'), 'utf8');
  assert.match(cal, /year: 2026/);
});


test('preview 使用默认 state 但不创建 state 文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-preview-'));
  await writeFile(join(dir, 'schedule.yml'), await readFile('test/fixtures/schedule.yml', 'utf8'));
  await writeFile(join(dir, 'calendar.yml'), await readFile('test/fixtures/calendar.yml', 'utf8'));

  const result = runCli([
    'preview',
    '--config',
    'schedule.yml',
    '--calendar',
    'calendar.yml',
    '--month',
    '2026-08',
  ], dir);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /## 2026-08-03/);
  await assert.rejects(() => stat(join(dir, '.easy-schedule', 'state.json')));
});

test('preview --explain 输出排班说明', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-preview-explain-'));
  await writeFile(join(dir, 'schedule.yml'), await readFile('test/fixtures/schedule.yml', 'utf8'));
  await writeFile(join(dir, 'calendar.yml'), await readFile('test/fixtures/calendar.yml', 'utf8'));

  const result = runCli([
    'preview',
    '--config',
    'schedule.yml',
    '--calendar',
    'calendar.yml',
    '--month',
    '2026-08',
    '--explain',
  ], dir);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /# 排班说明/);
  assert.match(result.stdout, /lobby-c/);
  assert.match(result.stdout, /起始游标/);
});

test('generate 使用默认 state 路径并在成功后写入 CSV 和 state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-generate-'));
  await writeFile(join(dir, 'schedule.yml'), await readFile('test/fixtures/schedule.yml', 'utf8'));
  await writeFile(join(dir, 'calendar.yml'), await readFile('test/fixtures/calendar.yml', 'utf8'));

  const result = runCli([
    'generate',
    '--config',
    'schedule.yml',
    '--calendar',
    'calendar.yml',
    '--month',
    '2026-08',
    '--out',
    'schedule-2026-08.csv',
  ], dir);

  assert.equal(result.status, 0);
  assert.match(await readFile(join(dir, 'schedule-2026-08.csv'), 'utf8'), /date,weekday,day_type/);
  const state = JSON.parse(await readFile(join(dir, '.easy-schedule', 'state.json'), 'utf8'));
  assert.equal(typeof state.rotation['lobby-c'], 'number');
});

test('generate 在 state lock 存在时返回用户可读错误且不写输出', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-generate-lock-'));
  await writeFile(join(dir, 'schedule.yml'), await readFile('test/fixtures/schedule.yml', 'utf8'));
  await writeFile(join(dir, 'calendar.yml'), await readFile('test/fixtures/calendar.yml', 'utf8'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await mkdir(join(dir, '.easy-schedule', 'state.json.lock'));

  const result = runCli([
    'generate',
    '--config',
    'schedule.yml',
    '--calendar',
    'calendar.yml',
    '--month',
    '2026-08',
    '--out',
    'schedule-2026-08.csv',
  ], dir);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /state file is locked/);
  await assert.rejects(() => stat(join(dir, 'schedule-2026-08.csv')), /ENOENT/);
});

test('generate 省略 out 时默认写入配置目录 exports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-generate-default-out-'));
  await writeFile(join(dir, 'schedule.yml'), await readFile('test/fixtures/schedule.yml', 'utf8'));
  await writeFile(join(dir, 'calendar.yml'), await readFile('test/fixtures/calendar.yml', 'utf8'));

  const result = runCli([
    'generate',
    '--config',
    'schedule.yml',
    '--calendar',
    'calendar.yml',
    '--month',
    '2026-08',
  ], dir);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /exports\/schedule-2026-08\.csv/);
  assert.match(await readFile(join(dir, 'exports', 'schedule-2026-08.csv'), 'utf8'), /date,weekday,day_type/);
});

test('export --format md 从 CSV 写 Markdown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-export-'));
  const csvPath = join(dir, 'schedule.csv');
  const mdPath = join(dir, 'schedule.md');
  await writeFile(
    csvPath,
    [
      'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name',
      '2026-08-03,monday,workday,,大厅值班,大厅值班,lobby-c,group-c,staff-011,staff-011',
    ].join('\n'),
  );

  const result = runCli(['export', '--input', csvPath, '--format', 'md', '--out', mdPath]);

  assert.equal(result.status, 0);
  assert.match(await readFile(mdPath, 'utf8'), /### 大厅值班/);
});

test('export --format md 省略 out 时默认写入 exports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-export-default-out-'));
  const csvPath = join(dir, 'schedule-2026-08.csv');
  await writeFile(
    csvPath,
    [
      'date,weekday,day_type,tags,template,slot,rule_id,group,staff_id,staff_name',
      '2026-08-03,monday,workday,,大厅值班,大厅值班,lobby-c,group-c,staff-011,staff-011',
    ].join('\n'),
  );

  const result = runCli(['export', '--input', csvPath, '--format', 'md']);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /exports\/schedule-2026-08\.md/);
  assert.match(await readFile(join(dir, 'exports', 'schedule-2026-08.md'), 'utf8'), /### 大厅值班/);
});

test('preview 不读取 state 文件，损坏的 state 也能正常预览', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-bad-state-'));
  await writeFile(join(dir, 'schedule.yml'), await readFile('test/fixtures/schedule.yml', 'utf8'));
  await writeFile(join(dir, 'calendar.yml'), await readFile('test/fixtures/calendar.yml', 'utf8'));
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(join(dir, '.easy-schedule', 'state.json'), '{"rotation":{"lobby-c":{}}}');

  const result = runCli([
    'preview',
    '--config',
    'schedule.yml',
    '--calendar',
    'calendar.yml',
    '--month',
    '2026-08',
  ], dir);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /## 2026-08-03/);
});

test('不支持的 export format 返回用户可读错误', () => {
  const result = runCli(['export', '--input', 'missing.csv', '--format', 'csv', '--out', 'out.csv']);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /unsupported export format: csv/);
});

function runCli(args: string[], cwd = process.cwd()) {
  return spawnSync(process.execPath, ['--import', tsxLoader, cliEntry, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function holidaySourceDataUrl(items: unknown[]): string {
  return `data:application/json,${encodeURIComponent(JSON.stringify(items))}`;
}
