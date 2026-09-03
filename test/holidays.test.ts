import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChineseHolidayCalendar,
  buildFromHolidayCnData,
  buildFromTimorData,
  diffHolidayCalendars,
  fetchChineseHolidayCalendar,
  fetchChineseHolidayCalendarWithMeta,
  parseHolidayContent,
  renderCalendarYaml,
} from '../src/core/holidays.js';

test('把 chinese-holidays 数据转换成 calendar 配置', () => {
  const calendar = buildChineseHolidayCalendar(2026, [
    {
      name: '春节',
      range: ['2026-02-14'],
      type: 'workingday',
    },
    {
      name: '春节',
      range: ['2026-02-15', '2026-02-17'],
      type: 'holiday',
    },
    {
      name: '国庆节',
      range: ['2026-10-01', '2026-10-02'],
      type: 'holiday',
    },
  ]);

  assert.deepEqual(calendar, {
    year: 2026,
    dates: {
      '2026-02-14': {
        day_type: 'workday',
        tags: ['adjusted_workday', 'spring_festival'],
      },
      '2026-02-15': {
        day_type: 'holiday',
        tags: ['spring_festival'],
      },
      '2026-02-16': {
        day_type: 'holiday',
        tags: ['spring_festival'],
      },
      '2026-02-17': {
        day_type: 'holiday',
        tags: ['spring_festival'],
      },
      '2026-10-01': {
        day_type: 'holiday',
        tags: ['national_day'],
      },
      '2026-10-02': {
        day_type: 'holiday',
        tags: ['national_day'],
      },
    },
  });
});

test('把 holiday-cn 数据正确转换成 calendar 配置', () => {
  const calendar = buildFromHolidayCnData(2026, {
    year: 2026,
    days: [
      { name: '元旦', date: '2026-01-01', isOffDay: true },
      { name: '春节', date: '2026-02-14', isOffDay: false },
      { name: '春节', date: '2026-02-15', isOffDay: true },
    ],
  });

  assert.deepEqual(calendar, {
    year: 2026,
    dates: {
      '2026-01-01': {
        day_type: 'holiday',
        tags: ['new_year'],
      },
      '2026-02-14': {
        day_type: 'workday',
        tags: ['adjusted_workday', 'spring_festival'],
      },
      '2026-02-15': {
        day_type: 'holiday',
        tags: ['spring_festival'],
      },
    },
  });
});

test('把 timor 节假日数据正确转换成 calendar 配置', () => {
  const calendar = buildFromTimorData(2026, {
    code: 0,
    holiday: {
      '01-01': { name: '元旦', holiday: true, date: '2026-01-01' },
      '02-14': { name: '春节调休', holiday: false, date: '2026-02-14' },
    },
  });

  assert.deepEqual(calendar, {
    year: 2026,
    dates: {
      '2026-01-01': {
        day_type: 'holiday',
        tags: ['new_year'],
      },
      '2026-02-14': {
        day_type: 'workday',
        tags: ['adjusted_workday', 'spring_festival'],
      },
    },
  });
});

test('渲染成项目可直接使用的 calendar.yml', () => {
  const yaml = renderCalendarYaml({
    year: 2026,
    dates: {
      '2026-02-14': {
        day_type: 'workday',
        tags: ['adjusted_workday', 'spring_festival'],
      },
    },
  });

  assert.match(yaml, /# 2026 年中国节假日候选日历/);
  assert.match(yaml, /year: 2026/);
  assert.match(yaml, /"2026-02-14":/);
  assert.match(yaml, /day_type: workday/);
  assert.match(yaml, /tags: \[adjusted_workday, spring_festival\]/);
});

test('按年份获取并转换节假日数据并返回统计元数据', async () => {
  const requestedUrls: string[] = [];
  const fetchImpl = async (url: string) => {
    requestedUrls.push(url);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          year: 2026,
          days: [
            { name: '元旦', date: '2026-01-01', isOffDay: true },
            { name: '春节', date: '2026-02-14', isOffDay: false },
          ],
        };
      },
    };
  };

  const result = await fetchChineseHolidayCalendarWithMeta(2026, { fetchImpl });

  assert.deepEqual(requestedUrls, ['https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/2026.json']);
  assert.equal(result.holidayDaysCount, 1);
  assert.equal(result.adjustedWorkdaysCount, 1);
  assert.equal(result.provider, 'holiday-cn (jsDelivr CDN)');
  assert.deepEqual(result.calendar.dates['2026-01-01'], {
    day_type: 'holiday',
    tags: ['new_year'],
  });
});

