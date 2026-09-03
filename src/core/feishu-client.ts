import { UserError } from './errors.js';
import type { FeishuUserSummary } from './feishu.js';

export interface FeishuCreateEventInput {
  calendarId: string;
  idempotencyKey: string;
  summary: string;
  description: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  reminderMinutes?: number;
}

export interface FeishuBitableRecord<T = Record<string, unknown>> {
  record_id: string;
  fields: T;
}

export interface FeishuCreateBitableAppResult {
  appToken: string;
  url?: string;
  defaultTableId?: string;
}

export interface FeishuCreateBitableTableInput {
  name: string;
  fields?: Array<{ field_name: string; type: number }>;
}

export interface FeishuBitableTableSummary {
  table_id: string;
  name: string;
}

/** 服务层依赖的最小客户端能力集合（便于测试注入桩实现） */
export interface FeishuClientLike {
  getTenantAccessToken(): Promise<string>;
  listUsers(): Promise<FeishuUserSummary[]>;
  createCalendar(summary: string, description: string, permissions?: 'public' | 'private'): Promise<string>;
  deleteCalendar(calendarId: string): Promise<void>;
  createEvent(input: FeishuCreateEventInput): Promise<string>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
  addAttendee(calendarId: string, eventId: string, openId: string): Promise<void>;
  listBitableRecords(appToken: string, tableId: string, filter?: string): Promise<FeishuBitableRecord[]>;
  batchCreateBitableRecords(
    appToken: string,
    tableId: string,
    records: Array<{ fields: Record<string, unknown> }>,
  ): Promise<string[]>;
  batchDeleteBitableRecords(appToken: string, tableId: string, recordIds: string[]): Promise<void>;
  createBitableApp(name?: string, folderToken?: string): Promise<FeishuCreateBitableAppResult>;
  createBitableTable(appToken: string, table: FeishuCreateBitableTableInput): Promise<string>;
  listBitableTables(appToken: string): Promise<FeishuBitableTableSummary[]>;
  deleteBitableTable(appToken: string, tableId: string): Promise<void>;
}

export interface FeishuClientOptions {
  appId: string;
  appSecret: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class FeishuApiError extends UserError {
  readonly code: number;

  constructor(message: string, code: number) {
    super(message);
    this.name = 'FeishuApiError';
    this.code = code;
  }
}

interface FeishuResponse<T> {
  code: number;
  msg: string;
  data?: T;
}

const userDirectoryCacheTtlMs = 10 * 60 * 1000;
const maxRetries = 3;

/** 飞书开放平台 REST 客户端（tenant_access_token 应用身份）。仅覆盖排班同步需要的接口。 */
export class FeishuClient implements FeishuClientLike {
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  private tokenCache: { token: string; expireAt: number } | undefined;
  private userCache: { users: FeishuUserSummary[]; expireAt: number } | undefined;

  constructor(options: FeishuClientOptions) {
    this.appId = options.appId;
    this.appSecret = options.appSecret;
    this.baseUrl = (options.baseUrl ?? 'https://open.feishu.cn').replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getTenantAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.tokenCache && this.tokenCache.expireAt > now) {
      return this.tokenCache.token;
    }

    const body = await this.request<{ tenant_access_token?: string; expire?: number; data?: { tenant_access_token?: string; expire?: number } }>(
      '/open-apis/auth/v3/tenant_access_token/internal',
      { method: 'POST', body: { app_id: this.appId, app_secret: this.appSecret }, auth: false },
    );
    const token = body.tenant_access_token ?? body.data?.tenant_access_token;
    if (!token) {
      throw new UserError('飞书认证接口未返回有效的 tenant_access_token。请检查 App ID 与 App Secret。');
    }
    const expireSec = body.expire ?? body.data?.expire ?? 7200;
    // expire 为秒级有效期，提前 5 分钟刷新
    this.tokenCache = { token, expireAt: now + (expireSec - 300) * 1000 };
    return token;
  }

