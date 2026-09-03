<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useWorkspaceStore } from './stores/workspace';
import { useFeaturesStore } from './stores/features';
import AppShell from './components/AppShell.vue';
import StartView from './views/StartView.vue';

const store = useWorkspaceStore();
const featuresStore = useFeaturesStore();
const { workspacePath } = storeToRefs(store);
const initializing = ref(true);

onMounted(async () => {
  try {
    await featuresStore.loadFeatures();
    await store.loadRecents();
    if (!store.workspacePath && store.recents.length > 0) {
      const latest = store.recents[0];
      if (latest && latest.path) {
        await store.openWorkspace(latest.path);
      }
    }
  } catch {
    // ignore error and fallback to start view
  } finally {
    initializing.value = false;
  }
});
</script>

<template>
  <div v-if="initializing" style="height: 100vh; display: flex; align-items: center; justify-content: center; color: #8a93a5; font-size: 14px;">
    正在加载排班工作区...
  </div>
  <AppShell v-else-if="workspacePath" />
  <StartView v-else />
</template>
