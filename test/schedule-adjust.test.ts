import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createScheduleServices, DEFAULT_CONFIG_PATH, DEFAULT_CALENDAR_PATH, DEFAULT_STATE_PATH } from '../src/services/schedule-services.js';
import { renderCalendarYaml } from '../src/core/holidays.js';
import { readState } from '../src/core/state.js';
import { writeTextFileAtomic } from '../src/core/schedule-store.js';

const sampleScheduleYaml = `
staff:
  staff_1: { name: '张三' }
  staff_2: { name: '李四' }
  staff_3: { name: '王五' }
  staff_4: { name: '赵六' }

groups:
  holiday_group:
    members:
      - staff_1
      - staff_2
      - staff_3
      - staff_4

templates:
  holiday_duty:
    name: '节假日值班'
    slots:
      - name: '值班'
        rules:
          - id: 'rule_holiday'
            when:
              day_types:
                - rest_day
                - holiday
            group: 'holiday_group'
            count: 1
            strategy: 'rotation'
`;

test('排班生命周期状态流转与轮空顺延、撤销与归档保护', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-adjust-test-'));
  const services = createScheduleServices({ workspace: dir });

  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // 1. 初始化配置与日历 (2026 年 10 月)
  await writeTextFileAtomic(join(dir, DEFAULT_CONFIG_PATH), sampleScheduleYaml);
  const calendarContent = renderCalendarYaml({
    year: 2026,
    dates: {
      '2026-10-01': { day_type: 'holiday', tags: ['国庆节'] },
      '2026-10-02': { day_type: 'holiday', tags: ['国庆节'] },
      '2026-10-03': { day_type: 'holiday', tags: ['国庆节'] },
      '2026-10-04': { day_type: 'rest_day', tags: [] },
      '2026-10-05': { day_type: 'rest_day', tags: [] },
      '2026-10-06': { day_type: 'rest_day', tags: [] },
      '2026-10-07': { day_type: 'rest_day', tags: [] },
    },
  });
  await writeTextFileAtomic(join(dir, DEFAULT_CALENDAR_PATH), calendarContent);

  // 阶段 1：未生成前，describeMonth 应返回 draft
  const draftMonth = await services.describeMonth({ month: '2026-10' });
  assert.equal(draftMonth.status, 'draft');
  assert.equal(draftMonth.isScheduled, false);
  assert.equal(draftMonth.isArchived, false);

  // 阶段 2：正式生成排班
  const genResult = await services.generateSchedule({ month: '2026-10' });
  assert.ok(genResult.outPath);

  // 生成后，describeMonth 应返回 scheduled（已排班，可维护）
  const scheduledMonth = await services.describeMonth({ month: '2026-10' });
  assert.equal(scheduledMonth.status, 'scheduled');
  assert.equal(scheduledMonth.isScheduled, true);
  assert.equal(scheduledMonth.isArchived, false);

  // 验证初始排班顺序：10-01 (张三/staff_1), 10-02 (李四/staff_2), 10-03 (王五/staff_3), 10-04 (赵六/staff_4), 10-05 (张三/staff_1)...
  const oct1 = scheduledMonth.assignments.find((a) => a.date === '2026-10-01');
  const oct2 = scheduledMonth.assignments.find((a) => a.date === '2026-10-02');
  const oct3 = scheduledMonth.assignments.find((a) => a.date === '2026-10-03');
  const oct4 = scheduledMonth.assignments.find((a) => a.date === '2026-10-04');
  assert.equal(oct1?.staff_name, '张三');
  assert.equal(oct2?.staff_name, '李四');
  assert.equal(oct3?.staff_name, '王五');
  assert.equal(oct4?.staff_name, '赵六');

  // 测试 1：该天该人轮空并自动顺延（skipAndShift）
  // 场景：10-02 李四因假期未值班（轮空），李四自动顺延至下一个值班日 10-03，王五顺延至 10-04，后续全部顺延
  const skipResult = await services.skipAndShift({
    month: '2026-10',
    date: '2026-10-02',
    slot: '值班',
    staffId: 'staff_2',
  });
  assert.equal(skipResult.skippedStaffName, '李四');
  assert.equal(skipResult.nextDutyDate, '2026-10-03');

  const afterSkip = await services.describeMonth({ month: '2026-10' });
  // 10-01 保持张三
  assert.equal(afterSkip.assignments.find((a) => a.date === '2026-10-01')?.staff_name, '张三');
  // 10-02 轮空，无排班记录
  assert.equal(afterSkip.assignments.find((a) => a.date === '2026-10-02'), undefined);
  // 10-03 自动由李四值班
  assert.equal(afterSkip.assignments.find((a) => a.date === '2026-10-03')?.staff_name, '李四');
  // 10-04 顺延由王五值班
  assert.equal(afterSkip.assignments.find((a) => a.date === '2026-10-04')?.staff_name, '王五');
  // 10-05 顺延由赵六值班
  assert.equal(afterSkip.assignments.find((a) => a.date === '2026-10-05')?.staff_name, '赵六');
  // 10-06 顺延由张三值班
  assert.equal(afterSkip.assignments.find((a) => a.date === '2026-10-06')?.staff_name, '张三');

  // 验证轮转游标已同步更新至 state.json
  const state = await readState(join(dir, DEFAULT_STATE_PATH));
  assert.ok(typeof state.rotation['rule_holiday'] === 'number');

  // 测试 2：撤销（Undo）轮空操作
  const undoSkipResult = await services.undoSchedule({ month: '2026-10' });
  assert.ok(undoSkipResult.restoredDescription.includes('轮空顺延'));
  const afterUndoSkip = await services.describeMonth({ month: '2026-10' });
  // 10-02 李四恢复
  assert.equal(afterUndoSkip.assignments.find((a) => a.date === '2026-10-02')?.staff_name, '李四');
  // 10-03 王五恢复
  assert.equal(afterUndoSkip.assignments.find((a) => a.date === '2026-10-03')?.staff_name, '王五');

  // 没有更多历史时撤销报错
  await assert.rejects(
    () => services.undoSchedule({ month: '2026-10' }),
    /没有可撤销的操作步骤/,
  );

  // 测试 3：归档封存与锁定保护
  await services.setMonthArchived({ month: '2026-10', archived: true });
  const archivedMonth = await services.describeMonth({ month: '2026-10' });
  assert.equal(archivedMonth.status, 'archived');
  assert.equal(archivedMonth.isArchived, true);
  assert.equal(archivedMonth.isScheduled, true);

  // 归档后尝试轮空应报错拦截
  await assert.rejects(
    async () => {
      await services.skipAndShift({
        month: '2026-10',
        date: '2026-10-01',
        slot: '值班',
        staffId: 'staff_1',
      });
    },
    { message: /已归档锁定/ },
  );

  // 解除归档后恢复可编辑
  await services.setMonthArchived({ month: '2026-10', archived: false });
  const unarchivedMonth = await services.describeMonth({ month: '2026-10' });
  assert.equal(unarchivedMonth.status, 'scheduled');
  assert.equal(unarchivedMonth.isScheduled, true);
  assert.equal(unarchivedMonth.isArchived, false);

  // 测试 4：重新生成当前月排班时自动清空后续月份排班（级联一致性保证）
  // 6.1 生成 2026-11 排班
  await services.generateSchedule({ month: '2026-11' });
  const novBefore = await services.describeMonth({ month: '2026-11' });
  assert.equal(novBefore.isScheduled, true);

  // 6.2 重新生成 2026-10 排班
  const regenOct = await services.generateSchedule({ month: '2026-10' });
  assert.deepEqual(regenOct.cleanedFutureMonths, ['2026-11']);

  // 6.3 验证 2026-11 已被清空重置为草稿态
  const novAfter = await services.describeMonth({ month: '2026-11' });
  assert.equal(novAfter.isScheduled, false);
  assert.equal(novAfter.status, 'draft');
});

