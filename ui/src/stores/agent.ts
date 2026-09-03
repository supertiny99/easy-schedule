import { defineStore } from "pinia";
import { ref } from "vue";
import { getApi } from "../api";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system_divider";
  content: string;
  createdAt: string;
  previewMonth?: string;
  action?: {
    type: "generate_schedule";
    month: string;
    outPath: string;
    statePath: string;
    fullPreview: string;
  };
  confirmed?: boolean;
}

export const useAgentStore = defineStore("agent", () => {
  const isOpen = ref(false);
  const loading = ref(false);
  const messages = ref<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content: "您好！我是 Easy Schedule AI 排班助手。您可以直接向我询问人员、查询排班进度、预览排班或让我为您生成排班。",
      createdAt: new Date().toLocaleTimeString(),
    },
  ]);
  const agentConfig = ref<{
    useLlm: boolean;
    mode: 'readonly' | 'edit';
    provider: string;
    model: string;
    baseUrl?: string;
    hasApiKey: boolean;
  }>({
    useLlm: false,
    mode: 'readonly',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    hasApiKey: false,
  });

  function toggle() {
    isOpen.value = !isOpen.value;
  }

  function open() {
    isOpen.value = true;
  }

  function close() {
    isOpen.value = false;
  }

  async function loadConfig() {
    try {
      const api = getApi();
      if (typeof api.getAgentConfig === 'function') {
        const conf = await api.getAgentConfig();
        agentConfig.value = conf;
      }
    } catch {
      // ignore
    }
  }

  async function setUseLlm(useLlm: boolean) {
    agentConfig.value.useLlm = useLlm;
    try {
      const api = getApi();
      if (typeof api.saveAgentConfig === 'function') {
        await api.saveAgentConfig({ useLlm });
      }
    } catch {
      // ignore
    }
  }

  async function setMode(mode: 'readonly' | 'edit') {
    agentConfig.value.mode = mode;
    try {
      const api = getApi();
      if (typeof api.saveAgentConfig === 'function') {
        await api.saveAgentConfig({ mode });
      }
    } catch {
      // ignore
    }
  }

  async function newSession() {
    try {
      const api = getApi();
      if (typeof api.agentNewSession === 'function') {
        await api.agentNewSession();
      }
    } catch {
      // ignore
    }
    messages.value.push({
      id: "divider-" + Date.now(),
      role: "system_divider",
      content: "新会话开启",
      createdAt: new Date().toLocaleTimeString(),
    });
  }

  async function clearAllMessages() {
    try {
      const api = getApi();
      if (typeof api.agentNewSession === 'function') {
        await api.agentNewSession();
      }
    } catch {
      // ignore
    }
    messages.value = [
      {
        id: "welcome-" + Date.now(),
        role: "assistant",
        content: "您好！我是 Easy Schedule AI 排班助手。您可以直接向我询问人员、查询排班进度、预览排班或让我为您生成排班。",
        createdAt: new Date().toLocaleTimeString(),
      },
    ];
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading.value) return;

    // 快捷重置指令拦截
    const lower = trimmed.toLowerCase();
    if (['/new', '/reset', '/clear', '新对话', '新建对话', '重启会话', '重置会话'].includes(lower)) {
      await newSession();
      return;
    }
    if (['/clearall', '清空全部', '清空历史', '清屏'].includes(lower)) {
      await clearAllMessages();
      return;
    }

    const userMsgId = "user-" + Date.now();
    messages.value.push({
      id: userMsgId,
      role: "user",
      content: trimmed,
      createdAt: new Date().toLocaleTimeString(),
    });

    // 检查是否有待确认的排班动作，支持直接回复“确认”、“详情”、“取消”
    const pendingMsg = [...messages.value].reverse().find(
      (m) => m.action && !m.confirmed
    );
    if (pendingMsg && pendingMsg.action) {
      if (['确认', '确定', '好的', '好', '继续', '执行', '生成'].includes(trimmed)) {
        await confirmAction(pendingMsg);
        return;
      }
      if (['取消', '算了', '不要', '停止'].includes(trimmed)) {
        cancelAction(pendingMsg);
        return;
      }
      if (['详情', '详细', '完整', '完整预览', '查看详情'].includes(trimmed)) {
        messages.value.push({
          id: "assistant-" + Date.now(),
          role: "assistant",
          content: pendingMsg.action.fullPreview || "暂无完整逐日排班详情。",
          createdAt: new Date().toLocaleTimeString(),
        });
        return;
      }
    }

    loading.value = true;
    try {
      const api = getApi();
      if (typeof api.agentSendMessage !== 'function') {
        throw new Error('检测到桌面端底层服务未重启。由于 Preload 桥接已更新，请先关闭正在运行的应用并在终端重新运行 npm run desktop:dev。');
      }
      const res = await api.agentSendMessage(trimmed, agentConfig.value.mode);
      messages.value.push({
        id: "assistant-" + Date.now(),
        role: "assistant",
        content: res.text,
        previewMonth: res.previewMonth,
        action: res.action,
        createdAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      messages.value.push({
        id: "error-" + Date.now(),
        role: "assistant",
        content: "[错误] " + (err instanceof Error ? err.message : String(err)),
        createdAt: new Date().toLocaleTimeString(),
      });
    } finally {
      loading.value = false;
    }
  }

  async function confirmAction(msg: ChatMessage) {
    if (!msg.action || loading.value) return;
    loading.value = true;
    try {
      const api = getApi();
      if (typeof api.agentConfirmAction !== 'function') {
        throw new Error('检测到桌面端底层服务未重启。请先关闭正在运行的应用并在终端重新运行 npm run desktop:dev。');
      }
      const rawAction = JSON.parse(JSON.stringify(msg.action));
      const res = await api.agentConfirmAction(rawAction);
      msg.confirmed = true;
      messages.value.push({
        id: "assistant-" + Date.now(),
        role: "assistant",
        content: res.text,
        createdAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      messages.value.push({
        id: "error-" + Date.now(),
        role: "assistant",
        content: "[执行失败] " + (err instanceof Error ? err.message : String(err)),
        createdAt: new Date().toLocaleTimeString(),
      });
    } finally {
      loading.value = false;
    }
  }

  function cancelAction(msg: ChatMessage) {
    msg.action = undefined;
    messages.value.push({
      id: "assistant-" + Date.now(),
      role: "assistant",
      content: "已取消生成排班。",
      createdAt: new Date().toLocaleTimeString(),
    });
  }

  return {
    isOpen,
    loading,
    messages,
    agentConfig,
    toggle,
    open,
    close,
    loadConfig,
    setUseLlm,
    setMode,
    newSession,
    clearAllMessages,
    sendMessage,
    confirmAction,
    cancelAction,
  };
});
