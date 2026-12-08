<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import {
  Boxes,
  Sparkles,
  Bot,
  ShieldCheck,
  FileEdit,
  Send,
  CalendarSync,
  Table2,
  Stethoscope,
  Rocket,
  CloudUpload,
  Download,
  Upload,
  Lock,
  Package,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ExternalLink,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '../stores/workspace';
import { useAgentStore } from '../stores/agent';
import { useFeaturesStore } from '../stores/features';
import { getApi } from '../api';
import type { BundleScope, ParsedBundleSummary } from '../../src/services/types.js';
import ModalDialog from '../components/ModalDialog.vue';

const store = useWorkspaceStore();
const agentStore = useAgentStore();
const featuresStore = useFeaturesStore();
const { workspacePath } = storeToRefs(store);
const { feishuEnabled, agentEnabled } = storeToRefs(featuresStore);

const savingAgent = ref(false);
const appVersion = ref('');

const useLlm = ref(false);
const mode = ref<'readonly' | 'edit'>('readonly');
const provider = ref('openai-compatible');
const model = ref('gpt-4o-mini');
const baseUrl = ref('');
const apiKey = ref('');

const feishuAppId = ref('');
const feishuAppSecret = ref('');
const hasSavedSecret = ref(false);
const savingFeishu = ref(false);
const testingFeishu = ref(false);
const diagnosingFeishu = ref(false);
const diagnosisResult = ref<any | null>(null);
const diagnosisOpen = ref(false);

async function loadFeishuSettings() {
  try {
    const feishu = await getApi().getFeishuConfig();
    feishuAppId.value = feishu.appId || '';
    hasSavedSecret.value = feishu.hasSecret;
  } catch {
    // ignore
  }
}

async function loadAgentSettings() {
  try {
    const cfg = await getApi().getAgentConfig();
    useLlm.value = cfg.useLlm ?? false;
    mode.value = cfg.mode ?? 'readonly';
    provider.value = cfg.provider || 'openai-compatible';
    model.value = cfg.model || 'gpt-4o-mini';
    baseUrl.value = cfg.baseUrl || '';
  } catch {
    // ignore
  }
}

onMounted(async () => {
  await featuresStore.loadFeatures();
  await loadAgentSettings();
  await loadFeishuSettings();
  try {
    appVersion.value = await getApi().getAppVersion();
  } catch {
    // 纯 Web 开发环境下没有桌面桥接，不显示版本号
  }
});

async function saveAgentConfig() {
  savingAgent.value = true;
  try {
    await getApi().updateAgentConfig({
      useLlm: useLlm.value,
      mode: mode.value,
      provider: provider.value,
      model: model.value,
      baseUrl: baseUrl.value || undefined,
      apiKey: apiKey.value || undefined,
    });
    apiKey.value = '';
    await agentStore.loadConfig();
    store.showToast('success', 'AI 排班助手配置已保存！');
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    savingAgent.value = false;
  }
}

async function saveFeishuConfig() {
  savingFeishu.value = true;
  try {
    await getApi().updateFeishuConfig({
      appId: feishuAppId.value.trim(),
      appSecret: feishuAppSecret.value.trim() || undefined,
    });
    if (feishuAppSecret.value.trim()) {
      hasSavedSecret.value = true;
    }
    feishuAppSecret.value = '';
    store.showToast('success', '飞书应用配置已保存！');
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    savingFeishu.value = false;
  }
}

async function testFeishuConnection() {
  testingFeishu.value = true;
  try {
    await getApi().testFeishuConnection({
      appId: feishuAppId.value.trim() || undefined,
      appSecret: feishuAppSecret.value.trim() || undefined,
    });
    store.showToast('success', '飞书连接成功，凭证有效！');
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    testingFeishu.value = false;
  }
}

async function toggleFeishuFeature(val: boolean) {
  await featuresStore.setFeishuEnabled(val);
  if (val) {
    await loadFeishuSettings();
  }
  store.showToast('success', val ? '已开启飞书集成功能。' : '已关闭飞书功能并隐藏相关入口。');
}

async function toggleAgentFeature(val: boolean) {
  await featuresStore.setAgentEnabled(val);
  if (val) {
    await loadAgentSettings();
  }
  store.showToast('success', val ? '已开启 AI 排班助手。' : '已关闭 AI 排班助手并隐藏相关入口。');
}

async function runFeishuDiagnosis() {
  diagnosingFeishu.value = true;
  diagnosisOpen.value = true;
  diagnosisResult.value = null;
  try {
    const res = await getApi().diagnoseFeishu({
      appId: feishuAppId.value.trim() || undefined,
      appSecret: feishuAppSecret.value.trim() || undefined,
    });
    diagnosisResult.value = res;
  } catch (error) {
    diagnosisResult.value = {
      ok: false,
      steps: [],
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    diagnosingFeishu.value = false;
  }
}

// 导出工作区备份状态与方法
const exportModalOpen = ref(false);
const exporting = ref(false);
const exportScope = ref<BundleScope>('full');
const exportIncludeStaff = ref(true);
const exportIncludeOutputs = ref(true);
const exportIncludeFeishu = ref(true);

function openExportModal() {
  exportScope.value = 'full';
  exportIncludeStaff.value = true;
  exportIncludeOutputs.value = true;
  exportIncludeFeishu.value = true;
  exportModalOpen.value = true;
}

async function confirmExport() {
  exporting.value = true;
  try {
    const preview = await getApi().exportBundle({
      scope: exportScope.value,
      includeStaff: exportIncludeStaff.value,
      includeOutputs: exportIncludeOutputs.value,
      includeFeishu: exportIncludeFeishu.value,
    });

    const targetPath = await getApi().selectExportPath(preview.suggestedFileName);
    if (!targetPath) return;

    const result = await getApi().exportBundle({
      scope: exportScope.value,
      includeStaff: exportIncludeStaff.value,
      includeOutputs: exportIncludeOutputs.value,
      includeFeishu: exportIncludeFeishu.value,
      targetFilePath: targetPath,
    });

    exportModalOpen.value = false;
    const feishuNotice = result.summary.hasFeishu ? '已同步携带飞书集成配置。' : '';
    store.showToast(
      'success',
      `备份导出成功！包含 ${result.summary.staffCount} 人、${result.summary.groupCount} 分组、${result.summary.ruleCount} 规则${feishuNotice ? '，' + feishuNotice : ''}`,
    );
    if (result.savedFilePath) {
      await getApi().revealPath(result.savedFilePath).catch(() => undefined);
    }
  } catch (error) {
    store.showToast('error', `导出失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    exporting.value = false;
  }
}

// 导入并覆盖当前工作区状态与方法
const importModalOpen = ref(false);
const importing = ref(false);
const importedFileContent = ref('');
const importSummary = ref<ParsedBundleSummary | null>(null);
const importRestoreState = ref(true);
const importRestoreOutputs = ref(true);
const importOverrideCalendar = ref(true);
const importRestoreFeishu = ref(true);

async function selectAndParseImportFile() {
  try {
    const file = await getApi().selectImportFile();
    if (!file) return;

    const summary = await getApi().parseBundle(file.content);
    importedFileContent.value = file.content;
    importSummary.value = summary;
    importRestoreState.value = summary.hasState;
    importRestoreOutputs.value = summary.outputCount > 0;
    importOverrideCalendar.value = Boolean(summary.calendarYear);
    importRestoreFeishu.value = summary.hasFeishu === true;
    importModalOpen.value = true;
  } catch (error) {
    store.showToast('error', `解析备份文件失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function confirmImportToCurrent() {
  importing.value = true;
  try {
    const res = await getApi().importBundle({
      bundleData: importedFileContent.value,
      createBackup: true,
      restoreState: importRestoreState.value,
      restoreOutputs: importRestoreOutputs.value,
      overrideCalendar: importOverrideCalendar.value,
      restoreFeishu: importRestoreFeishu.value,
    });

    importModalOpen.value = false;
    await store.refresh();
    const backupNotice = res.backupPath ? `（已在 .easy-schedule/backups/ 生成安全快照）` : '';
    store.showToast(
      'success',
      `成功导入配置并更新当前工作区！已恢复 ${res.summary.staffCount} 位人员、${res.summary.groupCount} 个分组、${res.summary.ruleCount} 条规则${backupNotice}。`,
    );
  } catch (error) {
    store.showToast('error', `导入失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    importing.value = false;
  }
}

const bitableAppToken = ref(localStorage.getItem('feishu_bitable_app_token') || '');
const bitableStaffTableId = ref(localStorage.getItem('feishu_bitable_staff_table_id') || '');
const bitableGroupTableId = ref(localStorage.getItem('feishu_bitable_group_table_id') || '');
const bitableRuleTableId = ref(localStorage.getItem('feishu_bitable_rule_table_id') || '');
const bitableScheduleTableId = ref(localStorage.getItem('feishu_bitable_schedule_table_id') || '');
const bitableUrl = ref(localStorage.getItem('feishu_bitable_url') || '');
const syncingMetadata = ref(false);
const initializingBitable = ref(false);

function saveBitableSettings() {
  localStorage.setItem('feishu_bitable_app_token', bitableAppToken.value.trim());
  localStorage.setItem('feishu_bitable_staff_table_id', bitableStaffTableId.value.trim());
  localStorage.setItem('feishu_bitable_group_table_id', bitableGroupTableId.value.trim());
  localStorage.setItem('feishu_bitable_rule_table_id', bitableRuleTableId.value.trim());
  localStorage.setItem('feishu_bitable_schedule_table_id', bitableScheduleTableId.value.trim());
  store.showToast('success', '飞书多维表格配置已保存！');
}

async function autoInitFeishuBitable() {
  initializingBitable.value = true;
  try {
    const api = getApi();
    if (!api.initFeishuBitable) {
      throw new Error('当前环境不支持 initFeishuBitable 接口');
    }
    const res = await api.initFeishuBitable({
      name: 'Easy Schedule 排班管理系统',
    });

    bitableAppToken.value = res.appToken;
    bitableScheduleTableId.value = res.scheduleTableId;
    bitableStaffTableId.value = res.staffTableId;
    bitableGroupTableId.value = res.groupTableId;
    bitableRuleTableId.value = res.ruleTableId;
    bitableUrl.value = res.url || '';

    localStorage.setItem('feishu_bitable_app_token', res.appToken);
    localStorage.setItem('feishu_bitable_schedule_table_id', res.scheduleTableId);
    localStorage.setItem('feishu_bitable_staff_table_id', res.staffTableId);
    localStorage.setItem('feishu_bitable_group_table_id', res.groupTableId);
    localStorage.setItem('feishu_bitable_rule_table_id', res.ruleTableId);
    if (res.url) {
      localStorage.setItem('feishu_bitable_url', res.url);
    }

    const summary = [];
    if (res.syncedStaff > 0) summary.push(`人员 ${res.syncedStaff} 人`);
    if (res.syncedGroups > 0) summary.push(`分组 ${res.syncedGroups} 个`);
    if (res.syncedRules > 0) summary.push(`规则 ${res.syncedRules} 条`);

    store.showToast(
      'success',
      `飞书排班多维表格创建成功！已自动完成 4 张数据表与字段初始化${summary.length > 0 ? `，并同步了 ${summary.join('、')}` : ''}。`,
    );
  } catch (err) {
    store.showToast('error', `创建飞书多维表格失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    initializingBitable.value = false;
  }
}

async function backupMetadataToFeishu() {
  if (!bitableAppToken.value.trim()) {
    store.showToast('error', '请先填写多维表格 App Token。');
    return;
  }
  if (!bitableStaffTableId.value.trim() && !bitableGroupTableId.value.trim() && !bitableRuleTableId.value.trim()) {
    store.showToast('error', '请至少填写人员表、分组表或规则表其中一个 Table ID。');
    return;
  }

  saveBitableSettings();
  syncingMetadata.value = true;
  try {
    const api = getApi();
    if (!api.syncFeishuMetadata) {
      throw new Error('当前环境不支持 syncFeishuMetadata 接口');
    }
    const res = await api.syncFeishuMetadata({
      appToken: bitableAppToken.value.trim(),
      staffTableId: bitableStaffTableId.value.trim() || undefined,
      groupTableId: bitableGroupTableId.value.trim() || undefined,
      ruleTableId: bitableRuleTableId.value.trim() || undefined,
    });
    const summary = [];
    if (res.syncedStaff > 0) summary.push(`人员 ${res.syncedStaff} 条`);
    if (res.syncedGroups > 0) summary.push(`分组 ${res.syncedGroups} 条`);
    if (res.syncedRules > 0) summary.push(`规则 ${res.syncedRules} 条`);
    store.showToast('success', `元数据已成功备份到飞书多维表格（${summary.join('、')}）！`);
  } catch (err) {
    store.showToast('error', `备份元数据失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    syncingMetadata.value = false;
  }
}
</script>

<template>
  <div>
    <div class="view-header">
      <h1>设置</h1>
    </div>

    <div class="card">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
        <Boxes :size="18" style="color: var(--primary);" />
        <h2 class="card-title" style="margin-bottom: 0;">功能与扩展模块</h2>
      </div>
      <div class="notice-box" style="background: #f8fafc; border-left: 4px solid #3b82f6; margin-bottom: 16px; padding: 10px 14px;">
        <div style="font-size: 13.5px; color: #1e293b; font-weight: 600; margin-bottom: 2px;">
          当前模式：普通版（本地使用）
        </div>
        <div style="font-size: 12.5px; color: #64748b; line-height: 1.5;">
          无需联网与第三方账号，所有排班、人员、规则与日历数据完全保存在本地电脑。您可以在下方按需手动开启飞书或 AI 助手等高级扩展功能。
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 14px;">
        <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 10px 12px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px;">
          <div>
            <label class="checkbox-row" style="font-weight: 600; font-size: 14px; margin-bottom: 2px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px;">
              <input
                v-model="feishuEnabled"
                type="checkbox"
                @change="toggleFeishuFeature(feishuEnabled)"
              />
              <Send :size="15" style="color: #0284c7;" />
              <span>启用飞书功能（日历同步 / 多维表格归档 / 成员匹配）</span>
            </label>
            <p class="hint" style="margin: 0; padding-left: 42px;">
              开启后支持自动向值班员工发送飞书日历全天日程、排班数据归档至飞书多维表格（Bitable）以及员工姓名智能匹配。
            </p>
          </div>
          <span :class="['badge', feishuEnabled ? 'badge-active' : 'badge-inactive']" style="flex-shrink: 0; margin-top: 2px;">
            {{ feishuEnabled ? '已开启' : '未开启（隐藏）' }}
          </span>
        </div>

        <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 10px 12px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px;">
          <div>
            <label class="checkbox-row" style="font-weight: 600; font-size: 14px; margin-bottom: 2px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px;">
              <input
                v-model="agentEnabled"
                type="checkbox"
                @change="toggleAgentFeature(agentEnabled)"
              />
              <Sparkles :size="15" style="color: #7c3aed;" />
              <span>启用 AI 排班助手（智能问答 / 自然语言排班 / 大模型推理）</span>
            </label>
            <p class="hint" style="margin: 0; padding-left: 42px;">
              开启后在侧边栏底部提供 AI 排班助手抽屉入口，支持自然语言查排班、预览与生成，并可自由接入 DeepSeek、OpenAI、Claude、Gemini 等大模型。
            </p>
          </div>
          <span :class="['badge', agentEnabled ? 'badge-active' : 'badge-inactive']" style="flex-shrink: 0; margin-top: 2px;">
            {{ agentEnabled ? '已开启' : '未开启（隐藏）' }}
          </span>
        </div>
      </div>
    </div>

    <div v-if="agentEnabled" class="card">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
        <Bot :size="18" style="color: #7c3aed;" />
        <h2 class="card-title" style="margin-bottom: 0;">AI 排班助手设置</h2>
      </div>
      <div style="margin-bottom: 16px;">
        <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">默认运行模式</label>
        <select v-model="mode" class="form-input" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
          <option value="readonly">只读模式（安全限制，仅查询与预览，不修改数据源）</option>
          <option value="edit">编辑模式（允许修改人员、规则与生成排班）</option>
        </select>
        <p class="hint" style="margin-top: 4px;">
          可以在右侧 AI 助手抽屉头部随时一键切换。只读模式下 Agent 不加载任何写入工具，完全确保数据源安全。
        </p>
      </div>
      <div style="margin-bottom: 16px;">
        <label class="checkbox-row" style="font-weight: 600; font-size: 14px;">
          <input v-model="useLlm" type="checkbox" />
          启用大模型深度排班推理
        </label>
        <p class="hint" style="margin-top: 4px;">
          关闭时使用纯本地离线模式（零 Token 消耗、秒级响应）；开启并填写 API Key 后可理解复杂自定义排班指令。
        </p>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
        <div>
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">模型提供商 (Provider)</label>
          <select v-model="provider" class="form-input" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
            <option value="openai-compatible">OpenAI-Compatible (自定义/兼容接口)</option>
            <option value="deepseek">DeepSeek</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic Claude</option>
            <option value="google">Google Gemini</option>
            <option value="openrouter">OpenRouter</option>
          </select>
        </div>
        <div>
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">模型名称 (Model)</label>
          <input v-model="model" type="text" class="form-input" placeholder="例如 deepseek-chat, gpt-4o-mini" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
        </div>
      </div>
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">Base URL (可选，自定义中转/代理接口地址)</label>
        <input v-model="baseUrl" type="text" class="form-input" placeholder="例如 https://api.deepseek.com/v1" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
      </div>
      <div style="margin-bottom: 16px;">
        <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">API Key</label>
        <input v-model="apiKey" type="password" class="form-input" placeholder="输入新的 API Key（留空则保持现有或环境变量）" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
      </div>
      <button class="btn btn-primary" :disabled="savingAgent" type="button" @click="saveAgentConfig">
        {{ savingAgent ? '保存中...' : '保存 AI 助手设置' }}
      </button>
    </div>

    <div v-if="feishuEnabled" class="card">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
        <CalendarSync :size="18" style="color: #0284c7;" />
        <h2 class="card-title" style="margin-bottom: 0;">飞书日历同步</h2>
      </div>
      <p class="hint" style="margin-bottom: 12px">
        在
        <a href="#" @click.prevent="getApi().openExternal('https://open.feishu.cn')">飞书开放平台</a>
        创建「企业自建应用」，开通「日历读写」与「获取通讯录基本信息」权限，并在<strong>「权限管理 → 权限范围」中将通讯录范围设置为「全部员工」后发布版本</strong>。
        配置后会将值班日程以全天事件形式自动邀请到对应员工的个人飞书日历（凭证保存在当前项目目录下）。
      </p>
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">App ID (cli_ 开头)</label>
        <input v-model="feishuAppId" type="text" class="form-input" placeholder="例如 cli_a1b2c3d4e5f6g000" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
      </div>
      <div style="margin-bottom: 16px;">
        <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">App Secret</label>
        <input v-model="feishuAppSecret" type="password" class="form-input" placeholder="输入新的 App Secret（留空则保持现有）" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
      </div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <button class="btn btn-primary" :disabled="savingFeishu || !feishuAppId.trim()" type="button" @click="saveFeishuConfig">
          {{ savingFeishu ? '保存中…' : '保存飞书配置' }}
        </button>
        <button class="btn" :disabled="testingFeishu || (!feishuAppId.trim() && !hasSavedSecret)" type="button" @click="testFeishuConnection">
          {{ testingFeishu ? '测试中…' : '测试连接' }}
        </button>
        <button class="btn btn-secondary" :disabled="diagnosingFeishu || (!feishuAppId.trim() && !hasSavedSecret)" style="display: inline-flex; align-items: center; gap: 6px;" type="button" @click="runFeishuDiagnosis">
          <Stethoscope :size="14" />
          <span>{{ diagnosingFeishu ? '诊断中…' : '权限与接口诊断' }}</span>
        </button>
      </div>
    </div>

    <div v-if="feishuEnabled" class="card">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 8px;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <Table2 :size="18" style="color: #059669;" />
          <h2 class="card-title" style="margin-bottom: 0;">飞书多维表格（Bitable）归档与元数据备份</h2>
        </div>
        <button
          class="btn btn-primary btn-sm"
          :disabled="initializingBitable || (!feishuAppId.trim() && !hasSavedSecret)"
          type="button"
          style="background: #059669; border-color: #059669; display: inline-flex; align-items: center; gap: 4px;"
          @click="autoInitFeishuBitable"
        >
          <Rocket :size="13" />
          <span>{{ initializingBitable ? '正在创建 Base 与数据表…' : '一键在飞书自动创建排班多维表格' }}</span>
        </button>
      </div>

      <div v-if="bitableUrl" class="notice-box" style="background: #ecfdf5; border-left: 4px solid #10b981; margin-bottom: 14px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center;">
        <div style="color: #065f46; font-size: 13px; display: flex; align-items: center; gap: 6px;">
          <CheckCircle2 :size="16" style="color: #10b981;" />
          <span><strong>已关联在线多维表格</strong>：Easy Schedule 排班管理系统</span>
        </div>
        <a
          href="#"
          style="font-size: 13px; font-weight: 600; color: #059669; text-decoration: underline; display: inline-flex; align-items: center; gap: 4px;"
          @click.prevent="getApi().openExternal(bitableUrl)"
        >
          <span>在飞书直接打开表格</span>
          <ExternalLink :size="13" />
        </a>
      </div>

      <p class="hint" style="margin-bottom: 12px">
        点击上方<strong>「一键自动创建」</strong>即可自动在飞书新建多维表格 Base、4 张标准数据表及全部字段并自动同步；
        或者手动填入已有表格的 <code>App Token</code> 进行绑定。
      </p>
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">多维表格 App Token (必填)</label>
        <input v-model="bitableAppToken" type="text" class="form-input" placeholder="例如 bascn1234567890abcdef" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
        <div>
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">人员表 Table ID (选填)</label>
          <input v-model="bitableStaffTableId" type="text" class="form-input" placeholder="例如 tblStaff123" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
        </div>
        <div>
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">人员分组表 Table ID (选填)</label>
          <input v-model="bitableGroupTableId" type="text" class="form-input" placeholder="例如 tblGroup123" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
        </div>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px;">
        <div>
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">规则模板表 Table ID (选填)</label>
          <input v-model="bitableRuleTableId" type="text" class="form-input" placeholder="例如 tblRule123" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
        </div>
        <div>
          <label style="display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #475569;">排班明细结果表 Table ID (用于预览页归档)</label>
          <input v-model="bitableScheduleTableId" type="text" class="form-input" placeholder="例如 tblSchedule123" style="width: 100%; height: 36px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 6px;" />
        </div>
      </div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <button class="btn btn-primary" type="button" @click="saveBitableSettings">
          保存多维表格配置
        </button>
        <button
          class="btn btn-secondary"
          :disabled="syncingMetadata || !bitableAppToken.trim()"
          style="display: inline-flex; align-items: center; gap: 6px;"
          type="button"
          @click="backupMetadataToFeishu"
        >
          <CloudUpload :size="14" />
          <span>{{ syncingMetadata ? '备份中…' : '立即备份人员/分组/规则到飞书' }}</span>
        </button>
      </div>
    </div>

    <!-- 飞书诊断结果弹窗 -->
    <ModalDialog v-if="feishuEnabled && diagnosisOpen" title="飞书应用权限与接口诊断报告" @close="diagnosisOpen = false">
      <div v-if="diagnosingFeishu" class="hint" style="padding: 20px 0; text-align: center;">
        正在按顺序探测飞书开放平台各项接口与权限…
      </div>
      <div v-else-if="diagnosisResult">
        <div
          class="notice-box"
          :style="{
            borderLeft: diagnosisResult.ok ? '4px solid #10b981' : '4px solid #ef4444',
            background: diagnosisResult.ok ? '#ecfdf5' : '#fef2f2',
            color: diagnosisResult.ok ? '#065f46' : '#991b1b',
            marginBottom: '14px',
            display: 'flex',
            gap: '8px',
          }"
        >
          <CheckCircle2 v-if="diagnosisResult.ok" :size="18" style="color: #10b981; flex-shrink: 0; margin-top: 2px;" />
          <AlertTriangle v-else :size="18" style="color: #ef4444; flex-shrink: 0; margin-top: 2px;" />
          <div>
            <strong>{{ diagnosisResult.ok ? '诊断通过：飞书配置与权限完全就绪' : '诊断发现问题，请根据下方步骤排查：' }}</strong>
            <div v-if="diagnosisResult.error" style="margin-top: 4px; font-size: 13px;">{{ diagnosisResult.error }}</div>
          </div>
        </div>

        <div style="display: flex; flex-direction: column; gap: 10px; max-height: 420px; overflow-y: auto;">
          <div
            v-for="(step, idx) in diagnosisResult.steps"
            :key="idx"
            style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;"
          >
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <strong style="font-size: 13.5px;">
                {{ idx + 1 }}. {{ step.name }}
              </strong>
              <span
                :class="[
                  'badge',
                  step.status === 'ok' ? 'badge-active' : step.status === 'warn' ? 'badge' : 'badge-inactive'
                ]"
                :style="step.status === 'warn' ? 'background: #fef3c7; color: #92400e; display: inline-flex; align-items: center; gap: 4px;' : 'display: inline-flex; align-items: center; gap: 4px;'"
              >
                <CheckCircle2 v-if="step.status === 'ok'" :size="12" />
                <AlertTriangle v-else-if="step.status === 'warn'" :size="12" />
                <XCircle v-else :size="12" />
                <span>{{ step.status === 'ok' ? '成功' : step.status === 'warn' ? '提示' : '失败' }}</span>
              </span>
            </div>
            <div style="font-size: 13px; color: #475569; line-height: 1.5; white-space: pre-wrap;">
              {{ step.message }}
            </div>
            <details v-if="step.raw" style="margin-top: 6px; font-size: 11px; color: #64748b;">
              <summary style="cursor: pointer; user-select: none;">查看接口原始返回 JSON</summary>
              <pre style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 6px; overflow-x: auto; margin-top: 4px;">{{ JSON.stringify(step.raw, null, 2) }}</pre>
            </details>
          </div>
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" @click="diagnosisOpen = false">关闭</button>
        <button class="btn btn-primary" type="button" :disabled="diagnosingFeishu" @click="runFeishuDiagnosis">
          重新诊断
        </button>
      </template>
    </ModalDialog>

    <div class="card">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
        <Package :size="18" style="color: var(--primary);" />
        <h2 class="card-title" style="margin-bottom: 0;">数据备份与工作区迁移</h2>
      </div>
      <p class="hint" style="margin-bottom: 14px;">
        支持将当前排班工作区打包导出为单文件（JSON 格式），或从他人导出的备份包中一键导入恢复。导出时会自动脱敏保护 API Key 与飞书凭据。
      </p>

      <div style="display: flex; gap: 10px; flex-wrap: wrap;">
        <button class="btn btn-primary" type="button" style="display: inline-flex; align-items: center; gap: 6px;" @click="openExportModal">
          <Download :size="14" />
          <span>导出当前工作区备份…</span>
        </button>
        <button class="btn" type="button" style="display: inline-flex; align-items: center; gap: 6px;" @click="selectAndParseImportFile">
          <Upload :size="14" />
          <span>导入并覆盖当前工作区…</span>
        </button>
      </div>
    </div>

    <!-- 导出工作区弹窗 -->
    <ModalDialog
      v-if="exportModalOpen"
      title="导出排班工作区备份"
      @close="exportModalOpen = false"
    >
      <div style="display: flex; flex-direction: column; gap: 14px; font-size: 13px;">
        <div class="field" style="margin-bottom: 0">
          <label>导出模式</label>
          <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 4px;">
            <label style="display: flex; align-items: flex-start; gap: 8px; font-weight: normal; cursor: pointer;">
              <input v-model="exportScope" type="radio" value="full" style="margin-top: 3px;" />
              <div>
                <strong style="color: #1e293b;">完整工作区迁移包（推荐）</strong>
                <div class="hint" style="margin-top: 2px;">包含全部配置、人员、分组、规则、节假日覆盖、当前轮转游标状态与历史排班输出。用于换电脑、归档与完整交接。</div>
              </div>
            </label>
            <label style="display: flex; align-items: flex-start; gap: 8px; font-weight: normal; cursor: pointer;">
              <input v-model="exportScope" type="radio" value="template_only" style="margin-top: 3px;" />
              <div>
                <strong style="color: #1e293b;">纯规则与排班制度模板（轻量分享）</strong>
                <div class="hint" style="margin-top: 2px;">仅包含班次模板、匹配规则与分组骨架，不包含历史排班与轮转游标。适合将制度克隆分享给其他业务团队。</div>
              </div>
            </label>
          </div>
        </div>

        <div v-if="exportScope === 'template_only'" class="field" style="margin-bottom: 0">
          <label>模板选项</label>
          <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer;">
            <input v-model="exportIncludeStaff" type="checkbox" />
            <span>包含现有人员名单（若取消则仅导出空分组骨架）</span>
          </label>
        </div>

        <div v-if="exportScope === 'full'" class="field" style="margin-bottom: 0">
          <label>归档选项</label>
          <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer;">
            <input v-model="exportIncludeOutputs" type="checkbox" />
            <span>包含 exports/ 历史排班文件</span>
          </label>
          <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer; margin-top: 6px;">
            <input v-model="exportIncludeFeishu" type="checkbox" />
            <span>携带飞书集成配置（应用凭证、人员绑定与日历同步状态，导入后无需重新配置）</span>
          </label>
        </div>

        <div class="notice-box" style="margin-bottom: 0; font-size: 12px; line-height: 1.5; display: flex; gap: 8px;">
          <Lock :size="16" style="color: #475569; flex-shrink: 0; margin-top: 2px;" />
          <div>
            <strong>安全保护：</strong> 备份内容会以编码格式保存，打开文件不会直接显示明文；大模型 API Key 始终不会导出。<template v-if="exportScope === 'full' && exportIncludeFeishu">全量导出将按需携带飞书 App Secret 等凭证（同样经编码处理），请仅在团队内可信渠道分享。</template><template v-else>导出过程中系统会自动剔除飞书 App Secret。</template>
          </div>
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" :disabled="exporting" @click="exportModalOpen = false">
          取消
        </button>
        <button class="btn btn-primary" type="button" :disabled="exporting" @click="confirmExport">
          {{ exporting ? '导出中…' : '选择保存位置并导出' }}
        </button>
      </template>
    </ModalDialog>

    <!-- 导入并覆盖工作区确认弹窗 -->
    <ModalDialog
      v-if="importModalOpen"
      title="导入排班备份并覆盖当前工作区"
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
            <div>飞书集成配置：{{ importSummary.hasFeishu ? '包含' : '无' }}</div>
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
            <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer;">
              <input v-model="importOverrideCalendar" type="checkbox" />
              <span>覆盖当前项目的节假日日历与日期标记</span>
            </label>
            <label v-if="importSummary.hasFeishu" style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer;">
              <input v-model="importRestoreFeishu" type="checkbox" />
              <span>恢复飞书集成配置（应用凭证、人员绑定与日历同步状态）</span>
            </label>
          </div>
        </div>

        <div class="notice-box" style="margin-bottom: 0; background: #fffbeb; border-color: #fde68a; color: #92400e; font-size: 12px; line-height: 1.5; display: flex; gap: 8px;">
          <AlertTriangle :size="16" style="color: #b45309; flex-shrink: 0; margin-top: 2px;" />
          <div><strong>安全提示：</strong> 导入将会覆盖当前工作区的配置。系统会在执行导入前自动在 <code>.easy-schedule/backups/</code> 下为您生成一份完整的数据快照备份。</div>
        </div>
      </div>
      <template #actions>
        <button class="btn" type="button" :disabled="importing" @click="importModalOpen = false">
          取消
        </button>
        <button class="btn btn-primary" type="button" :disabled="importing" @click="confirmImportToCurrent">
          {{ importing ? '导入中…' : '确认覆盖导入' }}
        </button>
      </template>
    </ModalDialog>


    <div class="card">
      <h2 class="card-title">项目信息</h2>
      <p class="hint" v-if="appVersion">Easy Schedule 版本：v{{ appVersion }}</p>
      <p class="hint">项目目录：{{ workspacePath }}</p>
      <p class="hint">
        所有配置保存在项目目录下的 schedule.yml、calendar.yml 和 .easy-schedule/state.json
        中，可以直接用文本编辑器或命令行工具查看和修改，界面上会自动刷新。
      </p>
    </div>
  </div>
</template>

