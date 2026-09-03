import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { createScheduleServices } from '../services/schedule-services.js';
import type { UpsertRuleInput } from '../services/types.js';

export type AgentExecutionMode = 'readonly' | 'edit';

export interface ScheduleToolsOptions {
  workspace: string;
  mode?: AgentExecutionMode;
}

export function createScheduleTools(options: ScheduleToolsOptions): AgentTool[] {
  const services = createScheduleServices({ workspace: options.workspace });
  const mode = options.mode ?? 'edit';

  const readOnlyTools: AgentTool[] = [
    {
      name: 'list_staff',
      label: 'List Staff',
      description: 'List staff in the current workspace schedule.yml. Use this directly when the user asks which members or staff exist.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string };
        return toolJson(ok(await services.listStaff(args.configPath)));
      },
    },
    {
      name: 'list_schedule_outputs',
      label: 'List Schedule Outputs',
      description: 'List generated schedule files and rotation state in the current workspace. Use this when the user asks current schedule progress or which month has already been generated.',
      parameters: Type.Object({
        dir: Type.Optional(Type.String({ description: 'Directory relative to the workspace. Defaults to the workspace root.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { dir?: string };
        return toolJson(ok(await services.listScheduleOutputs(args.dir)));
      },
    },
    {
      name: 'read_project',
      label: 'Read Project',
      description: 'Read the current workspace schedule.yml and calendar.yml so the agent can understand the current project. Paths are optional and default to schedule.yml and calendar.yml.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to the workspace. Defaults to calendar.yml.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; calendarPath?: string };
        return toolJson(await services.readProjectFiles(args));
      },
    },
    {
      name: 'validate_project',
      label: 'Validate Project',
      description: 'Validate schedule.yml and calendar.yml for a target month.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to the workspace. Defaults to calendar.yml.' })),
        month: Type.String({ description: 'Target month in YYYY-MM format.' }),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; calendarPath?: string; month: string };
        return toolJson(ok(await services.validateProject(args)));
      },
    },
    {
      name: 'preview_schedule',
      label: 'Preview Schedule',
      description: 'Preview a month schedule without writing rotation state.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to the workspace. Defaults to calendar.yml.' })),
        month: Type.String({ description: 'Target month in YYYY-MM format.' }),
        statePath: Type.Optional(Type.String({ description: 'Rotation state path relative to the workspace. Defaults to .easy-schedule/state.json.' })),
        format: Type.Optional(Type.Union([Type.Literal('md'), Type.Literal('json')])),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; calendarPath?: string; month: string; statePath?: string; format?: 'md' | 'json' };
        const result = await services.previewSchedule(args);
        const data =
          result.format === 'json'
            ? { format: result.format, assignments: result.assignments, nextState: result.nextState, explanations: result.explanations }
            : { format: result.format, content: result.content };
        return toolJson(ok(data));
      },
    },
    {
      name: 'export_ics',
      label: 'Export ICS Calendar',
      description:
        'Export a month schedule as an .ics calendar file into the exports directory. Reads the archived schedule file when available, otherwise previews dynamically without touching rotation state. Optionally filter by one staff name (for example 王小明) to export only that person\'s duty days. Safe in read-only mode. If the user does not specify a month, default to the latest generated month.',
      parameters: Type.Object({
        month: Type.Optional(Type.String({ description: 'Target month in YYYY-MM format. Defaults to the latest generated month.' })),
        staffName: Type.Optional(Type.String({ description: 'Optional staff display name filter, such as 王小明.' })),
        outPath: Type.Optional(Type.String({ description: 'Output file path relative to workspace. Defaults to exports/schedule-YYYY-MM[-姓名].ics.' })),
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to the workspace. Defaults to calendar.yml.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { month?: string; staffName?: string; outPath?: string; configPath?: string; calendarPath?: string };
        return toolJson(ok(await services.exportIcs(args)));
      },
    },
  ];

  if (mode === 'readonly') {
    return readOnlyTools;
  }

  const writeTools: AgentTool[] = [
    {
      name: 'create_project',
      label: 'Create Project',
      description: 'Create a new schedule project in the workspace.',
      parameters: Type.Object({
        dir: Type.String({ description: 'Project directory path relative to the workspace.' }),
        holidayYear: Type.Optional(Type.Number({ description: 'Optional holiday calendar year, such as 2026.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { dir: string; holidayYear?: number };
        return toolJson(ok(await services.createProject(args)));
      },
    },
    {
      name: 'import_staff_names',
      label: 'Import Staff Names',
      description: 'Import pasted staff names into schedule.yml. Use only after user confirmation.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        namesText: Type.String({ description: 'Pasted names, usually one name per line.' }),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; namesText: string };
        return toolJson(ok(await services.importStaffNames(args)));
      },
    },
    {
      name: 'upsert_staff',
      label: 'Upsert Staff',
      description: 'Create or update one staff member. Use only after user confirmation.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        id: Type.Optional(Type.String({ description: 'Optional staff id. Omit to auto-generate.' })),
        name: Type.String({ description: 'Staff display name.' }),
        active: Type.Optional(Type.Boolean({ description: 'Whether the staff member is active for scheduling. Defaults to active.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; id?: string; name: string; active?: boolean };
        return toolJson(ok(await services.upsertStaff(args)));
      },
    },
    {
      name: 'upsert_group',
      label: 'Upsert Group',
      description: 'Create or replace a group with an ordered staff id list. Use only after user confirmation.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        name: Type.String({ description: 'Group name.' }),
        members: Type.Array(Type.String(), { description: 'Ordered staff ids. This order is the rotation order.' }),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; name: string; members: string[] };
        return toolJson(ok(await services.upsertGroup(args)));
      },
    },
    {
      name: 'draft_rule',
      label: 'Draft Rule',
      description: 'Create or update a business schedule rule after user confirmation.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        template: Type.String({ description: 'Template name, such as 大厅值班.' }),
        slot: Type.String({ description: 'Slot name, such as 大厅值班 or 早晚班.' }),
        ruleId: Type.Optional(Type.String({ description: 'Stable unique rule id. Omit to auto-generate on creation. Ignored when editing an existing rule (originalRuleId locates it).' })),
        name: Type.Optional(Type.String({ description: 'Display name of the rule. May repeat; shown in UI and exports.' })),
        condition: Type.Union([
          Type.Literal('workday'),
          Type.Literal('rest_day'),
          Type.Literal('saturday_rest_day'),
          Type.Literal('sunday_rest_day'),
          Type.Literal('ordinary_holiday'),
          Type.Literal('major_holiday'),
          Type.Literal('custom'),
        ], {
          description:
            'Day condition restricting which days this rule fires. workday=workdays only (incl. adjusted workdays); rest_day=all rest days; saturday_rest_day=Saturdays; sunday_rest_day=Sundays; ordinary_holiday=holidays except Spring Festival & National Day; major_holiday=Spring Festival & National Day only; custom=no restriction.',
        }),
        group: Type.String({ description: 'Group name.' }),
        count: Type.Number({ description: 'Staff count per matched day.' }),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as Omit<UpsertRuleInput, 'condition'> & { condition: UpsertRuleInput['condition'] };
        return toolJson(ok(await services.upsertRule(args)));
      },
    },
    {
      name: 'generate_schedule',
      label: 'Generate Schedule',
      description: 'Generate a schedule file and update rotation state. Use only after user confirmation.',
      parameters: Type.Object({
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to the workspace. Defaults to schedule.yml.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to the workspace. Defaults to calendar.yml.' })),
        month: Type.String({ description: 'Target month in YYYY-MM format.' }),
        outPath: Type.Optional(Type.String({ description: 'Output file path relative to workspace. Defaults to exports/schedule-YYYY-MM.<format>.' })),
        statePath: Type.Optional(Type.String({ description: 'Rotation state path relative to the workspace. Defaults to .easy-schedule/state.json.' })),
        format: Type.Optional(Type.Union([Type.Literal('csv'), Type.Literal('md'), Type.Literal('json')])),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { configPath?: string; calendarPath?: string; month: string; outPath?: string; statePath?: string; format?: 'csv' | 'md' | 'json' };
        return toolJson(ok(await services.generateSchedule(args)));
      },
    },
    {
      name: 'sync_feishu_bitable',
      label: 'Sync Feishu Bitable',
      description: 'Sync schedule data to Feishu Bitable (多维表格). Requires appToken and tableId.',
      parameters: Type.Object({
        appToken: Type.String({ description: 'Feishu Bitable App Token (e.g. bascnXXXXXXXXXX).' }),
        tableId: Type.String({ description: 'Feishu Bitable Table ID (e.g. tblXXXXXXXXXX).' }),
        month: Type.Optional(Type.String({ description: 'Target month in YYYY-MM format. Defaults to latest generated month.' })),
        mode: Type.Optional(Type.Union([Type.Literal('replace'), Type.Literal('append')])),
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to workspace.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to workspace.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as {
          appToken: string;
          tableId: string;
          month?: string;
          mode?: 'replace' | 'append';
          configPath?: string;
          calendarPath?: string;
        };
        return toolJson(ok(await services.syncFeishuBitable(args)));
      },
    },
    {
      name: 'sync_feishu_calendar',
      label: 'Sync Feishu Calendar',
      description: 'Sync schedule events to Feishu Calendar.',
      parameters: Type.Object({
        month: Type.Optional(Type.String({ description: 'Target month in YYYY-MM format. Defaults to latest generated month.' })),
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to workspace.' })),
        calendarPath: Type.Optional(Type.String({ description: 'calendar.yml path relative to workspace.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as { month?: string; configPath?: string; calendarPath?: string };
        return toolJson(ok(await services.syncFeishuCalendar(args)));
      },
    },
    {
      name: 'sync_feishu_metadata',
      label: 'Sync Feishu Metadata',
      description: 'Sync staff roster, groups, and template rules to Feishu Bitable tables.',
      parameters: Type.Object({
        appToken: Type.String({ description: 'Feishu Bitable App Token.' }),
        staffTableId: Type.Optional(Type.String({ description: 'Table ID for staff roster.' })),
        groupTableId: Type.Optional(Type.String({ description: 'Table ID for groups and rotation order.' })),
        ruleTableId: Type.Optional(Type.String({ description: 'Table ID for template rules.' })),
        mode: Type.Optional(Type.Union([Type.Literal('replace'), Type.Literal('append')])),
        configPath: Type.Optional(Type.String({ description: 'schedule.yml path relative to workspace.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as {
          appToken: string;
          staffTableId?: string;
          groupTableId?: string;
          ruleTableId?: string;
          mode?: 'replace' | 'append';
          configPath?: string;
        };
        return toolJson(ok(await services.syncFeishuMetadata(args)));
      },
    },
    {
      name: 'init_feishu_bitable',
      label: '一键自动初始化飞书多维表格',
      description: 'Automatically creates a new Feishu Bitable (Base) and initializes all 4 standard tables (schedule, staff, groups, rules) with preconfigured fields.',
      parameters: Type.Object({
        name: Type.Optional(Type.String({ description: 'The name of the Bitable app.' })),
        folderToken: Type.Optional(Type.String({ description: 'Optional folder token in Feishu Drive.' })),
      }),
      executionMode: 'sequential',
      execute: async (_toolCallId, params) => {
        const args = params as {
          name?: string;
          folderToken?: string;
        };
        return toolJson(ok(await services.initFeishuBitable(args)));
      },
    },
  ];

  return [...readOnlyTools, ...writeTools];
}

function toolJson(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
    details: value,
  };
}

function ok<T>(data: T) {
  return { ok: true, data, warnings: [] };
}
