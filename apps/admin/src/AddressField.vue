<script setup lang="ts">
import { CopyButton } from '@kit/ui'
import { FolderOpen, Link2 } from '@lucide/vue'
defineProps<{ label: string; value: string; url?: boolean }>()
</script>
<template>
  <div class="address">
    <div class="caption">
      <component :is="url ? Link2 : FolderOpen" :size="16" />{{ label
      }}<CopyButton v-if="value" :text="value" :aria-label="'复制' + label" />
    </div>
    <div class="value" :class="{ invalid: !value }" dir="ltr">
      <template v-for="(part, i) in (value || '请输入有效的子目录').split(/(?<=[/\\])/)" :key="i"
        >{{ part }}<wbr
      /></template>
    </div>
  </div>
</template>
<style scoped>
.address {
  min-width: 0;
  margin: 16px 0;
}
.caption {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 550;
  margin-bottom: 6px;
}
.caption svg {
  color: var(--primary);
}
.caption :deep(button) {
  margin-left: auto;
}
.value {
  font:
    13px/1.65 ui-monospace,
    SFMono-Regular,
    Consolas,
    monospace;
  padding: 10px 12px;
  background: var(--hover);
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow-wrap: anywhere;
  word-break: keep-all;
  user-select: all;
  text-align: left;
}
.invalid {
  color: var(--bad);
}
</style>
