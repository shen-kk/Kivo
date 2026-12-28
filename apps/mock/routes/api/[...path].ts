import { files } from '../../src/files'
import { createError, defineEventHandler, getQuery, getRouterParam, readBody, handleCors } from 'h3'
import { search, save, type Item } from '@kit/data'
const statuses = ['已启用', '待审核', '已停用']
const rows: Item[] = Array.from({ length: 20 }, (_, i) => ({
  id: String(i + 1),
  name: '记录' + (i + 1),
  status: statuses[i % statuses.length],
  category: '分类' + ((i % 4) + 1),
}))
export default defineEventHandler(async (event) => {
  if (
    handleCors(event, {
      origin: [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:5174',
        'http://127.0.0.1:5174',
        'http://127.0.0.1:4187',
      ],
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    })
  )
    return
  const [key, id, extra] = (getRouterParam(event, 'path') ?? '').split('/')
  if (key === 'files' && extra === undefined) return files(event, id)
  if (key !== 'items' || extra) throw createError({ statusCode: 404 })
  if (event.method === 'GET' && !id) {
    const params = getQuery(event)
    const { q = '', status = '', page = 1, size = 10 } = params
    const criteria = Object.fromEntries(
      Object.entries(params).flatMap(([name, value]) => {
        const match = /^filter\[([\w-]+)\]$/.exec(name)
        return match ? [[match[1], String(value)]] : []
      }),
    )
    if (
      ![page, size].every((v) => Number.isSafeInteger(Number(v)) && Number(v) >= 1) ||
      Number(size) > 100
    )
      throw createError({ statusCode: 400 })
    return search(rows, statuses, {
      criteria,
      q: String(q),
      status: String(status),
      page: Number(page),
      size: Number(size),
    })
  }
  if (event.method === 'DELETE' && id) {
    const index = rows.findIndex((row) => row.id === id)
    if (index < 0) throw createError({ statusCode: 404 })
    rows.splice(index, 1)
    return { ok: true }
  }
  if (event.method === 'POST' && !id) {
    const row = await readBody<Item>(event)
    if (
      !row?.id ||
      !row.name ||
      !statuses.includes(row.status) ||
      !Object.values(row).every((v) => typeof v === 'string')
    )
      throw createError({ statusCode: 400 })
    save(rows, row)
    return { ok: true }
  }
  throw createError({ statusCode: 405 })
})
