import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initProject } from '../src/core/init.js';
import { parseCsvToAssignments, toCsv } from '../src/core/exporters.js';
import { createScheduleServices } from '../src/services/schedule-services.js';

test('describeMonth returns full month days with assignments and explanations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-describe-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const result = await services.describeMonth({ month: '2026-08' });

  assert.equal(result.month, '2026-08');
  assert.equal(result.calendarYear, 2026);
  assert.equal(result.days.length, 31);
  assert.equal(result.days[0].date, '2026-08-01');
  assert.ok(result.assignments.length > 0);
  assert.ok(result.explanations.length > 0);
  for (const day of result.days) {
    const dayAssignments = result.assignments.filter((assignment) => assignment.date === day.date);
    assert.ok(dayAssignments.length > 0, `${day.date} should have at least one assignment`);
  }
});

test('describeMonth seamlessly supports months in other years by auto-resolving calendar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-describe-year-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const result = await services.describeMonth({ month: '2027-01' });
  assert.equal(result.month, '2027-01');
  assert.equal(result.days.length, 31);
});

test('upsertCalendarDate writes overrides and removeCalendarDate reverts them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-calendar-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const upserted = await services.upsertCalendarDate({ date: '2026-08-15', dayType: 'holiday', tags: ['company_event'] });
  assert.deepEqual(upserted, { date: '2026-08-15', dayType: 'holiday', tags: ['company_event'] });

  const removed = await services.removeCalendarDate({ date: '2026-08-15' });
  assert.deepEqual(removed, { date: '2026-08-15', revertedToInference: true });

  const removedAgain = await services.removeCalendarDate({ date: '2026-08-15' });
  assert.equal(removedAgain.revertedToInference, false);
});

test('upsertCalendarDate rejects dates outside the declared year', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-calendar-year-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  await assert.rejects(() => services.upsertCalendarDate({ date: '2027-01-01', dayType: 'holiday' }), /must match declared year/);
});

test('initializeProject creates an empty skeleton with offline fallback calendar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-init-'));

  const result = await createScheduleServices({ workspace: dir }).initializeProject({
    holidayYear: 2026,
    fetchHolidayCalendar: async () => {
      throw new Error('offline');
    },
  });

  assert.equal(result.holidaySource, 'empty');
  const schedule = await readFile(join(dir, 'schedule.yml'), 'utf8');
  assert.match(schedule, /staff: \{\}/);
  const setup = await createScheduleServices({ workspace: dir }).inspectWorkspace();
  assert.equal(setup.status, 'missing_staff');
});

test('initializeProject keeps existing files untouched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-init-existing-'));
  await writeFile(join(dir, 'schedule.yml'), 'staff: {}\nsettings:\n  allow_same_day_duplicates: false\ngroups: {}\ntemplates: {}\n');

  const result = await createScheduleServices({ workspace: dir }).initializeProject({
    holidayYear: 2026,
    fetchHolidayCalendar: async () => ({ year: 2026, dates: {} }),
  });

  assert.equal(result.holidaySource, 'fetched');
  const setup = await createScheduleServices({ workspace: dir }).inspectWorkspace();
  assert.equal(setup.status, 'missing_staff');
});

test('services preview and generate share the same rotation semantics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-preview-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const preview = await services.previewSchedule({ month: '2026-08', format: 'md' });
  assert.ok(preview.content.includes('# 排班表'));

  const before = await services.previewSchedule({ month: '2026-09', format: 'json' });
  const generated = await services.generateSchedule({ month: '2026-08' });
  assert.equal(generated.outPath, 'exports/schedule-2026-08.csv');
  assert.equal(generated.format, 'csv');

  const after = await services.previewSchedule({ month: '2026-09', format: 'json' });
  assert.notDeepEqual(before.nextState, after.nextState);
});

test('describeMonth distinguishes archived vs draft mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-archive-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 未生成前：isArchived 应为 false
  const draft = await services.describeMonth({ month: '2026-08' });
  assert.equal(draft.isArchived, false);
  assert.equal(draft.archivePath, undefined);

  // 正式生成
  await services.generateSchedule({ month: '2026-08' });

  // 生成后：默认 preferArchive=true，应返回 isScheduled=true 并携带 archivePath
  const scheduled = await services.describeMonth({ month: '2026-08' });
  assert.equal(scheduled.isScheduled, true);
  assert.equal(scheduled.archivePath, 'exports/schedule-2026-08.csv');
  assert.equal(scheduled.assignments.length, draft.assignments.length);

  // 若强制 preferArchive=false，应返回 isScheduled=false
  const forceDraft = await services.describeMonth({ month: '2026-08', preferArchive: false });
  assert.equal(forceDraft.isScheduled, false);
});

test('deleteScheduleOutput deletes archive file and rejects unsafe path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-del-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-08' });
  const outputsBefore = await services.listScheduleOutputs();
  assert.equal(outputsBefore.schedules.length, 1);

  // 尝试非法路径
  await assert.rejects(() => services.deleteScheduleOutput({ path: 'schedule.yml' }), /只能删除 exports 目录下的归档排班文件/);

  // 删除归档
  const delResult = await services.deleteScheduleOutput({ month: '2026-08' });
  assert.ok(delResult.deletedCount >= 1);

  const outputsAfter = await services.listScheduleOutputs();
  assert.equal(outputsAfter.schedules.length, 0);

  // 再次 describeMonth 应回到 draft 态
  const describeAfter = await services.describeMonth({ month: '2026-08' });
  assert.equal(describeAfter.isArchived, false);
});

const minimalRotationYaml = `staff:
  s1:
    name: 甲
  s2:
    name: 乙
  s3:
    name: 丙
groups:
  轮值组:
    members: [s1, s2, s3]
templates:
  duty:
    name: 值班
    slots:
      - name: 值班
        rules:
          - id: 轮值
            when:
              day_types: [workday]
            group: 轮值组
            count: 1
            strategy: rotation
`;

async function writeMinimalRotationWorkspace(dir: string): Promise<void> {
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeFile(join(dir, 'schedule.yml'), minimalRotationYaml);
  await writeFile(join(dir, 'calendar.yml'), 'year: 2026\ndates: {}\n');
}

async function readRotation(dir: string): Promise<Record<string, number>> {
  const raw = JSON.parse(await readFile(join(dir, '.easy-schedule', 'state.json'), 'utf8')) as {
    rotation: Record<string, number>;
  };
  return raw.rotation;
}

