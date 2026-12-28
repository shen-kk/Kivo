import { sql } from 'drizzle-orm'
import { mkdir } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import type { Feature, Query } from './core.js'
export const setup: Feature = async (ctx) => {
  const timeout = Number(
    process.env.DATABASE_TIMEOUT_SECONDS || (ctx.driver === 'postgres' ? 5 : 3),
  )
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60)
    throw Error('DATABASE_TIMEOUT_SECONDS 需要 1 至 60 的整数')
  if (ctx.driver === 'postgres') {
    const { default: postgres } = await import('postgres')
    const { drizzle } = await import('drizzle-orm/postgres-js')
    if (!process.env.DATABASE_URL) throw Error('请设置 DATABASE_URL')
    const max = Number(process.env.DATABASE_POOL_SIZE || 10)
    if (!Number.isInteger(max) || max < 1 || max > 100)
      throw Error('DATABASE_POOL_SIZE 需要 1 至 100 的整数')
    const connection = postgres(process.env.DATABASE_URL, { max, connect_timeout: timeout })
    const db = drizzle(connection)
    ctx.db = {
      host:
        [connection.options.host]
          .flat()
          .filter((h) => typeof h === 'string' && !h.includes('/'))
          .join(', ') || undefined,
      query: async (parts, ...args) =>
        Array.from(await db.execute<Record<string, string>>(sql(parts, ...args))),
      transaction: (work) =>
        db.transaction((tx) =>
          work(async (parts, ...args) =>
            Array.from(await tx.execute<Record<string, string>>(sql(parts, ...args))),
          ),
        ),
      close: () => connection.end(),
    }
  } else if (ctx.driver === 'sqlite') {
    const { DatabaseSync } = await import('node:sqlite')
    const { drizzle } = await import('drizzle-orm/sqlite-proxy')
    const file = resolve(ctx.dir, process.env.KIVO_SQLITE_PATH || 'kivo.sqlite')
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const connection = new DatabaseSync(file)
    connection.exec(
      `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=${timeout * 1000}`,
    )
    const db = drizzle(async (text, args) => ({ rows: connection.prepare(text).all(...args) }))
    const query: Query = (parts, ...args) => db.all<Record<string, string>>(sql(parts, ...args))
    // Do not let an unrelated request join an open transaction on this single connection.
    let pending = Promise.resolve()
    function serialize<T>(work: () => Promise<T>) {
      const result = pending.then(work)
      pending = result.then(
        () => {},
        () => {},
      )
      return result
    }
    ctx.db = {
      query: (parts, ...args) => serialize(() => query(parts, ...args)),
      transaction: (work) =>
        serialize(async () => {
          connection.exec('BEGIN IMMEDIATE')
          try {
            const result = await work(query)
            connection.exec('COMMIT')
            return result
          } catch (e) {
            connection.exec('ROLLBACK')
            throw e
          }
        }),
      close: async () => connection.close(),
    }
  } else throw Error('数据库必须是 sqlite 或 postgres')
  await ctx.db.query`select 1`
  return []
}
