<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { Button, Input } from '@kit/ui'
import { Network, Plus, RefreshCw } from '@lucide/vue'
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
const matches = computed(() =>
  list.value.filter((t) => t.name.toLowerCase().includes(query.value.trim().toLowerCase())),
)
const route = useRoute()
onMounted(() => load(String(route.query.team ?? '')))
</script>
<template>
  <div class="org-layout">
    <div class="org-panel org-roles">
      <div class="org-section">
        <h3>
          选择团队 <small>{{ list.length }}</small>
        </h3>
        <Button aria-label="刷新方案" :loading="busy" @click="load()"><RefreshCw /></Button>
      </div>
      <Input
        v-if="list.length > 5 || query"
        v-model:value="query"
        placeholder="搜索团队名称"
        allow-clear
      />
      <button
        v-for="t in matches"
        :disabled="busy"
        :key="t.id"
        :aria-pressed="t.id === team?.id"
        @click="load(t.id)"
      >
        <Network /><span class="team-name">{{ t.name }}</span
        ><small v-if="t.archived">已归档</small>
      </button>
      <p v-if="query && !matches.length">没有匹配的团队</p>
      <RouterLink class="add-team" to="/accounts"><Plus />开通团队</RouterLink>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <Plans v-else-if="team" :key="team.id" :team="team" standalone :inert="busy" @saved="load()" />
    <div v-else class="org-empty org-panel">
      <Network />
      <h3>{{ busy ? '正在加载…' : '请先开通团队' }}</h3>
      <p>开通团队后，即可为它分配菜单和操作权限。</p>
    </div>
  </div>
</template>
<style scoped>
.team-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.org-roles .add-team {
  border-top: 1px solid var(--line);
  margin-top: 8px;
  padding: 14px 6px 2px;
}
</style>
