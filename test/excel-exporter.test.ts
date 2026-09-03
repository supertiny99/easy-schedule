import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import ExcelJS from "exceljs";
import { buildMonthDayRows, exportScheduleToExcelBuffer, exportYearScheduleToExcelBuffer } from "../src/core/excel-exporter.js";
import { createScheduleServices } from "../src/services/schedule-services.js";
import { initProject } from "../src/core/init.js";
import type { CalendarConfig, ScheduleAssignment } from "../src/core/types.js";

const sampleCalendar: CalendarConfig = {
  year: 2026,
  dates: {
    "2026-01-01": { day_type: "holiday", tags: ["new_year", "major_holiday"] },
    "2026-01-04": { day_type: "workday", tags: [] },
  },
};

const sampleAssignments: ScheduleAssignment[] = [
  {
    date: "2026-01-01",
    weekday: "thursday",
    day_type: "holiday",
    tags: ["new_year"],
    template: "假期值班",
    slot: "全天值班",
    rule_id: "r1",
    group: "全员",
    staff_id: "s1",
    staff_name: "赵四",
  },
  {
    date: "2026-01-04",
    weekday: "sunday",
    day_type: "workday",
    tags: [],
    template: "早晚班",
    slot: "早晚班值班",
    rule_id: "r2",
    group: "全员",
    staff_id: "s2",
    staff_name: "韩十四",
  },
  {
    date: "2026-01-04",
    weekday: "sunday",
    day_type: "workday",
    tags: [],
    template: "大厅值班",
    slot: "大厅值班",
    rule_id: "r3",
    group: "男组",
    staff_id: "s3",
    staff_name: "卫十一",
  },
  {
    date: "2026-01-04",
    weekday: "sunday",
    day_type: "workday",
    tags: [],
    template: "大厅值班",
    slot: "大厅值班",
    rule_id: "r4",
    group: "女组",
    staff_id: "s4",
    staff_name: "吴七",
  },
];

test("buildMonthDayRows converts assignments to print table format", () => {
  const rows = buildMonthDayRows("2026-01", sampleAssignments, sampleCalendar);
  assert.equal(rows.length, 31);

  const day1 = rows[0];
  assert.equal(day1.date, "2026-01-01");
  assert.equal(day1.weekday, "周四");
  assert.equal(day1.dailyDuty, "赵四");
  assert.equal(day1.hallDuty, "");
  assert.equal(day1.dayTypeLabel, "节假日");
  assert.equal(day1.note, "元旦");

  const day4 = rows[3];
  assert.equal(day4.date, "2026-01-04");
  assert.equal(day4.weekday, "周日");
  assert.equal(day4.dailyDuty, "韩十四");
  assert.equal(day4.hallDuty, "卫十一、吴七");
  assert.equal(day4.dayTypeLabel, "工作日");
  assert.equal(day4.note, "调休");
});

test("exportScheduleToExcelBuffer generates a valid Excel workbook with formatted cells", async () => {
  const buffer = await exportScheduleToExcelBuffer("2026-01", sampleAssignments, sampleCalendar, {
    organizationName: "示例社区",
  });

  assert.ok(buffer instanceof Buffer);
  assert.ok(buffer.length > 0);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);

  const sheet = wb.getWorksheet("1月");
  assert.ok(sheet);

  // Check title
  const titleCell = sheet.getCell("A1");
  assert.equal(titleCell.value, "示例社区2026年1月值班表");

  // Check header
  assert.equal(sheet.getCell("A2").value, "日期");
  assert.equal(sheet.getCell("B2").value, "星期");
  assert.equal(sheet.getCell("C2").value, "日常值班");
  assert.equal(sheet.getCell("D2").value, "大厅值班");
  assert.equal(sheet.getCell("E2").value, "日期类型");
  assert.equal(sheet.getCell("F2").value, "备注");

  // Check row 3 (2026-01-01)
  assert.equal(sheet.getCell("A3").value, "2026-01-01");
  assert.equal(sheet.getCell("B3").value, "周四");
  assert.equal(sheet.getCell("C3").value, "赵四");
  assert.equal(sheet.getCell("D3").value, "");
  assert.equal(sheet.getCell("E3").value, "节假日");
  assert.equal(sheet.getCell("F3").value, "元旦");
});

test("schedule services exportExcel generates month and year xlsx files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "easy-schedule-excel-svc-"));
  await initProject(dir);

  const svc = createScheduleServices({ workspace: dir });
  
  // Export month
  const monthResult = await svc.exportExcel({ month: "2026-08" });
  assert.ok(monthResult.outPath.endsWith(".xlsx"));
  assert.equal(monthResult.month, "2026-08");

  // Export year
  const yearResult = await svc.exportExcel({ year: 2026 });
  assert.ok(yearResult.outPath.endsWith(".xlsx"));
  assert.equal(yearResult.year, 2026);
});