function handoverCursor(assignments: ReturnType<typeof parseCsvToAssignments>): number {
  const ruleAssignments = assignments.filter((a) => a.rule_id === '轮值');
  const last = ruleAssignments[ruleAssignments.length - 1];
  const members = ['s1', 's2', 's3'];
  return (members.indexOf(last.staff_id) + 1) % members.length;
}

test('deleteScheduleOutput reverts rotation cache to remaining archives handover', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-del-rotation-'));
  await writeMinimalRotationWorkspace(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-07' });
  await services.generateSchedule({ month: '2026-08' });

  const julyAssignments = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-07.csv'), 'utf8'));
  const expectedCursor = handoverCursor(julyAssignments);

  const result = await services.deleteScheduleOutput({ month: '2026-08' });
  assert.deepEqual(result.cascadedMonths, []);

  const rotation = await readRotation(dir);
  assert.equal(rotation['轮值'], expectedCursor);
});

test('generateSchedule auto-fills missing middle months to keep the rotation chain contiguous', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-fill-gap-'));
  await writeMinimalRotationWorkspace(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-07' });
  const result = await services.generateSchedule({ month: '2026-09' });

  // 跨月生成时中间月被自动补齐落盘
  assert.deepEqual(result.filledMonths, ['2026-08']);
  const aug = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-08.csv'), 'utf8'));
  assert.ok(aug.length > 0);

  // 9 月从 8 月月末游标续排，而不是跳过 8 月直接接 7 月
  const members = ['s1', 's2', 's3'];
  const sepFirst = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-09.csv'), 'utf8'))
    .filter((a) => a.rule_id === '轮值')[0];
  assert.equal(sepFirst.staff_id, members[handoverCursor(aug)]);
});

test('draft preview chains through intermediate draft months and matches sequential generation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-chained-preview-'));
  await writeMinimalRotationWorkspace(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-07' });

  // 8、9 月均为草稿：预览 9 月必须衔接 8 月草稿的月末游标
  const draftSep = await services.describeMonth({ month: '2026-09' });
  assert.equal(draftSep.status, 'draft');
  assert.ok(draftSep.assignments.length > 0);

  // 依次正式生成 8、9 月后，9 月的真实排班必须与当初的草稿预览完全一致
  await services.generateSchedule({ month: '2026-08' });
  await services.generateSchedule({ month: '2026-09' });
  const realSep = await services.describeMonth({ month: '2026-09' });
  assert.deepEqual(realSep.assignments, draftSep.assignments);
});

test('deleteScheduleOutput resets rotation cache to zero when no archive remains', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-del-rotation-reset-'));
  await writeMinimalRotationWorkspace(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-07' });
  const rotationBefore = await readRotation(dir);
  assert.notEqual(rotationBefore['轮值'], 0);

  await services.deleteScheduleOutput({ month: '2026-07' });

  const rotation = await readRotation(dir);
  assert.equal(rotation['轮值'], 0);
});

test('deleteScheduleOutput cascades regeneration of future months from new rotation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-del-rotation-cascade-'));
  await writeMinimalRotationWorkspace(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-07' });
  await services.generateSchedule({ month: '2026-08' });
  await services.generateSchedule({ month: '2026-09' });

  const julyAssignments = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-07.csv'), 'utf8'));
  const expectedStartCursor = handoverCursor(julyAssignments);

  const result = await services.deleteScheduleOutput({ month: '2026-08' });
  assert.deepEqual(result.cascadedMonths, ['2026-09']);

  const regenAssignments = parseCsvToAssignments(
    await readFile(join(dir, 'exports', 'schedule-2026-09.csv'), 'utf8'),
  );
  const regenRuleAssignments = regenAssignments.filter((a) => a.rule_id === '轮值');
  const members = ['s1', 's2', 's3'];
  assert.equal(regenRuleAssignments[0].staff_id, members[expectedStartCursor]);

  const rotation = await readRotation(dir);
  assert.equal(rotation['轮值'], handoverCursor(regenAssignments));

  await assert.rejects(() => readFile(join(dir, 'exports', 'schedule-2026-08.csv'), 'utf8'));
});

test('regenerating the first month is idempotent and preview matches archive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-regen-idempotent-'));
  await writeMinimalRotationWorkspace(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-07' });
  const first = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-07.csv'), 'utf8'));
  const rotationAfterFirst = await readRotation(dir);

  // 重排同一个月：结果必须与首次生成完全一致，轮转缓存不能漂移
  await services.generateSchedule({ month: '2026-07' });
  const second = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-07.csv'), 'utf8'));
  assert.deepEqual(second, first);
  assert.equal((await readRotation(dir))['轮值'], rotationAfterFirst['轮值']);

  // 动态预览与已归档排班一致（预览 = 生成）
  const preview = await services.previewSchedule({ month: '2026-07', format: 'json' });
  assert.deepEqual(preview.assignments, first);
});



test('exportIcs exports the latest archived month filtered by staff name', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-ics-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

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
      '2026-05-01,friday,workday,"","大厅值班","大厅值班","rule-1","大厅A组","staff-001","张一"',
      '2026-05-02,friday,workday,"","大厅值班","大厅值班","rule-1","大厅A组","staff-002","李二"',
      '2026-05-02,friday,workday,"","早晚班","早晚班","rule-2","大厅A组","staff-002","李二"',
    ].join('\n') + '\n',
  );

  const result = await services.exportIcs({ staffName: '李二' });

  assert.equal(result.month, '2026-05');
  assert.equal(result.staffName, '李二');
  assert.equal(result.eventCount, 1); // 同一天多个班次合并为一个全天事件
  assert.equal(result.outPath, 'exports/schedule-2026-05-李二.ics');

  const ics = await readFile(join(dir, 'exports', 'schedule-2026-05-李二.ics'), 'utf8');
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /X-WR-CALNAME:2026-05 排班 - 李二/);
  assert.match(ics, /UID:2026-05-02-staff-002@easy-schedule/);
  assert.match(ics, /DTSTART;VALUE=DATE:20260502/);
  assert.match(ics, /DTEND;VALUE=DATE:20260503/);
  assert.equal(ics.includes('张一'), false);
});

