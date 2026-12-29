<script setup lang="ts">
import { onMounted, onUnmounted, watch, reactive } from 'vue'
import { Button } from '@kit/ui'
import { access, canOpen } from './session'
import { localApps } from './localApps'
const props = defineProps<{
  active?: string
  account: string
  dark: boolean
  mode: string
  accent: string
  large: boolean
}>()
const emit = defineEmits<{ theme: [value: { mode?: unknown; accent?: unknown }] }>()
const sessions = reactive(
  new Map<string, { src: string; state: 'loading' | 'ready' | 'failed'; slow: boolean }>(),
)
const frames = new Map<string, HTMLIFrameElement>()
const timers = new Map<string, number[]>()
function stop(id: string) {
  timers.get(id)?.forEach(clearTimeout)
  timers.delete(id)
}
function load(id: string) {
  if (sessions.has(id)) return
  const app = localApps.find((a) => a.id === id)
  if (!app || (app.desktopLogin && (!props.account || !canOpen(id)))) return
  const query = new URLSearchParams({
    dark: props.dark ? '1' : '0',
    mode: props.mode,
    accent: props.accent,
    large: props.large ? '1' : '0',
    v: app.version,
  })
  sessions.set(id, { src: '/local/' + id + '/index.html?' + query, state: 'loading', slow: false })
  const session = sessions.get(id)!
  timers.set(id, [
    window.setTimeout(() => (session.slow = true), 150),
    window.setTimeout(() => (session.state = 'failed'), 8000),
  ])
}
function theme(id: string) {
  const { dark, accent, large, mode } = props
  frames
    .get(id)
    ?.contentWindow?.postMessage({ type: 'kit.theme', dark, accent, large, mode }, location.origin)
}
function receive(event: MessageEvent) {
  const id = event.data?.id
  const session = sessions.get(id)
  if (
    !session ||
    event.origin !== location.origin ||
    event.source !== frames.get(id)?.contentWindow
  )
    return
  if (event.data?.type === 'kit.setTheme' && props.active === id) emit('theme', event.data)
  if (event.data?.type !== 'kit.ready') return
  stop(id)
  session.state = 'ready'
  theme(id)
}
watch(
  () => [props.dark, props.large, props.accent, props.mode],
  () => sessions.forEach((_, id) => theme(id)),
)
watch(
  () => props.active,
  (id, previous) => {
    if (previous && !localApps.find((app) => app.id === previous)?.keepAlive) {
      stop(previous)
      sessions.delete(previous)
    }
    if (id) load(id)
  },
  { immediate: true },
)
watch(
  access,
  (next, previous) => {
    for (const app of localApps) {
      if (app.desktopLogin && (next?.active !== previous?.active || !canOpen(app.id))) {
        stop(app.id)
        sessions.delete(app.id)
      }
    }
  },
  { flush: 'sync' },
)
function retry(id: string) {
  sessions.delete(id)
  load(id)
}
let timer: number
onMounted(() => {
  window.addEventListener('message', receive)
  timer = window.setTimeout(() => {
    const first = localApps.find((a) => a.preload && !a.desktopLogin)
    if (first) load(first.id)
  }, 350)
})
onUnmounted(() => {
  window.removeEventListener('message', receive)
  clearTimeout(timer)
  timers.forEach((_, id) => stop(id))
})
</script>
<template>
  <section
    v-for="[id, s] in sessions"
    :key="id"
    v-show="id === active"
    class="local-view"
    :aria-label="localApps.find((app) => app.id === id)?.name"
  >
    <iframe
      :data-account="account || undefined"
      v-if="s.state !== 'failed'"
      :ref="
        (el) => {
          if (el) frames.set(id, el as HTMLIFrameElement)
          else frames.delete(id)
        }
      "
      :src="s.src"
      :title="localApps.find((a) => a.id === id)?.name"
      :style="{ visibility: s.state === 'ready' ? 'visible' : 'hidden' }"
    />
    <div v-if="s.state === 'loading' && s.slow" role="status" class="waiting">正在打开…</div>
    <div v-if="s.state === 'failed'" class="waiting">
      应用未能启动<Button @click="retry(id)">重新打开</Button>
    </div>
  </section>
</template>
<style scoped>
.local-view {
  position: relative;
  grid-column: 1 / -1;
  background: var(--surface);
}
iframe {
  border: 0;
  display: block;
  width: 100%;
  height: 100%;
}
.waiting {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}
.waiting:before {
  content: '';
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid var(--line);
  border-top-color: var(--primary);
}
@media (prefers-reduced-motion: no-preference) {
  [role='status']:before {
    animation: spin 0.9s linear infinite;
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
