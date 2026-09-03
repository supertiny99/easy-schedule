import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignmentsToBitableRecords,
  generateBitableIdempotencyKey,
  groupsToBitableRecords,
  rulesToBitableRecords,
  staffToBitableRecords,
  toDayTypeZh,
  toWeekdayZh,
} from '../src/core/feishu-bitable.js';
import type { ScheduleAssignment } from '../src/core/types.js';

function mockAssignment(overrides: Partial<ScheduleAssignment> = {}): ScheduleAssignment {
  return {
    date: '2026-09-01',
    weekday: 'tuesday',
    day_type: 'workday',
    tags: [],
    template: '日常值班',
    slot: '早班',
    rule_id: 'rule-1',
    group: '一组',
    staff_id: 'staff-001',
    staff_name: '张三',
    ...overrides,
  };
}

test('toWeekdayZh and toDayTypeZh return correct Chinese labels', () => {
  assert.equal(toWeekdayZh('monday'), '星期一');
  assert.equal(toWeekdayZh('sunday'), '星期日');
  assert.equal(toDayTypeZh('workday'), '工作日');
  assert.equal(toDayTypeZh('holiday'), '节假日');
  assert.equal(toDayTypeZh('rest_day'), '休息日');
});

test('generateBitableIdempotencyKey generates stable deterministic hash', () => {
  const item = mockAssignment();
  const key1 = generateBitableIdempotencyKey('ws1', '2026-09', item);
  const key2 = generateBitableIdempotencyKey('ws1', '2026-09', item);
  assert.equal(key1, key2);
  assert.equal(key1.length, 24);

  const itemDiff = mockAssignment({ staff_id: 'staff-002' });
  const key3 = generateBitableIdempotencyKey('ws1', '2026-09', itemDiff);
  assert.notEqual(key1, key3);
});

test('assignmentsToBitableRecords converts assignments to Bitable payloads with staff mapping', () => {
  const list = [
    mockAssignment({ staff_id: 's1', staff_name: '张三', slot: '早班' }),
    mockAssignment({ staff_id: 's2', staff_name: '李四', slot: '晚班' }),
  ];

  const records = assignmentsToBitableRecords(list, {
    month: '2026-09',
    staffMap: {
      s1: { openId: 'ou_zhangsan', name: '张三' },
    },
  });

  assert.equal(records.length, 2);

  const r1 = records[0].fields;
  assert.equal(r1['月份'], '2026-09');
  assert.equal(r1['星期'], '星期二');
  assert.equal(r1['日期类型'], '工作日');
  assert.equal(r1['排班模板'], '日常值班');
  assert.equal(r1['班次'], '早班');
  assert.equal(r1['所属分组'], '一组');
  assert.equal(r1['人员姓名'], '张三');
  assert.equal(r1['人员工号'], 's1');
  assert.deepEqual(r1['值班人员'], [{ id: 'ou_zhangsan' }]);
  assert.ok(typeof r1['唯一标识'] === 'string');
  assert.ok(typeof r1['日期'] === 'number');

  const r2 = records[1].fields;
  assert.equal(r2['人员姓名'], '李四');
  assert.equal(r2['值班人员'], undefined);
});

test('staffToBitableRecords converts staff list and rotation stats', () => {
  const schedule = {
    staff: {
      s1: { name: '张三', active: true },
      s2: { name: '李四', active: false },
    },
    groups: {
      '一组': { members: ['s1', 's2'] },
      '二组': { members: ['s1'] },
    },
    templates: {},
  };
  const state = {
    rotation: { s1: 5, s2: 2 },
  };
  const staffMap = {
    s1: { openId: 'ou_s1', name: '张三' },
  };

  const records = staffToBitableRecords(schedule, state, staffMap);
  assert.equal(records.length, 2);

  const r1 = records[0].fields;
  assert.equal(r1['员工工号'], 's1');
  assert.equal(r1['员工姓名'], '张三');
  assert.equal(r1['在职状态'], '正常排班');
  assert.equal(r1['所属分组'], '一组、二组');
  assert.equal(r1['累计值班次数'], 5);
  assert.deepEqual(r1['飞书账号'], [{ id: 'ou_s1' }]);

  const r2 = records[1].fields;
  assert.equal(r2['员工工号'], 's2');
  assert.equal(r2['在职状态'], '暂停排班');
  assert.equal(r2['所属分组'], '一组');
  assert.equal(r2['累计值班次数'], 2);
  assert.equal(r2['飞书账号'], undefined);
});

test('groupsToBitableRecords and rulesToBitableRecords convert configuration correctly', () => {
  const schedule = {
    staff: {
      s1: { name: '张三' },
      s2: { name: '李四' },
    },
    groups: {
      '一组': { members: ['s1', 's2'] },
    },
    templates: {
      '日常值班': {
        name: '日常值班',
        slots: [
          {
            name: '早班',
            rules: [
              {
                id: 'rule-workday',
                group: '一组',
                count: 1,
                strategy: 'rotation',
                when: { day_types: ['workday'] },
              },
            ],
          },
        ],
      },
    },
  };
  const state = {
    rotation: { 'rule-workday': 1 },
  };

  const groupRecords = groupsToBitableRecords(schedule);
  assert.equal(groupRecords.length, 1);
  assert.equal(groupRecords[0].fields['分组名称'], '一组');
  assert.equal(groupRecords[0].fields['成员人数'], 2);
  assert.equal(groupRecords[0].fields['成员顺序名单'], '1. 张三\n2. 李四');
  assert.equal(groupRecords[0].fields['关联模板'], '日常值班');

  const ruleRecords = rulesToBitableRecords(schedule, state);
  assert.equal(ruleRecords.length, 1);
  assert.equal(ruleRecords[0].fields['规则标识'], '日常值班|早班|rule-workday');
  assert.equal(ruleRecords[0].fields['排班模板'], '日常值班');
  assert.equal(ruleRecords[0].fields['班次时段'], '早班');
  assert.equal(ruleRecords[0].fields['生效条件'], '工作日');
  assert.equal(ruleRecords[0].fields['每班所需人数'], 1);
  assert.equal(ruleRecords[0].fields['轮转策略'], '顺序轮转');
  assert.equal(ruleRecords[0].fields['当前轮转游标'], 1);
  assert.equal(ruleRecords[0].fields['下一位轮转人员'], '李四');
});
