<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { device } from '@kit/ui/storage'
import { version } from '../package.json'
import LocalApps from './LocalApps.vue'
import Workbench from './Workbench.vue'
import SiteView from './SiteView.vue'
import { openInBrowser, sites } from './sites'
import SiteImport from './SiteImport.vue'
import {
  access,
  accessPending,
  accessFailed,
  refreshAccess,
  canOpen,
  account,
  adminRequest,
  avatar,
  role,
  logout,
  signingOut,
  displayName,
} from './session'
import WindowControls from './WindowControls.vue'
import { localApps } from './localApps'
import { catalog, assistantName } from './catalog'
import happy from '../../../packages/ui/src/elephant-happy.webp'
import { brand, palette } from '@kit/design'
import {
  AppProvider,
  Button,
  Select,
  Switch,
  Modal,
  Logo,
  ElephantCompanion,
  CopyButton,
} from '@kit/ui'
import {
  Check,
  Globe,
  Settings2,
  Sparkles,
  House,
  LogOut,
  UserRound,
  PanelLeftClose,
  PanelLeftOpen,
  Bell,
  Footprints,
  Eye,
  CircleAlert,
  Monitor,
  Moon,
  RotateCcw,
  Sun,
  Type,
  Rows3,
  Info,
  ChevronRight,
  Palette,
} from '@lucide/vue'
import { defaults, modes, readPreferences, storageKey } from './preferences'

