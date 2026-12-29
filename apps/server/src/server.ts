import 'reflect-metadata'
import { desktopApps } from './desktopApps.js'
import { journal } from './journal.js'
import { Controller, Get, Module, HttpException, StreamableFile, type Type } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'
import { map } from 'rxjs'
import { readFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import rate from '@fastify/rate-limit'
import { uploadMaxMB, client, type Context, type Req, type Feature } from './core.js'
import type { FastifyReply } from 'fastify'

const config = JSON.parse(
  readFileSync(new URL('../../../project.config.json', import.meta.url), 'utf8'),
).server
const optional = (id: string) => import(id)
export async function createServer(modules: string[] = config.modules, apps = desktopApps) {
  const dir = resolve(process.env.KIVO_DATA_DIR || '.kivo-data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const ctx: Context = {
    desktopApps: apps,
    journal: journal(dir),
    modules,
    dir,
    driver: process.env.DATABASE_DRIVER || config.driver,
  }
  await ctx.journal.clean()
  @Controller()
  class Status {
    @Get('health') async check() {
      if (ctx.db) await ctx.db.query`select 1`
      return { status: 'ok', modules }
    }
  }
  const controllers: Type[] = [Status]
  for (const name of ['database', 'auth', 'permission', 'upload', 'notification']) {
    if (!modules.includes(name)) continue
    if ((name === 'auth' && !ctx.db) || (!['auth', 'database'].includes(name) && !ctx.authenticate))
      throw Error('模块缺少依赖 ' + name)
    const { setup }: { setup: Feature } = await optional('./' + name + '.js')
    controllers.push(...(await setup(ctx)))
  }
  @Module({ controllers })
  class Server {}
  const adapter = new FastifyAdapter({
    bodyLimit: 1024 * 1024,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    requestTimeout: 120000,
  })
  const app = await NestFactory.create<NestFastifyApplication>(Server, adapter, {
    logger: false,
    abortOnError: false,
  })
  const http = adapter.getInstance()
  http.addHook('onClose', async () => {
    ctx.stopUploads?.()
    await ctx.journal.close()
    await ctx.db?.close()
  })
  http.addHook('onRequest', async (req, res) => {
    res
      .header('X-Request-Id', req.id)
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
  })
  http.addHook('onResponse', async (request, res) => {
    const req = request as Req
    const route = req.routeOptions.url || 'unmatched'
    const row = {
      time: new Date().toISOString(),
      requestId: req.id,
      client: req.actor?.client ?? req.source ?? 'unknown',
      source: req.source ? 'declared' : req.actor ? 'session' : 'unknown',
      account: req.actor?.id ?? null,
      area: route.startsWith('/api/v1/admin/') ? 'admin' : 'shared',
      route,
      method: req.method,
      status: res.statusCode,
      durationMs: Math.round(res.elapsedTime),
    }
    function log(kind: 'access' | 'audit', details: object) {
      void ctx.journal.append(kind, { ...row, ...details })
    }
    log('access', {})
    const target = (req.params as { id?: string })?.id
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) || res.statusCode === 403)
      log('audit', {
        target: req.target ?? (target && /^[0-9a-f-]{36}$/i.test(target) ? target : undefined),
        success: res.statusCode < 400,
      })
  })
  const limited = new Set(['/api/v1/auth/login', '/api/v1/auth/password'])
  await http.register(rate, {
    keyGenerator: (req) => {
      const route = req.routeOptions.url ?? ''
      if (route.endsWith('/files/chunks/:id')) return req.ip + '|chunks'
      return req.ip + '|' + (limited.has(route) ? route : 'general')
    },
    max: (req) =>
      req.routeOptions.url?.endsWith('/files/chunks/:id')
        ? 4000
        : limited.has(req.routeOptions.url ?? '')
          ? 15
          : 240,
    timeWindow: 60000,
  })
  if (ctx.authenticate) await http.register((await optional('@fastify/cookie')).default)
  if (modules.includes('upload'))
    await http.register((await optional('@fastify/multipart')).default, {
      limits: { fileSize: uploadMaxMB * 1024 * 1024 + 1, files: 1, fields: 3 },
    })
  app.setGlobalPrefix('api/v1')
  app.useGlobalGuards({
    async canActivate(context) {
      const req = context.switchToHttp().getRequest<Req>()
      const login = req.routeOptions.url === '/api/v1/auth/login'
      if (login) req.source = client.safeParse((req.body as { client?: unknown })?.client).data
      if (ctx.authenticate && !login) req.actor = await ctx.authenticate(req)
      if (
        !['GET', 'HEAD'].includes(req.method) &&
        !req.headers.authorization?.startsWith('Bearer ') &&
        req.headers['x-kivo-request'] !== '1'
      )
        throw new HttpException('缺少请求标识', 403)
      return true
    },
  })
  app.useGlobalInterceptors({
    intercept(context, next) {
      const req = context.switchToHttp().getRequest<Req>()
      return next
        .handle()
        .pipe(
          map((data) =>
            data instanceof StreamableFile ? data : { code: 0, data, requestId: req.id },
          ),
        )
    },
  })
  app.useGlobalFilters({
    catch(error: unknown, host) {
      const http = host.switchToHttp(),
        res = http.getResponse<FastifyReply>(),
        req = http.getRequest<Req>()
      const status = (error as { statusCode?: number })?.statusCode
      const code =
        error instanceof HttpException
          ? error.getStatus()
          : error instanceof ZodError
            ? 400
            : status && status >= 400 && status < 500
              ? status
              : 500
      const message =
        code >= 500 ? '服务暂时不可用' : error instanceof HttpException ? error.message : '参数无效'
      res.status(code).send({ code, message, requestId: req.id })
    },
  })
  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_DOCS === 'true') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Kivo Server')
        .setVersion('1.0')
        .setDescription('写请求携带 X-Kivo-Request: 1。JSON 返回 code、data 和 requestId。')
        .addCookieAuth('kivo_session')
        .addBearerAuth()
        .build(),
    )
    for (const [path, entry] of Object.entries(doc.paths)) {
      for (const method of ['post', 'put', 'patch', 'delete', 'get'] as const) {
        const operation = entry[method]
        if (!operation) continue
        if (
          modules.includes('permission') &&
          /^\/api\/v1\/admin\/(dictionaries|database|logs|upload)(\/|$)/.test(path)
        ) {
          ;(operation.parameters ??= []).push({
            in: 'query',
            name: 'team',
            required: false,
            description: '当前团队 ID。已加入采用菜单方案的团队时，非系统管理员必须指定所属团队。',
            schema: { type: 'string', format: 'uuid' },
          })
        }
        if (method !== 'get')
          (operation.parameters ??= []).push({
            in: 'header',
            name: 'X-Kivo-Request',
            required: true,
            schema: { type: 'string', default: '1' },
          })
        if (path.endsWith('/notifications') && method === 'get') {
          for (const name of ['page', 'size'])
            (operation.parameters ??= []).push({
              in: 'query',
              name,
              schema: { type: 'integer', minimum: 1, maximum: name === 'page' ? 100000 : 100 },
            })
        }
        const binary = path.endsWith('/files/{id}')
        operation.responses[method === 'post' ? '201' : '200'] = {
          description: '成功',
          content: binary
            ? { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } }
            : {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      code: { type: 'integer' },
                      requestId: { type: 'string' },
                      data: {},
                    },
                  },
                },
              },
        }
      }
    }
    http.get('/openapi.json', async () => doc)
    http.get('/docs', async (_, r) =>
      r
        .type('text/html')
        .send(
          '<!doctype html><meta charset="utf-8"><div id="app"></div><script src="/scalar.js"></script><script>Scalar.createApiReference("#app",{url:"/openapi.json",telemetry:false})</script>',
        ),
    )
    http.get('/scalar.js', async (_, r) =>
      r
        .type('application/javascript')
        .send(
          readFileSync(
            fileURLToPath(
              new URL('browser/standalone.js', import.meta.resolve('@scalar/api-reference')),
            ),
          ),
        ),
    )
  }
  await app.init()
  return app
}
