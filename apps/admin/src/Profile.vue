<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { Button, Input, Toast, ImageCrop, Switch } from '@kit/ui'
import {
  Camera,
  KeyRound,
  Monitor,
  Smartphone,
  ShieldCheck,
  Globe,
  Eye,
  EyeOff,
  LockKeyhole,
  RefreshCw,
  SlidersHorizontal,
  ChevronRight,
  Info,
  BadgeCheck,
} from '@lucide/vue'
import { avatar, identity } from './access'
import { usePreferences } from './preferences'
import { api } from './server'
import { t, english } from './locale'
const portrait = ref<HTMLButtonElement>()
function cancelAvatar() {
  if (savingAvatar.value) return
  editing.value = false
  portrait.value?.focus({ preventScroll: true })
}
const editing = ref(false),
  savingAvatar = ref(false)
async function updateAvatar(file?: File) {
  if (savingAvatar.value) return
  const owner = identity.value
  savingAvatar.value = true
  try {
    const png = file
      ? await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(file)
        })
      : ''
    if (owner !== identity.value) return
    await api('auth/avatar', file ? 'PUT' : 'DELETE', file ? { png } : undefined)
    if (owner !== identity.value) return
    avatar.value = png ? 'data:image/png;base64,' + png : ''
    editing.value = false
    portrait.value?.focus({ preventScroll: true })
    Toast.success(t('头像已更新'))
  } catch {
    Toast.error(t('头像保存失败，请重试'))
  } finally {
    savingAvatar.value = false
  }
}
type Session = { id: string; client: string; expires: number }
const clients: Record<string, string> = {
  admin: '管理后台',
  app: '移动端',
  desktop: '桌面端',
  weixin: '微信小程序',
  website: '网站',
}
const sessions = ref<Session[]>([]),
  current = ref(''),
  busy = ref(false),
  failed = ref(false),
  revoking = ref(''),
  shown = reactive([false, false, false])
