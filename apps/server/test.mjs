import test from 'node:test'
import assert from 'node:assert/strict'
import {
  realpathSync,
  writeFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { createServer as httpServer } from 'node:http'
import { buffer } from 'node:stream/consumers'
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
for (const name of Object.keys(process.env))
  if (name.startsWith('KIVO_S3_')) delete process.env[name]
process.env.DATABASE_URL =
  process.env.KIVO_TEST_PG || 'postgres://reader:private-test@db.example:5433/kivo?secret=hidden'
test.after(() => rmSync(dir, { recursive: true, force: true }))
test(
  '系统账号、团队隔离、多级授权、并发冲突与旧会话撤销',
  {
    skip: !JSON.parse(
      readFileSync(new URL('../../project.config.json', import.meta.url)),
    ).server.modules.includes('auth'),
  },
  async () => {
    const old = process.env.KIVO_SQLITE_PATH
    process.env.KIVO_SQLITE_PATH = 'teams.sqlite'
    if (!process.env.KIVO_TEST_PG) {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(dir, 'teams.sqlite'))
      db.exec(
        'create table kivo_accounts (id text primary key,role text not null,salt text not null,secret text not null);create table kivo_sessions (id text primary key,digest text unique not null,account text not null references kivo_accounts(id),client text not null,expires bigint not null)',
      )
      db.exec(
        'create table kivo_teams(id text primary key,name text not null,archived integer not null default 0,revision text not null,structure text not null)',
      )
      db.prepare('insert into kivo_teams values(?,?,0,?,?)').run(
        crypto.randomUUID(),
        '旧版团队',
        crypto.randomUUID(),
        JSON.stringify({
          groups: [],
          members: ['admin', 'viewer'].map((account) => ({
            account,
            role: 'manager',
            groups: [],
            allow: [],
            deny: [],
          })),
          plans: [
            {
              id: crypto.randomUUID(),
              name: '旧版方案',
              accounts: ['admin', 'viewer'],
              groups: [],
              pages: [{ key: 'logs', actions: ['view'] }],
            },
          ],
        }),
      )
      db.close()
    }
    const withPlans = JSON.parse(
      readFileSync(new URL('../../project.config.json', import.meta.url)),
    ).server.modules.includes('permission')
    const modules = withPlans ? ['database', 'auth', 'permission'] : ['database', 'auth']
    const desktopApps = [{ id: 'memo', name: '便签' }]
    let app = await createServer(modules, desktopApps)
    try {
      const paths = (await app.inject('/openapi.json')).json().paths
      assert(paths['/api/v1/admin/teams/{id}'].put.responses[409])
      const call = async (cookie, method, path, payload, status = 200) => {
        const r = await app.inject({
          url: '/api/v1/' + path,
          method,
          payload,
          headers: { 'x-kivo-request': '1', ...(cookie ? { cookie } : {}) },
        })
        assert.equal(r.statusCode, status, method + ' ' + path + ' ' + r.statusCode)
        return r.cookies[0] ? 'kivo_session=' + r.cookies[0].value : r.json().data
      }
      const login = (account, pass = password, status = 201) =>
        call(null, 'POST', 'auth/login', { account, password: pass, client: 'admin' }, status)
      const admin = await login('admin')
      const accounts = 'admin/accounts',
        teams = 'admin/teams'
      if (!process.env.KIVO_TEST_PG) {
        const oldTeam = (await call(admin, 'GET', teams)).find((t) => t.name === '旧版团队')
        const legacy = await call(admin, 'GET', teams + '/' + oldTeam.id)
        assert.deepEqual(
          legacy.members.map((m) => m.account),
          ['viewer'],
        )
        assert.deepEqual(legacy.plans[0].accounts, ['viewer'])
        if (withPlans) {
          const oldUser = await login('viewer')
          await call(admin, 'PUT', 'admin/permissions', [
            { key: 'logs', title: '日志', visible: true, grants: { viewer: ['view'], editor: [] } },
          ])
          assert.deepEqual((await call(oldUser, 'GET', 'permissions/context')).permissions, {})
          await call(oldUser, 'GET', 'admin/logs/access?team=' + oldTeam.id, undefined, 403)
          await call(oldUser, 'GET', 'admin/logs/access', undefined, 403)
          await call(admin, 'PUT', 'admin/permissions', [])
        }
        await call(admin, 'PUT', teams + '/' + oldTeam.id, {
          action: 'archive',
          archived: true,
          revision: legacy.revision,
        })
      }
      const account = { id: 'designer', name: '设计师', teamName: '工作室', password }
      await call(null, 'GET', accounts, undefined, 401)
      const { team } = await call(admin, 'POST', accounts, account, 201)
      await call(admin, 'POST', accounts, account, 409)
      await call(admin, 'POST', accounts, { ...account, id: 'bad/id' }, 400)
      const person = await login('designer'),
        viewer = await login('viewer')
      assert.equal((await call(person, 'GET', 'auth/me')).name, account.name)
      await call(person, 'GET', accounts, undefined, 403)
      await call(person, 'POST', teams, { name: '无权创建' }, 403)
      const directory = await call(admin, 'GET', accounts)
      assert(!JSON.stringify(directory).match(/secret|salt|password/))
      const edit = { name: '设计师', revision: 0, enabled: false }
      const home = teams + '/' + team
      const details = () => call(person, 'GET', home)
      assert.equal((await details()).owner, 'designer')
      assert.equal((await call(admin, 'GET', teams)).filter((t) => t.name === '工作室').length, 1)
      const memberAccount = {
        id: 'worker',
        name: '同事',
        password,
        team,
        revision: (await details()).revision,
        groups: [],
      }
      await call(viewer, 'POST', accounts, memberAccount, 403)
      await call(person, 'POST', accounts, memberAccount, 201)
      await call(person, 'POST', accounts, { ...memberAccount, id: 'stale' }, 409)
      const worker = await login('worker')
      const second = await call(
        admin,
        'POST',
        accounts,
        { ...account, id: 'lead2', teamName: '分部' },
        201,
      )
      const lead2 = await login('lead2')
      await call(
        lead2,
        'POST',
        accounts,
        { ...memberAccount, id: 'another', revision: (await details()).revision },
        403,
      )
      await call(lead2, 'PUT', accounts + '/worker/password', { revision: 0, password }, 403)
      const secondPath = teams + '/' + second.team
      await call(
        admin,
        'PUT',
        secondPath,
        {
          revision: (await call(admin, 'GET', secondPath)).revision,
          action: 'add',
          member: { account: 'worker', role: 'member', allow: [], deny: [], groups: [] },
        },
        403,
      )
      await call(admin, 'PUT', accounts + '/worker/password', { revision: 0, password }, 403)
      await call(admin, 'PUT', accounts + '/worker', edit, 403)
      await call(person, 'POST', accounts, { ...memberAccount, id: 'another', role: 'admin' }, 400)
      assert(!(await call(admin, 'GET', accounts)).some((a) => a.id === 'worker'))
      await call(viewer, 'PUT', accounts + '/worker', edit, 403)
      await call(person, 'PUT', accounts + '/viewer/password', { revision: 0, password }, 403)
      await call(worker, 'POST', accounts, account, 403)
      if (withPlans) {
        const grant = async (who, cmd, status = 200) =>
          call(who, 'PUT', home, { revision: (await details()).revision, ...cmd }, status)
        const plan = {
          name: '查看字典',
          groups: [],
          accounts: [],
          pages: [{ key: 'dictionaries', actions: ['view'] }],
        }
        const permissions = async (who) =>
          (await call(who, 'GET', 'permissions/context')).permissions
        const dict = 'admin/dictionaries?team=' + team
        assert.deepEqual(await permissions(person), {})
        await call(person, 'GET', dict, undefined, 403)
        await grant(person, { action: 'plan', plan }, 403)
        await grant(admin, { action: 'plan', plan })
        assert.deepEqual(await permissions(person), { dictionaries: ['view'] })
        assert.deepEqual(await permissions(lead2), {})
        assert.deepEqual(await permissions(worker), {})
        await call(person, 'GET', dict)
        await call(person, 'POST', dict, {}, 403)
        await call(worker, 'GET', dict, undefined, 403)
        await grant(person, { action: 'usePlans', enabled: true }, 403)
        await grant(admin, { action: 'usePlans', enabled: false })
        assert.deepEqual(await permissions(person), {})
        await call(person, 'GET', dict, undefined, 403)
        await grant(admin, { action: 'usePlans', enabled: true })
        await call(person, 'GET', dict)
        await grant(
          person,
          {
            action: 'plan',
            plan: {
              ...plan,
              name: '编辑',
              pages: [{ key: 'dictionaries', actions: ['view', 'edit'] }],
            },
          },
          403,
        )
        await grant(person, { action: 'group', group: { name: '设计', parent: null, grants: [] } })
        const parent = (await details()).groups[0].id
        await grant(person, { action: 'group', group: { name: '插画', parent, grants: [] } })
        await grant(person, {
          action: 'assign',
          id: (await details()).groups[1].id,
          accounts: ['worker'],
        })
        await grant(person, { action: 'plan', plan: { ...plan, name: '只读', groups: [parent] } })
        await call(worker, 'GET', 'admin/dictionaries', undefined, 403)
        await call(worker, 'GET', 'admin/dictionaries?team=' + team)
        await call(worker, 'POST', 'admin/dictionaries?team=' + team, {}, 403)
        const scope = await call(worker, 'GET', 'permissions/context')
        assert.equal(scope.teamRole, 'member')
        assert.equal((await call(person, 'GET', 'permissions/context')).teamRole, 'owner')
        await call(worker, 'GET', 'permissions/context?team=' + second.team, undefined, 403)
        assert.deepEqual(scope.permissions.dictionaries, ['view'])
        await grant(admin, {
          action: 'plan',
          plan: {
            ...plan,
            name: '个人',
            accounts: [],
            pages: [{ key: 'logs', actions: ['view'] }],
          },
        })
        const systemPlan = (await details()).plans.find((p) => p.name === '个人')
        const direct = {
          action: 'plan',
          id: systemPlan.id,
          plan: { ...plan, name: '个人', accounts: ['worker'], pages: systemPlan.pages },
        }
        await grant(admin, direct, 403)
        await grant(person, direct)
        assert.deepEqual((await call(worker, 'GET', 'permissions/context')).permissions.logs, [
          'view',
        ])
        await grant(admin, { action: 'deletePlan', id: (await details()).plans[0].id })
        await call(worker, 'GET', 'admin/dictionaries?team=' + team, undefined, 403)
        await call(person, 'GET', dict, undefined, 403)
        await grant(admin, { action: 'deletePlan', id: systemPlan.id })
        assert.deepEqual(await permissions(person), {})
        assert.deepEqual(await permissions(worker), {})
        await grant(person, { action: 'deletePlan', id: (await details()).plans[0].id })
        assert.deepEqual((await details()).plans, [])
        await grant(admin, { action: 'plan', plan })
        await grant(admin, { action: 'deletePlan', id: (await details()).plans[0].id })
        assert.deepEqual(await permissions(person), {})
        const appsFor = async (who) => (await call(who, 'GET', 'permissions/context')).desktopApps
        assert.deepEqual(await appsFor(admin), desktopApps)
        assert.deepEqual((await call(admin, 'GET', home)).desktopApps, desktopApps)
        assert.deepEqual((await details()).desktopApps, [])
        const appPlan = {
          ...plan,
          name: '桌面应用',
          pages: [{ key: 'desktop:memo', actions: ['view'] }],
        }
        for (const page of [
          { key: 'desktop:unknown', actions: ['view'] },
          { key: 'desktop:memo', actions: ['view', 'edit'] },
        ])
          await grant(admin, { action: 'plan', plan: { ...appPlan, pages: [page] } }, 400)
        await grant(admin, { action: 'plan', plan: appPlan })
        assert.deepEqual(await appsFor(person), desktopApps)
        assert.deepEqual(await appsFor(lead2), [])
        assert.deepEqual(await appsFor(worker), [])
        const cloud = 'auth/data/app.memo/note'
        const scoped = cloud + '?team=' + team
        const note = { owner: 'worker', revision: 0, value: 'test' }
        await call(worker, 'GET', scoped, undefined, 403)
        await call(worker, 'PUT', scoped, note, 403)
        const id = (await details()).plans[0].id
        await grant(person, { action: 'plan', id, plan: { ...appPlan, accounts: ['worker'] } })
        assert.deepEqual(await appsFor(worker), desktopApps)
        await call(worker, 'GET', cloud, undefined, 403)
        await call(worker, 'GET', cloud + '?team=' + second.team, undefined, 403)
        await call(worker, 'PUT', scoped, note)
        assert.equal((await call(worker, 'GET', scoped)).value, 'test')
        await grant(admin, { action: 'deletePlan', id })
        assert.deepEqual(await appsFor(worker), [])
        await call(worker, 'GET', scoped, undefined, 403)
        await call(worker, 'PUT', scoped, { ...note, revision: 1 }, 403)
      }
      await call(admin, 'PUT', accounts + '/admin', edit, 403)
      const path = teams + '/' + (await call(admin, 'POST', teams, { name: '设计团队' }, 201)).id
      const other = teams + '/' + (await call(admin, 'POST', teams, { name: '另一团队' }, 201)).id
      const read = (who) => call(who, 'GET', path)
      const write = async (cmd, who = lead2, status = 200) =>
        call(who, 'PUT', path, { revision: (await read(admin)).revision, ...cmd }, status)
      await call(viewer, 'GET', path, undefined, 403)
      const group = (name, parent, grants) => ({ action: 'group', group: { name, parent, grants } })
      const blank = await read(admin)
      assert.deepEqual(blank.members, [])
      assert.equal(blank.manager, false)
      assert.deepEqual(blank.rights, ['view'])
      await write(group('测试', null, []), admin, 403)
      await write({ action: 'owner', account: 'admin' }, admin, 400)
      await write({ action: 'owner', account: 'worker' }, admin, 400)
      await write({ action: 'owner', account: 'designer' }, admin)
      await write({ action: 'owner', account: 'lead2' }, admin)
      const first = await read(admin)
      await write(group('设计部', null, ['add', 'rename']))
      await write({ action: 'rename', revision: first.revision, name: '过期写入' }, admin, 409)
      const parent = (await read(admin)).groups[0].id
      await write(group('视觉组', parent, ['createGroup']))
      await write(group('项目组', null, ['view']))
      const [, child, project] = (await read(admin)).groups
      await write({ ...group('设计部', child.id, []), id: parent }, lead2, 400)
      await write({ action: 'deleteGroup', id: parent }, lead2, 400)
      const member = {
        account: 'designer',
        role: 'guest',
        groups: [child.id, project.id],
        allow: ['remove'],
        deny: ['rename'],
      }
      await write({ action: 'edit', member }, admin, 403)
      await write({ action: 'edit', member })
      assert.equal((await call(person, 'GET', teams)).length, 2)
      if (withPlans)
        await call(
          worker,
          'GET',
          'admin/dictionaries?team=' + path.split('/').pop(),
          undefined,
          403,
        )
      await call(person, 'GET', other, undefined, 403)
      const info = await read(person)
      assert.deepEqual(info.rights.sort(), ['add', 'createGroup', 'remove', 'view'])
      await write({ action: 'rename', name: '改名' }, person, 403)
      await write(
        { action: 'edit', member: { ...member, role: 'manager', allow: [], deny: [] } },
        person,
        403,
      )
      await write({ action: 'remove', account: 'lead2' }, person, 403)
      await write(group('新分组', null, ['rename']), person, 403)
      await write(group('新分组', null, []), person)
      const guest = { account: 'viewer', role: 'guest', groups: [], allow: [], deny: [] }
      await write({ action: 'add', member: guest }, person, 403)
      await write({ action: 'owner', account: 'viewer' }, admin)
      await write({ action: 'owner', account: 'lead2' }, admin)
      await write({ action: 'edit', member: guest })
      assert.deepEqual(
        (await read(viewer)).members.map((m) => m.account),
        ['viewer'],
      )
      const assign = { action: 'assign', id: child.id, accounts: ['viewer', 'designer'] }
      await write(assign, person, 403)
      await write({ ...assign, accounts: ['viewer', 'unknown'] }, lead2, 400)
      assert.deepEqual((await read(viewer)).rights, [])
      await write(assign)
      assert((await read(viewer)).rights.includes('rename'))
      assert(!(await read(person)).rights.includes('rename'))
      assert.equal(
        (await read(person)).members.find((m) => m.account === 'designer').groups.length,
        2,
      )
      await write({ action: 'remove', account: 'viewer' }, person)
      await call(viewer, 'GET', path, undefined, 403)
      const lead = { ...guest, role: 'manager' }
      await write({ action: 'owner', account: 'viewer' }, admin)
      await write({ action: 'owner', account: 'lead2' }, admin)
      assert.equal((await read(viewer)).manager, true)
      await call(viewer, 'GET', accounts, undefined, 403)
      await call(viewer, 'GET', other, undefined, 403)
      await write({ action: 'archive', archived: true }, viewer, 403)
      await write({ action: 'edit', member: { ...lead, account: 'designer' } }, viewer, 403)
      await write({ action: 'edit', member: { ...member, deny: ['add'] } }, viewer)
      assert(!(await read(person)).rights.includes('add'))
      await write({ action: 'edit', member }, viewer)
      const otherTeam = await call(admin, 'GET', other)
      await call(admin, 'PUT', other, {
        revision: otherTeam.revision,
        action: 'owner',
        account: 'viewer',
      })
      await call(admin, 'PUT', other, {
        revision: (await call(admin, 'GET', other)).revision,
        action: 'owner',
        account: 'lead2',
      })
      await call(lead2, 'PUT', other, {
        revision: (await call(admin, 'GET', other)).revision,
        action: 'edit',
        member: guest,
      })
      assert.equal((await call(viewer, 'GET', other)).manager, false)
      await call(
        viewer,
        'PUT',
        other,
        {
          revision: (await call(viewer, 'GET', other)).revision,
          action: 'rename',
          name: '越权修改',
        },
        403,
      )
      await write({ action: 'remove', account: 'viewer' })
      assert.deepEqual(
        (await call(viewer, 'GET', teams)).map((t) => t.id),
        [otherTeam.id],
      )
      const revision = (await read(admin)).revision
      const race = await Promise.all(
        ['a', 'b'].map((name) =>
          app.inject({
            url: '/api/v1/' + path,
            method: 'PUT',
            headers: { cookie: lead2, 'x-kivo-request': '1' },
            payload: { action: 'rename', revision, name },
          }),
        ),
      )
      assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409])
      await app.close()
      app = await createServer(modules, desktopApps)
      assert((await read(person)).rights.includes('add'))
      await write({ action: 'archive', archived: true }, admin)
      await call(person, 'GET', path, undefined, 403)
      await write({ action: 'archive', archived: false }, admin)
      await call(admin, 'PUT', accounts + '/designer', edit)
      await login('designer', password, 401)
      await call(admin, 'PUT', accounts + '/designer', { ...edit, enabled: true }, 409)
      await call(admin, 'PUT', accounts + '/designer', { ...edit, enabled: true, revision: 1 })
      await call(person, 'GET', 'auth/me', undefined, 401)
      const another = await login('designer')
      await call(
        admin,
        'PUT',
        accounts + '/designer',
        {
          ...edit,
          enabled: true,
          role: 'admin',
          revision: 2,
        },
        400,
      )
      await call(another, 'GET', 'auth/me')
      const replacement = randomBytes(20).toString('hex')
      await call(admin, 'PUT', accounts + '/designer/password', {
        revision: 2,
        password: replacement,
      })
      await call(another, 'GET', 'auth/me', undefined, 401)
      await login('designer', password, 401)
      const current = await login('designer', replacement)
      assert.equal((await call(current, 'GET', 'auth/sessions')).length, 1)
      assert.equal((await read(current)).manager, false)
      const employee = accounts + '/worker'
      const renewed = randomBytes(20).toString('hex')
      await call(current, 'PUT', employee + '/password', { revision: 0, password: renewed })
      await call(worker, 'GET', 'auth/me', undefined, 401)
      const freshWorker = await login('worker', renewed)
      await call(current, 'PUT', employee, { revision: 1, name: '同事', enabled: false })
      await call(freshWorker, 'GET', 'auth/me', undefined, 401)
      await call(current, 'PUT', employee, { revision: 2, name: '同事', enabled: true })
      await call(freshWorker, 'GET', 'auth/me', undefined, 401)
      await login('worker', renewed)
    } finally {
      await app.close()
      process.env.KIVO_SQLITE_PATH = old
    }
  },
)
test(
  '业务写入只接受字典中已启用的选项值',
  {
    skip: !JSON.parse(
      readFileSync(new URL('../../project.config.json', import.meta.url)),
    ).server.modules.includes('auth'),
  },
  async () => {
    const { requireDictionaryValue } = await import('./dist/dictionaries.js')
    const items = JSON.stringify([
      { label: '网站', value: 'web', enabled: true, tone: 'primary' },
      { label: '旧版', value: 'legacy', enabled: false, tone: 'default' },
    ])
    const ctx = {
      db: { query: async (_sql, code) => (code === 'order_source' ? [{ items }] : []) },
    }
    const check = (value) => requireDictionaryValue(ctx, 'order_source', value)
    assert.equal(await check('web'), 'web')
    for (const value of ['网站', 'legacy', 'unknown'])
      await assert.rejects(check(value), /选项不存在或已停用/)
    await assert.rejects(requireDictionaryValue(ctx, 'unknown', 'web'), /字典不存在/)
  },
)
test(
  'S3 兼容存储通过本机模拟桶读写头像和上传文件',
  {
    skip: !JSON.parse(
      readFileSync(new URL('../../project.config.json', import.meta.url)),
    ).server.modules.includes('auth'),
  },
  async () => {
    const { objects } = await import('./dist/objects.js')
    const data = new Map()
    const server = httpServer(async (req, res) => {
      if (!req.headers.authorization || !req.url.startsWith('/kivo-test/'))
        return res.writeHead(403).end()
      if (req.method === 'PUT') {
        data.set(req.url, await buffer(req))
        return res.writeHead(200, { ETag: '"test"' }).end()
      }
      if (req.method === 'DELETE') {
        data.delete(req.url)
        return res.writeHead(204).end()
      }
      if (req.method === 'GET' && data.has(req.url)) return res.end(data.get(req.url))
      res.writeHead(404).end()
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const config = {
      KIVO_S3_ENDPOINT: 'http://127.0.0.1:' + server.address().port,
      KIVO_S3_REGION: 'us-east-1',
      KIVO_S3_BUCKET: 'kivo-test',
      KIVO_S3_ACCESS_KEY: 'test',
      KIVO_S3_SECRET_KEY: randomBytes(24).toString('hex'),
    }
    try {
      Object.assign(process.env, config)
      const store = await objects({ dir })
      const bytes = randomBytes(64)
      const photo = await store.saveAvatar(bytes)
      assert.match(photo, /^s3:/)
      assert.deepEqual(await store.avatar(photo), bytes)
      const file = join(dir, 'sample.dat')
      writeFileSync(file, bytes)
      const key = 'uploads/files/example'
      await store.publish(key, file)
      assert.deepEqual(await buffer(await store.download(key)), bytes)
      await store.removeAvatar(photo)
      await store.discard(key)
      assert.equal(data.size, 0)
    } finally {
      for (const key of Object.keys(config)) delete process.env[key]
      server.close()
      server.closeAllConnections()
    }
  },
)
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
      const dataPath = 'auth/data/desktop/sites'
      const payload = { owner: 'admin', revision: 0, value: 'private content' }
      const spec = (await app.inject('/openapi.json')).json().paths['/api/v1/auth/data/{app}/{key}']
      assert(spec.get && spec.put.responses[409])
      await call('GET', dataPath, undefined, {}, 401)
      await call('PUT', dataPath, payload, viewer, 403)
      await call('PUT', dataPath, payload, admin)
      await call('PUT', dataPath, payload, desktop, 409)
      assert.deepEqual((await call('GET', dataPath, undefined, desktop)).json().data, {
        ...payload,
        revision: 1,
      })
      assert.equal((await call('GET', dataPath, undefined, viewer)).json().data.value, null)
      assert.equal(
        (await call('GET', 'auth/data/other/sites', undefined, admin)).json().data.value,
        null,
      )
      await call('PUT', dataPath, { ...payload, revision: 1, value: null }, phone)
      await call('PUT', dataPath, payload, admin, 409)
      assert.deepEqual((await call('GET', dataPath, undefined, admin)).json().data, {
        owner: 'admin',
        revision: 2,
        value: null,
      })
      await call('PUT', 'admin/permissions', [], viewer, 403)
      await call('PUT', 'admin/permissions', [], phone, 403)
      await call('PUT', 'admin/permissions', [], admin)
      const dictUrl = 'admin/dictionaries'
      const priority = dictUrl + '/priority'
      const choices = 'auth/dictionaries/priority'
      const low = { value: 'low', label: '低', tone: 'good', enabled: true }
      const high = { value: 'high', label: '高', tone: 'bad', enabled: true }
      const dict = { name: '优先级', code: 'priority', note: '内部备注', items: [low, high] }
      const paths = (await app.inject('/openapi.json')).json().paths
      assert(paths['/api/v1/admin/dictionaries/{code}'].put.responses[409])
      assert(paths['/api/v1/auth/dictionaries/{code}'].get)
      await call('GET', choices, undefined, {}, 401)
      await call('GET', dictUrl, undefined, viewer, 403)
      await call('POST', dictUrl, dict, phone, 403)
      await call('POST', dictUrl, { ...dict, code: '../bad' }, admin, 400)
      await call('POST', dictUrl, { ...dict, items: [low, low] }, admin, 400)
      const created = (await call('POST', dictUrl, dict, admin, 201)).json().data
      await call('POST', dictUrl, dict, admin, 409)
      assert.deepEqual((await call('GET', choices, undefined, phone)).json().data, dict.items)
      await call('DELETE', priority + '?revision=' + created.revision, undefined, admin, 409)
      const edit = {
        name: dict.name,
        note: dict.note,
        revision: created.revision,
        items: [high, { ...low, enabled: false }],
      }
      const rules = ['logs', 'settings', 'dictionaries'].map((key) => ({
        key,
        title: key,
        visible: true,
        grants: { viewer: ['view'], editor: [] },
      }))
      await call('PUT', 'admin/permissions', rules, admin)
      await call('GET', priority, undefined, viewer)
      await call('PUT', priority, edit, viewer, 403)
      await call(
        'PUT',
        'admin/permissions',
        [{ ...rules[2], grants: { viewer: ['view', 'edit'], editor: [] } }],
        admin,
      )
      await call('PUT', priority, { ...edit, items: [] }, viewer, 403)
      await call(
        'PUT',
        priority,
        { ...edit, items: [...edit.items, { ...low, value: 'x', label: 'X' }] },
        viewer,
        403,
      )
      const updated = (await call('PUT', priority, edit, viewer)).json().data
      await call('PUT', priority, edit, admin, 409)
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
      if (!process.env.KIVO_TEST_PG) {
        const { DatabaseSync } = await import('node:sqlite')
        const db = new DatabaseSync(join(dir, process.env.KIVO_SQLITE_PATH))
        db.prepare('insert into kivo_avatars(account,png) values(?,?)').run(
          'admin',
          file.toString('base64'),
        )
        db.close()
      }
      app = await createServer()
      assert.deepEqual((await call('GET', choices, undefined, desktop)).json().data, edit.items)
      const empty = (
        await call('PUT', priority, { ...edit, revision: updated.revision, items: [] }, admin)
      ).json().data
      await call('DELETE', priority + '?revision=' + updated.revision, undefined, admin, 409)
      await call('DELETE', priority + '?revision=' + empty.revision, undefined, viewer, 403)
      await call('DELETE', priority + '?revision=' + empty.revision, undefined, admin)
      await call('GET', choices, undefined, admin, 404)
      if (!process.env.KIVO_TEST_PG) {
        assert.equal(
          (await call('GET', 'auth/avatar', undefined, desktop)).json().data,
          file.toString('base64'),
        )
        const { DatabaseSync } = await import('node:sqlite')
        const db = new DatabaseSync(join(dir, process.env.KIVO_SQLITE_PATH), { readOnly: true })
        assert.equal(db.prepare('select count(*) as n from kivo_avatars').get().n, 0)
        db.close()
      }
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
      assert.equal(readdirSync(join(dir, 'uploads/avatars')).length, 1)
      await call('GET', 'auth/avatar', undefined, phone, 401)
      assert.equal((await call('GET', 'auth/avatar', undefined, viewer)).json().data, null)
      const newPassword = randomBytes(3).toString('hex')
      const update = { currentPassword: password, newPassword }
      const second = await login('desktop')
      assert.equal((await call('GET', 'auth/avatar', undefined, second)).json().data, png)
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
      assert.equal(readdirSync(join(dir, 'uploads/avatars')).length, 0)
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
