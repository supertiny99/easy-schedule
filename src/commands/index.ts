import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { Command } from 'commander';
import { loadConfigBundle } from '../core/config.js';
import { formatError, UserError } from '../core/errors.js';
import {
  csvToMarkdown,
  explanationsToMarkdown,
  exportScheduleToExcelBuffer,
  parseCsvToAssignments,
  toCsv,
} from '../core/exporters.js';
import { generateSchedule } from '../core/generate.js';
import { fetchChineseHolidayCalendar, renderCalendarYaml } from '../core/holidays.js';
import { initProject } from '../core/init.js';
import { withStateLock, writeState } from '../core/state.js';
import { recomputeRotationFromArchives, resolveInitialStateForMonth } from '../services/modules/schedule-flow-service.js';
import { createScheduleServices } from '../services/schedule-services.js';
import type { PreviewHolidayCalendarResult } from '../services/types.js';

const defaultStatePath = '.easy-schedule/state.json';
const defaultExportDir = 'exports';

export function createProgram(): Command {
  const program = new Command();

  program.name('easy-schedule').description('本地配置文件驱动的排班 CLI').option('--debug', '输出调试堆栈');

  program
    .command('init')
    .description('创建示例配置文件')
    .option('--dir <path>', '目标目录', process.cwd())
    .option('--holiday-year <year>', '初始化时拉取指定年份的中国节假日候选日历')
    .option('--holiday-source-url <url>', '中国节假日数据源 URL，默认读取 chinese-holidays 包')
    .action(async (options) => {
      await runAction(program, async () => {
        const holidayYear = parseOptionalYear(options.holidayYear, 'holiday-year');
        const calendarContent = holidayYear
          ? renderCalendarYaml(
              await fetchChineseHolidayCalendar(holidayYear, {
                sourceUrl: options.holidaySourceUrl,
              }),
            )
          : undefined;

        await initProject(resolve(options.dir), { calendarContent });
        console.log(`已创建示例配置：${resolve(options.dir)}`);
      });
    });

  const holidays = program.command('holidays').description('中国节假日候选日历工具');

  holidays
    .command('fetch')
    .description('拉取并生成指定年份 calendar.yml')
    .requiredOption('--year <year>', '目标年份，格式 YYYY')
    .requiredOption('--out <path>', 'calendar.yml 输出路径')
    .option('--provider <provider>', '指定数据源 (auto / holiday-cn / chinese-holidays / timor)', 'auto')
    .option('--source-url <url>', '自定义中国节假日数据源 URL')
    .action(async (options) => {
      await runAction(program, async () => {
        const year = parseYear(options.year, 'year');
        const calendar = await fetchChineseHolidayCalendar(year, {
          provider: options.provider,
          sourceUrl: options.sourceUrl,
        });
        await writeTextFileAtomic(options.out, renderCalendarYaml(calendar));
        console.log(`已生成 ${year} 年中国节假日候选日历：${options.out}`);
      });
    });

  holidays
    .command('sync')
    .description('一键从公共稳定渠道拉取并更新当前项目 calendar.yml')
    .option('--year <year>', '目标年份，格式 YYYY（默认读取当前 calendar.yml 年份或当前年份）')
    .option('--dir <path>', '项目工作区目录', process.cwd())
    .option('--provider <provider>', '指定数据源 (auto / builtin / holiday-cn / chinese-holidays / timor)', 'auto')
    .option('--source-url <url>', '自定义数据源 URL')
    .option('--dry-run', '仅执行预检并输出变更差异报告，不修改任何文件')
    .action(async (options) => {
      await runAction(program, async () => {
        const year = options.year ? parseYear(options.year, 'year') : undefined;
        const services = createScheduleServices({ workspace: resolve(options.dir) });

        if (options.dryRun) {
          const preview = await services.previewHolidayCalendar({
            year,
            provider: options.provider,
            sourceUrl: options.sourceUrl,
          });
          printDryRunReport(preview);
          return;
        }

        const result = await services.syncHolidayCalendar({
          year,
          provider: options.provider,
          sourceUrl: options.sourceUrl,
        });
        console.log(`🎉 成功同步 ${result.year} 年法定节假日与调休数据！`);
        console.log(`- 数据源线路：${result.provider}`);
        console.log(`- 法定节假日天数：${result.holidayDaysCount} 天`);
        console.log(`- 调休工作日天数：${result.adjustedWorkdaysCount} 天`);
        if (result.backupPath) {
          console.log(`- 安全备份：已备份原日历至 ${result.backupPath}`);
        }
        console.log(`- 已写入文件：${result.calendarPath}`);
      });
    });

  holidays
    .command('import')
    .description('从离线文件（.json 或 .yml）导入中国节假日日历')
    .requiredOption('--file <path>', '节假日离线文件路径')
    .option('--year <year>', '目标年份，格式 YYYY')
    .option('--dir <path>', '项目工作区目录', process.cwd())
    .option('--dry-run', '仅执行预检并输出变更差异报告，不修改任何文件')
    .action(async (options) => {
      await runAction(program, async () => {
        const year = options.year ? parseYear(options.year, 'year') : undefined;
        const filePath = resolve(options.file);
        const content = await readFile(filePath, 'utf8');
        const services = createScheduleServices({ workspace: resolve(options.dir) });

        if (options.dryRun) {
          const preview = await services.previewHolidayCalendar({
            content,
            year,
            sourceName: basename(filePath),
          });
          printDryRunReport(preview);
          return;
        }

        const result = await services.importHolidayCalendar({
          content,
          year,
          sourceName: basename(filePath),
        });
        console.log(`🎉 成功导入 ${result.year} 年节假日数据（来源：${result.sourceName}）！`);
        console.log(`- 法定节假日天数：${result.holidayDaysCount} 天`);
        console.log(`- 调休工作日天数：${result.adjustedWorkdaysCount} 天`);
        if (result.backupPath) {
          console.log(`- 安全备份：已备份原日历至 ${result.backupPath}`);
        }
        console.log(`- 已写入文件：${result.calendarPath}`);
      });
    });

  program
    .command('validate')
    .description('校验配置')
    .requiredOption('--config <path>', '排班配置文件')
    .requiredOption('--calendar <path>', '日历配置文件')
    .requiredOption('--month <month>', '目标月份，格式 YYYY-MM')
    .action(async (options) => {
      await runAction(program, async () => {
        await loadConfigBundle({
          configPath: options.config,
          calendarPath: options.calendar,
          month: options.month,
        });
        console.log('配置校验通过');
      });
    });

  program
    .command('preview')
    .description('预览排班 Markdown，不写入任何文件')
    .requiredOption('--config <path>', '排班配置文件')
    .requiredOption('--calendar <path>', '日历配置文件')
    .requiredOption('--month <month>', '目标月份，格式 YYYY-MM')
    .option('--explain', '追加输出排班说明')
    .action(async (options) => {
      await runAction(program, async () => {
        const bundle = await loadConfigBundle({
          configPath: options.config,
          calendarPath: options.calendar,
          month: options.month,
        });
        const configDir = resolve(dirname(options.config));
        const state = await resolveInitialStateForMonth(configDir, options.month, bundle.schedule);
        const result = generateSchedule({ ...bundle, month: options.month, state });
        process.stdout.write(formatPreviewOutput(result, options.explain === true));
      });
    });

  program
    .command('generate')
    .description('生成月度排班 CSV，并更新状态')
    .requiredOption('--config <path>', '排班配置文件')
    .requiredOption('--calendar <path>', '日历配置文件')
    .requiredOption('--month <month>', '目标月份，格式 YYYY-MM')
    .option('--out <path>', 'CSV 输出路径；默认写入配置目录下的 exports/schedule-YYYY-MM.csv')
    .option('--state <path>', '轮转状态文件')
    .option('--explain', '生成后在 stdout 输出排班说明')
    .action(async (options) => {
      await runAction(program, async () => {
        const bundle = await loadConfigBundle({
          configPath: options.config,
          calendarPath: options.calendar,
          month: options.month,
        });
        const statePath = options.state ?? defaultStatePath;
        const outPath = options.out ?? defaultGeneratedSchedulePath(options.config, options.month);

        const result = await withStateLock(statePath, async () => {
          // 进入游标只由配置目录下更早月份的归档决定；state.json 仅作为可重建缓存写入
          const configDir = resolve(dirname(options.config));
          const state = await resolveInitialStateForMonth(configDir, options.month, bundle.schedule);
          const scheduleResult = generateSchedule({ ...bundle, month: options.month, state });
          await writeTextFileAtomic(outPath, toCsv(scheduleResult.assignments));
          await writeState(statePath, await recomputeRotationFromArchives(configDir, bundle.schedule));
          return scheduleResult;
        });
        console.log(`已生成排班：${outPath}`);
        if (options.explain === true) {
          process.stdout.write(explanationsToMarkdown(result.explanations));
        }
      });
    });

  program
    .command('export')
    .description('把已生成 CSV 转换成 Markdown 或打印版 Excel')
    .requiredOption('--input <path>', 'CSV 输入路径')
    .requiredOption('--format <format>', '导出格式：md 或 xlsx')
    .option('--out <path>', '输出路径；默认写入 input 同级或 exports 目录下的同名文件')
    .action(async (options) => {
      await runAction(program, async () => {
        if (options.format === 'xlsx') {
          const csv = await readFile(options.input, 'utf8');
          const assignments = parseCsvToAssignments(csv);
          const monthMatch = basename(options.input).match(/schedule-(\d{4}-\d{2})/);
          const month = monthMatch ? monthMatch[1] : (assignments[0]?.date?.slice(0, 7) ?? '2026-01');
          const buffer = await exportScheduleToExcelBuffer(month, assignments);
          const outPath = options.out ?? defaultExcelExportPath(options.input);
          await mkdir(dirname(outPath), { recursive: true });
          await writeFile(outPath, buffer);
          console.log(`已导出打印版 Excel：${outPath}`);
          return;
        }

        if (options.format !== 'md') {
          throw new UserError(`unsupported export format: ${options.format}`);
        }

        const csv = await readFile(options.input, 'utf8');
        const outPath = options.out ?? defaultMarkdownExportPath(options.input);
        await writeTextFile(outPath, csvToMarkdown(csv));
        console.log(`已导出 Markdown：${outPath}`);
      });
    });

  const feishu = program.command('feishu').description('飞书同步与归档工具');

  feishu
    .command('sync-bitable')
    .description('同步排班数据到飞书多维表格（Bitable）')
    .requiredOption('--app-token <token>', '飞书多维表格 App Token (例如 bascnXXXXXXXXXX)')
    .requiredOption('--table-id <id>', '飞书多维表格 Table ID (例如 tblXXXXXXXXXX)')
    .option('--month <month>', '目标月份，格式 YYYY-MM，默认同步最近生成的排班')
    .option('--mode <mode>', '同步模式：replace (按月清理覆盖) 或 append (追加)', 'replace')
    .option('--dir <path>', '项目工作区目录', process.cwd())
    .action(async (options) => {
      await runAction(program, async () => {
        const services = createScheduleServices({ workspace: resolve(options.dir) });
        const result = await services.syncFeishuBitable({
          month: options.month,
          appToken: options.appToken,
          tableId: options.tableId,
          mode: options.mode === 'append' ? 'append' : 'replace',
        });
        console.log(`成功同步 ${result.month} 排班数据到飞书多维表格！`);
        console.log(`- 同步写入记录数：${result.syncedCount} 条`);
        if (result.deletedCount > 0) {
          console.log(`- 清理历史记录数：${result.deletedCount} 条`);
        }
      });
    });

  feishu
    .command('sync-metadata')
    .description('同步人员名单、分组与排班规则等元数据到飞书多维表格')
    .requiredOption('--app-token <token>', '飞书多维表格 App Token')
    .option('--staff-table <id>', '人员表 Table ID')
    .option('--group-table <id>', '分组表 Table ID')
    .option('--rule-table <id>', '规则表 Table ID')
    .option('--mode <mode>', '同步模式：replace (覆盖) 或 append (追加)', 'replace')
    .option('--dir <path>', '项目工作区目录', process.cwd())
    .action(async (options) => {
      await runAction(program, async () => {
        const services = createScheduleServices({ workspace: resolve(options.dir) });
        const result = await services.syncFeishuMetadata({
          appToken: options.appToken,
          staffTableId: options.staffTable,
          groupTableId: options.groupTable,
          ruleTableId: options.ruleTable,
          mode: options.mode === 'append' ? 'append' : 'replace',
        });
        console.log(`成功同步元数据到飞书多维表格！`);
        if (result.syncedStaff > 0) console.log(`- 人员表记录：${result.syncedStaff} 条`);
        if (result.syncedGroups > 0) console.log(`- 分组表记录：${result.syncedGroups} 条`);
        if (result.syncedRules > 0) console.log(`- 规则表记录：${result.syncedRules} 条`);
      });
    });

  feishu
    .command('init-bitable')
    .description('在飞书全自动创建排班多维表格 Base 并初始化 4 张标准子表')
    .option('--name <name>', '多维表格应用名称', 'Easy Schedule 排班管理系统')
    .option('--folder <token>', '飞书云盘目标文件夹 token')
    .option('--dir <path>', '项目工作区目录', process.cwd())
    .action(async (options) => {
      await runAction(program, async () => {
        const services = createScheduleServices({ workspace: resolve(options.dir) });
        const result = await services.initFeishuBitable({
          name: options.name,
          folderToken: options.folder,
        });
        console.log(`🎉 成功在飞书创建并初始化排班多维表格！`);
        console.log(`- App Token: ${result.appToken}`);
        if (result.url) {
          console.log(`- 在线访问链接: ${result.url}`);
        }
        console.log(`- 排班明细表 Table ID: ${result.scheduleTableId}`);
        console.log(`- 人员与状态表 Table ID: ${result.staffTableId}（初始同步 ${result.syncedStaff} 条）`);
        console.log(`- 分组与轮转表 Table ID: ${result.groupTableId}（初始同步 ${result.syncedGroups} 条）`);
        console.log(`- 模板与规则表 Table ID: ${result.ruleTableId}（初始同步 ${result.syncedRules} 条）`);
      });
    });

  return program;
}

