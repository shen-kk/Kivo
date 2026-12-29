<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { Modal, Button, Input, Select, Checkbox, Switch, Toast } from '@kit/ui'
import { api } from '../server'
import {
  Check,
  Ban,
  ShieldCheck,
  UsersRound,
  FolderTree,
  UserRoundMinus,
  Pencil,
  UserPlus,
  FolderPlus,
} from '@lucide/vue'
import Person from './Person.vue'
import { problem, type Account } from './directory'
import { teamRights, flatten, rights, labels, type Right, type Dialog } from './teams'
const props = defineProps<{ dialog: Dialog }>()
const emit = defineEmits<{ close: []; saved: [id: string, group?: string] }>()
const { action, team, member, group, parent } = props.dialog
const titles = {
  owner: '指定团队负责人',
  rename: '重命名团队',
  archive: team?.archived ? '恢复团队' : '归档团队',
  group: group ? '编辑分组' : '新建分组',
  deleteGroup: '删除分组',
  add: '添加成员',
  assign: '加入分组',
  edit: '分组与权限',
  inspect: '查看权限',
  remove: '移除成员',
}
const nodes = flatten(team?.groups ?? [])
const issue = ref(''),
  saving = ref(false),
  loading = ref(false)
const name = ref(
  action === 'rename' ? (team?.name ?? '') : action === 'group' ? (group?.name ?? '') : '',
)
const above = ref(group?.parent ?? (group ? '' : (parent ?? '')))
const grants = ref([...(group?.grants ?? [])])
const account = ref(member?.account ?? '')
const chosen = ref<string[]>([])
const icons = {
  view: UsersRound,
  add: UserPlus,
  remove: UserRoundMinus,
  rename: Pencil,
  createGroup: FolderPlus,
}
const wide = ['edit', 'inspect', 'add'].includes(action)
const candidates = team?.members
  .filter(
    (m) =>
      group && !m.groups.includes(group.id) && (team.canManageAccounts || m.role !== 'manager'),
  )
  .map((m) => ({
    value: m.account,
    label: m.name === m.account ? m.name : m.name + ' · @' + m.account,
  }))
const groups = ref(member?.groups.slice() ?? (parent && team?.manager ? [parent] : []))
const role = ref(member?.role ?? 'member')
const options = ref<{ value: string; label: string }[]>([])
const mode = ref<Record<string, string>>(
  Object.fromEntries(
    rights.map((r) => [
      r,
      member?.deny?.includes(r) ? 'deny' : member?.allow?.includes(r) ? 'allow' : 'inherit',
    ]),
  ),
)
const inspect = action === 'inspect'
const danger =
  action === 'remove' || action === 'deleteGroup' || (action === 'archive' && !team?.archived)