test('多规则并存时按规则独立轮转与轮空顺延（互不干扰）', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-multi-rule-test-'));
  const services = createScheduleServices({ workspace: dir });

  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const multiRuleYaml = `
staff:
  staff_a1: { name: 'A1' }
  staff_a2: { name: 'A2' }
  staff_a3: { name: 'A3' }
  staff_b1: { name: 'B1' }
  staff_b2: { name: 'B2' }
  staff_b3: { name: 'B3' }

groups:
  group_a:
    members:
      - staff_a1
      - staff_a2
      - staff_a3
  group_b:
    members:
      - staff_b1
      - staff_b2
      - staff_b3

templates:
  combined_template:
    name: '综合排班'
    slots:
      - name: '主值班'
        rules:
          - id: 'rule_a'
            group: 'group_a'
            count: 1
            strategy: 'rotation'
          - id: 'rule_b'
            group: 'group_b'
            count: 1
            strategy: 'rotation'
`;

  await writeTextFileAtomic(join(dir, DEFAULT_CONFIG_PATH), multiRuleYaml);
  const calendarContent = renderCalendarYaml({
    year: 2026,
    dates: {
      '2026-10-01': { day_type: 'holiday', tags: ['国庆节'] },
      '2026-10-02': { day_type: 'holiday', tags: ['国庆节'] },
      '2026-10-03': { day_type: 'holiday', tags: ['国庆节'] },
      '2026-10-04': { day_type: 'rest_day', tags: [] },
      '2026-10-05': { day_type: 'rest_day', tags: [] },
    },
  });
  await writeTextFileAtomic(join(dir, DEFAULT_CALENDAR_PATH), calendarContent);

  // 1. 生成初始排班
  await services.generateSchedule({ month: '2026-10' });
  const initialMonth = await services.describeMonth({ month: '2026-10' });

  // 初始验证：
  // 10-01: rule_a -> A1, rule_b -> B1
  // 10-02: rule_a -> A2, rule_b -> B2
  // 10-03: rule_a -> A3, rule_b -> B3
  // 10-04: rule_a -> A1, rule_b -> B1
  const getAssignment = (date: string, ruleId: string) =>
    initialMonth.assignments.find((a) => a.date === date && a.rule_id === ruleId);

  assert.equal(getAssignment('2026-10-01', 'rule_a')?.staff_name, 'A1');
  assert.equal(getAssignment('2026-10-01', 'rule_b')?.staff_name, 'B1');
  assert.equal(getAssignment('2026-10-02', 'rule_a')?.staff_name, 'A2');
  assert.equal(getAssignment('2026-10-02', 'rule_b')?.staff_name, 'B2');
  assert.equal(getAssignment('2026-10-03', 'rule_a')?.staff_name, 'A3');
  assert.equal(getAssignment('2026-10-03', 'rule_b')?.staff_name, 'B3');
  assert.equal(getAssignment('2026-10-04', 'rule_a')?.staff_name, 'A1');
  assert.equal(getAssignment('2026-10-04', 'rule_b')?.staff_name, 'B1');

  // 2. 在 10-02 针对 rule_a 进行轮空顺延（A2 轮空）
  const skipResult = await services.skipAndShift({
    month: '2026-10',
    date: '2026-10-02',
    slot: '主值班',
    ruleId: 'rule_a',
    staffId: 'staff_a2',
  });
  assert.equal(skipResult.skippedStaffName, 'A2');
  assert.equal(skipResult.nextDutyDate, '2026-10-03');

  const afterSkip = await services.describeMonth({ month: '2026-10' });
  const getAfter = (date: string, ruleId: string) =>
    afterSkip.assignments.find((a) => a.date === date && a.rule_id === ruleId);

  // 验证 10-01：两条规则均保持 A1, B1
  assert.equal(getAfter('2026-10-01', 'rule_a')?.staff_name, 'A1');
  assert.equal(getAfter('2026-10-01', 'rule_b')?.staff_name, 'B1');

  // 验证 10-02：rule_a 被轮空（无记录），而 rule_b 依然正常由 B2 值班（不受影响）
  assert.equal(getAfter('2026-10-02', 'rule_a'), undefined);
  assert.equal(getAfter('2026-10-02', 'rule_b')?.staff_name, 'B2');

  // 验证 10-03：rule_a 顺延由 A2 值班；rule_b 正常推进由 B3 值班
  assert.equal(getAfter('2026-10-03', 'rule_a')?.staff_name, 'A2');
  assert.equal(getAfter('2026-10-03', 'rule_b')?.staff_name, 'B3');

  // 验证 10-04：rule_a 顺延由 A3 值班；rule_b 正常推进由 B1 值班
  assert.equal(getAfter('2026-10-04', 'rule_a')?.staff_name, 'A3');
  assert.equal(getAfter('2026-10-04', 'rule_b')?.staff_name, 'B1');

  // 验证 10-05：rule_a 顺延由 A1 值班；rule_b 正常推进由 B2 值班
  assert.equal(getAfter('2026-10-05', 'rule_a')?.staff_name, 'A1');
  assert.equal(getAfter('2026-10-05', 'rule_b')?.staff_name, 'B2');
});

