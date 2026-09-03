import { expandMonthDays } from './calendar.js';
import { matchRulesForDay } from './rules.js';
import { selectFromGroup } from './rotation.js';
import type { GenerateScheduleOptions, GenerateScheduleResult, RotationState, ScheduleAssignment, ScheduleExplanation } from './types.js';

export function generateSchedule(options: GenerateScheduleOptions): GenerateScheduleResult {
  const nextState: RotationState = {
    rotation: { ...options.state.rotation },
  };
  const assignments: ScheduleAssignment[] = [];
  const explanations: ScheduleExplanation[] = [];

  for (const day of expandMonthDays(options.month, options.calendar)) {
    for (const match of matchRulesForDay(options.schedule, day)) {
      const group = options.schedule.groups[match.rule.group];
      const unavailableStaffIds = new Set(group.members.filter((staffId) => options.schedule.staff[staffId]?.active === false));
      const selection = selectFromGroup({
        date: day.date,
        ruleId: match.rule.id,
        groupId: match.rule.group,
        members: group.members,
        count: match.rule.count,
        unavailableStaffIds,
        state: nextState,
      });

      nextState.rotation[match.rule.id] = selection.nextCursor;
      explanations.push({
        date: day.date,
        template: match.templateName,
        slot: match.slotName,
        rule_id: match.rule.id,
        rule_name: match.rule.name,
        group: match.rule.group,
        start_cursor: selection.startCursor,
        next_cursor: selection.nextCursor,
        selected_staff_ids: selection.selectedStaffIds,
        skipped_staff_ids: selection.skippedStaffIds,
      });

      for (const staffId of selection.selectedStaffIds) {
        const staff = options.schedule.staff[staffId];
        assignments.push({
          date: day.date,
          weekday: day.weekday,
          day_type: day.day_type,
          tags: day.tags,
          template: match.templateName,
          slot: match.slotName,
          rule_id: match.rule.id,
          rule_name: match.rule.name,
          group: match.rule.group,
          staff_id: staffId,
          staff_name: staff.name,
        });
      }
    }
  }

  return {
    assignments,
    nextState,
    explanations,
  };
}
