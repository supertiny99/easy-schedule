# Easy Schedule CLI

Easy Schedule CLI 是一个本地配置文件驱动的排班工具。它通过 `schedule.yml` 描述人员、分组和排班规则，通过 `calendar.yml` 描述节假日和调休日期，然后生成指定月份的排班表。

项目提供三种使用方式，共享同一套排班引擎和业务服务：

- **桌面应用（Easy Schedule）**：面向普通用户的图形界面，无需理解 YAML 和命令行。
- **排班 Agent**：基于 Pi 的对话式 Agent，用自然语言维护排班。
- **命令行**：底层工具，便于调试和自动化。

## 桌面应用（Web UI + Electron）

桌面应用用 Vue 3 渲染界面，Electron 承载本地文件访问。渲染进程没有 Node 权限，所有读写都通过 IPC 调用主进程的服务层（`src/services/`），路径限制在项目目录内。配置文件（YAML）仍是唯一数据源，界面上会自动响应外部修改。

```bash
# 安装依赖（含 Electron 二进制，已配置国内镜像）
npm install

# 开发模式：Vite HMR + Electron
npm run desktop:dev

# 生产构建 + 打包安装包（macOS dmg / Windows nsis / Linux AppImage）
npm run desktop:dist
```

常用脚本：

```bash
npm run ui:build      # 仅构建 Web UI 到 ui/dist
npm run desktop:build # 构建 Node 侧（dist/）+ Web UI（ui/dist）
```

打包产物在 `release/` 目录。冒烟自检（验证窗口、preload 桥接和 Vue 挂载）：

```bash
./node_modules/.bin/electron . --smoke --smoke-workspace=./demo
```

首次使用：启动后在启动页选择或新建项目目录（默认在 `文档/EasySchedule` 下），按总览页引导依次初始化项目、导入人员、创建分组（成员顺序即轮转顺序）、添加规则，然后在“预览与生成”页查看月历预览并正式生成排班。

架构设计见 `docs/superpowers/specs/2026-08-27-web-ui-electron-design.md`。

## 排班 Agent

## 安装与开发

```bash
npm install
npm test
npm run build
```

开发时可以不打包，直接运行源码：

```bash
npm run dev -- --help
```

构建后也可以使用：

```bash
node dist/cli.js --help
node dist/agent-cli.js --help
```

## 排班 Agent

排班 Agent 基于 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai`。它不是通用聊天机器人，而是一个只围绕排班项目工作的专门 Agent。

开发环境启动：

```bash
npm run agent -- --workspace ./demo
```

构建后启动：

```bash
easy-schedule-agent --workspace ./demo
```

指定模型：

```bash
OPENAI_API_KEY=... \
npm run agent -- \
  --workspace ./demo \
  --provider openai \
  --model gpt-4o-mini
```

也可以把模型供应商、模型名和 API key 放在 `.env` 中，方便本地调试和部署。Agent 会按两层加载：

1. 当前运行目录的 `.env`：公共默认配置。
2. `--workspace` 下的 `.env`：项目私有配置。

公共 `.env` 适合放模型供应商和 API key：

```bash
# ./.env
EASY_SCHEDULE_AGENT_PROVIDER=openai
EASY_SCHEDULE_AGENT_MODEL=gpt-4o-mini
OPENAI_API_KEY=sk-...
```

如果使用 OpenAI-compatible 网关、Ollama、vLLM 或公司内部模型代理，可以配置自定义请求地址：

```bash
# ./.env
EASY_SCHEDULE_AGENT_PROVIDER=openai-compatible
EASY_SCHEDULE_AGENT_MODEL=qwen2.5-72b
EASY_SCHEDULE_AGENT_BASE_URL=https://llm-gateway.example.com/v1
EASY_SCHEDULE_AGENT_API_KEY=sk-...
```

本地无 key 服务也可以只配置地址和模型名；如果 provider 需要 key，优先使用 `EASY_SCHEDULE_AGENT_API_KEY`，也兼容 `OPENAI_API_KEY`。

workspace `.env` 适合放单个排班项目自己的覆盖或补充配置：

```bash
# ./demo/.env
EASY_SCHEDULE_AGENT_MODEL=gpt-4o-mini
```

然后直接启动：

```bash
npm run agent -- --workspace ./demo
```

如果 `.env` 放在其他位置：

```bash
npm run agent -- \
  --workspace ./demo \
  --default-env-file ./common.env \
  --env-file ./agent.env
```

配置优先级：

1. 命令行参数 `--provider` / `--model` / `--base-url`
2. 已存在的系统环境变量
3. 公共 `.env`
4. workspace `.env`
5. 默认值：`openai` / `gpt-4o-mini`

`.env` 加载不会覆盖已经存在的环境变量。公共 `.env` 先加载，因此 workspace `.env` 默认用于补充项目变量；如果需要强制切换模型，建议直接用 `--provider` / `--model`。

检查当前 Agent 配置，不调用模型：

```bash
npm run agent -- --workspace ./demo --show-config
```

也可以发送单条消息后退出：

```bash
npm run agent -- \
  --workspace ./demo \
  --message "帮我预览 2026 年 8 月排班"
