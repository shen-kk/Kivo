import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createProject } from '../scripts/create.mjs'
test('微应用同步按端输出字段，拒绝缺少标识的条目', () => {
  const root = mkdtempSync(join(tmpdir(), 'kivo-micro-'))
  try {
    const cwd = createProject(join(root, 'demo'), '示例', ['desktop', 'mobile', 'server'])
    const app = { id: 'memo', name: '应用', version: '1.0.0', preload: false, keepAlive: true }
    const sync = (id, desktopLogin = true) => {
      const dir = join(cwd, 'micro-apps', String(id))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'index.html'), '<title>示例</title>')
      writeFileSync(
        join(cwd, 'micro-apps/manifest.json'),
        JSON.stringify([{ ...app, id, desktopLogin, description: '示例' }]),
      )
      execFileSync(process.execPath, ['scripts/micro.mjs'], { cwd, stdio: 'pipe' })
    }
    sync(app.id)
    const read = (path) => readFileSync(join(cwd, path), 'utf8')
    assert.match(read('apps/desktop/src/localApps.ts'), /"desktopLogin": true/)
    assert.doesNotMatch(read('apps/mobile/localApps.ts'), /desktopLogin|description/)
    assert.match(read('apps/server/src/desktopApps.ts'), /"id": "memo"/)
    sync(app.id, false)
    assert.doesNotMatch(read('apps/server/src/desktopApps.ts'), /memo/)
    assert.throws(() => sync('a'.repeat(61)), /微应用/)
    assert.throws(() => sync(undefined), /微应用/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('脚手架裁剪平台与功能，保留规则与独立的应用标识', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kivo-'))
  try {
    const out = join(tmp, 'demo')
    const read = (f) => JSON.parse(readFileSync(join(out, f)))
    execFileSync(process.execPath, [
      'scripts/cli.mjs',
      out,
      '--yes',
      '--apps',
      'desktop,mobile',
      '--primary',
      '#be3541',
      '--disable',
      'assistant',
      '--minimal',
    ])
    const config = read('project.config.json')
    assert.deepEqual(config.server.modules, [])
    assert.equal(config.features.assistant, false)
    assert.equal(config.primary, '#be3541')
    assert.equal(read('apps/desktop/src-tauri/tauri.conf.json').identifier, 'dev.example.demo')
    assert.equal(read('apps/mobile/manifest.json').name, 'demo')
    assert.ok(!existsSync(join(out, 'apps/admin')))
    assert.equal(readFileSync(join(out, 'AGENTS.md'), 'utf8'), readFileSync('AGENTS.md', 'utf8'))
    assert.ok(existsSync(join(out, 'skills/create-page/SKILL.md')))
    assert.throws(() => createProject(join(tmp, 'bad'), 'app', ['admin'], { disable: ['unknown'] }))
    assert.ok(!existsSync(join(tmp, 'bad')))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
test('独立服务端只复制已选模块，补装上传时补齐认证和数据库', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kivo-modules-'))
  try {
    const out = join(tmp, 'service')
    createProject(out, '服务', ['server'], { modules: [] })
    const read = (f) => JSON.parse(readFileSync(join(out, f)))
    assert(!existsSync(join(out, 'apps/server/src/auth.ts')))
    assert(!existsSync(join(out, 'apps/server/src/dictionaries.ts')))
    assert(!existsSync(join(out, 'apps/server/src/teams.ts')))
    assert(!existsSync(join(out, 'apps/server/src/accounts.ts')))
    assert(!read('apps/server/package.json').dependencies['drizzle-orm'])
    execFileSync(process.execPath, ['scripts/kivo.mjs', 'add', 'upload', process.cwd()], {
      cwd: out,
    })
    assert.deepEqual(read('project.config.json').server.modules, ['database', 'auth', 'upload'])
    assert(existsSync(join(out, 'apps/server/src/upload.ts')))
    assert(existsSync(join(out, 'apps/server/src/dictionaries.ts')))
    assert(existsSync(join(out, 'apps/server/src/teams.ts')))
    assert(existsSync(join(out, 'apps/server/src/accounts.ts')))
    assert(!existsSync(join(out, 'apps/server/src/permission.ts')))
    assert(read('apps/server/package.json').dependencies['@fastify/multipart'])
    assert(!existsSync(join(out, 'apps/admin')))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