test('exportIcs falls back to dynamic preview and reports helpful errors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-ics-fallback-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 没有任何归档且未指定月份
  await assert.rejects(() => services.exportIcs({}), /还没有已生成的排班文件/);

  // 指定月份但没有归档文件时退回动态预览
  const dynamic = await services.exportIcs({ month: '2026-08' });
  assert.equal(dynamic.month, '2026-08');
  assert.ok(dynamic.eventCount > 0);
  assert.equal(dynamic.outPath, 'exports/schedule-2026-08.ics');

  // 人员不存在时列出当月实际参与排班的人员
  await assert.rejects(() => services.exportIcs({ month: '2026-08', staffName: '不存在的人' }), /未找到人员「不存在的人」。当月参与排班的人员：/);
});

test('workspace feishu config is persisted per workspace', async () => {
  const dirA = await mkdtemp(join(tmpdir(), 'easy-schedule-feishu-wsa-'));
  const dirB = await mkdtemp(join(tmpdir(), 'easy-schedule-feishu-wsb-'));
  await initProject(dirA);
  await initProject(dirB);

  const servicesA = createScheduleServices({ workspace: dirA });
  const servicesB = createScheduleServices({ workspace: dirB });

  // 初始为空
  const initA = await servicesA.readFeishuConfig();
  assert.equal(initA.appId, undefined);
  assert.equal(initA.hasSecret, false);

  // 为 workspace A 保存配置
  await servicesA.updateFeishuConfig({ appId: 'cli_a111', appSecret: 'secret_a111' });
  const savedA = await servicesA.readFeishuConfig();
  assert.equal(savedA.appId, 'cli_a111');
  assert.equal(savedA.hasSecret, true);

  // workspace B 依然独立不受影响
  const savedB = await servicesB.readFeishuConfig();
  assert.equal(savedB.appId, undefined);
  assert.equal(savedB.hasSecret, false);

  // 更新 A 但保留原 Secret
  await servicesA.updateFeishuConfig({ appId: 'cli_a222' });
  const reloadedA = await servicesA.readFeishuConfig();
  assert.equal(reloadedA.appId, 'cli_a222');
  assert.equal(reloadedA.hasSecret, true);
});

test('services support template, slot, and rule lifecycle operations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-rules-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 1. 创建新模板（模板只是规则容器，不再有日期限定）
  const createdTpl = await services.upsertTemplate({
    name: '周末值班',
  });
  assert.equal(createdTpl.name, '周末值班');
  assert.ok(createdTpl.templateKey);

  let schedule = (await services.readSchedule()).schedule;
  assert.ok(schedule.templates[createdTpl.templateKey]);
  assert.deepEqual(Object.keys(schedule.templates[createdTpl.templateKey]).sort(), ['name', 'slots']);

  // 2. 在模板下创建班次
  const createdSlot = await services.upsertSlot({
    templateKey: createdTpl.templateKey,
    slotName: '白天班',
  });
  assert.equal(createdSlot.slotName, '白天班');

  schedule = (await services.readSchedule()).schedule;
  assert.equal(schedule.templates[createdTpl.templateKey].slots.length, 1);
  assert.equal(schedule.templates[createdTpl.templateKey].slots[0].name, '白天班');

  // 3. 在班次下创建规则
  await services.upsertRule({
    templateKey: createdTpl.templateKey,
    template: '周末值班',
    slot: '白天班',
    ruleId: '周末白天规则1',
    condition: 'saturday_rest_day',
    group: '大厅A组',
    count: 1,
  });

  schedule = (await services.readSchedule()).schedule;
  const slotRules = schedule.templates[createdTpl.templateKey].slots[0].rules;
  assert.equal(slotRules.length, 1);
  assert.equal(slotRules[0].id, '周末白天规则1');
  assert.equal(slotRules[0].group, '大厅A组');

  // 4. 编辑规则（改条件/人数/名称）：id 保持稳定，重命名走 name
  await services.upsertRule({
    templateKey: createdTpl.templateKey,
    template: '周末值班',
    slot: '白天班',
    originalRuleId: '周末白天规则1',
    name: '周末白班双人',
    condition: 'rest_day',
    group: '大厅A组',
    count: 2,
  });

  schedule = (await services.readSchedule()).schedule;
  const updatedSlotRules = schedule.templates[createdTpl.templateKey].slots[0].rules;
  assert.equal(updatedSlotRules.length, 1);
  assert.equal(updatedSlotRules[0].id, '周末白天规则1');
  assert.equal(updatedSlotRules[0].name, '周末白班双人');
  assert.equal(updatedSlotRules[0].count, 2);

  // 5. 重命名班次
  await services.upsertSlot({
    templateKey: createdTpl.templateKey,
    slotName: '全天班',
    originalSlotName: '白天班',
  });

  schedule = (await services.readSchedule()).schedule;
  assert.equal(schedule.templates[createdTpl.templateKey].slots[0].name, '全天班');
  assert.equal(schedule.templates[createdTpl.templateKey].slots[0].rules.length, 1);

  // 6. 删除规则
  await services.deleteRule({
    templateKey: createdTpl.templateKey,
    slot: '全天班',
    ruleId: '周末白天规则1',
  });

  schedule = (await services.readSchedule()).schedule;
  assert.equal(schedule.templates[createdTpl.templateKey].slots[0].rules.length, 0);

  // 7. 删除班次
  await services.deleteSlot({
    templateKey: createdTpl.templateKey,
    slotName: '全天班',
  });

  schedule = (await services.readSchedule()).schedule;
  assert.equal(schedule.templates[createdTpl.templateKey].slots.length, 0);

  // 8. 删除模板
  await services.deleteTemplate({
    templateKey: createdTpl.templateKey,
  });

  schedule = (await services.readSchedule()).schedule;
  assert.equal(schedule.templates[createdTpl.templateKey], undefined);
});

