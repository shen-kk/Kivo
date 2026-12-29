import {
  Controller,
  Get,
  Put,
  Req as Request,
  Param,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common'
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiQuery, ApiResponse } from '@nestjs/swagger'
import { z } from 'zod'
import { signed, body, checkPage, type Req, type Context } from './core.js'

const segment = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
const params = z.object({ app: segment, key: segment })
const input = z.strictObject({
  owner: z.string().min(1).max(64),
  revision: z.number().int().nonnegative().max(2147483646),
  value: z.string().max(800000).nullable(),
})

export async function personal(ctx: Context) {
  const q = ctx.db!.query
  async function ownerFor(req: Req, app: string, key: string) {
    const actor = signed(req)
    params.parse({ app, key })
    const restricted = ctx.desktopApps.find((item) => app === 'app.' + item.id)
    if (restricted) await checkPage(ctx, req, `desktop:${restricted.id}`)
    return actor.id
  }
  await q`create table if not exists kivo_personal (
    account text not null references kivo_accounts(id), app text not null, name text not null,
    revision integer not null, content text, primary key(account,app,name))`
  @Controller('auth/data/:app/:key')
  @ApiCookieAuth()
  @ApiBearerAuth()
  class PersonalData {
    @Get()
    @ApiQuery({
      name: 'team',
      required: false,
      type: String,
      description: '受限桌面应用需传当前团队 ID，系统管理员除外。',
    })
    @ApiOperation({
      description:
        '读取当前账号下的应用数据。返回 owner、revision 和 value。未写入时版本为 0，值为 null。',
    })
    async get(@Request() req: Req, @Param('app') app: string, @Param('key') key: string) {
      const owner = await ownerFor(req, app, key)
      const [row] =
        await q`select revision,content from kivo_personal where account=${owner} and app=${app} and name=${key}`
      return { owner, revision: Number(row?.revision ?? 0), value: row?.content ?? null }
    }
    @Put()
    @body(input)
    @ApiQuery({
      name: 'team',
      required: false,
      type: String,
      description: '受限桌面应用需传当前团队 ID，系统管理员除外。',
    })
    @ApiOperation({
      description:
        '携带读取时的 owner 和 revision 保存当前账号数据。value 为 null 时清空并保留版本。返回新 revision。',
    })
    @ApiResponse({ status: 409, description: '已在其他设备修改，请重新读取后合并' })
    async put(@Request() req: Req, @Param('app') app: string, @Param('key') key: string) {
      const owner = await ownerFor(req, app, key)
      const data = input.parse(req.body)
      if (owner !== data.owner) throw new ForbiddenException()
      // Compare and swap in one statement. A stale client cannot resurrect a deletion.
      const [row] =
        data.revision === 0
          ? await q`insert into kivo_personal(account,app,name,revision,content) values(${owner},${app},${key},1,${data.value}) on conflict(account,app,name) do nothing returning revision`
          : await q`update kivo_personal set content=${data.value},revision=revision+1 where account=${owner} and app=${app} and name=${key} and revision=${data.revision} returning revision`
      if (!row) throw new ConflictException()
      return { revision: Number(row.revision) }
    }
  }
  return PersonalData
}
