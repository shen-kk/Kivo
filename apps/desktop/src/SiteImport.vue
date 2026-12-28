<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, Modal, Toast } from '@kit/ui'
import { Import } from '@lucide/vue'
import { account } from './session'
import { guestSites, sites, saveSites, siteError, syncing, type Site } from './sites'
import type { DesktopApp } from './catalog'

const props = defineProps<{ apps: DesktopApp[] }>()
const open = ref(false)
const busy = ref(false)
const chosen = ref<string[]>([])
const local = ref<Site[]>([])
const available = computed(() =>
  local.value.filter(
    (site) =>
      !props.apps.some(
        (app) => app.url === site.url || app.name.toLowerCase() === site.name.toLowerCase(),
      ),
  ),
)
function choose() {
  try {
    local.value = guestSites()
  } catch {
    Toast.error('无法读取本机应用')
    return
  }
  chosen.value = []
  open.value = true
}
async function copy() {
  const selected = available.value.filter((site) => chosen.value.includes(site.id))
  if (!selected.length || busy.value) return
  busy.value = true
  try {
    await saveSites([
      ...selected.map((site) => ({ ...site, id: 'site:' + crypto.randomUUID() })),
      ...sites.value,
    ])
    open.value = false
    Toast.success('已导入 ' + selected.length + ' 个应用')
  } catch {
    Toast.error('导入失败，请在工作台刷新应用后重试')
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="setting-row">
    <Import :size="18" />
    <div class="setting-copy">
      <b>本机应用</b>
      <p>将未登录时添加的网址复制到当前账号</p>
    </div>
    <Button :disabled="syncing || !!siteError" @click="choose">导入本机应用</Button>
  </div>
  <Modal v-model:open="open" title="导入本机应用" :width="460">
    <p>所选网址和图标将同步到「{{ account }}」。本机清单会保留，重名或相同网址已跳过。</p>
    <p v-if="!available.length">暂无可导入的应用。</p>
    <label v-for="site in available" :key="site.id">
      <input type="checkbox" v-model="chosen" :value="site.id" />
      <span
        >{{ site.name }}<small>{{ site.url }}</small></span
      >
    </label>
    <template #footer>
      <Button :disabled="busy" @click="open = false">取消</Button>
      <Button :disabled="!chosen.length" :loading="busy" type="primary" @click="copy"
        >确认导入</Button
      >
    </template>
  </Modal>
</template>
<style scoped>
label {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  overflow-wrap: anywhere;
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
p,
small {
  display: block;
  color: var(--muted);
}
p {
  margin-bottom: 10px;
}
input {
  appearance: auto;
  accent-color: var(--primary);
}
</style>
