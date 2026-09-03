<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useWorkspaceStore } from '../stores/workspace';
import MemberOrderCards from '../components/MemberOrderCards.vue';

const store = useWorkspaceStore();
const { staffList } = storeToRefs(store);

const selectedGroup = ref<string | null>(null);
const draftMembers = ref<Array<{ id: string; name: string }>>([]);
const dirty = ref(false);
const busy = ref(false);
const newGroupName = ref('');
const memberFilter = ref('');

const groupNames = computed(() => staffList.value?.groups.map((group) => group.name) ?? []);

const pickerStaff = computed(() => {
  const keyword = memberFilter.value.trim().toLowerCase();
  const staff = staffList.value?.staff ?? [];
  if (!keyword) {
    return staff;
  }
  return staff.filter((item) => item.name.toLowerCase().includes(keyword) || item.id.toLowerCase().includes(keyword));
});

const pendingCount = computed(
  () => pickerStaff.value.filter((staff) => !draftMembers.value.some((member) => member.id === staff.id)).length,
);

function isMember(id: string) {
  return draftMembers.value.some((member) => member.id === id);
}

function toggleMember(staff: { id: string; name: string }) {
  const index = draftMembers.value.findIndex((member) => member.id === staff.id);
  if (index >= 0) {
    draftMembers.value.splice(index, 1);
  } else {
    draftMembers.value.push({ id: staff.id, name: staff.name });
  }
  dirty.value = true;
}

function addVisibleMembers() {
  for (const staff of pickerStaff.value) {
    if (!draftMembers.value.some((member) => member.id === staff.id)) {
      draftMembers.value.push({ id: staff.id, name: staff.name });
    }
  }
  dirty.value = true;
}

function clearMembers() {
  draftMembers.value = [];
  dirty.value = true;
}

function loadGroup(name: string) {
  const group = staffList.value?.groups.find((item) => item.name === name);
  selectedGroup.value = name;
  draftMembers.value = group ? group.members.map((member) => ({ id: member.id, name: member.name ?? member.id })) : [];
  dirty.value = false;
}

watch(
  () => staffList.value,
  (list) => {
    if (selectedGroup.value && list) {
      const group = list.groups.find((item) => item.name === selectedGroup.value);
      if (group && !dirty.value) {
        draftMembers.value = group.members.map((member) => ({ id: member.id, name: member.name ?? member.id }));
      }
    }
  },
);

function startCreate() {
  selectedGroup.value = null;
  draftMembers.value = [];
  newGroupName.value = '';
  memberFilter.value = '';
  dirty.value = true;
}

function removeMember(id: string) {
  const index = draftMembers.value.findIndex((member) => member.id === id);
  if (index >= 0) {
    draftMembers.value.splice(index, 1);
    dirty.value = true;
  }
}

function onReorder(members: Array<{ id: string; name: string }>) {
  draftMembers.value = members;
  dirty.value = true;
}

async function save() {
  const name = selectedGroup.value ?? newGroupName.value.trim();
  if (!name) {
    store.showToast('error', '请输入分组名称。');
    return;
  }

  busy.value = true;
  try {
    await store.upsertGroup({ name, members: draftMembers.value.map((member) => member.id) });
    store.showToast('success', `已保存分组：${name}`);
    selectedGroup.value = name;
    newGroupName.value = '';
    dirty.value = false;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div>
    <div class="view-header">
      <h1>分组</h1>
      <button class="btn" type="button" @click="startCreate">新建分组</button>
    </div>

    <div style="display: flex; gap: 16px; align-items: flex-start">
      <div class="card" style="width: 240px; flex-shrink: 0">
        <h2 class="card-title">全部分组</h2>
        <div v-if="groupNames.length === 0" class="hint">还没有分组。</div>
        <div v-else class="group-list">
          <button
            v-for="name in groupNames"
            :key="name"
            :class="{ active: selectedGroup === name }"
            type="button"
            @click="loadGroup(name)"
          >
            {{ name }}
          </button>
        </div>
      </div>

      <div class="card" style="flex: 1">
        <h2 class="card-title">{{ selectedGroup ? `编辑分组：${selectedGroup}` : '新建分组' }}</h2>

        <div v-if="!selectedGroup" class="field" style="max-width: 320px">
          <label>分组名称</label>
          <input v-model="newGroupName" type="text" placeholder="例如：大厅A组" />
        </div>

        <div class="notice-box">
          勾选下方人员即可加入或移出分组；拖动成员卡片可调整顺序，顺序就是轮转顺序。
        </div>

        <MemberOrderCards
          :members="draftMembers"
          empty-text="还没有成员，在下方勾选人员即可添加。"
          @reorder="onReorder"
        >
          <template #action="{ member }">
            <button class="btn-link" type="button" style="color: var(--danger)" @click="removeMember(member.id)">移除</button>
          </template>
        </MemberOrderCards>

        <div class="field" style="margin-top: 14px">
          <div class="toolbar" style="margin-bottom: 8px">
            <label style="font-weight: 600">选择成员（已选 {{ draftMembers.length }} 人）</label>
            <input v-model="memberFilter" type="text" placeholder="搜索姓名或编号…" style="flex: 1; max-width: 200px" />
            <button class="btn" type="button" :disabled="pendingCount === 0" @click="addVisibleMembers">
              {{ memberFilter.trim() ? '全选结果' : '全选' }}（+{{ pendingCount }}）
            </button>
            <button class="btn" type="button" :disabled="draftMembers.length === 0" @click="clearMembers">清空</button>
          </div>
          <div class="staff-picker">
            <label v-for="staff in pickerStaff" :key="staff.id" class="staff-picker-item">
              <input type="checkbox" :checked="isMember(staff.id)" @change="toggleMember(staff)" />
              <span class="name">{{ staff.name }}</span>
              <span class="status" :class="{ inactive: !staff.active }">{{ staff.active ? '在岗' : '停用' }}</span>
            </label>
            <div v-if="pickerStaff.length === 0" class="hint">没有匹配的人员。</div>
          </div>
        </div>

        <button
          class="btn btn-primary"
          type="button"
          :disabled="busy || draftMembers.length === 0 || (!selectedGroup && !newGroupName.trim())"
          @click="save"
        >
          {{ busy ? '保存中…' : '保存分组' }}
        </button>
      </div>
    </div>
  </div>
</template>
