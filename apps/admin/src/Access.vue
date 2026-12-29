<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { connected } from './server'
import Roles from './organization/Roles.vue'
import PlanDirectory from './organization/PlanDirectory.vue'
import './organization/organization.css'
import { LockKeyhole, PanelLeft, Search } from '@lucide/vue'
import {
  ShieldCheck,
  ScrollText,
  BookOpen,
  SlidersHorizontal,
  ArrowDown,
  ArrowUp,
  Table2,
  RotateCcw,
  Check,
} from '@lucide/vue'
import { Button, Input, Checkbox, Switch, Modal } from '@kit/ui'
import {
  menus,
  defaultMenus,
  saveMenus,
  profiles,
  actionsFor,
  isSystem,
  type MenuEntry,
} from './access'
function copy() {
  return JSON.parse(JSON.stringify(menus.value)) as MenuEntry[]
}
const entries = ref(copy())
const dirty = computed(() => JSON.stringify(entries.value) !== JSON.stringify(menus.value))
const enabled = computed(() => entries.value.filter((entry) => entry.visible))
const invalid = computed(() => {
  const titles = entries.value.map((entry) => entry.title.trim())
  return titles.map((title, i) =>
    !title
      ? '请输入菜单名称'
      : titles.indexOf(title) !== i ||
          [
            '个人中心',
            '工作台',
            '偏好设置',
            '开发文档',
            '系统管理',
            '应用页面',
            '账号管理',
            '团队管理',
          ].includes(title)
        ? '名称重复，请修改'
        : '',
  )
})
const route = useRoute()
const role = ref('editor')
watch(
  () => route.query.role,
  (v) => {
    role.value = profiles.find((p) => p.id === v)?.id ?? 'editor'
  },
  { immediate: true },
)
const editingMenu = ref(false)
const query = ref('')
const profile = computed(() => profiles.find((p) => p.id === role.value)!)
const configurable = computed(() => entries.value.filter((e) => e.key !== 'access'))
const granted = computed(() =>
  configurable.value.filter(
    (e) => e.visible && (role.value === 'admin' || e.grants[role.value].includes('view')),
  ),
)
const filtered = computed(() =>
  configurable.value.filter((e) =>
    e.title.toLowerCase().includes(query.value.trim().toLowerCase()),
  ),
)
function mode(menu: boolean) {
  editingMenu.value = menu
  query.value = ''
}
function toggle(entry: MenuEntry, op: ReturnType<typeof actionsFor>[number]['key']) {
  const list = entry.grants[role.value]
  entry.grants[role.value] = list.includes(op)
    ? op === 'view'
      ? []
      : list.filter((item) => item !== op)
    : [...list, op]
}
const saveError = ref(false)
const reset = ref(false)
const icons: Record<string, typeof Table2> = {
  access: ShieldCheck,
  dictionaries: BookOpen,
  logs: ScrollText,
  settings: SlidersHorizontal,
}
function canMove(i: number, by: number) {
  const other = entries.value[i + by]
  if (connected && (other?.key === 'access' || entries.value[i].key === 'access')) return false
  return !!other && isSystem(other.key) === isSystem(entries.value[i].key)
}
function move(i: number, by: number) {
  const [item] = entries.value.splice(i, 1)
  entries.value.splice(i + by, 0, item)
}
const emit = defineEmits(['saved'])
const saving = ref(false)
async function save() {
  if (saving.value || invalid.value.some(Boolean)) return
  saving.value = true
  saveError.value = !(await saveMenus(entries.value))
  saving.value = false
  if (!saveError.value) {
    entries.value = copy()
    emit('saved')
  }
}
function defaults() {
  saveError.value = false
  const original = copy()
  entries.value = defaultMenus().map((menu) => {
    const saved = original.find((entry) => entry.key === menu.key)
    return connected && saved ? { ...menu, grants: saved.grants } : menu
  })
  query.value = ''
  reset.value = false
}
</script>
<template>
  <div class="org access">
    <section class="org-panel org-bar access-bar">
      <div class="org-tabs">
        <button :aria-pressed="!editingMenu" @click="mode(false)">
          <ShieldCheck />{{ connected ? '团队菜单授权' : '角色权限' }}
        </button>
        <button :aria-pressed="editingMenu" @click="mode(true)"><PanelLeft />菜单设置</button>
      </div>
      <div class="org-actions" v-if="editingMenu || !connected">
        <small v-if="dirty" role="status">有未保存的更改</small>
        <Button @click="reset = true" :disabled="saving"><RotateCcw />恢复默认</Button>
        <Button
          type="primary"
          :disabled="!dirty || invalid.some(Boolean)"
          :loading="saving"
          @click="save"
          ><Check />保存更改</Button
        >
      </div>
    </section>
    <p v-if="saveError" role="alert">保存失败，请检查连接和权限后重试。草稿已保留。</p>
    <p v-if="invalid.some(Boolean) && !editingMenu" role="alert">
      请在菜单设置中修正菜单名称再保存。
    </p>
    <PlanDirectory v-if="connected && !editingMenu" />
    <div v-else-if="!editingMenu" class="org-layout" :inert="saving">
      <Roles v-model="role" />
      <section class="org-panel org-main matrix">
        <div class="org-bar">
          <div>
            <h2>
              {{ profile.role }}
              <small>可访问 {{ granted.length }} / {{ configurable.length }} 个可配置页面</small>
            </h2>
            <p>
              {{
                role === 'admin'
                  ? '系统管理员拥有所有已启用页面的权限。'
                  : '勾选「查看」开放页面，再选择允许的操作。取消查看会清除该页的其他授权。'
              }}
            </p>
          </div>
          <Input
            v-if="configurable.length > 5"
            v-model:value="query"
            aria-label="搜索菜单"
            placeholder="搜索页面名称"
            allow-clear
            ><template #prefix><Search /></template
          ></Input>
        </div>
        <div v-if="filtered.length" class="org-list">
          <div class="org-row grants org-labels"><span>后台页面</span><span>允许的操作</span></div>
          <div v-for="entry in filtered" :key="entry.key" class="org-row grants options">
            <div class="page-label">
              <component :is="icons[entry.key] ?? Table2" /><strong>{{ entry.title }}</strong>
            </div>
            <div class="org-actions">
              <button v-if="!entry.visible" class="org-link" @click="mode(true)">
                页面已停用，前往菜单设置
              </button>
              <template v-else>
                <Checkbox
                  v-for="op in actionsFor(entry.key)"
                  :key="op.key"
                  :aria-label="entry.title + op.label"
                  :disabled="
                    role === 'admin' || (op.key !== 'view' && !entry.grants[role].includes('view'))
                  "
                  :checked="
                    role === 'admin' ||
                    (entry.grants[role].includes('view') && entry.grants[role].includes(op.key))
                  "
                  @change="toggle(entry, op.key)"
                  >{{ op.label }}</Checkbox
                >
              </template>
            </div>
          </div>
        </div>
        <div v-else class="org-empty">{{ query ? '没有匹配的菜单' : '暂无可配置的页面' }}</div>
        <div class="fixed-access">
          <LockKeyhole />
          <div>
            <strong>仅系统管理员</strong>
            <p>
              此页面{{
                connected
                  ? '、账号管理由系统管理员维护。团队权限在「团队管理」中单独设置。'
                  : '由系统管理员维护。'
              }}
            </p>
          </div>
        </div>
      </section>
    </div>
    <section v-else class="org-panel org-main" :inert="saving">
      <div class="org-bar">
        <div>
          <h2>
            侧栏菜单 <small>已启用 {{ enabled.length }} / {{ entries.length }}</small>
          </h2>
          <p>更改名称、顺序或启用状态会影响所有角色。停用后将无法打开该页，原有授权保留。</p>
        </div>
      </div>
      <div class="org-list">
        <div class="org-row menus org-labels">
          <span>菜单名称</span><span>所属栏目</span><span>排列顺序</span><span>启用</span>
        </div>
        <div class="org-row menus" v-for="(entry, i) of entries" :key="entry.key">
          <div>
            <div class="page-label">
              <component :is="icons[entry.key] ?? Table2" />
              <Input
                v-model:value="entry.title"
                :maxlength="24"
                :aria-label="entry.key + ' 菜单名称'"
                :aria-invalid="!!invalid[i]"
                :status="invalid[i] ? 'error' : undefined"
              />
            </div>
            <p v-if="invalid[i]" role="alert">{{ invalid[i] }}</p>
          </div>
          <span>{{
            isSystem(entry.key)
              ? entry.key === 'access' && connected
                ? '人员与权限'
                : '系统管理'
              : '应用页面'
          }}</span>
          <div class="org-actions">
            <button
              class="org-more"
              :title="'上移' + entry.title"
              :disabled="!canMove(i, -1)"
              @click="move(i, -1)"
            >
              <ArrowUp /></button
            ><button
              class="org-more"
              :title="'下移' + entry.title"
              :disabled="!canMove(i, 1)"
              @click="move(i, 1)"
            >
              <ArrowDown />
            </button>
          </div>
          <div>
            <Switch
              :disabled="entry.key === 'access'"
              v-model:checked="entry.visible"
              :aria-label="'显示' + entry.title"
            />
          </div>
        </div>
      </div>
    </section>
    <Modal
      size="confirm"
      v-model:open="reset"
      :title="connected ? '恢复默认菜单' : '恢复默认菜单与权限'"
      ok-text="恢复"
      @ok="defaults"
      >{{
        connected
          ? '恢复菜单名称、顺序和显示状态。团队方案和原有授权将保留。'
          : '将重置所有角色的权限、菜单名称和顺序。'
      }}点击保存更改后才会生效。</Modal
    >
  </div>
</template>
