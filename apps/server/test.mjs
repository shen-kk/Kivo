import test from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { journal } from './dist/journal.js'
import { createServer } from './dist/server.js'
const dir = mkdtempSync(join(tmpdir(), 'kivo-api-'))
process.env.KIVO_DATA_DIR = dir
const password = randomBytes(24).toString('hex')
process.env.KIVO_ADMIN_PASSWORD = password
process.env.KIVO_VIEWER_PASSWORD = password
process.env.DATABASE_DRIVER = process.env.KIVO_TEST_PG ? 'postgres' : 'sqlite'
process.env.KIVO_SQLITE_PATH = 'db/业务.sqlite'
process.env.KIVO_UPLOAD_ROOT = join(dir, 'uploads')
process.env.DATABASE_URL =
  process.env.KIVO_TEST_PG || 'postgres://reader:private-test@db.example:5433/kivo?secret=hidden'
test.after(() => rmSync(dir, { recursive: true, force: true }))
test('核心不依赖数据库，关闭模块后不注册路由', async () => {
  const app = await createServer([])
  try {
    const doc = (await app.inject('/openapi.json')).json()
    assert.deepEqual(Object.keys(doc.paths), ['/api/v1/health'])
    assert.equal((await app.inject('/api/v1/health')).statusCode, 200)
  } finally {
    await app.close()
  }
})
test(
  '多端会话、角色、上传、通知、审计与持久化',
  {
    skip:
      JSON.parse(readFileSync(new URL('../../project.config.json', import.meta.url))).server.modules
        .length !== 5,
  },
  async () => {
    let app = await createServer()
    try {
      async function call(method, path, payload, auth = {}, status = 200) {
        const r = await app.inject({
          method,
          url: '/api/v1/' + path,
          payload,
          headers: { 'x-kivo-request': '1', ...auth },
        })
        assert.equal(
          r.statusCode,
          status,
          path + ' ' + r.statusCode + ' ' + (r.statusCode >= 400 ? r.body.slice(0, 140) : ''),
        )
        return r
      }
      async function login(client, account = 'admin') {
        const r = await call('POST', 'auth/login', { account, password, client }, {}, 201)
        return r.cookies.length
          ? { cookie: 'kivo_session=' + r.cookies[0].value }
          : { authorization: 'Bearer ' + r.json().data.token }
      }
      await call('GET', 'auth/me', undefined, {}, 401)
      await call(
        'POST',
        'auth/login',
        { account: 'admin', password: 'wrong', client: 'desktop' },
        {},
        401,
      )
      for (let n = 0; n < 16; n++) await call('GET', 'health', undefined)
      const admin = await login('admin'),
        phone = await login('app'),
        desktop = await login('desktop'),
        viewer = await login('admin', 'viewer')
      await call('PUT', 'admin/permissions', [], viewer, 403)
      await call('PUT', 'admin/permissions', [], phone, 403)
      await call('PUT', 'admin/permissions', [], admin)
      const rules = ['logs', 'settings'].map((key) => ({
        key,
        title: key,
        visible: true,
        grants: { viewer: ['view'], editor: [] },
      }))
      await call('PUT', 'admin/permissions', rules, admin)
      for (const path of ['admin/logs/access', 'admin/database', 'admin/upload']) {
        await call('GET', path, undefined, viewer)
        await call('GET', path, undefined, desktop, 403)
      }
      const readOnly = (await call('GET', 'admin/upload', undefined, viewer)).json().data.policy
      await call('PUT', 'admin/upload', readOnly, viewer, 403)
      await call('PUT', 'admin/permissions', [{ ...rules[0], key: 'profile' }], admin, 403)
      await call('PUT', 'admin/permissions', [{ ...rules[0], key: 'access' }], admin, 403)
      await call('PUT', 'admin/permissions', [], admin)
      const list = (await call('GET', 'auth/sessions', undefined, admin)).json().data
      assert.equal(list.length, 3)
      assert(list.every((x) => typeof x.expires === 'number'))
      const other = list.find((x) => x.client === 'desktop')
      await call('DELETE', 'auth/sessions/' + other.id, undefined, viewer, 403)
      const sent = await call(
        'POST',
        'admin/notifications',
        { recipient: 'admin', message: 'private content' },
        admin,
        201,
      )
      const id = sent.json().data.id
      await call('PATCH', 'notifications/' + id + '/read', undefined, viewer, 404)
      await call('PATCH', 'notifications/' + id + '/read', undefined, phone)
      assert.equal((await call('GET', 'notifications', undefined, desktop)).json().data.unread, 0)
      const upload = (buf, name = 'a.png', type = 'image/png') =>
        Buffer.concat([
          Buffer.from(
            '--Kivo\r\nContent-Disposition: form-data; name="file"; filename="' +
              name +
              '"\r\nContent-Type: ' +
              type +
              '\r\n\r\n',
          ),
          buf,
          Buffer.from('\r\n--Kivo--\r\n'),
        ])
      const headers = { ...admin, 'content-type': 'multipart/form-data; boundary=Kivo' }
      await call('POST', 'files', upload(Buffer.from('invalid')), headers, 400)
      const file = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFWQAAAAASUVORK5CYII=',
        'base64',
      )
      for (const path of ['admin/database', 'admin/logs/access', 'admin/upload']) {
        await call('GET', path, undefined, viewer, 403)
        await call('GET', path, undefined, desktop, 403)
      }
      const db = (await call('GET', 'admin/database', undefined, admin)).json().data
      assert.equal(db.driver, process.env.DATABASE_DRIVER)
      if (db.driver === 'sqlite') {
        assert.equal(realpathSync(db.path), realpathSync(join(dir, 'db/业务.sqlite')))
        assert.equal(db.name, '业务.sqlite')
        assert.deepEqual(db.postgres, {
          status: 'configured',
          host: 'db.example',
          port: 5433,
          name: 'kivo',
          username: 'reader',
        })
      } else {
        assert(db.host && db.port && db.username)
        assert.equal(typeof db.tls, 'boolean')
      }
      assert(!('password' in db))
      assert(!('url' in db))
      const audit = (await call('GET', 'admin/logs/audit', undefined, admin)).json().data.items
      assert(audit.some((row) => row.client === 'desktop'))
      await call('GET', 'admin/logs/invalid', undefined, admin, 400)
      const { policy, storageRoot, separator } = (
        await call('GET', 'admin/upload', undefined, admin)
      ).json().data
      assert.equal(
        storageRoot + policy.directory.split('/').join(separator),
        join(dir, 'uploads/files'),
      )
      await call('PUT', 'admin/upload', policy, viewer, 403)
      await call('PUT', 'admin/upload', { ...policy, maxMB: 5121 }, admin, 400)
      await call('PUT', 'admin/upload', { ...policy, maxMB: 5120, allowAll: true }, admin)
      const limits = (await call('GET', 'files/limits', undefined, admin)).json().data
      assert.equal(limits.maxSize, 5368709120)
      const chunk = Buffer.alloc(limits.chunkSize, 7)
      const task = 'files/chunks/' + randomBytes(16).toString('hex')
      const first = task + '?offset=0&total=' + (chunk.length + 1)
      await call('POST', task + '?offset=0&total=5368709121', upload(file), headers, 413)
      await call('POST', first, upload(file), headers, 400)
      for (let n = 0; n < 2; n++)
        assert.equal(
          (await call('POST', first, upload(chunk), headers, 201)).json().data.offset,
          chunk.length,
        )
      const last = task + '?offset=' + chunk.length + '&total=' + (chunk.length + 1)
      const savedChunk = (await call('POST', last, upload(Buffer.from([8])), headers, 201)).json()
        .data
      assert.equal(
        (await call('POST', last, upload(Buffer.from([8])), headers, 201)).json().data.id,
        savedChunk.id,
      )
      assert.deepEqual(
        readFileSync(join(dir, 'uploads/files', savedChunk.id)),
        Buffer.concat([chunk, Buffer.from([8])]),
      )
      await call('PUT', 'admin/upload', { ...policy, enabled: false }, admin)
      await call('POST', 'files', upload(file), headers, 403)
      await call('PUT', 'admin/upload', { ...policy, types: ['image/jpeg'] }, admin)
      await call('POST', 'files', upload(file), headers, 400)
      await call('PUT', 'admin/upload', { ...policy, maxMB: 1 }, admin)
      await call('POST', 'files', upload(Buffer.alloc(1048577)), headers, 413)
      await call('PUT', 'admin/upload', { ...policy, types: [], extensions: [] }, admin, 400)
      await call('PUT', 'admin/upload', { ...policy, extensions: ['*'] }, admin, 400)
      const raw = Buffer.from('arbitrary file')
      const custom = upload(raw, 'sample.TAR.GZ', 'application/octet-stream')
      await call('POST', 'files', custom, headers, 400)
      await call('PUT', 'admin/upload', { ...policy, types: [], extensions: ['tar.gz'] }, admin)
      const customFile = (await call('POST', 'files', custom, headers, 201)).json().data
      const downloaded = await call('GET', 'files/' + customFile.id, undefined, admin)
      assert.match(downloaded.headers['content-disposition'], /^attachment;.*sample.TAR.GZ/)
      assert.deepEqual(downloaded.rawPayload, raw)
      await call(
        'POST',
        'files',
        upload(raw, 'a.tar.gz.exe', 'application/octet-stream'),
        headers,
        400,
      )
      await call('PUT', 'admin/upload', { ...policy, allowAll: true }, admin)
      for (const name of ['sample.html', 'README']) {
        const saved = (
          await call('POST', 'files', upload(raw, name, 'text/html'), headers, 201)
        ).json().data
        const response = await call('GET', 'files/' + saved.id, undefined, admin)
        assert.equal(response.headers['content-type'], 'application/octet-stream')
        assert.match(response.headers['content-disposition'], /^attachment/)
        await call('GET', 'files/' + saved.id, undefined, viewer, 404)
      }
      await call('PUT', 'admin/upload', { ...policy, maxMB: 1 }, admin)
      const result = (await call('POST', 'files', upload(file), headers, 201)).json().data
      for (const directory of ['../escape', '/tmp', 'bad//path', 'folder/..', 'C:\\tmp']) {
        await call('PUT', 'admin/upload', { ...policy, directory }, admin, 400)
      }
      await call('PUT', 'admin/upload', { ...policy, directory: 'media/images', maxMB: 1 }, admin)
      const secondFile = (await call('POST', 'files', upload(file), headers, 201)).json().data
      assert.deepEqual(readFileSync(join(dir, 'uploads/media/images', secondFile.id)), file)
      await call('GET', 'files/' + result.id, undefined, viewer, 404)
      assert.deepEqual(
        (await call('GET', 'files/' + result.id, undefined, desktop)).rawPayload,
        file,
      )
      await call('POST', 'auth/logout', undefined, phone, 201)
      await call('GET', 'auth/me', undefined, phone, 401)
      await app.close()
      app = await createServer()
      assert.equal(
        (await call('GET', 'admin/upload', undefined, admin)).json().data.policy.maxMB,
        1,
      )
      await call('PUT', 'admin/upload', policy, admin)
      assert.deepEqual(
        (await call('GET', 'files/' + secondFile.id, undefined, admin)).rawPayload,
        file,
      )
      assert.equal(
        (await call('GET', 'notifications', undefined, desktop)).json().data.items[0].id,
        id,
      )
      await call('DELETE', 'auth/sessions/' + other.id, undefined, admin)
      await call('GET', 'auth/me', undefined, desktop, 401)
      const png = file.toString('base64')
      await call('PUT', 'auth/avatar', { png }, {}, 401)
      await call('PUT', 'auth/avatar', { png: 'AAAA' }, admin, 400)
      await call('PUT', 'auth/avatar', { png }, admin)
      assert.equal((await call('GET', 'auth/avatar', undefined, viewer)).json().data, null)
      const newPassword = randomBytes(3).toString('hex')
      const update = { currentPassword: password, newPassword }
      const second = await login('desktop')
      await call('POST', 'auth/password', update, {}, 401)
      await call('POST', 'auth/password', { ...update, currentPassword: 'wrong' }, admin, 403)
      await call('POST', 'auth/password', { ...update, newPassword: password }, admin, 400)
      await call('POST', 'auth/password', { ...update, newPassword: 'short' }, admin, 400)
      await call('POST', 'auth/password', update, admin, 201)
      for (const session of [admin, second]) await call('GET', 'auth/me', undefined, session, 401)
      await call('GET', 'auth/me', undefined, viewer)
      await call('POST', 'auth/login', { account: 'admin', password, client: 'admin' }, {}, 401)
      await call(
        'POST',
        'auth/login',
        { account: 'admin', password: newPassword, client: 'admin' },
        {},
        201,
      )
      const fresh = await call(
        'POST',
        'auth/login',
        { account: 'admin', password: newPassword, client: 'desktop' },
        {},
        201,
      )
      const native = { authorization: 'Bearer ' + fresh.json().data.token }
      assert.equal((await call('GET', 'auth/avatar', undefined, native)).json().data, png)
      await call('DELETE', 'auth/avatar', undefined, native)
      assert.equal((await call('GET', 'auth/avatar', undefined, native)).json().data, null)
      const logs = readFileSync(join(dir, 'audit.jsonl'), 'utf8')
      for (const secret of [
        password,
        newPassword,
        png,
        admin.cookie.split('=')[1],
        desktop.authorization.slice(7),
        'private content',
      ])
        assert(!logs.includes(secret))
      assert(logs.includes('"client":"desktop"'))
      assert(logs.includes('"status":403'))
      assert(logs.includes(sent.json().requestId))
    } finally {
      await app.close()
    }
  },
)

