<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import {
  RefreshCw,
  Lightbulb,
  Zap,
  Sparkles,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ShieldCheck,
  Globe,
  HardDrive,
  BookOpen,
  Lock,
  FolderOpen,
  Pin,
  FileText,
  Copy,
  Check,
  Search,
  Save,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '../stores/workspace';
import { buildMonthGrid, dayTypeLabels, getHolidayBadgeLabel, weekdayLabels } from '../lib/month';
import ModalDialog from '../components/ModalDialog.vue';
import { expandMonthDays } from '../../../src/core/calendar.js';
import { getBuiltinOfflineHolidayCalendar } from '../../../src/core/offline-holidays.js';
import type { DayContext, DayType } from '../../../src/core/types.js';
import type { PreviewHolidayCalendarResult } from '../../../src/services/types.js';

function getHolidayTagLabel(day: DayContext): string {
  return getHolidayBadgeLabel(day);
}

const store = useWorkspaceStore();
const { calendar } = storeToRefs(store);

const selectedMonth = ref(new Date().getMonth() + 1);
const selectedYear = ref<number>(calendar.value?.year ?? new Date().getFullYear());

const editingDay = ref<DayContext | null>(null);
const editDayType = ref<DayType>('workday');
const editTags = ref('');
const busy = ref(false);

const showSyncModal = ref(false);
const syncTab = ref<'online' | 'offline' | 'guide'>('online');
const syncYear = ref<number>(new Date().getFullYear());
const syncProvider = ref<string>('auto');
const syncing = ref(false);

const offlineMode = ref<'builtin' | 'file' | 'paste'>('builtin');
const builtinYears = ref<number[]>([2024, 2025, 2026]);
const selectedBuiltinYear = ref<number>(new Date().getFullYear());
const selectedFile = ref<{ fileName: string; filePath: string; content: string } | null>(null);
const pasteContent = ref('');
const pasteYear = ref<number | undefined>(undefined);

const dryRunResult = ref<PreviewHolidayCalendarResult | null>(null);

// 可选年份列表（当前年前后 5 年）
const availableYearOptions = computed(() => {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let y = current - 3; y <= current + 4; y++) {
    years.push(y);
  }
  return years;
});

async function openSyncDialog(targetYear?: number) {
  const yearToSync = targetYear ?? selectedYear.value;
  syncYear.value = yearToSync;
  selectedBuiltinYear.value = yearToSync;
  syncProvider.value = 'auto';
  syncTab.value = 'online';
  offlineMode.value = 'builtin';
  selectedFile.value = null;
  pasteContent.value = '';
  dryRunResult.value = null;
  showSyncModal.value = true;

  try {
    const res = await store.getBuiltinHolidayYears();
    if (res?.years?.length) {
      builtinYears.value = res.years;
    }
  } catch {
    // fallback to default
  }
}

async function handleRunDryRunPreview() {
  syncing.value = true;
  try {
    let preview: PreviewHolidayCalendarResult;
    if (syncTab.value === 'online') {
      preview = await store.previewHolidayCalendar({
        year: syncYear.value,
        provider: syncProvider.value,
      });
    } else if (syncTab.value === 'offline') {
      if (offlineMode.value === 'builtin') {
        preview = await store.previewHolidayCalendar({
          year: selectedBuiltinYear.value,
          provider: 'builtin',
        });
      } else if (offlineMode.value === 'file') {
        if (!selectedFile.value) {
          throw new Error('请先选择要导入的本地节假日数据文件。');
        }
        preview = await store.previewHolidayCalendar({
          content: selectedFile.value.content,
          sourceName: selectedFile.value.fileName,
        });
      } else {
        if (!pasteContent.value.trim()) {
          throw new Error('请先在文本框中粘贴节假日数据内容。');
        }
        preview = await store.previewHolidayCalendar({
          content: pasteContent.value,
          year: pasteYear.value,
          sourceName: '文本粘贴导入',
        });
      }
    } else {
      return;
    }

    dryRunResult.value = preview;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    syncing.value = false;
  }
}