async function load() {
  busy.value = true
  failed.value = false
  try {
    const [me, list] = await Promise.all([
      api<{ session: string }>('auth/me'),
      api<Session[]>('auth/sessions'),
    ])
    current.value = me.session
    sessions.value = list.sort((a, b) => Number(b.id === me.session) - Number(a.id === me.session))
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
onMounted(load)
async function revoke(id: string) {
  if (revoking.value || id === current.value) return
  revoking.value = id
  try {
    await api('auth/sessions/' + encodeURIComponent(id), 'DELETE')
    sessions.value = sessions.value.filter((row) => row.id !== id)
    Toast.success(t('已退出该设备'))
  } catch {
    Toast.error(t('服务请求失败，请稍后重试'))
  } finally {
    revoking.value = ''
  }
}
function clear() {
  values.fill('')
  shown.fill(false)
  error.value = ''
}
const emit = defineEmits<{ changed: []; settings: [] }>()
const prefs = usePreferences()
const options = { tabs: '显示标签栏', animation: '页面动效', watermark: '页面水印' }
const fields = ['当前密码', '新密码', '确认新密码']
const values = reactive(['', '', ''])
const loading = ref(false),
  error = ref('')
async function save() {
  if (loading.value) return
  const [currentPassword, newPassword, confirm] = values
  error.value = ''
  if (!currentPassword) error.value = t('请输入当前密码')
  else if (!newPassword.trim() || newPassword.length < 6 || newPassword.length > 256)
    error.value = t('新密码需为 6 至 256 个字符')
  else if (currentPassword === newPassword) error.value = t('新密码不能与当前密码相同')
  else if (newPassword !== confirm) error.value = t('两次输入的新密码不一致')
  if (error.value) return
  loading.value = true
  try {
    await api('auth/password', 'POST', { currentPassword, newPassword })
    Toast.success(t('密码已修改，请重新登录'))
    emit('changed')
  } catch (e) {
    error.value = e instanceof Error ? t(e.message) : t('修改失败')
  } finally {
    loading.value = false
  }
}
</script>
<template>
  <section class="personal">
    <div class="account">
      <button
        ref="portrait"
        class="portrait"
        :disabled="savingAvatar"
        :aria-expanded="editing"
        aria-controls="avatar-editor"
        :aria-label="t('更换头像')"
        @click="editing = !editing"
      >
        <img v-if="avatar" :src="avatar" alt="" /><template v-else>{{ identity?.name[0] }}</template
        ><Camera :size="22" />
      </button>
      <div>
        <h1>{{ identity?.name }}</h1>
        <small v-if="identity?.account && identity.account !== identity.name"
          >@{{ identity.account }}</small
        >
        <span><BadgeCheck :size="16" />{{ t(identity?.role ?? '') }}</span>
      </div>
      <div class="security-art" aria-hidden="true">
        <ShieldCheck :size="108" :stroke-width="1.2" />
        <LockKeyhole :size="36" />
        <KeyRound :size="44" />
      </div>
    </div>
    <div class="columns">
      <section
        id="avatar-editor"
        v-show="editing"
        class="avatar-editor"
        :aria-label="t('更换头像')"
        :aria-busy="savingAvatar"
        @keydown.esc.stop="cancelAvatar"
      >
        <div class="editor-head">
          <h2><Camera :size="17" />{{ t('更换头像') }}</h2>
          <Button v-if="avatar" type="link" :disabled="savingAvatar" @click="updateAvatar()">{{
            t('恢复默认头像')
          }}</Button>
          <Button type="text" :disabled="savingAvatar" @click="cancelAvatar">{{
            t('取消')
          }}</Button>
        </div>
        <ImageCrop
          v-if="editing"
          avatar-mode
          :size="256"
          :disabled="savingAvatar"
          :confirm-text="t('保存头像')"
          @crop="updateAvatar"
        />
        <p v-if="savingAvatar" role="status">{{ t('正在保存头像') }}</p>
      </section>
      <form v-show="!editing" @submit.prevent="save" @input="error = ''">
        <input type="hidden" autocomplete="username" :value="identity?.account || identity?.name" />
        <h2><KeyRound :size="19" />{{ t('修改密码') }}</h2>
        <label v-for="(field, i) in fields" :key="field"
          >{{ t(field) }}
          <Input
            v-model:value="values[i]"
            :type="shown[i] ? 'text' : 'password'"
            :aria-label="t(field)"
            :autocomplete="i ? 'new-password' : 'current-password'"
            :maxlength="256"
            :disabled="loading"
            required
            :placeholder="i === 1 ? t('6 至 256 个字符') : undefined"
            ><template #prefix><LockKeyhole :size="15" /></template
            ><template #suffix
              ><button
                type="button"
                :aria-label="t(shown[i] ? '隐藏密码' : '显示密码')"
                @click="shown[i] = !shown[i]"
              >
                <component :is="shown[i] ? EyeOff : Eye" :size="16" /></button></template
          ></Input>
        </label>
        <p role="alert" v-if="error">{{ error }}</p>
        <small class="notice"><Info :size="15" />{{ t('修改后，所有设备都需要重新登录。') }}</small>
        <footer>
          <Button :disabled="loading" @click="clear">{{ t('清空') }}</Button><Button
            type="primary"
            html-type="submit"
            :loading="loading"
            :disabled="values.some((v) => !v)"
            >{{ t('保存密码') }}</Button
          >
        </footer>
      </form>
      <div class="details">
        <section class="devices" :aria-busy="busy">
          <h2>
            <ShieldCheck :size="18" />{{ t('登录会话') }}
            <em v-if="!failed && sessions.length">{{ sessions.length }}</em>
            <button
              class="refresh"
              :disabled="busy || !!revoking"
              :aria-label="t('刷新会话')"
              :title="t('刷新会话')"
              @click="load"
            >
              <RefreshCw :size="16" />
            </button>
          </h2>
          <p v-if="busy" role="status">{{ t('加载中') }}…</p>
          <p v-else-if="failed" role="alert">
            {{ t('会话加载失败') }} <Button type="link" @click="load">{{ t('重新加载') }}</Button>
          </p>
          <p v-else-if="!sessions.length">{{ t('暂无会话') }}</p>
          <template v-else>
            <div
              class="session"
              :class="{ current: row.id === current }"
              v-for="row in sessions"
              :key="row.id"
            >
              <i
                ><component
                  :is="
                    ['app', 'weixin'].includes(row.client)
                      ? Smartphone
                      : row.client === 'website'
                        ? Globe
                        : Monitor
                  "
                  :size="19"
              /></i>
              <div>
                <strong>{{ t(clients[row.client] ?? row.client) }}</strong>
                <small
                  >{{ t('到期') }} ·
                  {{
                    new Date(row.expires).toLocaleString(english ? 'en-US' : 'zh-CN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  }}</small
                >
              </div>
              <span v-if="row.id === current">{{ t('当前会话') }}</span>
              <Button
                v-else
                type="link"
                size="small"
                :loading="revoking === row.id"
                :disabled="!!revoking && revoking !== row.id"
                @click="revoke(row.id)"
                >{{ t('退出设备') }}</Button
              >
            </div>
            <p>{{ t('如有不认识的设备，请退出该设备并修改密码。') }}</p>
          </template>
        </section>
        <section class="preferences">
          <h2>
            <SlidersHorizontal :size="18" />{{ t('偏好设置') }}
            <button @click="emit('settings')">
              {{ t('更多设置') }}<ChevronRight :size="15" />
            </button>
          </h2>
          <div v-for="(name, key) in options" :key="key" class="option">
            {{ t(name) }}<Switch v-model:checked="prefs[key]" :aria-label="t(name)" />
          </div>
        </section>
      </div>
    </div>
  </section>
</template>
<style scoped>
.personal {
  container-type: inline-size;
  max-width: 1360px;
  margin: clamp(0px, 2vw - 18px, 24px) auto;
  color: var(--ink);
}
.account,
.columns > form,
.avatar-editor,
.details > section {
  padding: clamp(18px, 2.4cqw, 32px);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  min-width: 0;
}
.account,
.account span,
.option,
h2,
h2 button,
footer,
.session {
  display: flex;
  align-items: center;
  gap: 12px;
}
.account {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding-inline: clamp(22px, 3cqw, 42px);
  gap: 22px;
  min-height: clamp(112px, 13cqw, 166px);
  background: linear-gradient(
    112deg,
    var(--surface) 16%,
    var(--accent-bg) 75%,
    color-mix(in srgb, var(--primary) 19%, var(--surface))
  );
}
.account span {
  gap: 6px;
}
.account > div:first-of-type {
  max-width: 48%;
}
.account span svg {
  color: var(--primary);
}
.security-art {
  position: absolute;
  right: 13%;
  z-index: -1;
  width: 252px;
  height: 206px;
  display: grid;
  place-items: center;
  color: var(--primary);
  transform: rotate(-12deg);
}
.security-art::before,
.security-art::after {
  content: '';
  position: absolute;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  background: color-mix(in srgb, currentColor 5%, transparent);
  inset: 0 -35%;
  z-index: -1;
}
.security-art::after {
  inset: 26px 0;
}
.security-art svg {
  position: absolute;
  filter: drop-shadow(0 8px 10px color-mix(in srgb, var(--primary) 20%, transparent));
}
.security-art svg:first-child {
  fill: var(--primary);
  color: white;
  transform: rotate(22deg);
}
.security-art svg:not(:first-child) {
  padding: 8px;
  background: var(--surface);
  border-radius: 30%;
}
.security-art svg:nth-child(2) {
  left: 0;
  top: 48px;
}
.security-art svg:last-child {
  right: 0;
  bottom: 40px;
  transform: rotate(28deg);
}
.editor-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-bottom: 18px;
}
.editor-head h2 {
  margin: 0 auto 0 0;
}
.editor-head :deep(button) {
  padding-inline: 7px;
}
.portrait,
i {
  display: grid;
  place-items: center;
  flex: none;
}
.portrait img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
}
.portrait svg {
  position: absolute;
  bottom: -2px;
  right: -3px;
  border: 2px solid var(--surface);
  background: var(--primary);
  padding: 3px;
  border-radius: 50%;
  box-sizing: border-box;
}
.portrait:hover {
  filter: brightness(1.1);
}
.portrait:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 4px;
}
.portrait {
  position: relative;
  font-weight: 600;
  background: linear-gradient(
    140deg,
    var(--primary),
    color-mix(in srgb, var(--primary) 72%, black)
  );
  color: white;
  border-radius: 50%;
  width: clamp(56px, 6cqw, 80px);
  aspect-ratio: 1;
  font-size: clamp(24px, 2.6cqw, 34px);
  text-transform: uppercase;
  box-shadow: 0 0 0 4px var(--surface);
}
h1 {
  overflow-wrap: anywhere;
  font-size: clamp(21px, 2.1cqw, 28px);
  font-weight: 650;
  margin: 0 0 3px;
}
.account span,
small,
p {
  color: var(--muted);
  font-size: 13px;
}
.columns,
.details {
  display: grid;
  gap: clamp(12px, 1.6cqw, 22px);
  min-width: 0;
  align-content: start;
}
.columns {
  grid-template-columns: 1.08fr 1fr;
  margin-top: clamp(12px, 1.6cqw, 22px);
  align-items: start;
}
.details {
  align-self: stretch;
  grid-template-rows: 1fr auto;
}
form h2 {
  margin-bottom: 24px;
}
h2 {
  font-size: 17px;
  font-weight: 600;
  margin: 0 0 18px;
  gap: 8px;
}
h2 > svg,
i,
em {
  color: var(--primary);
}
label {
  display: grid;
  gap: 8px;
  margin-bottom: 20px;
}
label :deep(.ant-input-affix-wrapper) {
  min-height: 42px;
}
label button,
label :deep(.ant-input-prefix) {
  color: var(--muted);
  display: flex;
}
label button:hover {
  color: var(--primary);
}
label :deep(.ant-input-prefix) {
  margin-right: 9px;
}
.notice {
  display: flex;
  align-items: center;
  gap: 7px;
  background: var(--hover);
  padding: 11px 12px;
  border-radius: 8px;
}
footer {
  margin-top: 24px;
}
footer :last-child {
  order: -1;
}
p[role='alert'] {
  color: var(--bad);
}
h2 button {
  margin-left: auto;
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
  gap: 3px;
  padding: 5px;
  border-radius: 6px;
}
h2 button:enabled:hover {
  color: var(--primary);
  background: var(--accent-bg);
}
.option {
  justify-content: space-between;
  padding-block: 12px;
}
.option + .option,
.session:not(.current) + .session {
  border-top: 1px solid var(--line);
}
.option:last-child {
  padding-bottom: 0;
}
i,
em {
  background: var(--accent-bg);
  border-radius: 9px;
  font-style: normal;
}
i {
  width: 38px;
  height: 38px;
}
em,
.session span {
  font-size: 12px;
  padding: 3px 8px;
}
.session {
  padding: 16px 0;
}
.session.current {
  background: var(--hover);
  border-radius: 9px;
  padding: 14px;
  margin-bottom: 14px;
}
.session div {
  flex: 1;
  overflow-wrap: anywhere;
}
.session > span {
  color: var(--good);
  background: color-mix(in srgb, var(--good) 9%, transparent);
  border-radius: 6px;
}
.session small {
  display: block;
  margin-top: 4px;
}
@container (max-width: 880px) {
  .security-art {
    transform: scale(0.8) rotate(-12deg);
    right: 5%;
  }
}
@container (max-width:760px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .session {
    flex-wrap: wrap;
  }
  small {
    font-size: 12px;
  }
}
@container (max-width: 570px) {
  .account > div:first-of-type {
    max-width: none;
  }
  .security-art {
    display: none;
  }
}
</style>
