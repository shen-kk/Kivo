<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  ArrowUpRight,
  ChevronRight,
  ChevronLeft,
  Grid2x2,
  List,
  LockKeyhole,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Type,
  X,
} from '@lucide/vue'
import { Switch, WelcomeBanner } from '@kit/ui'
import { brand } from '@kit/design'
import { device } from '@kit/ui/storage'
import { matchApps, type DesktopApp } from './catalog'
import { account } from './session'
import { siteError, syncing, refreshSites } from './sites'
import { modes } from './preferences'
import SiteEditor from './SiteEditor.vue'
import { useAppCarousel } from './useAppCarousel'

const props = defineProps<{
  name: string
  compact: boolean
  apps: DesktopApp[]
}>()
const mode = defineModel<(typeof modes)[number]['key']>('mode', { required: true })
const large = defineModel<boolean>('large', { required: true })
const companion = defineModel<boolean>('companion', { required: true })
function syncApps() {
  void refreshSites()
  emit('refresh')
}
const emit = defineEmits<{ select: [id: string]; refresh: [] }>()
const modeIcons = { light: Sun, dark: Moon, system: Monitor }
const search = ref<HTMLInputElement>()
function clearSearch() {
  query.value = ''
  search.value?.focus()
}
const editor = ref<InstanceType<typeof SiteEditor>>()
const query = ref('')
const list = ref(false)
const layoutKey = 'kit.desktop.appLayout'
try {
  list.value = device.get(layoutKey) === 'list'
} catch {}
async function layout(value: boolean) {
  list.value = value
  try {
    await device.set(layoutKey, value ? 'list' : 'grid')
  } catch {}
}
const apps = computed(() => matchApps(props.apps, query.value))
const content = ref<HTMLElement>()
const quick = ref<HTMLElement>()
const capacity = ref(12)
const pages = computed(() => Math.max(1, Math.ceil(apps.value.length / capacity.value)))
const { track, page, goTo, syncPage, startDrag, moveDrag, endDrag } = useAppCarousel(pages)
function onSaved(created: boolean) {
  query.value = ''
  if (created) goTo(0, true)
}
watch([query, list], () => goTo(0, true), { flush: 'post' })
watch(
  [track, content, quick, list, () => props.compact, () => props.apps.length],
  ([carousel, body, controls], _, cleanup) => {
    const area = carousel?.querySelector<HTMLElement>('.tiles')
    if (!carousel || !area || !body) return
    // Count the spare room below the controls without stretching the application rows.
    const measure = () => {
      const css = getComputedStyle(area)
      const gap = parseFloat(css.rowGap)
      const height = parseFloat(css.gridAutoRows)
      const columns = area.classList.contains('list')
        ? 1
        : css.gridTemplateColumns.split(' ').length
      const spare =
        body.getBoundingClientRect().bottom - (controls ?? carousel).getBoundingClientRect().bottom
      const available =
        area.getBoundingClientRect().height -
        parseFloat(css.paddingBlockStart) -
        parseFloat(css.paddingBlockEnd) +
        spare
      capacity.value = columns * Math.max(1, Math.floor((available + gap) / (height + gap)))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    if (controls) observer.observe(controls)
    observer.observe(area)
    measure()
    cleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)
function shortcut(event: KeyboardEvent) {
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'k' &&
    !editor.value?.visible &&
    !document.querySelector('dialog[open]')
  ) {
    event.preventDefault()
    search.value?.select()
  }
}
window.addEventListener('keydown', shortcut)
onUnmounted(() => {
  window.removeEventListener('keydown', shortcut)
})
</script>

<template>
  <main
    class="workbench"
    :class="{ compact, populated: props.apps.length > 2 }"
    aria-label="工作台"
  >
    <div ref="content">
      <WelcomeBanner
        :name="account || '欢迎使用 ' + name"
        :mascot="brand.features.assistant && companion"
      >
        <label v-if="props.apps.length">
          <Search :size="18" />
          <input
            ref="search"
            v-model="query"
            aria-label="搜索应用"
            placeholder="搜索应用"
            @keydown.esc="query = ''"
            @keydown.enter.prevent="
              !$event.isComposing && apps.length && emit('select', apps[0].id)
            "
          />
          <button v-if="query" aria-label="清空搜索" @click="clearSearch">
            <X :size="16" />
          </button>
          <kbd v-else>Ctrl K</kbd>
        </label>
      </WelcomeBanner>
      <section class="library" aria-labelledby="my-apps">
        <div class="row">
          <h2 id="my-apps">
            {{ query.trim() ? '搜索结果' : '我的应用' }}<small>{{ apps.length }}</small>
          </h2>
          <button
            v-if="account || siteError"
            class="more"
            :disabled="syncing"
            aria-label="刷新应用清单"
            :title="siteError || '同步当前账号的应用'"
            @click="syncApps"
          >
            <RefreshCw :size="15" />{{ syncing ? '同步中' : siteError ? '重试' : '同步' }}
          </button>
          <div class="pager" v-if="pages > 1">
            <button aria-label="上一页" :disabled="page === 0" @click="goTo(page - 1)">
              <ChevronLeft :size="16" />
            </button>
            <span aria-live="polite">{{ page + 1 }} / {{ pages }}</span>
            <button aria-label="下一页" :disabled="page + 1 >= pages" @click="goTo(page + 1)">
              <ChevronRight :size="16" />
            </button>
          </div>
          <div v-if="props.apps.length > 1" class="layout" role="group" aria-label="应用布局">
            <button
              aria-label="网格视图"
              title="网格视图"
              :aria-pressed="!list"
              @click="layout(false)"
            >
              <Grid2x2 :size="16" />
            </button>
            <button
              aria-label="列表视图"
              title="列表视图"
              :aria-pressed="list"
              @click="layout(true)"
            >
              <List :size="18" />
            </button>
          </div>
          <button
            v-if="props.apps.length > 1 || query"
            class="add"
            :disabled="!!siteError || syncing"
            @click="editor?.show()"
          >
            <Plus :size="16" />添加应用
          </button>
        </div>
        <p v-if="siteError" role="status" class="sync-error">{{ siteError }}</p>
        <div
          ref="track"
          v-if="apps.length || !query"
          class="carousel"
          role="group"
          aria-label="应用列表"
          :aria-roledescription="pages > 1 ? '轮播' : undefined"
          :tabindex="pages > 1 ? 0 : undefined"
          @scroll="syncPage"
          @keydown.left.prevent="goTo(page - 1)"
          @keydown.right.prevent="goTo(page + 1)"
          @pointerdown="startDrag"
          @pointermove="moveDrag"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @lostpointercapture="endDrag"
          @dragstart.prevent
        >
          <div
            v-for="n in pages"
            :key="n"
            class="tiles"
            :inert="page !== n - 1"
            :class="{ list: list && props.apps.length > 1 }"
          >
            <div
              v-for="app in apps.slice((n - 1) * capacity, n * capacity)"
              :key="app.id"
              class="entry"
            >
              <button
                class="tile"
                :aria-label="app.name"
                :title="[app.name, app.description].filter(Boolean).join(' · ')"
                :style="{ '--tint': app.color || 'var(--primary)' }"
                @click="emit('select', app.id)"
              >
                <img v-if="app.iconData" class="icon custom-icon" :src="app.iconData" alt="" />
                <span v-else class="icon" aria-hidden="true">
                  <component v-if="app.icon" :is="app.icon" :size="23" />
                  <template v-else>{{ Array.from(app.name)[0].toUpperCase() }}</template>
                </span>
                <span class="copy">
                  <b>{{ app.name }}</b>
                  <span>{{ app.description || 'v' + app.version }}</span>
                </span>
                <span v-if="app.desktopLogin && !account" class="lock"
                  ><LockKeyhole :size="13" />需登录</span
                >
                <ArrowUpRight v-else-if="!app.url" :size="18" />
              </button>
              <div v-if="app.url && !siteError && !syncing" class="tools">
                <button
                  :aria-label="'编辑应用 ' + app.name"
                  title="编辑应用"
                  @click="editor?.show(app.id)"
                >
                  <Pencil :size="15" />
                </button>
                <button
                  class="delete"
                  :aria-label="'删除应用 ' + app.name"
                  title="删除应用"
                  @click="editor?.show(app.id, true)"
                >
                  <Trash2 :size="15" />
                </button>
              </div>
            </div>
            <button
              v-if="props.apps.length <= 1 && !query"
              class="new-app"
              :disabled="!!siteError || syncing"
              @click="editor?.show()"
            >
              <i><Plus :size="21" /></i>
              <div><b>添加应用</b><span>粘贴网址，添加常用网站</span></div>
            </button>
          </div>
        </div>
        <div v-else class="empty" role="status">
          没有匹配的应用<button @click="query = ''">显示全部</button>
        </div>
      </section>
      <SiteEditor ref="editor" :apps="props.apps" @saved="onSaved" />
      <section ref="quick" class="quick" v-if="!query.trim()" aria-labelledby="quick">
        <div class="row">
          <h2 id="quick">快捷控制</h2>
          <button class="more" @click="emit('select', '@settings')">
            全部设置<ChevronRight :size="15" />
          </button>
        </div>
        <div class="controls">
          <div>
            <span>外观模式</span>
            <div class="modes" role="group" aria-label="外观模式">
              <button
                v-for="item in modes"
                :key="item.key"
                :title="item.label"
                :aria-label="item.label"
                :aria-pressed="mode === item.key"
                @click="mode = item.key"
              >
                <component :is="modeIcons[item.key]" :size="16" />
              </button>
            </div>
          </div>
          <div>
            <Type :size="17" /><span>放大文字</span
            ><Switch aria-label="放大文字" v-model:checked="large" />
          </div>
          <div v-if="brand.features.assistant">
            <Sparkles :size="17" /><span>显示小象</span
            ><Switch aria-label="显示小象" v-model:checked="companion" />
          </div>
        </div>
      </section>
    </div>
  </main>
</template>
<style scoped>
.workbench {
  min-width: 0;
  padding: clamp(12px, 1.45vw, 26px);
  --spacing: clamp(16px, 2.8vh, 28px);
}
.workbench > div {
  max-width: none;
  display: flex;
  flex-direction: column;
  height: 100%;
}
.library {
  display: flex;
  flex-direction: column;
}
.sync-error {
  margin-bottom: 8px;
  color: var(--bad);
  font-size: 13px;
}
.add:disabled,
.new-app:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.library,
.quick {
  flex: none;
}
.new-app {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-inline: 20px;
  text-align: left;
  border: 1px dashed color-mix(in srgb, var(--primary) 38%, var(--line));
  background: color-mix(in srgb, var(--wash) 28%, var(--surface));
  color: var(--accent-ink);
  border-radius: var(--radius);
}
.new-app i {
  display: grid;
  place-items: center;
  background: var(--wash);
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.new-app span {
  display: block;
  color: var(--muted);
  font-size: 13px;
  margin-top: 4px;
}
.new-app:hover {
  background: var(--wash);
  border-color: var(--primary);
}
.pager {
  display: flex;
  align-items: center;
  font-size: 13px;
  gap: 4px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.pager button {
  padding: 6px;
  border-radius: 6px;
}
.pager button:disabled {
  opacity: 0.35;
}
.pager button:enabled:hover {
  background: var(--wash);
  color: var(--accent-ink);
}
label,
.row,
.row h2,
.more,
.layout,
.lock,
.modes,
.controls,
.controls > div {
  display: flex;
  align-items: center;
  gap: 8px;
}
label {
  width: min(100%, clamp(360px, 38cqw, 560px));
  margin-top: clamp(12px, 2vh, 20px);
  color: var(--muted);
  padding: 10px 13px;
  border: 1px solid color-mix(in srgb, var(--primary) 13%, var(--surface));
  border-radius: 11px;
  background: var(--surface);
  box-shadow: 0 4px 16px #2244710a;
}
label:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px var(--wash);
}
input {
  min-width: 0;
  flex: 1;
  color: var(--ink);
  outline: none;
}
input::placeholder {
  color: var(--muted);
}
kbd {
  border: 1px solid var(--line);
  font: inherit;
  font-size: 12px;
  border-radius: 5px;
  padding: 0 5px;
}
.row {
  justify-content: space-between;
  margin: var(--spacing) 0 12px;
  min-height: 30px;
}
.row h2 {
  margin: 0 auto 0 0;
  font-size: 1.22em;
  font-weight: 650;
}
small {
  display: grid;
  place-items: center;
  padding: 1px 6px;
  font-size: 12px;
  min-width: 21px;
  background: var(--wash);
  border-radius: 6px;
  color: var(--accent-ink);
  font-weight: 550;
}
.layout {
  gap: 1px;
  background: var(--surface);
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: 9px;
}
.layout button,
.modes button,
.icon,
.tools button {
  display: grid;
  place-items: center;
}
.layout button,
.modes button {
  height: 28px;
  width: 32px;
  color: var(--muted);
  border-radius: 6px;
}
.layout button:hover,
.modes button:hover,
.more:hover {
  color: var(--ink);
}
.layout button[aria-pressed='true'] {
  background: var(--wash);
  color: var(--accent-ink);
}
.add {
  display: flex;
  align-items: center;
  gap: 5px;
  border-radius: 8px;
  background: var(--primary);
  color: white;
  height: 34px;
  padding: 0 13px;
  font-size: 13px;
  font-weight: 550;
}
.add:hover {
  filter: brightness(1.08);
}
.tools {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  right: 6px;
  display: flex;
}
.tools button {
  width: 29px;
  height: 30px;
  color: var(--muted);
  border-radius: 7px;
}
.tools button:hover {
  background: var(--wash);
  color: var(--accent-ink);
}
.tools .delete:hover,
.tools .delete:focus-visible {
  color: var(--bad);
  background: color-mix(in srgb, var(--bad) 10%, var(--surface));
}
.entry {
  position: relative;
  min-width: 0;
}
@media (hover: hover) and (pointer: fine) {
  .entry:not(:hover):not(:has(:focus-visible)) .tools {
    opacity: 0;
    pointer-events: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .tools {
    transition: opacity 120ms ease;
  }
}
.carousel {
  display: flex;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  margin: -5px;
  user-select: none;
}
@media (prefers-reduced-motion: no-preference) {
  .carousel:not(.dragging) {
    scroll-behavior: smooth;
  }
}
.carousel.dragging {
  scroll-snap-type: none;
  cursor: grabbing;
}
.tiles {
  flex: 0 0 100%;
  min-width: 0;
  padding: 5px;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  --row-size: 84px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr));
  grid-auto-rows: var(--row-size);
  align-content: start;
  gap: 12px;
}
.populated .tiles {
  --row-size: 64px;
  grid-template-columns: repeat(auto-fill, minmax(min(210px, 100%), 1fr));
  gap: 8px;
}
.populated .icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  font-size: 16px;
}
.populated .tile {
  padding-left: 12px;
  gap: 10px;
}
.populated .tile .copy b {
  margin-bottom: 1px;
}
.populated .lock {
  font-size: 0;
  gap: 0;
}
.populated .quick .row {
  margin-top: 13px;
  margin-bottom: 8px;
}
.populated .controls {
  padding-block: 10px;
}
.workbench .tiles.list {
  --row-size: 56px;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.tile,
.controls {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.tile {
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  padding: 0 16px;
  gap: 13px;
  text-align: left;
  color: var(--muted);
}
.tile:has(+ .tools) {
  padding-right: 66px;
}
.entry:hover .tile {
  border-color: color-mix(in srgb, var(--tint) 55%, var(--line));
  box-shadow: 0 4px 14px #163c7510;
}
.icon {
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  color: white;
  font-size: 18px;
  font-weight: 600;
  background: linear-gradient(145deg, color-mix(in srgb, var(--tint) 72%, white), var(--tint) 84%);
  box-shadow:
    inset 0 1px 1px #ffffff52,
    0 3px 8px color-mix(in srgb, var(--tint) 16%, transparent);
}
.icon.custom-icon {
  background: none;
  box-shadow: none;
  object-fit: contain;
}
.copy {
  min-width: 0;
  flex: 1;
  font-size: 13px;
}
.copy b,
.copy > span {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.copy b {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
  margin-bottom: 3px;
}
.lock {
  font-size: 12px;
  gap: 4px;
  white-space: nowrap;
  color: var(--muted);
}
.list .copy {
  display: grid;
  grid-template-columns: clamp(90px, 13cqw, 160px) minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
@supports (grid-template-columns: subgrid) {
  .workbench .tiles.list {
    grid-template-columns: max-content fit-content(clamp(112px, 20cqw, 220px)) minmax(0, 1fr) auto;
    column-gap: 12px;
  }
  .list .entry,
  .list .tile,
  .list .copy {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    column-gap: 12px;
  }
  .list .copy {
    grid-column: 2 / 4;
  }
  .list .tile > :last-child:not(.copy) {
    justify-self: end;
  }
}
.list .copy b {
  margin-bottom: 0;
}
.list .icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  font-size: 16px;
}
.more {
  color: var(--muted);
  font-size: 0.93em;
  gap: 3px;
}
.controls {
  padding-block: 15px;
}
.controls > div {
  flex: 1;
  padding-inline: clamp(16px, 2.8vw, 36px);
  min-height: 36px;
}
.controls > div + div {
  border-left: 1px solid var(--line);
}
.controls > div > svg {
  color: var(--muted);
}
.controls > div > span {
  margin-right: auto;
  white-space: nowrap;
}
.modes {
  background: var(--bg);
  padding: 3px;
  border-radius: 9px;
  gap: 2px;
}
.modes button[aria-pressed='true'] {
  background: var(--surface);
  color: var(--accent-ink);
  box-shadow: 0 1px 4px #14264912;
}
.empty {
  text-align: center;
  padding: 44px;
  color: var(--muted);
}
.empty button {
  margin-left: 14px;
  color: var(--accent-ink);
}

.workbench.compact .tiles {
  --row-size: 60px;
  gap: 8px;
}
.workbench.compact .icon {
  height: 34px;
  width: 34px;
}
@container (max-width: 860px) {
  .controls > div {
    padding-inline: 14px;
  }
  .controls {
    gap: 0;
  }
  .modes button {
    width: 28px;
  }
  .tile {
    padding-inline: 12px;
    gap: 10px;
  }
  .populated .tiles:not(.list) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container (max-width: 660px) {
  .populated .tiles:not(.list) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .controls > div {
    padding-inline: 10px;
    gap: 6px;
  }
  .controls > div > svg {
    display: none;
  }
  .controls {
    font-size: 13px;
  }
  .copy b {
    font-size: 14px;
  }
  .icon {
    width: 36px;
    height: 36px;
  }
  .lock {
    font-size: 0;
    gap: 0;
  }
  .tile {
    gap: 8px;
  }
  .new-app {
    padding-inline: 12px;
    gap: 9px;
  }
}
@container (max-width:520px) {
  .controls > div:first-child > span,
  .new-app span,
  .layout {
    display: none;
  }
  .tiles:not(.list) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .row {
    gap: 4px;
  }
  .row h2 {
    font-size: 15px;
  }
}
@media (max-height: 620px) {
  .workbench {
    --spacing: 10px;
    padding-block: 10px;
  }
  .row {
    margin-bottom: 7px;
  }
  .controls {
    padding-block: 8px;
  }
  .workbench .tiles:not(.list) {
    --row-size: 60px;
    gap: 8px;
  }
  .quick .row {
    display: none;
  }
  .quick {
    margin-top: 10px;
  }
}
</style>
