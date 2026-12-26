import { Controller, Get, Put, Req as Request, ForbiddenException } from '@nestjs/common'
import { ApiCookieAuth, ApiBearerAuth } from '@nestjs/swagger'
import { z } from 'zod'
import { body, manage, signed, type Feature, type Req } from './core.js'
const grants = z.array(z.enum(['view', 'create', 'edit', 'delete', 'export'])).max(5)
const schema = z
  .array(
    z.strictObject({
      key: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
      title: z.string().trim().min(1).max(24),
      visible: z.boolean(),
      grants: z.strictObject({ editor: grants, viewer: grants }),
    }),
  )
  .max(500)
export const setup: Feature = async (ctx) => {
  const q = ctx.db!.query
  await q`create table if not exists kivo_permissions (id integer primary key, rules text not null)`
  ctx.authorize = async (actor, key, action) => {
    const [row] = await q`select rules from kivo_permissions where id=1`
    const menu = row && schema.parse(JSON.parse(row.rules)).find((m) => m.key === key)
    if (!menu) return actor.role === 'admin'
    if (!menu.visible) return false
    if (actor.role === 'admin') return true
    const rights = menu.grants[actor.role] as string[]
    return rights.includes('view') && rights.includes(action)
  }
  @Controller()
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Permissions {
    @Get('permissions')
    async get(@Request() req: Req) {
      const a = signed(req)
      const [row] = await q`select rules from kivo_permissions where id=1`
      if (!row) return []
      const menus = schema.parse(JSON.parse(row.rules))
      if (a.role === 'admin' && a.client === 'admin') return menus
      if (a.role === 'admin') return []
      return menus.map((m) => ({
        ...m,
        grants: { [a.role]: m.grants[a.role as 'editor' | 'viewer'] },
      }))
    }
    @Put('admin/permissions')
    @body(schema)
    async save(@Request() req: Req) {
      manage(req)
      const entries = schema.parse(req.body)
      if (
        entries.some(
          (e) =>
            ['overview', 'profile'].includes(e.key) ||
            (e.key === 'access' &&
              (!e.visible || e.grants.editor.length || e.grants.viewer.length)),
        )
      )
        throw new ForbiddenException('保留页面不可授权')
      if (new Set(entries.map((e) => e.key)).size !== entries.length)
        throw new ForbiddenException('菜单标识重复')
      await q`insert into kivo_permissions(id,rules) values(1,${JSON.stringify(entries)}) on conflict(id) do update set rules=excluded.rules`
      return true
    }
  }
  return [Permissions]
}
