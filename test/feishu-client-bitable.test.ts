import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FeishuClient } from '../src/core/feishu-client.js';
import { initProject } from '../src/core/init.js';
import { createScheduleServices } from '../src/services/schedule-services.js';

test('FeishuClient.listBitableRecords handles pagination and returns records', async () => {
  const requests: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes('/open-apis/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ code: 0, msg: 'ok', tenant_access_token: 't-test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/open-apis/bitable/v1/apps/app123/tables/tbl123/records')) {
      if (!url.includes('page_token')) {
        return new Response(
          JSON.stringify({
            code: 0,
            msg: 'ok',
            data: {
              items: [{ record_id: 'rec_1', fields: { 月份: '2026-09' } }],
              has_more: true,
              page_token: 'page_2',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: {
            items: [{ record_id: 'rec_2', fields: { 月份: '2026-09' } }],
            has_more: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ code: 0, msg: 'ok' }), { status: 200 });
  };

  const client = new FeishuClient({ appId: 'test_app', appSecret: 'test_sec', fetchImpl: mockFetch });
  const records = await client.listBitableRecords('app123', 'tbl123');

  assert.equal(records.length, 2);
  assert.equal(records[0].record_id, 'rec_1');
  assert.equal(records[1].record_id, 'rec_2');
});

test('FeishuClient.batchCreateBitableRecords and batchDeleteBitableRecords', async () => {
  let createdBodies: unknown[] = [];
  let deletedBodies: unknown[] = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/open-apis/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ code: 0, msg: 'ok', tenant_access_token: 't-test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/records/batch_create')) {
      const body = JSON.parse(String(init?.body));
      createdBodies.push(body);
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: {
            records: body.records.map((_: unknown, idx: number) => ({ record_id: `rec_new_${idx}` })),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/records/batch_delete')) {
      const body = JSON.parse(String(init?.body));
      deletedBodies.push(body);
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: { records: body.records.map((id: string) => ({ record_id: id, deleted: true })) },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ code: 0, msg: 'ok' }), { status: 200 });
  };

  const client = new FeishuClient({ appId: 'test_app', appSecret: 'test_sec', fetchImpl: mockFetch });

  // 批量创建
  const toCreate = [{ fields: { name: '值班1' } }, { fields: { name: '值班2' } }];
  const createdIds = await client.batchCreateBitableRecords('app123', 'tbl123', toCreate);
  assert.equal(createdIds.length, 2);
  assert.equal(createdBodies.length, 1);

  // 批量删除
  await client.batchDeleteBitableRecords('app123', 'tbl123', ['rec_1', 'rec_2']);
  assert.equal(deletedBodies.length, 1);
});

test('ScheduleServices.syncFeishuBitable synchronizes schedule to Feishu Bitable with replace mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-bitable-sync-'));
  await initProject(dir);

  const existingInBitable = [
    { record_id: 'old_rec_1', fields: { 月份: '2026-05', 人员姓名: '老李' } },
    { record_id: 'other_month_rec', fields: { 月份: '2026-06', 人员姓名: '老王' } },
  ];

  let deletedIds: string[] = [];
  let createdRecords: Array<{ fields: Record<string, unknown> }> = [];

  const mockClient = {
    getTenantAccessToken: async () => 'mock-token',
    listUsers: async () => [{ openId: 'ou_1', name: '张一' }],
    createCalendar: async () => 'cal-1',
    deleteCalendar: async () => {},
    createEvent: async () => 'evt-1',
    deleteEvent: async () => {},
    addAttendee: async () => {},
    listBitableRecords: async () => existingInBitable,
    batchCreateBitableRecords: async (_appToken: string, _tbl: string, records: Array<{ fields: Record<string, unknown> }>) => {
      createdRecords = records;
      return records.map((_, i) => `rec_gen_${i}`);
    },
    batchDeleteBitableRecords: async (_appToken: string, _tbl: string, recordIds: string[]) => {
      deletedIds = recordIds;
    },
  };

  const services = createScheduleServices({
    workspace: dir,
    feishu: {
      getCredentials: async () => ({ appId: 'app_id', appSecret: 'app_sec' }),
      createClient: () => mockClient,
    },
  });

  const result = await services.syncFeishuBitable({
    month: '2026-05',
    appToken: 'bascnDemoAppToken',
    tableId: 'tblDemoTableId',
    mode: 'replace',
  });

  assert.equal(result.status, 'synced');
  assert.equal(result.month, '2026-05');
  assert.equal(result.appToken, 'bascnDemoAppToken');
  assert.equal(result.tableId, 'tblDemoTableId');
  assert.ok(result.syncedCount > 0);
  // 验证清理了 2026-05 的旧记录
  assert.deepEqual(deletedIds, ['old_rec_1']);
  // 验证创建的记录包含对应字段
  assert.ok(createdRecords.length > 0);
  assert.equal(createdRecords[0].fields['月份'], '2026-05');
});