test('跨月排班自动基于上月最后值班人员接力，上月轮空顺延后下月自动感知', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-cross-month-test-'));
  const services = createScheduleServices({ workspace: dir });

  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const configYaml = `
staff:
  staff_1: { name: '张三' }
  staff_2: { name: '李四' }
  staff_3: { name: '王五' }
  staff_4: { name: '赵六' }

groups:
  main_group:
    members:
      - staff_1
      - staff_2
      - staff_3
      - staff_4

templates:
  duty_template:
    name: '常规值班'
    slots:
      - name: '值班'
        rules:
          - id: 'rule_duty'
            group: 'main_group'
            count: 1
            strategy: 'rotation'
`;

  await writeTextFileAtomic(join(dir, DEFAULT_CONFIG_PATH), configYaml);

  // 创建 2026 年 8月和9月日历（每个月前3天）
  const calendarContent = renderCalendarYaml({
    year: 2026,
    dates: {
      '2026-08-01': { day_type: 'workday', tags: [] },
      '2026-08-02': { day_type: 'workday', tags: [] },
      '2026-08-03': { day_type: 'workday', tags: [] },
      '2026-09-01': { day_type: 'workday', tags: [] },
      '2026-09-02': { day_type: 'workday', tags: [] },
    },
  });
  await writeTextFileAtomic(join(dir, DEFAULT_CALENDAR_PATH), calendarContent);

  // 1. 生成 8 月排班：
  // 08-01: 张三 (staff_1)
  // 08-02: 李四 (staff_2)
  // 08-03: 王五 (staff_3) -> 8月末最后值班人为王五
  await services.generateSchedule({ month: '2026-08' });

  // 2. 预览/生成 9 月排班：
  // 9月1日应该自动接棒王五的下一位 -> 赵六 (staff_4)！
  // 9月2日应该由 张三 (staff_1) 值班！
  const sepDraft1 = await services.describeMonth({ month: '2026-09' });
  assert.equal(sepDraft1.assignments.find((a) => a.date === '2026-09-01')?.staff_name, '赵六');
  assert.equal(sepDraft1.assignments.find((a) => a.date === '2026-09-02')?.staff_name, '张三');

  // 3. 此时回到 8 月份，在 08-02 对 李四 执行“轮空并顺延”：
  // 8月实际结果变为：
  // 08-01: 张三
  // 08-02: 轮空无排班
  // 08-03: 李四 (顺延值班) -> 此时8月末最后值班人变成了李四！
  await services.skipAndShift({
    month: '2026-08',
    date: '2026-08-02',
    slot: '值班',
    ruleId: 'rule_duty',
    staffId: 'staff_2',
  });

  // 4. 再次查看 9 月排班（即使 9 月排班文件在 8 月轮空前已被正式生成，也会被级联自动重排更新）：
  const sepDraft2 = await services.describeMonth({ month: '2026-09' });
  assert.equal(sepDraft2.assignments.find((a) => a.date === '2026-09-01')?.staff_name, '王五');
  assert.equal(sepDraft2.assignments.find((a) => a.date === '2026-09-02')?.staff_name, '赵六');

  // 5. 正式生成 9 月排班后，再次在 8 月轮空 08-01 的张三
  await services.generateSchedule({ month: '2026-09' });
  await services.skipAndShift({
    month: '2026-08',
    date: '2026-08-01',
    slot: '值班',
    ruleId: 'rule_duty',
    staffId: 'staff_1',
  });

  // 8月结果：08-01 轮空，08-02 张三，08-03 李四 -> 8月末最后值班人为李四！
  // 9月文件 schedule-2026-09.csv 应被自动级联更新：
  const sepAfterCascade = await services.describeMonth({ month: '2026-09' });
  assert.equal(sepAfterCascade.isScheduled, true);
  assert.equal(sepAfterCascade.assignments.find((a) => a.date === '2026-09-01')?.staff_name, '王五');
  assert.equal(sepAfterCascade.assignments.find((a) => a.date === '2026-09-02')?.staff_name, '赵六');
});