test('日志清理保留近期记录，跨块深分页与筛选按完整结果统计', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kivo-log-'))
  const store = journal(root)
  try {
    const now = Date.now()
    const rows = Array.from({ length: 5603 }, (_, i) =>
      JSON.stringify({
        requestId: 'req-' + i,
        time: new Date(now - 100000 + i).toISOString(),
        client: i % 2 ? 'desktop' : 'admin',
        status: i % 5 ? 200 : 403,
        route: '/api/v1/' + 'a'.repeat(110),
        account: '管理员',
      }),
    )
    const old = JSON.stringify({
      requestId: 'expired',
      time: new Date(now - 8 * 86400000).toISOString(),
    })
    for (const name of ['access', 'audit'])
      writeFileSync(join(root, name + '.jsonl'), [old, ...rows].join('\n') + '\n')
    await Promise.all([
      store.clean(now),
      store.append('access', {
        time: new Date(now).toISOString(),
        requestId: 'concurrent',
        status: 200,
      }),
    ])
    for (const name of ['access', 'audit'])
      assert(!readFileSync(join(root, name + '.jsonl'), 'utf8').includes('expired'))
    const result = await store.list('access', { page: 57, size: 100 })
    assert.equal(result.total, 5604)
    assert.deepEqual(
      result.items.map((i) => i.requestId),
      ['req-3', 'req-2', 'req-1', 'req-0'],
    )
    await store.append('access', { time: new Date().toISOString(), requestId: 'new', status: 200 })
    assert.equal((await store.list('access', { before: now - 1 })).total, 5603)
    const filtered = await store.list('audit', {
      client: 'admin',
      q: '管理员',
      errors: '1',
      size: 10,
    })
    assert.equal(filtered.total, 561)
    assert.equal(filtered.items.length, 10)
    assert.equal(filtered.errorCount, 561)
    await assert.rejects(store.list('audit', { size: 0 }))
  } finally {
    await store.close()
    rmSync(root, { recursive: true, force: true })
  }
})
