import type { DayContext, MatchedRule, RuleCondition, ScheduleConfig } from './types.js';

export function matchRulesForDay(schedule: ScheduleConfig, day: DayContext): MatchedRule[] {
  const matches: MatchedRule[] = [];

  for (const [templateKey, template] of Object.entries(schedule.templates)) {
    for (const slot of template.slots) {
      for (const rule of slot.rules) {
        if (rule.when && !matchesCondition(rule.when, day)) {
          continue;
        }

        matches.push({
          templateKey,
          templateName: template.name,
          slotName: slot.name,
          rule,
        });
      }
    }
  }

  return matches;
}

function matchesCondition(condition: RuleCondition, day: DayContext): boolean {
  if (condition.day_types && !condition.day_types.includes(day.day_type)) {
    return false;
  }

  if (condition.rest_day !== undefined && condition.rest_day !== (day.day_type === 'rest_day')) {
    return false;
  }

  if (condition.holiday !== undefined && condition.holiday !== (day.day_type === 'holiday')) {
    return false;
  }

  if (condition.weekdays?.length && !condition.weekdays.includes(day.weekday)) {
    return false;
  }

  if (condition.weekday && condition.weekday !== day.weekday) {
    return false;
  }

  if (condition.include_tags && !condition.include_tags.some((tag) => day.tags.includes(tag))) {
    return false;
  }

  if (condition.exclude_tags && condition.exclude_tags.some((tag) => day.tags.includes(tag))) {
    return false;
  }

  return true;
}

export { matchesCondition as conditionMatchesDay };
