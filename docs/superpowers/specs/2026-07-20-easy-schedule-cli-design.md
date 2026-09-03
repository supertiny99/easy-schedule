# Easy Schedule CLI 设计规格

## 目标

创建一个基于本地配置文件驱动的排班 CLI，用于表达并生成参考图片中的值班规则。第一版从 YAML 配置文件生成月度排班表，校验规则与排班冲突，并导出便于人工检查的结果。

## 范围

第一版包含：

- 从本地文件读取人员、分组、模板、规则、日历标签和轮转状态。
- 按单个月份生成排班。
- 支持图片中体现的三类模板：
  - 大厅值班：仅工作日生效，每个配置组各选 1 人。
  - 假期值班：区分周六休息日、周日休息日、普通节假日、春节或国庆。
  - 早晚班：仅工作日生效，从指定组中选 1 人。
- 支持组内轮转，并持久化轮转状态，保证跨月延续。
- 校验人员缺失、空组、非法日期条件、排班重叠和无法满足人数的规则。
- 导出 CSV 和 Markdown。

第一版不包含：

- Web UI。
- 数据库存储。
- 自动下载法定节假日。
- 直接集成飞书、Excel 或 Google Sheets。
- 超出确定性轮转与冲突检测之外的优化排班能力。

## CLI 命令

CLI 可执行文件名为 `easy-schedule`。

- 所有命令支持全局 `--debug` 标志；开启后，非预期程序错误可以输出堆栈。
- `easy-schedule init [--dir path]`：在目标目录创建示例配置文件；省略 `--dir` 时使用当前目录。
- `easy-schedule validate --config schedule.yml --calendar calendar.yml --month YYYY-MM`：只校验配置，不生成排班。
- `easy-schedule generate --month YYYY-MM --config schedule.yml --calendar calendar.yml --state state.json --out dist/schedule-YYYY-MM.csv`：生成指定月份排班，并更新轮转状态。
- `easy-schedule preview --month YYYY-MM --config schedule.yml --calendar calendar.yml --state state.json`：向 stdout 打印 Markdown 表格，不写入轮转状态。
- `easy-schedule export --input dist/schedule-YYYY-MM.csv --format md --out dist/schedule-YYYY-MM.md`：把已经生成的 CSV 排班转换成 Markdown。

如果省略 `--state`，默认状态文件路径为 `.easy-schedule/state.json`。如果状态文件不存在，CLI 会把所有轮转游标视为 `0`，并在 `generate` 成功后创建状态文件。
`preview` 使用同样的默认状态查找逻辑，但不会创建或修改状态文件。

## 配置模型

`schedule.yml` 描述人员、分组、模板和规则。

```yaml
staff:
  staff-001:
    name: staff-001
  staff-002:
    name: staff-002

settings:
  allow_same_day_duplicates: false

groups:
  group-a:
    members: [staff-001, staff-002]
  group-b:
    members: [staff-001, staff-002, staff-015]
  group-c:
    members: [staff-001, staff-002]
  group-d:
    members: [staff-001, staff-002]
  group-e:
    members: [staff-001, staff-002]
  group-f:
    members: [staff-001]

templates:
  lobby_duty:
    name: "大厅值班"
    applies:
      day_types: [workday]
    slots:
      - name: "大厅值班"
        rules:
          - id: lobby-c
            group: group-c
            count: 1
            strategy: group_rotation
          - id: lobby-d
            group: group-d
            count: 1
            strategy: group_rotation
          - id: lobby-e
            group: group-e
            count: 1
            strategy: rotation

  holiday_duty:
    name: "假期值班"
    slots:
      - name: "假期值班"
        rules:
          - id: holiday-saturday
            when:
              rest_day: true
              weekday: saturday
            group: group-f
            count: 1
            strategy: rotation
          - id: holiday-sunday
            when:
              rest_day: true
              weekday: sunday
            group: group-a
            count: 1
            strategy: rotation
          - id: holiday-normal
            when:
              holiday: true
              exclude_tags: [spring_festival, national_day]
            group: group-a
            count: 1
            strategy: rotation
          - id: holiday-major
            when:
              holiday: true
              include_tags: [spring_festival, national_day]
            group: group-b
            count: 1
            strategy: rotation

  morning_evening:
    name: "早晚班"
    applies:
      day_types: [workday]
    slots:
      - name: "早晚班"
        rules:
          - id: morning-evening-workday
            group: group-a
            count: 1
            strategy: rotation
```

`calendar.yml` 描述目标年份和特殊日期分类。`--month YYYY-MM` 中的年份必须与 `calendar.yml` 的 `year` 一致，否则校验和生成都会失败。`dates` 中没有显式配置的日期会按星期推断：周一到周五为 `workday`，周六和周日为 `rest_day`。显式日期配置会覆盖默认推断，用于表达节假日和调休工作日。

