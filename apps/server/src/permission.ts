import { Controller, Get, Put, Req as Request, ForbiddenException } from '@nestjs/common'
import { ApiCookieAuth, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger'
import { teamPermissions } from './teams.js'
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
  ctx.authorize = async (actor, key, action, team) => {
    const [row] = await q`select rules from kivo_permissions where id=1`
    const menu = row && schema.parse(JSON.parse(row.rules)).find((m) => m.key === key)
    if (menu && !menu.visible) return false
    if (actor.role === 'admin') return true
    const { permissions } = await teamPermissions(ctx, actor.id, team)
    const rights: string[] = permissions
      ? (permissions.get(key) ?? [])
      : actor.role === 'user'
        ? []
        : (menu?.grants[actor.role] ?? [])
    return rights.includes('view') && rights.includes(action)
  }
  async function context(req: Req, selectFirst: boolean) {
    const actor = signed(req)
    const [row] = await q`select rules from kivo_permissions where id=1`
    const menus = row ? schema.parse(JSON.parse(row.rules)) : []
    if (actor.role === 'admin')
      return {
        desktopApps: actor.client === 'admin' ? ctx.desktopApps : [],
        menus: actor.client === 'admin' ? menus : [],
        teams: [],
        active: '',
        permissions: null,
      }
    const { teams, active, teamRole, permissions } = await teamPermissions(
      ctx,
      actor.id,
      (req.query as { team?: string }).team,
      selectFirst,
    )
    const role = actor.role
    return {
      teams,
      desktopApps: ctx.desktopApps.filter((app) =>
        permissions?.get('desktop:' + app.id)?.includes('view'),
      ),
      active,
      teamRole,
      permissions: permissions ? Object.fromEntries(permissions) : null,
      menus: menus.map((m) => ({
        ...m,
        grants: {
          [role]: permissions
            ? (permissions.get(m.key) ?? [])
            : role === 'user'
              ? []
              : m.grants[role],
        },
      })),
    }
  }
  @Controller()
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Permissions {
    @Get('permissions/context')
    @ApiOperation({
      description:
        'desktopApps 仅包含当前账号在所选团队可打开的受限桌面微应用（id、name）。系统管理员可使用所有已注册应用。',
      summary:
        '返回当前团队和合并授权。负责人获得系统分配的菜单，成员按个人和分组授权。未分配或暂停时团队权限为空。未指定团队时选择首个可用团队。',
    })
    @ApiQuery({ name: 'team', type: String, required: false })
    async scope(@Request() req: Req) {
      if (signed(req).client !== 'admin') throw new ForbiddenException()
      return context(req, true)
    }
    @Get('permissions')
    @ApiQuery({ name: 'team', type: String, required: false })
    async get(@Request() req: Req) {
      return (await context(req, false)).menus
    }
    @Put('admin/permissions')
    @body(schema)
    async save(@Request() req: Req) {
      manage(req)
      const entries = schema.parse(req.body)
      if (
        entries.some(
          (e) =>
            ['overview', 'profile', 'accounts', 'teams'].includes(e.key) ||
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
