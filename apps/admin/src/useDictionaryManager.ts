import { computed, ref, shallowRef } from 'vue'
import { Toast } from '@kit/ui'
import type { DictionaryOption as Option } from '@kit/pro'
import { dictionaries, type Dictionary, type Summary } from './api/dictionaries'

export const tones = { default: '默认', primary: '主题色', good: '成功', warn: '警告', bad: '危险' }
function item(label = '', value = '', tone: Option['tone'] = 'default'): Option {
  return { label, value, tone, enabled: true }
}
export const starters = [
  {
    code: 'priority',
    name: '优先级',
    items: [
      item('低', 'low', 'good'),
      item('普通', 'normal', 'primary'),
      item('高', 'high', 'warn'),
      item('紧急', 'urgent', 'bad'),
    ],
  },
  { code: 'yes_no', name: '是否', items: [item('是', '1', 'good'), item('否', '0')] },
  {
    code: 'channel',
    name: '来源渠道',
    items: [item('网站', 'web', 'primary'), item('移动端', 'app', 'good'), item('线下', 'offline')],
  },
]
export const titles = {
  create: '新建字典',
  edit: '编辑字典',
  remove: '删除字典',
  add: '新增选项',
  change: '编辑选项',
  drop: '删除选项',
  batch: '批量添加',
  sort: '调整顺序',
  usage: '接入示例',
}
type Dialog = keyof typeof titles
function matches(query: string, ...fields: string[]) {
  return fields.some((text) => text.toLowerCase().includes(query.trim().toLowerCase()))
}
function checkItems(items: Option[]) {
  if (items.length > 500) throw Error('每个字典最多 500 个选项')
  const labels = new Set(),
    values = new Set()
  for (const { label, value } of items) {
    if (!label || label.length > 64) throw Error('选项名称需要 1 至 64 个字符')
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value))
      throw Error('选项值须以字母或数字开头，可用字母、数字、点、下划线和短横线，最多 64 位')
    if (values.has(value)) throw Error('选项值「' + value + '」已存在')
    if (labels.has(label)) throw Error('选项名称「' + label + '」已存在')
    labels.add(label)
    values.add(value)
  }
}
function batchItems(input: string) {
  if (!input.trim()) throw Error('请先填写选项')
  return input
    .trim()
    .split(/\r?\n/)
    .map((line, i) => {
      const match = line.trim().match(/^([^\s,，]+)[\s,，]+(.+)$/)
      if (!match) throw Error('第 ' + (i + 1) + ' 行请按「选项值 名称」填写')
      return item(match[2].trim(), match[1])
    })
}
export function useDictionaryManager() {
  const catalog = shallowRef<Summary[]>([])
  const current = shallowRef<Dictionary>()
  const code = ref(''),
    query = ref(''),
    keyword = ref('')
  const filter = ref<'all' | 'enabled' | 'disabled'>('all')
  const groups = computed(() =>
    catalog.value.filter((row) => matches(query.value, row.name, row.code)),
  )
  const items = computed(
    () =>
      current.value?.items.filter(
        (i) =>
          matches(keyword.value, i.label, i.value) &&
          (filter.value === 'all' || i.enabled === (filter.value === 'enabled')),
      ) ?? [],
  )
  const enabled = computed(() => current.value?.items.filter((i) => i.enabled) ?? [])
  const loading = ref(false),
    saving = ref(false),
    failure = ref(''),
    error = ref('')
  const dialog = ref<Dialog>()
  const meta = ref({ name: '', code: '', note: '' })
  const draft = ref(item())
  const batch = ref('')
  const order = ref<{ id: string; label: string }[]>([])
  const seed = ref<Option[]>([])
  const template = ref('')
  function chooseTemplate(key: string) {
    const previous = starters.find((s) => s.code === template.value)
    const next = starters.find((s) => s.code === key)
    if (!meta.value.name || meta.value.name === previous?.name) meta.value.name = next?.name ?? ''
    if (!meta.value.code || meta.value.code === previous?.code) meta.value.code = next?.code ?? ''
    template.value = key
    seed.value = next?.items ?? []
  }
  const sample = ref<string>()
  const example = computed(() => {
    if (!current.value) return ''
    const { code, name } = current.value
    const key = ['name', 'status', 'id', 'date', 'constructor'].includes(code)
      ? code + '_code'
      : code
    return (
      "{ key: '" +
      key +
      "', label: " +
      JSON.stringify(name) +
      ", dictionary: '" +
      code +
      "', searchable: true }"
    )
  })
  function clearFilter() {
    keyword.value = ''
    filter.value = 'all'
  }
  let sequence = 0
  async function load(id = code.value, refresh = true) {
    if (saving.value) return
    const turn = ++sequence
    loading.value = true
    failure.value = ''
    if (code.value !== id) clearFilter()
    code.value = id
    current.value = undefined
    try {
      if (refresh) {
        const list = await dictionaries.list()
        if (turn !== sequence) return
        catalog.value = list
        if (!list.some((row) => row.code === id)) code.value = list[0]?.code ?? ''
      }
      if (code.value) {
        const detail = await dictionaries.detail(code.value)
        if (turn === sequence) current.value = detail
      }
    } catch {
      if (turn === sequence) failure.value = '字典加载失败，请检查网络或访问权限。'
    } finally {
      if (turn === sequence) loading.value = false
    }
  }
  function open(mode: Dialog, option?: Option, starter?: (typeof starters)[number]) {
    if (loading.value || saving.value) return
    const d = current.value
    error.value = ''
    dialog.value = mode
    template.value = starter?.code ?? ''
    seed.value = starter?.items ?? []
    meta.value =
      mode === 'create'
        ? { name: starter?.name ?? '', code: starter?.code ?? '', note: '' }
        : { name: d?.name ?? '', code: d?.code ?? '', note: d?.note ?? '' }
    draft.value = option ? { ...option } : item()
    batch.value = ''
    sample.value = undefined
    if (mode === 'sort')
      order.value = d!.items.map((i) => ({ id: i.value, label: i.label + ' · ' + i.value }))
  }
  async function run(action: () => Promise<Dictionary | undefined>, message: string) {
    if (saving.value || loading.value) return
    saving.value = true
    error.value = ''
    let removed = false
    try {
      const result = await action()
      dialog.value = undefined
      if (result) {
        const { name, code: id, items } = result
        if (code.value !== id || !matches(query.value, name, id)) query.value = ''
        current.value = result
        code.value = id
        const next = catalog.value.filter((d) => d.code !== id)
        next.push({ name, code: id, count: items.length })
        catalog.value = next.sort((a, b) => a.code.localeCompare(b.code, 'en'))
        failure.value = ''
      } else removed = true
      Toast.success({ key: 'dictionary-saved', content: message, duration: 1.4 })
    } catch (e) {
      const reason = e instanceof Error ? e.message : '保存失败，请重试'
      if (dialog.value) error.value = reason
      else Toast.error(reason)
    } finally {
      saving.value = false
    }
    if (removed) await load('')
  }
  function toggle(option: Option) {
    const d = current.value!
    return run(
      () =>
        dictionaries.save({
          ...d,
          items: d.items.map((i) => (i === option ? { ...i, enabled: !i.enabled } : i)),
        }),
      option.enabled ? '已停用' : '已启用',
    )
  }
  function submit() {
    const mode = dialog.value
    const d = current.value
    return run(
      async () => {
        if (mode === 'create' || mode === 'edit') {
          const { name, code, note } = meta.value
          if (!name.trim()) throw Error('请输入字典名称')
          if (!/^[a-z][a-z0-9_-]{0,63}$/.test(code))
            throw Error('编码须以小写字母开头，可用小写字母、数字、下划线和短横线，最多 64 位')
          if (mode === 'create') {
            const result = await dictionaries.create({ name, code, note, items: seed.value })
            clearFilter()
            return result
          }
          return dictionaries.save({ ...d!, name, note })
        }
        if (!d) throw Error('请重新选择字典')
        if (mode === 'remove') {
          await dictionaries.remove(d)
          return
        }
        const option = {
          ...draft.value,
          label: draft.value.label.trim(),
          value: draft.value.value.trim(),
        }
        let next: Option[]
        if (mode === 'add') next = [...d.items, option]
        else if (mode === 'change')
          next = d.items.map((i) => (i.value === option.value ? option : i))
        else if (mode === 'drop') next = d.items.filter((i) => i.value !== option.value)
        else if (mode === 'batch') next = [...d.items, ...batchItems(batch.value)]
        else if (mode === 'sort') {
          const map = new Map(d.items.map((i) => [i.value, i]))
          next = order.value.map((row) => map.get(row.id)!)
        } else throw Error('操作无效')
        checkItems(next)
        const result = await dictionaries.save({ ...d, items: next })
        if (mode === 'add' || mode === 'batch') clearFilter()
        return result
      },
      mode === 'remove' || mode === 'drop' ? '已删除' : mode === 'create' ? '字典已创建' : '已保存',
    )
  }
  void load()
  return {
    catalog,
    current,
    code,
    query,
    keyword,
    filter,
    groups,
    items,
    enabled,
    loading,
    saving,
    failure,
    error,
    dialog,
    meta,
    draft,
    batch,
    order,
    seed,
    template,
    chooseTemplate,
    sample,
    example,
    clearFilter,
    load,
    open,
    toggle,
    submit,
  }
}
