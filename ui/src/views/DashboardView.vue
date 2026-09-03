<script setup lang="ts">
import { computed, ref } from 'vue';
import { storeToRefs } from 'pinia';
import {
  BookOpen,
  ClipboardList,
  CalendarRange,
  Check,
  ArrowRight,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '../stores/workspace';
import { useScheduleStore } from '../stores/schedule';
import ModalDialog from '../components/ModalDialog.vue';

const store = useWorkspaceStore();
const scheduleStore = useScheduleStore();
const { setup, schedule, staffList, outputs, calendar } = storeToRefs(store);

const holidayYear = ref(new Date().getFullYear());
const initializing = ref(false);
const fileToDelete = ref<{ path: string; month: string | null } | null>(null);
const deleting = ref(false);

async function confirmDelete() {
  if (!fileToDelete.value) return;
  deleting.value = true;
  try {
    await store.deleteOutput({ path: fileToDelete.value.path });
    fileToDelete.value = null;
  } catch {
    // error handled by store toast
  } finally {
    deleting.value = false;
  }
}

const statusText = computed(() => {
  switch (setup.value?.status) {
    case 'missing_project':
      return '尚未初始化';
    case 'missing_staff':
      return '缺少人员';
    case 'missing_groups':
      return '缺少分组';
    case 'missing_rules':
      return '缺少模板';
    case 'ready':
      return '配置完整';
    default:
      return '加载中';
  }
});

const staffCount = computed(() => staffList.value?.staff.length ?? 0);
const groupCount = computed(() => (schedule.value ? Object.keys(schedule.value.groups).length : 0));
const templateCount = computed(() => store.templateCount);
const ruleCount = computed(() => store.ruleCount);
const hasCalendar = computed(() => Boolean(calendar.value?.year));

async function initialize() {
  initializing.value = true;
  try {
    const result = await store.initializeProject(holidayYear.value);
    const sourceText =
      result.holidaySource === 'cached'
        ? '使用缓存的节假日日历'
        : result.holidaySource === 'fetched'
          ? '已拉取中国节假日候选日历'
          : '网络不可用，已创建空白日历（稍后可在“节假日日历”页调整）';
    store.showToast('success', `初始化完成。${sourceText}。`);
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    initializing.value = false;
  }
}
</script>

<template>
  <div class="dashboard-page">
    <div class="view-header">
      <div>
        <h1 style="margin-bottom: 4px;">工作区总览</h1>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="badge" :class="{ 'badge-ready': setup?.status === 'ready' }">{{ statusText }}</span>
          <span class="hint">{{ store.workspaceName }}</span>
        </div>
      </div>
      <div class="toolbar" style="margin-bottom: 0;">
        <button class="btn" type="button" style="border-color: #3b82f6; color: #1d4ed8; background: #eff6ff; display: inline-flex; align-items: center; gap: 6px;" @click="store.navigate('guide')">
          <BookOpen :size="15" />
          <span>使用指南与排班说明</span>
        </button>
      </div>
    </div>

    <div v-if="setup?.status === 'missing_project'" class="card">
      <h2 class="card-title">初始化排班项目</h2>
      <p>将在当前目录创建空项目骨架：schedule.yml、calendar.yml、.easy-schedule/state.json。不会写入示例人员。</p>
      <div class="field">
        <label>节假日日历年份</label>
        <input v-model.number="holidayYear" type="number" min="2020" max="2100" style="width: 140px" />
        <span class="hint">会尝试拉取该年份的中国节假日候选日历；网络不可用时创建空白日历。</span>
      </div>
      <button class="btn btn-primary" type="button" :disabled="initializing" @click="initialize">
        {{ initializing ? '初始化中…' : '初始化项目' }}
      </button>
    </div>

    <template v-else>
      <!-- 统计指标卡片 -->
      <div class="stat-cards">
        <div class="stat-card" style="cursor: pointer" @click="store.navigate('staff')">
          <div class="stat-value">{{ staffCount }}</div>
          <div class="stat-label">人员名单</div>
        </div>
        <div class="stat-card" style="cursor: pointer" @click="store.navigate('groups')">
          <div class="stat-value">{{ groupCount }}</div>
          <div class="stat-label">轮转分组</div>
        </div>
        <div class="stat-card" style="cursor: pointer" @click="store.navigate('rules')">
          <div class="stat-value">{{ templateCount }}</div>
          <div class="stat-label">模板 / {{ ruleCount }} 条规则</div>
        </div>
        <div class="stat-card" style="cursor: pointer" @click="store.navigate('preview')">
          <div class="stat-value">{{ outputs?.latestMonth ?? '未生成' }}</div>
          <div class="stat-label">排班已生成到</div>
        </div>
      </div>

      <!-- 排班全流程向导 Checklist -->
      <div class="card wizard-card">
        <div class="wizard-header">
          <div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <ClipboardList :size="18" style="color: var(--primary);" />
              <h2 class="card-title" style="margin-bottom: 0;">排班全流程向导</h2>
            </div>
            <div class="hint">按照以下步骤完成基础配置即可开始全自动化排班</div>
          </div>
          <button class="btn btn-primary" type="button" style="display: inline-flex; align-items: center; gap: 6px;" @click="store.navigate('preview')">
            <CalendarRange :size="15" />
            <span>前往排班看板</span>
          </button>
        </div>

        <div class="steps-flow">
          <!-- 步骤 1 -->
          <div class="flow-item" :class="{ done: staffCount > 0 }">
            <div class="flow-indicator">
              <Check v-if="staffCount > 0" :size="16" :stroke-width="3" />
              <span v-else>1</span>
            </div>
            <div class="flow-content">
              <div class="flow-title-row">
                <strong>第 1 步：录入人员名单</strong>
                <span v-if="staffCount > 0" class="badge-tag done-tag">已录入 {{ staffCount }} 人</span>
                <span v-else class="badge-tag todo-tag">待添加</span>
              </div>
              <div class="flow-desc">维护参与值班的员工名单，支持直接从 Excel 或通讯录批量粘贴。</div>
            </div>
            <button class="btn btn-sm" type="button" @click="store.navigate('staff')">
              {{ staffCount > 0 ? '管理人员' : '去添加人员' }}
            </button>
          </div>

          <!-- 步骤 2 -->
          <div class="flow-item" :class="{ done: groupCount > 0 }">
            <div class="flow-indicator">
              <Check v-if="groupCount > 0" :size="16" :stroke-width="3" />
              <span v-else>2</span>
            </div>
            <div class="flow-content">
              <div class="flow-title-row">
                <strong>第 2 步：组建轮转分组</strong>
                <span v-if="groupCount > 0" class="badge-tag done-tag">已建 {{ groupCount }} 组</span>
                <span v-else class="badge-tag todo-tag">待建组</span>
              </div>
              <div class="flow-desc">将人员划分至对应值班组。<strong>组内成员排列顺序即为排班轮转顺序</strong>。</div>
            </div>
            <button class="btn btn-sm" type="button" :disabled="staffCount === 0" @click="store.navigate('groups')">
              {{ groupCount > 0 ? '调整分组' : '去建分组' }}
            </button>
          </div>

          <!-- 步骤 3 -->
          <div class="flow-item" :class="{ done: templateCount > 0 && ruleCount > 0 }">
            <div class="flow-indicator">
              <Check v-if="templateCount > 0 && ruleCount > 0" :size="16" :stroke-width="3" />
              <span v-else>3</span>
            </div>
            <div class="flow-content">
              <div class="flow-title-row">
                <strong>第 3 步：配置排班模板与规则</strong>
                <span v-if="templateCount > 0 && ruleCount > 0" class="badge-tag done-tag">已配 {{ templateCount }} 模板</span>
                <span v-else class="badge-tag todo-tag">待配置</span>
              </div>
              <div class="flow-desc">定义班次（如白班/夜班）以及对应日期类型（工作日/周末/法定节假日）的指派组。</div>
            </div>
            <button class="btn btn-sm" type="button" :disabled="groupCount === 0" @click="store.navigate('rules')">
              {{ templateCount > 0 ? '修改规则' : '去配模板' }}
            </button>
          </div>

          <!-- 步骤 4 -->
          <div class="flow-item" :class="{ done: hasCalendar }">
            <div class="flow-indicator">
              <Check v-if="hasCalendar" :size="16" :stroke-width="3" />
              <span v-else>4</span>
            </div>
            <div class="flow-content">
              <div class="flow-title-row">
                <strong>第 4 步：校对法定节假日与调休日历</strong>
                <span v-if="hasCalendar" class="badge-tag done-tag">{{ calendar?.year }} 年日历</span>
                <span v-else class="badge-tag todo-tag">待校对</span>
              </div>
              <div class="flow-desc">系统自动识别官方节假日与周末调休上班日，支持在日历中点击微调。</div>
            </div>
            <button class="btn btn-sm" type="button" @click="store.navigate('calendar')">
              校对日历
            </button>
          </div>

          <!-- 步骤 5 -->
          <div class="flow-item ready-item">
            <div class="flow-indicator highlight">5</div>
            <div class="flow-content">
              <div class="flow-title-row">
                <strong>第 5 步：前往排班看板生成与调班</strong>
                <span v-if="outputs && outputs.schedules.length > 0" class="badge-tag done-tag">已生成 {{ outputs.schedules.length }} 个月</span>
                <span v-else class="badge-tag" style="background: #e0e7ff; color: #3730a3;">准备就绪</span>
              </div>
              <div class="flow-desc">一键计算并生成当月排班，直接在表格中点击调班换人、导出 CSV 或同步飞书。</div>
            </div>
            <button class="btn btn-primary btn-sm" type="button" :disabled="setup?.status !== 'ready'" style="display: inline-flex; align-items: center; gap: 4px;" @click="store.navigate('preview')">
              <span>进入看板</span>
              <ArrowRight :size="14" />
            </button>
          </div>
        </div>
      </div>

      <!-- 已生成排班文件与历史记录 -->
      <div v-if="outputs && outputs.schedules.length > 0" class="card">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <div>
            <h2 class="card-title" style="margin-bottom: 2px;">已生成排班文件与记录</h2>
            <div class="hint">已在本地 <code>exports/</code> 目录落盘保存的各月排班数据，支持在看板中随时查看与微调</div>
          </div>
          <span class="badge" style="background: #f1f5f9; color: #475569;">共 {{ outputs.schedules.length }} 份文件</span>
        </div>
        <table class="table">
          <thead>
            <tr>
              <th style="width: 120px;">月份</th>
              <th>文件路径</th>
              <th style="width: 100px;">格式</th>
              <th style="width: 220px;">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="file in outputs.schedules" :key="file.path">
              <td><strong>{{ file.month }}</strong></td>
              <td><code>{{ file.path }}</code></td>
              <td><span class="badge" style="background: #e2e8f0; color: #334155; font-size: 11px;">{{ file.format.toUpperCase() }}</span></td>
              <td>
                <div style="display: flex; gap: 10px; align-items: center;">
                  <button
                    v-if="file.month"
                    class="btn-link"
                    type="button"
                    @click="
                      scheduleStore.loadMonth(file.month, true);
                      store.navigate('preview');
                    "
                  >
                    在看板中查看
                  </button>
                  <button class="btn-link" type="button" @click="store.revealPath(file.path)">打开目录</button>
                  <button class="btn-link" style="color: #ef4444" type="button" @click="fileToDelete = file">删除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <ModalDialog v-if="fileToDelete" :title="`删除排班文件`" @close="fileToDelete = null">
      <p>确定要删除排班文件 <code>{{ fileToDelete.path }}</code> 吗？</p>
      <div class="notice-box" style="border-left: 4px solid #ef4444; background: #fef2f2; color: #991b1b">
        删除后该排班数据文件将被移除。如需重新生成，可在排班看板中重新计算保存。
      </div>
      <template #actions>
        <button class="btn" type="button" @click="fileToDelete = null">取消</button>
        <button class="btn btn-primary" style="background: #ef4444; border-color: #ef4444" type="button" :disabled="deleting" @click="confirmDelete">
          {{ deleting ? '删除中…' : '确认删除' }}
        </button>
      </template>
    </ModalDialog>
  </div>
</template>

<style scoped>
.dashboard-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.badge-ready {
  background: #dcfce7;
  color: #15803d;
}

.wizard-card {
  border-left: 4px solid var(--primary);
}

.wizard-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}

.steps-flow {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.flow-item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 14px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  transition: all 0.15s ease;
}

.flow-item:hover {
  background: #f1f5f9;
  border-color: #cbd5e1;
}

.flow-item.done {
  background: #fcfdfd;
  border-color: #e2e8f0;
}

.flow-indicator {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: #cbd5e1;
  color: #ffffff;
  font-weight: 700;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.flow-item.done .flow-indicator {
  background: #10b981;
}

.flow-indicator.highlight {
  background: var(--primary);
}

.flow-content {
  flex: 1;
}

.flow-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 2px;
}

.flow-title-row strong {
  font-size: 13px;
  color: #1e293b;
}

.flow-desc {
  font-size: 12px;
  color: #64748b;
}

.badge-tag {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 10px;
  font-weight: 500;
}

.done-tag {
  background: #dcfce7;
  color: #15803d;
}

.todo-tag {
  background: #fee2e2;
  color: #b91c1c;
}
</style>