async function handleConfirmApply() {
  if (!dryRunResult.value) return;
  syncing.value = true;
  try {
    const preview = dryRunResult.value;
    let res: { year: number; holidayDaysCount: number; adjustedWorkdaysCount: number; backupPath?: string; provider?: string; sourceName?: string };

    if (syncTab.value === 'online') {
      res = await store.syncHolidayCalendar({
        year: preview.year,
        provider: syncProvider.value,
      });
    } else if (syncTab.value === 'offline' && offlineMode.value === 'builtin') {
      res = await store.syncHolidayCalendar({
        year: preview.year,
        provider: 'builtin',
      });
    } else if (syncTab.value === 'offline' && offlineMode.value === 'file') {
      res = await store.importHolidayCalendar({
        content: selectedFile.value!.content,
        sourceName: selectedFile.value!.fileName,
      });
    } else {
      res = await store.importHolidayCalendar({
        content: pasteContent.value,
        year: pasteYear.value,
        sourceName: '文本粘贴导入',
      });
    }

    selectedYear.value = res.year;
    const backupMsg = res.backupPath ? `（原日历已自动备份至 ${res.backupPath}）` : '';
    const healed = (res as { healedMonths?: string[] }).healedMonths;
    const healedMsg = healed && healed.length > 0 ? `已排月份 ${healed.join('、')} 已按新日历自动重排。` : '';
    store.showToast(
      'success',
      `成功更新 ${res.year} 年节假日：共 ${res.holidayDaysCount} 天法定假期，${res.adjustedWorkdaysCount} 天调休补班。${backupMsg}${healedMsg}`,
    );
    showSyncModal.value = false;
    dryRunResult.value = null;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    syncing.value = false;
  }
}

