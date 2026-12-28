<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Globe, RotateCcw, Upload } from '@lucide/vue'
import { palette } from '@kit/design'
import { Button, Modal } from '@kit/ui'
import { sites, saveSites, website, readIcon, fetchSiteIcon } from './sites'
import { account } from './session'
import type { DesktopApp } from './catalog'

const props = defineProps<{ apps: DesktopApp[] }>()
const emit = defineEmits<{ saved: [created: boolean] }>()
const visible = ref(false)
const editing = ref('')
const url = ref('')
const name = ref('')
const color = ref(palette[0])
const error = ref('')
const removing = ref(false)
const selected = computed(() => sites.value.find((site) => site.id === editing.value))
const iconData = ref<string>()
const websiteIcon = ref(false)
const fetching = ref(false)
const iconHint = ref('')
let attempted = false
let pending: Promise<string | undefined> | undefined
const fileInput = ref<HTMLInputElement>()
const processing = ref(false)
const saving = ref(false)
let opened: typeof sites.value
let version = 0
const address = computed(() => website(url.value))
const suggestion = computed(() => address.value?.hostname.replace(/^www\./, '').slice(0, 60) || '')
watch(suggestion, (next, previous) => {
  if (!name.value || (!editing.value && name.value === previous)) name.value = next
})
watch([name, url], () => (error.value = ''))
function stopLookup() {
  fetching.value = false
  pending = undefined
  iconHint.value = ''
}
watch(
  () => address.value?.origin,
  () => {
    stopLookup()
    attempted = false
    if (websiteIcon.value) iconData.value = undefined
    websiteIcon.value = false
  },
  { flush: 'sync' },
)
function lookup(force = false) {
  const origin = address.value?.origin
  if (!origin || fetching.value || processing.value || (!force && (attempted || iconData.value)))
    return
  attempted = true
  fetching.value = true
  iconHint.value = ''
  const request = fetchSiteIcon(origin).catch(() => undefined)
  pending = request
  void request.then((data) => {
    if (pending !== request) return
    stopLookup()
    if (data) {
      iconData.value = data
      websiteIcon.value = true
      error.value = ''
    } else iconHint.value = '未获取到网站图标，可手动上传'
  })
}
function onInput(event: Event) {
  if ((event as InputEvent).inputType === 'insertFromPaste') lookup()
}
function show(id?: string, deleteNow = false) {
  opened = sites.value
  const site = sites.value.find((item) => item.id === id)
  if (id && !site) return
  version++
  processing.value = false
  editing.value = site?.id || ''
  url.value = site?.url || ''
  stopLookup()
  attempted = !!site
  iconData.value = site?.iconData
  websiteIcon.value = !!site?.websiteIcon
  name.value = site?.name || ''
  color.value = site?.color || palette[0]
  error.value = ''
  removing.value = deleteNow
  visible.value = true
}
function resetIcon() {
  stopLookup()
  attempted = true
  websiteIcon.value = false
  iconData.value = undefined
  error.value = ''
}
async function pickIcon() {
  const input = fileInput.value
  const file = input?.files?.[0]
  if (!input || !file) return
  stopLookup()
  attempted = true
  input.value = ''
  const token = ++version
  error.value = ''
  processing.value = true
  try {
    const data = await readIcon(file)
    if (token === version) {
      iconData.value = data
      websiteIcon.value = false
    }
  } catch (e) {
    if (token === version) error.value = e instanceof Error ? e.message : '无法读取图标'
  } finally {
    if (token === version) processing.value = false
  }
}
async function save() {
  if (processing.value || saving.value) return
  if (
    opened !== sites.value &&
    editing.value &&
    opened.find((s) => s.id === editing.value) !== selected.value
  ) {
    error.value = '应用已更新，请重新打开编辑窗口'
    return
  }
  const title = name.value.trim()
  if (!removing.value) {
    if (!address.value) {
      error.value = '请输入有效的 HTTP 或 HTTPS 网址，网址中不能包含账号密码'
      return
    }
    if (!title) {
      error.value = '请输入应用名称'
      return
    }
    if (
      props.apps.some(
        (app) => app.id !== editing.value && app.name.toLowerCase() === title.toLowerCase(),
      ) ||
      ['工作台', '主应用'].includes(title)
    ) {
      error.value = '这个名称已在使用，请换一个名称'
      return
    }
    if (sites.value.some((site) => site.id !== editing.value && site.url === address.value?.href)) {
      error.value = '该网址已添加，请直接编辑已有应用'
      return
    }
  }
  const token = version
  saving.value = true
  try {
    if (removing.value) await saveSites(sites.value.filter((site) => site.id !== editing.value))
    else {
      lookup()
      const item = {
        id: editing.value || 'site:' + crypto.randomUUID(),
        name: title,
        color: color.value,
        iconData: iconData.value,
        websiteIcon: websiteIcon.value,
        url: address.value!.href,
      }
      const lookupResult = pending
      await saveSites(
        editing.value
          ? sites.value.map((site) => (site.id === editing.value ? item : site))
          : [item, ...sites.value],
      )
      // Saving is immediate. A late result may update only this exact saved revision.
      void lookupResult?.then(async (data) => {
        if (!data || !sites.value.includes(item)) return
        try {
          await saveSites(
            sites.value.map((site) =>
              site === item ? { ...item, iconData: data, websiteIcon: true } : site,
            ),
          )
        } catch {
          // The shortcut is already saved and remains usable without a cached icon.
        }
      })
    }
    if (token !== version) return
    visible.value = false
    if (!removing.value) emit('saved', !editing.value)
  } catch (e) {
    error.value = account.value
      ? e instanceof Error
        ? e.message
        : '账号同步失败'
      : '保存失败，请检查本机存储空间'
  } finally {
    saving.value = false
  }
}
defineExpose({ show, visible })
</script>
<template>
  <Modal
    v-model:open="visible"
    :title="removing ? '删除应用' : editing ? '编辑应用' : '添加应用'"
    :size="removing ? 'confirm' : 'form'"
  >
    <p v-if="removing" class="confirm">
      确定从{{ account ? '当前账号及其同步设备' : '本机' }}删除「{{ selected?.name }}」（{{
        website(selected?.url || '')?.host
      }}）？网站上的数据会保留。
    </p>
    <form v-else id="site-form" @submit.prevent="save">
      <label
        >网站链接<input
          v-model="url"
          @input="onInput"
          @change="lookup()"
          placeholder="粘贴网址，例如 https://example.com"
          autocomplete="off"
          spellcheck="false"
      /></label>
      <label
        >应用名称<input
          v-model="name"
          placeholder="输入你喜欢的名称"
          maxlength="60"
          autocomplete="off"
      /></label>
      <div class="icon-row">
        <img v-if="iconData" :src="iconData" alt="应用图标预览" />
        <b v-else :style="{ background: color }">{{
          (Array.from(name.trim())[0] || 'A').toUpperCase()
        }}</b>
        <div class="icon-options">
          <input
            ref="fileInput"
            type="file"
            hidden
            accept="image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon,.ico"
            aria-label="选择应用图标"
            @change="pickIcon"
          />
          <div class="icon-actions" role="group" aria-label="应用图标">
            <button type="button" :disabled="processing" @click="fileInput?.click()">
              <Upload :size="15" />{{ processing ? '处理中…' : iconData ? '更换图标' : '上传图标' }}
            </button>
            <button
              type="button"
              :title="websiteIcon ? '刷新网站图标' : '获取网站图标'"
              :disabled="!address || fetching || processing"
              @click="lookup(true)"
            >
              <Globe :size="15" />{{ fetching ? '获取中…' : websiteIcon ? '刷新图标' : '获取图标' }}
            </button>
            <button
              type="button"
              title="恢复默认图标"
              :disabled="!iconData || processing"
              @click="resetIcon"
            >
              <RotateCcw :size="15" />恢复默认
            </button>
          </div>
          <p aria-live="polite">
            {{
              iconHint ||
              (websiteIcon ? '来自 ' + address?.host : 'PNG、JPEG、WebP 或 ICO，最大 10 MB')
            }}
          </p>
        </div>
      </div>
      <div v-if="!iconData" class="swatches" role="group" aria-label="图标颜色">
        <button
          v-for="tone in new Set(palette)"
          :key="tone"
          type="button"
          :aria-label="'图标颜色 ' + tone"
          :style="{ background: tone }"
          :aria-pressed="tone === color"
          @click="color = tone"
        >
          <Check v-if="tone === color" :size="15" />
        </button>
      </div>
      <p>
        {{
          account ? '网址和图标将同步到当前账号。' : '网址和图标仅保存在本机。'
        }}请勿粘贴含登录凭证的链接。
      </p>
    </form>
    <div role="alert" v-if="error">{{ error }}</div>
    <template #footer>
      <div class="actions">
        <Button :disabled="saving" @click="visible = false">取消</Button>
        <Button v-if="removing" type="primary" danger :loading="saving" @click="save"
          >确认删除</Button
        >
        <Button
          v-else
          type="primary"
          :loading="saving"
          :disabled="processing"
          html-type="submit"
          form="site-form"
          >{{ editing ? '保存修改' : '添加' }}</Button
        >
      </div>
    </template>
  </Modal>
