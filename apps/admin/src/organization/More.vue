<script setup lang="ts">
import { ref } from 'vue'
import { Popover } from '@kit/ui'
import { Ellipsis } from '@lucide/vue'
defineProps<{ label: string }>()
const open = ref(false)
</script>
<template>
  <Popover v-model:open="open" trigger="click" placement="bottomRight">
    <button
      class="org-more"
      :aria-label="label"
      :title="label"
      :aria-expanded="open"
      @keydown.esc="open = false"
    >
      <Ellipsis :size="18" />
    </button>
    <template #content
      ><div class="org-pop" @click="open = false" @keydown.esc="open = false"><slot /></div
    ></template>
  </Popover>
</template>
