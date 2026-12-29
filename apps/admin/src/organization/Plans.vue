<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, Checkbox, Select, Input, Modal, Toast } from '@kit/ui'
import { ShieldCheck, Plus, Pencil, Trash2, ArrowLeft } from '@lucide/vue'
import { api } from '../server'
import { actionsFor, admin, menus } from '../access'
import { problem } from './directory'
import { appliesTo, flatten, type Plan, type Team } from './teams'
const props = defineProps<{ team: Team; standalone?: boolean }>()
const emit = defineEmits(['saved', 'close'])
const plans = computed(() => props.team.plans ?? [])
const nodes = computed(() => flatten(props.team.groups))
const allowed = computed(() => plans.value.filter((p) => !p.delegated).flatMap((p) => p.pages))
const config = computed(() => menus.value.filter((m) => m.key !== 'access'))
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
  props.team.members.filter((m) => !plans.value.some((p) => appliesTo(p, m, nodes.value))),
)
function canSet(key: string, action: string) {
  return (
    (!draft.value?.delegated && admin.value) ||
    allowed.value.some((p) => p.key === key && p.actions.includes(action))
  )
}
function has(key: string, action: string) {
  return !!draft.value?.pages.find((r) => r.key === key)?.actions.includes(action)
}
function toggle(key: string, action: string) {
  const d = draft.value!
  let row = d.pages.find((r) => r.key === key)
  if (!row) {
    d.pages.push({ key, actions: ['view'] })
    return
  }
  if (action === 'view') d.pages = d.pages.filter((r) => r.key !== key)
  else
    row.actions = has(key, action)
      ? row.actions.filter((a) => a !== action)
      : [...row.actions, action]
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
    const { id, name, accounts, groups, pages } = draft.value
    if (!name.trim() || !pages.length) {
      error.value = !name.trim() ? '请填写方案名称' : '请选择至少一个页面'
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
    Toast.success('菜单方案已更新')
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
          >{{ team.name }} <small>{{ team.usePlans ? '按方案授权' : '沿用原权限' }}</small>
        </h2>
        <p>同一人可使用多套方案，权限合并。子组继承上级分组的方案。</p>
      </div>
      <div v-if="!team.archived" class="org-actions">
        <Button v-if="admin && plans.length" @click="switching = true">{{
          team.usePlans ? '停用方案' : '启用方案'
        }}</Button>
        <Button v-if="admin || allowed.length" type="primary" @click="open()"
          ><Plus />新建方案</Button
        >
      </div>
    </div>
    <p class="plan-hint" v-if="admin">
      系统方案限定团队可用的菜单和操作。负责人可以分配方案，也可以在此范围内组合新方案。
    </p>
    <p v-else class="plan-hint">先选「分配」指定使用人，也可以新建方案，只开放部分操作。</p>
    <div v-if="!plans.length" class="org-empty">
      <ShieldCheck />
      <h3>还没有菜单方案</h3>
      <p>
        {{
          admin
            ? '例如新建「字典维护」，勾选页面和操作，交给团队负责人分配。'
            : '请联系系统管理员为本团队开放可用菜单。'
        }}
      </p>
    </div>
    <article v-for="p of plans" :key="p.id" class="scheme">
      <div class="org-bar">
        <h3>
          {{ p.name
          }}<small
            >{{ p.delegated ? '团队方案' : '系统方案' }} ·
            {{ team.members.filter((m) => appliesTo(p, m, nodes)).length }} 人</small
          >
        </h3>
        <div v-if="!team.archived && !(admin && p.delegated)" class="org-actions">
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
      <div v-for="r in p.pages" :key="r.key" class="org-tags">
        <strong>{{ config.find((m) => m.key === r.key)?.title || r.key }}</strong>
        <small v-if="!config.some((m) => m.key === r.key && m.visible)">已停用</small>
        <template v-else
          ><span
            v-for="op in actionsFor(r.key).filter((o) => r.actions.includes(o.key))"
            :key="op.key"
            >{{ op.label
            }}{{
              p.delegated && !allowed.some((a) => a.key === r.key && a.actions.includes(op.key))
                ? '（已收回）'
                : ''
            }}</span
          ></template
        >
      </div>
      <p>
        分组　{{
          nodes
            .filter((n) => p.groups.includes(n.id))
            .map((n) => n.path)
            .join('、') || '未分配'
        }}
      </p>
      <p>
        个人　{{
          team.members
            .filter((m) => p.accounts.includes(m.account))
            .map((m) => m.name)
            .join('、') || '未分配'
        }}
      </p>
    </article>
    <p v-if="team.usePlans && unmatched.length" class="plan-hint">
      未分配方案（{{ unmatched.length }}）　{{ unmatched.map((m) => m.name).join('、') }}
    </p>
    <Modal
      :open="!!draft || !!deleting || switching"
      :title="
        draft
          ? draft.id
            ? admin
              ? '编辑系统方案'
              : locked
                ? '分配方案'
                : '编辑与分配方案'
            : '新建菜单方案'
          : deleting
            ? '删除菜单方案'
            : team.usePlans
              ? '停用团队方案'
              : '启用团队方案'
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
              placeholder="如 设计组 · 字典维护"
              :maxlength="48"
              :disabled="!!locked"
          /></label>
          <strong>可访问的页面与操作</strong>
          <p v-if="admin">
            日志、字典和系统设置是全平台数据。开放后，负责人可将相应操作分配给团队成员。
          </p>
          <div
            class="org-right"
            v-for="m in config.filter(
              (m) => admin || allowed.some((a) => a.key === m.key) || has(m.key, 'view'),
            )"
            :key="m.key"
          >
            <div>{{ m.title }} <small v-if="!m.visible">全局已停用</small></div>
            <Checkbox
              v-for="op of actionsFor(m.key)"
              :key="op.key"
              :aria-label="m.title + op.label"
              :checked="has(m.key, op.key)"
              :disabled="
                !!locked ||
                (!has(m.key, op.key) &&
                  (!m.visible ||
                    !canSet(m.key, op.key) ||
                    (op.key !== 'view' && !has(m.key, 'view'))))
              "
              @change="toggle(m.key, op.key)"
              >{{ op.label }}</Checkbox
            >
          </div>
          <div v-if="!admin" class="org-fields">
            <label
              >分配给分组<Select
                v-model:value="draft.groups"
                mode="multiple"
                option-filter-prop="label"
                placeholder="所选分组及下级成员自动获得权限"
                :options="nodes.map((n) => ({ value: n.id, label: n.path }))"
            /></label>
            <label
              >直接分配给个人<Select
                v-model:value="draft.accounts"
                mode="multiple"
                option-filter-prop="label"
                placeholder="可选多个账号"
                :options="
                  team.members.map((m) => ({
                    value: m.account,
                    label: m.name === m.account ? m.name : m.name + ' · @' + m.account,
                  }))
                "
            /></label>
          </div>
          <p>
            覆盖 {{ team.members.filter((m) => appliesTo(draft!, m, nodes)).length }} 人 ·
            {{ team.usePlans ? '保存后立即生效' : '需启用团队方案后生效' }}
          </p>
        </fieldset>
        <p v-else-if="deleting">
          确定删除「{{ deleting.name }}」？仅通过该方案获得的权限将被收回。
        </p>
        <p v-else>
          {{
            team.usePlans
              ? '停用后，新账号将失去方案授予的菜单，旧账号将恢复原有系统权限。'
              : '启用后，团队成员将仅能使用分配给自己的菜单。未分配方案的账号仍可进入工作台、个人中心和团队页。'
          }}
        </p>
        <p role="alert" v-if="error">{{ error }}</p>
        <div class="org-submit">
          <Button @click="close" :disabled="busy">取消</Button
          ><Button html-type="submit" type="primary" :danger="!!deleting" :loading="busy">{{
            draft ? '保存方案' : deleting ? '确认删除' : '确认切换'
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
  padding: 18px 0;
  border-top: 1px solid var(--line);
  display: grid;
  gap: 10px;
  overflow-wrap: anywhere;
}
.scheme strong {
  font-size: 13px;
  margin-right: 8px;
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
