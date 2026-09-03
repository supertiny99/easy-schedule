export interface PendingGenerateSchedule {
  type: 'generate_schedule';
  month: string;
  outPath: string;
  statePath: string;
  fullPreview: string;
}

export interface PendingInitImportStaff {
  type: 'init_import_staff';
  namesText: string;
  staffNames: string[];
}

export interface PendingImportStaff {
  type: 'import_staff';
  namesText: string;
  staffNames: string[];
}

export interface PendingUpsertGroup {
  type: 'upsert_group';
  groupName: string;
  members: Array<{ id: string; name: string }>;
}

export interface PendingSelectGroupMembers {
  type: 'select_group_members';
  groupName: string;
  staff: Array<{ id: string; name: string }>;
}

export type PendingAction =
  | PendingGenerateSchedule
  | PendingInitImportStaff
  | PendingImportStaff
  | PendingUpsertGroup
  | PendingSelectGroupMembers;

export type WorkspaceSetupStatus = 'missing_project' | 'missing_staff' | 'missing_groups' | 'missing_rules' | 'ready';

export interface WorkspaceSetup {
  status: WorkspaceSetupStatus;
  workspace: string;
  missingFiles: string[];
}