async function runAction(program: Command, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    const options = program.opts<{ debug?: boolean }>();
    console.error(formatError(error, options.debug ?? false));
    process.exitCode = 1;
  }
}

async function writeTextFile(path: string, value: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value, 'utf8');
}

async function writeTextFileAtomic(path: string, value: string): Promise<void> {
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await mkdir(dirname(path), { recursive: true });

  try {
    await writeFile(tempPath, value, 'utf8');
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

function parseOptionalYear(value: string | undefined, name: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  return parseYear(value, name);
}

function parseYear(value: string, name: string): number {
  if (!/^\d{4}$/.test(value)) {
    throw new UserError(`${name} must use YYYY format`);
  }

  return Number(value);
}

function printDryRunReport(preview: PreviewHolidayCalendarResult): void {
  console.log(`\n🔍 [Dry Run 预检报告] 中国节假日导入分析：`);
  console.log(`--------------------------------------------------`);
  console.log(`- 拟导入年份：${preview.year} 年`);
  if (preview.diff.isYearChanged && preview.currentYear) {
    console.log(`⚠️  注意：当前工作区日历年份为 ${preview.currentYear} 年，导入后年份将变更为 ${preview.year} 年`);
  }
  console.log(`- 数据来源：${preview.sourceName}`);
  console.log(`- 法定节假日：${preview.holidayDaysCount} 天`);
  console.log(`- 调休补班日：${preview.adjustedWorkdaysCount} 天`);
  console.log(`- 变更统计：新增 ${preview.diff.addedDates.length} 处，修改 ${preview.diff.modifiedDates.length} 处，移除 ${preview.diff.removedDates.length} 处（共 ${preview.diff.totalChanges} 处变更）`);

  if (preview.diff.items.length > 0) {
    console.log(`\n📋 部分变更明细预览（前 10 条）：`);
    const previewItems = preview.diff.items.slice(0, 10);
    for (const item of previewItems) {
      if (item.action === 'added') {
        console.log(`  + [新增] ${item.date} -> ${item.newType} (${item.newTags?.join(', ') || '无标签'})`);
      } else if (item.action === 'modified') {
        console.log(`  ~ [修改] ${item.date} -> 原为 ${item.oldType} (${item.oldTags?.join(', ') || '无'})，拟改为 ${item.newType} (${item.newTags?.join(', ') || '无'})`);
      } else if (item.action === 'removed') {
        console.log(`  - [移除] ${item.date} (原为 ${item.oldType})`);
      }
    }
    if (preview.diff.items.length > 10) {
      console.log(`  ... 其余 ${preview.diff.items.length - 10} 处变更已省略`);
    }
  }

  console.log(`--------------------------------------------------`);
  console.log(`✨ 提示：当前处于 --dry-run 预检模式，未修改磁盘上的任何配置文件。\n`);
}

function defaultGeneratedSchedulePath(configPath: string, month: string): string {
  return join(dirname(configPath), defaultExportDir, `schedule-${month}.csv`);
}

function defaultMarkdownExportPath(inputPath: string): string {
  const inputDir = dirname(inputPath);
  const outputDir = basename(inputDir) === defaultExportDir ? inputDir : join(inputDir, defaultExportDir);
  const extension = extname(inputPath);
  const baseName = extension ? basename(inputPath, extension) : basename(inputPath);
  return join(outputDir, `${baseName}.md`);
}

function defaultExcelExportPath(inputPath: string): string {
  const inputDir = dirname(inputPath);
  const outputDir = basename(inputDir) === defaultExportDir ? inputDir : join(inputDir, defaultExportDir);
  const extension = extname(inputPath);
  const baseName = extension ? basename(inputPath, extension) : basename(inputPath);
  return join(outputDir, `${baseName}.xlsx`);
}

function formatPreviewOutput(result: ReturnType<typeof generateSchedule>, explain: boolean): string {
  const markdown = csvToMarkdown(toCsv(result.assignments));
  return explain ? `${markdown}\n${explanationsToMarkdown(result.explanations)}` : markdown;
}
