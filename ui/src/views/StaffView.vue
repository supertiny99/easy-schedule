<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import {
  UserCheck,
  CheckCircle2,
  Circle,
  AlertTriangle,
  RefreshCw,
  UploadCloud,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '../stores/workspace';
import { useFeaturesStore } from '../stores/features';
import { parseNamesText } from '../lib/month';
import ModalDialog from '../components/ModalDialog.vue';
import { getApi } from '../api';
import type { FeishuStaffMatchView, FeishuUserSummary } from '../../../src/services/types.js';

const store = useWorkspaceStore();
const featuresStore = useFeaturesStore();
const { staffList } = storeToRefs(store);
const { feishuEnabled } = storeToRefs(featuresStore);

const newName = ref('');
const editing = ref<{ id: string; name: string } | null>(null);
const editingName = ref('');
const importOpen = ref(false);
const importText = ref('');
const busy = ref(false);

const feishuMatchOpen = ref(false);
const loadingFeishuMatches = ref(false);
const savingFeishuMatches = ref(false);
const feishuStaffList = ref<FeishuStaffMatchView[]>([]);
const feishuCandidates = ref<Record<string, FeishuUserSummary[]>>({});
const allFeishuUsers = ref<FeishuUserSummary[]>([]);
const feishuSelected = ref<Record<string, string>>({});
const filterKeyword = ref('');

const parsedNames = computed(() => parseNamesText(importText.value));

onMounted(async () => {
  if (feishuEnabled.value) {
    await loadFeishuMapSilently();
  }
});

watch(feishuEnabled, async (val) => {
  if (val) {
    await loadFeishuMapSilently();
  }
});

async function loadFeishuMapSilently() {
  try {
    const result = await getApi().feishuStaffMatches();
    feishuStaffList.value = result.staff;
    allFeishuUsers.value = result.allFeishuUsers || [];
    const map: Record<string, FeishuUserSummary[]> = {};
    for (const item of result.candidates) {
      map[item.staffId] = item.candidates;
    }
    feishuCandidates.value = map;
    const selected: Record<string, string> = {};
    for (const s of result.staff) {
      selected[s.staffId] = s.openId || '';
    }
    feishuSelected.value = selected;
  } catch {
    // silently ignore if Feishu credentials not configured
  }
}

async function openFeishuMatchDialog() {
  feishuMatchOpen.value = true;
  loadingFeishuMatches.value = true;
  try {
    const result = await getApi().feishuStaffMatches();
    feishuStaffList.value = result.staff;
    allFeishuUsers.value = result.allFeishuUsers || [];
    const map: Record<string, FeishuUserSummary[]> = {};
    for (const item of result.candidates) {
      map[item.staffId] = item.candidates;
    }
    feishuCandidates.value = map;
    const selected: Record<string, string> = {};
    let autoMatchedCount = 0;
    for (const s of result.staff) {
      selected[s.staffId] = s.openId || '';
      if (s.openId) autoMatchedCount += 1;
    }
    feishuSelected.value = selected;
    if (allFeishuUsers.value.length === 0) {
      store.showToast('error', '从飞书通讯录获取到 0 位成员，请检查飞书开放平台的「权限范围」配置。');
    } else {
      store.showToast('success', `成功读取飞书通讯录（共 ${allFeishuUsers.value.length} 位成员），已匹配 ${autoMatchedCount} 位员工。`);
    }
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    loadingFeishuMatches.value = false;
  }
}

function getCandidateList(staffId: string): FeishuUserSummary[] {
  const specific = feishuCandidates.value[staffId] ?? [];
  if (specific.length > 0) {
    return specific;
  }
  return allFeishuUsers.value;
}

async function saveFeishuMatches() {
  savingFeishuMatches.value = true;
  try {
    for (const s of feishuStaffList.value) {
      const openId = feishuSelected.value[s.staffId]?.trim() || null;
      let feishuName: string | undefined;
      if (openId) {
        const candidate = (feishuCandidates.value[s.staffId] ?? []).find((u) => u.openId === openId);
        feishuName = candidate?.name ?? s.staffName;
      }
      await getApi().saveFeishuStaffMatch({
        staffId: s.staffId,
        openId,
        feishuName,
      });
    }
    await loadFeishuMapSilently();
    store.showToast('success', '已保存飞书人员绑定关系！');
    feishuMatchOpen.value = false;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    savingFeishuMatches.value = false;
  }
}

const staffFeishuMap = computed(() => {
  const map = new Map<string, { openId?: string; feishuName?: string }>();
  for (const item of feishuStaffList.value) {
    if (item.openId) {
      map.set(item.staffId, { openId: item.openId, feishuName: item.feishuName });
    }
  }
  return map;
});

async function addStaff() {
  const name = newName.value.trim();
  if (!name) {
    return;
  }

  busy.value = true;
  try {
    await store.upsertStaff({ name });
    newName.value = '';
    void loadFeishuMapSilently();
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

function startEdit(id: string, name: string) {
  editing.value = { id, name };
  editingName.value = name;
}

async function saveEdit() {
  if (!editing.value) {
    return;
  }

  busy.value = true;
  try {
    await store.upsertStaff({ id: editing.value.id, name: editingName.value.trim() || editing.value.name });
    editing.value = null;
    void loadFeishuMapSilently();
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

async function toggleActive(id: string, name: string, active: boolean) {
  busy.value = true;
  try {
    await store.upsertStaff({ id, name, active: !active });
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

async function confirmImport() {
  busy.value = true;
  try {
    const result = await store.importStaffNames(importText.value);
    store.showToast('success', `已导入 ${result.created.length} 位人员。`);
    importOpen.value = false;
    if (feishuEnabled.value) {
      void loadFeishuMapSilently();
    }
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
      <h1>人员</h1>
      <div class="toolbar" style="margin-bottom: 0">
        <button v-if="feishuEnabled" class="btn" type="button" style="display: inline-flex; align-items: center; gap: 6px;" @click="openFeishuMatchDialog">
          <UserCheck :size="15" />
          <span>飞书人员匹配</span>
        </button>
        <button class="btn" type="button" style="display: inline-flex; align-items: center; gap: 6px;" @click="importOpen = true">
          <UploadCloud :size="15" />
          <span>批量导入名单</span>
        </button>
      </div>
    </div>

    <div class="card">
      <div class="field" style="max-width: 360px">
        <label>添加人员</label>
        <div class="toolbar" style="margin-bottom: 0">
          <input v-model="newName" type="text" placeholder="姓名" style="flex: 1" @keyup.enter="addStaff" />
          <button class="btn btn-primary" type="button" :disabled="busy || !newName.trim()" @click="addStaff">添加</button>
        </div>
        <span class="hint">添加后可在下方管理人员姓名与状态。停用的人员不会参与排班。</span>
      </div>

      <table v-if="staffList" class="table">
        <thead>
          <tr>
            <th>姓名</th>
            <th v-if="feishuEnabled">飞书绑定</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="staff in staffList.staff" :key="staff.id">
            <td>
              <template v-if="editing?.id === staff.id">
                <input v-model="editingName" type="text" style="width: 140px" @keyup.enter="saveEdit" />
              </template>
              <template v-else>{{ staff.name }}</template>
            </td>
            <td v-if="feishuEnabled">
              <span v-if="staffFeishuMap.get(staff.id)" class="badge badge-success" style="display: inline-flex; align-items: center; gap: 4px;" title="已成功关联飞书账号">
                <CheckCircle2 :size="12" />
                <span>飞书: {{ staffFeishuMap.get(staff.id)?.feishuName || staff.name }}</span>
              </span>
              <span v-else class="badge" style="background: #f1f5f9; color: #94a3b8; display: inline-flex; align-items: center; gap: 4px;">
                <Circle :size="10" />
                <span>未关联</span>
              </span>
            </td>
            <td>
              <span :class="['badge', staff.active ? 'badge-active' : 'badge-inactive']">
                {{ staff.active ? '在岗' : '停用' }}
              </span>
            </td>
            <td>
              <template v-if="editing?.id === staff.id">
                <button class="btn-link" type="button" @click="saveEdit">保存</button>
                <span style="color: var(--border)">|</span>
                <button class="btn-link" type="button" @click="editing = null">取消</button>
              </template>
              <template v-else>
                <button class="btn-link" type="button" @click="startEdit(staff.id, staff.name)">改名</button>
                <span style="color: var(--border)">|</span>
                <button class="btn-link" type="button" @click="toggleActive(staff.id, staff.name, staff.active)">
                  {{ staff.active ? '停用' : '恢复' }}
                </button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="hint">暂无人员。</div>
    </div>

    <ModalDialog v-if="importOpen" title="批量导入人员名单" @close="importOpen = false">
      <div class="field">
        <label>粘贴名单（一行一个人，也支持顿号、逗号分隔）</label>
        <textarea v-model="importText" placeholder="张三&#10;李四&#10;王五"></textarea>
        <span class="hint">识别到 {{ parsedNames.length }} 位新人员：{{ parsedNames.join('、') || '—' }}（重名会自动跳过）</span>
      </div>
      <template #actions>
        <button class="btn" type="button" @click="importOpen = false">取消</button>
        <button class="btn btn-primary" type="button" :disabled="busy || parsedNames.length === 0" @click="confirmImport">
          导入 {{ parsedNames.length }} 人
        </button>
      </template>
    </ModalDialog>

    <!-- 飞书人员匹配弹窗 -->
    <ModalDialog v-if="feishuEnabled && feishuMatchOpen" title="飞书人员匹配与关联" @close="feishuMatchOpen = false">
      <div v-if="loadingFeishuMatches" class="hint" style="padding: 20px 0; text-align: center;">
        正在连接飞书通讯录并按姓名匹配…
      </div>
      <div v-else>
        <!-- 通讯录状态横幅 -->
        <div v-if="allFeishuUsers.length === 0" class="notice-box" style="border-left: 4px solid #ef4444; background: #fef2f2; color: #991b1b; margin-bottom: 12px; display: flex; gap: 8px;">
          <AlertTriangle :size="18" style="color: #ef4444; flex-shrink: 0; margin-top: 2px;" />
          <div>
            <strong>从飞书通讯录获取到 0 位成员：</strong><br />
            1. 请登录飞书开放平台确认当前应用的「权限管理 → 权限范围」设置为「全部员工」；<br />
            2. 修改权限后，务必在开放平台「版本管理与发布」创建并发布新版本生效。
          </div>
        </div>
        <div v-else class="notice-box" style="border-left: 4px solid #10b981; background: #ecfdf5; color: #065f46; margin-bottom: 12px; display: flex; gap: 8px;">
          <CheckCircle2 :size="18" style="color: #10b981; flex-shrink: 0; margin-top: 2px;" />
          <div>
            已读取飞书通讯录（共 <strong>{{ allFeishuUsers.length }}</strong> 位成员）。同名员工已自动匹配；重名或未匹配的员工可在下拉菜单中手动指定：
          </div>
        </div>

        <div style="max-height: 420px; overflow-y: auto;">
          <table class="table">
            <thead>
              <tr>
                <th>排班员工</th>
                <th>关联飞书成员</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in feishuStaffList" :key="item.staffId">
                <td>
                  <strong>{{ item.staffName }}</strong>
                </td>
                <td>
                  <select
                    v-model="feishuSelected[item.staffId]"
                    style="height: 32px; padding: 0 6px; border: 1px solid #cbd5e1; border-radius: 6px; min-width: 240px;"
                  >
                    <option value="">未关联（不同步飞书）</option>
                    <option
                      v-if="item.openId && !(feishuCandidates[item.staffId] || []).some(u => u.openId === item.openId)"
                      :value="item.openId"
                    >
                      {{ item.feishuName || item.staffName }} (当前已绑定)
                    </option>
                    <optgroup v-if="(feishuCandidates[item.staffId] || []).length > 0" label="推荐匹配">
                      <option
                        v-for="cand in feishuCandidates[item.staffId] || []"
                        :key="`cand-${cand.openId}`"
                        :value="cand.openId"
                      >
                        {{ cand.name }} ({{ cand.openId.slice(-6) }})
                      </option>
                    </optgroup>
                    <optgroup label="所有飞书成员">
                      <option
                        v-for="user in allFeishuUsers"
                        :key="`all-${user.openId}`"
                        :value="user.openId"
                      >
                        {{ user.name }} ({{ user.openId.slice(-6) }})
                      </option>
                    </optgroup>
                  </select>
                </td>
                <td>
                  <button
                    v-if="feishuSelected[item.staffId]"
                    class="btn-link"
                    style="color: #ef4444"
                    type="button"
                    @click="feishuSelected[item.staffId] = ''"
                  >
                    解除
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" @click="feishuMatchOpen = false">取消</button>
        <button
          class="btn btn-secondary"
          type="button"
          :disabled="loadingFeishuMatches"
          style="display: inline-flex; align-items: center; gap: 6px;"
          @click="openFeishuMatchDialog"
        >
          <RefreshCw :size="14" :class="{ 'spin-icon': loadingFeishuMatches }" />
          <span>重新拉取匹配</span>
        </button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="savingFeishuMatches || loadingFeishuMatches"
          @click="saveFeishuMatches"
        >
          {{ savingFeishuMatches ? '保存中…' : '保存匹配' }}
        </button>
      </template>
    </ModalDialog>
  </div>
</template>

