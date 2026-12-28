import { computed, ref, watch, type Ref } from 'vue'
export type Account = {
  teams?: { id: string; name: string }[]
  id: string
  name: string
  role: string
  enabled: boolean
  lastLogin: number | null
  revision: number
}
export function problem(e: unknown) {
  return e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : '无法连接服务，请检查网络后重试'
}
export function useSearch<T extends { name: string }>(source: Ref<T[]>, key: (v: T) => string) {
  const query = ref(''),
    page = ref(1)
  const filtered = computed(() =>
    source.value.filter((item) =>
      (item.name + ' ' + key(item)).toLowerCase().includes(query.value.trim().toLowerCase()),
    ),
  )
  const size = 12
  watch(filtered, () => {
    page.value = 1
  })
  return {
    query,
    page,
    size,
    total: computed(() => filtered.value.length),
    items: computed(() => filtered.value.slice((page.value - 1) * size, page.value * size)),
  }
}
