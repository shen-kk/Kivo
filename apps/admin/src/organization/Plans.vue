<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, Select, Input, Modal, Toast } from '@kit/ui'
import GrantPicker from './GrantPicker.vue'
import {
  UsersRound,
  LayoutGrid,
  Monitor,
  ShieldCheck,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
} from '@lucide/vue'
import { api } from '../server'
import { actionsFor, admin, menus } from '../access'
import { problem } from './directory'
import { appliesTo, flatten, type Plan, type Team } from './teams'
const props = defineProps<{ team: Team; standalone?: boolean }>()
const emit = defineEmits(['saved', 'close'])
const plans = computed(() => props.team.plans ?? [])
const nodes = computed(() => flatten(props.team.groups))
const allowed = computed(() => plans.value.filter((p) => !p.delegated).flatMap((p) => p.pages))
const config = computed(() => {
  const entries: { key: string; title: string; visible: boolean }[] = menus.value.filter(
    (m) => m.key !== 'access',
  )
  for (const app of props.team.desktopApps ?? [])
    entries.push({ key: 'desktop:' + app.id, title: app.name, visible: true })
  for (const page of plans.value.flatMap((p) => p.pages))
    if (!entries.some((m) => m.key === page.key))
      entries.push({ key: page.key, title: page.key, visible: false })
  return entries
})
function actions(key: string) {
  return key.startsWith('desktop:') ? [{ key: 'view', label: '打开' }] : actionsFor(key)
}
const activeMenus = computed(() =>
  config.value.filter((m) => m.visible && allowed.value.some((a) => a.key === m.key)),
)
const paused = computed(() => allowed.value.length > 0 && !props.team.usePlans)
const recipients = computed(() => props.team.members.filter((m) => m.account !== props.team.owner))
const draft = ref<Plan>()
const deleting = ref<Plan>()
const switching = ref(false),
  busy = ref(false),
  error = ref('')
