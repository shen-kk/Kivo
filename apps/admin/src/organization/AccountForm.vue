<script setup lang="ts">
import { ref, computed } from 'vue'
import { Button, Input, Modal, Select, Toast } from '@kit/ui'
import { Eye, EyeOff } from '@lucide/vue'
import Person from './Person.vue'
import { identity } from '../access'
import { api } from '../server'
import { problem, type Account } from './directory'
import { flatten, type Team } from './teams'
const props = defineProps<{ team?: Team; group?: string }>()
const emit = defineEmits(['saved'])
const issue = ref(''),
  saving = ref(false),
  groups = ref<string[]>([])
const titles = {
  create: props.team ? '新建成员账号' : '开通团队',
  edit: '编辑账号',
  password: '重置密码',
  toggle: '更改状态',
}
type Mode = keyof typeof titles
const mode = ref<Mode>(),
  selected = ref<Account>(),
  show = ref(false)
const fresh = () => ({ id: '', name: '', teamName: '', password: '', confirm: '' })
const draft = ref(fresh())
const own = (a: Account) => a.id === identity.value?.account
function open(action: Mode, a?: Account) {
  groups.value = props.group ? [props.group] : []
  selected.value = a
  draft.value = { ...fresh(), ...a }
  show.value = false
  issue.value = ''
  mode.value = action
}
function close() {
  if (saving.value) return
  mode.value = undefined
  draft.value = fresh()
}
const title = computed(() =>
  mode.value === 'toggle'
    ? selected.value?.enabled
      ? '停用账号'
      : '启用账号'
    : mode.value
      ? titles[mode.value]
      : '',
)
async function save() {
  if (!mode.value || saving.value) return
  const { teamName, password, confirm } = draft.value
  const name = draft.value.name.trim(),
    id = draft.value.id.trim(),
    a = selected.value
  issue.value = ''
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id))
    issue.value = '账号须以小写字母或数字开头，可包含点、下划线和短横线'
  else if (mode.value === 'create' || mode.value === 'password') {
    if (!password.trim() || password.length < 6 || password.length > 256)
      issue.value = '密码需为 6 至 256 个字符'
    else if (password !== confirm) issue.value = '两次输入的密码不一致'
  }
  if (issue.value) return
  saving.value = true
  try {
    if (!a) {
      const scope = props.team
        ? { team: props.team.id, revision: props.team.revision, groups: groups.value }
        : { teamName: teamName.trim() }
      if (!props.team && !teamName.trim()) throw Error('请填写团队名称')
      await api('admin/accounts', 'POST', { id, name: name || id, password, ...scope })
    } else if (mode.value === 'password') {
      await api('admin/accounts/' + id + '/password', 'PUT', { password, revision: a.revision })
    } else {
      await api('admin/accounts/' + id, 'PUT', {
        name: name || id,
        enabled: mode.value === 'toggle' ? !a.enabled : a.enabled,
        revision: a.revision,
      })
      if (own(a) && identity.value) identity.value.name = name || id
    }
    Toast.success({
      content: mode.value === 'password' ? '密码已重置，旧会话已失效' : '账号已保存',
      key: 'account-action',
      duration: 1.5,
    })
    mode.value = undefined
    draft.value = fresh()
    emit('saved')
  } catch (e) {
    issue.value = problem(e)
  } finally {
    saving.value = false
  }
}

defineExpose({ open })
</script>
<template>
  <Modal
    :size="mode === 'toggle' ? 'confirm' : 'form'"
    :open="!!mode"
    :title="title"
    :footer="null"
    :keyboard="!saving"
    @cancel="close"
  >
    <form v-if="mode" class="org-form" @submit.prevent="save">
      <fieldset :disabled="saving">
        <template v-if="mode === 'create' || mode === 'edit'">
          <template v-if="mode === 'create'">
            <template v-if="!team"
              ><label
                >团队名称<Input
                  v-model:value="draft.teamName"
                  placeholder="请输入团队名称"
                  :maxlength="48"
              /></label>
              <p>以下账号将成为团队负责人，可自行创建成员账号和管理分组。</p></template
            >
            <template v-else>
              <strong>{{ team.name }}</strong>
              <label v-if="team.groups.length"
                >所属分组<Select
                  mode="multiple"
                  v-model:value="groups"
                  option-filter-prop="label"
                  :options="flatten(team.groups).map((g) => ({ value: g.id, label: g.path }))"
                  placeholder="请选择分组，可多选"
              /></label>
              <p>登录账号在全平台唯一。加入分组后，成员会自动获得该组的菜单方案。</p>
            </template>
          </template>
          <div class="org-fields">
            <label
              >登录账号<Input
                v-model:value="draft.id"
                autocomplete="off"
                :disabled="!!selected"
                :maxlength="64"
                placeholder="请输入登录账号，创建后不可更改"
            /></label>
            <label
              >显示名称<Input
                v-model:value="draft.name"
                :maxlength="64"
                placeholder="不填则使用登录账号"
            /></label>
          </div>
        </template>
        <template v-else-if="selected"
          ><Person :name="selected.name" :account="selected.id" />
          <p v-if="mode === 'toggle'">
            {{
              selected?.enabled
                ? '停用后所有设备将退出登录，账号数据和团队关系会保留。'
                : '重新启用将恢复原有权限，用户需重新登录。'
            }}
          </p>
          <p v-else>重置后所有设备将退出登录。请通过安全渠道告知本人，并提醒其登录后修改密码。</p>
        </template>
        <template v-if="mode === 'password' || mode === 'create'">
          <div class="org-fields">
            <div class="secret-field">
              <label for="account-secret">{{ mode === 'create' ? '初始密码' : '新密码' }}</label>
              <Input
                id="account-secret"
                v-model:value="draft.password"
                :type="show ? 'text' : 'password'"
                autocomplete="new-password"
                :maxlength="256"
                placeholder="6 至 256 个字符"
                ><template #suffix
                  ><button
                    type="button"
                    :aria-label="show ? '隐藏密码' : '显示密码'"
                    @click="show = !show"
                  >
                    <component :is="show ? EyeOff : Eye" /></button></template
              ></Input>
            </div>
            <label
              >确认密码<Input
                v-model:value="draft.confirm"
                placeholder="请再次输入密码"
                type="password"
                autocomplete="new-password"
                :maxlength="256"
            /></label></div
        ></template>
      </fieldset>
      <p role="alert" v-if="issue">{{ issue }}</p>
      <div class="org-submit">
        <Button :disabled="saving" @click="close">取消</Button
        ><Button
          html-type="submit"
          :danger="mode === 'toggle' && selected?.enabled"
          :loading="saving"
          type="primary"
          >{{ mode === 'edit' ? '保存' : title }}</Button
        >
      </div>
    </form>
  </Modal>
</template>