test('upsertRule and upsertTemplate round-trip structured conditions without data loss', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-condition-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 1. 模板：只是规则容器，不携带日期条件
  const tpl = await services.upsertTemplate({
    name: '综合值班',
  });
  let schedule = (await services.readSchedule()).schedule;
  assert.deepEqual(schedule.templates[tpl.templateKey], { name: '综合值班', slots: [] });

  // 2. 规则：结构化条件（多星期 + 排除标签）原样落盘
  await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '综合值班',
    slot: '综合值班',
    ruleId: '复杂条件规则',
    condition: {
      dayTypes: ['rest_day'],
      weekdays: ['saturday', 'sunday'],
      includeTags: [],
      excludeTags: ['spring_festival', 'national_day'],
    },
    group: '大厅A组',
    count: 1,
  });

  schedule = (await services.readSchedule()).schedule;
  const saved = schedule.templates[tpl.templateKey].slots[0].rules[0];
  assert.deepEqual(saved.when, {
    day_types: ['rest_day'],
    weekdays: ['saturday', 'sunday'],
    exclude_tags: ['spring_festival', 'national_day'],
  });

  // 3. 再次编辑保存同一条规则，条件不丢失（旧实现会把反推失败的条件抹成“不限”）
  await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '综合值班',
    slot: '综合值班',
    ruleId: '复杂条件规则',
    originalRuleId: '复杂条件规则',
    condition: {
      dayTypes: ['rest_day'],
      weekdays: ['saturday', 'sunday'],
      includeTags: [],
      excludeTags: ['spring_festival', 'national_day'],
    },
    group: '大厅A组',
    count: 2,
  });

  schedule = (await services.readSchedule()).schedule;
  const updated = schedule.templates[tpl.templateKey].slots[0].rules[0];
  assert.equal(updated.count, 2);
  assert.deepEqual(updated.when, {
    day_types: ['rest_day'],
    weekdays: ['saturday', 'sunday'],
    exclude_tags: ['spring_festival', 'national_day'],
  });

  // 4. 空条件 = 不限，不写 when
  await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '综合值班',
    slot: '综合值班',
    ruleId: '不限规则',
    condition: { dayTypes: [], weekdays: [], includeTags: [], excludeTags: [] },
    group: '大厅A组',
    count: 1,
  });
  schedule = (await services.readSchedule()).schedule;
  assert.equal(schedule.templates[tpl.templateKey].slots[0].rules[1].when, undefined);

  // 5. 预设 workday 现在显式限定工作日（旧实现是隐式“跟随模板”）
  await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '综合值班',
    slot: '综合值班',
    ruleId: '预设工作日规则',
    condition: 'workday',
    group: '大厅A组',
    count: 1,
  });
  schedule = (await services.readSchedule()).schedule;
  assert.deepEqual(schedule.templates[tpl.templateKey].slots[0].rules[2].when, { day_types: ['workday'] });
});

test('rule id auto-generation, uniqueness, and display name round-trip', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-ruleid-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const tpl = await services.upsertTemplate({ name: '值班' });

  // 1. 新建不指定 id：自动生成 rule-xxx 唯一 key，name 只是展示
  const first = await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '值班',
    slot: '值班',
    name: '大厅早班',
    condition: 'workday',
    group: '大厅A组',
    count: 1,
  });
  assert.match(first.ruleId, /^rule-[a-z0-9]{6,}$/i);
  assert.equal(first.name, '大厅早班');

  // 2. 再建一条同名规则：名称可重复，id 必须不同
  const second = await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '值班',
    slot: '值班',
    name: '大厅早班',
    condition: 'workday',
    group: '大厅B组',
    count: 1,
  });
  assert.notEqual(second.ruleId, first.ruleId);

  // 3. 显式指定与已有规则相同的 id：报错而不是静默覆盖
  await assert.rejects(
    services.upsertRule({
      templateKey: tpl.templateKey,
      template: '值班',
      slot: '值班',
      ruleId: first.ruleId,
      condition: 'workday',
      group: '大厅A组',
      count: 1,
    }),
    /already exists/,
  );

  // 4. 重命名不改 id：轮转游标等状态键保持稳定
  await services.upsertRule({
    templateKey: tpl.templateKey,
    template: '值班',
    slot: '值班',
    originalRuleId: first.ruleId,
    name: '大厅上午班',
    condition: 'workday',
    group: '大厅A组',
    count: 1,
  });
  const schedule = (await services.readSchedule()).schedule;
  const rules = schedule.templates[tpl.templateKey].slots[0].rules;
  assert.equal(rules.length, 2);
  assert.equal(rules[0].id, first.ruleId);
  assert.equal(rules[0].name, '大厅上午班');
  assert.deepEqual(rules[0].when, { day_types: ['workday'] });
  assert.equal(rules[1].name, '大厅早班');
});

test('exportBundle exports full workspace bundle with secret redaction and output files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-export-full-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-08' });

  const result = await services.exportBundle({
    scope: 'full',
    projectName: 'test-project',
  });

  assert.equal(result.bundle.version, '2.0.0');
  assert.equal(result.bundle.generator, 'easy-schedule');
  assert.equal(result.bundle.scope, 'full');
  assert.equal(result.bundle.projectName, 'test-project');
  assert.ok(result.bundle.schedule.staff);
  assert.ok(result.bundle.calendar);
  assert.ok(result.bundle.state);
  assert.ok(result.bundle.outputs && result.bundle.outputs.length > 0);
  assert.ok(result.suggestedFileName.includes('easy-schedule-test-project-bundle-'));
  assert.ok(result.summary.staffCount > 0);
  assert.ok(result.summary.ruleCount > 0);
  assert.equal(result.summary.hasCalendar, true);
  assert.equal(result.summary.hasState, true);
  assert.equal(result.summary.hasFeishu, false);

  // 导出的 json 为编码包装格式，不出现配置明文
  const wrapper = JSON.parse(result.json) as { _encoded: boolean; format: string; data: string };
  assert.equal(wrapper._encoded, true);
  assert.equal(wrapper.format, 'easy-schedule-bundle');
  assert.equal(typeof wrapper.data, 'string');
  const anyStaffName = Object.values(result.bundle.schedule.staff)[0]?.name ?? '';
  assert.ok(anyStaffName);
  assert.ok(!result.json.includes(anyStaffName), '导出文件不应包含人员姓名明文');

  // 编码文件可被 parseBundle 直接解析（解码端配对验证）
  const reparsed = services.parseBundle(result.json);
  assert.equal(reparsed.format, 'native');
  assert.equal(reparsed.projectName, 'test-project');
});

test('exportBundle supports template_only mode and excludes state and outputs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-export-template-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const result = await services.exportBundle({
    scope: 'template_only',
    includeStaff: false,
    projectName: 'my-template',
  });

  assert.equal(result.bundle.scope, 'template_only');
  assert.equal(result.bundle.state, undefined);
  assert.equal(result.bundle.outputs, undefined);
  assert.equal(Object.keys(result.bundle.schedule.staff).length, 0);
  assert.ok(result.suggestedFileName.includes('template'));
});

