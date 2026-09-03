<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import {
  Plus,
  Trash2,
  ShieldCheck,
  Edit3,
  Sparkles,
  Zap,
  X,
  RefreshCw,
  User,
  Calendar,
} from "lucide-vue-next";
import { useAgentStore, type ChatMessage } from "../stores/agent";
import { useWorkspaceStore } from "../stores/workspace";
import { useScheduleStore } from "../stores/schedule";

const agentStore = useAgentStore();
const workspaceStore = useWorkspaceStore();
const scheduleStore = useScheduleStore();
const { isOpen, loading, messages, agentConfig } = storeToRefs(agentStore);

const inputText = ref("");
const chatScroll = ref<HTMLDivElement | null>(null);

const quickPrompts = computed(() => {
  if (agentConfig.value.mode === "readonly") {
    return [
      "查一下当前有哪些人员",
      "查看当前排班进度",
      "帮我预览 2026 年 11 月排班",
      "校验当前排班配置",
    ];
  }
  return [
    "查一下当前有哪些人员",
    "帮我预览 2026 年 11 月排班",
    "生成 2026 年 11 月排班",
    "查看当前排班进度",
  ];
});

const placeholderText = computed(() => {
  if (agentConfig.value.mode === "readonly") {
    return "只读模式：发送指令，输入 /new 开启新会话 (Enter 发送)...";
  }
  return "编辑模式：发送指令，输入 /new 开启新会话 (Enter 发送)...";
});

async function handleNewSession() {
  await agentStore.newSession();
  workspaceStore.showToast("info", "已开启新会话，上下文记忆已重置");
}

function handleClearAll() {
  if (confirm("确定要清空全部对话历史吗？")) {
    void agentStore.clearAllMessages();
    workspaceStore.showToast("info", "已清空所有对话");
  }
}

onMounted(() => {
  void agentStore.loadConfig();
});

watch(messages, async () => {
  await nextTick();
  if (chatScroll.value) {
    chatScroll.value.scrollTop = chatScroll.value.scrollHeight;
  }
}, { deep: true });

async function handleSend() {
  const text = inputText.value;
  inputText.value = "";
  if (text.trim()) {
    await agentStore.sendMessage(text);
  }
}

function handleQuickClick(prompt: string) {
  void agentStore.sendMessage(prompt);
}

const isComposing = ref(false);

function handleCompositionStart() {
  isComposing.value = true;
}

function handleCompositionEnd() {
  setTimeout(() => {
    isComposing.value = false;
  }, 50);
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    if (e.isComposing || e.keyCode === 229 || isComposing.value) {
      return;
    }
    e.preventDefault();
    void handleSend();
  }
}

function getPreviewMonth(msg: ChatMessage): string | null {
  if (msg.previewMonth) return msg.previewMonth;
  const match = msg.content.match(/(\d{4}-\d{2})\s*排班预览/);
  return match ? match[1] : null;
}

async function openInCalendar(month: string) {
  workspaceStore.navigate("preview");
  await scheduleStore.selectMonth(month);
  agentStore.close();
  workspaceStore.showToast("success", `已切换至 ${month} 排班看板`);
}
</script>