async function handlePickHolidayFile() {
  try {
    const file = await store.selectHolidayFile();
    if (file) {
      selectedFile.value = file;
    }
  } catch (error) {
    store.showToast('error', `选择文件失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function copySampleJson() {
  const sample = JSON.stringify(
    {
      year: 2026,
      days: [
        { name: '元旦', date: '2026-01-01', isOffDay: true },
        { name: '元旦', date: '2026-01-02', isOffDay: true },
        { name: '元旦', date: '2026-01-03', isOffDay: true },
        { name: '元旦', date: '2026-01-04', isOffDay: false },
        { name: '春节', date: '2026-02-14', isOffDay: false },
        { name: '春节', date: '2026-02-15', isOffDay: true },
      ],
    },
    null,
    2,
  );
  void navigator.clipboard.writeText(sample);
  store.showToast('success', '样例 JSON 数据已复制到剪贴板！');
}

const monthDays = computed<DayContext[]>(() => {
  const monthKey = `${selectedYear.value}-${String(selectedMonth.value).padStart(2, '0')}`;

  // 1. 如果当前工作区日历年份与正在查看年份一致，优先使用工作区日历配置
  if (calendar.value && calendar.value.year === selectedYear.value) {
    return expandMonthDays(monthKey, calendar.value);
  }

  // 2. 如果切换到了其它年份，尝试从内置离线数据库匹配该年份的法定节假日与调休
  const builtinCal = getBuiltinOfflineHolidayCalendar(selectedYear.value);
  if (builtinCal) {
    return expandMonthDays(monthKey, builtinCal);
  }

  // 3. 其它年份按通用标准星期自动推断（周一至周五工作日，周六周日休息日）
  return expandMonthDays(monthKey, { year: selectedYear.value, dates: {} });
});

const isWorkspaceYear = computed(() => {
  return calendar.value ? calendar.value.year === selectedYear.value : true;
});

const weeks = computed(() => buildMonthGrid(monthDays.value));

watch(
  calendar,
  (value) => {
    if (value && !selectedYear.value) {
      selectedYear.value = value.year;
    }
  },
  { immediate: true },
);

function openDay(day: DayContext) {
  editingDay.value = day;
  editDayType.value = day.day_type;
  editTags.value = day.tags.join('、');
}

async function saveDay() {
  if (!editingDay.value) {
    return;
  }

  busy.value = true;
  try {
    const res = await store.upsertCalendarDate({
      date: editingDay.value.date,
      dayType: editDayType.value,
      tags: parseTags(editTags.value),
    });
    const healed = (res as { healedMonths?: string[] }).healedMonths;
    const healedMsg = healed && healed.length > 0 ? `受影响月份 ${healed.join('、')} 已自动重排。` : '';
    store.showToast('success', `已设置 ${editingDay.value.date} 为${dayTypeLabels[editDayType.value]}。${healedMsg}`);
    editingDay.value = null;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

async function resetDay() {
  if (!editingDay.value) {
    return;
  }

  busy.value = true;
  try {
    await store.removeCalendarDate(editingDay.value.date);
    store.showToast('success', `${editingDay.value.date} 已恢复按星期推断。`);
    editingDay.value = null;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

const todayDateStr = computed(() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
});

const currentRealYearNum = computed(() => new Date().getFullYear());
const currentRealMonthNum = computed(() => new Date().getMonth() + 1);

function goToPrevMonth() {
  if (selectedMonth.value > 1) {
    selectedMonth.value -= 1;
  } else {
    selectedYear.value -= 1;
    selectedMonth.value = 12;
  }
}

function goToNextMonth() {
  if (selectedMonth.value === 12) {
    selectedYear.value += 1;
    selectedMonth.value = 1;
  } else {
    selectedMonth.value += 1;
  }
}
</script>

<template>
  <div style="display: flex; flex-direction: column; gap: 14px">
    <div class="view-header" style="margin-bottom: 0; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px">
      <div style="display: flex; align-items: center; gap: 10px">
        <h1 style="margin: 0">节假日日历</h1>
        <div class="year-selector-wrap">
          <button class="nav-arrow-btn" type="button" title="上一年" @click="goToPrevYear">«</button>
          <select v-model="selectedYear" class="year-select-dropdown" title="直接切换年份">
            <option v-for="y in availableYearOptions" :key="y" :value="y">{{ y }} 年</option>
          </select>
          <button class="nav-arrow-btn" type="button" title="下一年" @click="goToNextYear">»</button>
        </div>
      </div>
      <button class="btn btn-secondary" type="button" style="display: inline-flex; align-items: center; gap: 6px;" @click="() => openSyncDialog(selectedYear)">
        <RefreshCw :size="14" />
        <span>一键同步 {{ selectedYear }} 年法定节假日</span>
      </button>
    </div>

    <!-- 非主工作区年份轻量提示 -->
    <div v-if="!isWorkspaceYear" class="notice-box" style="margin-bottom: 0; background: #f0f9ff; border-color: #e0f2fe; color: #0369a1; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px">
      <span style="display: flex; align-items: center; gap: 6px;">
        <Lightbulb :size="16" style="color: #0284c7; flex-shrink: 0;" />
        <span>正在浏览 <strong>{{ selectedYear }} 年</strong> 日历（当前工作区默认日历为 <strong>{{ calendar?.year }} 年</strong>）。</span>
      </span>
      <button class="btn btn-sm btn-primary" type="button" style="display: inline-flex; align-items: center; gap: 4px;" @click="() => openSyncDialog(selectedYear)">
        <Zap :size="13" />
        <span>同步并设为 {{ selectedYear }} 年工作区日历</span>
      </button>
    </div>

    <!-- 月份快速切换胶囊导航条 -->
    <div class="month-capsule-bar">
      <div class="month-nav-controls">
        <button
          class="nav-arrow-btn"
          type="button"
          :title="selectedMonth === 1 ? `切换至 ${selectedYear - 1} 年 12 月` : '切换至上个月'"
          @click="goToPrevMonth"
        >
          ◀
        </button>
        <span class="year-label">{{ selectedYear }}年 {{ selectedMonth }}月</span>
        <button
          class="nav-arrow-btn"
          type="button"
          :title="selectedMonth === 12 ? `切换至 ${selectedYear + 1} 年 1 月` : '切换至下个月'"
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
              active: selectedMonth === m,
              'is-current-real': currentRealMonthNum === m && selectedYear === currentRealYearNum
            }
          ]"
          @click="selectedMonth = m"
        >
          <span class="capsule-month-num">{{ m }}月</span>
        </button>
      </div>

      <div class="month-quick-actions">
        <button
          class="btn btn-sm this-month-btn"
          type="button"
          :class="{ 'is-active': selectedMonth === currentRealMonthNum && selectedYear === currentRealYearNum }"
          title="快速回到当前自然月"
          style="display: inline-flex; align-items: center; gap: 4px;"
          @click="goToThisMonth"
        >
          <Sparkles :size="13" />
          <span>本月 ({{ currentRealYearNum }}-{{ String(currentRealMonthNum).padStart(2, '0') }})</span>
        </button>
      </div>
    </div>

    <div class="notice-box" style="margin-bottom: 0">
      未特别设置的日期按星期自动推断：周一至周五为工作日，周六周日为休息日。点击日期卡片可以自定义覆盖设置（节假日、调休上班等）。
    </div>

    <div class="card calendar-card">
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
                'clickable',
                {
                  'is-today': cell.day.date === todayDateStr,
                  'adjusted-workday': cell.day.tags.includes('adjusted_workday') || (cell.day.day_type === 'workday' && (cell.day.weekday === 'saturday' || cell.day.weekday === 'sunday'))
                }
              ] : 'empty'
            ]"
            @click="cell.day && openDay(cell.day)"
          >
            <template v-if="cell.day">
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
                </div>
              </div>
              <div v-if="cell.day.tags.length > 0" class="hint" style="margin-top: auto; font-size: 11px; color: #64748b">
                {{ cell.day.tags.join('、') }}
              </div>
            </template>
          </div>
        </template>
      </div>
    </div>

    <!-- 节假日同步与离线导入弹窗 -->
    <ModalDialog v-if="showSyncModal" :title="dryRunResult ? '节假日导入预检报告 (Dry Run)' : '同步中国法定节假日与调休'" @close="showSyncModal = false">
      <!-- 模式 1: 显示 Dry Run 预检报告 -->
      <div v-if="dryRunResult" style="display: flex; flex-direction: column; gap: 14px">
        <div v-if="dryRunResult.diff.isYearChanged && dryRunResult.currentYear" class="notice-box" style="margin-bottom: 0; background: #fffbeb; border-color: #fef3c7; color: #b45309; display: flex; gap: 8px;">
          <AlertTriangle :size="16" style="color: #b45309; flex-shrink: 0; margin-top: 2px;" />
          <div><strong>注意：</strong>拟导入的目标年份为 <strong>{{ dryRunResult.year }} 年</strong>，而当前工作区日历年份为 <strong>{{ dryRunResult.currentYear }} 年</strong>。导入后工作区日历年份将被更新。</div>
        </div>

        <div class="card" style="padding: 12px; background: #f8fafc; border-color: #e2e8f0">
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; font-size: 13px">
            <div><strong>目标年份：</strong>{{ dryRunResult.year }} 年</div>
            <div><strong>数据源：</strong>{{ dryRunResult.sourceName }}</div>
            <div><strong>法定节假日：</strong><span style="color: #ef4444; font-weight: 600">{{ dryRunResult.holidayDaysCount }} 天</span></div>
            <div><strong>调休补班：</strong><span style="color: #b45309; font-weight: 600">{{ dryRunResult.adjustedWorkdaysCount }} 天</span></div>
          </div>
        </div>

        <div class="card" style="padding: 12px">
          <div style="font-size: 13px; font-weight: 600; margin-bottom: 8px; color: #334155; display: flex; align-items: center; gap: 6px;">
            <BarChart3 :size="15" style="color: #3b82f6;" />
            <span>变更差异统计：</span>
            <span style="color: #10b981; margin-left: 6px">+ 新增 {{ dryRunResult.diff.addedDates.length }} 处</span>
            <span style="color: #f59e0b; margin-left: 6px">~ 修改 {{ dryRunResult.diff.modifiedDates.length }} 处</span>
            <span style="color: #ef4444; margin-left: 6px">- 移除 {{ dryRunResult.diff.removedDates.length }} 处</span>
          </div>

          <div v-if="dryRunResult.diff.items.length > 0" style="max-height: 180px; overflow-y: auto; font-size: 12px; display: flex; flex-direction: column; gap: 4px">
            <div
              v-for="item in dryRunResult.diff.items.slice(0, 15)"
              :key="item.date"
              style="display: flex; justify-content: space-between; padding: 3px 6px; background: #f1f5f9; border-radius: 4px"
            >
              <span>
                <strong :style="{ color: item.action === 'added' ? '#10b981' : item.action === 'modified' ? '#f59e0b' : '#ef4444' }">
                  [{{ item.action === 'added' ? '新增' : item.action === 'modified' ? '修改' : '移除' }}]
                </strong>
                {{ item.date }}
              </span>
              <span style="color: #64748b">
                <template v-if="item.action === 'added'">
                  {{ item.newType === 'holiday' ? '法定节假日' : '调休工作日' }} ({{ item.newTags?.join(', ') || '无' }})
                </template>
                <template v-else-if="item.action === 'modified'">
                  原为 {{ item.oldType }} → 拟改为 {{ item.newType }}
                </template>
                <template v-else>
                  移除原配置 ({{ item.oldType }})
                </template>
              </span>
            </div>
            <div v-if="dryRunResult.diff.items.length > 15" style="text-align: center; color: #94a3b8; font-size: 11px">
              ... 其余 {{ dryRunResult.diff.items.length - 15 }} 处变更已省略
            </div>
          </div>
          <div v-else style="font-size: 12px; color: #64748b; text-align: center; padding: 10px 0; display: flex; align-items: center; justify-content: center; gap: 6px;">
            <CheckCircle2 :size="16" style="color: #10b981;" />
            <span>与当前日历完全一致，无任何变更差异。</span>
          </div>
        </div>

        <div class="hint" style="font-size: 11px; color: #64748b; display: flex; align-items: center; gap: 6px;">
          <ShieldCheck :size="14" style="color: #10b981;" />
          <span>安全机制：点击确认后，系统将自动将原 <code>calendar.yml</code> 备份为 <code>calendar.yml.bak</code>。</span>
        </div>
      </div>

      <!-- 模式 2: 配置与选择页面 -->
      <div v-else style="display: flex; flex-direction: column; gap: 14px">
        <!-- 顶部 Tab 切换条 -->
        <div class="sync-modal-tabs">
          <button
            type="button"
            :class="['sync-tab-btn', { active: syncTab === 'online' }]"
            style="display: inline-flex; align-items: center; gap: 6px;"
            @click="syncTab = 'online'"
          >
            <Globe :size="14" />
            <span>在线云端同步</span>
          </button>
          <button
            type="button"
            :class="['sync-tab-btn', { active: syncTab === 'offline' }]"
            style="display: inline-flex; align-items: center; gap: 6px;"
            @click="syncTab = 'offline'"
          >
            <HardDrive :size="14" />
            <span>离线模式导入</span>
          </button>
          <button
            type="button"
            :class="['sync-tab-btn', { active: syncTab === 'guide' }]"
            style="display: inline-flex; align-items: center; gap: 6px;"
            @click="syncTab = 'guide'"
          >
            <BookOpen :size="14" />
            <span>离线使用指引</span>
          </button>
        </div>

        <!-- Tab 1: 在线云端同步 -->
        <div v-if="syncTab === 'online'" style="display: flex; flex-direction: column; gap: 12px">
          <div class="notice-box" style="margin-bottom: 0; display: flex; gap: 8px;">
            <Lightbulb :size="16" style="color: #0284c7; flex-shrink: 0; margin-top: 2px;" />
            <div>适合具备外网连接的机器。数据基于国务院办公厅发布的法定节假日安排，支持从高可用公共 CDN 自动拉取全年的节假日及调休补班。</div>
          </div>

          <div class="field">
            <label>目标年份</label>
            <input
              v-model.number="syncYear"
              type="number"
              min="2008"
              max="2035"
              placeholder="例如：2026"
            />
          </div>

          <div class="field">
            <label>数据源线路</label>
            <select v-model="syncProvider">
              <option value="auto">智能多源容灾（首选 jsDelivr CDN，失败自动降级）</option>
              <option value="holiday-cn">社区精选库（NateScarlet / Fastly CDN）</option>
              <option value="holiday-cn-github">社区精选库（GitHub Raw 镜像）</option>
              <option value="chinese-holidays">chinese-holidays (unpkg)</option>
              <option value="timor">timor.tech 节假日 API</option>
            </select>
            <span class="hint">若网络环境受限，系统会自动切换备选镜像线路重试。</span>
          </div>
        </div>

        <!-- Tab 2: 离线模式导入 -->
        <div v-else-if="syncTab === 'offline'" style="display: flex; flex-direction: column; gap: 12px">
          <div class="notice-box" style="margin-bottom: 0; display: flex; gap: 8px;">
            <Lock :size="16" style="color: #475569; flex-shrink: 0; margin-top: 2px;" />
            <div>适合政企专网、隔离机房或无外网连接的机器。提供内置数据一键加载、本地文件载入或直接粘贴文本三种方式。</div>
          </div>

          <!-- 离线子模式单选 -->
          <div style="display: flex; gap: 16px; margin: 4px 0">
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; font-weight: 500">
              <input v-model="offlineMode" type="radio" value="builtin" />
              1. 客户端内置数据（推荐）
            </label>
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; font-weight: 500">
              <input v-model="offlineMode" type="radio" value="file" />
              2. 本地文件导入
            </label>
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; font-weight: 500">
              <input v-model="offlineMode" type="radio" value="paste" />
              3. 粘贴数据文本
            </label>
          </div>

          <!-- 子模式 1: 内置离线数据包 -->
          <div v-if="offlineMode === 'builtin'" class="card" style="padding: 12px; background: #f8fafc; border-color: #e2e8f0">
            <div class="field" style="margin-bottom: 0">
              <label>选择内置已收录年份</label>
              <select v-model="selectedBuiltinYear">
                <option v-for="y in builtinYears" :key="y" :value="y">
                  {{ y }} 年中国法定节假日（离线已内置）
                </option>
              </select>
              <span class="hint">应用已内置 {{ builtinYears.join('、') }} 年完整的官方放假与调休补班数据，断网直接秒级加载。</span>
            </div>
          </div>

          <!-- 子模式 2: 选择本地文件 -->
          <div v-else-if="offlineMode === 'file'" class="card" style="padding: 12px; background: #f8fafc; border-color: #e2e8f0">
            <div class="field" style="margin-bottom: 0">
              <label>选择节假日文件（支持 .json / .yml / .yaml）</label>
              <div style="display: flex; gap: 8px; align-items: center">
                <input
                  type="text"
                  readonly
                  :value="selectedFile ? `${selectedFile.fileName} (${selectedFile.filePath})` : '尚未选择文件'"
                  style="flex: 1; background: #fff; cursor: default"
                />
                <button class="btn btn-secondary" type="button" style="display: inline-flex; align-items: center; gap: 4px;" @click="handlePickHolidayFile">
                  <FolderOpen :size="14" />
                  <span>浏览文件...</span>
                </button>
              </div>
              <span class="hint">支持 holiday-cn 的标准 JSON 文件，或 Easy Schedule 的 calendar.yml 配置文件。</span>
            </div>
          </div>

          <!-- 子模式 3: 直接粘贴内容 -->
          <div v-else-if="offlineMode === 'paste'" style="display: flex; flex-direction: column; gap: 8px">
            <div class="field" style="margin-bottom: 0">
              <label>粘贴 JSON 或 YAML 数据内容</label>
              <textarea
                v-model="pasteContent"
                rows="6"
                placeholder="在此粘贴节假日 JSON 数据（如 holiday-cn 的 days 数组）或 calendar.yml 内容..."
                style="font-family: monospace; font-size: 12px; resize: vertical"
              ></textarea>
              <span class="hint">如果通过内网聊天工具发送了文本，可直接粘贴在此快速导入。</span>
            </div>
          </div>
        </div>

        <!-- Tab 3: 离线操作指引 -->
        <div v-else-if="syncTab === 'guide'" class="offline-guide-content">
          <div class="guide-section">
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
              <Pin :size="16" style="color: #3b82f6;" />
              <h4 style="margin: 0;">离线更新三步走</h4>
            </div>
            <ol>
              <li>
                <strong>在外网电脑下载数据</strong>：访问下方的开源数据源，另存为 <code>2026.json</code> 文件或复制文本。
              </li>
              <li>
                <strong>传输至内网机器</strong>：通过 U 盘、移动硬盘或内网聊天工具将文件或文本复制到本机。
              </li>
              <li>
                <strong>切换至「离线模式导入」</strong>：选择已下载的文件或粘贴文本，点击导入即可完成更新。
              </li>
            </ol>
          </div>

          <div class="guide-section">
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
              <Globe :size="16" style="color: #3b82f6;" />
              <h4 style="margin: 0;">官方与公共推荐数据源</h4>
            </div>
            <div class="source-links-list">
              <div class="source-item">
                <span class="source-name">NateScarlet / holiday-cn (推荐)</span>
                <code class="source-url">https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/2026.json</code>
              </div>
              <div class="source-item">
                <span class="source-name">GitHub Raw 镜像</span>
                <code class="source-url">https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/2026.json</code>
              </div>
              <div class="source-item">
                <span class="source-name">中国政府网（官方通知）</span>
                <span class="source-desc">每年 11~12 月发布《国务院办公厅关于XXXX年部分节假日安排的通知》</span>
              </div>
            </div>
          </div>

          <div class="guide-section">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px">
              <div style="display: flex; align-items: center; gap: 6px;">
                <FileText :size="16" style="color: #3b82f6;" />
                <h4 style="margin: 0;">标准 JSON 格式示例</h4>
              </div>
              <button class="btn btn-sm" type="button" style="display: inline-flex; align-items: center; gap: 4px;" @click="copySampleJson">
                <Copy :size="13" />
                <span>复制样例数据</span>
              </button>
            </div>
            <pre class="sample-json-box"><code>{
  "year": 2026,
  "days": [
    { "name": "元旦", "date": "2026-01-01", "isOffDay": true },
    { "name": "元旦", "date": "2026-01-04", "isOffDay": false }, // 调休上班
    { "name": "春节", "date": "2026-02-14", "isOffDay": false },
    { "name": "春节", "date": "2026-02-15", "isOffDay": true }
  ]
}</code></pre>
          </div>
        </div>
      </div>

      <template #actions>
        <!-- 当显示 Dry Run 预检报告时 -->
        <template v-if="dryRunResult">
          <button class="btn" type="button" :disabled="syncing" style="display: inline-flex; align-items: center; gap: 4px;" @click="dryRunResult = null">
            <ArrowLeft :size="14" />
            <span>返回修改</span>
          </button>
          <button class="btn btn-primary" type="button" :disabled="syncing" style="display: inline-flex; align-items: center; gap: 4px;" @click="handleConfirmApply">
            <Save :size="14" />
            <span>{{ syncing ? '正在写入...' : '确认覆盖并备份原日历' }}</span>
          </button>
        </template>

        <!-- 当处于配置界面时 -->
        <template v-else>
          <button class="btn" type="button" :disabled="syncing" @click="showSyncModal = false">关闭</button>

          <button
            v-if="syncTab === 'online'"
            class="btn btn-primary"
            type="button"
            :disabled="syncing"
            style="display: inline-flex; align-items: center; gap: 4px;"
            @click="handleRunDryRunPreview"
          >
            <Search :size="14" />
            <span>{{ syncing ? '正在预检...' : '预检并查看变更 (Dry Run)' }}</span>
          </button>

          <button
            v-else-if="syncTab === 'offline' && offlineMode === 'builtin'"
            class="btn btn-primary"
            type="button"
            :disabled="syncing"
            style="display: inline-flex; align-items: center; gap: 4px;"
            @click="handleRunDryRunPreview"
          >
            <Search :size="14" />
            <span>{{ syncing ? '正在预检...' : '预检内置数据 (Dry Run)' }}</span>
          </button>

          <button
            v-else-if="syncTab === 'offline' && offlineMode === 'file'"
            class="btn btn-primary"
            type="button"
            :disabled="syncing || !selectedFile"
            style="display: inline-flex; align-items: center; gap: 4px;"
            @click="handleRunDryRunPreview"
          >
            <Search :size="14" />
            <span>{{ syncing ? '正在预检...' : '预检文件并比对差异 (Dry Run)' }}</span>
          </button>

          <button
            v-else-if="syncTab === 'offline' && offlineMode === 'paste'"
            class="btn btn-primary"
            type="button"
            :disabled="syncing || !pasteContent.trim()"
            style="display: inline-flex; align-items: center; gap: 4px;"
            @click="handleRunDryRunPreview"
          >
            <Search :size="14" />
            <span>{{ syncing ? '正在预检...' : '预检文本并比对差异 (Dry Run)' }}</span>
          </button>
        </template>
      </template>
    </ModalDialog>

    <ModalDialog v-if="editingDay" :title="`设置 ${editingDay.date}（周${weekdayLabels[editingDay.weekday]}）`" @close="editingDay = null">
      <div class="field">
        <label>日期类型</label>
        <select v-model="editDayType">
          <option value="workday">工作日</option>
          <option value="rest_day">休息日</option>
          <option value="holiday">节假日</option>
        </select>
      </div>
      <div class="field">
        <label>标签（可选，用顿号或逗号分隔）</label>
        <input v-model="editTags" type="text" placeholder="例如：spring_festival、adjusted_workday" />
        <span class="hint">规则可以用标签区分春节（spring_festival）、国庆（national_day）等重大节假日。</span>
      </div>
      <template #actions>
        <button class="btn btn-danger" type="button" :disabled="busy" @click="resetDay">恢复默认推断</button>
        <button class="btn" type="button" @click="editingDay = null">取消</button>
        <button class="btn btn-primary" type="button" :disabled="busy" @click="saveDay">保存</button>
      </template>
    </ModalDialog>
  </div>
</template>

<style scoped>
.year-selector-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #f1f5f9;
  padding: 2px 4px;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
}

.year-select-dropdown {
  background: transparent;
  border: none;
  font-size: 14px;
  font-weight: 700;
  color: #1e293b;
  padding: 2px 4px;
  cursor: pointer;
  outline: none;
}

.month-capsule-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 8px 12px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
  flex-wrap: wrap;
}

.month-nav-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.nav-arrow-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #475569;
  cursor: pointer;
  font-size: 12px;
  transition: all 0.15s ease;
}

.nav-arrow-btn:hover:not(:disabled) {
  background: #e2e8f0;
  color: #0f172a;
  border-color: #cbd5e1;
}

.year-label {
  font-size: 14px;
  font-weight: 700;
  color: #1e293b;
  padding: 0 4px;
  min-width: 62px;
  text-align: center;
}

.month-capsule-list {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  overflow-x: auto;
  padding: 2px 0;
  scrollbar-width: none;
}

.month-capsule-list::-webkit-scrollbar {
  display: none;
}

.month-capsule-btn {
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: #475569;
  font-size: 13px;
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
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.25);
}

.month-capsule-btn.is-current-real:not(.active) {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
}

.this-month-btn.is-active {
  background: #eff6ff;
  border-color: #93c5fd;
  color: #1d4ed8;
}

.calendar-card {
  padding: 16px 20px 24px;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.month-grid-head-row {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 8px;
  margin-bottom: 8px;
}

.day-date-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
}

.today-tag {
  font-size: 10px;
  font-weight: 600;
  padding: 0 4px;
  border-radius: 4px;
  background: #3b82f6;
  color: #ffffff;
  line-height: 1.4;
}

.day-badges {
  display: flex;
  align-items: center;
  gap: 3px;
}

.day-tag.adjusted {
  background: #fef3c7;
  color: #b45309;
  font-weight: 700;
  border: 1px solid #fde68a;
}

.sync-modal-tabs {
  display: flex;
  gap: 6px;
  border-bottom: 1px solid #e2e8f0;
  padding-bottom: 8px;
}

.sync-tab-btn {
  padding: 6px 14px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  font-size: 13px;
  font-weight: 500;
  color: #64748b;
  cursor: pointer;
  transition: all 0.15s ease;
}

.sync-tab-btn:hover:not(.active) {
  background: #f1f5f9;
  color: #1e293b;
}

.sync-tab-btn.active {
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #2563eb;
  font-weight: 600;
}

.offline-guide-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 380px;
  overflow-y: auto;
  padding-right: 4px;
}

.guide-section h4 {
  margin: 0 0 6px 0;
  font-size: 13px;
  color: #1e293b;
}

.guide-section ol {
  margin: 0;
  padding-left: 20px;
  font-size: 12px;
  color: #475569;
  line-height: 1.6;
}

.source-links-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 10px;
}

.source-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.source-name {
  font-size: 12px;
  font-weight: 600;
  color: #334155;
}

.source-url {
  font-size: 11px;
  color: #2563eb;
  background: #eff6ff;
  padding: 2px 6px;
  border-radius: 4px;
  word-break: break-all;
}

.source-desc {
  font-size: 11px;
  color: #64748b;
}

.sample-json-box {
  margin: 0;
  padding: 8px 12px;
  background: #1e293b;
  color: #f8fafc;
  border-radius: 6px;
  font-size: 11px;
  line-height: 1.4;
  overflow-x: auto;
}
</style>