test('exportBundle encodes payload, carries feishu config, and importBundle restores it', async () => {
  const sourceDir = await mkdtemp(join(tmpdir(), 'easy-schedule-feishu-export-src-'));
  await initProject(sourceDir);
  const sourceServices = createScheduleServices({ workspace: sourceDir });
  await sourceServices.updateFeishuConfig({ appId: 'cli_aabc', appSecret: 'secret_xyz' });

  await mkdir(join(sourceDir, '.easy-schedule'), { recursive: true });
  await writeFile(
    join(sourceDir, '.easy-schedule', 'feishu-staff-map.json'),
    JSON.stringify({ mappings: { S1: { openId: 'ou_1', name: '张三', matchedAt: '2026-09-02T00:00:00.000Z' } } }),
  );
  await writeFile(
    join(sourceDir, '.easy-schedule', 'feishu-sync-state.json'),
    JSON.stringify({ calendars: { '早晚班': { calendarId: 'cal_1', name: '值班日历 - 早晚班' } }, months: {} }),
  );

  const exported = await sourceServices.exportBundle({ scope: 'full' });
  assert.equal(exported.summary.hasFeishu, true);
  assert.equal(exported.bundle.feishu?.appId, 'cli_aabc');
  assert.equal(exported.bundle.feishu?.appSecret, 'secret_xyz');
  assert.equal(exported.bundle.feishu?.staffMappings?.S1.openId, 'ou_1');
  assert.equal(exported.bundle.feishu?.syncState?.calendars?.['早晚班'].calendarId, 'cal_1');

  // 编码后的导出文件不泄露凭证与绑定明文
  const wrapper = JSON.parse(exported.json) as { _encoded: boolean; data: string };
  assert.equal(wrapper._encoded, true);
  assert.ok(!exported.json.includes('cli_aabc'));
  assert.ok(!exported.json.includes('secret_xyz'));
  assert.ok(!exported.json.includes('ou_1'));

  // parseBundle 可识别编码文件中的飞书配置
  const parsed = sourceServices.parseBundle(exported.json);
  assert.equal(parsed.hasFeishu, true);

  // includeFeishu=false 与 template_only 均不携带飞书配置
  const noFeishuExport = await sourceServices.exportBundle({ scope: 'full', includeFeishu: false });
  assert.equal(noFeishuExport.summary.hasFeishu, false);
  assert.equal(noFeishuExport.bundle.feishu, undefined);
  const templateExport = await sourceServices.exportBundle({ scope: 'template_only' });
  assert.equal(templateExport.summary.hasFeishu, false);
  assert.equal(templateExport.bundle.feishu, undefined);

  // 导入编码备份到新工作区，飞书配置完整还原
  const targetDir = await mkdtemp(join(tmpdir(), 'easy-schedule-feishu-export-dst-'));
  await initProject(targetDir);
  const targetServices = createScheduleServices({ workspace: targetDir });
  const importResult = await targetServices.importBundle({ bundleData: exported.json, createBackup: false });
  assert.equal(importResult.status, 'imported');
  assert.equal(importResult.summary.restoredFeishu, true);

  const restoredConfig = await targetServices.readFeishuConfig();
  assert.equal(restoredConfig.appId, 'cli_aabc');
  assert.equal(restoredConfig.hasSecret, true);
  const restoredStaffMap = JSON.parse(
    await readFile(join(targetDir, '.easy-schedule', 'feishu-staff-map.json'), 'utf8'),
  ) as { mappings: Record<string, { openId: string }> };
  assert.equal(restoredStaffMap.mappings.S1.openId, 'ou_1');
  const restoredSyncState = JSON.parse(
    await readFile(join(targetDir, '.easy-schedule', 'feishu-sync-state.json'), 'utf8'),
  ) as { calendars: Record<string, { calendarId: string }> };
  assert.equal(restoredSyncState.calendars['早晚班'].calendarId, 'cal_1');

  // restoreFeishu=false 时跳过飞书配置还原
  const targetDir2 = await mkdtemp(join(tmpdir(), 'easy-schedule-feishu-export-dst2-'));
  await initProject(targetDir2);
  const targetServices2 = createScheduleServices({ workspace: targetDir2 });
  const importResult2 = await targetServices2.importBundle({
    bundleData: exported.json,
    createBackup: false,
    restoreFeishu: false,
  });
  assert.equal(importResult2.summary.restoredFeishu, false);
  const skippedConfig = await targetServices2.readFeishuConfig();
  assert.equal(skippedConfig.appId, undefined);
  assert.equal(skippedConfig.hasSecret, false);
});

test('parseBundle correctly analyzes native bundle and legacy JSON formats', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-parse-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const exportResult = await services.exportBundle({ scope: 'full' });
  const parsedNative = services.parseBundle(exportResult.json);

  assert.equal(parsedNative.format, 'native');
  assert.equal(parsedNative.version, '2.0.0');
  assert.ok(parsedNative.staffCount > 0);
  assert.ok(parsedNative.groupCount > 0);

  const legacyData = {
    version: '2.0.0',
    staff: [
      { id: 'S1', name: '张三' },
      { id: 'S2', name: '李四' },
    ],
    groups: [
      { id: 'G1', name: '值班一组', members: ['S1', 'S2'] },
    ],
    templates: [
      {
        id: 'T1',
        name: '大厅值班',
        slots: [
          { name: '早班', rules: [{ id: 'R1', group: '值班一组', count: 1 }] },
        ],
      },
    ],
    holidays: { year: 2026 },
    rotationState: { R1: 0 },
    schedules: [{ month: '2026-05' }],
  };

  const parsedLegacy = services.parseBundle(legacyData);
  assert.equal(parsedLegacy.format, 'legacy_json');
  assert.equal(parsedLegacy.staffCount, 2);
  assert.equal(parsedLegacy.groupCount, 1);
  assert.equal(parsedLegacy.templateCount, 1);
  assert.equal(parsedLegacy.ruleCount, 1);
  assert.equal(parsedLegacy.calendarYear, 2026);
  assert.equal(parsedLegacy.hasState, true);
});

test('importBundle restores full workspace and creates safety backup on overwrite', async () => {
  const sourceDir = await mkdtemp(join(tmpdir(), 'easy-schedule-import-src-'));
  await initProject(sourceDir);
  const sourceServices = createScheduleServices({ workspace: sourceDir });
  await sourceServices.generateSchedule({ month: '2026-08' });
  const exported = await sourceServices.exportBundle({ scope: 'full' });

  const targetDir = await mkdtemp(join(tmpdir(), 'easy-schedule-import-target-'));
  await initProject(targetDir);
  const targetServices = createScheduleServices({ workspace: targetDir });

  const importResult = await targetServices.importBundle({
    bundleData: exported.bundle,
    createBackup: true,
    restoreState: true,
    restoreOutputs: true,
  });

  assert.equal(importResult.status, 'imported');
  assert.ok(importResult.backupPath);
  assert.ok(importResult.summary.staffCount > 0);
  assert.ok(importResult.summary.ruleCount > 0);
  assert.equal(importResult.summary.restoredState, true);
  assert.ok(importResult.summary.restoredOutputsCount > 0);

  const desc = await targetServices.describeMonth({ month: '2026-08' });
  assert.equal(desc.month, '2026-08');
  assert.ok(desc.assignments.length > 0);
});

