<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import {
  Plus,
  RefreshCw,
  Network,
  FolderClosed,
  UsersRound,
  UserPlus,
  Search,
  Pencil,
  Trash2,
  ChevronRight,
  Eye,
  ShieldCheck,
  Check,
  Minus,
  UserRound,
  Settings2,
  UserRoundMinus,
  FolderPlus,
} from '@lucide/vue'
import { Button, Select, Input, Pagination } from '@kit/ui'
import AccountForm from './AccountForm.vue'
import Plans from './Plans.vue'
import { useRoute } from 'vue-router'
import More from './More.vue'
import Person from './Person.vue'
import { admin, identity, selectTeam } from '../access'
import { api, activeTeam, hasModule } from '../server'
import { problem, useSearch } from './directory'
import {
  flatten,
  labels,
  teamRights,
  appliesTo,
  roles,
  type Summary,
  type Team,
  type Dialog,
  type Right,
  type Member,
} from './teams'
import TeamDialog from './TeamDialog.vue'
import './organization.css'
const route = useRoute()
const accountForm = ref<InstanceType<typeof AccountForm>>()
const managingPlans = ref(false)
function accountCommand(action: 'password' | 'edit' | 'toggle', m: Member) {
  accountForm.value?.open(action, {
    id: m.account,
    name: m.name,
    role: 'user',
    lastLogin: null,
    revision: m.accountRevision!,
    enabled: m.enabled,
  })
}
const list = ref<Summary[]>([]),
  team = ref<Team>(),
  active = ref(''),
  selected = ref(''),
  collapsed = ref<string[]>([])
const busy = ref(false),
  error = ref(''),
  dialog = ref<Dialog>()
