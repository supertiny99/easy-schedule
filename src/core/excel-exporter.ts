import ExcelJS from "exceljs";
import type { CalendarConfig, ScheduleAssignment } from "./types.js";

export interface ExcelExportOptions {
  organizationName?: string;
  titleSuffix?: string;
}

export interface DayScheduleRow {
  date: string;
  weekday: string;
  dailyDuty: string;
  hallDuty: string;
  dayTypeLabel: string;
  note: string;
}

const weekdayZhMap: Record<string, string> = {
  monday: "周一",
  tuesday: "周二",
  wednesday: "周三",
  thursday: "周四",
  friday: "周五",
  saturday: "周六",
  sunday: "周日",
};

const dayTypeZhMap: Record<string, string> = {
  workday: "工作日",
  rest_day: "休息日",
  holiday: "节假日",
};

const tagLabelMap: Record<string, string> = {
  new_year: "元旦",
  spring_festival: "春节",
  qingming: "清明节",
  tomb_sweeping: "清明节",
  labor_day: "劳动节",
  dragon_boat: "端午节",
  mid_autumn: "中秋节",
  national_day: "国庆节",
  victory_day: "抗战胜利日",
  major_holiday: "重大节日",
  adjusted_workday: "调休",
  make_up_workday: "调休",
};

export function buildMonthDayRows(
  month: string,
  assignments: ScheduleAssignment[],
  calendar?: CalendarConfig,
): DayScheduleRow[] {
  const [yearStr, monthStr] = month.split("-");
  const year = parseInt(yearStr, 10);
  const m = parseInt(monthStr, 10);
  const daysInMonth = new Date(year, m, 0).getDate();

  const assignmentsByDate = new Map<string, ScheduleAssignment[]>();
  for (const a of assignments) {
    const list = assignmentsByDate.get(a.date) ?? [];
    list.push(a);
    assignmentsByDate.set(a.date, list);
  }

  const rows: DayScheduleRow[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${yearStr}-${monthStr.padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dayItems = assignmentsByDate.get(dateStr) ?? [];

    const dateObj = new Date(year, m - 1, day);
    const dayOfWeekIndex = dateObj.getDay(); // 0 is sunday, 1 is monday...
    const weekdayKey = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][dayOfWeekIndex];
    const weekdayZh = weekdayZhMap[weekdayKey] ?? "";

    const calEntry = calendar?.dates?.[dateStr];
    const rawDayType = dayItems[0]?.day_type ?? calEntry?.day_type ?? (dayOfWeekIndex === 0 || dayOfWeekIndex === 6 ? "rest_day" : "workday");
    const dayTypeLabel = dayTypeZhMap[rawDayType] ?? "工作日";

    // Separate assignments into daily (早晚班/日常/假期) and hall (大厅值班)
    const hallStaffNames: string[] = [];
    const dailyStaffNames: string[] = [];

    for (const item of dayItems) {
      const isHall =
        item.template.includes("大厅") ||
        item.slot.includes("大厅") ||
        item.group.includes("大厅") ||
        item.group === "男组" ||
        item.group === "女组" ||
        item.group === "副职组";

      if (isHall) {
        if (!hallStaffNames.includes(item.staff_name)) {
          hallStaffNames.push(item.staff_name);
        }
      } else {
        if (!dailyStaffNames.includes(item.staff_name)) {
          dailyStaffNames.push(item.staff_name);
        }
      }
    }

    // Build note from calendar tags or overrides
    let note = "";
    if (calEntry) {
      if (calEntry.tags && calEntry.tags.length > 0) {
        const tagNames = calEntry.tags
          .map((t) => tagLabelMap[t] || t)
          .filter((t) => t !== "重大节日");
        if (tagNames.length > 0) {
          note = tagNames.join(" ");
        }
      }
      if (!note && calEntry.day_type === "workday" && (dayOfWeekIndex === 0 || dayOfWeekIndex === 6)) {
        note = "调休";
      }
    }

    rows.push({
      date: dateStr,
      weekday: weekdayZh,
      dailyDuty: dailyStaffNames.join("、"),
      hallDuty: hallStaffNames.join("、"),
      dayTypeLabel,
      note,
    });
  }

  return rows;
}

