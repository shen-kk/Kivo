import { ForbiddenException, UnauthorizedException, type Type } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ApiBody } from '@nestjs/swagger'
export const client = z.enum(['admin', 'desktop', 'app', 'weixin', 'website'])
export type Actor = {
  id: string
  name: string
  role: 'admin' | 'user' | 'editor' | 'viewer'
  client: z.infer<typeof client>
  session: string
}
export type Req = FastifyRequest & {
  actor?: Actor
  source?: string
  event?: string
  target?: string
}
export const uploadMaxMB = 5120
export const chunkBytes = 8 * 1024 * 1024
type PageKey = `desktop:${string}` | 'logs' | 'settings' | 'dictionaries'
type PageAction = 'view' | 'create' | 'edit' | 'delete'
export type Query = (
  parts: TemplateStringsArray,
  ...params: (string | number | null)[]
) => Promise<Record<string, string>[]>
export type Context = {
  desktopApps: { id: string; name: string }[]
  journal: ReturnType<typeof import('./journal.js').journal>
  stopUploads?: () => void
  modules: string[]
  dir: string
  driver: string
  db?: {
    host?: string
    query: Query
    transaction: <T>(work: (query: Query) => Promise<T>) => Promise<T>
    close: () => Promise<void>
  }
  authorize?: (actor: Actor, key: PageKey, action: PageAction, team?: unknown) => Promise<boolean>
  authenticate?: (req: Req) => Promise<Actor | undefined>
}
export type Feature = (ctx: Context) => Promise<Type[]>
export function signed(req: Req) {
  if (!req.actor) throw new UnauthorizedException('请重新登录')
  return req.actor
}
export async function checkPage(ctx: Context, req: Req, key: PageKey, action: PageAction = 'view') {
  const a = signed(req)
  if (
    a.client !== 'admin' ||
    !(ctx.authorize
      ? await ctx.authorize(a, key, action, (req.query as { team?: unknown }).team)
      : a.role === 'admin')
  )
    throw new ForbiddenException()
}
export function manage(req: Req) {
  const a = signed(req)
  if (a.role !== 'admin' || a.client !== 'admin') throw new ForbiddenException('需要后台管理员权限')
  return a
}
export function body(schema: z.ZodType) {
  return ApiBody({ schema: z.toJSONSchema(schema, { target: 'openapi-3.0' }) as never })
}
