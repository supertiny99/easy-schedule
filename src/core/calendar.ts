import type { CalendarConfig, DayContext, DayType, Weekday } from './types.js';

const weekdays: Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function expandMonthDays(month: string, calendar: CalendarConfig): DayContext[] {
  const [yearText, monthText] = month.split('-');
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const days: DayContext[] = [];

  for (let date = new Date(Date.UTC(year, monthIndex, 1)); date.getUTCMonth() === monthIndex; date = addUtcDay(date)) {
    const isoDate = date.toISOString().slice(0, 10);
    const weekday = weekdays[date.getUTCDay()];
    const explicit = calendar.dates[isoDate];
    const dayType: DayType = explicit?.day_type ?? inferDayType(weekday);

    days.push({
      date: isoDate,
      weekday,
      day_type: dayType,
      tags: explicit?.tags ?? [],
    });
  }

  return days;
}

function inferDayType(weekday: Weekday): DayType {
  return weekday === 'saturday' || weekday === 'sunday' ? 'rest_day' : 'workday';
}

function addUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}
