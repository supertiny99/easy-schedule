# Easy Schedule

本地配置文件驱动的排班 / 值班表工具，**以开箱即用的桌面应用为主要形态**：大多数用户下载安装后，跟着界面引导即可完成排班；进阶用户也可以用 YAML 配置和命令行驱动同一套引擎。自动处理中国法定节假日与调休，生成跨月轮转排班，一键导出 CSV / Markdown / ICS / Excel 打印版。

> A config-driven on-call & duty roster scheduler with Chinese holiday support, an AI assistant, and a cross-platform desktop app.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-blue)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)](#桌面应用)

**[产品介绍页](https://supertiny99.github.io/easy-schedule/)** · [下载桌面版](https://github.com/supertiny99/easy-schedule/releases/latest) · [问题反馈](https://github.com/supertiny99/easy-schedule/issues)

项目提供三种使用方式，共享同一套排班引擎和业务服务：

| 使用方式 | 适合谁 | 说明 |
| --- | --- | --- |
| **桌面应用（Easy Schedule）** | 普通用户 | 图形界面，无需理解 YAML 和命令行 |
| **排班 Agent** | 喜欢对话式操作的用户 | 用自然语言维护排班，支持任意 OpenAI 兼容模型 |
| **命令行（CLI）** | 开发者 / 自动化 | 底层工具，便于调试和脚本集成 |

## 功能特性

- **配置驱动**：`schedule.yml` 描述人员、分组、模板与规则；`calendar.yml` 描述节假日和调休，配置即数据源。
- **跨月轮转**：按分组顺序轮转，自动补齐中间月份，支持轮空顺延与多月级联预测。
- **中国节假日**：内置近年法定节假日数据，也可从多源同步指定年份日历，调休补班日正确识别。
- **Excel 打印版**：一键导出按日分列的标准打印版（`.xlsx`），支持全年 12 个月汇总。
- **AI 排班 Agent**：自然语言增删人员、建分组、配规则、预览与生成排班，写入前需确认。
- **飞书日历同步（可选）**：按模板推送共享日历，精确到时段，自动匹配参与人。
- **工作区打包**：配置、轮转状态与已生成排班可打包导出 / 导入（编码防明文），迁移无忧。

## 桌面应用

桌面应用用 Vue 3 渲染界面，Electron 承载本地文件访问。渲染进程没有 Node 权限，所有读写都通过 IPC 调用主进程的服务层（`src/services/`），路径限制在项目目录内。配置文件（YAML）仍是唯一数据源，界面会自动响应外部修改。

从 [Releases](https://github.com/supertiny99/easy-schedule/releases/latest) 下载安装包（macOS dmg / Windows nsis / Linux deb & AppImage），或从源码构建：

```bash
npm install

# 开发模式：Vite HMR + Electron
npm run desktop:dev

# 生产构建 + 打包安装包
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

首次使用：启动后在启动页选择或新建项目目录（默认在 `文档/EasySchedule` 下），按总览页引导依次初始化项目、导入人员、创建分组（成员顺序即轮转顺序）、添加规则，然后在"预览与生成"页查看月历预览并正式生成排班。

## 命令行

```bash
npm install
npm run build

# 不打包直接运行源码
npm run dev -- --help

# 构建后运行
node dist/cli.js --help
```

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

预览排班（不写入轮转状态）：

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

省略 `--out` 时，默认导出到配置文件所在目录的 `exports/schedule-YYYY-MM.csv`。建议把正式排班导出文件统一放在 `exports/` 下，workspace 根目录只保留配置文件。

导出 Markdown：

```bash
npm run dev -- export \
  --input ./demo/exports/schedule-2026-08.csv \
  --format md
```

## 排班 Agent

排班 Agent 基于 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai`。它不是通用聊天机器人，而是一个只围绕排班项目工作的专门 Agent。

```bash
# 开发环境启动
npm run agent -- --workspace ./demo

# 构建后启动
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

也可以把模型供应商、模型名和 API key 放在 `.env` 中。Agent 按两层加载：

1. 当前运行目录的 `.env`：公共默认配置。
2. `--workspace` 下的 `.env`：项目私有配置。

```bash
# ./.env —— 公共配置，适合放模型供应商和 API key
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

配置优先级：

1. 命令行参数 `--provider` / `--model` / `--base-url`
2. 已存在的系统环境变量
3. 公共 `.env`
4. workspace `.env`
5. 默认值：`openai` / `gpt-4o-mini`

`.env` 加载不会覆盖已经存在的环境变量。如果需要强制切换模型，建议直接用 `--provider` / `--model`。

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

### Agent 的工作方式

`--workspace` 表示排班项目名称或目录。若传入尚不存在的简单相对名称（例如 `--workspace qf`），Agent 会把项目创建到当前目录的 `./workspace/qf/` 下，避免业务配置散落在仓库根目录。

第一次打开一个新工作区时，Agent 会先做本地检查，逐步引导补齐：

- 缺少 `schedule.yml` / `calendar.yml` 时，提示回复"初始化"创建空项目。
- 已初始化但没有人员时，提示直接粘贴人员名单。
- 已有人员但没有分组时，提示按"分组名：姓名、姓名"的格式补分组。
- 已有分组但没有规则时，提示描述排班规则。

Agent 内置工具：`create_project`、`list_staff`、`list_schedule_outputs`、`read_project`、`import_staff_names`、`upsert_staff`、`upsert_group`、`draft_rule`、`validate_project`、`preview_schedule`、`generate_schedule`、`export_ics` 等。

Agent 的工作原则：

- 普通用户只需要描述人员、分组和规则；Agent 不直接改 YAML，只通过排班工具写入。
- 涉及写入配置或正式生成排班时，Agent 会先总结变更并等待明确确认。
- 预览不会写入轮转状态，正式生成会更新 `.easy-schedule/state.json`。

示例对话：

```text
把张三、李四、王五加入大厅A组，顺序就是这个顺序。
工作日大厅值班从大厅A组轮流安排 1 人。
帮我预览 2026 年 8 月排班。
```

## 配置文件

单个排班项目（workspace）目录结构：

```text
demo/
  schedule.yml          # 人员、分组、模板与规则
  calendar.yml          # 节假日与调休
  .easy-schedule/
    state.json          # 每条规则的轮转游标（generate 成功后写入）
  exports/
    schedule-YYYY-MM.csv
    schedule-YYYY-MM.md
```

`schedule.yml` 包含：

- `staff`：人员列表。
- `settings.allow_same_day_duplicates`：是否允许同一天重复分配同一人员，默认 `true`。
- `groups`：分组及成员顺序，轮转会按这里的顺序推进。
- `templates`：排班模板、班次和规则。

`calendar.yml` 包含：

- `year`：日历年份。
- `dates`：特殊日期覆盖。未列出的日期按星期推断：周一到周五为 `workday`，周六周日为 `rest_day`。

`.easy-schedule/state.json` 保存每条规则的轮转游标。省略 `--state` 时使用这个默认路径；`preview` 只读取不写入，`generate` 成功后写入。默认路径相对于当前工作目录解析，建议像上面的示例一样显式传入 `--state`。

## 当前支持的规则

- 工作日大厅值班：每天从指定组中按组轮换选人。
- 假期值班：可按休息日、星期、节假日标签区分规则。
- 工作日早晚班：每天从指定组中轮转选人。
- 同日重复：默认允许同一天重复安排同一人员，可用配置关闭。

## 节假日候选日历

项目内置了获取并转换中国节假日候选日历的工具，默认读取 `chinese-holidays` 的年份数据，转换成项目可用的 `calendar.yml` 结构：

```bash
npm run dev -- holidays fetch --year 2026 --out ./demo/calendar.yml
```

代码调用：

```ts
import { fetchChineseHolidayCalendar, renderCalendarYaml } from './src/holidays.js';

const calendar = await fetchChineseHolidayCalendar(2026);
const yaml = renderCalendarYaml(calendar);
```

生成结果仍建议结合国务院办公厅当年节假日通知人工确认后再替换正式日历。初始化项目时也可以直接生成指定年份的候选日历（`init --holiday-year 2026`）。如果维护了内部镜像或需要临时指定数据源，可传入 `--source-url` / `--holiday-source-url`。

## 开发与测试

```bash
npm test          # 运行测试
npm run build     # TypeScript 编译
npm run check     # 测试 + 构建 + npm pack 干跑
```

所有命令都支持 `--debug`，开启后非预期错误会输出堆栈，便于定位问题。

设计与实现过程文档见 [`docs/superpowers/`](docs/superpowers/)。

## License

[MIT](LICENSE)