```

查看 Agent 内置工具：

```bash
npm run agent -- --list-tools
```

`--workspace` 表示排班项目名称或目录。若传入已有目录会直接使用该目录；若传入尚不存在的简单相对名称，例如 `--workspace ./qf` 或 `--workspace qf`，Agent 会把项目创建到当前目录的 `./workspace/qf/` 下，避免业务配置散落在仓库根目录。

第一次打开一个新的工作区时，Agent 会先做本地检查：

- 缺少 `schedule.yml` / `calendar.yml` 时，会提示回复“初始化”创建空项目。
- 已初始化但没有人员时，会提示直接粘贴人员名单。
- 已有人员但没有分组时，会提示按“分组名：姓名、姓名”的格式补分组。
- 已有分组但没有规则时，会提示描述排班规则。

初始化创建的是空项目骨架，不会写入示例人员：

```text
workspace/
  qf/
    schedule.yml
    calendar.yml
    .easy-schedule/
      state.json
    exports/
      schedule-YYYY-MM.csv
      schedule-YYYY-MM.md
```

单个排班项目目录结构如下：

```text
workspace/qf/
  schedule.yml
  calendar.yml
  .easy-schedule/
    state.json
  exports/
    schedule-YYYY-MM.csv
    schedule-YYYY-MM.md
```

Agent 内置工具包括：

- `create_project`
- `list_staff`
- `list_schedule_outputs`
- `read_project`
- `import_staff_names`
- `upsert_staff`
- `upsert_group`
- `draft_rule`
- `validate_project`
- `preview_schedule`
- `generate_schedule`

Agent 的工作原则：

- 普通用户只需要描述人员、分组和规则。
- Agent 不直接改 YAML，只通过排班工具写入。
- 涉及写入配置或正式生成排班时，Agent 应先总结变更并等待用户明确确认。
- 预览不会写入轮转状态，正式生成会更新 `.easy-schedule/state.json`。

示例对话：

```text
把张三、李四、王五加入大厅A组，顺序就是这个顺序。
工作日大厅值班从大厅A组轮流安排 1 人。
帮我预览 2026 年 8 月排班。
```

## 快速开始

创建示例配置：

```bash
npm run dev -- init --dir ./demo
```

如果希望初始化时直接拉取某一年的中国节假日候选日历：

```bash
npm run dev -- init --dir ./demo --holiday-year 2026
```

校验配置：

```bash
npm run dev -- validate \
  --config ./demo/schedule.yml \
  --calendar ./demo/calendar.yml \
  --month 2026-08
```

预览排班，不写入轮转状态：

```bash
npm run dev -- preview \
  --config ./demo/schedule.yml \
  --calendar ./demo/calendar.yml \
  --month 2026-08 \
  --state ./demo/.easy-schedule/state.json
```

生成 CSV，并更新轮转状态：

```bash
npm run dev -- generate \
  --config ./demo/schedule.yml \
  --calendar ./demo/calendar.yml \
  --month 2026-08 \
  --state ./demo/.easy-schedule/state.json
```

省略 `--out` 时，默认导出到配置文件所在目录的 `exports/schedule-YYYY-MM.csv`，例如 `./demo/exports/schedule-2026-08.csv`。建议把正式排班导出文件统一放在 `exports/` 下，workspace 根目录只保留 `schedule.yml`、`calendar.yml` 等配置文件。

导出 Markdown：

```bash
npm run dev -- export \
  --input ./demo/exports/schedule-2026-08.csv \
  --format md
```

省略 `--out` 时，默认导出到同一导出目录下的同名 `.md` 文件，例如 `./demo/exports/schedule-2026-08.md`。

更新节假日候选日历：

```bash
npm run dev -- holidays fetch --year 2026 --out ./demo/calendar.yml
```

## 配置文件

`schedule.yml` 包含：

- `staff`：人员列表。
- `settings.allow_same_day_duplicates`：是否允许同一天重复分配同一人员，默认 `true`。
- `groups`：分组及成员顺序。轮转会按这里的顺序推进。
- `templates`：排班模板、班次和规则。

`calendar.yml` 包含：

- `year`：日历年份。
- `dates`：特殊日期覆盖。未列出的日期按星期推断：周一到周五为 `workday`，周六周日为 `rest_day`。

`.easy-schedule/state.json` 保存每条规则的轮转游标。省略 `--state` 时使用这个默认路径；`preview` 只读取不写入，`generate` 成功后会写入。
默认路径相对于当前工作目录解析。如果你在项目根目录操作 `./demo` 下的配置，建议像上面的示例一样显式传入 `--state`。

排班导出文件建议统一放在 workspace 的 `exports/` 目录下：

```text
demo/
  schedule.yml
  calendar.yml
  .easy-schedule/
    state.json
  exports/
    schedule-2026-08.csv
    schedule-2026-08.md
```

## 当前支持的规则

- 工作日大厅值班：每天从指定组中按组轮换选人。
- 假期值班：可按休息日、星期、节假日标签区分规则。
- 工作日早晚班：每天从指定组中轮转选人。
- 同日冲突：默认同一天同一人员只能被分配一次。

## 节假日候选日历生成

项目提供了工具方法，方便每年获取并转换中国节假日候选日历：

```ts
import { fetchChineseHolidayCalendar, renderCalendarYaml } from './src/holidays.js';

const calendar = await fetchChineseHolidayCalendar(2026);
const yaml = renderCalendarYaml(calendar);
```

该方法默认读取 `chinese-holidays@1.8.0` 的年份数据，并转换成项目可用的 `calendar.yml` 结构。生成结果仍建议结合国务院办公厅当年节假日通知人工确认后再替换正式日历。

CLI 也提供了同等能力：

```bash
npm run dev -- holidays fetch --year 2026 --out ./demo/calendar.yml
```

初始化项目时也可以直接生成指定年份的候选日历：

```bash
npm run dev -- init --dir ./demo --holiday-year 2026
```

如果你维护了内部镜像或需要临时指定数据源，可以传入 `--source-url` 或初始化命令的 `--holiday-source-url`。

## 调试

所有命令都支持 `--debug`。开启后，非预期程序错误会输出堆栈，便于定位问题。
