import { appendFile, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const week = 7 * 24 * 60 * 60 * 1000
type Kind = 'audit' | 'access'
const query = z.object({
  page: z.coerce.number().int().min(1).max(100000000).default(1),
  size: z.coerce
    .number()
    .int()
    .refine((n) => [10, 20, 50, 100].includes(n))
    .default(20),
  client: z.string().max(32).default(''),
  q: z.string().trim().max(128).default(''),
  errors: z.enum(['0', '1']).default('0'),
  before: z.coerce.number().int().nonnegative().optional(),
})
function parse(line: string) {
  try {
    const data = JSON.parse(line)
    if (data?.requestId && Number.isFinite(Date.parse(data.time))) return data
  } catch {}
}
async function read(path: string) {
  return open(path, 'r').catch((err) => {
    if (err.code !== 'ENOENT') throw err
  })
}
// Serialize compaction and appends so writes never land in the replaced file.
export function journal(dir: string) {
  let writes = Promise.resolve()
  function enqueue(task: () => Promise<void>) {
    writes = writes.then(task).catch((err) => console.error('日志写入或清理失败', err.code))
    return writes
  }
  function clean(now = Date.now()) {
    return enqueue(async () => {
      for (const kind of ['access', 'audit']) {
        const path = join(dir, kind + '.jsonl')
        const file = await read(path)
        if (!file) continue
        const tmp = path + '.' + randomUUID() + '.tmp'
        try {
          const out = await open(tmp, 'wx', 0o600)
          let changed = false,
            chunk = ''
          try {
            for await (const line of file.readLines()) {
              const row = parse(line)
              if (row && Date.parse(row.time) < now - week) {
                changed = true
                continue
              }
              chunk += line + '\n'
              if (chunk.length >= 65536) {
                await out.writeFile(chunk)
                chunk = ''
              }
            }
            if (chunk) await out.writeFile(chunk)
          } finally {
            await out.close()
          }
          if (changed) await rename(tmp, path)
        } finally {
          await file.close()
          await unlink(tmp).catch(() => {})
        }
      }
    })
  }
  const timer = setInterval(() => clean(), week)
  timer.unref()
  return {
    clean,
    append(kind: Kind, details: object) {
      const line = JSON.stringify({ kind, ...details }) + '\n'
      return enqueue(() => appendFile(join(dir, kind + '.jsonl'), line, { mode: 0o600 }))
    },
    async close() {
      clearInterval(timer)
      await writes
    },
    async list(kind: Kind, params: unknown) {
      const { page, size, client, q, errors, before } = query.parse(params)
      const now = Date.now(),
        until = Math.min(before ?? now, now),
        keyword = q.toLowerCase()
      await writes
      const file = await read(join(dir, kind + '.jsonl'))
      const items: Record<string, unknown>[] = []
      let total = 0,
        errorCount = 0
      if (file)
        try {
          // Read backwards in blocks. Keep only one page in memory, including for deep pages.
          let end = (await file.stat()).size,
            carry = Buffer.alloc(0)
          while (end) {
            const count = Math.min(end, 128 * 1024)
            end -= count
            const { buffer, bytesRead } = await file.read(Buffer.alloc(count), 0, count, end)
            const block = Buffer.concat([buffer.subarray(0, bytesRead), carry])
            const split = end ? block.indexOf(10) : -1
            if (end && split === -1) {
              carry = block
              continue
            }
            carry = block.subarray(0, split + 1)
            for (const line of block
              .subarray(split + 1)
              .toString('utf8')
              .split('\n')
              .reverse()) {
              if (!line) continue
              const r = parse(line)
              if (!r) continue
              const stamp = Date.parse(r.time)
              if (stamp < now - week || stamp > until || (client && client !== r.client)) continue
              const {
                time,
                requestId,
                account,
                route,
                method,
                status,
                durationMs,
                source,
                target,
              } = r
              if (
                keyword &&
                ![account, route, requestId, method, target, status]
                  .join(' ')
                  .toLowerCase()
                  .includes(keyword)
              )
                continue
              if (status >= 400) errorCount++
              else if (errors === '1') continue
              if (total++ >= (page - 1) * size && items.length < size)
                items.push({
                  time,
                  requestId,
                  client: r.client,
                  account,
                  route,
                  method,
                  status,
                  durationMs,
                  source,
                  target,
                })
            }
          }
        } finally {
          await file.close()
        }
      return { items, total, errorCount, before: until, page, size }
    },
  }
}