test('单规则轮空顺延级联未来月份时，其他规则（如节假日值班）100%保持不变且允许一人同天两班', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-precise-cascade-test-'));
  const services = createScheduleServices({ workspace: dir });

  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const configYaml = `
staff:
  staff_1: { name: '张一' }
  staff_2: { name: '李二' }
  staff_3: { name: '王三' }
  staff_4: { name: '赵四' }

groups:
  group_rest:
    members:
      - staff_1
      - staff_2
      - staff_3
      - staff_4
  group_holiday:
    members:
      - staff_3
      - staff_4
      - staff_1
      - staff_2

templates:
  rest_duty:
    name: '休息日值班'
    slots:
      - name: '休息日'
        rules:
          - id: 'rule_rest'
            when:
              rest_day: true
            group: 'group_rest'
            count: 1
            strategy: 'rotation'
  holiday_duty:
    name: '节假日值班'
    slots:
      - name: '节假日'
        rules:
          - id: 'rule_holiday'
            when:
              holiday: true
            group: 'group_holiday'
            count: 1
            strategy: 'rotation'
`;

  await writeTextFileAtomic(join(dir, DEFAULT_CONFIG_PATH), configYaml);

  // 8月：8-01(rest), 8-02(rest), 8-03(workday)
  // 9月：9-01(rest), 9-02(rest)
  // 10月：10-01(holiday), 10-02(holiday), 10-03(rest)
  const calendarContent = renderCalendarYaml({
    year: 2026,
    dates: {
      '2026-08-01': { day_type: 'rest_day', tags: [] },
      '2026-08-02': { day_type: 'rest_day', tags: [] },
      '2026-08-03': { day_type: 'workday', tags: [] },
      '2026-09-01': { day_type: 'rest_day', tags: [] },
      '2026-09-02': { day_type: 'rest_day', tags: [] },
      '2026-10-01': { day_type: 'holiday', tags: ['national_day'] },
      '2026-10-02': { day_type: 'holiday', tags: ['national_day'] },
      '2026-10-03': { day_type: 'rest_day', tags: [] },
    },
  });
  await writeTextFileAtomic(join(dir, DEFAULT_CALENDAR_PATH), calendarContent);

  // 先生成 8, 9, 10 月排班
  await services.generateSchedule({ month: '2026-08' });
  await services.generateSchedule({ month: '2026-09' });
  await services.generateSchedule({ month: '2026-10' });

  // 检查 10 月初始状态：
  // 10-01 holiday: staff_3 (王三)
  // 10-02 holiday: staff_4 (赵四)
  // 10-03 rest: 8月用了staff_1, staff_2; 9月用了staff_3, staff_4; 10-03 rest接棒 staff_1 (张一)
  const octBefore = await services.describeMonth({ month: '2026-10' });
  assert.equal(octBefore.assignments.find((a) => a.date === '2026-10-01')?.staff_name, '王三');
  assert.equal(octBefore.assignments.find((a) => a.date === '2026-10-02')?.staff_name, '赵四');
  assert.equal(octBefore.assignments.find((a) => a.date === '2026-10-03')?.staff_name, '张一');

  // 在 8 月对 8-01 (休息日值班，原张一) 执行“轮空并顺延”
  // 8月结果：8-01 轮空，8-02 张一
  // 9月级联结果：9-01 李二，9-02 王三
  // 10月级联结果：
  // 10-01 holiday 应 100% 保持 王三
  // 10-02 holiday 应 100% 保持 赵四
  // 10-03 rest 应顺延为 赵四
  await services.skipAndShift({
    month: '2026-08',
    date: '2026-08-01',
    slot: '休息日',
    ruleId: 'rule_rest',
    staffId: 'staff_1',
  });

  const octAfter = await services.describeMonth({ month: '2026-10' });
  // 节假日完全不受 8 月休息日顺延影响！
  assert.equal(octAfter.assignments.find((a) => a.date === '2026-10-01')?.staff_name, '王三');
  assert.equal(octAfter.assignments.find((a) => a.date === '2026-10-02')?.staff_name, '赵四');
  // 休息日值班顺延为 赵四！
  assert.equal(octAfter.assignments.find((a) => a.date === '2026-10-03')?.staff_name, '赵四');
});




