import { defineStore } from 'pinia';
import { getApi } from '../api';
import type { DescribeMonthResult } from '../../../src/services/types.js';
import { useWorkspaceStore } from './workspace';


interface ScheduleState {
  month: string | null;
  description: DescribeMonthResult | null;
  loading: boolean;
  error: string | null;
  generating: boolean;
  lastGenerated: { month: string; outPath: string; statePath: string; format: string } | null;
}

export const useScheduleStore = defineStore('schedule', {
  state: (): ScheduleState => ({
    month: null,
    description: null,
    loading: false,
    error: null,
    generating: false,
    lastGenerated: null,
  }),

  getters: {
    status: (state) => state.description?.status ?? 'draft',
    isScheduled: (state) => Boolean(state.description?.isScheduled),
    isArchived: (state) => Boolean(state.description?.isArchived),
    canUndo: (state) => Boolean(state.description?.canUndo),
  },
  actions: {
    async loadMonth(month: string, preferArchive = true) {
      this.loading = true;
      this.error = null;
      this.month = month;
      try {
        this.description = await getApi().describeMonth(month, preferArchive);
      } catch (error) {
        this.description = null;
        this.error = error instanceof Error ? error.message : String(error);
      } finally {
        this.loading = false;
      }
    },
    async forcePreview(month: string) {
      await this.loadMonth(month, false);
    },
    async generateCurrentMonth() {
      if (!this.month) {
        throw new Error('请先选择月份。');
      }

      const workspaceStore = useWorkspaceStore();
      this.generating = true;
      try {
        const result = await getApi().generateSchedule(this.month);
        this.lastGenerated = { month: this.month, ...result };
        await workspaceStore.refresh();
        await this.loadMonth(this.month);
        const fillHint = result.filledMonths?.length ? `，并自动补齐了 ${result.filledMonths.join('、')} 的排班` : '';
        workspaceStore.showToast('success', `已生成 ${this.month} 排班：${result.outPath}${fillHint}`);
        return result;
      } finally {
        this.generating = false;
      }
    },
    async skipAndShift(input: {
      date: string;
      slot: string;
      ruleId?: string;
      staffId: string;
      cascade?: boolean;
    }) {
      if (!this.month) throw new Error('请先选择月份。');
      const workspaceStore = useWorkspaceStore();
      this.loading = true;
      try {
        const res = await getApi().skipAndShift({
          month: this.month,
          ...input,
        });
        await workspaceStore.refresh();
        await this.loadMonth(this.month);
        const nextHint = res.nextDutyDate ? `，${res.skippedStaffName} 顺延至 ${res.nextDutyDate} 值班` : '';
        const cascadeHint = res.cascadedMonths && res.cascadedMonths.length > 0 ? `，后续已排月份（${res.cascadedMonths.join('、')}）已全自动联动同步更新` : '';
        workspaceStore.showToast('success', `已设置 ${input.date}【${input.slot}】轮空${nextHint}${cascadeHint}。`);
        return res;
      } finally {
        this.loading = false;
      }
    },
    async undoCurrentMonth() {
      if (!this.month) throw new Error('请先选择月份。');
      const workspaceStore = useWorkspaceStore();
      this.loading = true;
      try {
        const res = await getApi().undoSchedule({ month: this.month });
        await workspaceStore.refresh();
        await this.loadMonth(this.month);
        const cascadeHint = res.cascadedRestoredMonths && res.cascadedRestoredMonths.length > 0 ? `，联动恢复了 ${res.cascadedRestoredMonths.join('、')} 排班` : '';
        workspaceStore.showToast('success', `已成功撤销操作：${res.restoredDescription}${cascadeHint}`);
        return res;
      } finally {
        this.loading = false;
      }
    },
    async setMonthArchived(archived: boolean) {
      if (!this.month) throw new Error('请先选择月份。');
      const workspaceStore = useWorkspaceStore();
      this.loading = true;
      try {
        const res = await getApi().setMonthArchived({ month: this.month, archived });
        await workspaceStore.refresh();
        await this.loadMonth(this.month);
        workspaceStore.showToast('success', archived ? `已将 ${this.month} 排班归档封存。` : `已解除 ${this.month} 排班的归档锁定。`);
        return res;
      } finally {
        this.loading = false;
      }
    },
  },
});
