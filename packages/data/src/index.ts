export type Item = { id: string; name: string; status: string; [key: string]: string }
export type Filters = { q: string; status: string; criteria?: Record<string, string> }
export type Query = Filters & { page: number; size: number }
export type Result = { items: Item[]; total: number; counts: number[] }
export interface Source {
  list(query: Query, signal: AbortSignal): Promise<Result>
  save(row: Item): Promise<void>
  remove(id: string): Promise<void>
}
export function search(
  rows: Item[],
  statuses: string[],
  query: Query,
  exactKeys: string[] = [],
): Result {
  const { q, status, page, size } = query
  const term = q.trim().toLowerCase()
  const criteria = Object.entries(query.criteria ?? {})
    .map(([key, value]) => {
      const exact = exactKeys.includes(key)
      return [key, exact ? value : value.trim().toLowerCase(), exact] as const
    })
    .filter(([, value]) => value)
  const start = (page - 1) * size
  const totals = new Map<string, number>()
  const items: Item[] = []
  let total = 0
  for (const row of rows) {
    totals.set(row.status, (totals.get(row.status) ?? 0) + 1)
    if (status && row.status !== status) continue
    if (
      criteria.some(
        ([key, value, exact]) =>
          !Object.hasOwn(row, key) ||
          (exact ? row[key] !== value : !row[key].toLowerCase().includes(value)),
      )
    )
      continue
    if (term && !Object.values(row).some((value) => value.toLowerCase().includes(term))) continue
    if (total >= start && items.length < size) items.push(row)
    total++
  }
  return {
    items,
    total,
    counts: [rows.length, ...statuses.map((s) => totals.get(s) ?? 0)],
  }
}
export function save(rows: Item[], item: Item) {
  const i = rows.findIndex((r) => r.id === item.id)
  if (i < 0) rows.unshift(item)
  else rows[i] = item
}
export function makeSource(
  key: string,
  statuses: string[],
  base = '',
  exactKeys: string[] = [],
): Source {
  if (base) {
    const url = base.replace(/\/$/, '') + '/' + key
    async function send(path: string, init?: RequestInit) {
      const response = await fetch(url + path, init)
      if (!response.ok) throw Error('接口返回 ' + response.status)
      return response.json()
    }
    return {
      list: ({ q, status, page, size, criteria }, signal) => {
        const params = new URLSearchParams({ q, status, page: String(page), size: String(size) })
        for (const [key, value] of Object.entries(criteria ?? {})) {
          if (value.trim()) params.set('filter[' + key + ']', value.trim())
        }
        return send('?' + params.toString(), { signal })
      },
      save: async (row) => {
        await send('', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(row),
        })
      },
      remove: async (id) => {
        await send('/' + encodeURIComponent(id), { method: 'DELETE' })
      },
    }
  }
  const cache = 'kit.demo.' + key
  const read = (): Item[] => JSON.parse(localStorage.getItem(cache) ?? 'null') ?? []
  const write = (rows: Item[]) => localStorage.setItem(cache, JSON.stringify(rows))
  return {
    async list(query) {
      return search(read(), statuses, query, exactKeys)
    },
    async save(row) {
      const rows = read()
      save(rows, row)
      write(rows)
    },
    async remove(id) {
      write(read().filter((r) => r.id !== id))
    },
  }
}
