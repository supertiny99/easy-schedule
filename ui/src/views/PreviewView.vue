<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { storeToRefs } from 'pinia';
import {
  Eye,
  Lock,
  Unlock,
  CheckCircle2,
  CircleDot,
  FileText,
  RotateCcw,
  RefreshCw,
  FolderOpen,
  Trash2,
  FileSpreadsheet,
  Calendar,
  Send,
  Table,
  Layers,
  Sparkles,
  Loader2,
  Pencil,
  Wrench,
  SkipForward,
  ClipboardList,
  ArrowRight,
  Link2,
  AlertTriangle,
  XCircle,
  Pin,
  Lightbulb,
  BarChart3,
  CalendarDays,
  Undo2,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '../stores/workspace';
import { useScheduleStore } from '../stores/schedule';
import { useFeaturesStore } from '../stores/features';
import { buildMonthGrid, dayTypeLabels, getHolidayBadgeLabel, weekdayLabels } from '../lib/month';
import type { DayContext, ScheduleAssignment, ScheduleExplanation } from '../../../src/core/types.js';
import { expandMonthDays } from '../../../src/core/calendar.js';
import { matchRulesForDay } from '../../../src/core/rules.js';
import type { SyncFeishuCalendarResult } from '../../../src/services/types.js';
import ModalDialog from '../components/ModalDialog.vue';
import { getApi } from '../api';

const store = useWorkspaceStore();
const scheduleStore = useScheduleStore();
const featuresStore = useFeaturesStore();
const { calendar, setup, outputs } = storeToRefs(store);
const { feishuEnabled } = storeToRefs(featuresStore);
const { month, description, loading, error, generating } = storeToRefs(scheduleStore);

const selectedMonth = ref('');
const detailDay = ref<string | null>(null);
const confirmOpen = ref(false);
const deleteArchiveOpen = ref(false);
const deletingArchive = ref(false);
const exportingExcel = ref(false);
const exportingIcs = ref(false);
const feishuMatchResult = ref<Extract<SyncFeishuCalendarResult, { status: 'needs_matching' }> | null>(null);
const feishuSelections = ref<Record<string, string>>({});
const savingFeishuMatches = ref(false);
const bitableModalOpen = ref(false);
const bitableAppToken = ref(localStorage.getItem('feishu_bitable_app_token') || '');
const bitableTableId = ref(localStorage.getItem('feishu_bitable_schedule_table_id') || '');
const syncingBitable = ref(false);

function openBitableSyncModal() {
  bitableAppToken.value = localStorage.getItem('feishu_bitable_app_token') || '';
  bitableTableId.value = localStorage.getItem('feishu_bitable_schedule_table_id') || '';
  bitableModalOpen.value = true;
}

async function confirmSyncBitable() {
  if (!bitableAppToken.value.trim() || !bitableTableId.value.trim()) {
    store.showToast('error', '请填写多维表格 App Token 和排班明细表 Table ID。');
    return;
  }
  localStorage.setItem('feishu_bitable_app_token', bitableAppToken.value.trim());
  localStorage.setItem('feishu_bitable_schedule_table_id', bitableTableId.value.trim());

  syncingBitable.value = true;
  try {
    const api = getApi();
    if (!api.syncFeishuBitable) {
      throw new Error('当前环境不支持 syncFeishuBitable 接口');
    }
    const res = await api.syncFeishuBitable({
      month: selectedMonth.value,
      appToken: bitableAppToken.value.trim(),
      tableId: bitableTableId.value.trim(),
      mode: 'replace',
    });
    bitableModalOpen.value = false;
    store.showToast(
      'success',
      `已成功将 ${res.month} 排班同步至飞书多维表格！写入记录 ${res.syncedCount} 条${res.deletedCount > 0 ? `（清理旧记录 ${res.deletedCount} 条）` : ''}。`,
    );
  } catch (err) {
    store.showToast('error', `同步多维表格失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    syncingBitable.value = false;
  }
}

const currentYear = computed(() => {
  if (selectedMonth.value && selectedMonth.value.includes('-')) {
    return parseInt(selectedMonth.value.slice(0, 4), 10);
  }
  return calendar.value?.year ?? new Date().getFullYear();
});

const currentMonthNum = computed(() => {
  if (selectedMonth.value && selectedMonth.value.includes('-')) {
    return parseInt(selectedMonth.value.slice(5, 7), 10);
  }
  return new Date().getMonth() + 1;
});

const todayDateStr = computed(() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
});

const currentRealMonthStr = computed(() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
});

const availableYearOptions = computed(() => {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let y = current - 3; y <= current + 4; y++) {
    years.push(y);
  }
  return years;
});

async function selectYear(year: number) {
  selectedMonth.value = `${year}-${String(currentMonthNum.value).padStart(2, '0')}`;
  await loadMonth();
}

async function goToPrevYear() {
  await selectYear(currentYear.value - 1);
}

async function goToNextYear() {
  await selectYear(currentYear.value + 1);
}

async function selectMonthNum(m: number) {
  const year = currentYear.value;
  selectedMonth.value = `${year}-${String(m).padStart(2, '0')}`;
  await loadMonth();
}

async function goToPrevMonth() {
  let y = currentYear.value;
  let m = currentMonthNum.value - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  selectedMonth.value = `${y}-${String(m).padStart(2, '0')}`;
  await loadMonth();
}

async function goToNextMonth() {
  let y = currentYear.value;
  let m = currentMonthNum.value + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  selectedMonth.value = `${y}-${String(m).padStart(2, '0')}`;
  await loadMonth();
}

async function goToThisMonth() {
  selectedMonth.value = currentRealMonthStr.value;
  await loadMonth();
}

function getHolidayTagLabel(day: DayContext): string {
  return getHolidayBadgeLabel(day);
}

function handleKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (description.value?.canUndo && !description.value?.isArchived && !loading.value) {
      e.preventDefault();
      void handleUndo();
    }
  }
  if (e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault();
    void goToPrevMonth();
  }
  if (e.altKey && e.key === 'ArrowRight') {
    e.preventDefault();
    void goToNextMonth();
  }
}

async function exportCurrentMonthExcel() {
  if (!selectedMonth.value) return;
  exportingExcel.value = true;
  try {
    const result = await getApi().exportExcel({ month: selectedMonth.value });
    store.showToast('success', `已成功导出打印版 Excel：${result.outPath}`);
    await getApi().revealPath(result.outPath);
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    exportingExcel.value = false;
  }
}

async function exportYearExcel() {
  exportingExcel.value = true;
  try {
    const year = currentYear.value;
    const result = await getApi().exportExcel({ year });
    store.showToast('success', `已成功导出 ${year} 全年打印版 Excel：${result.outPath}`);
    await getApi().revealPath(result.outPath);
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    exportingExcel.value = false;
  }
}

async function exportCurrentMonthIcs() {
  if (!selectedMonth.value) return;
  exportingIcs.value = true;
  try {
    const result = await getApi().exportIcs({ month: selectedMonth.value });
    store.showToast('success', `已导出日历文件（${result.eventCount} 条值班）：${result.outPath}`);
    await getApi().revealPath(result.outPath);
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    exportingIcs.value = false;
  }
}

const syncingFeishu = ref(false);
const syncProgress = ref<{
  stage: 'auth' | 'directory' | 'calendar' | 'cleanup' | 'creating' | 'done' | 'error';
  current: number;
  total: number;
  message: string;
} | null>(null);
const syncProgressOpen = ref(false);
const syncError = ref<string | null>(null);
const syncResultData = ref<SyncFeishuCalendarResult | null>(null);

onMounted(() => {
  if (getApi().onFeishuSyncProgress) {
    getApi().onFeishuSyncProgress!((p) => {
      syncProgress.value = p;
    });
  }
});

async function syncFeishuMonth() {
  if (!selectedMonth.value) return;
  syncingFeishu.value = true;
  syncError.value = null;
  syncResultData.value = null;
  syncProgressOpen.value = true;
  syncProgress.value = {
    stage: 'auth',
    current: 5,
    total: 100,
    message: '正在连接飞书开放平台身份认证...',
  };

  try {
    const result = await getApi().syncFeishu({ month: selectedMonth.value });
    syncResultData.value = result;
    syncProgress.value = {
      stage: 'done',
      current: 100,
      total: 100,
      message: `同步完成！已成功写入 ${result.createdCount} 条日程。`,
    };
    handleFeishuResult(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    syncError.value = msg;
    syncProgress.value = {
      stage: 'error',
      current: 100,
      total: 100,
      message: `同步失败：${msg}`,
    };
    store.showToast('error', msg);
  } finally {
    syncingFeishu.value = false;
  }
}

function handleFeishuResult(result: SyncFeishuCalendarResult) {
  let message = `已同步 ${result.month} 到飞书：已写入 ${result.createdCount} 条日程并逐一推送给当班员工`;
  if (result.personalInvitedCount > 0) {
    message += `，${result.personalInvitedCount} 位已绑定员工已同步至个人日历`;
  }
  if (result.unmatchedStaff && result.unmatchedStaff.length > 0) {
    const names = result.unmatchedStaff.map((s) => s.staffName).join('、');
    message += `；${result.unmatchedStaff.length} 位未绑定员工（${names}）日程未推送个人`;
  }
  store.showToast('success', message);

  const warnings: string[] = [];
  if (result.deleteFailures > 0) warnings.push(`${result.deleteFailures} 条旧日程删除失败（可能已在飞书端被删除）`);
  if (result.attendeeFailures > 0) warnings.push(`${result.attendeeFailures} 条日程邀请成员失败`);
  if (result.createFailures.length > 0) warnings.push(`${result.createFailures.length} 条日程创建失败：${result.createFailures[0].message}`);
  if (warnings.length > 0) {
    store.showToast('error', `部分同步有问题：${warnings.join('；')}`);
  }
}

async function confirmFeishuMatches() {
  const unmatched = feishuMatchResult.value?.unmatched ?? [];
  const missing = unmatched.filter((item) => !feishuSelections.value[item.staffId]);
  if (missing.length > 0) {
    store.showToast('error', `还有 ${missing.length} 位员工未选择对应的飞书成员（${missing.map((item) => item.staffName).join('、')}）。`);
    return;
  }

  savingFeishuMatches.value = true;
  try {
    for (const item of unmatched) {
      const openId = feishuSelections.value[item.staffId];
      const candidate = item.candidates.find((user) => user.openId === openId);
      await getApi().saveFeishuStaffMatch({ staffId: item.staffId, openId, feishuName: candidate?.name });
    }

    const result = await getApi().syncFeishu({ month: selectedMonth.value });
    handleFeishuResult(result);
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    savingFeishuMatches.value = false;
  }
}

async function deleteCurrentArchive() {
  if (!selectedMonth.value) return;
  deletingArchive.value = true;
  try {
    await store.deleteOutput({ month: selectedMonth.value });
    deleteArchiveOpen.value = false;
    await loadMonth();
  } catch {
    // error handled by store toast
  } finally {
    deletingArchive.value = false;
  }
}

const isViewingDraft = ref(false);

const scheduledMonths = computed(() => {
  const set = new Set<string>();
  for (const item of outputs.value?.schedules ?? []) {
    if (item.month) {
      set.add(item.month);
    }
  }
  return set;
});

const currentMonthIsScheduled = computed(() => {
  return scheduledMonths.value.has(selectedMonth.value);
});

const futureScheduledMonths = computed(() => {
  if (!selectedMonth.value) return [];
  const list: string[] = [];
  for (const m of scheduledMonths.value) {
    if (m > selectedMonth.value) {
      list.push(m);
    }
  }
  return list.sort();
});

function nextMonthOf(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`;
}

// 排班链起点：最早已生成月份。其之前的"草稿"只是零游标模拟，与真实链条无关
const chainStartMonth = computed(() => [...scheduledMonths.value].sort()[0]);

const isBeforeChainStart = computed(() => {
  return Boolean(chainStartMonth.value && month.value && month.value < chainStartMonth.value);
});

// 跨月生成时将被服务端自动补齐的中间未生成月份（保证轮转链衔接）
const pendingFillMonths = computed(() => {
  if (!selectedMonth.value || currentMonthIsScheduled.value) return [];
  const previous = [...scheduledMonths.value].filter((m) => m < selectedMonth.value).sort().at(-1);
  if (!previous) return [];
  const list: string[] = [];
  for (let m = nextMonthOf(previous); m < selectedMonth.value; m = nextMonthOf(m)) {
    list.push(m);
  }
  return list;
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  if (calendar.value) {
    const currentYear = calendar.value.year ?? new Date().getFullYear();
    const currentMonthStr = `${currentYear}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    selectedMonth.value = currentMonthStr;
    void loadMonth();
  }
});


onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});

const monthOptions = computed(() => {
  const year = calendar.value?.year ?? new Date().getFullYear();
  return Array.from({ length: 12 }, (_, index) => {
    const m = `${year}-${String(index + 1).padStart(2, '0')}`;
    const isScheduled = scheduledMonths.value.has(m);
    const isBeforeChain = Boolean(chainStartMonth.value && m < chainStartMonth.value);
    return {
      value: m,
      label: isScheduled ? `${m} (已排班)` : isBeforeChain ? `${m} (未排班)` : `${m} (草稿)`,
      isScheduled,
    };
  });
});

async function loadMonth() {
  if (selectedMonth.value) {
    isViewingDraft.value = false;
    await scheduleStore.loadMonth(selectedMonth.value, true);
  }
}

async function forceReloadPreview() {
  if (selectedMonth.value) {
    isViewingDraft.value = true;
    await scheduleStore.forcePreview(selectedMonth.value);
  }
}

async function handleUndo() {
  try {
    await scheduleStore.undoCurrentMonth();
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  }
}

async function revealArchiveFile() {
  if (description.value?.archivePath) {
    try {
      await getApi().revealPath(description.value.archivePath);
    } catch (err) {
      store.showToast('error', err instanceof Error ? err.message : String(err));
    }
  }
}

async function toggleArchive() {
  if (!description.value) return;
  try {
    await scheduleStore.setMonthArchived(!description.value.isArchived);
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  }
}

// 轮空顺延弹窗状态
const editModalOpen = ref(false);
const editingAssignment = ref<ScheduleAssignment | null>(null);
const cascadeUpdateFuture = ref(true);
const savingEdit = ref(false);
const futureMonthAssignments = ref<Map<string, ScheduleAssignment[]>>(new Map());

async function openEditModal(assignment: ScheduleAssignment) {
  if (!description.value?.isScheduled || description.value?.isArchived) return;
  editingAssignment.value = assignment;
  cascadeUpdateFuture.value = true;
  futureMonthAssignments.value = new Map();
  editModalOpen.value = true;

  // 异步加载所有后续已排月份的真实 assignments
  for (const item of affectedFutureMonths.value) {
    try {
      const res = await getApi().describeMonth(item.month);
      if (res && res.assignments) {
        futureMonthAssignments.value.set(item.month, res.assignments);
      }
    } catch {
      // ignore
    }
  }
}

const affectedFutureMonths = computed(() => {
  if (!scheduleStore.month) return [];
  const currentMonth = scheduleStore.month;
  const schedules = store.outputs?.schedules ?? [];
  const csvMonths = Array.from(
    new Set(schedules.filter((s) => s.format === 'csv' && s.month > currentMonth).map((s) => s.month)),
  ).sort();
  return csvMonths.map((m) => ({
    month: m,
    isArchived: false,
  }));
});

async function submitEdit() {
  if (!editingAssignment.value) return;
  savingEdit.value = true;
  try {
    await scheduleStore.skipAndShift({
      date: editingAssignment.value.date,
      slot: editingAssignment.value.slot,
      ruleId: editingAssignment.value.rule_id,
      staffId: editingAssignment.value.staff_id,
      cascade: cascadeUpdateFuture.value,
    });
    editModalOpen.value = false;
  } catch (err) {
    store.showToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    savingEdit.value = false;
  }
}

const impactPreviewList = computed(() => {
  if (!editingAssignment.value || !description.value || !store.schedule || !store.calendar || !scheduleStore.month) {
    return [];
  }

  const targetRuleId = editingAssignment.value.rule_id;
  const targetDate = editingAssignment.value.date;
  const groupName = editingAssignment.value.group;
  const group = store.schedule.groups[groupName];
  if (!group) return [];

  const members = group.members.filter((id) => store.schedule?.staff[id]?.active !== false);
  if (members.length === 0) return [];

  const currentMonth = scheduleStore.month;
  const targetMonths = [
    currentMonth,
    ...(cascadeUpdateFuture.value
      ? affectedFutureMonths.value.filter((m) => !m.isArchived).map((m) => m.month)
      : []),
  ];

  // 1. 收集跨所有已排月份命中 targetRuleId 的日期
  interface DateSlotItem {
    date: string;
    weekday: string;
    month: string;
    originalStaffName: string;
  }
  const dateSlots: DateSlotItem[] = [];

  // 当前月的原有排班
  const currentMonthAssignments = description.value.assignments.filter(
    (a) => a.rule_id === targetRuleId && a.date >= targetDate,
  );
  for (const a of currentMonthAssignments) {
    dateSlots.push({
      date: a.date,
      weekday: a.weekday,
      month: currentMonth,
      originalStaffName: a.staff_name,
    });
  }

  // 后续已排月份（如果开启了级联更新）
  for (let i = 1; i < targetMonths.length; i++) {
    const m = targetMonths[i];
    const mAssignments = futureMonthAssignments.value.get(m) ?? [];
    const mDays = expandMonthDays(m, store.calendar);
    for (const day of mDays) {
      const matched = matchRulesForDay(store.schedule, day).find((match) => match.rule.id === targetRuleId);
      if (matched) {
        const origAssignment = mAssignments.find(
          (a) => a.date === day.date && a.rule_id === targetRuleId,
        );
        dateSlots.push({
          date: day.date,
          weekday: day.weekday,
          month: m,
          originalStaffName: origAssignment?.staff_name ?? '—',
        });
      }
    }
  }

  const results: Array<{
    date: string;
    weekdayZh: string;
    originalStaffName: string;
    newStaffName: string;
    isCurrent: boolean;
    month: string;
    isFuture: boolean;
  }> = [];

  const startIndex = members.indexOf(editingAssignment.value.staff_id);
  let cursor = startIndex === -1 ? 0 : startIndex;

  for (const item of dateSlots) {
    if (item.date === targetDate) {
      results.push({
        date: item.date,
        weekdayZh: item.weekday,
        originalStaffName: item.originalStaffName,
        newStaffName: '【轮空】当天不值班',
        isCurrent: true,
        month: item.month,
        isFuture: false,
      });
    } else {
      const nextStaffId = members[cursor % members.length];
      const nextStaff = store.schedule.staff[nextStaffId];
      results.push({
        date: item.date,
        weekdayZh: item.weekday,
        originalStaffName: item.originalStaffName,
        newStaffName: nextStaff?.name ?? nextStaffId,
        isCurrent: false,
        month: item.month,
        isFuture: item.month > currentMonth,
      });
      cursor += 1;
    }
  }
  return results;
});

const weeks = computed(() => (description.value ? buildMonthGrid(description.value.days) : []));

const assignmentsByDate = computed(() => {
  const map = new Map<string, ScheduleAssignment[]>();
  for (const assignment of description.value?.assignments ?? []) {
    const list = map.get(assignment.date) ?? [];
    list.push(assignment);
    map.set(assignment.date, list);
  }

  return map;
});

const explanationsByDate = computed(() => {
  const map = new Map<string, ScheduleExplanation[]>();
  for (const explanation of description.value?.explanations ?? []) {
    const list = map.get(explanation.date) ?? [];
    list.push(explanation);
    map.set(explanation.date, list);
  }

  return map;
});

function slotLines(day: DayContext): Array<{ slot: string; names: string[]; groups: string[] }> {
  const assignments = assignmentsByDate.value.get(day.date) ?? [];
  const slots = new Map<string, { slot: string; names: string[]; groups: string[] }>();
  for (const assignment of assignments) {
    const entry = slots.get(assignment.slot) ?? { slot: assignment.slot, names: [], groups: [] };
    entry.names.push(assignment.staff_name);
    if (!entry.groups.includes(assignment.group)) {
      entry.groups.push(assignment.group);
    }

    slots.set(assignment.slot, entry);
  }

  return [...slots.values()];
}

function getAssignmentsForSlot(date: string, slotName: string): ScheduleAssignment[] {
  const list = assignmentsByDate.value.get(date) ?? [];
  return list.filter((a) => a.slot === slotName);
}

const detailExplanations = computed(() => (detailDay.value ? (explanationsByDate.value.get(detailDay.value) ?? []) : []));

const staffNameById = computed(() => {
  const map = new Map<string, string>();
  for (const assignment of description.value?.assignments ?? []) {
    map.set(assignment.staff_id, assignment.staff_name);
  }

  return map;
});

const summary = computed(() => {
  const assignments = description.value?.assignments ?? [];
  const dates = [...new Set(assignments.map((item) => item.date))].sort();
  const workload = new Map<string, number>();
  for (const item of assignments) {
    workload.set(item.staff_name, (workload.get(item.staff_name) ?? 0) + 1);
  }

  return {
    total: assignments.length,
    range: dates.length > 0 ? `${dates[0]} 到 ${dates.at(-1)}` : '—',
    workload: [...workload.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')),
  };
});

const configReady = computed(() => setup.value?.status === 'ready');

async function confirmGenerate() {
  try {
    await scheduleStore.generateCurrentMonth();
    confirmOpen.value = false;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  }
}

/** 日历订正后，本月已生成排班与当前日历不一致时的一键修正（整月按新日历重排，可撤销） */
async function fixStaleCalendar() {
  try {
    await scheduleStore.generateCurrentMonth();
    store.showToast('success', '已按当前节假日日历重新生成本月排班。');
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  }
}
</script>

<template>
  <div class="preview-container">
    <!-- 顶部状态与主操作栏 -->
    <div class="view-header">
      <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
        <h1 style="display: flex; align-items: center; gap: 6px; font-size: 17px">
          <span>排班看板</span>
          <span style="font-size: 14px; font-weight: 500; color: #64748b">({{ currentYear }}年{{ currentMonthNum }}月)</span>
        </h1>
        <template v-if="description">
          <span v-if="isViewingDraft && currentMonthIsScheduled" class="badge" style="background: #fef3c7; color: #92400e; border: 1px solid #fde68a; display: inline-flex; align-items: center; gap: 4px;">
            <Eye :size="13" />
            <span>规则草稿对比中</span>
          </span>
          <span v-else-if="description.isArchived" class="badge" style="background: #e0e7ff; color: #3730a3; border: 1px solid #c7d2fe; display: inline-flex; align-items: center; gap: 4px;">
            <Lock :size="13" />
            <span>历史已归档</span>
          </span>
          <span v-else-if="description.isScheduled" class="badge badge-success" style="display: inline-flex; align-items: center; gap: 4px;">
            <CheckCircle2 :size="13" />
            <span>已排班 (执行中)</span>
          </span>
          <span v-else class="badge badge-warning" style="display: inline-flex; align-items: center; gap: 4px;">
            <CircleDot :size="13" />
            <span>草稿预览</span>
          </span>
        </template>
      </div>

      <div class="toolbar compact-toolbar" style="margin-bottom: 0">
        <!-- 撤销按钮 -->
        <button
          class="btn btn-sm"
          type="button"
          :disabled="!description?.canUndo || description?.isArchived || loading"
          :title="description?.canUndo && !description?.isArchived ? '撤销上一步排班修改 (快捷键 Cmd+Z / Ctrl+Z)' : '当前暂无历史操作可撤销'"
          :style="{
            color: description?.canUndo && !description?.isArchived ? '#4f46e5' : undefined,
            fontWeight: description?.canUndo && !description?.isArchived ? '600' : undefined,
            borderColor: description?.canUndo && !description?.isArchived ? '#c7d2fe' : undefined,
            background: description?.canUndo && !description?.isArchived ? '#eef2ff' : undefined,
          }"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="handleUndo"
        >
          <Undo2 :size="13" />
          <span>撤销</span>
        </button>

        <template v-if="isViewingDraft && currentMonthIsScheduled">
          <button class="btn btn-sm btn-primary" type="button" :disabled="loading" style="display: inline-flex; align-items: center; gap: 4px;" @click="loadMonth">
            <RotateCcw :size="13" />
            <span>返回已排班</span>
          </button>
          <button class="btn btn-sm" type="button" :disabled="loading" title="以当前规则和游标重新推导并覆盖当月排班" style="display: inline-flex; align-items: center; gap: 4px;" @click="confirmOpen = true">
            <RefreshCw :size="13" />
            <span>重新推导…</span>
          </button>
        </template>

        <template v-else-if="description?.isArchived">
          <button class="btn btn-sm" type="button" :disabled="loading" style="display: inline-flex; align-items: center; gap: 4px;" @click="revealArchiveFile">
            <FolderOpen :size="13" />
            <span>打开文件</span>
          </button>
          <button class="btn btn-sm" type="button" :disabled="loading" style="display: inline-flex; align-items: center; gap: 4px;" @click="toggleArchive">
            <Unlock :size="13" />
            <span>解除归档</span>
          </button>
          <button class="btn btn-sm" style="color: #ef4444; display: inline-flex; align-items: center; gap: 4px;" type="button" :disabled="loading" @click="deleteArchiveOpen = true">
            <Trash2 :size="13" />
            <span>删除</span>
          </button>
        </template>

        <template v-else-if="description?.isScheduled">
          <button class="btn btn-sm" type="button" :disabled="loading" style="display: inline-flex; align-items: center; gap: 4px;" @click="revealArchiveFile">
            <FolderOpen :size="13" />
            <span>打开文件</span>
          </button>
          <button class="btn btn-sm" type="button" :disabled="loading" title="将当前月份排班标记为归档封存状态，防止意外修改" style="display: inline-flex; align-items: center; gap: 4px;" @click="toggleArchive">
            <Lock :size="13" />
            <span>归档</span>
          </button>
          <button class="btn btn-sm" type="button" :disabled="loading" title="按规则重新推导生成并覆盖保存当月排班" style="display: inline-flex; align-items: center; gap: 4px;" @click="confirmOpen = true">
            <RefreshCw :size="13" />
            <span>重新推导</span>
          </button>
          <button class="btn btn-sm" type="button" :disabled="loading" title="临时查看规则原始推导效果" style="display: inline-flex; align-items: center; gap: 4px;" @click="forceReloadPreview">
            <Eye :size="13" />
            <span>原貌</span>
          </button>
          <button class="btn btn-sm" style="color: #ef4444; display: inline-flex; align-items: center; gap: 4px;" type="button" :disabled="loading" @click="deleteArchiveOpen = true">
            <Trash2 :size="13" />
            <span>删除</span>
          </button>
        </template>

        <template v-else>
          <button class="btn btn-sm" type="button" :disabled="!configReady || loading || !selectedMonth" style="display: inline-flex; align-items: center; gap: 4px;" @click="loadMonth">
            <RefreshCw :size="13" />
            <span>刷新预览</span>
          </button>
          <button
            class="btn btn-sm btn-primary"
            type="button"
            :disabled="!configReady || !selectedMonth || loading"
            style="display: inline-flex; align-items: center; gap: 4px;"
            @click="confirmOpen = true"
          >
            <CalendarDays :size="13" />
            <span>正式生成排班…</span>
          </button>
        </template>

        <button
          class="btn btn-sm"
          type="button"
          :disabled="loading || !selectedMonth || exportingExcel"
          title="导出当月标准打印版 Excel 表格 (.xlsx)"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="exportCurrentMonthExcel"
        >
          <FileSpreadsheet :size="13" />
          <span>{{ exportingExcel ? '导出中…' : 'Excel' }}</span>
        </button>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="loading || !selectedMonth || exportingIcs"
          title="导出当月日历文件 (.ics)"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="exportCurrentMonthIcs"
        >
          <Calendar :size="13" />
          <span>{{ exportingIcs ? '导出中…' : 'ICS' }}</span>
        </button>
        <button
          v-if="feishuEnabled"
          class="btn btn-sm"
          type="button"
          :disabled="loading || !selectedMonth || syncingFeishu"
          title="将当月值班同步为飞书日程并邀请员工"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="syncFeishuMonth"
        >
          <Send :size="13" />
          <span>{{ syncingFeishu ? '同步中…' : '飞书日历' }}</span>
        </button>
        <button
          v-if="feishuEnabled"
          class="btn btn-sm"
          type="button"
          :disabled="loading || !selectedMonth || syncingBitable"
          title="将当月排班明细结构化同步至飞书多维表格"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="openBitableSyncModal"
        >
          <Table :size="13" />
          <span>{{ syncingBitable ? '同步中…' : '飞书表格' }}</span>
        </button>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="loading || exportingExcel"
          title="导出全年度 12 个月份汇总打印版 Excel (.xlsx)"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="exportYearExcel"
        >
          <Layers :size="13" />
          <span>全年汇总</span>
        </button>
      </div>
    </div>

    <!-- 紧凑月份快速切换胶囊导航条 -->
    <div class="month-capsule-bar">
      <div class="month-nav-controls">
        <div class="year-selector-wrap" style="margin-right: 4px">
          <button class="nav-arrow-btn" type="button" title="上一年" :disabled="loading" @click="goToPrevYear">«</button>
          <select :value="currentYear" class="year-select-dropdown" title="直接切换年份" :disabled="loading" @change="(e) => selectYear(Number((e.target as HTMLSelectElement).value))">
            <option v-for="y in availableYearOptions" :key="y" :value="y">{{ y }} 年</option>
          </select>
          <button class="nav-arrow-btn" type="button" title="下一年" :disabled="loading" @click="goToNextYear">»</button>
        </div>

        <button
          class="nav-arrow-btn"
          type="button"
          :title="currentMonthNum === 1 ? `切换至 ${currentYear - 1} 年 12 月 (Alt + ←)` : '切换至上个月 (Alt + ←)'"
          :disabled="loading"
          @click="goToPrevMonth"
        >
          ◀
        </button>
        <span class="year-label">{{ currentYear }}年 {{ currentMonthNum }}月</span>
        <button
          class="nav-arrow-btn"
          type="button"
          :title="currentMonthNum === 12 ? `切换至 ${currentYear + 1} 年 1 月 (Alt + →)` : '切换至下个月 (Alt + →)'"
          :disabled="loading"
          @click="goToNextMonth"
        >
          ▶
        </button>
      </div>

      <div class="month-capsule-list">
        <button
          v-for="m in 12"
          :key="m"
          type="button"
          :class="[
            'month-capsule-btn',
            {
              active: currentMonthNum === m,
              scheduled: scheduledMonths.has(`${currentYear}-${String(m).padStart(2, '0')}`),
              'is-current-real': currentRealMonthStr === `${currentYear}-${String(m).padStart(2, '0')}`
            }
          ]"
          :disabled="loading"
          @click="selectMonthNum(m)"
        >
          <span class="capsule-month-num">{{ m }}月</span>
          <span
            v-if="scheduledMonths.has(`${currentYear}-${String(m).padStart(2, '0')}`)"
            class="status-dot scheduled"
            title="已生成排班"
          />
          <span
            v-else
            class="status-dot draft"
            title="草稿预览"
          />
        </button>
      </div>

      <div class="month-quick-actions">
        <button
          class="btn btn-sm this-month-btn"
          type="button"
          :class="{ 'is-active': selectedMonth === currentRealMonthStr }"
          :disabled="loading"
          title="快速回到当前自然月"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="goToThisMonth"
        >
          <Sparkles :size="13" />
          <span>本月 ({{ currentRealMonthStr }})</span>
        </button>
      </div>
    </div>

    <!-- 紧凑状态提示小条 -->
    <div v-if="description && isBeforeChainStart" class="compact-notice-bar" style="display: flex; align-items: center; gap: 6px; border-left: 4px solid #94a3b8; background: #f8fafc; color: #475569;">
      <CircleDot :size="14" style="color: #64748b;" />
      <span><strong>未排班：</strong>{{ month }} 早于排班链起点（{{ chainStartMonth }}），不参与轮转链的排班与预览。如需把链起点提前到本月，可点击右上角「正式生成排班」（将清空其后已生成的排班）。</span>
    </div>
    <div v-else-if="description?.isArchived" class="compact-notice-bar archive" style="display: flex; align-items: center; gap: 6px;">
      <Lock :size="14" style="color: #3730a3;" />
      <span><strong>已归档封存：</strong>当前展示 {{ month }} 历史排班，处于只读锁定保护。</span>
    </div>
    <div v-else-if="description?.isScheduled" class="compact-notice-bar active" style="display: flex; align-items: center; gap: 6px;">
      <CheckCircle2 :size="14" style="color: #15803d;" />
      <span><strong>已排班（执行中）：</strong>可直接点击日历中人员姓名进行【单日换人】或【顺延重排】。</span>
    </div>
    <div v-else-if="description && !description.isScheduled" class="compact-notice-bar draft" style="display: flex; align-items: center; gap: 6px;">
      <CircleDot :size="14" style="color: #b45309;" />
      <span><strong>草稿预览态：</strong>按规则模拟推导中，确认无误后请点击右上角「正式生成排班」。</span>
    </div>

    <div v-if="description?.staleDates?.length" class="compact-notice-bar draft" style="display: flex; align-items: center; gap: 6px;">
      <AlertTriangle :size="14" style="color: #b45309;" />
      <span>
        <strong>排班与日历不一致：</strong>本月有 {{ description.staleDates.length }} 天的排班是在日历订正前生成的（{{ description.staleDates.slice(0, 3).join('、') }}{{ description.staleDates.length > 3 ? ' 等' : '' }}），与当前节假日日历不符。
        {{ description.isArchived ? '本月已归档锁定，请先解除归档再重新生成。' : '' }}
      </span>
      <button
        v-if="!description.isArchived"
        class="btn btn-sm"
        type="button"
        :disabled="loading || generating"
        style="margin-left: auto; flex-shrink: 0;"
        @click="fixStaleCalendar"
      >
        一键修正
      </button>
    </div>

    <div v-if="!configReady" class="notice-box" style="padding: 8px 12px; margin-bottom: 0; font-size: 13px">
      项目配置还不完整，请先按总览页的提示补齐人员、分组和规则。
    </div>
    <div v-if="loading" class="hint" style="padding: 6px 0; font-size: 13px; display: flex; align-items: center; gap: 6px;">
      <Loader2 :size="14" class="spin-icon" />
      <span>正在加载排班数据…</span>
    </div>
    <div v-if="error" class="error-box" style="padding: 8px 12px; margin-bottom: 0; font-size: 13px">{{ error }}</div>

    <!-- 主日历卡片 -->
    <template v-if="description && !isBeforeChainStart">
      <div class="card calendar-card">
        <div class="calendar-card-header">
          <div style="display: flex; align-items: center; gap: 8px">
            <span style="font-weight: 700; font-size: 14px; color: #1e293b; display: flex; align-items: center; gap: 6px;">
              <Calendar :size="16" style="color: #3b82f6;" />
              <span>{{ month }} 值班表</span>
            </span>
            <span class="badge" style="background: #f1f5f9; color: #475569; font-size: 11px">共 {{ summary.total }} 班次</span>
          </div>
          <div class="range-info">
            <span class="range-label">排班周期：</span>{{ summary.range }}
          </div>
        </div>

        <div class="month-grid-head-row">
          <div
            v-for="(label, weekday) in weekdayLabels"
            :key="weekday"
            :class="['month-grid-head', { weekend: weekday === 'saturday' || weekday === 'sunday' }]"
          >
            周{{ label }}
          </div>
        </div>

        <div class="month-grid">
          <template v-for="(week, weekIndex) in weeks" :key="weekIndex">
            <div
              v-for="(cell, dayIndex) in week"
              :key="`${weekIndex}-${dayIndex}`"
              :class="[
                'day-cell',
                cell.day ? [
                  cell.day.day_type,
                  {
                    'is-today': cell.day.date === todayDateStr,
                    'adjusted-workday': cell.day.tags.includes('adjusted_workday') || (cell.day.day_type === 'workday' && (cell.day.weekday === 'saturday' || cell.day.weekday === 'sunday')),
                    'has-assignments': (assignmentsByDate.get(cell.day.date) ?? []).length > 0
                  }
                ] : 'empty'
              ]"
            >
              <template v-if="cell.day">
                <!-- 日历卡片头部 -->
                <div class="day-head">
                  <div class="day-date-wrap">
                    <span class="day-date">{{ Number(cell.day.date.slice(8)) }}</span>
                    <span v-if="cell.day.date === todayDateStr" class="today-tag">今天</span>
                  </div>
                  <div class="day-badges">
                    <span
                      v-if="cell.day.tags.includes('adjusted_workday') || (cell.day.day_type === 'workday' && (cell.day.weekday === 'saturday' || cell.day.weekday === 'sunday'))"
                      class="day-tag adjusted"
                      title="调休工作日"
                    >
                      班
                    </span>
                    <span
                      v-else-if="cell.day.day_type === 'holiday'"
                      class="day-tag holiday"
                      :title="cell.day.tags.join('、') || '法定节假日'"
                    >
                      {{ getHolidayTagLabel(cell.day) }}
                    </span>
                    <span v-else class="day-tag">
                      {{ dayTypeLabels[cell.day.day_type] }}
                    </span>

                    <!-- 规则解析微按钮 -->
                    <button
                      v-if="explanationsByDate.get(cell.day.date)?.length"
                      class="why-icon-btn"
                      type="button"
                      title="查看该天排班依据与候选人员"
                      style="display: inline-flex; align-items: center; justify-content: center;"
                      @click="detailDay = cell.day.date"
                    >
                      <Lightbulb :size="12" style="color: #ca8a04;" />
                    </button>
                  </div>
                </div>

                <!-- 班次与值班人员列表（紧凑单行流式排布） -->
                <div class="day-assignments-container">
                  <div v-for="line in slotLines(cell.day)" :key="line.slot" class="assignment-slot-row">
                    <span class="slot-pill">{{ line.slot }}</span>
                    <div class="staff-pills-wrap">
                      <button
                        v-for="item in getAssignmentsForSlot(cell.day.date, line.slot)"
                        :key="item.staff_id + item.rule_id"
                        type="button"
                        :class="['staff-pill-btn', { clickable: description?.isScheduled && !description?.isArchived }]"
                        :title="description?.isArchived ? `已归档【规则: ${item.rule_name || item.rule_id} · 分组: ${item.group}】` : (description?.isScheduled ? `点击调整【规则: ${item.rule_name || item.rule_id}】值班人员（轮空顺延）` : `草稿预览【规则: ${item.rule_name || item.rule_id}】`)"
                        :disabled="!description?.isScheduled || description?.isArchived"
                        @click="openEditModal(item)"
                      >
                        <span class="staff-name-text">{{ item.staff_name }}</span>
                        <Pencil v-if="description?.isScheduled && !description?.isArchived" :size="10" class="staff-edit-icon" />
                      </button>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </template>
        </div>
      </div>
    </template>
    <div v-else-if="description && isBeforeChainStart" class="card" style="padding: 36px 24px; text-align: center; color: #64748b;">
      <p style="margin: 0 0 8px; font-weight: 600; color: #334155; font-size: 14px">{{ month }} 未生成排班</p>
      <p style="margin: 0; font-size: 13px; line-height: 1.8">
        该月早于排班链起点（{{ chainStartMonth }}），不参与当前轮转链的排班与预览。<br />
        如需从本月重新开始排班，可点击右上角「正式生成排班」——其后的已生成月份将被全部清空。
      </p>
    </div>

    <!-- 调班 / 顺延重排弹窗 -->
    <ModalDialog
      v-if="editModalOpen && editingAssignment"
      :title="`调整排班 — ${editingAssignment.date}【规则：${editingAssignment.rule_name || editingAssignment.rule_id}】`"
      @close="editModalOpen = false"
    >
      <div style="padding: 4px 0">
        <div style="margin-bottom: 14px; background: #f8fafc; padding: 10px 12px; border-radius: 6px; border: 1px solid #e2e8f0">
          <div style="font-size: 13px; color: #475569; display: grid; grid-template-columns: 1fr 1fr; gap: 6px">
            <div><b>值班日期：</b>{{ editingAssignment.date }} ({{ editingAssignment.weekday }})</div>
            <div><b>排班规则：</b><span class="badge" style="background: #e0f2fe; color: #0369a1; font-weight: 600; font-size: 12px">{{ editingAssignment.rule_name || editingAssignment.rule_id }}</span></div>
            <div><b>当前值班人：</b><span class="badge" style="background: #e2e8f0; font-size: 12px">{{ editingAssignment.staff_name }}</span></div>
            <div><b>人员分组：</b>{{ editingAssignment.group }}</div>
            <div><b>所属模板：</b>{{ editingAssignment.template }}</div>
            <div><b>生效班次：</b>{{ editingAssignment.slot }}</div>
          </div>
        </div>

        <div class="field" style="margin-bottom: 14px">
          <label style="display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border-radius: 6px; border: 1px solid #bfdbfe; background: #eff6ff">
            <SkipForward :size="15" style="color: #2563eb; margin-top: 3px; flex-shrink: 0;" />
            <div>
              <div style="font-weight: 600; font-size: 13.5px; color: #1e293b;">
                {{ editingAssignment.staff_name }} 在规则【{{ editingAssignment.rule_name || editingAssignment.rule_id }}】中当天轮空
              </div>
              <div class="hint" style="margin-top: 2px; font-size: 11.5px">
                此人顺延至<b>该规则的下一个排班日</b>优先值班，后续人员依次顺延轮流。<b>（不影响其他规则的轮流顺序，无需选人，一键确认）</b>
              </div>
            </div>
          </label>
        </div>

        <!-- 实时受影响排班明细预览 -->
        <div v-if="impactPreviewList.length > 0" style="margin-top: 14px; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; background: #fff">
          <div style="background: #f1f5f9; padding: 8px 12px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #e2e8f0">
            <div style="font-weight: 600; font-size: 12.5px; color: #1e293b; display: flex; align-items: center; gap: 6px">
              <ClipboardList :size="14" style="color: #3b82f6;" />
              <span>
                本次调整受影响排班明细预览
                <span v-if="impactPreviewList[impactPreviewList.length - 1]?.month !== scheduleStore.month" style="color: #0369a1">
                  （贯穿至 {{ impactPreviewList[impactPreviewList.length - 1]?.month }}，共 {{ impactPreviewList.length }} 天）
                </span>
                <span v-else>（共 {{ impactPreviewList.length }} 天）</span>：
              </span>
            </div>
            <span class="badge" style="background: #ecfdf5; color: #065f46; font-size: 11px; border: 1px solid #a7f3d0; display: inline-flex; align-items: center; gap: 4px;">
              <CheckCircle2 :size="12" />
              <span>其他规则完全不受影响</span>
            </span>
          </div>

          <div style="max-height: 200px; overflow-y: auto; padding: 6px 10px; display: flex; flex-direction: column; gap: 4px">
            <div
              v-for="item in impactPreviewList"
              :key="item.date"
              style="display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; padding: 5px 8px; border-radius: 4px"
              :style="{ background: item.isCurrent ? '#fef3c7' : item.isFuture ? '#f0f9ff' : '#f8fafc', border: item.isCurrent ? '1px solid #fde68a' : item.isFuture ? '1px solid #bae6fd' : '1px solid #f1f5f9' }"
            >
              <div style="display: flex; align-items: center; gap: 6px">
                <span style="font-weight: 600; font-family: monospace; color: #334155">{{ item.date }}</span>
                <span style="color: #64748b; font-size: 11.5px">
                  ({{ weekdayLabels[item.weekdayZh as keyof typeof weekdayLabels] ? '周' + weekdayLabels[item.weekdayZh as keyof typeof weekdayLabels] : item.weekdayZh }})
                </span>
                <span v-if="item.isCurrent" class="badge" style="background: #fbbf24; color: #78350f; font-size: 10px; padding: 1px 4px">调整日</span>
                <span v-else-if="item.isFuture" class="badge" style="background: #e0f2fe; color: #0369a1; font-size: 10px; padding: 1px 4px">{{ item.month }} 联动</span>
              </div>

              <div style="display: flex; align-items: center; gap: 8px">
                <span style="color: #64748b; text-decoration: line-through">{{ item.originalStaffName }}</span>
                <ArrowRight :size="12" style="color: #94a3b8;" />
                <span
                  style="font-weight: 600; padding: 2px 8px; border-radius: 4px"
                  :style="{
                    background: item.newStaffName.includes('轮空') ? '#fee2e2' : '#e0f2fe',
                    color: item.newStaffName.includes('轮空') ? '#991b1b' : '#0369a1',
                  }"
                >
                  {{ item.newStaffName }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- 级联更新未来月份控制选项 -->
        <div v-if="affectedFutureMonths.length > 0" style="margin-top: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px">
          <label style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer">
            <input v-model="cascadeUpdateFuture" type="checkbox" style="margin-top: 3px" />
            <div style="font-size: 13px">
              <div style="font-weight: 600; color: #1e293b; display: flex; align-items: center; gap: 6px;">
                <Link2 :size="14" style="color: #3b82f6;" />
                <span>自动级联同步更新后续已排月份（{{ affectedFutureMonths.filter(m => !m.isArchived).map(m => m.month).join('、') || '无可更新月份' }}）</span>
              </div>
              <div class="hint" style="margin-top: 2px; font-size: 11.5px">
                开启后，后续已排月份将按本次顺延后的最新月末交接人全自动同步更新。
                <span v-if="affectedFutureMonths.some(m => m.isArchived)" style="color: #d97706; font-weight: 600">
                  （已归档月份 {{ affectedFutureMonths.filter(m => m.isArchived).map(m => m.month).join('、') }} 将自动受保护跳过）
                </span>
              </div>
            </div>
          </label>
        </div>
      </div>

      <template #actions>
        <button class="btn" type="button" :disabled="savingEdit" @click="editModalOpen = false">取消</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="savingEdit"
          @click="submitEdit"
        >
          {{ savingEdit ? '保存中…' : '确认轮空并顺延' }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog v-if="detailDay" :title="`${detailDay} 排班说明`" @close="detailDay = null">
      <table class="table">
        <thead>
          <tr>
            <th>规则</th>
            <th>分组</th>
            <th>选中</th>
            <th>跳过</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in detailExplanations" :key="item.rule_id">
            <td>{{ item.rule_id }}</td>
            <td>{{ item.group }}</td>
            <td>{{ item.selected_staff_ids.map((id) => staffNameById.get(id) ?? id).join('、') }}</td>
            <td>{{ item.skipped_staff_ids.map((id) => staffNameById.get(id) ?? id).join('、') || '—' }}</td>
          </tr>
        </tbody>
      </table>
      <template #actions>
        <button class="btn" type="button" @click="detailDay = null">关闭</button>
      </template>
    </ModalDialog>

    <ModalDialog
      v-if="confirmOpen"
      :title="currentMonthIsScheduled ? `重新推导并覆盖 ${selectedMonth} 排班` : `正式生成 ${selectedMonth} 排班`"
      @close="confirmOpen = false"
    >
      <div v-if="description">
        <p style="margin-top: 0">生成摘要：</p>
        <ul style="padding-left: 18px; line-height: 1.6">
          <li>排班记录：{{ summary.total }} 条（{{ summary.range }}）</li>
          <li v-for="[name, count] in summary.workload.slice(0, 5)" :key="name">{{ name }}：{{ count }} 次</li>
        </ul>
        <div class="notice-box" style="margin-bottom: 0">
          这会写入排班文件 <b>exports/schedule-{{ selectedMonth }}.csv</b>，并更新轮转状态
          <b>.easy-schedule/state.json</b>。
        </div>

        <div
          v-if="pendingFillMonths.length > 0"
          class="notice-box"
          style="border-left: 4px solid #3b82f6; background: #eff6ff; color: #1e40af; margin-top: 10px"
        >
          跨月生成：系统将先自动补齐中间未生成的 {{ pendingFillMonths.length }} 个月份（<b>{{ pendingFillMonths.join('、') }}</b>），保证轮转顺序前后衔接，再生成 <b>{{ selectedMonth }}</b>。
        </div>

        <div
          v-if="futureScheduledMonths.length > 0"
          class="notice-box"
          style="border-left: 4px solid #ef4444; background: #fef2f2; color: #991b1b; margin-top: 10px"
        >
          <div style="font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
            <AlertTriangle :size="15" style="color: #dc2626;" />
            <span>重要提示：将同时清空后续已生成的排班！</span>
          </div>
          <div>
            重新推导 <b>{{ selectedMonth }}</b> 会改变月末轮转游标。系统将<b>自动清空后续 {{ futureScheduledMonths.length }} 个月份的排班文件</b>（重置为草稿状态）：
          </div>
          <div style="margin-top: 4px; font-weight: 600; font-size: 13.5px">
            {{ futureScheduledMonths.join('、') }}
          </div>
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" @click="confirmOpen = false">取消</button>
        <button
          class="btn btn-primary"
          :style="{
            background: futureScheduledMonths.length > 0 ? '#ef4444' : undefined,
            borderColor: futureScheduledMonths.length > 0 ? '#ef4444' : undefined,
          }"
          type="button"
          :disabled="generating"
          @click="confirmGenerate"
        >
          {{
            generating
              ? '生成中…'
              : (futureScheduledMonths.length > 0
                  ? '确认重新推导并清空后续'
                  : (currentMonthIsScheduled ? '确认重新推导并覆盖' : '确认生成排班'))
          }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog v-if="deleteArchiveOpen" :title="`删除 ${selectedMonth} 排班`" @close="deleteArchiveOpen = false">
      <p>确定要删除 <b>{{ selectedMonth }}</b> 的排班文件吗？</p>
      <div class="notice-box" style="border-left: 4px solid #ef4444; background: #fef2f2; color: #991b1b">
        删除后该月份将回退为未生成的草稿预览态。
      </div>
      <template #actions>
        <button class="btn" type="button" @click="deleteArchiveOpen = false">取消</button>
        <button
          class="btn btn-primary"
          style="background: #ef4444; border-color: #ef4444"
          type="button"
          :disabled="deletingArchive"
          @click="deleteCurrentArchive"
        >
          {{ deletingArchive ? '删除中…' : '确认删除' }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog
      v-if="feishuEnabled && feishuMatchResult"
      :title="`飞书成员匹配（${selectedMonth} 同步前确认）`"
      @close="feishuMatchResult = null"
    >
      <p class="hint" style="margin-bottom: 10px">
        以下员工无法按姓名自动唯一匹配到飞书成员，请选择对应的账号后重新同步：
      </p>
      <table class="table">
        <thead>
          <tr>
            <th>排班员工</th>
            <th>匹配情况</th>
            <th>选择飞书成员</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in feishuMatchResult.unmatched" :key="item.staffId">
            <td>{{ item.staffName }}</td>
            <td>
              <span v-if="item.reason === 'ambiguous'" class="badge badge-warning">通讯录中有重名</span>
              <span v-else class="badge">未找到同名成员</span>
            </td>
            <td>
              <select v-model="feishuSelections[item.staffId]" style="height: 30px; padding: 0 6px; border: 1px solid #cbd5e1; border-radius: 6px; min-width: 180px; font-size: 13px">
                <option :value="''" disabled>请选择…</option>
                <option v-for="user in item.candidates" :key="user.openId" :value="user.openId">{{ user.name }}（{{ user.openId }}）</option>
                <option v-if="item.candidates.length === 0" :value="''" disabled>通讯录中没有相近姓名</option>
              </select>
            </td>
          </tr>
        </tbody>
      </table>
      <template #actions>
        <button class="btn" type="button" @click="feishuMatchResult = null">取消</button>
        <button class="btn btn-primary" type="button" :disabled="savingFeishuMatches" @click="confirmFeishuMatches">
          {{ savingFeishuMatches ? '同步中…' : '保存匹配并同步' }}
        </button>
      </template>
    </ModalDialog>

    <!-- 飞书日历同步实时进度弹窗 -->
    <ModalDialog
      v-if="feishuEnabled && syncProgressOpen"
      :title="`飞书日历同步 — ${selectedMonth}`"
      @close="syncingFeishu ? null : (syncProgressOpen = false)"
    >
      <div style="padding: 4px 0">
        <div style="background: #e2e8f0; border-radius: 999px; height: 8px; overflow: hidden; margin-bottom: 12px; position: relative">
          <div
            :style="{
              width: `${syncProgress?.current ?? (syncingFeishu ? 20 : 100)}%`,
              height: '100%',
              background: syncError ? '#ef4444' : syncProgress?.stage === 'done' ? '#10b981' : '#3b82f6',
              transition: 'width 0.35s ease, background 0.3s ease',
            }"
          />
        </div>

        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 12px">
          <Loader2 v-if="syncingFeishu" :size="18" class="spin-icon" style="color: #3b82f6;" />
          <XCircle v-else-if="syncError" :size="18" style="color: #ef4444;" />
          <CheckCircle2 v-else :size="18" style="color: #10b981;" />
          <div>
            <div style="font-weight: 600; font-size: 14px; color: #1e293b">
              {{ syncProgress?.message || (syncingFeishu ? '正在与飞书服务器通讯中…' : '同步已完成') }}
            </div>
          </div>
        </div>

        <div
          v-if="syncResultData"
          class="notice-box"
          style="border-left: 4px solid #10b981; background: #ecfdf5; color: #065f46; margin-top: 10px; padding: 8px 12px; font-size: 13px"
        >
          <div style="font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
            <BarChart3 :size="14" style="color: #10b981;" />
            <span>同步明细：</span>
          </div>
          <ul style="margin: 0; padding-left: 16px; line-height: 1.5">
            <li>写入日程 {{ syncResultData.createdCount }} 条，已逐一邀请当班员工本人（每人仅收到自己的值班）</li>
            <li>个人日历：{{ syncResultData.personalInvitedCount }} 条日程已推送到员工个人日历</li>
            <li v-if="syncResultData.unmatchedStaff.length > 0" style="color: #92400e">
              未绑定员工（{{ syncResultData.unmatchedStaff.length }} 位）：{{ syncResultData.unmatchedStaff.map((s) => s.staffName).join('、') }}，其日程未推送个人
            </li>
          </ul>
        </div>

        <div
          v-if="syncError"
          class="notice-box"
          style="border-left: 4px solid #ef4444; background: #fef2f2; color: #991b1b; margin-top: 10px; padding: 8px 12px; font-size: 13px"
        >
          <div style="font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
            <AlertTriangle :size="14" style="color: #ef4444;" />
            <span>错误详情：</span>
          </div>
          <code style="word-break: break-all; white-space: pre-wrap; display: block; background: #fee2e2; padding: 6px; border-radius: 4px; font-size: 12px">
            {{ syncError }}
          </code>
        </div>
      </div>

      <template #actions>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="syncingFeishu"
          @click="syncProgressOpen = false"
        >
          {{ syncingFeishu ? '正在同步中…' : '关闭' }}
        </button>
      </template>
    </ModalDialog>

    <!-- 飞书多维表格同步弹窗 -->
    <ModalDialog
      v-if="feishuEnabled && bitableModalOpen"
      :title="`归档到飞书多维表格 — ${selectedMonth}`"
      @close="bitableModalOpen = false"
    >
      <div style="padding: 4px 0">
        <p class="hint" style="margin-bottom: 14px">
          将当前 <strong>{{ selectedMonth }}</strong> 的排班明细结构化同步至飞书多维表格。
          支持自动按月清理旧记录（覆盖式同步）并写入最新排班。
        </p>
        <div style="margin-bottom: 12px">
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569">多维表格 App Token (必填)</label>
          <input
            v-model="bitableAppToken"
            type="text"
            class="form-input"
            placeholder="例如 bascnXXXXXXXXXX"
            style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px"
          />
        </div>
        <div style="margin-bottom: 16px">
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569">排班明细表 Table ID (必填)</label>
          <input
            v-model="bitableTableId"
            type="text"
            class="form-input"
            placeholder="例如 tblXXXXXXXXXX"
            style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px"
          />
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" :disabled="syncingBitable" @click="bitableModalOpen = false">取消</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="syncingBitable || !bitableAppToken.trim() || !bitableTableId.trim()"
          @click="confirmSyncBitable"
        >
          {{ syncingBitable ? '正在同步写入…' : '开始同步归档' }}
        </button>
      </template>
    </ModalDialog>

  </div>
</template>



<style scoped>
.preview-container {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.compact-toolbar {
  gap: 6px;
}

/* ---------- 紧凑月份快速切换胶囊导航 ---------- */
.month-capsule-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 4px 8px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  flex-wrap: wrap;
}

.month-nav-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}

.year-selector-wrap {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: #f1f5f9;
  padding: 1px 3px;
  border-radius: 6px;
  border: 1px solid #e2e8f0;
}

.year-select-dropdown {
  background: transparent;
  border: none;
  font-size: 13px;
  font-weight: 700;
  color: #1e293b;
  padding: 1px 2px;
  cursor: pointer;
  outline: none;
}

.nav-arrow-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #475569;
  cursor: pointer;
  font-size: 11px;
  transition: all 0.15s ease;
}

.nav-arrow-btn:hover:not(:disabled) {
  background: #e2e8f0;
  color: #0f172a;
  border-color: #cbd5e1;
}

.nav-arrow-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.year-label {
  font-size: 13px;
  font-weight: 700;
  color: #1e293b;
  padding: 0 2px;
  min-width: 56px;
  text-align: center;
}

.month-capsule-list {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: 1;
  overflow-x: auto;
  padding: 1px 0;
  scrollbar-width: none;
}

.month-capsule-list::-webkit-scrollbar {
  display: none;
}

.month-capsule-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: #475569;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.month-capsule-btn:hover:not(.active) {
  background: #f1f5f9;
  color: #0f172a;
}

.month-capsule-btn.active {
  background: #2563eb;
  color: #ffffff;
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(37, 99, 235, 0.25);
}

.month-capsule-btn.is-current-real:not(.active) {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
}

.status-dot {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  display: inline-block;
}

.status-dot.scheduled {
  background: #10b981;
}

.active .status-dot.scheduled {
  background: #6ee7b7;
}

.status-dot.draft {
  background: #f59e0b;
}

.active .status-dot.draft {
  background: #fde68a;
}

.this-month-btn {
  padding: 2px 8px;
  font-size: 12px;
}

.this-month-btn.is-active {
  background: #eff6ff;
  border-color: #93c5fd;
  color: #1d4ed8;
}

/* ---------- 紧凑通知条 ---------- */
.compact-notice-bar {
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.compact-notice-bar.archive {
  background: #eef2ff;
  border-left: 3px solid #6366f1;
  color: #3730a3;
}

.compact-notice-bar.active {
  background: #ecfdf5;
  border-left: 3px solid #10b981;
  color: #065f46;
}

.compact-notice-bar.draft {
  background: #fffbeb;
  border-left: 3px solid #f59e0b;
  color: #92400e;
}

/* ---------- 日历卡片样式 ---------- */
.calendar-card {
  padding: 10px 12px 14px;
  border-radius: 8px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}

.calendar-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  flex-wrap: wrap;
  gap: 6px;
}

.range-info {
  font-size: 12px;
  color: #64748b;
}

.range-label {
  color: #94a3b8;
}

.month-grid-head-row {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 5px;
  margin-bottom: 5px;
}

/* ---------- 日历单元格内容增强 ---------- */
.day-date-wrap {
  display: flex;
  align-items: center;
  gap: 3px;
}

.today-tag {
  font-size: 9.5px;
  font-weight: 600;
  padding: 0 3px;
  border-radius: 3px;
  background: #3b82f6;
  color: #ffffff;
  line-height: 1.3;
}

.day-badges {
  display: flex;
  align-items: center;
  gap: 2px;
}

.day-tag.adjusted {
  background: #fef3c7;
  color: #b45309;
  font-weight: 700;
  border: 1px solid #fde68a;
}

.why-icon-btn {
  border: none;
  background: transparent;
  cursor: pointer;
  padding: 0 1px;
  font-size: 11px;
  opacity: 0.6;
  transition: opacity 0.15s ease;
}

.why-icon-btn:hover {
  opacity: 1;
}

.day-assignments-container {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  margin-top: 2px;
}

.assignment-slot-row {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
}

.slot-pill {
  font-size: 10px;
  font-weight: 600;
  color: #475569;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  padding: 0 4px;
  border-radius: 3px;
  line-height: 1.4;
  flex-shrink: 0;
}

.staff-pills-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
}

.staff-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #1e293b;
  font-size: 11.5px;
  line-height: 1.3;
  transition: all 0.15s ease;
}

.staff-pill-btn.clickable {
  cursor: pointer;
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #1d4ed8;
}

.staff-pill-btn.clickable:hover {
  background: #dbeafe;
  border-color: #3b82f6;
  box-shadow: 0 1px 3px rgba(59, 130, 246, 0.2);
}

.staff-edit-icon {
  font-size: 9px;
  opacity: 0.55;
}

.staff-pill-btn.clickable:hover .staff-edit-icon {
  opacity: 1;
}
</style>



