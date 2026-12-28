import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req as Request,
} from '@nestjs/common'
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiQuery, ApiResponse } from '@nestjs/swagger'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { body, checkPage, signed, type Req, type Context } from './core.js'

const identifier = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
const option = z.strictObject({
  label: z.string().trim().min(1).max(64),
  value: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/),
  enabled: z.boolean(),
  tone: z.enum(['default', 'primary', 'good', 'warn', 'bad']),
})
const fields = z.strictObject({
  name: z.string().trim().min(1).max(48),
  note: z.string().trim().max(160),
  items: z.array(option).max(500),
})
const create = fields.extend({ code: identifier })
const update = fields.extend({ revision: z.uuid() })
type Item = z.infer<typeof option>

function encode(items: Item[]) {
  for (const key of ['label', 'value'] as const)
    if (new Set(items.map((item) => item[key])).size !== items.length)
      throw new BadRequestException(key === 'value' ? '选项值不能重复' : '选项名称不能重复')
  return JSON.stringify(items)
}
async function read(ctx: Context, code: string) {
  identifier.parse(code)
  const [row] = await ctx.db!
    .query`select code,name,note,revision,items from kivo_dictionaries where code=${code}`
  if (!row) throw new NotFoundException('字典不存在')
  return {
    code,
    name: row.name,
    note: row.note,
    revision: row.revision,
    items: JSON.parse(row.items) as Item[],
  }
}

// Call this from business write handlers after checking their own resource permissions.
export async function requireDictionaryValue(ctx: Context, code: string, value: string) {
  const dict = await read(ctx, code)
  if (!dict.items.some((item) => item.enabled && item.value === value))
    throw new BadRequestException('选项不存在或已停用')
  return value
}
function stale() {
  return new ConflictException('字典已被其他人修改，请刷新后重试')
}
export async function dictionaries(ctx: Context) {
  const q = ctx.db!.query
  await q`create table if not exists kivo_dictionaries (
    code text primary key, name text not null, note text not null,
    revision text not null, items text not null, item_count integer not null)`

  @Controller()
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Dictionaries {
    @Get('auth/dictionaries/:code')
    @ApiOperation({
      summary: '登录后按编码读取有序选项',
      description: '返回 label、value、enabled、tone 数组。停用项仅供历史回显，不含管理备注。',
    })
    async options(@Request() req: Req, @Param('code') code: string) {
      signed(req)
      return (await read(ctx, code)).items
    }

    @Get('admin/dictionaries')
    @ApiOperation({ summary: '查询字典目录及各字典的选项数' })
    async list(@Request() req: Req) {
      await checkPage(ctx, req, 'dictionaries')
      const rows = await q`select code,name,item_count from kivo_dictionaries order by code`
      return rows.map((row) => ({ code: row.code, name: row.name, count: Number(row.item_count) }))
    }

    @Get('admin/dictionaries/:code')
    @ApiOperation({ summary: '读取字典详情、版本和全部选项' })
    async detail(@Request() req: Req, @Param('code') code: string) {
      await checkPage(ctx, req, 'dictionaries')
      return read(ctx, code)
    }

    @Post('admin/dictionaries')
    @body(create)
    @ApiOperation({ summary: '新建字典，可同时创建有序选项' })
    @ApiResponse({ status: 409, description: '字典编码已存在' })
    async add(@Request() req: Req) {
      await checkPage(ctx, req, 'dictionaries', 'create')
      const data = create.parse(req.body)
      const { code, name, note, items } = data
      req.target = code
      const revision = randomUUID()
      const [row] = await q`insert into kivo_dictionaries(code,name,note,revision,items,item_count)
        values(${code},${name},${note},${revision},${encode(items)},${items.length})
        on conflict(code) do nothing returning code`
      if (!row) throw new ConflictException('字典编码已存在')
      return { ...data, revision }
    }

    @Put('admin/dictionaries/:code')
    @body(update)
    @ApiOperation({
      summary: '按版本保存字典',
      description: '提交完整选项数组，数组顺序即展示顺序。按实际变更分别检查新增、编辑和删除权限。',
    })
    @ApiResponse({ status: 409, description: '版本过期' })
    async save(@Request() req: Req, @Param('code') code: string) {
      await checkPage(ctx, req, 'dictionaries')
      const data = update.parse(req.body)
      const old = await read(ctx, code)
      req.target = code
      if (data.revision !== old.revision) throw stale()
      const { name, note, items } = data
      const content = encode(items)
      const before = new Set(old.items.map((i) => i.value))
      const after = new Set(items.map((i) => i.value))
      if (items.some((i) => !before.has(i.value)))
        await checkPage(ctx, req, 'dictionaries', 'create')
      if (old.items.some((i) => !after.has(i.value)))
        await checkPage(ctx, req, 'dictionaries', 'delete')
      const previous = old.items.filter((i) => after.has(i.value))
      const retained = items.filter((i) => before.has(i.value))
      if (
        name !== old.name ||
        note !== old.note ||
        JSON.stringify(previous) !== JSON.stringify(retained) ||
        content === JSON.stringify(old.items)
      )
        await checkPage(ctx, req, 'dictionaries', 'edit')
      const revision = randomUUID()
      const [row] =
        await q`update kivo_dictionaries set name=${name},note=${note},revision=${revision},
        items=${content},item_count=${items.length} where code=${code} and revision=${data.revision} returning code`
      if (!row) throw stale()
      return { code, ...data, revision }
    }

    @Delete('admin/dictionaries/:code')
    @ApiQuery({ name: 'revision', type: String, required: true })
    @ApiOperation({ summary: '按版本删除空字典' })
    @ApiResponse({ status: 409, description: '版本过期或仍有选项' })
    async remove(
      @Request() req: Req,
      @Param('code') code: string,
      @Query('revision') revision: string,
    ) {
      await checkPage(ctx, req, 'dictionaries', 'delete')
      identifier.parse(code)
      z.uuid().parse(revision)
      req.target = code
      const [row] =
        await q`delete from kivo_dictionaries where code=${code} and revision=${revision}
        and item_count=0 returning code`
      if (!row) throw new ConflictException('请刷新并确认字典为空后再删除')
      return true
    }
  }
  return Dictionaries
}
