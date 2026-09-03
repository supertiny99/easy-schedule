<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useWorkspaceStore } from '../stores/workspace';
import { expandMonthDays } from '../../../src/core/calendar.js';
import {
  conditionFormsEqual,
  countMatchingDays,
  currentMonthOf,
  dayTypeLabels,
  describeRuleCondition,
  emptyConditionForm,
  formatConditionSummary,
  holidayTagOptions,
  monthValue,
  normalizeCondition,
  summarizeTemplateDays,
  toggleConditionDayType,
  toggleConditionWeekday,
  weekdayLabels,
  weekdayOrder,
  whenFromConditionForm,
  type ConditionForm,
} from '../lib/month';
import type { DayContext, DayType, RuleConfig } from '../../../src/core/types.js';
import ModalDialog from '../components/ModalDialog.vue';
import MemberOrderCards from '../components/MemberOrderCards.vue';

const store = useWorkspaceStore();
const { schedule, staffList } = storeToRefs(store);

const busy = ref(false);

// ----------------------------------------------------
// 日期条件勾选辅助
// ----------------------------------------------------
const dayTypeOptions = Object.entries(dayTypeLabels).map(([value, label]) => ({ value: value as DayType, label }));

interface ConditionShortcut {
  key: string;
  label: string;
  form: ConditionForm;
}

const conditionShortcuts: ConditionShortcut[] = [
  { key: 'workday', label: '普通工作日（含调休）', form: { dayTypes: ['workday'], weekdays: [], includeTags: [], excludeTags: [] } },
  { key: 'rest_weekend', label: '双休日', form: { dayTypes: ['rest_day'], weekdays: ['saturday', 'sunday'], includeTags: [], excludeTags: [] } },
  { key: 'holiday', label: '节假日', form: { dayTypes: ['holiday'], weekdays: [], includeTags: [], excludeTags: [] } },
  { key: 'rest_saturday', label: '周六休息日', form: { dayTypes: ['rest_day'], weekdays: ['saturday'], includeTags: [], excludeTags: [] } },
  { key: 'rest_sunday', label: '周日休息日', form: { dayTypes: ['rest_day'], weekdays: ['sunday'], includeTags: [], excludeTags: [] } },
  { key: 'all', label: '不限', form: emptyConditionForm() },
];

function cloneConditionForm(form: ConditionForm): ConditionForm {
  return {
    dayTypes: [...form.dayTypes],
    weekdays: [...form.weekdays],
    includeTags: [...form.includeTags],
    excludeTags: [...form.excludeTags],
  };
}

function toggleFormValue(
  form: ConditionForm,
  field: 'includeTags' | 'excludeTags',
  value: string,
): ConditionForm {
  const list = field === 'includeTags' ? form.includeTags : form.excludeTags;
  const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  return field === 'includeTags' ? { ...form, includeTags: next } : { ...form, excludeTags: next };
}

// ----------------------------------------------------
// 命中预览：基于当前日历的最近月份
// ----------------------------------------------------
const previewYear = computed(() => store.calendar?.year ?? new Date().getFullYear());
const previewMonthLabel = computed(() => `${previewYear.value}年${currentMonthOf(previewYear.value)}月`);
const previewDays = computed<DayContext[]>(() => {
  const year = previewYear.value;
  const calendar = store.calendar && store.calendar.year === year ? store.calendar : { year, dates: {} };
  return expandMonthDays(monthValue(year, currentMonthOf(year)), calendar);
});

// ----------------------------------------------------
// 模板弹窗状态（新建 / 编辑）
// ----------------------------------------------------
const templateModalOpen = ref(false);
const templateForm = ref<{
  templateKey?: string;
  name: string;
}>({
  templateKey: undefined,
  name: '',
});

function openCreateTemplate() {
  templateForm.value = {
    templateKey: undefined,
    name: '',
  };
  templateModalOpen.value = true;
}

function openEditTemplate(templateKey: string) {
  const template = schedule.value?.templates[templateKey];
  if (!template) {
    return;
  }
  templateForm.value = {
    templateKey,
    name: template.name,
  };
  templateModalOpen.value = true;
}