<template>
  <Teleport to="body">
    <transition name="fade">
      <div v-if="isOpen" class="agent-drawer-backdrop" @click="agentStore.close()"></div>
    </transition>

    <aside :class="['agent-drawer', { open: isOpen }]">
      <header class="agent-drawer-header">
        <div class="header-title">
          <span class="ai-badge">AI</span>
          <span class="title-text">排班助手</span>
        </div>
        <div class="header-actions">
          <!-- 新建会话按钮 -->
          <button
            type="button"
            class="new-session-btn"
            title="开启新会话，重置上下文记忆"
            :disabled="loading"
            @click="handleNewSession"
          >
            <Plus :size="13" class="btn-icon" />
            <span>新对话</span>
          </button>

          <!-- 清空全部按钮 -->
          <button
            type="button"
            class="clear-all-btn"
            title="清空全部历史消息"
            :disabled="loading"
            @click="handleClearAll"
          >
            <Trash2 :size="13" />
          </button>

          <!-- 模式切换器 -->
          <div class="mode-switch-group">
            <button
              type="button"
              :class="['mode-btn', 'readonly', { active: agentConfig.mode === 'readonly' }]"
              title="只读模式：仅查询人员、进度和预览排班，不修改任何文件与数据源"
              @click="agentStore.setMode('readonly')"
            >
              <ShieldCheck :size="12" style="margin-right: 3px;" />
              <span>只读</span>
            </button>
            <button
              type="button"
              :class="['mode-btn', 'edit', { active: agentConfig.mode === 'edit' }]"
              title="编辑模式：允许修改人员、规则并正式生成排班"
              @click="agentStore.setMode('edit')"
            >
              <Edit3 :size="12" style="margin-right: 3px;" />
              <span>编辑</span>
            </button>
          </div>

          <label class="llm-toggle-box" :title="agentConfig.useLlm ? '点击切换为纯本地离线模式' : '点击开启大模型深度推理'">
            <input
              type="checkbox"
              :checked="agentConfig.useLlm"
              @change="agentStore.setUseLlm(($event.target as HTMLInputElement).checked)"
            />
            <span :class="['toggle-status-text', agentConfig.useLlm ? 'active' : 'local']">
              <Sparkles v-if="agentConfig.useLlm" :size="12" />
              <Zap v-else :size="12" />
              <span>{{ agentConfig.useLlm ? '大模型' : '本地' }}</span>
            </span>
          </label>
          <button class="close-btn" type="button" title="关闭抽屉" @click="agentStore.close()">
            <X :size="15" />
          </button>
        </div>
      </header>

      <div class="mode-banner" :class="agentConfig.mode">
        <span class="banner-icon">
          <ShieldCheck v-if="agentConfig.mode === 'readonly'" :size="14" />
          <Edit3 v-else :size="14" />
        </span>
        <span class="banner-text">
          {{
            agentConfig.mode === 'readonly'
              ? '当前处于【只读模式】：仅支持信息查询与预览，不会修改数据源。'
              : '当前处于【编辑模式】：支持修改人员、规则与生成排班文件。'
          }}
        </span>
      </div>

      <div ref="chatScroll" class="agent-drawer-body">
        <template v-for="msg in messages" :key="msg.id">
          <!-- 会话分割线 -->
          <div v-if="msg.role === 'system_divider'" class="session-divider">
            <div class="divider-line"></div>
            <div class="divider-badge">
              <RefreshCw :size="12" class="divider-icon" />
              <span class="divider-text">{{ msg.content }}</span>
              <span class="divider-time">{{ msg.createdAt }}</span>
            </div>
            <div class="divider-line"></div>
          </div>

          <!-- 普通对话气泡 -->
          <div v-else :class="['chat-bubble-row', msg.role]">
            <div class="chat-avatar">
              <User v-if="msg.role === 'user'" :size="14" />
              <Sparkles v-else :size="14" />
            </div>
            <div class="chat-bubble-content">
              <div class="chat-bubble-header">
                <span class="sender-name">{{ msg.role === "user" ? "我" : "AI 排班助手" }}</span>
                <span class="send-time">{{ msg.createdAt }}</span>
              </div>
              <div class="chat-bubble-text">{{ msg.content }}</div>

              <!-- Preview Quick Navigation Card -->
              <div v-if="getPreviewMonth(msg)" class="preview-action-banner">
                <div class="banner-title" style="display: flex; align-items: center; gap: 6px;">
                  <Calendar :size="14" />
                  <span>月历看板联动</span>
                </div>
                <button class="btn btn-primary btn-sm" type="button" @click="openInCalendar(getPreviewMonth(msg)!)">
                  在排班看板中查看 {{ getPreviewMonth(msg) }} 完整月历 →
                </button>
              </div>

              <!-- Pending Action Card -->
              <div v-if="msg.action && !msg.confirmed" class="action-card">
                <div class="action-card-header" style="display: flex; align-items: center; gap: 6px;">
                  <Zap :size="14" style="color: #eab308;" />
                  <span>待确认排班操作</span>
                </div>
                <div class="action-card-desc">
                  即将为 <strong>{{ msg.action.month }}</strong> 正式生成排班并写入文件及推进游标。
                </div>
                <div class="action-card-buttons">
                  <button class="btn btn-primary btn-sm" :disabled="loading" type="button" @click="agentStore.confirmAction(msg)">
                    确认生成
                  </button>
                  <button class="btn btn-secondary btn-sm" :disabled="loading" type="button" @click="agentStore.cancelAction(msg)">
                    取消
                  </button>
                </div>
              </div>
            </div>
          </div>
        </template>

        <div v-if="loading" class="chat-bubble-row assistant">
          <div class="chat-avatar">
            <Sparkles :size="14" />
          </div>
          <div class="chat-bubble-content">
            <div class="loading-indicator">
              <span></span><span></span><span></span>
              <span style="margin-left: 8px; color: #8a93a5; font-size: 13px;">正在思考与处理...</span>
            </div>
          </div>
        </div>
      </div>

      <div class="quick-prompts-bar">
        <button
          v-for="p in quickPrompts"
          :key="p"
          class="quick-tag"
          type="button"
          :disabled="loading"
          @click="handleQuickClick(p)"
        >
          {{ p }}
        </button>
      </div>

      <footer class="agent-drawer-footer">
        <textarea
          v-model="inputText"
          class="chat-input"
          :placeholder="placeholderText"
          rows="2"
          :disabled="loading"
          @keydown="handleKeydown"
          @compositionstart="handleCompositionStart"
          @compositionend="handleCompositionEnd"
        ></textarea>
        <button class="send-btn" :disabled="loading || !inputText.trim()" type="button" @click="handleSend">
          发送
        </button>
      </footer>
    </aside>
  </Teleport>