```yaml
year: 2026
dates:
  "2026-08-01":
    day_type: rest_day
    tags: []
  "2026-08-02":
    day_type: rest_day
    tags: []
  "2026-08-03":
    day_type: workday
    tags: []
  "2026-10-01":
    day_type: holiday
    tags: [national_day]
```

`state.json` 按规则 id 保存轮转游标。

```json
{
  "rotation": {
    "lobby-c": 2,
    "holiday-sunday": 5,
    "morning-evening-workday": 8
  }
}
```

## 规则匹配

对目标月份的每一天：

1. 根据 `calendar.yml` 构建 `DayContext`，包含 ISO 日期、星期、`day_type` 和标签。如果日期不在 `calendar.yml` 中，则按星期推断 `day_type`，标签为空数组。
2. 判断模板级 `applies` 条件。如果模板没有 `applies`，则默认模板可用。
3. 判断规则级 `when` 条件。如果规则没有 `when`，则继承模板可用性。
4. 规则只有在所有声明条件都成立时才匹配：
   - `day_types` 包含当天的日期类型。
   - `rest_day` 匹配 `day_type == rest_day`。
   - `holiday` 匹配 `day_type == holiday`。
   - `weekday` 匹配当天实际星期。
   - `include_tags` 至少命中一个当天标签。
   - `exclude_tags` 没有命中任何当天标签。

匹配后的规则按声明顺序处理：先按 `schedule.yml` 中模板顺序，再按模板内 slot 顺序，最后按 slot 内规则顺序。这个顺序属于公开行为，因为同日重复人员拦截会影响后续规则。

## 分配算法

第一版使用确定性轮转。

对每条匹配规则：

1. 解析规则对应的分组成员。
2. 从状态文件读取规则游标，默认值为 `0`。
3. 从游标位置开始遍历分组成员，直到选出 `count` 个可分配人员。
4. 除非 `settings.allow_same_day_duplicates` 为 `true`，否则跳过当天已经被其他班次分配的人员。
5. 按选中人数推进游标。
6. 记录排班元数据：日期、模板、班次、规则 id、分组 id、人员 id 和人员姓名。

如果算法无法找到足够的可分配人员，生成失败，并输出清晰错误，包含日期、规则、分组、需要人数和可用候选人。

默认配置禁止同一天重复分配同一人员：

```yaml
settings:
  allow_same_day_duplicates: false
```

## 校验

`validate` 和 `generate` 都会执行 schema 校验和语义校验：

- 每个分组成员必须存在于 `staff`。
- 每条规则引用的分组必须存在，并且成员数至少为 `count`。
- 每条规则必须有稳定的 `id`。
- `count` 必须是正整数。
- 支持的策略为 `rotation` 和 `group_rotation`；第一版二者都映射为确定性轮转，但使用各自独立的规则游标。
- 日历日期必须是合法 ISO 日期，并且与声明年份一致。
- `--month` 中的年份必须与 `calendar.yml` 的 `year` 一致。
- `day_type` 必须是 `workday`、`rest_day` 或 `holiday`。
- 规则条件必须使用支持的星期；标签值不限定枚举，只校验为非空字符串。
- 默认禁止同一天重复分配同一人员。
- `settings.allow_same_day_duplicates` 省略时默认为 `false`。

## 输出

CSV 字段：

- `date`
- `weekday`
- `day_type`
- `tags`
- `template`
- `slot`
- `rule_id`
- `group`
- `staff_id`
- `staff_name`

Markdown 预览按日期和模板聚合排班，便于和源规则表对照。

## 错误处理

对于预期内的用户错误，CLI 应优先输出可行动的错误信息，而不是直接打印堆栈。例如：

- `Rule holiday-major references unknown group group-b.`
- `2026-10-01 holiday-major requires 1 staff from group-b, but no candidate is available after same-day conflict checks.`
- `calendar.yml contains 2025-12-31, but the declared year is 2026.`

开启 debug 标志时，非预期程序错误可以输出堆栈。

## 测试策略

单元测试：

- 解析和校验示例 YAML。
- 匹配工作日、休息日、普通节假日、春节和国庆条件。
- 按轮转选择人员并持久化游标。
- 检测同日重复排班冲突。

集成测试：

- 使用夹具配置生成一个示例月份。
- 预览输出时不修改状态。
- 生成输出并验证状态更新。
- 无法满足规则时失败，并输出有用错误。

## 推荐实现栈

使用 Node.js 和 TypeScript：

- `commander` 处理 CLI 命令。
- `yaml` 解析 YAML。
- `zod` 做 schema 校验。
- 使用 Node 内置的 `fs`、`path`，测试框架可用 `node:test` 或 Vitest。

项目可从一个小型 package 开始，按职责拆成以下模块：

- `src/cli.ts`：命令定义。
- `src/config.ts`：文件加载与校验。
- `src/calendar.ts`：日期展开和日上下文。
- `src/rules.ts`：规则匹配。
- `src/rotation.ts`：确定性选择和游标更新。
- `src/generate.ts`：生成流程编排。
- `src/exporters.ts`：CSV 和 Markdown 输出。
