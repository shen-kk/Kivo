<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Button, Modal, Select } from '@kit/ui'
import { Archive, ArchiveRestore, UserRound } from '@lucide/vue'
import { api } from '../server'
import { problem } from './directory'
import TeamDialog from './TeamDialog.vue'
import type { Team, Summary } from './teams'
const emit = defineEmits(['saved', 'close'])
const list = ref<Summary[]>([])
const team = ref<Team>()
const action = ref<'owner' | 'archive'>()
const busy = ref(false),
  error = ref('')
async function load(id?: string) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (!list.value.length) list.value = await api<Summary[]>('admin/teams')
    const key = id ?? list.value[0]?.id
    team.value = key ? await api<Team>('admin/teams/' + key) : undefined
  } catch (e) {
    team.value = undefined
    error.value = problem(e)
  } finally {
    busy.value = false
  }
}
onMounted(() => load())
function saved() {
  emit('saved')
  emit('close')
}
</script>
<template>
  <TeamDialog
    v-if="action && team"
    :dialog="{ action, team }"
    @close="action = undefined"
    @saved="saved"
  />
  <Modal v-else open title="团队设置" :footer="null" @cancel="emit('close')">
    <form class="org-form" @submit.prevent>
      <fieldset v-if="list.length" :disabled="busy">
        <label
          >选择团队<Select
            :value="team?.id"
            show-search
            option-filter-prop="label"
            :disabled="busy"
            :options="
              list.map((t) => ({ value: t.id, label: t.name + (t.archived ? '（已归档）' : '') }))
            "
            @change="(id) => load(String(id))"
        /></label>
        <template v-if="team">
          <div class="org-bar">
            <strong
              >负责人　{{
                team.members.find((m) => m.account === team?.owner)?.name || '暂未指定'
              }}</strong
            >
            <Button v-if="!team.archived" @click="action = 'owner'"
              ><UserRound />{{ team.owner ? '更换负责人' : '指定负责人' }}</Button
            >
          </div>
          <div class="org-bar">
            <p>
              {{
                team.archived ? '归档期间，成员无法访问团队。' : '归档后将保留成员、分组和授权。'
              }}
            </p>
            <Button @click="action = 'archive'"
              ><component :is="team.archived ? ArchiveRestore : Archive" />{{
                team.archived ? '恢复团队' : '归档团队'
              }}</Button
            >
          </div>
        </template>
      </fieldset>
      <p v-else-if="!error">{{ busy ? '正在加载团队…' : '请先开通团队。' }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </form>
  </Modal>
</template>
