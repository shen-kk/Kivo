import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  NotFoundException,
  Req as Request,
} from '@nestjs/common'
import { ApiCookieAuth, ApiBearerAuth } from '@nestjs/swagger'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { body, manage, signed, type Req, type Feature } from './core.js'
const schema = z.strictObject({
  recipient: z.string().max(64),
  message: z.string().trim().min(1).max(500),
})
export const setup: Feature = async (ctx) => {
  const q = ctx.db!.query
  await q`create table if not exists kivo_messages (id text primary key,recipient text not null references kivo_accounts(id),message text not null,created bigint not null,seen integer not null default 0)`
  await q`create index if not exists message_list on kivo_messages(recipient,created)`
  @Controller()
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Notifications {
    @Post('admin/notifications')
    @body(schema)
    async send(@Request() req: Req) {
      manage(req)
      const { recipient, message } = schema.parse(req.body)
      if (!(await q`select id from kivo_accounts where id=${recipient}`).length)
        throw new NotFoundException()
      const id = randomUUID()
      await q`insert into kivo_messages(id,recipient,message,created) values(${id},${recipient},${message},${Date.now()})`
      req.target = id
      return { id }
    }
    @Get('notifications')
    async list(@Request() req: Req) {
      const account = signed(req).id
      const { page, size } = z
        .object({
          page: z.coerce.number().int().min(1).max(100000).default(1),
          size: z.coerce.number().int().min(1).max(100).default(20),
        })
        .parse(req.query)
      const items =
        await q`select id,message,created,seen from kivo_messages where recipient=${account} order by created desc,id desc limit ${size} offset ${(page - 1) * size}`
      const [row] =
        await q`select count(*) as total from kivo_messages where recipient=${account} and seen=0`
      return {
        items: items.map((item) => ({ ...item, created: Number(item.created) })),
        unread: Number(row.total),
      }
    }
    @Patch('notifications/:id/read')
    async mark(@Request() req: Req, @Param('id') id: string) {
      if (
        !(
          await q`update kivo_messages set seen=1 where id=${id} and recipient=${signed(req).id} returning id`
        ).length
      )
        throw new NotFoundException()
      return true
    }
  }
  return [Notifications]
}