export async function createScheduleWorkbook(
  monthRowsMap: Map<string, DayScheduleRow[]>,
  options: ExcelExportOptions = {},
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Easy Schedule";
  workbook.lastModifiedBy = "Easy Schedule";
  workbook.created = new Date();
  workbook.modified = new Date();

  const orgName = options.organizationName ?? "";
  const titleSuffix = options.titleSuffix ?? "值班表";

  const borderStyle: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FFD0D5DD" } },
    left: { style: "thin", color: { argb: "FFD0D5DD" } },
    bottom: { style: "thin", color: { argb: "FFD0D5DD" } },
    right: { style: "thin", color: { argb: "FFD0D5DD" } },
  };

  for (const [month, rows] of monthRowsMap.entries()) {
    const [yearStr, monthStr] = month.split("-");
    const sheetName = `${parseInt(monthStr, 10)}月`;
    const worksheet = workbook.addWorksheet(sheetName, {
      pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
    });

    // Column widths
    worksheet.columns = [
      { key: "date", width: 13 },
      { key: "weekday", width: 8 },
      { key: "dailyDuty", width: 12 },
      { key: "hallDuty", width: 28 },
      { key: "dayTypeLabel", width: 11 },
      { key: "note", width: 22 },
    ];

    // Row 1: Main Title (Merged A1:F1)
    const titleText = `${orgName}${yearStr}年${parseInt(monthStr, 10)}月${titleSuffix}`;
    worksheet.mergeCells("A1:F1");
    const titleCell = worksheet.getCell("A1");
    titleCell.value = titleText;
    titleCell.font = { name: "黑体", size: 16, bold: true, color: { argb: "FF1E293B" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    worksheet.getRow(1).height = 36;

    // Row 2: Headers
    const headers = ["日期", "星期", "日常值班", "大厅值班", "日期类型", "备注"];
    const headerRow = worksheet.getRow(2);
    headerRow.height = 26;
    headers.forEach((h, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: "黑体", size: 11, bold: true, color: { argb: "FF334155" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFF1F5F9" },
      };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = borderStyle;
    });

    // Data rows
    rows.forEach((r, idx) => {
      const rowNum = idx + 3;
      const row = worksheet.getRow(rowNum);
      row.height = 22;

      row.getCell(1).value = r.date;
      row.getCell(2).value = r.weekday;
      row.getCell(3).value = r.dailyDuty;
      row.getCell(4).value = r.hallDuty;
      row.getCell(5).value = r.dayTypeLabel;
      row.getCell(6).value = r.note;

      const isHoliday = r.dayTypeLabel === "节假日";
      const isRest = r.dayTypeLabel === "休息日";

      for (let c = 1; c <= 6; c++) {
        const cell = row.getCell(c);
        cell.font = { name: "宋体", size: 11, color: { argb: "FF1E293B" } };
        cell.alignment = {
          horizontal: c === 4 ? "center" : "center",
          vertical: "middle",
          wrapText: true,
        };
        cell.border = borderStyle;

        if (isHoliday) {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFFFF1F2" },
          };
        } else if (isRest) {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFF8FAFC" },
          };
        }
      }
    });
  }

  return workbook;
}

export async function exportScheduleToExcelBuffer(
  month: string,
  assignments: ScheduleAssignment[],
  calendar?: CalendarConfig,
  options?: ExcelExportOptions,
): Promise<Buffer> {
  const rows = buildMonthDayRows(month, assignments, calendar);
  const map = new Map([[month, rows]]);
  const wb = await createScheduleWorkbook(map, options);
  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function exportYearScheduleToExcelBuffer(
  year: number,
  allAssignmentsByMonth: Map<string, ScheduleAssignment[]>,
  calendar?: CalendarConfig,
  options?: ExcelExportOptions,
): Promise<Buffer> {
  const monthRowsMap = new Map<string, DayScheduleRow[]>();
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, "0")}`;
    const assignments = allAssignmentsByMonth.get(month) ?? [];
    const rows = buildMonthDayRows(month, assignments, calendar);
    monthRowsMap.set(month, rows);
  }

  const wb = await createScheduleWorkbook(monthRowsMap, options);
  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