const settings = reactive(readPreferences())
function updateTheme(input: { mode?: unknown; accent?: unknown }) {
  const mode = modes.find((item) => item.key === input.mode)
  if (mode) settings.mode = mode.key
  if (typeof input.accent === 'string' && palette.includes(input.accent))
    settings.accent = input.accent
}
const readTheme = () => ({ mode: settings.mode, accent: settings.accent })
// Embedded admin uses its own Vue runtime, so exchange plain values across documents.
Object.assign(window, { kivoTheme: { read: readTheme, update: updateTheme } })
watch(readTheme, () => window.dispatchEvent(new Event('kivo-theme')))
const props = defineProps<{ withAdmin: boolean }>()
const appName = brand.name === '应用模板' ? '桌面应用' : brand.name
const builtins = catalog(props.withAdmin)
const hasProtected = props.withAdmin && localApps.some((app) => app.desktopLogin)
function syncAccess() {
  if (hasProtected && account.value) void refreshAccess()
}
const launchers = computed(() => [
  ...sites.value.map((site) => ({ ...site, description: new URL(site.url).host })),
  ...builtins.filter(
    (app) => !app.desktopLogin || app.id === '@admin' || !account.value || canOpen(app.id),
  ),
])
const active = ref('@home')
const site = computed(() => sites.value.find((item) => item.id === active.value))
const inSettings = computed(() => ['@settings', '@assistant', '@about'].includes(active.value))
const page = computed(() => active.value.slice(1))
const inMain = computed(() => active.value === '@home' || inSettings.value)
const caption = computed(
  () => launchers.value.find((item) => item.id === active.value)?.name ?? appName,
)
watch(
  caption,
  (title) => {
    document.title = appName + ' · ' + (title === appName ? '工作台' : title)
  },
  { immediate: true },
)
const local = computed(() => localApps.find((app) => app.id === active.value))
const checking = ref(false)
const unavailable = ref(false)
const loginFor = computed(() =>
  active.value === '@login'
    ? appName
    : local.value?.desktopLogin && !account.value
      ? local.value.name
      : '',
)
const checkingApp = computed(
  () => checking.value || (local.value?.desktopLogin && accessPending.value),
)
const denied = computed(
  () => local.value?.desktopLogin && account.value && !canOpen(local.value.id),
)
watch(
  account,
  (user) => {
    if (user && active.value === '@login') void openApp('@home')
    else if (user && active.value !== '@admin') syncAccess()
  },
  { flush: 'sync' },
)
let sequence = 0
async function openApp(id: string) {
  if (settings.siteBrowser === 'external') {
    const shortcut = sites.value.find((item) => item.id === id)
    if (shortcut) return openInBrowser(shortcut.url)
  }
  active.value = id
  unavailable.value = false
  checking.value = false
  const attempt = ++sequence
  if (id === '@home') syncAccess()
  if (!local.value?.desktopLogin) return
  if (account.value) return syncAccess()
  checking.value = true
  try {
    const [status] = await adminRequest('auth/me', 'GET')
    if (status !== 200 && status !== 401) throw Error()
  } catch {
    if (attempt === sequence) unavailable.value = true
  } finally {
    if (attempt === sequence) checking.value = false
  }
}
const menu = [
  { id: 'home', name: '工作台', icon: House },
  { id: 'settings', name: brand.desktopTitle, icon: Settings2 },
  ...(brand.features.assistant ? [{ id: 'assistant', name: assistantName, icon: Sparkles }] : []),
  { id: 'about', name: '关于应用', icon: Info },
] as const
const current = computed(() => menu.find((item) => item.id === page.value)!)
const dock = ref<HTMLElement>()
const pet = ref<{ notify: (text: string) => boolean }>()
const railKey = 'kit.desktop.collapsed'
const narrow = matchMedia('(max-width: 800px)')
const small = ref(narrow.matches)
const resize = () => (small.value = narrow.matches)
narrow.addEventListener('change', resize)
onUnmounted(() => narrow.removeEventListener('change', resize))
const preference = ref<boolean>()
try {
  const value = device.get(railKey)
  if (value === 'true' || value === 'false') preference.value = value === 'true'
} catch {}
const collapsed = computed(() => preference.value ?? small.value)
async function setRail(value?: boolean) {
  preference.value = value
  try {
    await device.set(railKey, value === undefined ? '' : String(value))
  } catch {
    failed.value = true
  }
}
const native = isTauri()
const floating = computed(() => native && settings.desktopPet && settings.companion)
const placement = computed(() =>
  !settings.companion ? '已隐藏' : floating.value ? '桌面' : '侧栏',
)
const petError = ref(false)
let queue = Promise.resolve()
function configure(reset = false) {
  if (!native || !brand.features.assistant) return
  queue = queue.then(async () => {
    try {
      await invoke('configure_pet', { enabled: floating.value, pinned: settings.pinned, reset })
      petError.value = false
    } catch {
      petError.value = true
    }
  })
}
watch([floating, () => settings.pinned], () => configure(), { immediate: true })
function placePet(desktop: boolean) {
  settings.desktopPet = desktop
  settings.companion = true
}
function command(e: Event) {
  switch ((e as CustomEvent<string>).detail) {
    case 'preferences':
      void openApp('@assistant')
      break
    case 'walk':
      settings.walking = !settings.walking
      break
    case 'pin':
      settings.pinned = !settings.pinned
      break
    case 'toggle':
      settings.companion = !floating.value
      settings.desktopPet = true
      break
    case 'home':
      settings.desktopPet = true
      settings.companion = true
      configure(true)
      break
  }
}
function notify(message: string) {
  if (floating.value) void invoke('pet_notice', { message }).catch(() => (petError.value = true))
  else pet.value?.notify(message)
}
const restored = () => notify('网络连接已恢复')
const offline = () => notify('网络连接已断开')
window.addEventListener('pet-command', command)
window.addEventListener('online', restored)
window.addEventListener('offline', offline)
onUnmounted(() => {
  window.removeEventListener('pet-command', command)
  window.removeEventListener('online', restored)
  window.removeEventListener('offline', offline)
})
function preview() {
  if (floating.value) {
    notify('消息会在这里显示')
    return
  }
  if (collapsed.value) setRail(false)
  settings.companion = true
  previewQueued.value = true
}
const previewQueued = ref(false)
watch(
  [pet, previewQueued, dock],
  ([assistant, queued, area], _, cleanup) => {
    if (!queued || !assistant || !area) return
    function show() {
      if (assistant?.notify('消息会在这里显示')) {
        previewQueued.value = false
        return true
      }
      return false
    }
    if (show()) return
    const observer = new ResizeObserver(() => {
      if (show()) observer.disconnect()
    })
    observer.observe(area)
    cleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)
const confirmReset = ref(false)
const failed = ref(false)
const system = matchMedia('(prefers-color-scheme: dark)')
const darkSystem = ref(system.matches)
const syncMode = () => {
  darkSystem.value = system.matches
}
system.addEventListener('change', syncMode)
onUnmounted(() => system.removeEventListener('change', syncMode))
const dark = computed(() =>
  settings.mode === 'system' ? darkSystem.value : settings.mode === 'dark',
)
const icons = { light: Sun, dark: Moon, system: Monitor }
const options = [
  { key: 'large', icon: Type, label: '放大文字', hint: '使用更大的正文字号' },
  { key: 'compact', icon: Rows3, label: '紧凑布局', hint: '缩小设置项之间的间距' },
  { key: 'hints', icon: Info, label: '显示说明', hint: '在设置项下方显示简短说明' },
] as const
async function save() {
  try {
    await device.set(storageKey, JSON.stringify(settings))
    failed.value = false
  } catch {
    failed.value = true
  }
}
watch(settings, save)
function reset() {
  Object.assign(settings, defaults)
  setRail()
  confirmReset.value = false
}
</script>
<template>
  <AppProvider :dark="dark" :primary="settings.accent" :font-size="settings.large ? 16 : 14">
    <div class="desktop-shell" :class="{ collapsed }">
      <header class="desktop-bar" data-tauri-drag-region="deep">
        <div class="app-title">
          <img v-if="site?.iconData" :src="site.iconData" alt="" />
          <Logo v-else /><b>{{ caption }}</b>
        </div>
        <div v-if="site" id="site-actions"></div>
        <button
          v-if="inMain"
          class="rail-toggle"
          :aria-expanded="!collapsed"
          :title="collapsed ? '展开侧栏' : '收起侧栏'"
          :aria-label="collapsed ? '展开侧栏' : '收起侧栏'"
          @click="setRail(!collapsed)"
        >
          <component :is="collapsed ? PanelLeftOpen : PanelLeftClose" :size="17" />
        </button>
        <div class="drag-space"></div>
        <template v-if="active === '@home' && hasProtected && account">
          <span v-if="accessFailed" role="status"
            >无法获取应用权限<button @click="syncAccess">重试</button></span
          >
          <Select
            v-else-if="access && access.teams.length > 1"
            size="small"
            aria-label="当前团队"
            style="width: 160px"
            :value="access.active"
            :disabled="accessPending"
            :options="access.teams.map((t) => ({ value: t.id, label: t.name }))"
            @change="(id) => refreshAccess(String(id))"
          />
        </template>
        <span v-if="inMain && failed" role="status">
          <CircleAlert :size="14" />保存失败，请检查本机存储
          <button @click="save">重试</button>
        </span>
        <button v-if="active === '@settings'" class="restore" @click="confirmReset = true">
          <RotateCcw :size="14" />恢复默认
        </button>
        <button
          v-if="!inMain"
          class="restore"
          title="返回工作台"
          aria-label="返回工作台"
          @click="openApp('@home')"
        >
          <House :size="16" />工作台
        </button>
        <WindowControls />
      </header>
      <div v-if="checkingApp || unavailable || denied" class="gate" role="status">
        {{
          checkingApp
            ? '正在检查访问权限…'
            : unavailable || accessFailed
              ? '无法连接管理服务'
              : '当前团队未授予此应用的打开权限，请联系负责人或返回工作台切换团队。'
        }}
        <Button v-if="!checkingApp" @click="openApp(active)">重试</Button>
      </div>
      <iframe
        v-else-if="active === '@admin' || loginFor"
        :key="active"
        class="admin-frame"
        :title="loginFor ? '登录' + loginFor : brand.adminTitle"
        :src="
          loginFor
            ? '/index.html?admin=1&loginFor=' + encodeURIComponent(loginFor) + '#/login'
            : '/index.html?admin=1#/overview'
        "
      />
      <LocalApps
        v-if="localApps.length"
        :key="account"
        :account="account"
        :active="!checkingApp && !unavailable && !loginFor && !denied ? local?.id : undefined"
        :accent="settings.accent"
        :mode="settings.mode"
        @theme="updateTheme"
        :dark="dark"
        :large="settings.large"
      />
      <SiteView v-if="site" :key="site.id" :site="site" />
      <aside v-if="inMain">
        <nav aria-label="桌面导航">
          <button
            v-for="item in menu.slice(0, -1)"
            :key="item.id"
            class="nav-item"
            :title="item.name"
            :aria-label="item.name"
            :aria-current="page === item.id ? 'page' : undefined"
            @click="openApp('@' + item.id)"
          >
            <component :is="item.icon" :size="18" /><span>{{ item.name }}</span>
          </button>
        </nav>
        <div
          v-if="inSettings && settings.companion && !floating && !collapsed"
          class="meadow"
          ref="dock"
          aria-hidden="true"
        ></div>
        <button
          class="nav-item about"
          title="关于应用"
          aria-label="关于应用"
          :aria-current="page === 'about' ? 'page' : undefined"
          @click="openApp('@about')"
        >
          <Info :size="18" /><span>关于应用</span><small>v{{ version }}</small>
        </button>
        <div class="account" v-if="withAdmin">
          <button
            v-if="!account"
            class="sign-in"
            title="点击登录"
            aria-label="点击登录"
            @click="openApp('@login')"
          >
            <i><UserRound :size="18" /></i><span>未登录<small>点击登录</small></span>
          </button>
          <template v-else>
            <i :title="account + ' · ' + role"
              ><img v-if="avatar" :src="avatar" alt="" /><template v-else>{{
                (displayName || account)[0].toUpperCase()
              }}</template></i
            >
            <span :title="account"
              >{{ displayName || account }}<small>{{ role }}</small></span
            >
            <button aria-label="退出登录" title="退出登录" :disabled="signingOut" @click="logout">
              <LogOut :size="16" />
            </button>
          </template>
        </div>
      </aside>
      <Workbench
        v-if="active === '@home'"
        :key="'workbench:' + account"
        :apps="launchers"
        :name="appName"
        v-model:mode="settings.mode"
        v-model:large="settings.large"
        v-model:companion="settings.companion"
        :compact="settings.compact"
        @select="openApp"
        @refresh="syncAccess"
      />
      <ElephantCompanion
        v-if="inSettings && dock && settings.companion && !floating && !collapsed"
        ref="pet"
        :dock="dock"
        v-model:walking="settings.walking"
        @close="settings.companion = false"
      />
      <div v-if="inSettings" class="workspace">
        <h1 class="sr-only">{{ current.name }}</h1>
        <main :key="page" :class="{ compact: settings.compact }">
          <template v-if="page === 'settings'">
            <div class="settings-layout">
              <div>
                <section aria-labelledby="appearance">
                  <h2 id="appearance">外观</h2>
                  <div class="settings-card">
                    <div class="mode-options" role="group" aria-label="外观模式">
                      <button
                        v-for="mode in modes"
                        :key="mode.key"
                        :aria-pressed="settings.mode === mode.key"
                        @click="settings.mode = mode.key"
                      >
                        <span :class="['mini-window', mode.key]" aria-hidden="true">
                          <span class="mini-nav"><i /><i /><i /></span
                          ><span class="mini-main"><i /><i /><i /></span>
                          <span v-if="settings.mode === mode.key" class="selected"
                            ><Check :size="13" :stroke-width="3"
                          /></span>
                        </span>
                        <span class="mode-title"
                          ><component :is="icons[mode.key]" :size="16" />{{ mode.label }}</span
                        >
                      </button>
                    </div>
                    <div class="setting-row">
                      <b>主题色</b>
                      <div role="group" aria-label="主题色" class="colors">
                        <button
                          v-for="color in new Set(palette)"
                          :key="color"
                          :style="{ background: color }"
                          :aria-label="color"
                          :aria-pressed="color === settings.accent"
                          @click="settings.accent = color"
                        >
                          <Check v-if="color === settings.accent" :size="15" :stroke-width="3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
                <section aria-labelledby="display">
                  <h2 id="display">界面显示</h2>
                  <div class="settings-card">
                    <div class="setting-row" v-for="option in options" :key="option.key">
                      <component :is="option.icon" :size="18" />
                      <div class="setting-copy">
                        <b>{{ option.label }}</b>
                        <p v-if="settings.hints">{{ option.hint }}</p>
                      </div>
                      <Switch v-model:checked="settings[option.key]" :aria-label="option.label" />
                    </div>
                  </div>
                </section>
                <section aria-labelledby="websites">
                  <h2 id="websites">网址应用</h2>
                  <div class="settings-card">
                    <div class="setting-row">
                      <Globe :size="18" />
                      <div class="setting-copy">
                        <b>默认打开方式</b>
                        <p v-if="settings.hints">
                          {{
                            settings.siteBrowser === 'external'
                              ? '使用系统默认浏览器打开网站'
                              : '在当前窗口内打开网站'
                          }}
                        </p>
                      </div>
                      <div class="placement" role="group" aria-label="网址应用打开方式">
                        <button
                          :aria-pressed="settings.siteBrowser === 'external'"
                          @click="settings.siteBrowser = 'external'"
                        >
                          外部浏览器
                        </button>
                        <button
                          :aria-pressed="settings.siteBrowser === 'internal'"
                          @click="settings.siteBrowser = 'internal'"
                        >
                          内置浏览器
                        </button>
                      </div>
                    </div>
                    <SiteImport v-if="account" :key="account" :apps="launchers" />
                  </div>
                </section>
              </div>
              <div class="preview-column">
                <section class="preview" aria-labelledby="preview-title">
                  <h2 id="preview-title">实时预览</h2>
                  <div class="landscape">
                    <div class="sample-window">
                      <div class="sample-title"><Logo />{{ appName }}<i /></div>
                      <div class="setting-row">
                        <component :is="dark ? Moon : Sun" :size="18" />
                        <div class="setting-copy">
                          <b>{{ dark ? '深色' : '浅色' }}外观</b>
                          <p v-if="settings.hints">
                            {{ settings.mode === 'system' ? '随系统切换' : '手动选择' }}
                          </p>
                        </div>
                        <span class="sample-swatch" :style="{ '--swatch': settings.accent }">{{
                          settings.accent.toUpperCase()
                        }}</span>
                      </div>
                      <div class="setting-row">
                        <Type :size="18" />
                        <div class="setting-copy">
                          <b>{{ settings.large ? '大号' : '标准' }}文字</b>
                          <p v-if="settings.hints">
                            {{ settings.compact ? '紧凑间距' : '标准间距' }}
                          </p>
                        </div>
                        <span>{{ settings.large ? 16 : 14 }} px</span>
                      </div>
                    </div>
                  </div>
                </section>
                <button
                  v-if="brand.features.assistant"
                  class="settings-card assistant-link"
                  @click="openApp('@assistant')"
                >
                  <img :src="happy" alt="" />
                  <span class="setting-copy">
                    <b>{{ assistantName }}</b>
                    <span v-if="settings.hints">{{
                      native ? '设置显示位置、散步和提醒' : '设置侧栏显示、散步和提醒'
                    }}</span>
                  </span>
                  <span>{{ placement }}</span><ChevronRight :size="17" />
                </button>
              </div>
            </div>
          </template>
          <div v-else class="info-layout">
            <div class="landscape masthead">
              <template v-if="page === 'assistant'">
                <img class="mascot" :src="happy" alt="" />
                <h2>{{ brand.mascotName }}</h2>
                <p>{{ !settings.companion ? '已隐藏' : floating ? '桌面模式' : '侧栏模式' }}</p>
              </template>
              <template v-else>
                <Logo />
                <h2>{{ appName }}</h2>
              </template>
            </div>
            <section v-if="page === 'assistant'">
              <h2>助手偏好</h2>
              <div v-if="petError" role="alert">
                无法连接桌面小象 <Button @click="configure(true)">重试</Button>
              </div>
              <section class="settings-card">
                <div v-if="native" class="setting-row">
                  <Monitor :size="18" />
                  <div class="setting-copy">
                    <b>显示位置</b>
                    <p v-if="settings.hints">
                      {{
                        floating ? '关闭主窗口后继续运行，可从托盘退出' : '在应用侧栏或系统桌面显示'
                      }}
                    </p>
                  </div>
                  <div class="placement">
                    <button :aria-pressed="floating" @click="placePet(true)">桌面</button>
                    <button
                      :aria-pressed="settings.companion && !floating"
                      @click="placePet(false)"
                    >
                      侧栏
                    </button>
                    <button :aria-pressed="!settings.companion" @click="settings.companion = false">
                      隐藏
                    </button>
                  </div>
                </div>
                <div v-else class="setting-row">
                  <Eye :size="18" />
                  <div class="setting-copy">
                    <b>显示小象</b>
                    <p v-if="settings.hints">侧栏展开时显示小象</p>
                  </div>
                  <Switch aria-label="显示小象" v-model:checked="settings.companion" />
                </div>
                <div v-if="floating" class="setting-row">
                  <Eye :size="18" />
                  <div class="setting-copy">
                    <b>始终置顶</b>
                    <p v-if="settings.hints">显示在其他普通窗口上方</p>
                  </div>
                  <Button @click="configure(true)">移回主屏幕</Button>
                  <Switch aria-label="始终置顶" v-model:checked="settings.pinned" />
                </div>
                <div class="setting-row">
                  <Footprints :size="18" />
                  <div class="setting-copy">
                    <b>自动散步</b>
                    <p v-if="settings.hints">系统减少动态效果时保持静止</p>
                  </div>
                  <Switch
                    aria-label="自动散步"
                    :disabled="!settings.companion"
                    v-model:checked="settings.walking"
                  />
                </div>
                <div class="setting-row">
                  <Bell :size="18" />
                  <div class="setting-copy">
                    <b>消息气泡</b>
                    <p v-if="settings.hints">
                      {{ floating ? '右键小象打开快捷菜单' : '在侧栏预览提醒效果' }}
                    </p>
                  </div>
                  <Button :disabled="!settings.companion" @click="preview">预览提醒</Button>
                </div>
              </section>
            </section>
            <section v-else>
              <h2>应用信息</h2>
              <div class="settings-card">
                <div class="setting-row">
                  <Info :size="18" /><b class="setting-copy">版本 {{ version }}</b>
                  <CopyButton :text="version" />
                </div>
                <div class="setting-row">
                  <Monitor :size="18" /><b class="setting-copy">运行环境</b>
                  <span>{{ native ? '桌面应用' : '浏览器预览' }}</span>
                </div>
                <button class="setting-row" @click="openApp('@settings')">
                  <Palette :size="18" /><b class="setting-copy">外观与显示</b>
                  <span>{{ dark ? '深色' : '浅色' }}</span><ChevronRight :size="17" />
                </button>
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
    <Modal
      v-model:open="confirmReset"
      title="恢复默认设置"
      ok-text="确认恢复"
      size="confirm"
      @ok="reset"
    >
      将重置外观、界面显示和助手偏好，网址应用将改用外部浏览器打开。已添加的应用会保留。
    </Modal>
  </AppProvider>
</template>
