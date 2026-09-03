# Web UI 与 Electron 桌面应用架构设计规格

## 目标

为 Easy Schedule 增加 Web UI 和 Electron 桌面应用，让不懂 YAML 和命令行的普通用户也能完成：选择/创建排班项目、维护人员和分组、配置排班规则、调整节假日日历、预览和正式生成排班。

现有 CLI 和终端 Agent 保持完全可用。Web UI 是第三个"壳"，不是一次替换。

## 设计原则

- **一套服务层，三个壳**：CLI、终端 Agent、Web UI 共享同一份业务服务和核心引擎。按钮点出来的排班和聊天生成的排班走同一条路径、同一套校验、同一个轮转状态文件。
- **YAML 文件仍是唯一数据源**：`schedule.yml`、`calendar.yml`、`.easy-schedule/state.json` 继续是人可读、可 git、CLI 可操作的事实源。UI 是编辑器，不是数据库。UI 的写入通过服务层原子写回；外部修改通过文件监听刷新界面。
- **UI 不直接碰文件系统**：渲染进程没有任何 Node 权限，所有读写都经过 IPC 调用主进程的服务层，服务层保留"路径不得逃出 workspace"的约束。
- **表单为主，聊天为辅**：对普通用户，结构化表单和向导比自然语言可靠。Agent 聊天面板是后续增强（阶段 5），不是第一版依赖。
- **写入前确认**：延续终端 pending action 的原则。UI 中所有写入动作（生成排班、修改规则等）先展示变更摘要，用户点击确认后执行。

## 分层架构

```text
┌───────────────────────────────────────────────────────┐
│ Electron Renderer（Chromium，sandbox，无 Node 权限）    │
│   Vue 3 SPA：启动页 / 总览 / 人员 / 分组 / 规则 /        │
│              日历 / 预览生成 / 设置                      │
└────────────────────┬──────────────────────────────────┘
                     │ 类型化 IPC（contextBridge 白名单 API）
┌────────────────────┴──────────────────────────────────┐
│ Electron Main（Node.js）                               │
│   IPC 路由 / 窗口与原生对话框 / 文件监听 / 应用设置      │
│             ┌────────┴─────────┐                       │
│             │ services/ 服务层  │                       │
│             └────────┬─────────┘                       │
│             ┌────────┴─────────┐                       │
│             │ src/core/ 引擎    │（保持不动）            │
│             └──────────────────┘                       │
└───────────────────────────────────────────────────────┘
   同一份服务层还被：CLI（src/commands/）、终端 Agent（src/agent/）复用
```

Agent 运行时（pi-agent-core）属于主进程侧能力，后续接入聊天面板时通过 IPC 流式事件转发。

## 目录结构

渐进式演进，不拆 monorepo（代码量小，避免 Electron 在 npm workspaces 下的依赖提升问题）：

```text
easy-schedule-cli/
  src/
    core/          # 排班引擎，保持不动；新增 calendar-store.ts
    services/      # 新增：workspace 级应用服务层（从 agent/tools.ts 抽出）
    agent/         # 保留；tools.ts 变成服务层的薄包装
    commands/      # CLI，保持不动
    desktop/       # 新增：electron main + preload
  ui/              # 新增：Vue 3 + Vite SPA（纯浏览器代码，零 Node 依赖）
  electron-builder.yml
```

## 服务层（src/services/）

从 `src/agent/tools.ts` 的执行逻辑和 `src/agent/adapters/terminal/workspace.ts` 的初始化/状态检查逻辑中抽出，以 workspace 为作用域：

- 项目：`createProject`（保留 agent 工具现有行为）、`initializeProject`（空骨架 + 节假日缓存/拉取/离线回退）、`inspectWorkspace`、`readProjectFiles`、`validateProject`、`listScheduleOutputs`
- 人员：`listStaff`、`importStaffNames`、`upsertStaff`
- 分组：`upsertGroup`
- 规则：`upsertRule`（业务化条件映射保持不变）
- 设置：`updateSettings`（allow_same_day_duplicates）
- 日历：`describeMonth`（整月天数 + 排班 + 解释，供月历视图）、`upsertCalendarDate`、`removeCalendarDate`
- 排班：`previewSchedule`（不写状态）、`generateSchedule`（写状态，带锁）

