import { defineStore } from 'pinia';
import { getApi, type RecentWorkspace } from '../api';
import type { CalendarConfig, ScheduleConfig } from '../../../src/core/types.js';
import type { ScheduleOutputsResult, StaffListResult, WorkspaceSetup } from '../../../src/services/types.js';

export type AppView = 'dashboard' | 'staff' | 'groups' | 'rules' | 'calendar' | 'preview' | 'settings' | 'guide';

interface WorkspaceState {
  workspacePath: string | null;
  workspaceName: string;
  setup: WorkspaceSetup | null;
  schedule: ScheduleConfig | null;
  calendar: CalendarConfig | null;
  staffList: StaffListResult | null;
  outputs: ScheduleOutputsResult | null;
  recents: RecentWorkspace[];
  loading: boolean;
  error: string | null;
  currentView: AppView;
  toast: { kind: 'success' | 'error'; text: string } | null;
}

let unsubscribeWorkspaceChanged: (() => void) | undefined;

export const useWorkspaceStore = defineStore('workspace', {
  state: (): WorkspaceState => ({
    workspacePath: null,
    workspaceName: '',
    setup: null,
    schedule: null,
    calendar: null,
    staffList: null,
    outputs: null,
    recents: [],
    loading: false,
    error: null,
    currentView: 'dashboard',
    toast: null,
  }),
  getters: {
    status: (state) => state.setup?.status ?? null,
    templateCount(): number {
      if (!this.schedule?.templates) {
        return 0;
      }
      return Object.keys(this.schedule.templates).length;
    },
    ruleCount(): number {
      if (!this.schedule) {
        return 0;
      }

      return Object.values(this.schedule.templates).reduce(
        (total, template) => total + template.slots.reduce((slotTotal, slot) => slotTotal + slot.rules.length, 0),
        0,
      );
    },
  },
  actions: {
    showToast(kind: 'success' | 'error', text: string) {
      this.toast = { kind, text };
      setTimeout(() => {
        this.toast = null;
      }, 3200);
    },
    navigate(view: AppView) {
      this.currentView = view;
    },
    async loadRecents() {
      const result = await getApi().listRecentWorkspaces();
      this.recents = result.recentWorkspaces;
    },
    async removeRecent(path: string) {
      const result = await getApi().removeRecentWorkspace(path);
      this.recents = result.recentWorkspaces;
    },
    async openWorkspace(path: string) {
      this.loading = true;
      this.error = null;
      try {
        const setup = await getApi().openWorkspace(path);
        this.workspacePath = setup.workspace;
        this.workspaceName = setup.workspace.split(/[/\\]/).filter(Boolean).pop() ?? setup.workspace;
        this.currentView = 'dashboard';
        this.subscribeWorkspaceChanged();
        await this.refresh();
        await this.loadRecents();
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error);
      } finally {
        this.loading = false;
      }
    },
    async createWorkspace(parentDir: string, name: string) {
      this.loading = true;
      this.error = null;
      try {
        const setup = await getApi().createWorkspace(parentDir, name);
        this.workspacePath = setup.workspace;
        this.workspaceName = name;
        this.currentView = 'dashboard';
        this.subscribeWorkspaceChanged();
        await this.refresh();
        await this.loadRecents();
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error);
      } finally {
        this.loading = false;
      }
    },
    closeWorkspace() {
      unsubscribeWorkspaceChanged?.();
      unsubscribeWorkspaceChanged = undefined;
      this.workspacePath = null;
      this.workspaceName = '';
      this.setup = null;
      this.schedule = null;
      this.calendar = null;
      this.staffList = null;
      this.outputs = null;
      this.error = null;
    },
    subscribeWorkspaceChanged() {
      unsubscribeWorkspaceChanged?.();
      unsubscribeWorkspaceChanged = getApi().onWorkspaceChanged(() => {
        void this.refresh();
      });
    },
    async refresh() {
      if (!this.workspacePath) {
        return;
      }

      const api = getApi();
      const setup = await api.getWorkspaceStatus();
      this.setup = setup;

      if (setup.status === 'missing_project') {
        this.schedule = null;
        this.calendar = null;
        this.staffList = null;
        this.outputs = null;
        return;
      }

      const [scheduleResult, calendarResult, staffResult, outputsResult] = await Promise.allSettled([
        api.readSchedule(),
        api.readCalendar(),
        api.listStaff(),
        api.listScheduleOutputs(),
      ]);

      this.schedule = scheduleResult.status === 'fulfilled' ? scheduleResult.value.schedule : null;
      this.calendar = calendarResult.status === 'fulfilled' ? calendarResult.value.calendar : null;
      this.staffList = staffResult.status === 'fulfilled' ? staffResult.value : null;
      this.outputs = outputsResult.status === 'fulfilled' ? outputsResult.value : null;

      const failed = [scheduleResult, calendarResult, staffResult, outputsResult].find(
        (result) => result.status === 'rejected',
      ) as PromiseRejectedResult | undefined;
      this.error = failed ? String(failed.reason instanceof Error ? failed.reason.message : failed.reason) : null;
    },
    async initializeProject(holidayYear?: number) {
      const result = await getApi().initializeProject(holidayYear);
      await this.refresh();
      return result;
    },
    async importStaffNames(namesText: string) {
      const result = await getApi().importStaffNames(namesText);
      await this.refresh();
      return result;
    },
    async upsertStaff(input: { id?: string; name: string; active?: boolean }) {
      const result = await getApi().upsertStaff(input);
      await this.refresh();
      return result;
    },
    async upsertGroup(input: { name: string; members: string[] }) {
      const result = await getApi().upsertGroup(input);
      await this.refresh();
      return result;
    },
    async upsertTemplate(input: Parameters<ReturnType<typeof getApi>['upsertTemplate']>[0]) {
      const result = await getApi().upsertTemplate(input);
      await this.refresh();
      return result;
    },
    async deleteTemplate(input: Parameters<ReturnType<typeof getApi>['deleteTemplate']>[0]) {
      const result = await getApi().deleteTemplate(input);
      await this.refresh();
      return result;
    },
    async upsertSlot(input: Parameters<ReturnType<typeof getApi>['upsertSlot']>[0]) {
      const result = await getApi().upsertSlot(input);
      await this.refresh();
      return result;
    },
    async deleteSlot(input: Parameters<ReturnType<typeof getApi>['deleteSlot']>[0]) {
      const result = await getApi().deleteSlot(input);
      await this.refresh();
      return result;
    },
    async upsertRule(input: Parameters<ReturnType<typeof getApi>['upsertRule']>[0]) {
      const result = await getApi().upsertRule(input);
      await this.refresh();
      return result;
    },
    async deleteRule(input: Parameters<ReturnType<typeof getApi>['deleteRule']>[0]) {
      const result = await getApi().deleteRule(input);
      await this.refresh();
      return result;
    },
    async upsertCalendarDate(input: { date: string; dayType: 'workday' | 'rest_day' | 'holiday'; tags?: string[] }) {
      const result = await getApi().upsertCalendarDate(input);
      await this.refresh();
      return result;
    },
    async removeCalendarDate(date: string) {
      const result = await getApi().removeCalendarDate(date);
      await this.refresh();
      return result;
    },
    async syncHolidayCalendar(input?: { year?: number; provider?: string; sourceUrl?: string }) {
      this.loading = true;
      try {
        const result = await getApi().syncHolidayCalendar(input);
        await this.refresh();
        return result;
      } finally {
        this.loading = false;
      }
    },
    async importHolidayCalendar(input: { content: string; year?: number; sourceName?: string }) {
      this.loading = true;
      try {
        const result = await getApi().importHolidayCalendar(input);
        await this.refresh();
        return result;
      } finally {
        this.loading = false;
      }
    },
    async previewHolidayCalendar(input: {
      content?: string;
      year?: number;
      provider?: string;
      sourceUrl?: string;
      sourceName?: string;
    }) {
      return getApi().previewHolidayCalendar(input);
    },
    async getBuiltinHolidayYears() {
      return getApi().getBuiltinHolidayYears();
    },
    async selectHolidayFile() {
      return getApi().selectHolidayFile();
    },
    async revealPath(relativePath: string) {
      await getApi().revealPath(relativePath);
    },
    async deleteOutput(input: { path?: string; month?: string }) {
      this.loading = true;
      try {
        const result = await getApi().deleteScheduleOutput(input);
        await this.refresh();
        const cascadeText =
          result.cascadedMonths.length > 0 ? `，并已按新轮次级联重排 ${result.cascadedMonths.join('、')} 的排班` : '';
        this.showToast('success', `已删除 ${result.deletedCount} 个排班归档文件${cascadeText}。`);
        return result;
      } catch (err) {
        this.showToast('error', err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        this.loading = false;
      }
    },
  },
});
