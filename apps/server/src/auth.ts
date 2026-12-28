import type {} from '@fastify/cookie'
import {
  BadRequestException,
  Controller,
  Post,
  Put,
  Get,
  Req as Request,
  Res,
  UnauthorizedException,
  ForbiddenException,
  Delete,
  Param,
} from '@nestjs/common'
import { ApiOperation, ApiCookieAuth, ApiBearerAuth, ApiQuery } from '@nestjs/swagger'
import { argon2, randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'
import { client, body, signed, checkPage, type Feature, type Req, type Actor } from './core.js'
import { dictionaries } from './dictionaries.js'
import { objects } from './objects.js'
import { personal } from './personal.js'
import { accounts } from './accounts.js'
import { teams } from './teams.js'

const avatarSchema = z.strictObject({ png: z.string().max(400000).base64() })
const changePassword = z.strictObject({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(6).max(256),
})
const login = z.strictObject({
  account: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
  client,
})
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
function derive(message: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    argon2(
      'argon2id',
      {
        message,
        nonce: Buffer.from(salt, 'hex'),
        parallelism: 1,
        memory: 19456,
        passes: 2,
        tagLength: 32,
      },
      (err, result) => (err ? reject(err) : resolve(result)),
    ),
  )
}
const ttl = 7 * 24 * 3600
const cookie = 'kivo_session'
const production = process.env.NODE_ENV === 'production'
const attrs = { httpOnly: true, secure: production, sameSite: 'strict' as const, path: '/api/v1' }
function postgresPreview() {
  const value = process.env.DATABASE_URL
  if (!value) return { status: 'missing' }
  try {
    const url = new URL(value)
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      url.pathname.slice(1).includes('/')
    )
      return { status: 'invalid' }
    return {
      status: 'configured',
      host: url.hostname,
      port: Number(url.port || 5432),
      name: decodeURIComponent(url.pathname.slice(1)),
      username: decodeURIComponent(url.username),
    }
  } catch {
    return { status: 'invalid' }
  }
}
export const setup: Feature = async (ctx) => {
  const q = ctx.db!.query
  await q`create table if not exists kivo_accounts (id text primary key,role text not null,salt text not null,secret text not null)`
  await q`create table if not exists kivo_avatars (account text primary key references kivo_accounts(id), png text not null)`
  await q`create table if not exists kivo_avatar_files (account text primary key references kivo_accounts(id),file_id text not null)`
  const files = await objects(ctx)
  const cleanup = (id: string) =>
    files.removeAvatar(id).catch(() => console.warn('旧头像文件待清理', id))
  // The old row remains recoverable until both the file and its pointer have been committed.
  for (const row of await q`select account,png from kivo_avatars`) {
    const id = await files.saveAvatar(Buffer.from(row.png, 'base64'))
    const [added] =
      await q`insert into kivo_avatar_files(account,file_id) values(${row.account},${id}) on conflict(account) do nothing returning account`
    if (!added) await cleanup(id)
    await q`delete from kivo_avatars where account=${row.account} and png=${row.png}`
  }
  await q`create table if not exists kivo_sessions (id text primary key,digest text unique not null,account text not null references kivo_accounts(id),client text not null,expires bigint not null)`
  await q`create index if not exists session_account on kivo_sessions(account,expires)`
  const Accounts = await accounts(ctx, derive)
  for (const role of ['admin', 'editor', 'viewer']) {
    if ((await q`select id from kivo_accounts where id=${role}`).length) continue
    let password = process.env['KIVO_' + role.toUpperCase() + '_PASSWORD']
    if (!password && role !== 'admin') continue
    if (!password) {
      if (production) throw Error('首次启动须设置 KIVO_ADMIN_PASSWORD')
      password = randomBytes(20).toString('base64url')
      writeFileSync(join(ctx.dir, 'initial-password'), password + '\n', { flag: 'wx', mode: 0o600 })
      console.info('本机首次登录凭据已写入数据目录 initial-password，保存后请删除该文件')
    }
    if (password.length < 6 || password.length > 256) throw Error('初始化密码须为 6 至 256 个字符')
    const salt = randomBytes(16).toString('hex'),
      secret = (await derive(password, salt)).toString('hex')
    await q`insert into kivo_accounts(id,role,salt,secret) values(${role},${role},${salt},${secret}) on conflict(id) do nothing`
  }
  ctx.authenticate = async (req) => {
    const token =
      req.headers.authorization !== undefined
        ? req.headers.authorization.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
        : req.cookies[cookie]
    if (!token) return
    const [a] =
      await q`select a.salt,a.id,a.display_name,a.role,s.client,s.id as session from kivo_sessions s join kivo_accounts a on a.id=s.account where s.digest=${hash(token)} and s.expires>${Date.now()} and a.enabled=1 and a.generation=s.generation`
    // Bind each session to the credential version, including concurrent logins.
    if (!a || !a.session.startsWith(hash(a.salt).slice(0, 32) + '.')) return
    return {
      id: a.id,
      name: a.display_name || a.id,
      role: a.role,
      session: a.session,
      client: a.client,
    } as Actor
  }
  @Controller('auth')
  class Auth {
    @Post('login')
    @body(login)
    async login(@Request() req: Req, @Res({ passthrough: true }) res: FastifyReply) {
      const input = login.parse(req.body)
      req.source = input.client
      const [account] = await q`select * from kivo_accounts where id=${input.account}`
      const proof = await derive(input.password, account?.salt ?? '0'.repeat(32))
      if (
        !account ||
        !timingSafeEqual(proof, Buffer.from(account.secret, 'hex')) ||
        !Number(account.enabled)
      )
        throw new UnauthorizedException('账号或密码错误')
      const session = hash(account.salt).slice(0, 32) + '.' + randomUUID(),
        token = randomBytes(32).toString('base64url'),
        expires = Date.now() + ttl * 1000
      await q`delete from kivo_sessions where expires<=${Date.now()}`
      const [issued] =
        await q`insert into kivo_sessions(id,digest,account,client,expires,generation)
       select ${session},${hash(token)},id,${input.client},${expires},generation from kivo_accounts
       where id=${account.id} and enabled=1 and revision=${account.revision} returning id`
      if (!issued) throw new UnauthorizedException('账号状态已变更，请重新登录')
      await q`update kivo_accounts set last_login=${Date.now()} where id=${account.id}`
      const actor = {
        id: account.id,
        name: account.display_name || account.id,
        role: account.role,
        client: input.client,
        session,
      } as Actor
      req.actor = actor
      if (['admin', 'website'].includes(input.client)) {
        res.setCookie(cookie, token, { ...attrs, maxAge: ttl })
        return { ...actor, expires }
      }
      return { ...actor, expires, token }
    }
    @Get('me')
    @ApiCookieAuth()
    @ApiBearerAuth()
    me(@Request() req: Req) {
      return signed(req)
    }
    @Get('avatar')
    @ApiCookieAuth()
    @ApiBearerAuth()
    async avatar(@Request() req: Req) {
      const [row] = await q`select file_id from kivo_avatar_files where account=${signed(req).id}`
      return row ? (await files.avatar(row.file_id)).toString('base64') : null
    }
    @Put('avatar')
    @ApiCookieAuth()
    @ApiBearerAuth()
    @body(avatarSchema)
    async updateAvatar(@Request() req: Req) {
      const actor = signed(req)
      const { png } = avatarSchema.parse(req.body)
      const bytes = Buffer.from(png, 'base64')
      if (
        bytes.length < 57 ||
        bytes.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
        !bytes.readUInt32BE(16) ||
        bytes.readUInt32BE(16) > 256 ||
        bytes.readUInt32BE(16) !== bytes.readUInt32BE(20) ||
        bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082'
      )
        throw new BadRequestException('头像格式无效')
      const [old] = await q`select file_id from kivo_avatar_files where account=${actor.id}`
      const id = await files.saveAvatar(bytes)
      try {
        await q`insert into kivo_avatar_files(account,file_id) values(${actor.id},${id}) on conflict(account) do update set file_id=excluded.file_id`
      } catch (error) {
        await cleanup(id)
        throw error
      }
      if (old) await cleanup(old.file_id)
      return true
    }
    @Delete('avatar')
    @ApiCookieAuth()
    @ApiBearerAuth()
    async deleteAvatar(@Request() req: Req) {
      const [row] =
        await q`delete from kivo_avatar_files where account=${signed(req).id} returning file_id`
      if (row) await cleanup(row.file_id)
      return true
    }
    @Get('sessions')
    @ApiCookieAuth()
    @ApiBearerAuth()
    async sessions(@Request() req: Req) {
      return (
        await q`select s.id,s.client,s.expires from kivo_sessions s join kivo_accounts a on a.id=s.account and a.generation=s.generation where s.account=${signed(req).id} and s.expires>${Date.now()} order by s.expires desc`
      ).map((row) => ({ ...row, expires: Number(row.expires) }))
    }
    @Delete('sessions/:id')
    @ApiCookieAuth()
    @ApiBearerAuth()
    async revoke(@Request() req: Req, @Param('id') id: string) {
      const a = signed(req)
      if (
        !(await q`delete from kivo_sessions where id=${id} and account=${a.id} returning id`).length
      )
        throw new ForbiddenException()
      return true
    }
    @Post('password')
    @ApiCookieAuth()
    @ApiBearerAuth()
    @body(changePassword)
    async password(@Request() req: Req, @Res({ passthrough: true }) res: FastifyReply) {
      const actor = signed(req)
      const input = changePassword.parse(req.body)
      if (!input.newPassword.trim() || input.currentPassword === input.newPassword)
        throw new BadRequestException('新密码不能为空或与当前密码相同')
      const [account] = await q`select salt,secret from kivo_accounts where id=${actor.id}`
      if (!account || !actor.session.startsWith(hash(account.salt).slice(0, 32) + '.'))
        throw new UnauthorizedException()
      const proof = await derive(input.currentPassword, account.salt)
      if (!timingSafeEqual(proof, Buffer.from(account.secret, 'hex')))
        throw new ForbiddenException('当前密码错误')
      const salt = randomBytes(16).toString('hex')
      const secret = (await derive(input.newPassword, salt)).toString('hex')
      const changed =
        await q`update kivo_accounts set salt=${salt},secret=${secret},revision=revision+1,generation=generation+1 where id=${actor.id} and salt=${account.salt} and enabled=1 and exists (select 1 from kivo_sessions where id=${actor.session} and generation=kivo_accounts.generation and expires>${Date.now()}) returning id`
      if (!changed.length) throw new UnauthorizedException()
      await q`delete from kivo_sessions where account=${actor.id} and generation<(select generation from kivo_accounts where id=${actor.id})`
      if (!req.headers.authorization) res.clearCookie(cookie, attrs)
      return true
    }
    @Post('logout')
    @ApiCookieAuth()
    @ApiBearerAuth()
    async logout(@Request() req: Req, @Res({ passthrough: true }) res: FastifyReply) {
      await q`delete from kivo_sessions where id=${signed(req).session}`
      if (!req.headers.authorization) res.clearCookie(cookie, attrs)
      return true
    }
  }
  @Controller('admin')
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Operations {
    @Get('database')
    @ApiOperation({
      description:
        '当前数据库状态。SQLite 返回文件绝对路径 path 和 postgres 配置摘要（status 为 missing、invalid 或 configured，后者含 host、port、name、username）。PostgreSQL 返回实际连接信息。不会返回密码或连接串。',
    })
    async database(@Request() req: Req) {
      await checkPage(ctx, req, 'settings')
      const start = performance.now()
      const [info] =
        ctx.driver === 'sqlite'
          ? await q`select sqlite_version() as version, file as path from pragma_database_list where name='main'`
          : await q`select current_setting('server_version') as version,current_database() as name,
            current_user as username,host(inet_server_addr()) as address,
            coalesce(inet_server_port()::text,current_setting('port')) as port,
            exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl) as tls`
      return {
        driver: ctx.driver,
        name: ctx.driver === 'sqlite' ? basename(info.path) : info.name,
        ...(ctx.driver === 'sqlite'
          ? { path: info.path, postgres: postgresPreview() }
          : {
              host: ctx.db!.host ?? info.address ?? 'Unix Socket',
              address: info.address,
              port: Number(info.port),
              username: info.username,
              tls: info.tls,
            }),
        version: info.version,
        latency: Math.round((performance.now() - start) * 10) / 10,
        pool: ctx.driver === 'postgres' ? Number(process.env.DATABASE_POOL_SIZE || 10) : 1,
        timeout: Number(
          process.env.DATABASE_TIMEOUT_SECONDS || (ctx.driver === 'postgres' ? 5 : 3),
        ),
      }
    }
    @Get('logs/:kind')
    @ApiQuery({ name: 'page', type: Number, required: false })
    @ApiQuery({ name: 'size', enum: [10, 20, 50, 100], required: false })
    @ApiQuery({ name: 'before', type: Number, required: false })
    @ApiQuery({ name: 'client', type: String, required: false })
    @ApiQuery({ name: 'q', type: String, required: false })
    @ApiQuery({ name: 'errors', enum: ['0', '1'], required: false })
    async logs(@Request() req: Req, @Param('kind') kind: string) {
      await checkPage(ctx, req, 'logs')
      if (kind !== 'access' && kind !== 'audit') throw new BadRequestException()
      return ctx.journal.list(kind, req.query)
    }
  }
  return [
    Auth,
    Operations,
    Accounts,
    await teams(ctx),
    await personal(ctx),
    await dictionaries(ctx),
  ]
}