  async listUsers(): Promise<FeishuUserSummary[]> {
    const now = Date.now();
    if (this.userCache && this.userCache.expireAt > now) {
      return this.userCache.users;
    }

    const token = await this.getTenantAccessToken();
    const users = new Map<string, FeishuUserSummary>();

    // 辅助抓取函数：指定部门与模式抓取成员
    const fetchUsersForDept = async (deptId: string, deptType: 'department_id' | 'open_department_id', fetchChild: boolean) => {
      let pageToken: string | undefined;
      do {
        const query = new URLSearchParams({
          department_id: deptId,
          department_id_type: deptType,
          fetch_child: String(fetchChild),
          page_size: '50',
          user_id_type: 'open_id',
        });
        if (pageToken) {
          query.set('page_token', pageToken);
        }

        const data = await this.request<{
          items?: Array<{ open_id?: string; name?: string; user?: { open_id?: string; name?: string } }>;
          has_more?: boolean;
          page_token?: string;
        }>('/open-apis/contact/v3/users/find_by_department', { method: 'GET', query, token });

        for (const item of data?.items ?? []) {
          const openId = item.open_id || item.user?.open_id;
          const name = item.name || item.user?.name;
          if (openId && name) {
            users.set(openId, { openId, name: name.trim() });
          }
        }
        pageToken = data?.has_more ? data.page_token : undefined;
      } while (pageToken);
    };

    // 1. 先抓取根部门 '0' 直属人员（最上层人员）以及全员递归
    for (const fetchChild of [false, true]) {
      for (const deptType of ['department_id', 'open_department_id'] as const) {
        try {
          await fetchUsersForDept('0', deptType, fetchChild);
        } catch {
          // 忽略单个模式下的异常
        }
      }
    }

    // 2. 若配置了特定 scopes 授权部门或用户，进行针对性补充拉取
    try {
      const scopeData = await this.request<{
        authed_departments?: string[];
        authed_open_departments?: string[];
        authed_users?: string[];
        department_ids?: string[];
        user_ids?: string[];
      }>('/open-apis/contact/v3/scopes', {
        method: 'GET',
        query: new URLSearchParams({ user_id_type: 'open_id', department_id_type: 'open_department_id' }),
        token,
      });

      const scopeDepts = [
        ...(scopeData?.authed_departments ?? []),
        ...(scopeData?.authed_open_departments ?? []),
        ...(scopeData?.department_ids ?? []),
      ].filter((d) => Boolean(d) && d !== '0');

      for (const deptId of scopeDepts) {
        const deptType = deptId.startsWith('od-') ? 'open_department_id' : 'department_id';
        try {
          await fetchUsersForDept(deptId, deptType, false);
        } catch {
          // ignore
        }
      }

      const authedUsers = [...(scopeData?.authed_users ?? []), ...(scopeData?.user_ids ?? [])];
      for (const openId of authedUsers.slice(0, 50)) {
        if (!users.has(openId)) {
          try {
            const userInfo = await this.request<{
              user?: { open_id?: string; name?: string };
              name?: string;
              open_id?: string;
            }>(`/open-apis/contact/v3/users/${encodeURIComponent(openId)}`, {
              method: 'GET',
              query: new URLSearchParams({ user_id_type: 'open_id' }),
              token,
            });
            const name = userInfo?.user?.name || userInfo?.name;
            const uOpenId = userInfo?.user?.open_id || userInfo?.open_id || openId;
            if (name) {
              users.set(uOpenId, { openId: uOpenId, name: name.trim() });
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }

    const result = [...users.values()];
    this.userCache = { users: result, expireAt: now + userDirectoryCacheTtlMs };
    return result;
  }

  async createCalendar(summary: string, description: string, permissions: 'public' | 'private' = 'public'): Promise<string> {
    const data = await this.request<{ calendar: { calendar_id: string } }>('/open-apis/calendar/v4/calendars', {
      method: 'POST',
      body: { summary, description, permissions },
    });
    return data.calendar.calendar_id;
  }

  async deleteCalendar(calendarId: string): Promise<void> {
    await this.request<undefined>(`/open-apis/calendar/v4/calendars/${encodeURIComponent(calendarId)}`, {
      method: 'DELETE',
    });
  }

  async createEvent(input: FeishuCreateEventInput): Promise<string> {
    const query = new URLSearchParams({ idempotency_key: input.idempotencyKey, user_id_type: 'open_id' });
    const timeBody = input.startTime && input.endTime
      ? {
          start_time: { timestamp: input.startTime, timezone: 'Asia/Shanghai' },
          end_time: { timestamp: input.endTime, timezone: 'Asia/Shanghai' },
        }
      : {
          start_time: { date: input.date },
          end_time: { date: input.date },
        };

    const reminders = typeof input.reminderMinutes === 'number' && input.reminderMinutes > 0
      ? [{ minutes: input.reminderMinutes }]
      : [];

    const data = await this.request<{ event: { event_id: string } }>(
      `/open-apis/calendar/v4/calendars/${encodeURIComponent(input.calendarId)}/events`,
      {
        method: 'POST',
        query,
        body: {
          summary: input.summary,
          description: input.description,
          ...timeBody,
          visibility: 'default',
          attendee_ability: 'can_see_others',
          free_busy_status: 'busy',
          reminders,
        },
      },
    );
    return data.event.event_id;
  }

  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    await this.request<undefined>(`/open-apis/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
    });
  }

  async addAttendee(calendarId: string, eventId: string, openId: string): Promise<void> {
    await this.request<undefined>(
      `/open-apis/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/attendees`,
      {
        method: 'POST',
        query: new URLSearchParams({ user_id_type: 'open_id' }),
        body: { attendees: [{ type: 'user', user_id: openId }], need_notification: false },
      },
    );
  }

  async listBitableRecords(appToken: string, tableId: string, filter?: string): Promise<FeishuBitableRecord[]> {
    const records: FeishuBitableRecord[] = [];
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({
        page_size: '500',
        user_id_type: 'open_id',
      });
      if (filter) {
        query.set('filter', filter);
      }
      if (pageToken) {
        query.set('page_token', pageToken);
      }
      const data = await this.request<{
        items?: Array<{ record_id: string; fields: Record<string, unknown> }>;
        has_more?: boolean;
        page_token?: string;
      }>(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`, {
        method: 'GET',
        query,
      });
      for (const item of data?.items ?? []) {
        if (item.record_id) {
          records.push({ record_id: item.record_id, fields: item.fields ?? {} });
        }
      }
      pageToken = data?.has_more ? data.page_token : undefined;
    } while (pageToken);
    return records;
  }

  async batchCreateBitableRecords(
    appToken: string,
    tableId: string,
    records: Array<{ fields: Record<string, unknown> }>,
  ): Promise<string[]> {
    if (records.length === 0) {
      return [];
    }
    const createdIds: string[] = [];
    const chunkSize = 500;
    for (let i = 0; i < records.length; i += chunkSize) {
      const chunk = records.slice(i, i + chunkSize);
      const query = new URLSearchParams({ user_id_type: 'open_id' });
      const data = await this.request<{
        records?: Array<{ record_id: string }>;
      }>(
        `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/batch_create`,
        {
          method: 'POST',
          query,
          body: { records: chunk },
        },
      );
      for (const item of data?.records ?? []) {
        if (item.record_id) {
          createdIds.push(item.record_id);
        }
      }
    }
    return createdIds;
  }

  async batchDeleteBitableRecords(appToken: string, tableId: string, recordIds: string[]): Promise<void> {
    if (recordIds.length === 0) {
      return;
    }
    const chunkSize = 500;
    for (let i = 0; i < recordIds.length; i += chunkSize) {
      const chunk = recordIds.slice(i, i + chunkSize);
      await this.request<unknown>(
        `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/batch_delete`,
        {
          method: 'POST',
          body: { records: chunk },
        },
      );
    }
  }

  async createBitableApp(name: string = 'Easy Schedule 排班管理系统', folderToken?: string): Promise<FeishuCreateBitableAppResult> {
    const body: Record<string, unknown> = { name };
    if (folderToken) {
      body.folder_token = folderToken;
    }
    const data = await this.request<{
      app?: { app_token?: string; url?: string; default_table_id?: string };
    }>('/open-apis/bitable/v1/apps', {
      method: 'POST',
      body,
    });
    const app = data?.app;
    if (!app?.app_token) {
      throw new UserError('飞书未返回有效的多维表格 app_token。');
    }
    return {
      appToken: app.app_token,
      url: app.url,
      defaultTableId: app.default_table_id,
    };
  }

  async createBitableTable(appToken: string, table: FeishuCreateBitableTableInput): Promise<string> {
    const data = await this.request<{
      table_id?: string;
      table?: { table_id?: string };
    }>(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`, {
      method: 'POST',
      body: { table },
    });
    const tableId = data?.table_id || data?.table?.table_id;
    if (!tableId) {
      throw new UserError(`创建飞书数据表「${table.name}」失败：未返回有效的 table_id。`);
    }
    return tableId;
  }

  async listBitableTables(appToken: string): Promise<FeishuBitableTableSummary[]> {
    const tables: FeishuBitableTableSummary[] = [];
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({ page_size: '100' });
      if (pageToken) query.set('page_token', pageToken);
      const data = await this.request<{
        items?: Array<{ table_id?: string; name?: string }>;
        has_more?: boolean;
        page_token?: string;
      }>(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`, {
        method: 'GET',
        query,
      });
      for (const item of data?.items ?? []) {
        if (item.table_id && item.name) {
          tables.push({ table_id: item.table_id, name: item.name });
        }
      }
      pageToken = data?.has_more ? data.page_token : undefined;
    } while (pageToken);
    return tables;
  }

  async deleteBitableTable(appToken: string, tableId: string): Promise<void> {
    await this.request<unknown>(
      `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}`,
      { method: 'DELETE' },
    );
  }

  async diagnose(): Promise<{
    ok: boolean;
    steps: Array<{ name: string; status: 'ok' | 'fail' | 'warn'; message: string; raw?: unknown }>;
    usersFound: number;
    userSamples?: string[];
    error?: string;
  }> {
    const steps: Array<{ name: string; status: 'ok' | 'fail' | 'warn'; message: string; raw?: unknown }> = [];
    let token: string | undefined;

    // 步骤 1: 凭证与 token 认证
    try {
      token = await this.getTenantAccessToken();
      steps.push({ name: '飞书应用身份认证 (tenant_access_token)', status: 'ok', message: '凭据校验通过，成功获取访问令牌。' });
    } catch (err) {
      steps.push({
        name: '飞书应用身份认证 (tenant_access_token)',
        status: 'fail',
        message: err instanceof Error ? err.message : String(err),
      });
      return { ok: false, steps, usersFound: 0, error: '应用身份认证失败，请检查 App ID 与 App Secret。' };
    }

    // 步骤 2: 获取通讯录数据权限范围 (Scopes)
    let scopesRaw: unknown = undefined;
    let authedDepartments: string[] = [];
    try {
      const scopeData = await this.request<{
        authed_departments?: string[];
        authed_open_departments?: string[];
        authed_users?: string[];
        department_ids?: string[];
        user_ids?: string[];
      }>('/open-apis/contact/v3/scopes', {
        method: 'GET',
        query: new URLSearchParams({ user_id_type: 'open_id', department_id_type: 'open_department_id' }),
        token,
      });
      scopesRaw = scopeData;
      const depts = [
        ...(scopeData?.authed_departments ?? []),
        ...(scopeData?.authed_open_departments ?? []),
        ...(scopeData?.department_ids ?? []),
      ];
      authedDepartments = [...new Set(depts)].filter(Boolean);
      const userList = [...(scopeData?.authed_users ?? []), ...(scopeData?.user_ids ?? [])];
      if (authedDepartments.length === 0 && userList.length === 0) {
        steps.push({
          name: '通讯录权限范围 (Scopes)',
          status: 'warn',
          message: '未获取到明确的授权部门或成员列表。若拉取失败，请在开放平台「权限管理 → 权限范围」中选择「全部员工」。',
          raw: scopeData,
        });
      } else {
        steps.push({
          name: '通讯录权限范围 (Scopes)',
          status: 'ok',
          message: `授权部门数：${authedDepartments.length} 个，单独授权成员数：${userList.length} 人。`,
          raw: scopeData,
        });
      }
    } catch (err) {
      steps.push({
        name: '通讯录权限范围 (Scopes)',
        status: 'warn',
        message: `未能读取 Scopes（${err instanceof Error ? err.message : String(err)}），将尝试直接读取根部门。`,
      });
    }

    // 步骤 3: 尝试拉取通讯录成员
    let usersFound = 0;
    let userSamples: string[] = [];
    try {
      this.userCache = undefined; // 清空缓存做真实验证
      const users = await this.listUsers();
      usersFound = users.length;
      userSamples = users.slice(0, 5).map((u) => `${u.name} (${u.openId.slice(-6)})`);
      if (usersFound === 0) {
        steps.push({
          name: '通讯录成员读取',
          status: 'fail',
          message: '成功调用接口但返回 0 位员工。请检查飞书开放平台的「权限管理 → 权限范围」是否设置为「全部员工」，并在「版本管理与发布」中发布上线。',
        });
      } else {
        steps.push({
          name: '通讯录成员读取',
          status: 'ok',
          message: `成功获取到 ${usersFound} 位成员（前5位：${userSamples.join('、')}）。`,
          raw: { total: usersFound, sample: users.slice(0, 10) },
        });
      }
    } catch (err) {
      steps.push({
        name: '通讯录成员读取',
        status: 'fail',
        message: err instanceof Error ? err.message : String(err),
      });
    }

    // 步骤 4: 测试日历接口连通性
    try {
      const calRes = await this.request<{ calendars?: Array<{ calendar_id: string; summary: string }> }>('/open-apis/calendar/v4/calendars/primary', {
        method: 'GET',
        token,
      });
      steps.push({ name: '飞书日历接口权限', status: 'ok', message: '日历读写接口正常连通。', raw: calRes });
    } catch (err) {
      steps.push({
        name: '飞书日历接口权限',
        status: 'warn',
        message: `日历接口检查提示：${err instanceof Error ? err.message : String(err)}（可在后续同步时自动创建专用排班日历）。`,
      });
    }

    const allOk = steps.every((s) => s.status === 'ok' || s.status === 'warn') && usersFound > 0;
    return { ok: allOk, steps, usersFound, userSamples };
  }

  private async request<T>(path: string, init: { method: string; query?: URLSearchParams; body?: unknown; token?: string; auth?: boolean }): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (init.query) {
      for (const [key, value] of init.query) {
        url.searchParams.set(key, value);
      }
    }

    let lastError: FeishuApiError | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
      if (init.auth !== false) {
        headers.Authorization = `Bearer ${init.token ?? (await this.getTenantAccessToken())}`;
      }

      let response: Response;
      try {
        response = await this.fetchImpl(url.toString(), {
          method: init.method,
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(15000) : undefined,
        });
      } catch (error) {
        throw new UserError(`无法连接飞书开放平台（${this.baseUrl}）：${error instanceof Error ? error.message : String(error)}`);
      }

      if (response.status === 429) {
        lastError = new FeishuApiError('飞书接口限流（HTTP 429），已尝试自动重试仍失败，请稍后再试。', 429);
        await this.sleep(800 * (attempt + 1));
        continue;
      }

      const payload = (await response.json().catch(() => undefined)) as FeishuResponse<T> | undefined;
      if (!payload) {
        throw new UserError(`飞书接口返回了无法解析的响应（HTTP ${response.status}）。`);
      }

      if (payload.code === 0) {
        return ((payload.data !== undefined ? payload.data : payload) ?? (undefined as unknown)) as T;
      }

      // 99991400 = 飞书侧频控，可重试
      if (payload.code === 99991400 && attempt < maxRetries) {
        lastError = new FeishuApiError(`飞书接口限流：${payload.msg}`, payload.code);
        await this.sleep(800 * (attempt + 1));
        continue;
      }

      throw this.toUserError(path, payload.code, payload.msg);
    }

