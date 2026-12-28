<script lang="ts">
import { invoke, isTauri } from '@tauri-apps/api/core'
// Serialize across component instances when switching quickly between two sites.
let queue = Promise.resolve()
function command(action: string, address?: string, top?: number) {
  const result = queue.then(() => invoke<string>('site_action', { action, address, top }))
  queue = result.then(
    () => {},
    () => {},
  )
  return result
}
</script>
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { ArrowLeft, ExternalLink, Globe, RotateCw } from '@lucide/vue'
import { Toast } from '@kit/ui'
import { openInBrowser, type Site } from './sites'

const props = defineProps<{ site: Site }>()
const native = isTauri()
const area = ref<HTMLElement>()
const origin = ref(new URL(props.site.url).origin)
const revision = ref(0)
const failed = ref(false)
const offset = () =>
  Math.round((area.value?.getBoundingClientRect().top || 40) * window.devicePixelRatio)
let interval: number | undefined
function resize() {
  void command('resize', undefined, offset()).catch(() => (failed.value = true))
}
async function open() {
  failed.value = false
  try {
    await command('open', props.site.url, offset())
  } catch {
    failed.value = true
  }
}
function control(action: 'reload' | 'back') {
  if (!native) {
    revision.value++
    return
  }
  if (action === 'reload' && failed.value) return void open()
  void command(action, props.site.url).catch(() => Toast.error('操作失败，请稍后重试'))
}
onMounted(() => {
  if (!native) return
  void open()
  window.addEventListener('resize', resize)
  interval = window.setInterval(async () => {
    if (failed.value || document.hidden) return
    try {
      const current = await command('origin')
      if (current && current !== 'null') origin.value = current
    } catch {
      /* Navigation may still be in progress. */
    }
  }, 1000)
})
onBeforeUnmount(() => {
  if (!native) return
  clearInterval(interval)
  window.removeEventListener('resize', resize)
  void command('close').catch(() => Toast.error('网页关闭失败'))
})
</script>
<template>
  <Teleport to="#site-actions">
    <button v-if="native" aria-label="网页后退" title="网页后退" @click="control('back')">
      <ArrowLeft :size="16" />
    </button>
    <button aria-label="刷新网页" title="刷新网页" @click="control('reload')">
      <RotateCw :size="15" />
    </button>
    <small :title="origin">{{ origin }}</small>
    <button
      aria-label="在外部浏览器打开"
      title="在外部浏览器打开原始链接"
      @click="openInBrowser(site.url)"
    >
      <ExternalLink :size="15" />
    </button>
  </Teleport>
  <section ref="area" :aria-label="site.name" class="site-view">
    <iframe
      v-if="!native"
      :key="revision"
      :title="site.name"
      :src="site.url"
      referrerpolicy="no-referrer"
      sandbox="allow-scripts allow-same-origin allow-forms"
    />
    <div v-else>
      <Globe :size="26" />
      {{ failed ? '此网页无法在应用内打开' : '正在打开网页…' }}
      <button v-if="failed" @click="openInBrowser(site.url)">在外部浏览器打开</button>
    </div>
  </section>
</template>
<style scoped>
.site-view {
  grid-column: 1/-1;
  background: var(--surface);
  min-height: 0;
}
.site-view div {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--muted);
  height: 100%;
}
.site-view button {
  color: var(--accent-ink);
}
iframe {
  width: 100%;
  height: 100%;
  display: block;
  border: 0;
}
#site-actions button {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 6px;
}
#site-actions button:hover {
  background: var(--wash);
  color: var(--ink);
}
small {
  font-size: 12px;
  text-overflow: ellipsis;
  overflow: hidden;
  max-width: 25vw;
}
</style>
