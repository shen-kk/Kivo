<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { Button, Input } from '@kit/ui'
import { Network, RefreshCw } from '@lucide/vue'
import { api } from '../server'
import { problem } from './directory'
import type { Team, Summary } from './teams'
import Plans from './Plans.vue'
const list = ref<Summary[]>([]),
  team = ref<Team>(),
  busy = ref(false),
  error = ref(''),
  query = ref('')
async function load(id = team.value?.id) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    list.value = await api<Summary[]>('admin/teams')
    const next = list.value.find((t) => t.id === id) ?? list.value[0]
    team.value = next ? await api<Team>('admin/teams/' + next.id) : undefined
  } catch (e) {
    error.value = problem(e)
  } finally {
    busy.value = false
  }
}
onMounted(() => load())
</script>
<template>
  <div class="org-layout">
    <div class="org-panel org-roles">
      <div class="org-section">
        <h3>选择团队</h3>
        <Button aria-label="刷新方案" :loading="busy" @click="load()"><RefreshCw /></Button>
      </div>
      <Input v-if="list.length > 5" v-model:value="query" placeholder="搜索团队" allow-clear />
      <button
        v-for="t in list.filter((t) => t.name.includes(query.trim()))"
        :key="t.id"
        :aria-pressed="t.id === team?.id"
        @click="load(t.id)"
      >
        <Network />{{ t.name }}{{ t.archived ? '（已归档）' : '' }}
      </button>
      <RouterLink to="/accounts">开通团队</RouterLink>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <Plans v-else-if="team" :key="team.id" :team="team" standalone :inert="busy" @saved="load()" />
    <div v-else class="org-empty org-panel">
      <Network />
      <h3>{{ busy ? '正在加载…' : '请先开通团队' }}</h3>
      <p>每个团队可以有多套独立的菜单方案。</p>
    </div>
  </div>
</template>
