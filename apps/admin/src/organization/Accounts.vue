<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import {
  UserPlus,
  Search,
  RefreshCw,
  KeyRound,
  Pencil,
  Building2,
  Network,
  UserRoundX,
  UserRoundCheck,
} from '@lucide/vue'
import { Button, Input, Pagination } from '@kit/ui'
import { identity } from '../access'
import { api } from '../server'
import TeamSettings from './TeamSettings.vue'
import AccountForm from './AccountForm.vue'
import More from './More.vue'
import Person from './Person.vue'
import { problem, useSearch, type Account } from './directory'
import './organization.css'
const rows = ref<Account[]>([]),
  busy = ref(false),
  error = ref('')
const state = ref('all')
const filters = [
  { id: 'all', name: '全部状态' },
  { id: 'on', name: '已启用' },
  { id: 'off', name: '已停用' },
]
const visible = computed(() =>
  rows.value.filter((a) => state.value === 'all' || (state.value === 'on') === a.enabled),
)
const { items, query, page, size, total } = useSearch(visible, (a) => a.id)
async function load() {
  busy.value = true
  error.value = ''
  try {
    rows.value = await api<Account[]>('admin/accounts')
  } catch (e) {
    error.value = problem(e)
  } finally {
    busy.value = false
  }
}
onMounted(load)

const settings = ref(false)
const form = ref<InstanceType<typeof AccountForm>>()
const own = (a: Account) => a.id === identity.value?.account
const locked = (a: Account) => own(a) || a.id === 'admin'
function resetFilters() {
  state.value = 'all'
  query.value = ''
}
function reload() {
  resetFilters()
  load()
}
</script>
<template>
  <div class="org">
    <div>
      <section class="org-panel org-main">
        <div class="org-bar">
          <div>
            <h2>
              系统账号
              <small>{{ visible.length }}</small>
            </h2>
            <p>开通团队并指定负责人。员工账号由负责人在团队内创建。</p>
          </div>
          <div class="org-actions">
            <Button @click="settings = true"><Network />团队设置</Button>
            <Button type="primary" @click="form?.open('create')"><UserPlus />开通团队</Button>
          </div>
        </div>
        <div class="org-bar org-filter">
          <div class="org-tabs">
            <button
              v-for="f in filters"
              :key="f.id"
              :aria-pressed="state === f.id"
              @click="state = f.id"
            >
              {{ f.name }}
            </button>
          </div>
          <div class="org-actions">
            <Input
              v-model:value="query"
              placeholder="搜索姓名或登录账号"
              aria-label="搜索账号"
              allow-clear
              ><template #prefix><Search /></template
            ></Input>
            <Button aria-label="刷新账号" title="刷新账号" :loading="busy" @click="load"
              ><RefreshCw
            /></Button>
          </div>
        </div>
        <p class="org-empty" v-if="error" role="alert">
          {{ error }} <Button @click="load">重新加载</Button>
        </p>
        <p class="org-empty" v-else-if="!items.length">
          {{ busy ? '正在加载…' : '没有匹配的账号' }}
          <button v-if="!busy" @click="resetFilters">清除筛选</button>
        </p>

        <div v-else class="org-list">
          <div class="org-row accounts org-labels">
            <span>姓名 / 登录账号</span><span>负责团队</span><span>账号状态</span
            ><span>最近登录</span><span>操作</span>
          </div>
          <section
            class="org-row accounts"
            v-for="a in items"
            :key="a.id"
            :aria-label="'账号 ' + a.id"
          >
            <Person :name="a.name" :account="a.id" />
            <div class="org-tags">
              <RouterLink
                v-for="t of a.teams"
                :key="t.id"
                :to="{ path: '/teams', query: { team: t.id } }"
                ><Building2 />{{ t.name }}</RouterLink
              ><span v-if="!a.teams?.length">{{
                a.role === 'admin' ? '系统管理员' : '未指定团队'
              }}</span>
            </div>
            <span class="org-status" :class="{ off: !a.enabled }">{{
              a.enabled ? '已启用' : '已停用'
            }}</span>
            <span class="org-date">{{
              a.lastLogin
                ? new Date(a.lastLogin).toLocaleString('zh-CN', {
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })
                : '尚未登录'
            }}</span>
            <div class="org-actions row-actions">
              <button v-if="own(a) || a.id !== 'admin'" @click="form?.open('edit', a)">
                <Pencil />编辑
              </button>
              <More v-if="own(a) || !locked(a)" :label="'更多操作 ' + a.id">
                <RouterLink v-if="own(a)" to="/profile"><KeyRound />修改密码</RouterLink>
                <template v-else>
                  <button @click="form?.open('password', a)"><KeyRound />重置密码</button>
                  <button :class="{ danger: a.enabled }" @click="form?.open('toggle', a)">
                    <component :is="a.enabled ? UserRoundX : UserRoundCheck" />{{
                      a.enabled ? '停用' : '启用'
                    }}
                  </button>
                </template></More
              ><small v-else>初始管理员</small>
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
    </div>
    <TeamSettings v-if="settings" @close="settings = false" @saved="reload" />
    <AccountForm ref="form" @saved="reload" />
  </div>
</template>