test('importBundle can convert and import legacy external json format', async () => {
  const targetDir = await mkdtemp(join(tmpdir(), 'easy-schedule-import-legacy-'));
  const targetServices = createScheduleServices({ workspace: targetDir });

  const legacyData = {
    version: '2.0.0',
    staff: [
      { id: 'STAFF_A', name: '王五', status: 'active' },
      { id: 'STAFF_B', name: '赵六', status: 'inactive' },
    ],
    groups: [
      { id: 'GROUP_1', name: '前台组', members: ['STAFF_A'] },
    ],
    templates: [
      {
        id: 'tpl-1',
        name: '常规排班',
        slots: [
          { name: '值班', rules: [{ id: 'rule-1', group: '前台组', count: 1 }] },
        ],
      },
    ],
    holidays: { year: 2026 },
    rotationState: { 'rule-1': 1 },
  };

  const importResult = await targetServices.importBundle({
    bundleData: legacyData,
    createBackup: false,
  });

  assert.equal(importResult.status, 'imported');
  assert.equal(importResult.summary.staffCount, 2);
  assert.equal(importResult.summary.groupCount, 1);
  assert.equal(importResult.summary.ruleCount, 1);

  const staffList = await targetServices.listStaff();
  assert.equal(staffList.staff.length, 2);
  assert.equal(staffList.staff[0].name, '王五');
  assert.equal(staffList.staff[0].active, true);
  assert.equal(staffList.staff[1].name, '赵六');
  assert.equal(staffList.staff[1].active, false);
});

test('legacy import backfills missing rule ids so skipAndShift works on restored months', async () => {
  const targetDir = await mkdtemp(join(tmpdir(), 'easy-schedule-legacy-rule-backfill-'));
  const targetServices = createScheduleServices({ workspace: targetDir });

  // 旧版备份特征：明细（schedules）与规则（rules）都不记录 id
  const legacyData = {
    version: '2.0.0',
    staff: [
      { id: 'STAFF_A', name: '张三', status: 'active' },
      { id: 'STAFF_B', name: '李四', status: 'active' },
    ],
    groups: [
      { id: 'GROUP_1', name: '甲组', members: ['STAFF_A', 'STAFF_B'] },
      { id: 'GROUP_2', name: '乙组', members: ['STAFF_A'] },
    ],
    templates: [
      {
        id: 'tpl-1',
        name: '大厅值班',
        rules: [
          { dateFilter: { dayTypes: ['workday'] }, selectedGroups: ['GROUP_1'], staffConfig: { count: 1 } },
          { dateFilter: { dayTypes: ['restday'], weekdays: ['saturday'] }, selectedGroups: ['GROUP_2'], staffConfig: { count: 1 } },
        ],
      },
    ],
    holidays: { year: 2026 },
    schedules: [
      { date: '2026-08-03', month: '2026-08', staffId: 'STAFF_A', weekday: '周一', dayType: 'workday', templateId: 'tpl-1', shiftType: '大厅值班' },
      { date: '2026-08-01', month: '2026-08', staffId: 'STAFF_A', weekday: '周六', dayType: 'restday', templateId: 'tpl-1', shiftType: '大厅值班' },
      { date: '2026-08-04', month: '2026-08', staffId: 'STAFF_B', weekday: '周二', dayType: 'workday', templateId: 'tpl-1', shiftType: '大厅值班' },
    ],
  };

  const importResult = await targetServices.importBundle({ bundleData: legacyData, createBackup: false });
  assert.equal(importResult.status, 'imported');

  const csv = await readFile(join(targetDir, 'exports', 'schedule-2026-08.csv'), 'utf8');
  const assignments = parseCsvToAssignments(csv);
  assert.equal(assignments.length, 3);
  for (const a of assignments) {
    assert.ok(a.rule_id, `rule_id 应被反推回填（date=${a.date}）`);
    assert.ok(a.group, `group 应被反推回填（date=${a.date}）`);
  }

  // 日期条件 + 分组成员关系共同决定反推结果
  const workdayRow = assignments.find((a) => a.date === '2026-08-03')!;
  assert.equal(workdayRow.group, '甲组');
  const saturdayRow = assignments.find((a) => a.date === '2026-08-01')!;
  assert.equal(saturdayRow.group, '乙组');
  assert.notEqual(workdayRow.rule_id, saturdayRow.rule_id);

  // 反推出的规则在配置中真实存在，轮空操作不再报"未找到规则对应的分组"
  const skipResult = await targetServices.skipAndShift({
    month: '2026-08',
    date: '2026-08-03',
    slot: '大厅值班',
    staffId: 'STAFF_A',
  });
  assert.equal(skipResult.skippedStaffId, 'STAFF_A');
  assert.equal(skipResult.nextDutyDate, '2026-08-04');
});

