#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'
import { createProject } from './create.mjs'
import { apps } from './plan.mjs'
const options = Object.fromEntries(
  ['name', 'apps', 'primary', 'disable', 'modules', 'database'].map((k) => [k, { type: 'string' }]),
)
for (const k of ['yes', 'minimal', 'install', 'git', 'help']) options[k] = { type: 'boolean' }
const { values: v, positionals } = parseArgs({ options, allowPositionals: true })
if (v.help) {
  console.log(
    'create-kivo [目录] [--yes] [--name 名称] [--apps admin,website,desktop,mobile,mock,docs,server] [--modules database,auth,permission,upload,notification] [--database sqlite|postgres] [--primary "#3264ed"] [--minimal] [--disable assistant,exportCsv] [--git] [--install]',
  )
  process.exit(0)
}
const ui =
  process.stdin.isTTY && !v.yes
    ? createInterface({ input: process.stdin, output: process.stdout })
    : null
async function ask(label, fallback) {
  return ui ? (await ui.question(label + ' [' + fallback + '] ')).trim() || fallback : fallback
}
const split = (value) =>
  value
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
try {
  if (positionals.length > 1) throw Error('只接受一个目标目录')
  console.log('Kivo   /   创建多端项目')
  const target = positionals[0] || (await ask('新目录', 'my-kivo'))
  const name = v.name || (await ask('应用名称', basename(target)))
  const selected = split(v.apps ?? (await ask('平台，用英文逗号分隔', apps.join(','))))
  const primary = v.primary ?? (await ask('主题色', '#3264ed'))
  const minimal = v.minimal
  const modules = selected.includes('server')
    ? split(
        v.modules ??
          (minimal
            ? ''
            : await ask(
                '服务模块，输入 core 只保留核心',
                'database,auth,permission,upload,notification',
              )),
      ).filter((x) => x !== 'core')
    : []
  const database = modules.length
    ? (v.database ?? (await ask('数据库 sqlite 或 postgres', 'sqlite')))
    : 'sqlite'
  const disable = split(v.disable ?? (await ask('关闭哪些功能？可填 assistant,exportCsv', '')))
  const git = v.git || (await ask('初始化 Git？y/n', 'n')) === 'y'
  const install = v.install || (await ask('安装依赖？y/n', 'n')) === 'y'
  const cwd = createProject(target, name, selected, {
    primary,
    minimal,
    disable,
    modules,
    database,
  })
  console.log('已生成 ' + cwd)
  if (git) execFileSync('git', ['init'], { cwd, stdio: 'inherit' })
  if (install)
    execFileSync('pnpm', ['install'], {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
  console.log(
    '进入项目目录' +
      (install ? '' : '，运行 pnpm install') +
      (selected.some((a) => a !== 'mobile')
        ? '，然后 pnpm dev'
        : '，再用 HBuilderX 打开 apps/mobile'),
  )
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
} finally {
  ui?.close()
}
