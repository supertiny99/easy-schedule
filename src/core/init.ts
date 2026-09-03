import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from './errors.js';

export interface InitProjectOptions {
  calendarContent?: string;
}

export async function initProject(dir: string, options: InitProjectOptions = {}): Promise<void> {
  await mkdir(join(dir, '.easy-schedule'), { recursive: true });
  await writeNewFile(join(dir, 'schedule.yml'), sampleSchedule);
  await writeNewFile(join(dir, 'calendar.yml'), options.calendarContent ?? sampleCalendar);
  await writeNewFile(join(dir, '.easy-schedule', 'state.json'), `${JSON.stringify({ rotation: {} }, null, 2)}\n`);
}

async function writeNewFile(path: string, content: string): Promise<void> {
  try {
    await writeFile(path, content, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new UserError(`refusing to overwrite existing file ${path}`);
    }

    throw error;
  }
}

const sampleSchedule = `# 排班规则示例。人员、分组和规则 id 可按实际情况调整。
staff:
  staff-001:
    name: 张一
  staff-002:
    name: 李二
  staff-003:
    name: 王三
  staff-004:
    name: 赵四
  staff-005:
    name: 陈五
  staff-006:
    name: 周六
  staff-007:
    name: 吴七
  staff-008:
    name: 郑八
  staff-010:
    name: 孙十
  staff-011:
    name: 钱十一
  staff-012:
    name: 何十二
  staff-013:
    name: 高十三
  staff-015:
    name: 罗十五
  staff-016:
    name: 刘十六

groups:
  假期A组:
    members: [staff-008, staff-010, staff-011, staff-012, staff-013, staff-001, staff-002, staff-003, staff-004, staff-005, staff-006, staff-007]
  重大节假日组:
    members: [staff-001, staff-002, staff-003, staff-004, staff-005, staff-006, staff-007, staff-008, staff-010, staff-011, staff-012, staff-013, staff-015]
  大厅A组:
    members: [staff-011, staff-013, staff-004, staff-006]
  大厅B组:
    members: [staff-007, staff-010, staff-012, staff-002, staff-003, staff-005]
  大厅C组:
    members: [staff-008, staff-001]
  周六值班组:
    members: [staff-016]

templates:
  lobby_duty:
    name: 大厅值班
    slots:
      - name: 大厅值班
        rules:
          - id: 大厅A组轮转
            when:
              day_types: [workday]
            group: 大厅A组
            count: 1
          - id: 大厅B组轮转
            when:
              day_types: [workday]
            group: 大厅B组
            count: 1
          - id: 大厅C组轮转
            when:
              day_types: [workday]
            group: 大厅C组
            count: 1

  holiday_duty:
    name: 假期值班
    slots:
      - name: 假期值班
        rules:
          - id: 周六休息日值班
            when:
              day_types: [rest_day]
              weekdays: [saturday]
            group: 周六值班组
            count: 1
          - id: 周日休息日值班
            when:
              day_types: [rest_day]
              weekdays: [sunday]
            group: 假期A组
            count: 1
          - id: 普通节假日值班
            when:
              day_types: [holiday]
              exclude_tags: [spring_festival, national_day]
            group: 假期A组
            count: 1
          - id: 春节国庆值班
            when:
              day_types: [holiday]
              include_tags: [spring_festival, national_day]
            group: 重大节假日组
            count: 1

  morning_evening:
    name: 早晚班
    slots:
      - name: 早晚班
        rules:
          - id: 工作日早晚班
            when:
              day_types: [workday]
            group: 假期A组
            count: 1
`;

const sampleCalendar = `# 未列出的日期会按星期推断：周一至周五为 workday，周六周日为 rest_day。
year: 2026
dates:
  "2026-08-15":
    day_type: holiday
    tags: [ordinary_holiday]
  "2026-10-01":
    day_type: holiday
    tags: [national_day]
`;