test('ScheduleServices.syncFeishuMetadata synchronizes staff, groups, and rules tables', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-meta-sync-'));
  await initProject(dir);

  const createdByTable: Record<string, unknown[]> = {};
  const deletedByTable: Record<string, string[]> = {};

  const mockClient = {
    getTenantAccessToken: async () => 'mock-token',
    listUsers: async () => [],
    createCalendar: async () => 'cal-1',
    deleteCalendar: async () => {},
    createEvent: async () => 'evt-1',
    deleteEvent: async () => {},
    addAttendee: async () => {},
    listBitableRecords: async (_appToken: string, tableId: string) => {
      return [{ record_id: `old_${tableId}_rec`, fields: {} }];
    },
    batchCreateBitableRecords: async (_appToken: string, tableId: string, records: Array<{ fields: Record<string, unknown> }>) => {
      createdByTable[tableId] = records;
      return records.map((_, i) => `rec_${tableId}_${i}`);
    },
    batchDeleteBitableRecords: async (_appToken: string, tableId: string, recordIds: string[]) => {
      deletedByTable[tableId] = recordIds;
    },
  };

  const services = createScheduleServices({
    workspace: dir,
    feishu: {
      getCredentials: async () => ({ appId: 'app_id', appSecret: 'app_sec' }),
      createClient: () => mockClient,
    },
  });

  const result = await services.syncFeishuMetadata({
    appToken: 'bascnMetadataAppToken',
    staffTableId: 'tblStaff',
    groupTableId: 'tblGroups',
    ruleTableId: 'tblRules',
    mode: 'replace',
  });

  assert.equal(result.status, 'synced');
  assert.equal(result.appToken, 'bascnMetadataAppToken');
  assert.ok(result.syncedStaff > 0);
  assert.ok(result.syncedGroups > 0);
  assert.ok(result.syncedRules > 0);

  // 验证各表都执行了旧数据清理与新记录写入
  assert.deepEqual(deletedByTable['tblStaff'], ['old_tblStaff_rec']);
  assert.deepEqual(deletedByTable['tblGroups'], ['old_tblGroups_rec']);
  assert.deepEqual(deletedByTable['tblRules'], ['old_tblRules_rec']);
  assert.ok(createdByTable['tblStaff']?.length > 0);
  assert.ok(createdByTable['tblGroups']?.length > 0);
  assert.ok(createdByTable['tblRules']?.length > 0);
});

test('ScheduleServices.initFeishuBitable automatically creates Base, 4 tables, deletes default table and syncs metadata', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-auto-init-'));
  await initProject(dir);

  const createdTables: string[] = [];
  const createdRecordsByTable: Record<string, unknown[]> = {};
  let deletedTableId = '';

  const mockClient = {
    getTenantAccessToken: async () => 'mock-token',
    listUsers: async () => [],
    createCalendar: async () => 'cal-1',
    deleteCalendar: async () => {},
    createEvent: async () => 'evt-1',
    deleteEvent: async () => {},
    addAttendee: async () => {},
    listBitableRecords: async () => [],
    createBitableApp: async (name?: string) => ({
      appToken: 'bascnAutoAppToken',
      url: 'https://feishu.cn/base/bascnAutoAppToken',
      defaultTableId: 'tblDefaultEmpty',
    }),
    createBitableTable: async (_appToken: string, table: { name: string; fields?: Array<{ field_name: string; type: number }> }) => {
      const tid = `tbl_${table.name}`;
      createdTables.push(table.name);
      return tid;
    },
    listBitableTables: async () => [
      { table_id: 'tblDefaultEmpty', name: '数据表' },
      { table_id: 'tbl_排班明细', name: '排班明细' },
      { table_id: 'tbl_人员与状态', name: '人员与状态' },
      { table_id: 'tbl_分组与轮转', name: '分组与轮转' },
      { table_id: 'tbl_模板与规则', name: '模板与规则' },
    ],
    deleteBitableTable: async (_appToken: string, tableId: string) => {
      deletedTableId = tableId;
    },
    batchCreateBitableRecords: async (_appToken: string, tableId: string, records: Array<{ fields: Record<string, unknown> }>) => {
      createdRecordsByTable[tableId] = records;
      return records.map((_, i) => `rec_${i}`);
    },
    batchDeleteBitableRecords: async () => {},
  };

  const services = createScheduleServices({
    workspace: dir,
    feishu: {
      getCredentials: async () => ({ appId: 'app_id', appSecret: 'app_sec' }),
      createClient: () => mockClient,
    },
  });

  const result = await services.initFeishuBitable({
    name: 'Easy Schedule 演示多维表格',
  });

  assert.equal(result.status, 'initialized');
  assert.equal(result.appToken, 'bascnAutoAppToken');
  assert.equal(result.url, 'https://feishu.cn/base/bascnAutoAppToken');
  assert.equal(result.scheduleTableId, 'tbl_排班明细');
  assert.equal(result.staffTableId, 'tbl_人员与状态');
  assert.equal(result.groupTableId, 'tbl_人员分组');
  assert.equal(result.ruleTableId, 'tbl_模板与规则');

  // 验证建了 4 张表
  assert.deepEqual(createdTables, ['排班明细', '人员与状态', '人员分组', '模板与规则']);
  // 验证删除了默认空表
  assert.equal(deletedTableId, 'tblDefaultEmpty');
  // 验证初始同步了人员、分组和规则
  assert.ok(result.syncedStaff > 0);
  assert.ok(result.syncedGroups > 0);
  assert.ok(result.syncedRules > 0);
  assert.ok(createdRecordsByTable['tbl_人员与状态']?.length > 0);
  assert.ok(createdRecordsByTable['tbl_人员分组']?.length > 0);
  assert.ok(createdRecordsByTable['tbl_模板与规则']?.length > 0);
});
