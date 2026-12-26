<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { Button, Input, Toast, ImageCrop } from '@kit/ui'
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
} from '@lucide/vue'
import { avatar, identity } from './access'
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
const emit = defineEmits<{ changed: [] }>()
const fields = ['当前密码', '新密码', '确认新密码']
const values = reactive(['', '', ''])
const loading = ref(false),
  error = ref('')
async function save() {
  if (loading.value) return
  const [currentPassword, newPassword, confirm] = values
  if (!currentPassword || !newPassword.trim() || newPassword.length < 6)
    return (error.value = t('新密码需为 6 至 256 个字符'))
  if (currentPassword === newPassword) return (error.value = t('新密码不能与当前密码相同'))
  if (newPassword !== confirm) return (error.value = t('两次输入的新密码不一致'))
  loading.value = true
  error.value = ''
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
        <span>{{ t(identity?.role ?? '') }}</span>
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
        <input type="hidden" autocomplete="username" :value="identity?.name" />
        <h2><KeyRound :size="16" />{{ t('修改密码') }}</h2>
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
        <small>{{ t('修改后，所有设备都需要重新登录。') }}</small>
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
      <section class="devices">
        <h2>
          <ShieldCheck :size="18" />{{ t('登录会话') }}
          <em v-if="sessions.length">{{ sessions.length }}</em>
        </h2>
        <p v-if="busy" role="status">{{ t('加载中') }}…</p>
        <p v-else-if="failed" role="alert">
          {{ t('会话加载失败') }} <Button type="link" @click="load">{{ t('重新加载') }}</Button>
        </p>
        <p v-else-if="!sessions.length">{{ t('暂无会话') }}</p>
        <div class="session" v-for="row in sessions" :key="row.id">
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
      </section>
    </div>
  </section>
</template>
<style scoped>
.personal {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  min-height: 100%;
  color: var(--ink);
}
.account,
h2,
footer,
.session {
  display: flex;
  align-items: center;
  gap: 12px;
}
.account {
  padding: 22px 28px;
  border-bottom: 1px solid var(--line);
  background: linear-gradient(110deg, var(--accent-bg), var(--surface) 75%);
}
.editor-head {
  display: flex;
  align-items: center;
  margin-bottom: 18px;
}
.editor-head h2 {
  margin: 0 auto 0 0;
}
.avatar-editor {
  min-width: 0;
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
  width: 56px;
  height: 56px;
  font-size: 24px;
  text-transform: uppercase;
  box-shadow: 0 0 0 4px var(--surface);
}
h1 {
  font-size: 21px;
  font-weight: 650;
  margin: 0 0 3px;
}
.account span,
small,
p {
  color: var(--muted);
  font-size: 13px;
}
.columns {
  display: grid;
  grid-template-columns: minmax(330px, 1fr) minmax(335px, 1fr);
  padding: 26px 28px;
  gap: clamp(28px, 4vw, 66px);
  max-width: 1200px;
}
h2 {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 18px;
  gap: 8px;
}
h2 svg,
i,
em {
  color: var(--primary);
}
label {
  display: grid;
  gap: 7px;
  margin-bottom: 16px;
}
label :deep(.ant-input-affix-wrapper) {
  min-height: 38px;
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
footer {
  margin-top: 20px;
  justify-content: flex-start;
}
footer :last-child {
  order: -1;
}
p[role='alert'] {
  color: var(--bad);
}
.devices {
  border-left: 1px solid var(--line);
  padding-left: clamp(24px, 3vw, 44px);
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
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
  gap: 10px;
}
.session:first-of-type {
  padding-top: 0;
}
.session div {
  flex: 1;
}
.session span {
  color: var(--good);
  background: color-mix(in srgb, var(--good) 9%, transparent);
  border-radius: 6px;
}
small {
  display: block;
  margin-top: 4px;
}
.personal {
  container-type: inline-size;
}
@container (max-width:760px) {
  .columns {
    grid-template-columns: 1fr;
    padding: 18px;
    gap: 22px;
  }
  .account {
    padding: 18px;
  }
  .devices {
    padding: 20px 0 0;
    border-left: none;
    border-top: 1px solid var(--line);
  }
  .session {
    flex-wrap: wrap;
  }
  small {
    font-size: 12px;
  }
}
</style>
