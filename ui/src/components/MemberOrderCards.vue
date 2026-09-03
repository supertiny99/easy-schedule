<script setup lang="ts">
import { ref } from 'vue';

export interface MemberOrderMember {
  id: string;
  name: string;
}

const props = defineProps<{
  members: MemberOrderMember[];
  emptyText?: string;
}>();

const emit = defineEmits<{
  reorder: [members: MemberOrderMember[]];
}>();

const dragIndex = ref<number | null>(null);

function moveTo(targetIndex: number) {
  const from = dragIndex.value;
  dragIndex.value = null;
  if (from === null || from === targetIndex) {
    return;
  }

  const next = [...props.members];
  const [moved] = next.splice(from, 1);
  next.splice(targetIndex, 0, moved);
  emit('reorder', next);
}

function moveToEnd() {
  const from = dragIndex.value;
  dragIndex.value = null;
  if (from === null || from === props.members.length - 1) {
    return;
  }

  const next = [...props.members];
  const [moved] = next.splice(from, 1);
  next.push(moved);
  emit('reorder', next);
}
</script>

<template>
  <div class="member-order-cards" @dragover.prevent @drop="moveToEnd">
    <div
      v-for="(member, index) in members"
      :key="member.id"
      class="member-order-card"
      :class="{ dragging: dragIndex === index }"
      draggable="true"
      @dragstart="dragIndex = index"
      @dragover.prevent
      @drop="moveTo(index)"
      @dragend="dragIndex = null"
    >
      <span class="order-no">{{ index + 1 }}</span>
      <span class="name">{{ member.name }}</span>
      <slot name="action" :member="member" />
    </div>
    <div v-if="members.length === 0" class="hint">{{ emptyText ?? '暂无成员。' }}</div>
  </div>
</template>

<style scoped>
.member-order-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 8px;
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  padding: 10px;
  background: #fafbfc;
  min-height: 52px;
}

.member-order-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: #fff;
  cursor: grab;
  font-size: 13px;
  user-select: none;
}

.member-order-card:active {
  cursor: grabbing;
}

.member-order-card.dragging {
  opacity: 0.5;
}

.member-order-card .order-no {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  border-radius: 10px;
  background: var(--workday);
  color: var(--primary);
  font-size: 12px;
  font-weight: 600;
  flex-shrink: 0;
}

.member-order-card .name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
