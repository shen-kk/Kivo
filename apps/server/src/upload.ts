import {
  Controller,
  Delete,
  ConflictException,
  Post,
  Put,
  Get,
  Req as Request,
  Param,
  StreamableFile,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common'
import {
  ApiQuery,
  ApiOperation,
  ApiCookieAuth,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
} from '@nestjs/swagger'
import { randomUUID } from 'node:crypto'
import { join, sep, resolve } from 'node:path'
import { mkdir, unlink, lstat, access } from 'node:fs/promises'
import { createWriteStream, createReadStream, constants } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { fileTypeFromFile } from 'file-type'
import { z } from 'zod'
import { uploadMaxMB, chunkBytes, signed, checkPage, body, type Req, type Feature } from './core.js'
import type {} from '@fastify/multipart'
import { objects } from './objects.js'
const formats = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'video/mp4',
  'video/webm',
  'application/pdf',
] as const
const folder = z
  .string()
  .trim()
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/)
  .refine((value) =>
    value
      .split('/')
      .every((part) => part.length <= 48 && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(part)),
  )
const policy = z.strictObject({
  directory: folder.default('files'),
  enabled: z.boolean(),
  maxMB: z.number().int().min(1).max(uploadMaxMB),
  types: z.array(z.enum(formats)).max(formats.length),
  allowAll: z.boolean().default(false),
  extensions: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .max(64)
        .regex(/^[a-z0-9][a-z0-9_+-]*(?:\.[a-z0-9][a-z0-9_+-]*)*$/),
    )
    .max(100)
    .default([]),
})
export const setup: Feature = async (ctx) => {
  const q = ctx.db!.query
  const files = await objects(ctx)
  await q`create table if not exists kivo_remote_files(id text primary key, object_key text not null)`
  const storageRoot = resolve(ctx.dir, process.env.KIVO_UPLOAD_ROOT || '.')
  await mkdir(storageRoot, { recursive: true, mode: 0o700 })
  async function directory(name: string, create = true) {
    let dir = storageRoot
    for (const part of folder.parse(name).split('/')) {
      dir = join(dir, part)
      if (create)
        await mkdir(dir, { mode: 0o700 }).catch((error) => {
          if (error.code !== 'EEXIST') throw error
        })
      const info = await lstat(dir)
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new BadRequestException('存储目录无效')
    }
    if (create) await access(dir, constants.W_OK)
    return dir
  }
  await q`create table if not exists kivo_file_names (id text primary key, name text not null)`
  await q`create table if not exists kivo_file_paths (id text primary key, directory text not null)`
  await q`create table if not exists kivo_files (id text primary key,owner text not null references kivo_accounts(id),mime text not null)`
  await q`create table if not exists kivo_upload_policy (id integer primary key, config text not null)`
  async function readPolicy() {
    const [row] = await q`select config from kivo_upload_policy where id=1`
    return row
      ? policy.parse(JSON.parse(row.config))
      : policy.parse({ enabled: true, maxMB: 20, types: [...formats] })
  }
  @Controller('admin/upload')
  @ApiCookieAuth()
  @ApiBearerAuth()
  class UploadConfig {
    @Get()
    async get(@Request() req: Req) {
      await checkPage(ctx, req, 'settings')
      return {
        policy: await readPolicy(),
        formats,
        storageRoot: join(storageRoot, sep),
        separator: sep,
      }
    }
    @Put()
    @body(policy)
    async save(@Request() req: Req) {
      await checkPage(ctx, req, 'settings', 'edit')
      const config = policy.parse(req.body)
      if (!config.allowAll && !config.types.length && !config.extensions.length)
        throw new BadRequestException('请至少选择一种格式')
      config.extensions = [...new Set(config.extensions)]
      await directory(config.directory)
      config.types = [...new Set(config.types)]
      await q`insert into kivo_upload_policy(id,config) values(1,${JSON.stringify(config)}) on conflict(id) do update set config=excluded.config`
      return config
    }
  }
  async function publish(
    req: Req,
    actor: ReturnType<typeof signed>,
    config: z.infer<typeof policy>,
    id: string,
    path: string,
    folderName: string,
    filename: string,
    mimetype: string,
  ) {
    const name = (filename || 'download').replace(/[\x00-\x1f\x7f/\\]/g, '_').normalize('NFC')
    if (name.length > 255) throw new BadRequestException('文件名过长')
    const detected = (await fileTypeFromFile(path).catch(() => null))?.mime
    const verified =
      detected && detected === mimetype && config.types.some((type) => type === detected)
    if (
      !verified &&
      !config.allowAll &&
      !config.extensions.some((ext) => name.toLowerCase().endsWith('.' + ext))
    )
      throw new BadRequestException('不支持此格式或内容不匹配')
    const mime = verified ? detected! : 'application/octet-stream'
    const objectKey = 'uploads/' + folderName + '/' + id
    if (files.remote) await files.publish(objectKey, path)
    try {
      await q`insert into kivo_file_names(id,name) values(${id},${name})`
      await q`insert into kivo_file_paths(id,directory) values(${id},${folderName})`
      if (files.remote)
        await q`insert into kivo_remote_files(id,object_key) values(${id},${objectKey})`
      await q`insert into kivo_files(id,owner,mime) values(${id},${actor.id},${mime})`
    } catch (error) {
      if (files.remote) {
        await q`delete from kivo_remote_files where id=${id}`
        await files.discard(objectKey).catch(() => {})
      }
      await q`delete from kivo_file_names where id=${id}`
      await q`delete from kivo_file_paths where id=${id}`
      throw error
    }
    if (files.remote) await unlink(path).catch(() => console.warn('上传缓存待清理', id))
    req.target = id
    return { id, url: '/api/v1/files/' + id }
  }
  await q`create table if not exists kivo_chunks(token text primary key,owner text not null,id text not null,directory text not null,meta text not null,received bigint not null,expires bigint not null)`
  const busy = new Set<string>()
  async function discard(token: string, owner: string) {
    const [row] = await q`select * from kivo_chunks where token=${token} and owner=${owner}`
    if (!row) return
    const [done] = await q`select id from kivo_files where id=${row.id}`
    if (!done) {
      const path = join(await directory(row.directory, false), row.id)
      await unlink(path).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
      await q`delete from kivo_file_names where id=${row.id}`
      await q`delete from kivo_file_paths where id=${row.id}`
    }
    await q`delete from kivo_chunks where token=${token}`
  }
  async function clean() {
    for (const row of await q`select token,owner from kivo_chunks where expires<${Date.now()}`) {
      if (busy.has(row.token)) continue
      busy.add(row.token)
      try {
        await discard(row.token, row.owner)
      } finally {
        busy.delete(row.token)
      }
    }
  }
  const timer = setInterval(() => void clean().catch(() => {}), 3600000)
  timer.unref()
  ctx.stopUploads = () => clearInterval(timer)
  await clean().catch(() => {})
  @Controller('files')
  @ApiCookieAuth()
  @ApiBearerAuth()
  class Files {
    @Get('limits')
    @ApiOperation({ description: '当前上传开关、单文件最大字节数 maxSize 和分片字节数 chunkSize' })
    async limits(@Request() req: Req) {
      const actor = signed(req),
        config = await readPolicy()
      return {
        enabled: actor.role !== 'viewer' && config.enabled,
        maxSize: config.maxMB * 1048576,
        chunkSize: chunkBytes,
      }
    }
    @Delete('chunks/:id')
    async cancel(@Request() req: Req, @Param('id') token: string) {
      const actor = signed(req)
      if (busy.has(token)) throw new ConflictException()
      busy.add(token)
      try {
        await discard(token, actor.id)
        return true
      } finally {
        busy.delete(token)
      }
    }
    @Post('chunks/:id')
    @ApiOperation({
      description:
        '随机 32 位十六进制任务 ID。按 offset 顺序提交 8 MiB 分片，末片可更小。返回 offset 或最终 id 和 url。未完成任务 24 小时后过期。',
    })
    @ApiQuery({ name: 'offset', type: Number })
    @ApiQuery({ name: 'total', type: Number })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
      },
    })
    async chunk(@Request() req: Req, @Param('id') token: string) {
      const actor = signed(req)
      if (actor.role === 'viewer') throw new ForbiddenException()
      z.string()
        .regex(/^[a-f0-9]{32}$/)
        .parse(token)
      const { offset, total } = z
        .object({
          offset: z.coerce.number().int().nonnegative(),
          total: z.coerce.number().int().positive(),
        })
        .parse(req.query)
      const config = await readPolicy()
      if (!config.enabled) throw new ForbiddenException()
      if (total > config.maxMB * 1048576) throw new PayloadTooLargeException()
      if (offset >= total || offset % chunkBytes || !req.isMultipart())
        throw new BadRequestException()
      if (busy.has(token)) throw new ConflictException()
      busy.add(token)
      try {
        const expected = Math.min(chunkBytes, total - offset)
        const part = await req.file({ limits: { fileSize: expected + 1 } })
        if (!part || part.fieldname !== 'file' || part.filename.length > 255)
          throw new BadRequestException()
        const meta = JSON.stringify([part.filename, part.mimetype, total])
        const expires = Date.now() + 86400000
        if (!offset) {
          await directory(config.directory)
          await q`insert into kivo_chunks(token,owner,id,directory,meta,received,expires) values(${token},${actor.id},${randomUUID()},${config.directory},${meta},0,${expires}) on conflict(token) do nothing`
        }
        const [row] = await q`select * from kivo_chunks where token=${token} and owner=${actor.id}`
        if (!row || row.meta !== meta || offset > Number(row.received))
          throw new BadRequestException('分片任务不匹配')
        const id = row.id
        const [done] = await q`select id from kivo_files where id=${id}`
        if (done || offset < Number(row.received)) {
          part.file.resume()
          return done ? { id, url: '/api/v1/files/' + id } : { offset: Number(row.received) }
        }
        const path = join(await directory(row.directory, false), id)
        if (offset && (await lstat(path)).size < offset) throw new ConflictException()
        await pipeline(
          part.file,
          createWriteStream(path, { flags: offset ? 'r+' : 'w', start: offset, mode: 0o600 }),
        )
        if (part.file.truncated || part.file.bytesRead !== expected)
          throw new BadRequestException('分片长度不匹配')
        const next = offset + expected
        if (next === total) {
          const { truncate } = await import('node:fs/promises')
          await truncate(path, total)
          try {
            return await publish(
              req,
              actor,
              config,
              id,
              path,
              row.directory,
              part.filename,
              part.mimetype,
            )
          } catch (error) {
            await discard(token, actor.id)
            throw error
          }
        }
        await q`update kivo_chunks set received=${next},expires=${expires} where token=${token}`
        return { offset: next }
      } finally {
        busy.delete(token)
      }
    }
    @Post()
    @ApiConsumes('multipart/form-data')
    @ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
      },
    })
    async upload(@Request() req: Req) {
      const actor = signed(req)
      if (actor.role === 'viewer') throw new ForbiddenException()
      const config = await readPolicy()
      if (!config.enabled) throw new ForbiddenException('上传已关闭')
      if (!req.isMultipart()) throw new BadRequestException()
      const part = await req.file({ limits: { fileSize: config.maxMB * 1024 * 1024 + 1 } })
      if (!part || part.fieldname !== 'file') throw new BadRequestException('请选择文件')
      const id = randomUUID(),
        path = join(await directory(config.directory), id)
      try {
        await pipeline(part.file, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
        if (part.file.truncated || part.file.bytesRead > config.maxMB * 1024 * 1024)
          throw new PayloadTooLargeException()
        return await publish(
          req,
          actor,
          config,
          id,
          path,
          config.directory,
          part.filename,
          part.mimetype,
        )
      } catch (error) {
        await unlink(path).catch(() => {})
        await q`delete from kivo_file_names where id=${id}`
        await q`delete from kivo_file_paths where id=${id}`
        throw error
      }
    }
    @Get(':id')
    async get(@Request() req: Req, @Param('id') id: string) {
      const [row] =
        await q`select f.mime,p.directory,n.name from kivo_files f left join kivo_file_names n on n.id=f.id left join kivo_file_paths p on p.id=f.id where f.id=${id} and f.owner=${signed(req).id}`
      if (!row) throw new NotFoundException()
      const [remote] = await q`select object_key from kivo_remote_files where id=${id}`
      async function disk() {
        const path = join(await directory(row.directory ?? 'files', false), id)
        if (!(await lstat(path).catch(() => null))?.isFile()) throw new NotFoundException()
        return createReadStream(path)
      }
      return new StreamableFile(remote ? await files.download(remote.object_key) : await disk(), {
        type: row.mime,
        disposition:
          row.mime.startsWith('image/') || row.mime.startsWith('video/')
            ? 'inline'
            : "attachment; filename*=UTF-8''" +
              encodeURIComponent(row.name || id).replace(
                /['()*]/g,
                (c) => '%' + c.charCodeAt(0).toString(16),
              ),
      })
    }
  }
  return [Files, UploadConfig]
}
