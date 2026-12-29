<script setup lang="ts">
import { computed, ref } from 'vue'
import { Checkbox, Input } from '@kit/ui'
import { LayoutGrid, Monitor, Search, SearchX } from '@lucide/vue'
import type { Plan } from './teams'

const props = defineProps<{
  entries: {
    key: string
    title: string
    visible: boolean
    actions: { key: string; label: string; allowed: boolean }[]
  }[]
  locked: boolean
}>()
const pages = defineModel<Plan['pages']>({ required: true })
const filter = ref('all')
const search = ref('')
const selected = computed(() => new Map(pages.value.map((p) => [p.key, p.actions])))
const has = (key: string, action: string) => !!selected.value.get(key)?.includes(action)
const desktop = (key: string) => key.startsWith('desktop:')
const filters = computed(() => [
  { key: 'all', label: '全部' },
  ...(props.entries.some((e) => desktop(e.key))
    ? [
        { key: 'menu', label: '后台菜单' },
        { key: 'desktop', label: '桌面应用' },
      ]
    : []),
  { key: 'selected', label: '已选 ' + pages.value.length },
])
const results = computed(() => {
  const term = search.value.trim().toLowerCase()
  return props.entries.filter(({ key, title }) => {
    if (!title.toLowerCase().includes(term) && !key.includes(term)) return false
    if (filter.value === 'selected') return selected.value.has(key)
    return filter.value === 'all' || (filter.value === 'desktop') === desktop(key)
  })
})
function toggle(key: string, action: string) {
  const row = pages.value.find((p) => p.key === key)
  if (!row) pages.value = [...pages.value, { key, actions: ['view'] }]
  else if (action === 'view') pages.value = pages.value.filter((p) => p.key !== key)
  else
    row.actions = has(key, action)
      ? row.actions.filter((a) => a !== action)
      : [...row.actions, action]
}
</script>
<template>
  <section class="picker" aria-label="功能权限">
    <div class="org-bar">
      <div class="org-tabs" role="group" aria-label="筛选功能">
        <button
          v-for="item in filters"
          :key="item.key"
          type="button"
          :aria-pressed="filter === item.key"
          @click="filter = item.key"
        >
          {{ item.label }}
        </button>
      </div>
      <Input
        v-model:value="search"
        allow-clear
        placeholder="搜索功能名称"
        aria-label="搜索功能名称"
        @press-enter.prevent
      >
        <template #prefix><Search /></template>
      </Input>
    </div>
    <div class="choices">
      <div v-for="m in results" :key="m.key" class="choice" :class="{ chosen: has(m.key, 'view') }">
        <div class="feature">
          <component :is="desktop(m.key) ? Monitor : LayoutGrid" />
          <strong>{{ m.title }}</strong>
          <small v-if="!m.visible">已停用</small>
          <small v-else>{{ desktop(m.key) ? '桌面应用' : '后台菜单' }}</small>
        </div>
        <div class="ops">
          <Checkbox
            v-for="op in m.actions"
            :key="op.key"
            :class="'op-' + op.key"
            :aria-label="m.title + op.label"
            :checked="has(m.key, op.key)"
            :disabled="
              locked ||
              (!has(m.key, op.key) &&
                (!m.visible || !op.allowed || (op.key !== 'view' && !has(m.key, 'view'))))
            "
            @change="toggle(m.key, op.key)"
            >{{ op.label }}</Checkbox
          >
        </div>
      </div>
      <p v-if="!results.length">
        <SearchX />{{
          search.trim()
            ? '没有匹配的功能'
            : filter === 'selected'
              ? '还没有选择功能'
              : '暂无可用功能'
        }}
      </p>
    </div>
  </section>
</template>
<style scoped>
.picker {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.picker :deep(.ant-input-affix-wrapper) {
  width: min(225px, 100%);
}
.picker :deep(.ant-input-prefix) {
  color: var(--muted);
  margin-right: 6px;
}
.choices {
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: auto;
  max-height: 38dvh;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}
.choice,
.feature,
.ops,
.choices p {
  display: flex;
  align-items: center;
  gap: 10px;
}
.choice {
  padding: 14px 16px;
  justify-content: space-between;
  flex-wrap: wrap;
}
.choice + .choice {
  border-top: 1px solid var(--line);
}
.feature {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--muted);
}
.feature strong {
  font-weight: 550;
  color: var(--ink);
}
.feature small {
  font-size: 12px;
  white-space: nowrap;
}
.chosen {
  background: color-mix(in srgb, var(--primary) 4%, var(--surface));
}
.chosen .feature svg {
  color: var(--primary);
}
.ops {
  flex-wrap: wrap;
  gap: 8px 14px;
}
.ops :deep(.ant-checkbox-wrapper) {
  margin: 0;
}
.choices p {
  justify-content: center;
  padding: 32px 12px;
}
@container org-dialog (min-width:611px) {
  .choice {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 24em;
  }
  .choices:has(.op-export) .choice {
    grid-template-columns: minmax(0, 1fr) 28em;
  }
  .ops {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0;
  }
  .choices:has(.op-export) .ops {
    grid-template-columns: repeat(5, 1fr);
  }
  .ops .op-edit {
    grid-column: 3;
  }
  .ops .op-delete {
    grid-column: 4;
  }
  .ops .op-export {
    grid-column: 5;
  }
}
@container org-dialog (max-width:610px) {
  .picker .org-bar {
    gap: 8px;
  }
  .picker :deep(.ant-input-affix-wrapper) {
    width: 100%;
  }
  .picker .org-tabs button {
    padding: 5px 7px;
    font-size: 12px;
  }
  .choice {
    padding: 12px;
  }
  .ops {
    gap: 8px;
  }
}
</style>