const nodes = computed(() => flatten(team.value?.groups ?? []))
const current = computed(() => nodes.value.find((g) => g.id === selected.value))
const visible = computed(() =>
  nodes.value.filter((g) => !g.ancestors.some((id) => collapsed.value.includes(id))),
)
function toggle(id: string) {
  collapsed.value = collapsed.value.includes(id)
    ? collapsed.value.filter((key) => key !== id)
    : [...collapsed.value, id]
}
const byGroup = computed(() => {
  const map = new Map(nodes.value.map((n) => [n.id, new Set<Member>()]))
  const index = new Map(nodes.value.map((n) => [n.id, n]))
  for (const m of team.value?.members ?? []) {
    for (const id of m.groups) {
      map.get(id)?.add(m)
      for (const parent of index.get(id)?.ancestors ?? []) map.get(parent)?.add(m)
    }
  }
  return map
})
const groupMembers = computed(() =>
  selected.value ? [...(byGroup.value.get(selected.value) ?? [])] : (team.value?.members ?? []),
)
const role = ref('')
const focus = ref('')
const members = computed(() =>
  groupMembers.value.filter(
    (m) =>
      !role.value ||
      (team.value?.owner === m.account ? 'owner' : m.role === 'guest' ? 'member' : m.role) ===
        role.value,
  ),
)
const { items, query, total, size, page } = useSearch(members, (m) => m.account)
const focused = computed(() => items.value.find((m) => m.account === focus.value) ?? items.value[0])
const assigned = computed(() => {
  const member = focused.value
  return member
    ? (team.value?.plans?.filter((p) =>
        member.account === team.value?.owner ? !p.delegated : appliesTo(p, member, nodes.value),
      ) ?? [])
    : []
})
async function refreshTeam(id = active.value, group = selected.value) {
  const user = identity.value
  await load(id, group)
  if (!user || user !== identity.value || admin.value || !id || activeTeam.value !== id) return
  try {
    await selectTeam(user.id, id)
  } catch {
    if (identity.value === user) error.value = '团队已更新，菜单未同步，请刷新页面。'
  }
}
function editAllowed(m: Member) {
  return (
    team.value?.manager &&
    !team.value.archived &&
    team.value.owner !== m.account &&
    (team.value.canManageAccounts || m.role !== 'manager')
  )
}
function removeAllowed(m: Member) {
  return (
    !m.managed &&
    m.account !== team.value?.owner &&
    can('remove') &&
    m.account !== identity.value?.account &&
    (team.value?.canManageAccounts || m.role !== 'manager')
  )
}
async function load(id = active.value, group = selected.value) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    list.value = await api<Summary[]>('admin/teams')
    const key = list.value.find((t) => t.id === id)?.id ?? list.value[0]?.id
    if (active.value !== key) {
      managingPlans.value = false
      role.value = ''
      focus.value = ''
      query.value = ''
      group = ''
      collapsed.value = []
      team.value = undefined
    }
    active.value = key ?? ''
    team.value = key ? await api<Team>('admin/teams/' + key) : undefined
    selected.value = team.value?.groups.some((g) => g.id === group) ? group : ''
  } catch (e) {
    team.value = undefined
    error.value = problem(e)
  } finally {
    busy.value = false
  }
}
onMounted(() => load(activeTeam.value || String(route.query.team ?? '')))
function saved(id: string, group?: string) {
  dialog.value = undefined
  collapsed.value = []
  query.value = ''
  void refreshTeam(id, group)
}
function can(action: Right) {
  return team.value && !team.value.archived && team.value.rights.includes(action)
}
function show(action: Dialog['action'], member?: Member) {
  if (!team.value) return
  if (member) focus.value = member.account
  dialog.value = { action, team: team.value, member, group: current.value, parent: selected.value }
}
function choose(id: string) {
  managingPlans.value = false
  selected.value = id
  role.value = ''
  focus.value = ''
  query.value = ''
}
</script>
<template>
  <div class="org">
    <p v-if="error" role="alert" class="org-empty org-panel">
      {{ error }} <Button @click="refreshTeam()">重试</Button>
    </p>
    <div v-else-if="!team" class="org-empty org-panel">
      <Network :size="48" />
      <h3>{{ busy ? '正在加载团队…' : admin ? '创建你的第一个团队' : '暂未加入团队' }}</h3>
      <template v-if="!busy"
        ><p>
          {{
            admin
              ? '为团队开通负责人账号，由负责人建立分组、创建成员账号。'
              : '请联系系统管理员确认你的团队归属。'
          }}
        </p>
        <RouterLink v-if="admin" to="/accounts">前往账号管理开通团队</RouterLink></template
      >
    </div>
    <template v-else>
      <div class="org-layout team-layout" :inert="busy">
        <div class="org-panel org-tree">
          <div class="org-section">
            <h3>当前团队</h3>
            <span v-if="admin" class="org-chip"><Eye :size="14" />只读</span>
            <More label="团队设置" v-else-if="can('rename')">
              <button @click="show('rename')"><Pencil />重命名团队</button>
            </More>
          </div>
          <strong v-if="activeTeam">{{ team.name }}</strong>
          <Select
            v-else
            class="team-picker"
            :value="active"
            aria-label="切换团队"
            show-search
            option-filter-prop="label"
            :options="
              list.map((t) => ({ value: t.id, label: t.name + (t.archived ? '（已归档）' : '') }))
            "
            @change="(v) => load(String(v))"
          />
          <button
            v-if="team.canManageAccounts && hasModule('permission')"
            class="org-link new-team"
            @click="managingPlans = !managingPlans"
          >
            <ShieldCheck />{{ managingPlans ? '返回成员' : '菜单权限方案' }}
          </button>
          <RouterLink
            v-if="admin && !team.archived && hasModule('permission')"
            class="new-team"
            :to="{ path: '/access', query: { team: team.id } }"
            ><ShieldCheck />分配菜单</RouterLink
          >
          <hr />
          <div class="org-section">
            <h3>组织结构</h3>
            <button
              v-if="can('createGroup') && selected"
              title="新建顶级分组"
              aria-label="新建顶级分组"
              class="org-more"
              @click="dialog = { action: 'group', team }"
            >
              <FolderPlus />
            </button>
          </div>
          <button class="org-root" :aria-pressed="!selected" @click="choose('')">
            <UsersRound />{{ team.rights.includes('view') ? '全部成员' : '我的信息'
            }}<small>{{ team.members.length }}</small>
          </button>
          <div
            v-for="n in visible"
            :key="n.id"
            class="org-node"
            :class="{ chosen: n.id === selected }"
            :style="{ paddingLeft: Math.min(n.ancestors.length, 6) * 13 + 'px' }"
          >
            <button
              v-if="nodes.some((x) => x.parent === n.id)"
              :aria-label="'展开或收起 ' + n.name"
              :aria-expanded="!collapsed.includes(n.id)"
              @click="toggle(n.id)"
            >
              <ChevronRight :class="{ expanded: !collapsed.includes(n.id) }" /></button
            ><span v-else></span>
            <button :title="n.path" :aria-pressed="n.id === selected" @click="choose(n.id)">
              <FolderClosed /><span>{{ n.name }}</span
              ><small>{{ byGroup.get(n.id)?.size }}</small>
            </button>
          </div>
          <Button
            v-if="can('createGroup')"
            type="dashed"
            @click="dialog = { action: 'group', team, parent: selected }"
            ><Plus />{{ selected ? '新建子分组' : '新建分组' }}</Button
          >
        </div>
        <Plans
          v-if="managingPlans && team.canManageAccounts"
          :team="team"
          @saved="refreshTeam()"
          @close="managingPlans = false"
        />
        <section v-else class="org-panel org-main">
          <div class="org-bar">
            <div>
              <h2>
                {{ current?.name ?? (team.rights.includes('view') ? '团队成员' : '我的成员信息') }}
                <small>{{ groupMembers.length }} 人</small>
                <More v-if="current && team.manager && !team.archived" label="分组设置">
                  <button @click="show('group')"><Pencil />编辑分组与授权</button>
                  <button class="danger" @click="show('deleteGroup')"><Trash2 />删除分组</button>
                </More>
              </h2>
              <p v-if="team.archived">团队已归档。</p>
              <p v-else-if="admin && !team.owner">
                尚未指定负责人，可在「账号管理 → 团队设置」中指定。
              </p>
              <p v-else-if="!team.rights.includes('view')">你只能查看自己在这个团队的资料。</p>
              <p v-else-if="current">{{ team.name }} / {{ current.path }} · 包含下级成员</p>
              <p v-else>
                {{
                  team.owner === identity?.account
                    ? '创建成员账号后，按分组或个人分配菜单方案。'
                    : team.manager
                      ? '选择成员，管理所属分组和团队权限。'
                      : admin
                        ? '选择成员查看分组、菜单方案和团队权限。'
                        : '选择分组查看团队成员。'
                }}
              </p>
            </div>
            <div class="org-actions">
              <Button
                v-if="team.owner === identity?.account && !team.archived"
                type="primary"
                @click="accountForm?.open('create')"
                ><UserPlus />新建成员账号</Button
              >
              <Button v-if="current && team.manager && !team.archived" @click="show('assign')"
                ><UsersRound />加入分组</Button
              >
              <Button type="primary" v-if="can('add') && !team.owner" @click="show('add')"
                ><UserPlus />添加成员</Button
              >
            </div>
          </div>
          <div class="org-bar org-filter">
            <div class="org-actions">
              <Input
                v-model:value="query"
                placeholder="搜索姓名或登录账号"
                aria-label="搜索成员"
                allow-clear
                ><template #prefix><Search /></template
              ></Input>
              <Select
                v-model:value="role"
                aria-label="筛选团队身份"
                :options="[
                  { label: '全部身份', value: '' },
                  ...(team.owner ? [{ label: '团队负责人', value: 'owner' }] : []),
                  ...Object.entries(roles)
                    .filter(([k]) => k !== 'guest')
                    .map(([value, label]) => ({ value, label })),
                ]"
              />
            </div>
            <Button title="刷新团队" aria-label="刷新团队" :loading="busy" @click="refreshTeam()"
              ><RefreshCw
            /></Button>
          </div>
          <div v-if="!items.length" class="org-empty">
            <UserRound />
            <h3>
              {{ query || role ? '没有匹配的成员' : selected ? '此分组暂无可见成员' : '暂无成员' }}
            </h3>
            <button class="org-link" v-if="query || role" @click="choose(selected)">
              清除筛选
            </button>
            <p v-else-if="team.manager && !team.archived">点「加入分组」选择团队里已有的成员。</p>
          </div>
          <div v-else class="org-list">
            <div class="org-row members org-labels">
              <span>成员</span><span>团队身份</span><span>所属分组</span><span>操作</span>
            </div>
            <section
              v-for="m in items"
              :key="m.account"
              class="org-row members"
              :class="{ focused: focused === m }"
              :aria-label="'成员 ' + m.account"
              @click="focus = m.account"
            >
              <button
                class="person-select"
                :aria-label="'查看成员 ' + m.account"
                :aria-pressed="focused === m"
                @click="focus = m.account"
              >
                <Person :name="m.name" :account="m.account" :disabled="!m.enabled" />
              </button>
              <span class="org-chip" :class="m.role">{{
                team.owner === m.account ? '团队负责人' : roles[m.role]
              }}</span>
              <div class="org-tags">
                <small v-if="!m.groups.length">未分组</small>
                <span
                  v-for="node in nodes.filter((g) => m.groups.includes(g.id))"
                  :key="node.id"
                  :title="node.path"
                  >{{ node.name }}</span
                >
              </div>
              <div class="org-actions row-actions">
                <button v-if="editAllowed(m)" @click="show('edit', m)">分组与权限</button>
                <button v-else-if="m.rights" @click="show('inspect', m)">查看权限</button>
                <More
                  v-if="m.accountRevision !== undefined && !team.archived"
                  :label="'管理账号 ' + m.account"
                >
                  <button @click="accountCommand('edit', m)">编辑名称</button>
                  <button @click="accountCommand('password', m)">重置密码</button>
                  <button :class="{ danger: m.enabled }" @click="accountCommand('toggle', m)">
                    {{ m.enabled ? '停用账号' : '启用账号' }}
                  </button>
                </More>
                <More v-else-if="removeAllowed(m)" :label="'更多操作 ' + m.account"
                  ><button class="danger" @click="show('remove', m)">
                    <UserRoundMinus />移出团队
                  </button></More
                >
              </div>
            </section>
          </div>
          <Pagination
            v-if="total > size"
            v-model:current="page"
            :total="total"
            :page-size="size"
            :show-size-changer="false"
          />
        </section>
        <section class="org-panel org-inspector" v-if="focused && !managingPlans">
          <h3><UserRound />成员详情</h3>
          <Person :name="focused.name" :account="focused.account" :disabled="!focused.enabled" />
          <div class="profile-pair">
            <span>团队身份</span
            ><strong>{{
              team.owner === focused.account ? '团队负责人' : roles[focused.role]
            }}</strong>
          </div>
          <div class="profile-pair">
            <span>所属分组</span
            ><strong>{{
              nodes
                .filter((g) => focused?.groups.includes(g.id))
                .map((g) => g.path)
                .join('、') || '未分组'
            }}</strong>
          </div>
          <div v-if="team.plans && hasModule('permission')" class="profile-pair">
            <span>菜单方案</span
            ><strong>{{
              team.usePlans ? assigned.map((p) => p.name).join('、') || '未分配' : '未开放'
            }}</strong>
          </div>
          <hr />
          <template v-if="focused.rights">
            <h3><ShieldCheck />团队权限</h3>
            <p v-if="team.archived || !focused.enabled">当前不可使用，以下为保留的权限。</p>
            <p v-else-if="focused.role === 'manager'">可管理本团队的组织结构和成员授权。</p>
            <p v-else>已合并角色、分组和个人设置。</p>
            <div class="profile-right" v-for="key in teamRights(team)" :key="key">
              <span>{{ labels[key] }}</span>
              <Check v-if="focused.rights.includes(key)" class="yes" aria-label="允许" /><Minus
                v-else
                aria-label="未允许"
              />
            </div>
            <Button v-if="editAllowed(focused)" block @click="show('edit', focused)"
              ><Settings2 />管理成员</Button
            >
          </template>
          <p v-else>只有本人和管理员可以查看具体权限。</p>
        </section>
      </div>
    </template>
    <AccountForm
      v-if="team?.canManageAccounts"
      ref="accountForm"
      :team="team"
      :group="selected"
      @saved="load()"
    />
    <TeamDialog v-if="dialog" :dialog="dialog" @close="dialog = undefined" @saved="saved" />
  </div>
</template>