async function saveTemplate() {
  if (!templateForm.value.name.trim()) {
    return;
  }
  busy.value = true;
  try {
    const res = await store.upsertTemplate({
      templateKey: templateForm.value.templateKey,
      name: templateForm.value.name.trim(),
    });
    store.showToast('success', `已保存模板：${res.name}`);
    templateModalOpen.value = false;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

// ----------------------------------------------------
// 规则弹窗状态（新建 / 编辑）
// ----------------------------------------------------
const ruleModalOpen = ref(false);
interface RuleForm {
  templateKey: string;
  templateName: string;
  slotName: string;
  originalRuleId?: string;
  name: string;
  conditionForm: ConditionForm;
  group: string;
  count: number;
}

const ruleForm = ref<RuleForm>(emptyRuleForm());

function emptyRuleForm(): RuleForm {
  return {
    templateKey: '',
    templateName: '',
    slotName: '',
    originalRuleId: undefined,
    name: '',
    conditionForm: emptyConditionForm(),
    group: staffList.value?.groups[0]?.name ?? '',
    count: 1,
  };
}

function openCreateRule(templateKey: string, defaultSlotName?: string) {
  const template = schedule.value?.templates[templateKey];
  if (!template) {
    return;
  }
  const slotName = defaultSlotName || template.slots?.[0]?.name || template.name;
  ruleForm.value = {
    ...emptyRuleForm(),
    templateKey,
    templateName: template.name,
    slotName,
    group: staffList.value?.groups[0]?.name ?? '',
  };
  weekdayRowExpanded.value = false;
  resetMemberOrder();
  ruleModalOpen.value = true;
}

function isMachineRuleId(id: string): boolean {
  return !id || /^rule-\d+-[a-z0-9]+$/i.test(id) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || /^rule-[a-z0-9]{6,12}$/i.test(id);
}

/** 列表与确认框里展示的规则名：优先 name，旧配置的语义化 id 次之，机器 id 兜底拼分组与条件 */
function displayRuleName(rule: RuleConfig): string {
  if (rule.name) {
    return rule.name;
  }
  if (isMachineRuleId(rule.id)) {
    const cond = describeRuleCondition(rule);
    return rule.group ? `${rule.group}·${cond}` : `${cond}轮转`;
  }
  return rule.id;
}

function openEditRule(templateKey: string, slotName: string, rule: RuleConfig) {
  const template = schedule.value?.templates[templateKey];
  if (!template) {
    return;
  }
  ruleForm.value = {
    templateKey,
    templateName: template.name,
    slotName,
    originalRuleId: rule.id,
    name: rule.name ?? (isMachineRuleId(rule.id) ? '' : rule.id),
    conditionForm: normalizeCondition(rule.when),
    group: rule.group,
    count: rule.count,
  };
  weekdayRowExpanded.value = ruleForm.value.conditionForm.weekdays.length > 0;
  resetMemberOrder();
  ruleModalOpen.value = true;
}

const activeShortcutKey = computed(
  () => conditionShortcuts.find((shortcut) => conditionFormsEqual(shortcut.form, ruleForm.value.conditionForm))?.key ?? null,
);

const ruleConditionSummary = computed(() =>
  formatConditionSummary(whenFromConditionForm(ruleForm.value.conditionForm)),
);

const ruleMatchCount = computed(() => countMatchingDays(previewDays.value, ruleForm.value.conditionForm));

// 节日标签只挂在节假日上：日期类型不含「节假日」且非「不限」时，节日行不可能命中
const festivalRowsEnabled = computed(() => {
  const dayTypes = ruleForm.value.conditionForm.dayTypes;
  return dayTypes.length === 0 || dayTypes.includes('holiday');
});

// 「工作日 + 周六/周日」看似矛盾，实际命中的是调休上班的周末
const adjustedWeekendHint = computed(() => {
  const { dayTypes, weekdays } = ruleForm.value.conditionForm;
  return dayTypes.includes('workday') && (weekdays.includes('saturday') || weekdays.includes('sunday'));
});

const zeroHit = computed(() => previewDays.value.length > 0 && ruleMatchCount.value === 0);

// 星期细分是少数场景才用的高级项，默认折叠；已有限定或点到「周末」快捷方式时自动展开
const weekdayRowExpanded = ref(false);

const weekdayRowSummary = computed(() => {
  const weekdays = ruleForm.value.conditionForm.weekdays;
  return weekdays.length > 0 ? weekdays.map((weekday) => `周${weekdayLabels[weekday]}`).join('、') : '不限';
});

function applyConditionShortcut(shortcut: ConditionShortcut) {
  ruleForm.value.conditionForm = cloneConditionForm(shortcut.form);
  // 快捷方式带星期限定（双休日/周六/周日）时展开星期行，让勾选状态可见可改
  weekdayRowExpanded.value = shortcut.form.weekdays.length > 0;
}

const suggestedRuleName = computed(() => {
  if (ruleForm.value.name.trim()) {
    return ruleForm.value.name.trim();
  }
  return ruleForm.value.group ? `${ruleForm.value.group}·${ruleConditionSummary.value}` : ruleConditionSummary.value;
});

// ----------------------------------------------------
// 规则弹窗内的分组人员展示与拖拽排序
// ----------------------------------------------------
const draftMembers = ref<Array<{ id: string; name: string }>>([]);

const savedGroupMembers = computed(() => {
  if (!ruleForm.value.group) {
    return [];
  }
  const group = staffList.value?.groups.find((item) => item.name === ruleForm.value.group);
  return group ? group.members.map((member) => ({ id: member.id, name: member.name ?? member.id })) : [];
});

const orderDirty = computed(() => {
  const saved = savedGroupMembers.value.map((member) => member.id);
  const draft = draftMembers.value.map((member) => member.id);
  return saved.length !== draft.length || saved.some((id, index) => id !== draft[index]);
});

function resetMemberOrder() {
  draftMembers.value = savedGroupMembers.value.map((member) => ({ ...member }));
}

watch(() => ruleForm.value.group, resetMemberOrder);

const groupMembersByName = computed(() => {
  const map = new Map<string, string[]>();
  for (const group of staffList.value?.groups ?? []) {
    map.set(
      group.name,
      group.members.map((member) => member.name ?? member.id),
    );
  }
  return map;
});

async function saveRule() {
  busy.value = true;
  try {
    if (ruleForm.value.group && orderDirty.value) {
      await store.upsertGroup({
        name: ruleForm.value.group,
        members: draftMembers.value.map((member) => member.id),
      });
    }
    await store.upsertRule({
      templateKey: ruleForm.value.templateKey,
      template: ruleForm.value.templateName,
      slot: ruleForm.value.slotName || ruleForm.value.templateName,
      originalRuleId: ruleForm.value.originalRuleId,
      name: ruleForm.value.name.trim() || undefined,
      condition: cloneConditionForm(ruleForm.value.conditionForm),
      group: ruleForm.value.group,
      count: ruleForm.value.count,
    });
    store.showToast('success', `已保存规则：${suggestedRuleName.value}`);
    ruleModalOpen.value = false;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

// ----------------------------------------------------
// 删除确认对话框
// ----------------------------------------------------
const confirmModalOpen = ref(false);
const deleteTarget = ref<{
  type: 'template' | 'rule';
  title: string;
  description: string;
  templateKey: string;
  slotName?: string;
  ruleId?: string;
} | null>(null);

function requestDeleteTemplate(templateKey: string, templateName: string) {
  deleteTarget.value = {
    type: 'template',
    title: `删除模板“${templateName}”`,
    description: `确定要删除模板“${templateName}”吗？该操作将同时删除其下的所有排班规则，且不可撤销。`,
    templateKey,
  };
  confirmModalOpen.value = true;
}

function requestDeleteRule(templateKey: string, slotName: string, rule: RuleConfig) {
  const ruleDisplayName = displayRuleName(rule);
  deleteTarget.value = {
    type: 'rule',
    title: `删除规则“${ruleDisplayName}”`,
    description: `确定要删除排班规则“${ruleDisplayName}”吗？`,
    templateKey,
    slotName,
    ruleId: rule.id,
  };
  confirmModalOpen.value = true;
}

async function executeDelete() {
  if (!deleteTarget.value) {
    return;
  }
  busy.value = true;
  try {
    if (deleteTarget.value.type === 'template') {
      await store.deleteTemplate({ templateKey: deleteTarget.value.templateKey });
      store.showToast('success', '模板已删除');
    } else if (deleteTarget.value.type === 'rule' && deleteTarget.value.slotName && deleteTarget.value.ruleId) {
      await store.deleteRule({
        templateKey: deleteTarget.value.templateKey,
        slot: deleteTarget.value.slotName,
        ruleId: deleteTarget.value.ruleId,
      });
      store.showToast('success', '规则已删除');
    }
    confirmModalOpen.value = false;
    deleteTarget.value = null;
  } catch (error) {
    store.showToast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

// ----------------------------------------------------
// 模板与规则平铺列表计算
// ----------------------------------------------------
interface FlatRuleItem {
  slotName: string;
  rule: RuleConfig;
}

const templateList = computed(() => {
  if (!schedule.value?.templates) {
    return [];
  }
  return Object.entries(schedule.value.templates).map(([key, template]) => {
    const slots = template.slots ?? [];
    const flatRules: FlatRuleItem[] = [];
    for (const slot of slots) {
      for (const rule of slot.rules ?? []) {
        flatRules.push({
          slotName: slot.name,
          rule,
        });
      }
    }
    return {
      templateKey: key,
      name: template.name,
      daysLabel: summarizeTemplateDays(flatRules.map((item) => item.rule)),
      rules: flatRules,
      defaultSlotName: slots[0]?.name || template.name,
    };
  });
});
</script>

<template>
  <div class="rules-view">
    <div class="view-header">
      <div>
        <h1>排班模板</h1>
        <p class="hint">排班按“模板 → 规则”两层组织。模板是规则的容器；每条规则的日期生效条件决定它在哪些日子参与排班。</p>
      </div>
      <button class="btn btn-primary" type="button" :disabled="!schedule" @click="openCreateTemplate">
        + 新建模板
      </button>
    </div>

    <!-- 无模板空状态 -->
    <div v-if="templateList.length === 0" class="card empty-card">
      <p class="hint">暂无排班模板。请点击上方“新建模板”开始配置（例如“大厅值班”、“早晚班”或“假期值班”）。</p>
    </div>

    <!-- 模板卡片列表 -->
    <div v-for="template in templateList" :key="template.templateKey" class="card template-card">
      <!-- 模板卡片头部 -->
      <div class="template-header">
        <div class="template-title-row">
          <h2 class="template-name">{{ template.name }}</h2>
          <span class="badge">{{ template.daysLabel }}</span>
          <span class="hint template-count">
            {{ template.rules.length }} 条规则
          </span>
        </div>
        <div class="header-actions">
          <button class="btn btn-sm btn-primary" type="button" @click="openCreateRule(template.templateKey, template.defaultSlotName)">
            + 添加规则
          </button>
          <button class="btn btn-sm" type="button" @click="openEditTemplate(template.templateKey)">
            编辑模板
          </button>
          <button class="btn btn-sm btn-danger" type="button" @click="requestDeleteTemplate(template.templateKey, template.name)">
            删除模板
          </button>
        </div>
      </div>

      <!-- 模板内无规则提示 -->
      <div v-if="template.rules.length === 0" class="rule-empty">
        <span class="hint">该模板下还没有配置排班规则。</span>
        <button class="btn-link" type="button" @click="openCreateRule(template.templateKey, template.defaultSlotName)">
          立即添加规则
        </button>
      </div>

      <!-- 规则表格 -->
      <table v-else class="table rules-table">
        <thead>
          <tr>
            <th>规则名称</th>
            <th>日期生效条件</th>
            <th>人员分组</th>
            <th>每日人数</th>
            <th style="width: 110px">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in template.rules" :key="item.rule.id">
            <td class="cell-rule-id"><strong>{{ displayRuleName(item.rule) }}</strong></td>
            <td>{{ describeRuleCondition(item.rule) }}</td>
            <td>
              <span class="group-pill" :title="(groupMembersByName.get(item.rule.group) ?? []).join('、')">
                {{ item.rule.group }}
              </span>
            </td>
            <td>{{ item.rule.count }} 人</td>
            <td class="cell-actions">
              <button class="btn-link" type="button" @click="openEditRule(template.templateKey, item.slotName, item.rule)">
                编辑
              </button>
              <span class="action-divider">|</span>
              <button class="btn-link btn-link-danger" type="button" @click="requestDeleteRule(template.templateKey, item.slotName, item.rule)">
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 1. 模板编辑/新建弹窗 -->
    <ModalDialog v-if="templateModalOpen" :title="templateForm.templateKey ? '编辑排班模板' : '新建排班模板'" @close="templateModalOpen = false">
      <div class="field">
        <label>模板名称 <span class="required">*</span></label>
        <input v-model="templateForm.name" type="text" placeholder="例如：大厅值班、早晚班、假期值班" autofocus />
        <span class="hint">模板是规则的容器。创建后进入模板添加规则，并在规则上设置日期生效条件。</span>
      </div>
      <template #actions>
        <button class="btn" type="button" @click="templateModalOpen = false">取消</button>
        <button class="btn btn-primary" type="button" :disabled="busy || !templateForm.name.trim()" @click="saveTemplate">
          {{ busy ? '保存中…' : '保存模板' }}
        </button>
      </template>
    </ModalDialog>

    <!-- 2. 规则编辑/新建弹窗 -->
    <ModalDialog v-if="ruleModalOpen" :title="ruleForm.originalRuleId ? '编辑排班规则' : '添加排班规则'" @close="ruleModalOpen = false">
      <div class="field">
        <label>所属模板</label>
        <input :value="ruleForm.templateName" type="text" disabled style="background: var(--bg); opacity: 0.85" />
      </div>
      <div class="field">
        <label>规则名称</label>
        <input v-model="ruleForm.name" type="text" :placeholder="suggestedRuleName" />
        <span class="hint">仅用于展示，可重复、可留空（留空显示“{{ suggestedRuleName }}”）；排班系统内部使用自动生成的唯一编号，改名不影响轮转进度。</span>
      </div>
      <div class="field">
        <label>日期生效条件</label>
        <div class="shortcut-row">
          <button
            v-for="shortcut in conditionShortcuts"
            :key="shortcut.key"
            type="button"
            class="chip"
            :class="{ 'chip-active': activeShortcutKey === shortcut.key }"
            @click="applyConditionShortcut(shortcut)"
          >
            {{ shortcut.label }}
          </button>
          <span v-if="!activeShortcutKey" class="chip chip-static">自定义</span>
        </div>
        <div class="condition-box">
          <div class="condition-group">
            <span class="condition-group-label">日期类型</span>
            <label v-for="opt in dayTypeOptions" :key="opt.value" class="checkbox-row">
              <input
                type="checkbox"
                :checked="ruleForm.conditionForm.dayTypes.includes(opt.value)"
                @change="ruleForm.conditionForm = toggleConditionDayType(ruleForm.conditionForm, opt.value)"
              />
              {{ opt.label }}
            </label>
          </div>
          <div class="condition-group">
            <span class="condition-group-label">星期</span>
            <template v-if="weekdayRowExpanded">
              <label v-for="weekday in weekdayOrder" :key="weekday" class="checkbox-row">
                <input
                  type="checkbox"
                  :checked="ruleForm.conditionForm.weekdays.includes(weekday)"
                  @change="ruleForm.conditionForm = toggleConditionWeekday(ruleForm.conditionForm, weekday)"
                />
                周{{ weekdayLabels[weekday] }}
              </label>
              <button class="btn-link" type="button" @click="weekdayRowExpanded = false">收起</button>
            </template>
            <template v-else>
              <span class="hint">已限定：{{ weekdayRowSummary }}</span>
              <button class="btn-link" type="button" @click="weekdayRowExpanded = true">按星期细分…</button>
            </template>
          </div>
          <div class="condition-group" :class="{ 'condition-group-disabled': !festivalRowsEnabled }">
            <span class="condition-group-label">仅限节日</span>
            <label v-for="opt in holidayTagOptions" :key="opt.value" class="checkbox-row">
              <input
                type="checkbox"
                :checked="ruleForm.conditionForm.includeTags.includes(opt.value)"
                :disabled="!festivalRowsEnabled"
                @change="ruleForm.conditionForm = toggleFormValue(ruleForm.conditionForm, 'includeTags', opt.value)"
              />
              {{ opt.label }}
            </label>
            <span v-if="!festivalRowsEnabled" class="condition-dependency-hint">勾选上方「节假日」后才生效</span>
          </div>
          <div class="condition-group" :class="{ 'condition-group-disabled': !festivalRowsEnabled }">
            <span class="condition-group-label">排除节日</span>
            <label v-for="opt in holidayTagOptions" :key="opt.value" class="checkbox-row">
              <input
                type="checkbox"
                :checked="ruleForm.conditionForm.excludeTags.includes(opt.value)"
                :disabled="!festivalRowsEnabled"
                @change="ruleForm.conditionForm = toggleFormValue(ruleForm.conditionForm, 'excludeTags', opt.value)"
              />
              {{ opt.label }}
            </label>
            <span v-if="!festivalRowsEnabled" class="condition-dependency-hint">勾选上方「节假日」后才生效</span>
          </div>
        </div>
        <div v-if="adjustedWeekendHint" class="condition-dependency-hint">
          「工作日 + 周六/周日」命中的是调休上班的周末（如有），普通周末不会安排。
        </div>
        <span class="hint">三组条件需同时满足（并且），各行全不勾 = 该维度不限。</span>
      </div>
      <div class="match-preview" :class="{ 'match-preview-warn': zeroHit }">
        <template v-if="zeroHit">⚠️ 当前条件在 {{ previewMonthLabel }} 没有任何命中，各组条件可能互相矛盾，请检查。</template>
        <template v-else>按 {{ previewMonthLabel }} 日历：命中 <strong>{{ ruleMatchCount }}</strong> / {{ previewDays.length }} 天</template>
      </div>
      <div class="form-row-2">
        <div class="field">
          <label>人员来源分组 <span class="required">*</span></label>
          <select v-model="ruleForm.group">
            <option value="" disabled>选择分组…</option>
            <option v-for="group in staffList?.groups ?? []" :key="group.name" :value="group.name">
              {{ group.name }}（{{ group.members.length }} 人）
            </option>
          </select>
        </div>
        <div class="field">
          <label>每天安排人数 <span class="required">*</span></label>
          <input v-model.number="ruleForm.count" type="number" min="1" />
        </div>
      </div>
      <div v-if="ruleForm.group" class="field">
        <div class="group-order-header">
          <label>分组人员（{{ draftMembers.length }} 人）</label>
          <button class="btn btn-sm" type="button" :disabled="!orderDirty" @click="resetMemberOrder">
            重置到分组顺序
          </button>
        </div>
        <MemberOrderCards
          :members="draftMembers"
          empty-text="该分组还没有成员。"
          @reorder="draftMembers = $event"
        />
        <span class="hint">拖动卡片调整轮转顺序（按名单顺序轮转），保存规则时一并生效；调整后可点“重置到分组顺序”还原。</span>
      </div>
      <template #actions>
        <button class="btn" type="button" @click="ruleModalOpen = false">取消</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="busy || !ruleForm.group || ruleForm.count < 1"
          @click="saveRule"
        >
          {{ busy ? '保存中…' : '保存规则' }}
        </button>
      </template>
    </ModalDialog>

    <!-- 3. 删除确认弹窗 -->
    <ModalDialog v-if="confirmModalOpen && deleteTarget" :title="deleteTarget.title" @close="confirmModalOpen = false">
      <p style="margin: 0; font-size: 14px; line-height: 1.6; color: var(--text)">
        {{ deleteTarget.description }}
      </p>
      <template #actions>
        <button class="btn" type="button" @click="confirmModalOpen = false">取消</button>
        <button class="btn btn-danger" type="button" :disabled="busy" @click="executeDelete">
          {{ busy ? '删除中…' : '确认删除' }}
        </button>
      </template>
    </ModalDialog>
  </div>
</template>

<style scoped>
.rules-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.empty-card {
  padding: 32px;
  text-align: center;
}

.template-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
}

.template-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
  padding-bottom: 12px;
  flex-wrap: wrap;
  gap: 10px;
}

.template-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.template-name {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--text);
}

.template-count {
  font-size: 12px;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
  background: var(--rest-day);
  color: var(--text-secondary);
}

.rule-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 16px;
  background: var(--bg);
  border-radius: var(--radius);
  font-size: 13px;
}

.rules-table {
  background: var(--panel);
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--border);
  margin: 0;
}

.cell-rule-id {
  color: var(--text);
}

.group-pill {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 12px;
  background: #f0f4ff;
  color: #2b569a;
  font-size: 12px;
}

.cell-actions {
  white-space: nowrap;
}

.action-divider {
  margin: 0 6px;
  color: var(--border);
}

.btn-link-danger {
  color: var(--danger);
}

.btn-link-danger:hover {
  text-decoration: underline;
}

.form-row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.required {
  color: var(--danger);
}

.group-order-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.shortcut-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.chip {
  padding: 3px 12px;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--panel);
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
}

.chip:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.chip-active {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.chip-static {
  cursor: default;
  border-style: dashed;
  color: var(--primary);
}

.condition-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
}

.condition-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 14px;
}

.condition-group-label {
  min-width: 60px;
  font-size: 12px;
  color: var(--text-secondary);
}

.condition-group-disabled {
  opacity: 0.45;
}

.condition-dependency-hint {
  font-size: 12px;
  color: #9a6b2b;
}

.match-preview {
  margin: -6px 0 12px;
  padding: 8px 12px;
  border-radius: var(--radius);
  background: #f0f4ff;
  font-size: 13px;
  color: #2b569a;
}

.match-preview-warn {
  background: #fdf2f2;
  color: var(--danger);
}
</style>