const locked = computed(() => !admin.value && draft.value?.id && !draft.value.delegated)
function open(p?: Plan) {
  error.value = ''
  draft.value = p
    ? JSON.parse(JSON.stringify(p))
    : { id: '', name: '', accounts: [], groups: [], pages: [], delegated: !admin.value }
}
const unmatched = computed(() =>
  recipients.value.filter((m) => !plans.value.some((p) => appliesTo(p, m, nodes.value))),
)
const choices = computed(() =>
  config.value
    .filter((m) => {
      if (locked.value) return draft.value?.pages.some((p) => p.key === m.key)
      return (
        admin.value ||
        allowed.value.some((a) => a.key === m.key) ||
        draft.value?.pages.some((p) => p.key === m.key)
      )
    })
    .map((m) => ({
      ...m,
      actions: actions(m.key).map((op) => ({
        ...op,
        allowed:
          admin.value || allowed.value.some((a) => a.key === m.key && a.actions.includes(op.key)),
      })),
    })),
)
const keyword = ref('')
const matches = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return plans.value
  const keys = new Set(
    config.value.filter((m) => m.title.toLowerCase().includes(q)).map((m) => m.key),
  )
  return plans.value.filter(
    (p) => p.name.toLowerCase().includes(q) || p.pages.some((r) => keys.has(r.key)),
  )
})
const owner = computed(() => props.team.members.find((m) => m.account === props.team.owner))
const kinds = [
  { desktop: false, label: '后台菜单', icon: LayoutGrid },
  { desktop: true, label: '桌面应用', icon: Monitor },
]
function sections(rows: Plan['pages']) {
  return kinds
    .map((kind) => ({
      ...kind,
      rows: rows.filter((r) => r.key.startsWith('desktop:') === kind.desktop),
    }))
    .filter((section) => section.rows.length)
}
function close() {
  if (busy.value) return
  draft.value = undefined
  deleting.value = undefined
  switching.value = false
  error.value = ''
}
async function submit() {
  if (busy.value) return
  let command: object
  if (draft.value) {
    const { id, accounts, groups, pages } = draft.value
    let name = draft.value.name.trim()
    if (!pages.length) {
      error.value = '请至少选择一个菜单或应用'
      return
    }
    if (admin.value && !name) {
      const first =
        config.value.find((m) => m.key === pages[0].key)?.title.slice(0, 36) || '菜单授权'
      const base = pages.length > 1 ? first + '等' + pages.length + '项' : first
      name = base
      for (
        let i = 2;
        plans.value.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase());
        i++
      )
        name = base + ' ' + i
    }
    if (!name) {
      error.value = '请填写方案名称'
      return
    }
    command = { action: 'plan', id: id || undefined, plan: { name, accounts, groups, pages } }
  } else if (deleting.value) command = { action: 'deletePlan', id: deleting.value.id }
  else command = { action: 'usePlans', enabled: !props.team.usePlans }
  busy.value = true
  try {
    await api('admin/teams/' + props.team.id, 'PUT', { ...command, revision: props.team.revision })
    busy.value = false
    close()
    keyword.value = ''
    Toast.success(admin.value ? '团队菜单授权已更新' : '菜单方案已更新')
    emit('saved')
  } catch (e) {
    error.value = problem(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="org-panel org-main org-plans">
    <div class="org-bar">
      <div>
        <h2>
          <button v-if="!standalone" class="org-more" aria-label="返回成员" @click="emit('close')">
            <ArrowLeft /></button
          >{{ team.name }}
          <small>{{
            team.archived
              ? '已归档'
              : paused
                ? '已暂停'
                : activeMenus.length
                  ? '已开放 ' + activeMenus.length + ' 项功能'
                  : '尚未开放'
          }}</small>
        </h2>
        <p v-if="admin && owner">
          负责人 <b>{{ owner.name }}</b> 可使用团队已开放的功能，并按分组或个人分配给成员。
        </p>
        <p v-else-if="admin">请先在账号管理中指定团队负责人，再由负责人分配成员权限。</p>
        <p v-else>可直接分配系统授权，也可组合新方案。子组自动继承上级分组的权限。</p>
      </div>
      <div v-if="!team.archived" class="org-actions">
        <Button v-if="admin && allowed.length" @click="switching = true">{{
          team.usePlans ? '暂停授权' : '恢复授权'
        }}</Button>
        <Button v-if="admin || (team.usePlans && activeMenus.length)" type="primary" @click="open()"
          ><Plus />{{ admin ? '分配菜单' : '新建方案' }}</Button
        >
      </div>
    </div>
    <p class="plan-hint" v-if="paused">团队菜单已暂停，恢复后原有分配才会生效。</p>
    <p v-else-if="plans.length && !activeMenus.length" class="plan-hint">
      当前没有可用菜单，原有成员方案暂不生效。
    </p>
    <div v-if="!plans.length" class="org-empty">
      <ShieldCheck />
      <h3>尚未分配菜单</h3>
      <p>
        {{
          admin
            ? '点击「分配菜单」，选择团队需要的后台菜单和应用。'
            : '请联系系统管理员为本团队开放可用菜单。'
        }}
      </p>
    </div>
    <Input
      v-if="plans.length > 3 || keyword"
      class="org-filter"
      v-model:value="keyword"
      aria-label="搜索方案或功能"
      placeholder="搜索方案或功能"
      allow-clear
    />
    <p v-if="plans.length && !matches.length" class="org-empty">没有匹配的方案</p>
    <article v-for="p of matches" :key="p.id" class="scheme">
      <div class="org-bar">
        <h3>
          <ShieldCheck />{{ p.name
          }}<span class="plan-type">{{ p.delegated ? '团队方案' : '系统授权' }}</span>
        </h3>
        <div v-if="!team.archived && (admin ? !p.delegated : !paused)" class="org-actions">
          <button class="org-link" @click="open(p)">
            <Pencil />{{ admin ? '编辑' : !p.delegated ? '分配' : '编辑与分配' }}</button
          ><button
            v-if="admin || p.delegated"
            class="org-more"
            :aria-label="'删除方案 ' + p.name"
            @click="deleting = p"
          >
            <Trash2 />
          </button>
        </div>
      </div>
      <div class="scope-grid">
        <div v-for="kind in sections(p.pages)" :key="kind.label" class="scope-block">
          <h4>
            <component :is="kind.icon" :size="16" />{{ kind.label }}
            <small>{{ kind.rows.length }}</small>
          </h4>
          <div v-for="r in kind.rows" :key="r.key" class="org-tags">
            <strong>{{ config.find((m) => m.key === r.key)?.title || r.key }}</strong>
            <small v-if="!config.some((m) => m.key === r.key && m.visible)">已停用</small>
            <template v-else>
              <span
                v-for="op in actions(r.key).filter((o) => r.actions.includes(o.key))"
                :key="op.key"
              >
                {{ op.label
                }}{{
                  p.delegated && !allowed.some((a) => a.key === r.key && a.actions.includes(op.key))
                    ? '（已收回）'
                    : ''
                }}
              </span>
            </template>
          </div>
        </div>
      </div>
      <footer>
        <UsersRound :size="16" />
        <strong>已分配成员 {{ recipients.filter((m) => appliesTo(p, m, nodes)).length }} 人</strong>
        <span v-if="p.groups.length"
          >分组 ·
          {{
            nodes
              .filter((n) => p.groups.includes(n.id))
              .map((n) => n.path)
              .join('、')
          }}</span
        >
        <span v-if="p.accounts.some((a) => a !== team.owner)"
          >个人 ·
          {{
            recipients
              .filter((m) => p.accounts.includes(m.account))
              .map((m) => m.name)
              .join('、')
          }}</span
        >
      </footer>
    </article>
    <p v-if="team.usePlans && activeMenus.length && unmatched.length" class="plan-hint">
      未分配方案（{{ unmatched.length }}）　{{ unmatched.map((m) => m.name).join('、') }}
    </p>
    <Modal
      :open="!!draft || !!deleting || switching"
      :title="
        draft
          ? draft.id
            ? admin
              ? '调整「' + team.name + '」的菜单授权'
              : locked
                ? '分配方案'
                : '编辑与分配方案'
            : admin
              ? '为「' + team.name + '」分配菜单'
              : '新建菜单方案'
          : deleting
            ? '删除菜单方案'
            : team.usePlans
              ? '暂停团队授权'
              : '恢复团队授权'
      "
      :footer="null"
      :size="draft ? 'wide' : 'confirm'"
      @cancel="close"
    >
      <form class="org-form" @submit.prevent="submit">
        <fieldset v-if="draft" :disabled="busy">
          <label
            >方案名称<Input
              v-model:value="draft.name"
              :placeholder="admin ? '留空则根据所选功能命名' : '请输入方案名称'"
              :maxlength="48"
              :disabled="!!locked"
          /></label>
          <GrantPicker v-model="draft.pages" :entries="choices" :locked="!!locked" />
          <p
            v-if="
              admin && draft.pages.some((p) => ['settings', 'logs', 'dictionaries'].includes(p.key))
            "
            class="warning"
          >
            所选系统功能涉及全平台数据，请核对操作权限。
          </p>
          <div v-if="!admin" class="org-fields">
            <label
              >分配给分组<Select
                v-model:value="draft.groups"
                mode="multiple"
                option-filter-prop="label"
                placeholder="请选择分组，包含下级分组"
                :options="nodes.map((n) => ({ value: n.id, label: n.path }))"
            /></label>
            <label
              >直接分配给个人<Select
                v-model:value="draft.accounts"
                mode="multiple"
                option-filter-prop="label"
                placeholder="请选择成员，可多选"
                :options="
                  team.members
                    .filter((m) => m.account !== team.owner || draft!.accounts.includes(m.account))
                    .map((m) => ({
                      value: m.account,
                      label: m.name === m.account ? m.name : m.name + ' · @' + m.account,
                    }))
                "
            /></label>
          </div>
          <p v-if="paused">此团队已暂停授权，恢复后生效。</p>
          <p v-else-if="admin">保存后，负责人可使用所选功能并分配给成员。</p>
          <p v-else>
            保存后将分配给
            {{ recipients.filter((m) => appliesTo(draft!, m, nodes)).length }} 名成员。
          </p>
        </fieldset>
        <p v-else-if="deleting">
          确定删除「{{ deleting.name }}」？仅通过该方案获得的权限将被收回。
        </p>
        <p v-else>
          {{
            team.usePlans
              ? '暂停后，负责人和成员都无法使用团队授权的菜单和应用。已有分配将保留。'
              : '恢复后，负责人可使用已开放的功能，成员按原有方案获得权限。'
          }}
        </p>
        <p role="alert" v-if="error">{{ error }}</p>
        <div class="org-submit">
          <span class="picked" v-if="draft">已选 {{ draft.pages.length }} 项功能</span>
          <Button @click="close" :disabled="busy">取消</Button
          ><Button html-type="submit" type="primary" :danger="!!deleting" :loading="busy">{{
            draft
              ? admin
                ? '保存授权'
                : locked
                  ? '保存分配'
                  : '保存方案'
              : deleting
                ? '确认删除'
                : '确认切换'
          }}</Button>
        </div>
      </form>
    </Modal>
  </section>
</template>
<style scoped>
.org-plans {
  grid-column: 2/-1;
}
.scheme {
  margin-top: 18px;
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-radius: 12px;
  display: grid;
  gap: 16px;
  overflow-wrap: anywhere;
}
.scheme h3 svg {
  color: var(--primary);
}
.plan-type {
  color: var(--primary);
  background: var(--tint);
  font-size: 12px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 6px;
}
.scope-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
  gap: 12px;
}
.scope-block {
  background: color-mix(in srgb, var(--bg) 74%, var(--surface));
  border-radius: 9px;
  padding: 14px 16px;
  min-width: 0;
}
.scope-block h4,
footer {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 13px;
}
.scope-block h4 {
  font-weight: 550;
}
.scope-block h4 small {
  margin-left: auto;
}
.scope-block .org-tags {
  margin-top: 10px;
}
.scope-block .org-tags span {
  background: var(--surface);
  color: var(--primary);
}
.scope-block strong {
  font-size: 14px;
  font-weight: 550;
  margin-right: 8px;
}
footer {
  flex-wrap: wrap;
}
footer strong {
  font-weight: 500;
  color: var(--ink);
}
footer span {
  border-left: 1px solid var(--line);
  padding-left: 10px;
}
.picked {
  font-size: 13px;
  margin-right: auto;
  color: var(--primary);
}
@container org-dialog (max-width:390px) {
  .picked {
    display: none;
  }
}
@container (max-width:510px) {
  .scheme {
    padding: 12px;
    gap: 12px;
  }
  .scope-block {
    padding: 12px;
  }
}
.plan-hint {
  margin: 16px 0;
  padding: 12px 16px;
  background: var(--hover);
  border-radius: 8px;
}
@container directory (max-width:740px) {
  .org-plans {
    grid-column: 1/-1;
  }
}
</style>