test('parseBundle and importBundle successfully decode and convert legacy backup json', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-test-legacy-import-'));
  const services = createScheduleServices({ workspace: dir });

  // 1. Read the raw backup file
  const rawFilePath = join(process.cwd(), 'test/fixtures/legacy-backup-2026-05-26.json');
  const rawFileContent = await readFile(rawFilePath, 'utf8');

  // 2. Test parseBundle
  const summary = services.parseBundle(rawFileContent);
  assert.equal(summary.format, 'legacy_json');
  assert.equal(summary.staffCount, 16);
  assert.equal(summary.groupCount, 6);
  assert.equal(summary.templateCount, 3);
  assert.equal(summary.ruleCount, 8);
  assert.equal(summary.calendarYear, 2026);
  assert.equal(summary.hasState, true);
  assert.equal(summary.outputCount, 10);
  assert.equal(summary.scheduleRecordsCount, 916);
  assert.deepEqual(summary.months, [
    '2026-01',
    '2026-02',
    '2026-03',
    '2026-04',
    '2026-05',
    '2026-06',
    '2026-07',
    '2026-08',
    '2026-09',
    '2026-10',
  ]);

  // 3. Test importBundle into new workspace
  const importResult = await services.importBundle({
    bundleData: rawFileContent,
    targetWorkspace: dir,
    createBackup: false,
    restoreState: true,
    restoreOutputs: true,
  });

  assert.equal(importResult.status, 'imported');
  assert.equal(importResult.summary.staffCount, 16);
  assert.equal(importResult.summary.groupCount, 6);
  assert.equal(importResult.summary.templateCount, 3);
  assert.equal(importResult.summary.ruleCount, 8);
  assert.equal(importResult.summary.calendarYear, 2026);
  assert.equal(importResult.summary.restoredState, true);
  assert.equal(importResult.summary.restoredOutputsCount, 10);

  // 4. Verify generated workspace files
  const readSchedule = await services.readSchedule();
  assert.equal(Object.keys(readSchedule.schedule.staff).length, 16);
  assert.equal(readSchedule.schedule.staff['STAFF_5e750037-752b-48c1-81f6-9dcdad41ba44'].active, false);
  assert.equal(readSchedule.schedule.staff['STAFF_9e87b529-b0ff-4b83-8411-95e7bd5b055f'].name, '张一');
  assert.equal(Object.keys(readSchedule.schedule.groups).length, 6);
  assert.ok(readSchedule.schedule.groups['全员甲组']);
  assert.ok(readSchedule.schedule.groups['男组']);
  assert.ok(readSchedule.schedule.groups['女组']);
  assert.ok(readSchedule.schedule.templates['lobby_duty']);
  assert.ok(readSchedule.schedule.templates['holiday_duty']);
  assert.ok(readSchedule.schedule.templates['morning_evening']);

  const readCalendar = await services.readCalendar();
  assert.equal(readCalendar.calendar.year, 2026);
  assert.equal(readCalendar.calendar.dates['2026-01-01'].day_type, 'holiday');
  assert.deepEqual(readCalendar.calendar.dates['2026-01-01'].tags, ['new_year']);
  assert.equal(readCalendar.calendar.dates['2026-01-04'].day_type, 'workday');
  assert.deepEqual(readCalendar.calendar.dates['2026-01-04'].tags, ['adjusted_workday']);

  // 5. Verify outputs list
  const outputs = await services.listScheduleOutputs();
  assert.equal(outputs.schedules.length, 10);
  assert.ok(outputs.schedules.some((o) => o.month === '2026-01'));
  assert.ok(outputs.schedules.some((o) => o.month === '2026-10'));

  // 6. Test generate next month schedule (e.g. 2026-11) based on restored state
  const novPreview = await services.previewSchedule({ month: '2026-11' });
  assert.ok(novPreview.assignments.length > 0);
  assert.ok(novPreview.content.length > 0);
});

test('syncHolidayCalendar fetches and updates calendar.yml with statistics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-sync-holidays-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 同步指定年份节假日（使用 holiday-cn 格式 mock sourceUrl）
  const sourcePayload = {
    year: 2026,
    days: [
      { name: '元旦', date: '2026-01-01', isOffDay: true },
      { name: '春节', date: '2026-02-14', isOffDay: false },
      { name: '春节', date: '2026-02-15', isOffDay: true },
      { name: '清明节', date: '2026-04-05', isOffDay: true },
    ],
  };
  const sourceUrl = `data:application/json;utf-8,${encodeURIComponent(JSON.stringify(sourcePayload))}`;

  const result = await services.syncHolidayCalendar({
    year: 2026,
    sourceUrl,
  });

  assert.equal(result.year, 2026);
  assert.equal(result.holidayDaysCount, 3);
  assert.equal(result.adjustedWorkdaysCount, 1);
  assert.equal(result.provider, 'custom');

  const readResult = await services.readCalendar();
  assert.equal(readResult.calendar.year, 2026);
  assert.equal(readResult.calendar.dates['2026-01-01'].day_type, 'holiday');
  assert.deepEqual(readResult.calendar.dates['2026-01-01'].tags, ['new_year']);
  assert.equal(readResult.calendar.dates['2026-02-14'].day_type, 'workday');
  assert.deepEqual(readResult.calendar.dates['2026-02-14'].tags, ['adjusted_workday', 'spring_festival']);
});

test('importHolidayCalendar parses and writes calendar from content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-import-holidays-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const rawJson = JSON.stringify({
    year: 2026,
    days: [
      { name: '元旦', date: '2026-01-01', isOffDay: true },
      { name: '国庆节', date: '2026-10-01', isOffDay: true },
      { name: '国庆节', date: '2026-10-10', isOffDay: false },
    ],
  });

  const result = await services.importHolidayCalendar({
    content: rawJson,
    sourceName: '2026-offline.json',
  });

  assert.equal(result.year, 2026);
  assert.equal(result.holidayDaysCount, 2);
  assert.equal(result.adjustedWorkdaysCount, 1);
  assert.equal(result.sourceName, '2026-offline.json');

  const cal = await services.readCalendar();
  assert.equal(cal.calendar.dates['2026-10-01'].day_type, 'holiday');
  assert.equal(cal.calendar.dates['2026-10-10'].day_type, 'workday');
  assert.deepEqual(cal.calendar.dates['2026-10-10'].tags, ['adjusted_workday', 'national_day']);
});

test('getBuiltinHolidayYears returns all supported offline years', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-years-'));
  const services = createScheduleServices({ workspace: dir });

  const res = await services.getBuiltinHolidayYears();
  assert.ok(res.years.includes(2024));
  assert.ok(res.years.includes(2025));
  assert.ok(res.years.includes(2026));
  assert.equal(res.years.includes(2027), false);
});

test('previewHolidayCalendar for unpublished far-future year throws friendly error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-future-year-'));
  const services = createScheduleServices({ workspace: dir });
  // 国务院不会提前两年发布安排，任何时刻「当前年份 + 2」都必然尚未发布，测试不会随时间失效
  const unpublishedYear = new Date().getFullYear() + 2;

  await assert.rejects(
    () => services.previewHolidayCalendar({ year: unpublishedYear }),
    (err: Error) => {
      assert.match(err.message, new RegExp(`国务院办公厅尚未发布 ${unpublishedYear} 年中国法定节假日及调休安排`));
      return true;
    },
  );
});

