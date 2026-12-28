<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Minus, Square, Copy, X } from '@lucide/vue'

const host = isTauri() ? getCurrentWindow() : null
const custom = ref(false)
const maximized = ref(false)
async function syncSize() {
  if (host) maximized.value = await host.isMaximized()
}
onMounted(() => {
  if (!host) return
  window.addEventListener('resize', syncSize)
  void host.isDecorated().then((decorated) => (custom.value = !decorated))
  void syncSize()
})
onUnmounted(() => window.removeEventListener('resize', syncSize))
</script>

<template>
  <div v-if="custom && host" class="window-controls" data-tauri-drag-region="false">
    <button title="最小化" aria-label="最小化" @click="host.minimize()">
      <Minus :size="15" />
    </button>
    <button
      :title="maximized ? '还原' : '最大化'"
      :aria-label="maximized ? '还原' : '最大化'"
      @click="host.toggleMaximize()"
    >
      <component :is="maximized ? Copy : Square" :size="13" />
    </button>
    <button title="关闭窗口" aria-label="关闭窗口" @click="host.close()"><X :size="15" /></button>
  </div>
</template>

<style scoped>
.window-controls {
  display: flex;
  height: 100%;
  margin-left: 6px;
  flex: none;
}
button {
  display: grid;
  place-items: center;
  width: 46px;
}
button:hover {
  background: color-mix(in srgb, var(--ink) 9%, transparent);
}
button:last-child:hover {
  background: #c42b1c;
  color: white;
}
</style>
