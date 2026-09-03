import test from 'node:test';
import assert from 'node:assert/strict';
import { assignmentsToFeishuEvents, matchStaffByFeishuName } from '../src/core/feishu.js';
import type { ScheduleAssignment } from '../src/core/types.js';

function assignment(overrides: Partial<ScheduleAssignment>): ScheduleAssignment {
  return {
    date: '2026-09-01',
    weekday: 'tuesday',
    day_type: 'workday',
    tags: [],
    template: '日常模板',
    slot: '早班',
    rule_id: 'rule-1',
    group: 'A组',
    staff_id: 'staff-001',
    staff_name: '张三',
    ...overrides,
  };
}

test('assignmentsToFeishuEvents merges each staff-day into a single duty event', () => {
  const events = assignmentsToFeishuEvents(
    [
      assignment({ slot: '早班' }),
      assignment({ slot: '晚班' }),
      assignment({ staff_id: 'staff-002', staff_name: '李四', slot: '早班' }),
      assignment({ date: '2026-09-02', slot: '早班' }),
    ],
    { month: '2026-09', scope: 'ws' },
  );

  // 3 个员工-天组合，每人每天只生成 1 条日程（不再拆上/下午两段）
  assert.equal(events.length, 3);
  assert.deepEqual(
    events.map((event) => `${event.date}|${event.staffName}`),
    ['2026-09-01|张三', '2026-09-01|李四', '2026-09-02|张三'],
  );
  assert.equal(events[0].summary, '日常模板');
  assert.ok(events[0].description.includes('值班人员：张三'));
  // 分段时段写入描述（2026-09 夏令时：上午 08:30-11:30，下午 14:00-17:30）
  assert.ok(events[0].description.includes('上午（08:30 - 11:30）'));
  assert.ok(events[0].description.includes('下午（14:00 - 17:30）'));
  assert.match(events[0].idempotencyKey, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test('assignmentsToFeishuEvents keeps prior-day 16:30 reminder for morning-evening template', () => {
  const summerEvents = assignmentsToFeishuEvents(
    [assignment({ template: '早晚班', date: '2026-08-10' })],
    { month: '2026-08', scope: 'ws' },
  );
  assert.equal(summerEvents.length, 1);
  // 合并为一条日程，提醒取首个班次规则：早班 08:00 开始，提前一天 16:30 提醒（930 分钟）
  assert.equal(summerEvents[0].reminderMinutes, 930);
  assert.ok(summerEvents[0].description.includes('早班（08:00 - 11:30）'));
  assert.ok(summerEvents[0].description.includes('晚班（15:30 - 18:00）'));

  const winterEvents = assignmentsToFeishuEvents(
    [assignment({ template: '早晚班', date: '2026-11-10' })],
    { month: '2026-11', scope: 'ws' },
  );
  assert.equal(winterEvents.length, 1);
  // 冬令时晚班 15:00 - 17:30，仍写入描述
  assert.ok(winterEvents[0].description.includes('晚班（15:00 - 17:30）'));
});

test('assignmentsToFeishuEvents keeps idempotency keys stable for identical input', () => {
  const input = [assignment(), assignment({ date: '2026-09-02', slot: '晚班' })];
  const first = assignmentsToFeishuEvents(input, { month: '2026-09', scope: 'ws' });
  const second = assignmentsToFeishuEvents(input, { month: '2026-09', scope: 'ws' });
  assert.equal(first[0].idempotencyKey, second[0].idempotencyKey);
  assert.equal(first[1].idempotencyKey, second[1].idempotencyKey);
});

test('matchStaffByFeishuName auto-matches unique names and reports ambiguous/missing', () => {
  const users = [
    { openId: 'ou_1', name: '张三' },
    { openId: 'ou_2', name: '李四' },
    { openId: 'ou_3', name: '李四' },
    { openId: 'ou_4', name: '王小明' },
  ];

  const result = matchStaffByFeishuName(
    [
      { staffId: 's1', staffName: '张三' },
      { staffId: 's2', staffName: '李四' },
      { staffId: 's3', staffName: '赵六' },
      { staffId: 's4', staffName: '小明' },
    ],
    users,
  );

  assert.equal(result.matched.s1.openId, 'ou_1');
  assert.equal(result.unmatched.length, 3);
  assert.deepEqual(
    result.unmatched.map((item) => `${item.staffId}:${item.reason}`),
    ['s2:ambiguous', 's3:not_found', 's4:not_found'],
  );
  assert.equal(result.unmatched[0].candidates.length, 2);
  // 未找到同名时给出包含关系的模糊候选
  assert.deepEqual(
    result.unmatched[2].candidates.map((user) => user.openId),
    ['ou_4'],
  );
});

test('FeishuClient successfully parses top-level tenant_access_token response', async () => {
  const { FeishuClient } = await import('../src/core/feishu-client.js');
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/open-apis/auth/v3/tenant_access_token/internal')) {
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          tenant_access_token: 't-test-token-12345',
          expire: 7200,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  const client = new FeishuClient({
    appId: 'cli_test_id',
    appSecret: 'test_secret',
    fetchImpl: mockFetch,
  });

  const token = await client.getTenantAccessToken();
  assert.equal(token, 't-test-token-12345');
});

test('FeishuClient returns friendly error when auth fails', async () => {
  const { FeishuClient } = await import('../src/core/feishu-client.js');
  const mockFetch: typeof fetch = async () => {
    return new Response(
      JSON.stringify({
        code: 10014,
        msg: 'app secret error',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const client = new FeishuClient({
    appId: 'cli_test_id',
    appSecret: 'wrong_secret',
    fetchImpl: mockFetch,
  });

  await assert.rejects(
    async () => client.getTenantAccessToken(),
    (err: Error) => err.message.includes('获取飞书 tenant_access_token 失败') && err.message.includes('app secret error'),
  );
});

test('FeishuClient.diagnose performs end-to-end check of credentials and directory', async () => {
  const { FeishuClient } = await import('../src/core/feishu-client.js');
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/open-apis/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ code: 0, msg: 'ok', tenant_access_token: 't-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/open-apis/contact/v3/scopes')) {
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: { authed_departments: ['0'], authed_users: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/open-apis/contact/v3/users/find_by_department')) {
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: { items: [{ open_id: 'ou_111', name: '张三' }, { open_id: 'ou_222', name: '李四' }] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/open-apis/calendar/v4/calendars/primary')) {
      return new Response(
        JSON.stringify({ code: 0, msg: 'ok', data: { calendars: [{ calendar_id: 'cal_primary' }] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data: {} }), { status: 200 });
  };

  const client = new FeishuClient({ appId: 'cli_123', appSecret: 'sec_123', fetchImpl: mockFetch });
  const result = await client.diagnose();

  assert.equal(result.ok, true);
  assert.equal(result.usersFound, 2);
  assert.equal(result.steps.length, 4);
  assert.ok(result.steps.every((s) => s.status === 'ok'));
});

test('syncFeishuCalendar succeeds even if some staff are not matched to Feishu', async () => {
  const { createScheduleServices } = await import('../src/services/schedule-services.js');
  const { initProject } = await import('../src/core/init.js');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-feishu-partial-'));
  await initProject(dir);

  const createdCalendars: Array<{ summary: string; permissions?: string }> = [];
  const createdEvents: Array<{ calendarId: string; summary: string }> = [];
  const attendees: Array<{ calendarId: string; eventId: string; openId: string }> = [];

  const mockClient = {
    getTenantAccessToken: async () => 'mock-token',
    listUsers: async () => [{ openId: 'ou_matched_1', name: '张一' }],
    createCalendar: async (summary: string, _desc?: string, permissions?: string) => {
      createdCalendars.push({ summary, permissions });
      return `cal_${summary}`;
    },
    deleteCalendar: async () => {},
    createEvent: async (input: { calendarId: string; summary: string }) => {
      createdEvents.push({ calendarId: input.calendarId, summary: input.summary });
      return `event_${createdEvents.length}`;
    },
    deleteEvent: async () => {},
    addAttendee: async (calendarId: string, eventId: string, openId: string) => {
      attendees.push({ calendarId, eventId, openId });
    },
  };

  const services = createScheduleServices({
    workspace: dir,
    feishu: {
      getCredentials: async () => ({ appId: 'test_app', appSecret: 'test_secret' }),
      createClient: () => mockClient as any,
    },
  });

  // 先生成 2026-08 月份排班（有张一、李二等多人，包含大厅值班和早晚班两个模板）
  await services.generateSchedule({ month: '2026-08' });

  // 执行飞书同步
  const result = await services.syncFeishuCalendar({ month: '2026-08' });

  // 1. 同步不被阻断，状态为 synced
  assert.equal(result.status, 'synced');
  // 2. 承载日历按模板分别创建，权限为 private（不对任何人共享日历本身）
  assert.ok(createdCalendars.length >= 2);
  assert.ok(createdCalendars.every((c) => c.permissions === 'private'));
  assert.ok(result.syncedCalendars.length >= 2);
  // 3. 日历创建了全部排班事件
  assert.ok(result.createdCount > 0);
  assert.equal(result.createdCount, createdEvents.length);
  // 4. 每位已绑定员工的每条日程都收到本人参与人邀请，未绑定的李二等不会收到任何邀请
  assert.equal(result.personalInvitedCount, attendees.length);
  assert.ok(attendees.length > 0);
  assert.equal(attendees.every((a) => a.openId === 'ou_matched_1'), true);
  // 5. 未匹配的李二等人员记录在 unmatchedStaff 中
  assert.ok(result.unmatchedStaff.length > 0);
  assert.ok(result.unmatchedStaff.some((u) => u.staffName === '李二'));
});



