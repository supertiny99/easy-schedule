<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  BookOpen,
  Lightbulb,
  Upload,
  FolderOpen,
  Plus,
  ArrowRight,
  Package,
} from 'lucide-vue-next';
import { getApi } from '../api';
import { useWorkspaceStore } from '../stores/workspace';
import type { ParsedBundleSummary } from '../../src/services/types.js';
import ModalDialog from '../components/ModalDialog.vue';
import GuideView from './GuideView.vue';

const store = useWorkspaceStore();
const defaultDir = ref('');
const projectName = ref('');
const creating = ref(false);
const showGuideModal = ref(false);

// 导入备份状态
const importModalOpen = ref(false);
const importing = ref(false);
const importedFileContent = ref('');
const importSummary = ref<ParsedBundleSummary | null>(null);
const importProjectName = ref('');
const importRestoreState = ref(true);
const importRestoreOutputs = ref(true);

onMounted(async () => {
  defaultDir.value = await getApi().getDefaultWorkspaceDir();
  await store.loadRecents().catch(() => undefined);
});

async function pickAndOpen() {
  const dir = await getApi().selectDirectory();
  if (dir) {
    await store.openWorkspace(dir);
  }
}

async function createProject() {
  const name = projectName.value.trim();
  if (!name) {
    store.error = '请输入项目名称。';
    return;
  }

  creating.value = true;
  try {
    await store.createWorkspace(defaultDir.value, name);
  } finally {
    creating.value = false;
  }
}

