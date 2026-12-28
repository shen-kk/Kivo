import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Req as Request,
} from '@nestjs/common'
import { ApiCookieAuth, ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { body, manage, signed, type Query, type Context, type Req } from './core.js'

export const accountId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
const name = z.string().trim().min(1).max(64)
const password = z.string().min(6).max(256)
const revision = z.number().int().nonnegative()
const credentialsInput = z.strictObject({ id: accountId, name, password })
const create = z.union([
  credentialsInput.extend({ teamName: z.string().trim().min(1).max(48) }),
  credentialsInput.extend({
    team: z.uuid(),
    revision: z.uuid(),
    groups: z.array(z.uuid()).max(250),
  }),
])
const edit = z.strictObject({ revision, name, enabled: z.boolean() })
const reset = z.strictObject({ revision, password })

export async function accounts(
  ctx: Context,
  derive: (message: string, salt: string) => Promise<Buffer>,
) {
  const q = ctx.db!.query
  // Existing sessions and accounts both start at generation zero.
  if (ctx.driver === 'sqlite') {
    const columns = new Set(
      (await q`select name from pragma_table_info('kivo_accounts')`).map((row) => row.name),
    )
    if (!columns.has('display_name'))
      await q`alter table kivo_accounts add column display_name text not null default ''`
    if (!columns.has('enabled'))
      await q`alter table kivo_accounts add column enabled integer not null default 1`
    if (!columns.has('revision'))
      await q`alter table kivo_accounts add column revision integer not null default 0`
    if (!columns.has('generation'))
      await q`alter table kivo_accounts add column generation integer not null default 0`
    if (!columns.has('last_login')) await q`alter table kivo_accounts add column last_login bigint`
    if (
      !(await q`select name from pragma_table_info('kivo_sessions') where name='generation'`).length
    )
      await q`alter table kivo_sessions add column generation integer not null default 0`
  } else {
    await q`alter table kivo_accounts add column if not exists display_name text not null default '',
 add column if not exists enabled integer not null default 1, add column if not exists revision integer not null default 0,
 add column if not exists generation integer not null default 0, add column if not exists last_login bigint`
    await q`alter table kivo_sessions add column if not exists generation integer not null default 0`
  }
  async function credentials(value: string) {
    if (!value.trim()) throw new BadRequestException('密码不能为空')
    const salt = randomBytes(16).toString('hex')
    return { salt, secret: (await derive(value, salt)).toString('hex') }
  }
  const conflict = () => new ConflictException('账号已变更，请刷新后重试')
  async function target(req: Req, id: string, tx: Query) {
    const actor = signed(req)
    req.target = accountId.parse(id)
    if (actor.client !== 'admin' || id === 'admin' || id === actor.id)
      throw new ForbiddenException()
    const [link] = await tx`select team from kivo_team_accounts where account=${id}`
    if (actor.role === 'admin' && !link) return
    if (!link) throw new ForbiddenException()
    const [team] =
      ctx.driver === 'sqlite'
        ? await tx`select structure from kivo_teams where id=${link.team} and archived=0`
        : await tx`select structure from kivo_teams where id=${link.team} and archived=0 for update`
    if (!team || JSON.parse(team.structure).owner !== actor.id) throw new ForbiddenException()
  }
  @Controller('admin/accounts')
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Accounts {
    @Get()
    @ApiOperation({ summary: '系统管理员查看账号、系统角色、状态、最近登录时间与版本' })
    async list(@Request() req: Req) {
      manage(req)
      const teams = (await q`select id,name,structure from kivo_teams order by name`).map((t) => ({
        id: t.id,
        name: t.name,
        owner: JSON.parse(t.structure).owner,
      }))
      return (
        await q`select id,display_name,role,enabled,last_login,revision from kivo_accounts a where not exists (select 1 from kivo_team_accounts s where s.account=a.id) order by id`
      ).map((r) => ({
        id: r.id,
        teams: teams.filter((t) => t.owner === r.id).map(({ id, name }) => ({ id, name })),
        name: r.display_name || r.id,
        role: r.role,
        enabled: Boolean(Number(r.enabled)),
        lastLogin: r.last_login ? Number(r.last_login) : null,
        revision: Number(r.revision),
      }))
    }
    @Post()
    @body(create)
    @ApiOperation({ summary: '系统管理员创建团队和负责人，或由负责人在已有团队内创建成员账号' })
    @ApiResponse({ status: 409, description: '账号已存在' })
    async add(@Request() req: Req) {
      const actor = signed(req)
      if (actor.client !== 'admin') throw new ForbiddenException()
      const input = create.parse(req.body)
      if ('teamName' in input) manage(req)
      req.target = input.id
      const { salt, secret } = await credentials(input.password)
      return ctx.db!.transaction(async (tx) => {
        const member = { account: input.id, allow: [], deny: [] }
        const team = 'team' in input ? input.team : randomUUID()
        if ('teamName' in input) {
          const data = {
            owner: input.id,
            groups: [],
            members: [{ ...member, role: 'manager', groups: [] }],
            usePlans: true,
            plans: [],
          }
          await tx`insert into kivo_teams(id,name,revision,structure) values(${team},${input.teamName},${randomUUID()},${JSON.stringify(data)})`
        } else {
          const [row] =
            await tx`select structure,revision from kivo_teams where id=${team} and archived=0`
          if (!row) throw new ForbiddenException()
          const data = JSON.parse(row.structure)
          if (actor.id !== data.owner) throw new ForbiddenException()
          if (row.revision !== input.revision)
            throw new ConflictException('团队已变更，请刷新后重试')
          if (
            data.members.length >= 1000 ||
            input.groups.some((id) => !data.groups.some((g: { id: string }) => g.id === id))
          )
            throw new BadRequestException('成员数量超限或分组不存在')
          data.members.push({ ...member, role: 'member', groups: [...new Set(input.groups)] })
          const [changed] =
            await tx`update kivo_teams set structure=${JSON.stringify(data)},revision=${randomUUID()} where id=${team} and revision=${input.revision} returning id`
          if (!changed) throw new ConflictException('团队已变更，请刷新后重试')
        }
        const [created] =
          await tx`insert into kivo_accounts(id,display_name,role,salt,secret) values(${input.id},${input.name},'user',${salt},${secret}) on conflict(id) do nothing returning id`
        if (!created) throw new ConflictException('登录账号已存在')
        if ('team' in input)
          await tx`insert into kivo_team_accounts(account,team) values(${input.id},${team})`
        return { id: input.id, team }
      })
    }
    @Put(':id')
    @body(edit)
    @ApiOperation({ summary: '修改显示名称和启用状态，状态变化会撤销所有旧会话' })
    @ApiResponse({ status: 409, description: '版本已变化' })
    async update(@Request() req: Req, @Param('id') id: string) {
      const actor = signed(req)
      const input = edit.parse(req.body)
      return ctx.db!.transaction(async (tx) => {
        if (actor.id !== id || actor.role !== 'admin' || actor.client !== 'admin' || !input.enabled)
          await target(req, id, tx)
        req.target = id
        const enabled = Number(input.enabled)
        const [updated] =
          await tx`update kivo_accounts set display_name=${input.name},enabled=${enabled},revision=revision+1,
 generation=generation+case when enabled<>${enabled} then 1 else 0 end
 where id=${id} and revision=${input.revision} returning revision`
        if (!updated) throw conflict()
        return updated
      })
    }
    @Put(':id/password')
    @body(reset)
    @ApiOperation({ summary: '管理员重置其他账号密码，撤销所有旧会话' })
    @ApiResponse({ status: 409, description: '版本已变化' })
    async change(@Request() req: Req, @Param('id') id: string) {
      signed(req)
      const input = reset.parse(req.body)
      const { salt, secret } = await credentials(input.password)
      return ctx.db!.transaction(async (tx) => {
        await target(req, id, tx)
        const [updated] =
          await tx`update kivo_accounts set salt=${salt},secret=${secret},revision=revision+1,generation=generation+1 where id=${id} and revision=${input.revision} returning revision`
        if (!updated) throw conflict()
        return updated
      })
    }
  }
  return Accounts
}
