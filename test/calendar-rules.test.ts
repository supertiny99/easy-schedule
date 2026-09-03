import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfigBundle, validateScheduleConfig } from '../src/core/config.js';
import { expandMonthDays } from '../src/core/calendar.js';
import { matchRulesForDay } from '../src/core/rules.js';
import type { DayContext, ScheduleConfig } from '../src/core/types.js';

test('未显式配置日期按星期推断为工作日或休息日', async () => {
  const { calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  const days = expandMonthDays('2026-08', calendar);
  assert.equal(days.find((day) => day.date === '2026-08-03')?.day_type, 'workday');
  assert.equal(days.find((day) => day.date === '2026-08-02')?.day_type, 'rest_day');
});

test('显式节假日覆盖默认星期推断', async () => {
  const { calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  const days = expandMonthDays('2026-08', calendar);
  const holiday = days.find((day) => day.date === '2026-08-15');

  assert.equal(holiday?.weekday, 'saturday');
  assert.equal(holiday?.day_type, 'holiday');
  assert.deepEqual(holiday?.tags, ['ordinary_holiday']);
});

test('规则匹配工作日大厅值班和早晚班，并保持声明顺序', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  const workday = expandMonthDays('2026-08', calendar).find((day) => day.date === '2026-08-03');
  assert.ok(workday);

  const matches = matchRulesForDay(schedule, workday);

  assert.deepEqual(
    matches.map((match) => match.rule.id),
    ['lobby-c', 'lobby-d', 'lobby-e', 'morning-evening-workday'],
  );
});

test('普通节假日匹配 exclude_tags 规则，不匹配重大节日规则', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  const holiday = expandMonthDays('2026-08', calendar).find((day) => day.date === '2026-08-15');
  assert.ok(holiday);

  const matches = matchRulesForDay(schedule, holiday);
  assert.deepEqual(matches.map((match) => match.rule.id), ['holiday-normal']);
});

test('国庆或春节标签匹配 include_tags 规则', async () => {
  const { schedule, calendar } = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-10',
  });

  const nationalDay = expandMonthDays('2026-10', calendar).find((day) => day.date === '2026-10-01');
  assert.ok(nationalDay);

  const matches = matchRulesForDay(schedule, nationalDay);
  assert.deepEqual(matches.map((match) => match.rule.id), ['holiday-major']);
});

test('weekdays 数组条件命中任意列出星期', async () => {
  const schedule = {
    staff: {},
    groups: {},
    templates: {
      weekend: {
        name: '周末值班',
        slots: [
          {
            name: '周末值班',
            rules: [{ id: 'weekend-rule', when: { weekdays: ['saturday', 'sunday'] }, group: 'g', count: 1, strategy: 'rotation' }],
          },
        ],
      },
    },
  } as unknown as ScheduleConfig;

  const saturday: DayContext = { date: '2026-08-01', weekday: 'saturday', day_type: 'rest_day', tags: [] };
  const monday: DayContext = { date: '2026-08-03', weekday: 'monday', day_type: 'workday', tags: [] };

  assert.deepEqual(matchRulesForDay(schedule, saturday).map((m) => m.rule.id), ['weekend-rule']);
  assert.deepEqual(matchRulesForDay(schedule, monday), []);
});

test('旧格式 weekday 单值与 rest_day/holiday 布尔仍然兼容匹配', async () => {
  const schedule = {
    staff: {},
    groups: {},
    templates: {
      legacy: {
        name: '旧格式',
        slots: [
          {
            name: '旧格式',
            rules: [
              { id: 'legacy-saturday', when: { rest_day: true, weekday: 'saturday' }, group: 'g', count: 1, strategy: 'rotation' },
              { id: 'legacy-holiday', when: { holiday: true }, group: 'g', count: 1, strategy: 'rotation' },
            ],
          },
        ],
      },
    },
  } as unknown as ScheduleConfig;

  const saturday: DayContext = { date: '2026-08-01', weekday: 'saturday', day_type: 'rest_day', tags: [] };
  const holiday: DayContext = { date: '2026-10-01', weekday: 'thursday', day_type: 'holiday', tags: ['national_day'] };
  const monday: DayContext = { date: '2026-08-03', weekday: 'monday', day_type: 'workday', tags: [] };

  assert.deepEqual(matchRulesForDay(schedule, saturday).map((m) => m.rule.id), ['legacy-saturday']);
  assert.deepEqual(matchRulesForDay(schedule, holiday).map((m) => m.rule.id), ['legacy-holiday']);
  assert.deepEqual(matchRulesForDay(schedule, monday), []);
});

test('加载时自愈迁移：模板 applies 折叠进规则，旧格式条件归一化', async () => {
  const legacy = {
    staff: { s1: { name: '甲' } },
    groups: { g: { members: ['s1'] } },
    templates: {
      lobby_duty: {
        name: '大厅值班',
        applies: { day_types: ['workday'] },
        slots: [
          {
            name: '大厅值班',
            rules: [
              { id: '男组·工作日', group: 'g', count: 1, strategy: 'rotation' },
              { id: '已有条件规则', when: { weekdays: ['saturday'] }, group: 'g', count: 1, strategy: 'rotation' },
            ],
          },
        ],
      },
      holiday_duty: {
        name: '假期值班',
        slots: [
          {
            name: '假期值班',
            rules: [
              { id: '周六休息日', when: { rest_day: true, weekday: 'saturday' }, group: 'g', count: 1, strategy: 'rotation' },
            ],
          },
        ],
      },
    },
  };

  const schedule = validateScheduleConfig(legacy);

  // 模板 applies 摘除
  for (const template of Object.values(schedule.templates)) {
    assert.equal('applies' in template, false);
  }

  // 无 when 的规则继承模板条件；已有 when 的规则取交集（工作日 ∩ 周六 = 矛盾，永不生效）
  const lobby = schedule.templates.lobby_duty.slots[0].rules;
  assert.deepEqual(lobby[0].when, { day_types: ['workday'] });
  assert.deepEqual(lobby[1].when, { day_types: ['workday'], weekdays: ['saturday'] });

  // 旧布尔/单星期归一化为新格式
  const holidayRule = schedule.templates.holiday_duty.slots[0].rules[0];
  assert.deepEqual(holidayRule.when, { day_types: ['rest_day'], weekdays: ['saturday'] });

  // 匹配语义不变
  const workday: DayContext = { date: '2026-08-03', weekday: 'monday', day_type: 'workday', tags: [] };
  const saturday: DayContext = { date: '2026-08-01', weekday: 'saturday', day_type: 'rest_day', tags: [] };
  assert.deepEqual(
    matchRulesForDay(schedule, workday).map((m) => m.rule.id),
    ['男组·工作日'],
  );
  assert.deepEqual(
    matchRulesForDay(schedule, saturday).map((m) => m.rule.id),
    ['周六休息日'],
  );
});