</template>

<style scoped>
.agent-drawer-backdrop {
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 100vh;
  background: rgba(15, 23, 42, 0.35);
  z-index: 9998;
  backdrop-filter: blur(2px);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.agent-drawer {
  position: fixed;
  top: 0;
  right: 0;
  width: 520px;
  max-width: 90vw;
  height: 100vh;
  background: #ffffff;
  box-shadow: -8px 0 32px rgba(15, 23, 42, 0.18);
  z-index: 9999;
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
  pointer-events: none;
}

.agent-drawer.open {
  transform: translateX(0);
  pointer-events: auto;
}

.agent-drawer-header {
  height: 56px;
  padding: 0 18px;
  border-bottom: 1px solid #e2e8f0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #f8fafc;
  flex-shrink: 0;
}

.header-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 15px;
  color: #0f172a;
}

.ai-badge {
  background: linear-gradient(135deg, #4f46e5, #7c3aed);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 6px;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.new-session-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  color: #334155;
  font-size: 11.5px;
  font-weight: 500;
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
  user-select: none;
}

.new-session-btn:hover:not(:disabled) {
  background: #f1f5f9;
  border-color: #94a3b8;
  color: #0f172a;
}

.new-session-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.clear-all-btn {
  background: transparent;
  border: 1px solid transparent;
  padding: 3px 6px;
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
  color: #64748b;
  transition: all 0.15s ease;
  user-select: none;
}

.clear-all-btn:hover:not(:disabled) {
  background: #f1f5f9;
  border-color: #e2e8f0;
}

.clear-all-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.mode-switch-group {
  display: inline-flex;
  background: #e2e8f0;
  padding: 2px;
  border-radius: 8px;
  gap: 2px;
}

.mode-btn {
  border: none;
  background: transparent;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  color: #64748b;
  cursor: pointer;
  transition: all 0.15s ease;
  user-select: none;
}

.mode-btn:hover:not(.active) {
  color: #1e293b;
  background: rgba(255, 255, 255, 0.5);
}

.mode-btn.active.readonly {
  background: #ffffff;
  color: #0d9488;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.mode-btn.active.edit {
  background: #ffffff;
  color: #d97706;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.mode-banner {
  padding: 6px 14px;
  font-size: 11.5px;
  display: flex;
  align-items: center;
  gap: 6px;
  border-bottom: 1px solid #e2e8f0;
  flex-shrink: 0;
}

.mode-banner.readonly {
  background: #f0fdfa;
  color: #0f766e;
  border-bottom-color: #ccfbf1;
}

.mode-banner.edit {
  background: #fffbeb;
  color: #b45309;
  border-bottom-color: #fef3c7;
}

.mode-banner .banner-text {
  line-height: 1.4;
}

.llm-toggle-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  padding: 3px 8px;
  border-radius: 14px;
  font-size: 11.5px;
  transition: all 0.15s ease;
  user-select: none;
}

.llm-toggle-box:hover {
  border-color: #cbd5e1;
  background: #f8fafc;
}

.llm-toggle-box input[type="checkbox"] {
  cursor: pointer;
  margin: 0;
  accent-color: #6366f1;
}

.toggle-status-text {
  font-weight: 500;
}

