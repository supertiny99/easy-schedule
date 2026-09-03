# Web UI 与 Electron 桌面应用实施计划

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Design spec: `docs/superpowers/specs/2026-08-27-web-ui-electron-design.md`.

**Goal:** Add a Vue 3 Web UI and an Electron desktop app on top of a shared workspace-scoped service layer, without changing CLI or terminal agent behavior.

**Tech Stack:** TypeScript ESM, Vue 3 + Vite + Pinia（渲染进程）, Electron（main/preload）, electron-builder, node --test（服务层测试）.

---

## File Structure

- Create: `src/core/calendar-store.ts` — calendar.yml 读写（对应 schedule-store）。
- Modify: `src/core/config.ts` — 导出 `validateCalendarConfig`。
- Create: `src/services/types.ts` — 服务层输入/输出类型（无 Node 依赖，可供 UI type-only 引用）。
- Create: `src/services/schedule-services.ts` — `createScheduleServices(workspace)`。
- Create: `src/services/index.ts` — re-export。
- Modify: `src/agent/tools.ts` — 工具执行逻辑改为调用服务层，保留工具名/参数/`{ok,data,warnings}` 输出。
- Modify: `src/agent/adapters/terminal/workspace.ts` — `inspectWorkspaceSetup` / `initializeEmptyWorkspace` 移到服务层，原地 re-export 保持兼容。
- Create: `src/desktop/main.ts` — Electron 主进程：窗口、IPC 路由、文件监听、应用设置。
- Create: `src/desktop/preload.ts` — contextBridge 白名单 API。
- Create: `ui/` — Vue 3 SPA（vite.config.ts、tsconfig.json、index.html、src/）。
- Create: `electron-builder.yml`、`scripts/desktop-dev.mjs`。
- Modify: `package.json` — main 字段、新增 scripts、devDependencies。
- Create: `test/services.test.ts` — 新增服务的 node --test 测试。

---

### Task 1: 服务层抽取

- [x] `src/core/config.ts` 导出 `validateCalendarConfig`；新增 `src/core/calendar-store.ts`。
- [x] 新增 `src/services/`：搬入 tools.ts 全部执行逻辑与 workspace 初始化/检查逻辑，新增 `initializeProject`、`updateSettings`、`describeMonth`、`upsertCalendarDate`、`removeCalendarDate`。
- [x] `src/agent/tools.ts` 改为薄包装；终端 `workspace.ts` re-export。
- [x] `npm test` 全绿（88 个既有测试不变）。
- [x] 新增 `test/services.test.ts` 覆盖新服务。

### Task 2: Electron 骨架

- [x] `src/desktop/preload.ts`：`window.scheduleApi` 白名单（类型来自 `src/services/types.ts`）。
- [x] `src/desktop/main.ts`：窗口（contextIsolation/sandbox/CSP）、`svc:*` IPC 路由、workspace 选择对话框、最近项目（userData/settings.json）、`fs.watch` 防抖推送。
- [x] `package.json` 增加 `"main": "dist/desktop/main.js"` 与 `desktop:dev` / `desktop:build` / `desktop:dist` 脚本。

### Task 3: UI 骨架与只读视图

- [x] `ui/`：Vite + Vue 3 + Pinia + 手写 CSS；`api/`、`stores/`、视图组件。
- [x] 启动页（最近项目 / 打开 / 新建）。
- [x] 主壳（侧边导航 + 状态机引导横幅）与总览只读视图。

### Task 4: 编辑流

- [x] 向导（初始化 → 名单 → 分组 → 规则）。
- [x] 人员（单个增改、停用、批量导入）。
- [x] 分组（有序成员编辑、拖拽排序）。
- [x] 规则（表单 + 列表）。
- [x] 日历（月网格 + 日期覆盖）。
- [x] 设置（同日重复开关）。
- [x] 文件监听刷新。

### Task 5: 预览与生成

- [x] 月历预览（含解释展开）。
- [x] 生成确认对话框（摘要 + 副作用）→ 执行 → 打开 exports。

### Task 6: 打包

- [x] `electron-builder.yml`（dmg/nsis/AppImage）。
- [x] `npm run desktop:build` 产出 `dist/` + `ui/dist/`；`npm run check` 不回归。

### Task 7: 全量验证

- [x] `npm test`、`npm run build`、`npm run ui:build` 全部通过。
- [x] README 增补桌面应用使用说明。