test('previewHolidayCalendar returns diff and does not modify disk files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-preview-diff-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  const rawJson = JSON.stringify({
    year: 2027,
    days: [
      { name: '元旦', date: '2027-01-01', isOffDay: true },
      { name: '春节', date: '2027-02-06', isOffDay: true },
    ],
  });

  const preview = await services.previewHolidayCalendar({
    content: rawJson,
    sourceName: '2027-draft.json',
  });

  assert.equal(preview.year, 2027);
  assert.equal(preview.holidayDaysCount, 2);
  assert.equal(preview.diff.isYearChanged, true);
  assert.equal(preview.diff.newYear, 2027);
  assert.ok(preview.diff.addedDates.includes('2027-01-01'));

  // 验证磁盘上的 calendar.yml 依然是 2026 年未被修改
  const cal = await services.readCalendar();
  assert.equal(cal.calendar.year, 2026);
});

test('syncHolidayCalendar and importHolidayCalendar automatically creates .bak safety backup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-backup-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 第一次同步产生 backup
  const result = await services.syncHolidayCalendar({
    year: 2026,
    provider: 'builtin',
  });

  assert.ok(result.backupPath);
  assert.match(result.backupPath, /calendar\.yml\.bak$/);

  // 验证 backup 文件确实存在
  const bakContent = await readFile(result.backupPath, 'utf8');
  assert.match(bakContent, /year: 2026/);
});








test('calendar correction heals generated months that treated adjusted workdays as holidays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-heal-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  // 模拟旧数据：2026-09-20（周日）本应因中秋调休补班，却按节假日排了假期值班
  await services.upsertCalendarDate({ date: '2026-09-20', dayType: 'holiday', tags: ['mid_autumn'] });
  await services.generateSchedule({ month: '2026-09' });

  const csvPath = join(dir, 'exports', 'schedule-2026-09.csv');
  const staleRows = parseCsvToAssignments(await readFile(csvPath, 'utf8')).filter((a) => a.date === '2026-09-20');
  assert.ok(staleRows.some((a) => a.template === '假期值班'), 'stale setup should schedule holiday duty on 09-20');
  assert.ok(staleRows.every((a) => a.day_type === 'holiday'));

  // 订正日历：9-20 为调休补班的工作日 → 已生成月份应自动重排
  const upserted = await services.upsertCalendarDate({ date: '2026-09-20', dayType: 'workday', tags: ['adjusted_workday'] });
  assert.ok(upserted.healedMonths?.includes('2026-09'), 'corrected date should heal affected months');

  const healedRows = parseCsvToAssignments(await readFile(csvPath, 'utf8')).filter((a) => a.date === '2026-09-20');
  assert.ok(healedRows.length > 0);
  assert.ok(healedRows.every((a) => a.day_type === 'workday' && a.template !== '假期值班'));
  assert.ok(healedRows.some((a) => a.template === '早晚班'));

  const described = await services.describeMonth({ month: '2026-09' });
  assert.deepEqual(described.staleDates ?? [], []);

  // 重排可撤销：历史快照已记录
  const snapshots = JSON.parse(await readFile(join(dir, '.easy-schedule', 'history', '2026-09.json'), 'utf8'));
  assert.ok(snapshots.some((snap: { description: string }) => snap.description.includes('自动重排 2026-09')));
});

test('archived stale months are reported via staleDates instead of being rewritten', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-services-stale-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.upsertCalendarDate({ date: '2026-09-20', dayType: 'workday', tags: ['adjusted_workday'] });
  await services.generateSchedule({ month: '2026-09' });
  await services.setMonthArchived({ month: '2026-09', archived: true });

  // 归档后日历再把 9-20 改成节假日：已归档月份保持只读，仅报告不一致
  const upserted = await services.upsertCalendarDate({ date: '2026-09-20', dayType: 'holiday', tags: ['mid_autumn'] });
  assert.equal(upserted.healedMonths, undefined);

  const described = await services.describeMonth({ month: '2026-09' });
  assert.deepEqual(described.staleDates ?? [], ['2026-09-20']);
  assert.equal(described.isArchived, true);

  const rows = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-09.csv'), 'utf8'));
  assert.ok(rows.filter((a) => a.date === '2026-09-20').every((a) => a.day_type === 'workday'), 'archived rows must stay untouched');
});

test('skipAndShift self-heals legacy rows with missing rule references before shifting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-legacy-repair-'));
  await initProject(dir);
  const services = createScheduleServices({ workspace: dir });

  await services.generateSchedule({ month: '2026-08' });
  await services.generateSchedule({ month: '2026-09' });

  // 模拟旧版备份导入产物：明细不带 rule_id / group，轮空顺延曾报"未找到规则 对应的分组"
  for (const month of ['2026-08', '2026-09']) {
    const csvPath = join(dir, 'exports', `schedule-${month}.csv`);
    const rows = parseCsvToAssignments(await readFile(csvPath, 'utf8')).map((a) => ({ ...a, rule_id: '', group: '' }));
    await writeFile(csvPath, toCsv(rows));
  }

  const before = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-08.csv'), 'utf8'));
  const target = before.find((a) => a.date === '2026-08-09');
  assert.ok(target, '2026-08-09（周日）应有假期值班记录');

  const result = await services.skipAndShift({
    month: '2026-08',
    date: '2026-08-09',
    slot: target.slot,
    staffId: target.staff_id,
  });
  assert.equal(result.skippedStaffId, target.staff_id);
  assert.equal(result.nextDutyDate, '2026-08-16');

  // 所有明细的规则引用被回填，且级联后的未来月份不产生重复行
  for (const month of ['2026-08', '2026-09']) {
    const rows = parseCsvToAssignments(await readFile(join(dir, 'exports', `schedule-${month}.csv`), 'utf8'));
    assert.ok(rows.every((a) => a.rule_id && a.group), `${month} 所有明细应回填规则引用`);
    const seen = new Set<string>();
    for (const a of rows) {
      const key = `${a.date}|${a.slot}|${a.rule_id}`;
      assert.ok(!seen.has(key), `${month} 不应产生重复排班：${key}`);
      seen.add(key);
    }
  }

  // 被轮空的 8/9 记录按预期顺延到下一周日
  const augustAfter = parseCsvToAssignments(await readFile(join(dir, 'exports', 'schedule-2026-08.csv'), 'utf8'));
  assert.ok(!augustAfter.some((a) => a.date === '2026-08-09'));
  const shifted = augustAfter.find((a) => a.date === '2026-08-16' && a.slot === target.slot);
  assert.ok(shifted);

  // 修复动作留有可撤销快照
  const snapshots = JSON.parse(await readFile(join(dir, '.easy-schedule', 'history', '2026-08.json'), 'utf8'));
  assert.ok(snapshots.some((snap: { description: string }) => snap.description.includes('修复 2026-08')));
});
