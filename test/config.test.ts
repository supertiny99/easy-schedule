import test from 'node:test';
import assert from 'node:assert/strict';
import { validateScheduleConfig, validateCalendarConfig, loadConfigBundle } from '../src/core/config.js';

test('读取并校验有效配置', async () => {
  const bundle = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });

  assert.deepEqual(bundle.schedule.groups['group-a'].members.slice(0, 2), ['staff-008', 'staff-010']);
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

test('校验规则 id、count、strategy 和 weekday', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/invalid-rule.schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: '2026-08',
    }),
    /rule id|count|strategy|weekday/,
  );
});

test('校验 month 格式并在跨年份时自动适配目标年份日历', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: 'invalid-month',
    }),
    /month must use YYYY-MM format/,
  );

  // 跨年份时自动适配目标年份日历
  const bundle2027 = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2027-08',
  });
  assert.equal(bundle2027.calendar.year, 2027);

  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/schedule.yml',
      calendarPath: 'test/fixtures/invalid-calendar.yml',
      month: '2026-08',
    }),
    /calendar date 2027-01-01 must match declared year 2026/,
  );
});

test('校验规则 id 全局唯一', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/duplicate-rule-id.schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: '2026-08',
    }),
    /duplicate rule id duplicated-rule/,
  );
});

test('校验分组成员不能重复', async () => {
  await assert.rejects(
    () => loadConfigBundle({
      configPath: 'test/fixtures/duplicate-member.schedule.yml',
      calendarPath: 'test/fixtures/calendar.yml',
      month: '2026-08',
    }),
    /group group-a contains duplicate staff staff-001/,
  );
});

test('停用人员可以留在分组中，但规则按活跃人数校验', async () => {
  const bundle = await loadConfigBundle({
    configPath: 'test/fixtures/schedule.yml',
    calendarPath: 'test/fixtures/calendar.yml',
    month: '2026-08',
  });
  bundle.schedule.staff['staff-011'].active = false;

  assert.doesNotThrow(() => validateScheduleConfig(bundle.schedule));

  bundle.schedule.staff['staff-013'].active = false;
  bundle.schedule.staff['staff-004'].active = false;
  bundle.schedule.staff['staff-006'].active = false;

  assert.throws(
    () => validateScheduleConfig(bundle.schedule),
    /rule lobby-c requires 1 active staff from group-c/,
  );
});

test('validateCalendarConfig 宽容处理 null 或空 dates 并默认转换为对象', () => {
  const parsed1 = validateCalendarConfig({
    year: 2027,
    dates: null,
  });
  assert.equal(parsed1.year, 2027);
  assert.deepEqual(parsed1.dates, {});

  const parsed2 = validateCalendarConfig({
    year: 2027,
  });
  assert.equal(parsed2.year, 2027);
  assert.deepEqual(parsed2.dates, {});
});

