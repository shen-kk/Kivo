import { inject, provide, shallowReactive, ref, watch, type InjectionKey } from 'vue'
import { dictionaryLoader, type DictionaryOption, type Field } from './index'

const scope: InjectionKey<ReturnType<typeof createOptions>> = Symbol('listDictionaries')

// Share one snapshot across a list's search, table, detail and edit views.
export function useDictionaries(fields: () => Field[], owner = false) {
  if (!owner) {
    const shared = inject(scope, null)
    if (shared) return shared
  }
  const options = createOptions(fields)
  if (owner) provide(scope, options)
  return options
}
function createOptions(fields: () => Field[]) {
  const load = inject(dictionaryLoader, null)
  const values = shallowReactive(new Map<string, DictionaryOption[]>())
  const failed = ref<string[]>([])
  const loading = ref(false)
  let generation = 0
  const codes = () => [...new Set(fields().flatMap((f) => (f.dictionary ? [f.dictionary] : [])))]
  async function reload() {
    const version = ++generation
    const requested = codes()
    failed.value = []
    values.clear()
    loading.value = requested.length > 0
    await Promise.all(
      requested.map(async (code) => {
        try {
          if (!load) throw Error()
          const items = await load(code)
          if (version === generation) values.set(code, items)
        } catch {
          if (version === generation) failed.value.push(code)
        }
      }),
    )
    if (version === generation) loading.value = false
  }
  watch(() => codes().join(','), reload, { immediate: true })
  function find(field: Field, value: string) {
    return field.dictionary
      ? values.get(field.dictionary)?.find((i) => i.value === value)
      : undefined
  }
  function choices(field: Field, current?: string) {
    if (!field.dictionary)
      return (field.options ?? []).map((value) => ({ label: value, value, disabled: false }))
    const list = values.get(field.dictionary) ?? []
    const active = list
      .filter((i) => i.enabled)
      .map((i) => ({ label: i.label, value: i.value, disabled: false }))
    if (current && !active.some((i) => i.value === current)) {
      const item = find(field, current)
      active.push({
        label: item ? item.label + '（已停用）' : current,
        value: current,
        disabled: true,
      })
    }
    return active
  }
  return { find, choices, failed, loading, reload }
}