const inherited = computed(() =>
  nodes.filter((n) =>
    groups.value.some(
      (id) => n.id === id || nodes.find((g) => g.id === id)?.ancestors.includes(n.id),
    ),
  ),
)
function sources(key: Right) {
  const named = inherited.value.filter((n) => n.grants.includes(key)).map((n) => n.path)
  if (key === 'view' && role.value === 'member') named.unshift('成员默认权限')
  return named
}
function configured(key: Right) {
  return mode.value[key] === 'allow' || (mode.value[key] === 'inherit' && !!sources(key).length)
}
function allowed(key: Right) {
  return configured(key) && (key !== 'remove' || configured('view'))
}
onMounted(async () => {
  if (action !== 'owner') return
  loading.value = true
  try {
    const all = await api<Account[]>('admin/accounts')
    options.value = all
      .filter((a) => a.enabled && a.role !== 'admin' && a.id !== team.owner)
      .map((a) => ({ label: a.name === a.id ? a.name : a.name + ' · @' + a.id, value: a.id }))
  } catch (e) {
    issue.value = problem(e)
  } finally {
    loading.value = false
  }
})
function command() {
  const base = { action, revision: team?.revision }
  switch (action) {
    case 'inspect':
      return
    case 'assign':
      return { ...base, id: group?.id, accounts: chosen.value }
    case 'archive':
      return { ...base, archived: !team?.archived }
    case 'rename':
      return { ...base, name: name.value.trim() }
    case 'group':
      return {
        ...base,
        id: group?.id,
        group: { name: name.value.trim(), parent: above.value || null, grants: grants.value },
      }
    case 'deleteGroup':
      return { ...base, id: group?.id }
    case 'owner':
    case 'remove':
      return { ...base, account: account.value }
    case 'add':
    case 'edit': {
      const collect = (value: string) =>
        role.value === 'manager' ? [] : rights.filter((key) => mode.value[key] === value)
      return {
        ...base,
        member: {
          account: account.value.trim(),
          role: role.value,
          groups: groups.value,
          allow: collect('allow'),
          deny: collect('deny'),
        },
      }
    }
  }
}
async function save() {
  if (saving.value || inspect) return
  issue.value = ''
  if (['rename', 'group'].includes(action) && !name.value.trim()) issue.value = '请填写名称'
  else if (['owner', 'add'].includes(action) && !account.value.trim())
    issue.value = '请选择或输入登录账号'
  else if (action === 'assign' && !chosen.value.length) issue.value = '请选择团队成员'
  if (issue.value) return
  saving.value = true
  try {
    await api('admin/teams/' + team.id, 'PUT', command())
    Toast.success({ content: titles[action] + '成功', key: 'team-action', duration: 1.5 })
    emit('saved', team.id, ['archive', 'deleteGroup'].includes(action) ? '' : undefined)
  } catch (e) {
    issue.value = problem(e)
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <Modal
    open
    :size="wide ? 'wide' : danger || action === 'archive' ? 'confirm' : 'form'"
    :title="titles[action]"
    :footer="null"
    :keyboard="!saving"
    @cancel="!saving && emit('close')"
  >
    <form class="org-form" @submit.prevent="save">
      <fieldset :disabled="saving">
        <template v-if="action === 'owner'"
          ><label
            >团队负责人<Select
              v-model:value="account"
              :options="options"
              :loading="loading"
              show-search
              option-filter-prop="label"
              placeholder="选择已启用的独立账号"
              not-found-content="暂无其他可用独立账号"
          /></label>
          <p>
            负责人将加入「{{
              team.name
            }}」，可创建成员账号、重置成员密码及分配方案。原负责人保留团队管理员身份。
          </p></template
        >
        <template v-else-if="action === 'rename'">
          <label
            >团队名称<Input v-model:value="name" :maxlength="48" placeholder="如 设计工作室"
          /></label>
        </template>
        <p v-else-if="action === 'archive'">
          {{
            team?.archived
              ? '恢复后，原有成员和权限将重新生效。'
              : '归档「' + team?.name + '」后，普通用户将无法访问。组织结构与成员权限会保留。'
          }}
        </p>
        <p v-else-if="action === 'deleteGroup'">
          确认删除「{{ group?.name }}」？仅能删除没有成员和子分组的空分组。
        </p>
        <p v-else-if="action === 'remove'">
          确认将 {{ member?.name }}（@{{ member?.account }}）移出「{{
            team?.name
          }}」？仅移除本团队的成员关系及权限。
        </p>
        <template v-else-if="action === 'assign'">
          <label
            >选择团队成员<Select
              v-model:value="chosen"
              mode="multiple"
              option-filter-prop="label"
              :options="candidates"
              placeholder="搜索姓名或账号，可多选"
              not-found-content="没有可加入的成员"
          /></label>
          <p>加入「{{ group?.name }}」后将继承该组和所有上级分组的权限，保留原有分组和个人设置。</p>
        </template>
        <template v-else-if="action === 'group'">
          <label
            >分组名称<Input
              v-model:value="name"
              placeholder="如 视觉设计部、海报组"
              :maxlength="48"
          /></label>
          <label
            >上级分组<Select
              v-model:value="above"
              show-search
              option-filter-prop="label"
              :options="[
                { label: team?.name + '（根目录）', value: '' },
                ...nodes
                  .filter((n) => !group || (n.id !== group.id && !n.ancestors.includes(group.id)))
                  .map((n) => ({ label: n.path, value: n.id })),
              ]"
          /></label>
          <template v-if="team?.manager">
            <strong>分组授权</strong>
            <p>当前组与下级组成员都会获得勾选的权限。移动分组也会改变继承的权限。</p>
            <div class="org-checks">
              <Checkbox
                v-for="key in teamRights(team)"
                :key="key"
                :checked="grants.includes(key)"
                @change="
                  grants = grants.includes(key) ? grants.filter((r) => r !== key) : [...grants, key]
                "
                >{{ labels[key] }}</Checkbox
              >
            </div>
          </template>
        </template>
        <template v-else>
          <div class="member-layout">
            <div class="member-about">
              <Person
                v-if="member"
                :name="member.name"
                :account="member.account"
                :disabled="!member.enabled"
              />
              <label v-else
                >登录账号<Input
                  v-model:value="account"
                  placeholder="输入已有账号的完整登录名"
                  :maxlength="64"
              /></label>
              <template v-if="team.manager || inspect">
                <div
                  v-if="team.canManageAccounts && !inspect && team.owner !== account"
                  class="member-role"
                >
                  <span><ShieldCheck />团队管理员</span>
                  <Switch
                    :checked="role === 'manager'"
                    aria-label="设为团队管理员"
                    @change="
                      (enabled) =>
                        (role = enabled ? 'manager' : member?.role === 'guest' ? 'guest' : 'member')
                    "
                  />
                </div>
                <div v-else class="member-role">
                  <span
                    ><ShieldCheck />{{
                      team.owner === account
                        ? '团队负责人'
                        : role === 'manager'
                          ? '团队管理员'
                          : '团队成员'
                    }}</span
                  >
                </div>
                <div class="member-groups">
                  <strong><FolderTree />所属分组</strong>
                  <div v-if="inspect" class="org-tags">
                    <span v-for="n of nodes.filter((n) => groups.includes(n.id))" :key="n.id">{{
                      n.path
                    }}</span>
                    <p v-if="!groups.length">未分组</p>
                  </div>
                  <Select
                    v-else
                    v-model:value="groups"
                    aria-label="所属分组"
                    mode="multiple"
                    option-filter-prop="label"
                    placeholder="选择一个或多个分组"
                    not-found-content="请先创建分组"
                    :options="nodes.map((n) => ({ value: n.id, label: n.path }))"
                  />
                </div>
                <p v-if="!inspect">同时继承所在分组和上级分组的权限。</p>
              </template>
            </div>
            <div v-if="team.manager || inspect" class="member-rules">
              <strong>团队管理权限</strong>
              <p v-if="role === 'manager'">
                {{
                  team.owner === account
                    ? '负责人可以管理成员账号、组织结构和菜单授权。'
                    : '管理员可以管理分组和成员权限。仅负责人可管理账号、分配菜单。'
                }}
              </p>
              <p v-else-if="inspect">已合并分组和个人设置，以下为当前权限。</p>
              <p v-else>默认沿用成员和分组权限。为个人单独设置后，个人设置优先。</p>
              <div class="org-right" v-for="key in teamRights(team)" :key="key">
                <i><component :is="icons[key]" /></i>
                <div class="rule-source">
                  <strong>{{ labels[key] }}</strong>
                  <p v-if="role !== 'manager'">
                    {{
                      sources(key).length ? '授权来源 · ' + sources(key).join('、') : '默认未授权'
                    }}
                  </p>
                </div>
                <div class="org-tabs" v-if="!inspect && role !== 'manager'">
                  <button
                    type="button"
                    v-for="(label, value) in { inherit: '默认', allow: '允许', deny: '禁止' }"
                    :key="value"
                    :class="value"
                    :aria-label="labels[key] + ' ' + label"
                    :aria-pressed="mode[key] === value"
                    @click="mode[key] = value"
                  >
                    {{ label }}
                  </button>
                </div>
                <span v-else-if="role === 'manager' || allowed(key)" class="yes"
                  ><Check />允许</span
                >
                <span v-else class="no"><Ban />禁止</span>
              </div>
              <p
                v-if="role !== 'manager' && !allowed('view') && configured('remove')"
                class="warning"
              >
                未开放查看成员，移除成员权限不会生效。
              </p>
            </div>
            <p v-else>该账号默认未分组，分组和授权由团队管理员配置。</p>
          </div>
        </template>
      </fieldset>
      <p role="alert" v-if="issue">{{ issue }}</p>
      <div class="org-submit">
        <Button :disabled="saving" @click="emit('close')">{{
          inspect ? '关闭' : '取消'
        }}</Button><Button
          v-if="!inspect"
          type="primary"
          html-type="submit"
          :loading="saving"
          :danger="danger"
          >{{ danger ? titles[action] : '保存' }}</Button
        >
      </div>
    </form>
  </Modal>
</template>