</template>
<style scoped>
form,
label {
  display: grid;
  gap: 7px;
  text-align: left;
}
form {
  gap: 16px;
  padding-top: 10px;
}
input {
  width: 100%;
  color: var(--ink);
  background: var(--surface);
  padding: 8px 11px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
input:focus {
  outline: 1px solid var(--primary);
}
.swatches,
.actions,
.icon-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.swatches button,
.icon-row b {
  display: grid;
  place-items: center;
  border-radius: 50%;
  width: 23px;
  height: 23px;
  color: white;
}
.icon-row img,
.icon-row b {
  flex: none;
  width: 46px;
  height: 46px;
  border-radius: 11px;
  font-size: 18px;
}
.icon-options {
  flex: 1;
  min-width: 0;
}
.icon-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.icon-actions button {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: 7px;
  font-size: 0.94em;
  color: var(--ink);
  background: var(--surface);
}
.icon-actions button:is(:enabled:hover, :focus-visible) {
  color: var(--accent-ink);
  background: var(--wash);
  border-color: var(--primary);
}
.icon-actions button:disabled {
  color: var(--muted);
  background: var(--bg);
  cursor: not-allowed;
}
.icon-options p {
  margin-top: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.swatches button[aria-pressed='true'] {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.actions {
  justify-content: flex-end;
  gap: 8px;
}
form p {
  color: var(--muted);
  font-size: 13px;
}
.confirm {
  overflow-wrap: anywhere;
}
[role='alert'] {
  color: var(--bad);
  margin-top: 10px;
}
@media (max-height: 580px) {
  form {
    padding-top: 0;
    gap: 10px;
  }
  label {
    grid-template-columns: 4.5em minmax(0, 1fr);
    align-items: center;
  }
  input {
    padding-block: 5px;
  }
  .swatches {
    margin-left: 4px;
  }
  form p {
    font-size: 12px;
  }
}
</style>
