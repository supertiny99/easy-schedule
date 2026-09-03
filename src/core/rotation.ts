import { UserError } from './errors.js';
import type { RotationState } from './types.js';

export interface SelectFromGroupOptions {
  date: string;
  ruleId: string;
  groupId: string;
  members: string[];
  count: number;
  unavailableStaffIds?: Set<string>;
  state: RotationState;
}

export interface SelectFromGroupResult {
  selectedStaffIds: string[];
  skippedStaffIds: string[];
  startCursor: number;
  nextCursor: number;
}

export function selectFromGroup(options: SelectFromGroupOptions): SelectFromGroupResult {
  const startCursor = normalizeCursor(options.state.rotation[options.ruleId] ?? 0, options.members.length);
  const selectedStaffIds: string[] = [];
  const skippedStaffIds: string[] = [];
  let scanned = 0;
  let cursor = startCursor;

  while (scanned < options.members.length && selectedStaffIds.length < options.count) {
    const staffId = options.members[cursor];
    const isUnavailable = options.unavailableStaffIds?.has(staffId) ?? false;

    if (!isUnavailable) {
      selectedStaffIds.push(staffId);
    } else {
      skippedStaffIds.push(staffId);
    }

    cursor = normalizeCursor(cursor + 1, options.members.length);
    scanned += 1;
  }

  if (selectedStaffIds.length < options.count) {
    throw new UserError(
      `${options.date} ${options.ruleId} requires ${options.count} staff from ${options.groupId}, but no candidate is available after availability checks.`,
    );
  }

  return {
    selectedStaffIds,
    skippedStaffIds,
    startCursor,
    nextCursor: cursor,
  };
}

function normalizeCursor(cursor: number, memberCount: number): number {
  if (memberCount <= 0) {
    return 0;
  }

  return ((cursor % memberCount) + memberCount) % memberCount;
}