.toggle-status-text.active {
  color: #6366f1;
}

.toggle-status-text.local {
  color: #64748b;
}

.close-btn {
  background: none;
  border: none;
  font-size: 16px;
  color: #64748b;
  cursor: pointer;
  padding: 6px 10px;
  border-radius: 6px;
  transition: all 0.15s;
}

.close-btn:hover {
  background: #e2e8f0;
  color: #0f172a;
}

.agent-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  background: #f8fafc;
}

.chat-bubble-row {
  display: flex;
  gap: 10px;
  max-width: 100%;
}

.chat-bubble-row.user {
  flex-direction: row-reverse;
}

.chat-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  flex-shrink: 0;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.chat-bubble-content {
  max-width: 86%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.chat-bubble-row.user .chat-bubble-content {
  align-items: flex-end;
}

.chat-bubble-header {
  display: flex;
  gap: 8px;
  font-size: 11px;
  color: #94a3b8;
}

.chat-bubble-text {
  padding: 12px 14px;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, monospace, sans-serif;
}

.chat-bubble-row.user .chat-bubble-text {
  background: #2563eb;
  color: #ffffff;
  border-bottom-right-radius: 2px;
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.25);
}

.chat-bubble-row.assistant .chat-bubble-text {
  background: #ffffff;
  color: #1e293b;
  border: 1px solid #e2e8f0;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
  border-bottom-left-radius: 2px;
}

.preview-action-banner {
  margin-top: 6px;
  padding: 10px 12px;
  background: #eff6ff;
  border: 1px solid #dbeafe;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.banner-title {
  font-size: 12px;
  font-weight: 600;
  color: #1e40af;
}

.action-card {
  margin-top: 8px;
  padding: 12px 14px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.action-card-header {
  font-weight: 600;
  font-size: 13px;
  color: #92400e;
}

.action-card-desc {
  font-size: 12.5px;
  color: #78350f;
  line-height: 1.5;
}

.action-card-buttons {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.quick-prompts-bar {
  padding: 8px 14px;
  display: flex;
  gap: 6px;
  overflow-x: auto;
  background: #ffffff;
  border-top: 1px solid #e2e8f0;
  white-space: nowrap;
  flex-shrink: 0;
}

.quick-tag {
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  padding: 4px 10px;
  font-size: 12px;
  color: #475569;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s;
}

.quick-tag:hover:not(:disabled) {
  background: #e2e8f0;
  color: #0f172a;
}

.agent-drawer-footer {
  padding: 12px 16px;
  border-top: 1px solid #e2e8f0;
  display: flex;
  gap: 8px;
  background: #ffffff;
  flex-shrink: 0;
}

.chat-input {
  flex: 1;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  resize: none;
  font-family: inherit;
  outline: none;
  line-height: 1.4;
}

.chat-input:focus {
  border-color: #3b82f6;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.12);
}

.send-btn {
  align-self: flex-end;
  background: #2563eb;
  color: #ffffff;
  border: none;
  border-radius: 8px;
  padding: 8px 16px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  height: 38px;
  transition: background 0.15s;
}

.send-btn:hover:not(:disabled) {
  background: #1d4ed8;
}

.send-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.loading-indicator {
  display: flex;
  align-items: center;
  padding: 6px;
}

.loading-indicator span:nth-child(1),
.loading-indicator span:nth-child(2),
.loading-indicator span:nth-child(3) {
  width: 6px;
  height: 6px;
  background: #6366f1;
  border-radius: 50%;
  margin-right: 4px;
  animation: bounce 1.2s infinite ease-in-out;
}

.loading-indicator span:nth-child(2) { animation-delay: 0.2s; }
.loading-indicator span:nth-child(3) { animation-delay: 0.4s; }

@keyframes bounce {
  0%, 80%, 100% { transform: scale(0); }
  40% { transform: scale(1); }
}

.session-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 8px 0;
  width: 100%;
}

.divider-line {
  flex: 1;
  height: 1px;
  background: #cbd5e1;
}

.divider-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #f1f5f9;
  border: 1px dashed #94a3b8;
  padding: 4px 12px;
  border-radius: 14px;
  font-size: 11.5px;
  color: #475569;
  user-select: none;
}

.divider-icon {
  font-size: 12px;
}

.divider-text {
  font-weight: 500;
}

.divider-time {
  font-size: 10px;
  color: #94a3b8;
  margin-left: 2px;
}
</style>