test('首选源失败时自动降级到备选源', async () => {
  const requestedUrls: string[] = [];
  const fetchImpl = async (url: string) => {
    requestedUrls.push(url);
    if (url.includes('jsdelivr')) {
      throw new Error('Connection reset');
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          year: 2026,
          days: [{ name: '元旦', date: '2026-01-01', isOffDay: true }],
        };
      },
    };
  };

  const result = await fetchChineseHolidayCalendarWithMeta(2026, { fetchImpl });

  assert.equal(result.provider, 'holiday-cn (GitHub Raw)');
  assert.ok(requestedUrls.some((u) => u.includes('jsdelivr')));
  assert.ok(requestedUrls.some((u) => u.includes('raw.githubusercontent.com')));
});

test('节假日数据源全部失败时返回综合可读错误', async () => {
  const fetchImpl = async () => {
    throw new Error('connect ETIMEDOUT');
  };

  // 年份 2099 无内置离线库时应抛出错误
  await assert.rejects(
    () => fetchChineseHolidayCalendar(2099, { fetchImpl }),
    /国务院办公厅尚未发布 2099 年中国法定节假日及调休安排/,
  );
});

test('支持从内置离线数据库直接加载节假日', async () => {
  const result = await fetchChineseHolidayCalendarWithMeta(2026, { provider: 'builtin' });
  assert.equal(result.provider, '内置离线数据库');
  assert.equal(result.calendar.year, 2026);
  assert.ok(result.holidayDaysCount > 0);
  assert.ok(result.adjustedWorkdaysCount > 0);
  assert.deepEqual(result.calendar.dates['2026-01-01'], {
    day_type: 'holiday',
    tags: ['new_year'],
  });
});

test('parseHolidayContent 支持解析标准 YAML calendar.yml 内容', () => {
  const yamlContent = `
year: 2026
dates:
  "2026-01-01":
    day_type: holiday
    tags: [new_year]
  "2026-01-04":
    day_type: workday
    tags: [adjusted_workday]
`;
  const calendar = parseHolidayContent(yamlContent);
  assert.equal(calendar.year, 2026);
  assert.equal(calendar.dates['2026-01-01'].day_type, 'holiday');
  assert.equal(calendar.dates['2026-01-04'].day_type, 'workday');
});

test('parseHolidayContent 支持解析 holiday-cn JSON 内容', () => {
  const jsonContent = JSON.stringify({
    year: 2026,
    days: [
      { name: '元旦', date: '2026-01-01', isOffDay: true },
      { name: '元旦', date: '2026-01-04', isOffDay: false },
    ],
  });
  const calendar = parseHolidayContent(jsonContent);
  assert.equal(calendar.year, 2026);
  assert.equal(calendar.dates['2026-01-01'].day_type, 'holiday');
  assert.equal(calendar.dates['2026-01-04'].day_type, 'workday');
  assert.deepEqual(calendar.dates['2026-01-04'].tags, ['adjusted_workday', 'new_year']);
});

test('diffHolidayCalendars 正确比对新增、修改、移除与跨年份变更', () => {
  const oldCal = {
    year: 2026,
    dates: {
      '2026-01-01': { day_type: 'holiday' as const, tags: ['new_year'] },
      '2026-05-01': { day_type: 'holiday' as const, tags: ['labor_day'] },
      '2026-06-01': { day_type: 'holiday' as const, tags: ['custom_off'] },
    },
  };

  const newCal = {
    year: 2027,
    dates: {
      '2026-01-01': { day_type: 'holiday' as const, tags: ['new_year'] },
      '2026-05-01': { day_type: 'workday' as const, tags: ['adjusted_workday'] },
      '2027-01-01': { day_type: 'holiday' as const, tags: ['new_year'] },
    },
  };

  const diff = diffHolidayCalendars(oldCal, newCal);
  assert.equal(diff.isYearChanged, true);
  assert.equal(diff.oldYear, 2026);
  assert.equal(diff.newYear, 2027);

  assert.deepEqual(diff.addedDates, ['2027-01-01']);
  assert.deepEqual(diff.removedDates, ['2026-06-01']);
  assert.equal(diff.modifiedDates.length, 1);
  assert.equal(diff.modifiedDates[0].date, '2026-05-01');
  assert.equal(diff.modifiedDates[0].oldType, 'holiday');
  assert.equal(diff.modifiedDates[0].newType, 'workday');
  assert.equal(diff.totalChanges, 3);
});