async function selectAndParseImportFile() {
  try {
    const file = await getApi().selectImportFile();
    if (!file) return;

    const summary = await getApi().parseBundle(file.content);
    importedFileContent.value = file.content;
    importSummary.value = summary;
    
    // 默认项目名称
    const baseName = summary.projectName || file.fileName.replace(/\.(json|easyschedule)$/i, '').replace(/^easy-schedule-/, '');
    importProjectName.value = baseName || '导入的排班项目';
    importRestoreState.value = summary.hasState;
    importRestoreOutputs.value = summary.outputCount > 0;
    importModalOpen.value = true;
  } catch (error) {
    store.showToast('error', `解析备份文件失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function confirmImportAsNew() {
  const name = importProjectName.value.trim();
  if (!name) {
    store.showToast('error', '请输入新建项目名称。');
    return;
  }

  importing.value = true;
  try {
    const res = await getApi().importAsNewWorkspace({
      parentDir: defaultDir.value,
      name,
      bundleData: importedFileContent.value,
      restoreState: importRestoreState.value,
      restoreOutputs: importRestoreOutputs.value,
    });

    importModalOpen.value = false;
    store.workspacePath = res.setup.workspace;
    store.workspaceName = name;
    store.currentView = 'dashboard';
    store.subscribeWorkspaceChanged();
    await store.refresh();
    await store.loadRecents();
    store.showToast(
      'success',
      `成功导入工作区！已导入 ${res.importResult.summary.staffCount} 位人员、${res.importResult.summary.groupCount} 个分组、${res.importResult.summary.ruleCount} 条规则。`,
    );
  } catch (error) {
    store.showToast('error', `导入失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    importing.value = false;
  }
}

function formatOpenedAt(value: string): string {
  return value.replace('T', ' ').slice(0, 16);
}
</script>

<template>
  <div class="start-page">
    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px;">
      <div>
        <h1 style="margin-bottom: 4px;">Easy Schedule 排班助手</h1>
        <p class="subtitle" style="margin-bottom: 0;">本地规则驱动、自动化公平轮转、中国节假日感知的现代值班排班工具。</p>
      </div>
      <button class="btn" type="button" style="border-color: #3b82f6; color: #1d4ed8; background: #eff6ff; font-weight: 500; display: inline-flex; align-items: center; gap: 6px;" @click="showGuideModal = true">
        <BookOpen :size="15" />
        <span>使用说明与指南</span>
      </button>
    </div>

    <!-- 快速入门向导卡片 -->
    <div class="card onboarding-banner">
      <div class="onboarding-header">
        <div style="display: flex; align-items: center; gap: 8px;">
          <Lightbulb :size="18" style="color: #eab308;" />
          <h2 class="card-title" style="margin-bottom: 0;">新手速览：排班核心 4 步法</h2>
        </div>
        <span class="badge" style="background: #e0e7ff; color: #3730a3;">极速上手</span>
      </div>
      <p style="font-size: 13px; color: #475569; margin: 8px 0 12px 0;">
        Easy Schedule 让繁琐的每月排班自动化，只需配置一次规则，即可长期按序公平轮转：
      </p>
      <div class="workflow-steps">
        <div class="workflow-step">
          <div class="workflow-badge">1</div>
          <div class="workflow-text">
            <strong>录入人员</strong>
            <span>批量粘贴员工姓名花名册</span>
          </div>
        </div>
        <div class="workflow-arrow"><ArrowRight :size="14" /></div>
        <div class="workflow-step">
          <div class="workflow-badge">2</div>
          <div class="workflow-text">
            <strong>组建分组</strong>
            <span>组内成员次序即排班轮转顺序</span>
          </div>
        </div>
        <div class="workflow-arrow"><ArrowRight :size="14" /></div>
        <div class="workflow-step">
          <div class="workflow-badge">3</div>
          <div class="workflow-text">
            <strong>设置规则</strong>
            <span>按工作日/周末/节假日绑定组</span>
          </div>
        </div>
        <div class="workflow-arrow"><ArrowRight :size="14" /></div>
        <div class="workflow-step">
          <div class="workflow-badge">4</div>
          <div class="workflow-text">
            <strong>看板生成</strong>
            <span>一键推算、点击调班、导出CSV</span>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px">
        <h2 class="card-title" style="margin-bottom: 0">排班项目管理</h2>
        <button class="btn btn-sm" type="button" style="display: inline-flex; align-items: center; gap: 4px;" @click="selectAndParseImportFile">
          <Upload :size="13" />
          <span>导入排班备份…</span>
        </button>
      </div>
      <div class="field">
        <label>项目存放位置</label>
        <div class="toolbar" style="margin-bottom: 0">
          <input v-model="defaultDir" type="text" style="flex: 1" />
          <button class="btn" type="button" style="display: inline-flex; align-items: center; gap: 4px;" @click="pickAndOpen">
            <FolderOpen :size="14" />
            <span>打开已有文件夹…</span>
          </button>
        </div>
        <span class="hint">新建或导入的项目会放在上面的目录下；也可以直接选择任意已有文件夹。</span>
      </div>
      <div class="field">
        <label>项目名称</label>
        <input v-model="projectName" type="text" placeholder="例如：前台排班" @keyup.enter="createProject" />
      </div>
      <div style="display: flex; gap: 10px">
        <button class="btn btn-primary" type="button" :disabled="creating" style="display: inline-flex; align-items: center; gap: 4px;" @click="createProject">
          <Plus :size="15" />
          <span>{{ creating ? '创建中…' : '新建空白项目' }}</span>
        </button>
        <button class="btn" type="button" style="display: inline-flex; align-items: center; gap: 4px;" @click="selectAndParseImportFile">
          <Upload :size="14" />
          <span>从备份导入并创建</span>
        </button>
      </div>
      <div v-if="store.error" class="error-box" style="margin-top: 14px; margin-bottom: 0">{{ store.error }}</div>
    </div>

    <div class="card">
      <h2 class="card-title">最近打开</h2>
      <div v-if="store.recents.length === 0" class="hint">还没有打开过的项目。</div>
      <div v-for="recent in store.recents" v-else :key="recent.path" class="recent-item">
        <div>
          <button class="btn-link" type="button" @click="store.openWorkspace(recent.path)">{{ recent.name }}</button>
          <div class="path">{{ recent.path }} · {{ formatOpenedAt(recent.openedAt) }}</div>
        </div>
        <button class="btn btn-sm" type="button" @click="store.removeRecent(recent.path)">移除</button>
      </div>
    </div>

    <!-- 导入工作区确认对话框 -->
    <ModalDialog
      v-if="importModalOpen"
      title="导入排班工作区备份"
      @close="importModalOpen = false"
    >
      <div v-if="importSummary" style="display: flex; flex-direction: column; gap: 12px; font-size: 13px;">
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 14px;">
          <div style="font-weight: 600; margin-bottom: 6px; color: #1e293b; display: flex; align-items: center; gap: 6px;">
            <Package :size="15" style="color: #3b82f6;" />
            <span>备份包内容概览：</span>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; color: #475569;">
            <div>格式：{{ importSummary.format === 'native' ? 'Easy Schedule 标准备份' : '历史系统业务数据备份' }}</div>
            <div>人员总数：<strong>{{ importSummary.staffCount }}</strong> 人</div>
            <div>分组数量：<strong>{{ importSummary.groupCount }}</strong> 个</div>
            <div>排班规则：<strong>{{ importSummary.ruleCount }}</strong> 条</div>
            <div>节假日日历：{{ importSummary.calendarYear ? `${importSummary.calendarYear} 年` : '默认' }}</div>
            <div>轮转状态游标：{{ importSummary.hasState ? '包含' : '无' }}</div>
            <div style="grid-column: span 2;">
              历史排班记录：
              <strong>{{ importSummary.outputCount }}</strong> 份
              <span v-if="importSummary.months?.length">
                （{{ importSummary.months[0] }} ~ {{ importSummary.months[importSummary.months.length - 1] }}，共 {{ importSummary.scheduleRecordsCount || importSummary.outputCount }} 条排班记录）
              </span>
            </div>
          </div>
        </div>

        <div class="field" style="margin-bottom: 0">
          <label>新建工作区名称</label>
          <input v-model="importProjectName" type="text" placeholder="请输入项目名称" />
        </div>

        <div class="field" style="margin-bottom: 0">
          <label>导入选项</label>
          <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 4px;">
            <label v-if="importSummary.hasState" style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer;">
              <input v-model="importRestoreState" type="checkbox" />
              <span>恢复历史轮转游标状态（继续历史人员轮转次序）</span>
            </label>
            <label v-if="importSummary.outputCount > 0" style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer;">
              <input v-model="importRestoreOutputs" type="checkbox" />
              <span>恢复历史各月排班表与归档数据（{{ importSummary.outputCount }} 个月份）</span>
            </label>
          </div>
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" :disabled="importing" @click="importModalOpen = false">
          取消
        </button>
        <button class="btn btn-primary" type="button" :disabled="importing" @click="confirmImportAsNew">
          {{ importing ? '导入中…' : '确认导入并打开' }}
        </button>
      </template>
    </ModalDialog>

    <!-- 使用指南全屏/大弹窗 -->
    <ModalDialog
      v-if="showGuideModal"
      title="Easy Schedule 排班使用指南"
      @close="showGuideModal = false"
    >
      <div style="max-height: 70vh; overflow-y: auto; padding-right: 4px;">
        <GuideView />
      </div>
      <template #actions>
        <button class="btn btn-primary" type="button" @click="showGuideModal = false">
          我知道了，开始排班
        </button>
      </template>
    </ModalDialog>
  </div>
</template>

<style scoped>
.onboarding-banner {
  background: linear-gradient(to right, #f8fafc, #f1f5f9);
  border-left: 4px solid #3b82f6;
}

.onboarding-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.workflow-steps {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}

.workflow-step {
  display: flex;
  align-items: center;
  gap: 10px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 8px 12px;
  flex: 1;
  min-width: 140px;
}

.workflow-badge {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #3b82f6;
  color: #ffffff;
  font-weight: 700;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.workflow-text {
  display: flex;
  flex-direction: column;
}

.workflow-text strong {
  font-size: 13px;
  color: #1e293b;
}

.workflow-text span {
  font-size: 11px;
  color: #64748b;
  margin-top: 2px;
}

.workflow-arrow {
  color: #94a3b8;
  font-weight: bold;
  font-size: 14px;
}
</style>
