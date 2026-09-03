import { readScheduleConfig, updateScheduleConfig } from '../../core/schedule-store.js';
import { UserError } from '../../core/errors.js';
import {
  DEFAULT_CONFIG_PATH,
  conditionToWhen,
  findTemplateKey,
  generateRuleId,
  nextStaffId,
  resolveWorkspacePath,
  slugKey,
} from '../common.js';
import type {
  DeleteRuleInput,
  DeleteRuleResult,
  DeleteSlotInput,
  DeleteSlotResult,
  DeleteTemplateInput,
  DeleteTemplateResult,
  ImportStaffNamesInput,
  ImportStaffNamesResult,
  StaffListResult,
  UpsertGroupInput,
  UpsertGroupResult,
  UpsertRuleInput,
  UpsertRuleResult,
  UpsertSlotInput,
  UpsertSlotResult,
  UpsertStaffInput,
  UpsertStaffResult,
  UpsertTemplateInput,
  UpsertTemplateResult,
} from '../types.js';

export function createStaffGroupService(workspace: string) {
  const scoped = (path: string | undefined, fallback: string) => resolveWorkspacePath(workspace, path ?? fallback);

  return {
    listStaff: async (configPath?: string): Promise<StaffListResult> => {
      const schedule = await readScheduleConfig(scoped(configPath, DEFAULT_CONFIG_PATH));
      return {
        staff: Object.entries(schedule.staff).map(([id, staff]) => ({ id, name: staff.name, active: staff.active !== false })),
        groups: Object.entries(schedule.groups).map(([name, group]) => ({
          name,
          members: group.members.map((staffId) => ({
            id: staffId,
            name: schedule.staff[staffId]?.name ?? null,
            active: schedule.staff[staffId]?.active !== false,
          })),
        })),
      };
    },

    importStaffNames: async (input: ImportStaffNamesInput): Promise<ImportStaffNamesResult> => {
      const created: Array<{ id: string; name: string }> = [];
      const names = input.namesText
        .split(/[\r\n,，、\s]+/)
        .map((name) => name.trim())
        .filter(Boolean);

      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        for (const name of names) {
          if (Object.values(schedule.staff).some((staff) => staff.name === name)) {
            continue;
          }

          const id = nextStaffId(schedule);
          schedule.staff[id] = { name };
          created.push({ id, name });
        }
      });
      return { created };
    },

    upsertStaff: async (input: UpsertStaffInput): Promise<UpsertStaffResult> => {
      let result: UpsertStaffResult = { staff: { id: input.id ?? '', name: input.name, active: input.active ?? true } };
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        const staffId = input.id ?? nextStaffId(schedule);
        const nextActive = input.active ?? schedule.staff[staffId]?.active;
        schedule.staff[staffId] = {
          name: input.name,
          ...(nextActive === undefined ? {} : { active: nextActive }),
        };
        result = { staff: { id: staffId, name: input.name, active: nextActive ?? true } };
      });
      return result;
    },

    upsertGroup: async (input: UpsertGroupInput): Promise<UpsertGroupResult> => {
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        for (const staffId of input.members) {
          if (!schedule.staff[staffId]) {
            throw new UserError(`group ${input.name} references unknown staff ${staffId}`);
          }
        }

        schedule.groups[input.name] = { members: [...input.members] };
      });
      return { name: input.name, members: input.members };
    },

    upsertTemplate: async (input: UpsertTemplateInput): Promise<UpsertTemplateResult> => {
      let resultKey = input.templateKey;
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        let key = input.templateKey;
        if (!key) {
          const baseKey = slugKey(input.name);
          key = baseKey;
          let counter = 1;
          while (schedule.templates[key]) {
            key = `${baseKey}_${counter++}`;
          }
          schedule.templates[key] = {
            name: input.name,
            slots: [],
          };
        } else {
          if (!schedule.templates[key]) {
            schedule.templates[key] = {
              name: input.name,
              slots: [],
            };
          } else {
            schedule.templates[key].name = input.name;
          }
        }
        resultKey = key;
      });
      return { templateKey: resultKey!, name: input.name };
    },

    deleteTemplate: async (input: DeleteTemplateInput): Promise<DeleteTemplateResult> => {
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        if (schedule.templates[input.templateKey]) {
          delete schedule.templates[input.templateKey];
        } else {
          const foundKey = findTemplateKey(schedule, input.templateKey);
          if (foundKey) {
            delete schedule.templates[foundKey];
          }
        }
      });
      return { templateKey: input.templateKey };
    },

    upsertSlot: async (input: UpsertSlotInput): Promise<UpsertSlotResult> => {
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        const templateKey = schedule.templates[input.templateKey]
          ? input.templateKey
          : findTemplateKey(schedule, input.templateKey);
        if (!templateKey || !schedule.templates[templateKey]) {
          throw new UserError(`未找到模板：${input.templateKey}`);
        }

        const template = schedule.templates[templateKey];
        template.slots ??= [];

        if (input.originalSlotName) {
          const slot = template.slots.find((s) => s.name === input.originalSlotName);
          if (slot) {
            slot.name = input.slotName;
            return;
          }
        }

        const existingSlot = template.slots.find((s) => s.name === input.slotName);
        if (!existingSlot) {
          template.slots.push({ name: input.slotName, rules: [] });
        }
      });
      return { templateKey: input.templateKey, slotName: input.slotName };
    },

    deleteSlot: async (input: DeleteSlotInput): Promise<DeleteSlotResult> => {
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        const templateKey = schedule.templates[input.templateKey]
          ? input.templateKey
          : findTemplateKey(schedule, input.templateKey);
        if (!templateKey || !schedule.templates[templateKey]) {
          return;
        }

        const template = schedule.templates[templateKey];
        if (template.slots) {
          template.slots = template.slots.filter((s) => s.name !== input.slotName);
        }
      });
      return { templateKey: input.templateKey, slotName: input.slotName };
    },

    upsertRule: async (input: UpsertRuleInput): Promise<UpsertRuleResult> => {
      let result: UpsertRuleResult = { ruleId: input.ruleId ?? '' };
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        const templateKey = input.templateKey && schedule.templates[input.templateKey]
          ? input.templateKey
          : findTemplateKey(schedule, input.template) ?? slugKey(input.template);
        const when = conditionToWhen(input.condition);

        if (!schedule.groups[input.group]) {
          throw new UserError(`rule ${input.ruleId ?? ''} references unknown group ${input.group}`);
        }

        schedule.templates[templateKey] ??= { name: input.template, slots: [] };
        let slot = schedule.templates[templateKey].slots.find((item) => item.name === input.slot);
        if (!slot) {
          slot = { name: input.slot, rules: [] };
          schedule.templates[templateKey].slots.push(slot);
        }

        const displayName = input.name?.trim() || undefined;
        const existingIds = new Set<string>();
        for (const template of Object.values(schedule.templates)) {
          for (const item of template.slots) {
            for (const rule of item.rules) {
              existingIds.add(rule.id);
            }
          }
        }

        // 编辑：按 originalRuleId 定位（本班次找不到时全局查找），id 保持稳定
        let targetSlot = slot;
        let existingIndex = input.originalRuleId
          ? slot.rules.findIndex((item) => item.id === input.originalRuleId)
          : -1;
        if (input.originalRuleId && existingIndex < 0) {
          for (const template of Object.values(schedule.templates)) {
            let found = false;
            for (const item of template.slots) {
              const index = item.rules.findIndex((rule) => rule.id === input.originalRuleId);
              if (index >= 0) {
                targetSlot = item;
                existingIndex = index;
                found = true;
                break;
              }
            }
            if (found) {
              break;
            }
          }
        }

        if (existingIndex >= 0 && input.originalRuleId) {
          const existing = targetSlot.rules[existingIndex];
          targetSlot.rules[existingIndex] = {
            id: existing.id,
            ...(displayName ? { name: displayName } : existing.name ? { name: existing.name } : {}),
            ...(when ? { when } : {}),
            group: input.group,
            count: input.count,
          };
          result = { ruleId: existing.id, name: displayName ?? existing.name };
          return;
        }

        // 新建：缺省自动生成唯一 id；显式指定时全局查重
        const ruleId = input.ruleId?.trim() || generateRuleId(existingIds);
        if (existingIds.has(ruleId)) {
          throw new UserError(`rule id already exists: ${ruleId}`);
        }
        slot.rules.push({
          id: ruleId,
          ...(displayName ? { name: displayName } : {}),
          ...(when ? { when } : {}),
          group: input.group,
          count: input.count,
        });
        result = { ruleId, name: displayName };
      });
      return result;
    },

    deleteRule: async (input: DeleteRuleInput): Promise<DeleteRuleResult> => {
      await updateScheduleConfig(scoped(input.configPath, DEFAULT_CONFIG_PATH), (schedule) => {
        const templateKey = input.templateKey && schedule.templates[input.templateKey]
          ? input.templateKey
          : input.template
            ? findTemplateKey(schedule, input.template) ?? input.template
            : undefined;

        if (templateKey && schedule.templates[templateKey]) {
          const template = schedule.templates[templateKey];
          const slot = template.slots.find((s) => s.name === input.slot);
          if (slot) {
            slot.rules = slot.rules.filter((r) => r.id !== input.ruleId);
          }
          return;
        }

        for (const template of Object.values(schedule.templates)) {
          for (const slot of template.slots) {
            if (!input.slot || slot.name === input.slot) {
              slot.rules = slot.rules.filter((r) => r.id !== input.ruleId);
            }
          }
        }
      });
      return { ruleId: input.ruleId };
    },
  };
}
