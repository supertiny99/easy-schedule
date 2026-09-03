<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { useWorkspaceStore, type AppView } from '../stores/workspace';
import { useAgentStore } from '../stores/agent';
import { useFeaturesStore } from '../stores/features';
import {
  LayoutDashboard,
  Users,
  Layers,
  FileSpreadsheet,
  CalendarDays,
  CalendarRange,
  Settings,
  BookOpen,
  Sparkles,
  ArrowLeft,
} from 'lucide-vue-next';
import DashboardView from '../views/DashboardView.vue';
import StaffView from '../views/StaffView.vue';
import GroupsView from '../views/GroupsView.vue';
import RulesView from '../views/RulesView.vue';
import CalendarView from '../views/CalendarView.vue';
import PreviewView from '../views/PreviewView.vue';
import SettingsView from '../views/SettingsView.vue';
import GuideView from '../views/GuideView.vue';
import AgentDrawer from './AgentDrawer.vue';

const store = useWorkspaceStore();
const agentStore = useAgentStore();
const featuresStore = useFeaturesStore();
const { currentView, setup, workspacePath, toast, error } = storeToRefs(store);
const { agentEnabled } = storeToRefs(featuresStore);

onMounted(() => {
  void featuresStore.loadFeatures();
});

const views: Array<{ key: AppView; label: string; icon: any; requiresProject: boolean }> = [
  { key: 'dashboard', label: '总览', icon: LayoutDashboard, requiresProject: false },
  { key: 'staff', label: '人员', icon: Users, requiresProject: true },
  { key: 'groups', label: '分组', icon: Layers, requiresProject: true },
  { key: 'rules', label: '排班模板', icon: FileSpreadsheet, requiresProject: true },
  { key: 'calendar', label: '节假日日历', icon: CalendarDays, requiresProject: true },
  { key: 'preview', label: '排班看板', icon: CalendarRange, requiresProject: true },
  { key: 'settings', label: '设置', icon: Settings, requiresProject: true },
  { key: 'guide', label: '使用指南', icon: BookOpen, requiresProject: false },
];

const visibleViews = computed(() => {
  const status = setup.value?.status;
  if (status === 'missing_project') {
    return views.filter((view) => !view.requiresProject);
  }

  return views;
});

const onboardingText = computed(() => {
  switch (setup.value?.status) {
    case 'missing_project':
      return '当前目录还不是排班项目，请先在总览页初始化。';
    case 'missing_staff':
      return '项目还没有人员，请到“人员”页添加或粘贴名单。';
    case 'missing_groups':
      return '已有人员但还没有分组，请到“分组”页创建分组（成员顺序就是轮转顺序）。';
    case 'missing_rules':
      return '已有人员和分组但还没有排班模板，请到“排班模板”页创建模板与规则。';
    default:
      return null;
  }
});

const viewComponents = {
  dashboard: DashboardView,
  staff: StaffView,
  groups: GroupsView,
  rules: RulesView,
  calendar: CalendarView,
  preview: PreviewView,
  settings: SettingsView,
  guide: GuideView,
} as const;
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="sidebar-brand">Easy Schedule</div>
      <nav class="sidebar-nav">
        <button
          v-for="view in visibleViews"
          :key="view.key"
          :class="{ active: currentView === view.key }"
          type="button"
          @click="store.navigate(view.key)"
        >
          <component :is="view.icon" :size="16" :stroke-width="2" class="inline-icon" />
          <span>{{ view.label }}</span>
        </button>
      </nav>
      <div class="sidebar-footer">
        <button
          v-if="agentEnabled"
          class="sidebar-ai-btn"
          type="button"
          @click="agentStore.open()"
        >
          <Sparkles :size="15" :stroke-width="2.2" />
          <span>AI 排班助手</span>
        </button>
        <div>{{ workspacePath }}</div>
        <button class="btn-link" style="color: #8a93a5; margin-top: 6px; display: inline-flex; align-items: center; gap: 4px;" type="button" @click="store.closeWorkspace()">
          <ArrowLeft :size="13" />
          <span>返回启动页</span>
        </button>
      </div>
    </aside>
    <main class="main-area">
      <div v-if="onboardingText" class="notice-box">{{ onboardingText }}</div>
      <div v-if="error" class="error-box">{{ error }}</div>
      <component :is="viewComponents[currentView]" />
    </main>

    <AgentDrawer v-if="agentEnabled" />
    <div v-if="toast" :class="['toast', toast.kind]">{{ toast.text }}</div>
  </div>
</template>

<style scoped>
.sidebar-ai-btn {
  width: 100%;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: linear-gradient(135deg, #4f46e5, #7c3aed);
  color: #ffffff;
  border: none;
  border-radius: 6px;
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(124, 58, 237, 0.25);
  transition: all 0.15s ease;
}

.sidebar-ai-btn:hover {
  filter: brightness(1.1);
  transform: translateY(-1px);
}
</style>
