import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req as Request,
} from '@nestjs/common'
import { ApiCookieAuth, ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { accountId } from './accounts.js'
import { body, manage, signed, type Context, type Req } from './core.js'

const name = z.string().trim().min(1).max(48)
const uuid = z.uuid()
const operation = z.enum(['view', 'create', 'edit', 'delete', 'export'])
const plan = z.strictObject({
  name,
  groups: z.array(uuid).max(250),
  accounts: z.array(accountId).max(1000),
  pages: z
    .array(
      z.strictObject({
        key: z.string().regex(/^(?:[a-z][a-z0-9-]{0,63}|desktop:[a-z][a-z0-9-]{0,59})$/),
        actions: z.array(operation).min(1).max(5),
      }),
    )
    .max(500),
})
const right = z.enum(['view', 'add', 'remove', 'rename', 'createGroup'])
type Right = z.infer<typeof right>
const grants = z.array(right).max(right.options.length)
const group = z.strictObject({ name, parent: uuid.nullable(), grants })
const member = z.strictObject({
  account: accountId,
  role: z.enum(['manager', 'member', 'guest']),
  groups: z.array(uuid).max(250),
  allow: grants,
  deny: grants,
})
const structure = z.strictObject({
  owner: accountId.optional(),
  usePlans: z.boolean().default(false),
  plans: z
    .array(plan.extend({ id: uuid, delegated: z.boolean().optional() }))
    .max(100)
    .default([]),
  groups: z.array(group.extend({ id: uuid })).max(250),
  members: z.array(member).max(1000),
})
type Structure = z.infer<typeof structure>
type Member = z.infer<typeof member>
const create = z.strictObject({ name })
const change = z.discriminatedUnion('action', [
  z.strictObject({ revision: uuid, action: z.literal('owner'), account: accountId }),
  z.strictObject({ revision: uuid, action: z.literal('plan'), id: uuid.optional(), plan }),
  z.strictObject({ revision: uuid, action: z.literal('deletePlan'), id: uuid }),
  z.strictObject({ revision: uuid, action: z.literal('usePlans'), enabled: z.boolean() }),
  z.strictObject({ revision: uuid, action: z.literal('rename'), name }),
  z.strictObject({ revision: uuid, action: z.literal('archive'), archived: z.boolean() }),
  z.strictObject({ revision: uuid, action: z.literal('group'), id: uuid.optional(), group }),
  z.strictObject({ revision: uuid, action: z.literal('deleteGroup'), id: uuid }),
  z.strictObject({
    revision: uuid,
    action: z.literal('assign'),
    id: uuid,
    accounts: z.array(accountId).min(1).max(1000),
  }),
  z.strictObject({ revision: uuid, action: z.literal('add'), member }),
  z.strictObject({ revision: uuid, action: z.literal('edit'), member }),
  z.strictObject({ revision: uuid, action: z.literal('remove'), account: accountId }),
])
function invalid(message: string): never {
  throw new BadRequestException(message)
}
function forbid(): never {
  throw new ForbiddenException('没有此团队操作权限')
}
function conflict(): never {
  throw new ConflictException('团队已被修改，请刷新后重试')
}

function validateTree(groups: Structure['groups']) {
  const nodes = new Map(groups.map((g) => [g.id, g]))
  const names = new Set<string>()
  for (const g of groups) {
    const key = (g.parent ?? '') + '/' + g.name.toLowerCase()
    if (names.has(key)) invalid('同一层级不能有同名分组')
    names.add(key)
    let parent = g.parent
    const seen = new Set([g.id])
    while (parent) {
      if (seen.has(parent)) invalid('不能移动到自身或下级分组')
      seen.add(parent)
      if (seen.size > 12) invalid('最多支持 12 层分组')
      const node = nodes.get(parent)
      if (!node) invalid('上级分组不存在')
      parent = node.parent
    }
  }
}
function effective(m: Member, groups: Structure['groups']) {
  if (m.role === 'manager') return right.options
  const result = new Set<Right>(m.role === 'member' ? ['view'] : [])
  const nodes = new Map(groups.map((g) => [g.id, g]))
  for (const id of m.groups) {
    let node = nodes.get(id)
    while (node) {
      node.grants.forEach((r) => result.add(r))
      node = node.parent ? nodes.get(node.parent) : undefined
    }
  }
  m.allow.forEach((r) => result.add(r))
  m.deny.forEach((r) => result.delete(r))
  if (!result.has('view')) result.delete('remove')
  return [...result]
}

// Resolve the current snapshot for every request. Never accept roles or grants from the client.
export async function teamPermissions(
  ctx: Context,
  account: string,
  team: unknown,
  selectFirst = false,
) {
  const q = ctx.db!.query
  if (team !== undefined) uuid.parse(team)
  const rows =
    ctx.driver === 'sqlite'
      ? await q`select id,name,structure from kivo_teams t where archived=0 and exists (select 1 from json_each(t.structure,'$.members') m where json_extract(m.value,'$.account')=${account}) order by name,id`
      : await q`select id,name,structure from kivo_teams t where archived=0 and exists (select 1 from jsonb_array_elements(t.structure::jsonb->'members') m where m->>'account'=${account}) order by name,id`
  const teams = rows.map(({ id, name }) => ({ id, name }))
  const row = team === undefined ? rows[0] : rows.find((t) => t.id === team)
  if (team !== undefined && !row) forbid()
  const scope = { teams, active: row?.id ?? '' }
  if (!row) return { ...scope, teamRole: null, permissions: null }
  if (team === undefined && !selectFirst) forbid()
  const data = structure.parse(JSON.parse(row.structure))
  const me = data.members.find((m) => m.account === account)
  if (!me) forbid()
  const teamRole = data.owner === account ? 'owner' : me.role
  // Only standalone legacy accounts can fall back to role permissions.
  const permissions = new Map<string, string[]>()
  if (!data.usePlans) return { ...scope, teamRole, permissions }
  const groups = new Set(me.groups)
  for (const id of groups) {
    const parent = data.groups.find((g) => g.id === id)?.parent
    if (parent) groups.add(parent)
  }
  const ceiling = data.plans.filter((p) => !p.delegated).flatMap((p) => p.pages)
  for (const p of data.plans) {
    const assigned =
      teamRole === 'owner'
        ? !p.delegated
        : p.accounts.includes(account) || p.groups.some((g) => groups.has(g))
    if (!assigned) continue
    for (const page of p.pages) {
      const actions = page.actions.filter(
        (a) =>
          !p.delegated ||
          ceiling.some((limit) => limit.key === page.key && limit.actions.includes(a)),
      )
      if (actions.length)
        permissions.set(page.key, [...new Set([...(permissions.get(page.key) ?? []), ...actions])])
    }
  }
  return { ...scope, teamRole, permissions }
}

export async function teams(ctx: Context) {
  const q = ctx.db!.query
  // Keep the tree, assignments and grants in one versioned snapshot. Account ids are immutable.
  await q`create table if not exists kivo_teams(id text primary key,name text not null,archived integer not null default 0,revision text not null,structure text not null)`
  await q`create table if not exists kivo_team_accounts(account text primary key references kivo_accounts(id),team text not null references kivo_teams(id))`
  // Earlier releases enrolled the platform administrator as a team manager.
  // Remove only those membership references. The account and all other grants stay intact.
  const systemIds = new Set(
    (await q`select id from kivo_accounts where role='admin'`).map((r) => r.id),
  )
  for (const row of await q`select id,revision,structure from kivo_teams`) {
    const data = structure.parse(JSON.parse(row.structure))
    const keep = (id: string) => !systemIds.has(id)
    const members = data.members.filter((m) => keep(m.account))
    let changed = members.length !== data.members.length
    data.members = members
    if (data.owner && !keep(data.owner)) {
      delete data.owner
      changed = true
    }
    for (const p of data.plans) {
      const next = p.accounts.filter(keep)
      if (next.length !== p.accounts.length) changed = true
      p.accounts = next
    }
    if (changed) {
      const [saved] =
        await q`update kivo_teams set revision=${randomUUID()},structure=${JSON.stringify(data)} where id=${row.id} and revision=${row.revision} returning id`
      if (!saved) conflict()
    }
  }
  function actorFor(req: Req) {
    const actor = signed(req)
    if (actor.client !== 'admin') forbid()
    return actor
  }
  async function read(req: Req, id: string) {
    const actor = actorFor(req)
    req.target = uuid.parse(id)
    const [row] = await q`select * from kivo_teams where id=${id}`
    if (!row) throw new NotFoundException('团队不存在')
    const data = structure.parse(JSON.parse(row.structure))
    const me = data.members.find((m) => m.account === actor.id)
    const system = actor.role === 'admin'
    const archived = !!Number(row.archived)
    if (!system && (!me || archived)) forbid()
    const manager = !system && me?.role === 'manager'
    const rights: Right[] = system
      ? ['view']
      : manager
        ? right.options
        : effective(me!, data.groups)
    return {
      actor,
      system,
      manager,
      rights,
      data,
      info: { id, name: row.name, archived, revision: row.revision },
    }
  }
  @Controller('admin/teams')
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Teams {
    @Get()
    @ApiOperation({ summary: '系统管理员查看所有团队，其他人仅查看自己加入的未归档团队' })
    async list(@Request() req: Req) {
      const actor = actorFor(req)
      const rows =
        actor.role === 'admin'
          ? await q`select id,name,archived from kivo_teams order by archived,name,id`
          : ctx.driver === 'sqlite'
            ? await q`select id,name,archived from kivo_teams t where archived=0 and exists (select 1 from json_each(t.structure,'$.members') m where json_extract(m.value,'$.account')=${actor.id}) order by name,id`
            : await q`select id,name,archived from kivo_teams t where archived=0 and exists (select 1 from jsonb_array_elements(t.structure::jsonb->'members') m where m->>'account'=${actor.id}) order by name,id`
      return rows.map((r) => ({ id: r.id, name: r.name, archived: !!Number(r.archived) }))
    }
    @Post()
    @body(create)
    @ApiOperation({ summary: '开通空团队，系统管理员仅在团队外查看' })
    async create(@Request() req: Req) {
      manage(req)
      const { name } = create.parse(req.body)
      const id = randomUUID()
      const data: Structure = {
        usePlans: true,
        plans: [],
        groups: [],
        members: [],
      }
      await q`insert into kivo_teams (id,name,revision,structure) values(${id},${name},${randomUUID()},${JSON.stringify(data)})`
      req.target = id
      return { id }
    }
    @Get(':id')
    @ApiOperation({
      description:
        '系统管理员与团队负责人可读取方案和可配置的桌面微应用 desktopApps。桌面授权键为 desktop:应用ID，操作为 view。',
      summary: '读取组织树、当前有效权限和可见成员。没有查看权限时仅返回自己的成员信息。',
    })
    async detail(@Request() req: Req, @Param('id') id: string) {
      const { actor, manager, rights, data, info } = await read(req, id)
      const canManageAccounts = actor.role !== 'admin' && actor.id === data.owner
      const members = data.members.filter((m) => m.account === actor.id || rights.includes('view'))
      const ids = JSON.stringify(members.map((m) => m.account))
      const rows =
        ctx.driver === 'sqlite'
          ? await q`select a.id,display_name,enabled,revision,s.team from kivo_accounts a left join kivo_team_accounts s on s.account=a.id where a.id in (select value from json_each(${ids}))`
          : await q`select a.id,display_name,enabled,revision,s.team from kivo_accounts a left join kivo_team_accounts s on s.account=a.id where a.id in (select jsonb_array_elements_text(${ids}::jsonb))`
      const lookup = new Map(rows.map((r) => [r.id, r]))
      return {
        ...info,
        owner: data.owner,
        canManageAccounts,
        usePlans: data.usePlans,
        ...(canManageAccounts || actor.role === 'admin'
          ? {
              plans: data.plans,
              desktopApps:
                actor.role === 'admin'
                  ? ctx.desktopApps
                  : !data.usePlans
                    ? []
                    : ctx.desktopApps.filter((app) =>
                        data.plans.some(
                          (p) => !p.delegated && p.pages.some((r) => r.key === 'desktop:' + app.id),
                        ),
                      ),
            }
          : {}),
        manager,
        rights,
        groups: data.groups,
        members: members.map((m) => {
          const a = lookup.get(m.account)
          const show = actor.role === 'admin' || manager || m.account === actor.id
          return {
            account: m.account,
            managed: a?.team === id,
            ...(canManageAccounts && a?.team === id ? { accountRevision: Number(a.revision) } : {}),
            role: m.role,
            groups: m.groups,
            name: a?.display_name || m.account,
            enabled: !!Number(a?.enabled),
            ...(show ? { allow: m.allow, deny: m.deny, rights: effective(m, data.groups) } : {}),
          }
        }),
      }
    }
    @Put(':id')
    @body(change)
    @ApiOperation({
      summary: '按版本调整团队、分组、成员或菜单授权',
      description:
        '系统管理员通过 plan 分配团队菜单，负责人自动获得已开放的操作，可在范围内授权分组或个人。usePlans 关闭后团队菜单全部停用。分组授权沿父级继承，个人禁止优先于允许。系统管理员可指定负责人和归档，团队内仅可查看。',
    })
    @ApiResponse({ status: 409, description: '版本冲突，重新读取后再提交' })
    async update(@Request() req: Req, @Param('id') id: string) {
      const { actor, system, manager, rights, data, info } = await read(req, id)
      const cmd = change.parse(req.body)
      if (cmd.revision !== info.revision) conflict()
      if (info.archived && cmd.action !== 'archive') invalid('请先恢复团队')
      if (system && !['archive', 'owner', 'plan', 'deletePlan', 'usePlans'].includes(cmd.action))
        forbid()
      const owner = actor.id === data.owner
      const requireRight = (r: Right) => {
        if (!rights.includes(r)) forbid()
      }
      const groups = data.groups
      switch (cmd.action) {
        case 'owner': {
          if (!system) forbid()
          let next = data.members.find((m) => m.account === cmd.account)
          if (
            !(
              await q`select id from kivo_accounts where id=${cmd.account} and role<>'admin' and enabled=1 and not exists(select 1 from kivo_team_accounts where account=${cmd.account})`
            ).length
          )
            invalid('请选择已启用的独立账号')
          if (!next) {
            if (data.members.length >= 1000) invalid('每个团队最多 1000 人')
            next = { account: cmd.account, role: 'manager', groups: [], allow: [], deny: [] }
            data.members.push(next)
          }
          next.role = 'manager'
          next.allow = []
          next.deny = []
          data.owner = cmd.account
          break
        }
        case 'usePlans':
          if (!system || !ctx.authorize) forbid()
          if (cmd.enabled && !data.plans.some((p) => !p.delegated && p.pages.length))
            invalid('请先为团队分配菜单')
          data.usePlans = cmd.enabled
          break
        case 'plan': {
          if ((!system && actor.id !== data.owner) || !ctx.authorize) forbid()
          const p = cmd.plan
          if (!p.pages.length) invalid('请选择至少一个菜单')
          if (!system && !data.usePlans) forbid()
          if (
            p.accounts.some((a) => !data.members.some((m) => m.account === a)) ||
            p.groups.some((g) => !groups.some((n) => n.id === g))
          )
            invalid('请选择本团队的成员和分组')
          if (
            data.plans.some(
              (old) => old.id !== cmd.id && old.name.toLowerCase() === p.name.toLowerCase(),
            )
          )
            invalid('方案名称已存在')
          if (new Set(p.pages.map((x) => x.key)).size !== p.pages.length) invalid('页面不能重复')
          for (const page of p.pages) {
            if (['login', 'overview', 'profile', 'access', 'accounts', 'teams'].includes(page.key))
              forbid()
            if (
              page.key.startsWith('desktop:') &&
              (page.actions.length !== 1 ||
                !ctx.desktopApps.some((app) => page.key === 'desktop:' + app.id))
            )
              invalid('请选择已注册的桌面应用，仅支持打开权限')
            if (!page.actions.includes('view')) invalid('需要先授予查看权限')
            if (
              (page.key === 'logs' && page.actions.some((a) => a !== 'view')) ||
              (page.key === 'settings' && page.actions.some((a) => a !== 'view' && a !== 'edit')) ||
              (page.key === 'dictionaries' && page.actions.includes('export'))
            )
              invalid('该页面不支持此操作')
          }
          const old = data.plans.find((t) => t.id === cmd.id)
          if (cmd.id && !old) invalid('方案不存在')
          if (system) {
            if (
              old?.delegated ||
              JSON.stringify(p.groups) !== JSON.stringify(old?.groups ?? []) ||
              JSON.stringify(p.accounts) !== JSON.stringify(old?.accounts ?? [])
            )
              forbid()
          } else {
            if (old && !old.delegated) {
              if (old.name !== p.name || JSON.stringify(old.pages) !== JSON.stringify(p.pages))
                forbid()
            } else {
              const ceiling = data.plans.filter((t) => !t.delegated).flatMap((t) => t.pages)
              if (
                p.pages.some((page) =>
                  page.actions.some(
                    (a) =>
                      !ceiling.some((limit) => limit.key === page.key && limit.actions.includes(a)),
                  ),
                )
              )
                forbid()
            }
          }
          if (old) Object.assign(old, p)
          else {
            if (data.plans.length >= 100) invalid('最多可创建 100 套方案')
            if (system && !data.plans.some((t) => !t.delegated && t.pages.length))
              data.usePlans = true
            data.plans.push({ ...p, id: randomUUID(), delegated: !system })
          }
          break
        }
        case 'deletePlan':
          if (
            !ctx.authorize ||
            (!system &&
              (data.owner !== actor.id || !data.plans.find((p) => p.id === cmd.id)?.delegated))
          )
            forbid()
          if (system && data.plans.find((p) => p.id === cmd.id)?.delegated) forbid()
          if (!data.plans.some((p) => p.id === cmd.id)) invalid('方案不存在')
          data.plans = data.plans.filter((p) => p.id !== cmd.id)
          break
        case 'archive':
          if (!system) forbid()
          info.archived = cmd.archived
          break
        case 'rename':
          requireRight('rename')
          info.name = cmd.name
          break
        case 'group': {
          requireRight('createGroup')
          if (!manager && (cmd.id || cmd.group.grants.length)) forbid()
          const node = groups.find((g) => g.id === cmd.id)
          if (cmd.id && !node) invalid('分组不存在')
          if (node) Object.assign(node, cmd.group)
          else {
            if (groups.length >= 250) invalid('每个团队最多 250 个分组')
            groups.push({ ...cmd.group, id: randomUUID() })
          }
          validateTree(groups)
          break
        }
        case 'deleteGroup':
          if (!manager) forbid()
          if (data.plans.some((p) => p.groups.includes(cmd.id)))
            invalid('请先在菜单方案中取消该分组的授权')
          if (
            groups.some((g) => g.parent === cmd.id) ||
            data.members.some((m) => m.groups.includes(cmd.id))
          )
            invalid('请先移出成员和下级分组')
          if (!groups.some((g) => g.id === cmd.id)) invalid('分组不存在')
          data.groups = groups.filter((g) => g.id !== cmd.id)
          break
        case 'assign': {
          if (!manager) forbid()
          if (!groups.some((g) => g.id === cmd.id)) invalid('分组不存在')
          const targets = new Set(cmd.accounts)
          for (const m of data.members) {
            if (!targets.delete(m.account)) continue
            if (!owner && m.role === 'manager') forbid()
            if (!m.groups.includes(cmd.id)) m.groups.push(cmd.id)
          }
          if (targets.size) invalid('仅能选择本团队成员')
          break
        }
        case 'remove': {
          requireRight('remove')
          requireRight('view')
          const old = data.members.find((m) => m.account === cmd.account)
          if (!old) invalid('成员不存在')
          if (old.account === actor.id || (!owner && old.role === 'manager')) forbid()
          if (old.account === data.owner) forbid()
          if ((await q`select account from kivo_team_accounts where account=${old.account}`).length)
            invalid('团队账号请使用停用功能')
          data.members = data.members.filter((m) => m !== old)
          for (const p of data.plans) p.accounts = p.accounts.filter((a) => a !== old.account)
          break
        }
        case 'edit':
        case 'add': {
          const m = cmd.member
          const old = data.members.find((other) => other.account === m.account)
          if (cmd.action === 'edit') {
            if (!manager) forbid()
            if (!old) invalid('成员不存在')
          } else {
            requireRight('add')
            if (data.owner) forbid()
            if (old) invalid('该账号已加入团队')
            if (data.members.length >= 1000) invalid('每个团队最多 1000 人')
            if (
              !manager &&
              (m.role !== 'member' || m.groups.length || m.allow.length || m.deny.length)
            )
              forbid()
            if (
              !(
                await q`select id from kivo_accounts where id=${m.account} and role<>'admin' and enabled=1 and not exists(select 1 from kivo_team_accounts where account=${m.account})`
              ).length
            )
              invalid('账号不存在或已停用')
          }
          if (!owner && (old?.role === 'manager' || m.role === 'manager')) forbid()
          if (m.account === data.owner) forbid()
          if (m.role === 'manager' && (m.allow.length || m.deny.length))
            invalid('团队管理员拥有全部团队权限')
          if (m.allow.some((r) => m.deny.includes(r))) invalid('同一权限不能同时允许和禁止')
          if (m.groups.some((g) => !groups.some((node) => node.id === g))) invalid('分组不存在')
          m.groups = [...new Set(m.groups)]
          if (old) Object.assign(old, m)
          else data.members.push(m)
          break
        }
      }
      const revision = randomUUID()
      const [row] =
        await q`update kivo_teams set name=${info.name},archived=${Number(info.archived)},structure=${JSON.stringify(data)},revision=${revision} where id=${id} and revision=${info.revision} returning id`
      if (!row) conflict()
      return { revision }
    }
  }
  return Teams
}
