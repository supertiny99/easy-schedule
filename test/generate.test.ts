import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfigBundle } from '../src/core/config.js';
import { generateSchedule } from '../src/core/generate.js';
import { selectFromGroup } from '../src/core/rotation.js';
import type { RotationState } from '../src/core/types.js';

test('从游标位置轮转选人，并更新规则游标', () => {
  const state: RotationState = { rotation: { 'rule-a': 1 } };
  const result = selectFromGroup({
    date: '2026-08-03',
    ruleId: 'rule-a',
    groupId: 'group-a',
    members: ['staff-001', 'staff-002', 'staff-003'],
    count: 2,
    state,
  });

  assert.deepEqual(result.selectedStaffIds, ['staff-002', 'staff-003']);
  assert.equal(result.nextCursor, 0);
});

test('同一天不同规则允许安排同一人（早晚班与大厅值班同人）', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });
  schedule.groups['group-c'].members = ['staff-001', 'staff-011', 'staff-013', 'staff-004'];
  schedule.groups['group-d'].members = ['staff-002', 'staff-007', 'staff-010', 'staff-012'];
  schedule.groups['group-e'].members = ['staff-003', 'staff-008'];
  schedule.groups['group-a'].members = ['staff-001', 'staff-010', 'staff-011'];

  const result = generateSchedule({
    month: '2026-08',
    schedule,
    calendar,
    state: { rotation: {} },
  });

  const firstWorkdayAssignments = result.assignments.filter((assignment) => assignment.date === '2026-08-03');

  assert.deepEqual(
    firstWorkdayAssignments.map((assignment) => [assignment.rule_id, assignment.staff_id]),
    [
      ['lobby-c', 'staff-001'],
      ['lobby-d', 'staff-002'],
      ['lobby-e', 'staff-003'],
      ['morning-evening-workday', 'staff-001'],
    ],
  );
});

test('候选人不足时抛出包含日期、规则、分组和需要人数的错误', () => {
  assert.throws(
    () =>
      selectFromGroup({
        date: '2026-08-03',
        ruleId: 'rule-a',
        groupId: 'group-a',
        members: ['staff-001'],
        count: 1,
        unavailableStaffIds: new Set(['staff-001']),
        state: { rotation: { 'rule-a': 0 } },
      }),
    /2026-08-03 rule-a requires 1 staff from group-a/,
  );
});

test('生成示例月份排班并返回下一轮转状态', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  const result = generateSchedule({
    month: '2026-08',
    schedule,
    calendar,
    state: { rotation: {} },
  });

  const firstWorkdayAssignments = result.assignments.filter((assignment) => assignment.date === '2026-08-03');

  assert.deepEqual(
    firstWorkdayAssignments.map((assignment) => assignment.rule_id),
    ['lobby-c', 'lobby-d', 'lobby-e', 'morning-evening-workday'],
  );
  assert.deepEqual(
    firstWorkdayAssignments.map((assignment) => assignment.staff_id),
    ['staff-011', 'staff-007', 'staff-008', 'staff-008'],
  );
  assert.equal(result.nextState.rotation['lobby-c'], 1);
  assert.equal(result.nextState.rotation['morning-evening-workday'], 9);
});

test('生成结果包含可审核的排班解释', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  const result = generateSchedule({
    month: '2026-08',
    schedule,
    calendar,
    state: { rotation: { 'lobby-c': 1 } },
  });

  const explanation = result.explanations.find(
    (item) => item.date === '2026-08-03' && item.rule_id === 'lobby-c',
  );

  assert.ok(explanation);
  assert.equal(explanation.start_cursor, 1);
  assert.equal(explanation.next_cursor, 2);
  assert.deepEqual(explanation.selected_staff_ids, ['staff-013']);
  assert.deepEqual(explanation.skipped_staff_ids, []);
});

test('生成时跳过停用人员并保持游标推进', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });
  schedule.staff['staff-011'].active = false;

  const result = generateSchedule({
    month: '2026-08',
    schedule,
    calendar,
    state: { rotation: { 'lobby-c': 0 } },
  });

  const firstLobbyAssignment = result.assignments.find(
    (assignment) => assignment.date === '2026-08-03' && assignment.rule_id === 'lobby-c',
  );
  const explanation = result.explanations.find(
    (item) => item.date === '2026-08-03' && item.rule_id === 'lobby-c',
  );

  assert.equal(firstLobbyAssignment?.staff_id, 'staff-013');
  assert.equal(explanation?.start_cursor, 0);
  assert.equal(explanation?.next_cursor, 2);
  assert.deepEqual(explanation?.skipped_staff_ids, ['staff-011']);
});
