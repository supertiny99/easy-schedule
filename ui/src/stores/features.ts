import { defineStore } from 'pinia';
import { ref } from 'vue';
import { getApi } from '../api';

const STORAGE_KEY_FEISHU = 'easy_schedule_feature_feishu';
const STORAGE_KEY_AGENT = 'easy_schedule_feature_agent';

export const useFeaturesStore = defineStore('features', () => {
  const feishuEnabled = ref<boolean>(localStorage.getItem(STORAGE_KEY_FEISHU) === 'true');
  const agentEnabled = ref<boolean>(localStorage.getItem(STORAGE_KEY_AGENT) === 'true');
  const loaded = ref<boolean>(false);

  async function loadFeatures() {
    try {
      const api = getApi();
      if (typeof api.getFeatureFlags === 'function') {
        const flags = await api.getFeatureFlags();
        feishuEnabled.value = Boolean(flags.feishuEnabled);
        agentEnabled.value = Boolean(flags.agentEnabled);
        localStorage.setItem(STORAGE_KEY_FEISHU, String(feishuEnabled.value));
        localStorage.setItem(STORAGE_KEY_AGENT, String(agentEnabled.value));
      }
    } catch {
      // 浏览器预览或旧后端时降级使用 localStorage
    } finally {
      loaded.value = true;
    }
  }

  async function setFeishuEnabled(val: boolean) {
    feishuEnabled.value = val;
    localStorage.setItem(STORAGE_KEY_FEISHU, String(val));
    try {
      const api = getApi();
      if (typeof api.updateFeatureFlags === 'function') {
        await api.updateFeatureFlags({ feishuEnabled: val });
      }
    } catch {
      // ignore
    }
  }

  async function setAgentEnabled(val: boolean) {
    agentEnabled.value = val;
    localStorage.setItem(STORAGE_KEY_AGENT, String(val));
    try {
      const api = getApi();
      if (typeof api.updateFeatureFlags === 'function') {
        await api.updateFeatureFlags({ agentEnabled: val });
      }
    } catch {
      // ignore
    }
  }

  return {
    feishuEnabled,
    agentEnabled,
    loaded,
    loadFeatures,
    setFeishuEnabled,
    setAgentEnabled,
  };
});