    throw lastError ?? new UserError('飞书接口调用失败。');
  }

  private toUserError(path: string, code: number, msg: string): UserError {
    if (path.includes('tenant_access_token')) {
      return new FeishuApiError(`获取飞书 tenant_access_token 失败（code ${code}）：${msg}。请检查设置页中的 App ID / App Secret 是否正确。`, code);
    }

    if (code === 40004 || code === 99991661 || code === 99991663 || code === 99991672 || code === 99991679) {
      return new FeishuApiError(
        `飞书应用通讯录或日历权限不足（code ${code}：${msg}）。\n` +
        `请按以下步骤配置飞书自建应用：\n` +
        `1. 登录飞书开放平台 (open.feishu.cn)，进入该应用；\n` +
        `2. 进入「开发配置 → 权限管理」，开通「获取通讯录基本信息」与「日历读写」权限；\n` +
        `3. ⚠️ 关键步骤：在「权限管理」页面顶部查看「权限范围」，确保勾选「全部员工」（若仅授权了部分部门，会导致无法读取全员名单并报 40004）；\n` +
        `4. 进入「版本管理与发布」创建新版本并发布上线生效。`,
        code,
      );
    }

    return new FeishuApiError(`飞书接口调用失败（code ${code}）：${msg}`, code);
  }
}
