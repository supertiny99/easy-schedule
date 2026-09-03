<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    title: string;
    open?: boolean;
    busy?: boolean;
    confirmText?: string;
    cancelText?: string;
  }>(),
  {
    open: undefined,
    busy: false,
    confirmText: '',
    cancelText: '取消',
  },
);

const emit = defineEmits<{
  close: [];
  confirm: [];
}>();
</script>

<template>
  <div v-if="props.open === undefined || props.open" class="modal-overlay" @click.self="emit('close')">
    <div class="modal">
      <h2 class="modal-title">{{ title }}</h2>
      <slot />
      <div class="modal-actions">
        <slot name="actions">
          <button class="btn" type="button" :disabled="busy" @click="emit('close')">
            {{ cancelText }}
          </button>
          <button
            v-if="confirmText"
            class="btn btn-primary"
            type="button"
            :disabled="busy"
            @click="emit('confirm')"
          >
            {{ busy ? '处理中…' : confirmText }}
          </button>
        </slot>
      </div>
    </div>
  </div>
</template>