服务层返回纯数据；`{ok, data, warnings}` 包装是 agent 工具的展示约定，留在 tools.ts。终端 `tool-runner`、格式化器和 pending action 行为不变，现有测试保持通过。

## IPC 契约与安全

- preload 通过 `contextBridge` 暴露白名单 API（`window.scheduleApi`），渲染进程只见函数不见 `ipcRenderer`。
- 安全基线：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、HTML 内配置 CSP，外链走 `shell.openExternal`。
- 主进程持有"当前 workspace"，服务实例随 workspace 切换重建；渲染进程调用不传路径。
- 文件监听：主进程 `fs.watch` workspace 下的配置与状态文件（防抖），变更时向渲染进程推送 `workspace:changed`，界面自动刷新。
- 应用级设置（最近打开的 workspace、默认目录）存放在 Electron `userData` 目录，不混入排班项目。

## UI 信息架构

启动 → 选择/创建 workspace → 按 workspace 状态机进入主界面：

- **启动页**：最近项目列表、打开文件夹（原生对话框）、新建项目（选目录 + 初始化 + 节假日年份）。
- **总览**：人员/分组/规则数量、已生成月份、按状态机给出的下一步引导（复用 `inspectWorkspace`）。
- **向导**：状态机 `missing_project → missing_staff → missing_groups → missing_rules` 的表单化：初始化 → 粘贴名单（拆分预览后确认）→ 建分组（选成员、拖拽定顺序，明确提示顺序即轮转顺序）→ 建规则（表单）。
- **人员**：列表、单个增改、停用开关、批量粘贴导入。
- **分组**：分组成员有序编辑（拖拽排序、增删成员）、新建分组。
- **规则**：按模板/班次分组的规则列表 + 规则表单（模板名、班次名、规则 id、六种业务化日期条件、分组、每日人数、轮转方式、同日重复开关）。
- **日历**：按月网格展示日期类型（工作日/休息日/节假日、标签），点击日期可覆盖或恢复推断。
- **预览与生成**：月份选择 → 月历网格（每天显示各班次人选，可展开"为什么"解释）→ 生成按钮 → 确认对话框（摘要 + 输出路径 + 副作用说明）→ 执行后可打开 exports 目录。
- **设置**：同日重复开关等 settings 项。

## 打包与开发工作流

- 开发：`npm run desktop:dev` —— Vite dev server + Electron 加载 dev URL（HMR），主进程用 tsx 直跑源码。
- 构建：`npm run desktop:build` —— `tsc`（Node 侧）+ `vite build`（UI）。
- 打包：`electron-builder`（macOS dmg / Windows nsis / Linux AppImage），`files` 限定 `dist/**` 与 `ui/dist/**`，运行时依赖（commander/yaml/zod/typebox/pi-*）随 node_modules 打入。
- CLI 的 npm 发布不受影响：`files` 仍为 `dist` 与 `README.md`，bin 与 scripts 不变。

## 测试策略

- 服务层：沿用 `node --test`，为新增服务（describeMonth、日历写入、settings）补测试；现有 agent/CLI 测试保证行为不回归。
- 桌面主进程：可注入假 BrowserWindow 的模块级单测（后续补）。
- UI：第一版不引入组件测试框架，以服务层测试 + 手工冒烟为准；后续可引入 Vitest + Vue Test Utils。
- 打包：`npm run desktop:build` 作为持续验证步骤；`electron-builder` 出包在发布前手工验证。

## 实施阶段

1. 抽出服务层，agent tools 与终端适配层改为调用服务，测试全绿。
2. Electron 骨架（main/preload/IPC）+ UI 骨架（启动页、总览只读视图）。
3. 编辑流：向导、人员、分组、规则、日历、设置、文件监听。
4. 预览与生成流 + electron-builder 打包配置。
5. （后续）Agent 聊天面板、纯浏览器模式（服务层挂 HTTP server）。
