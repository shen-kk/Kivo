import { existsSync, readFileSync, writeFileSync, copyFileSync, constants } from 'node:fs'
import { resolve, join } from 'node:path'
import { packagesFor, resolveModules, moduleFiles } from './modules.mjs'
const [action, name, from] = process.argv.slice(2)
const read = (file) => JSON.parse(readFileSync(file))
const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const config = read('project.config.json')
if (!config.apps.includes('server')) throw Error('当前工程未选择服务端')
if (action === 'list') console.log(config.server.modules.join(', ') || 'core')
else if (action === 'add' && name) {
  const root = resolve(from || '.')
  const file = 'apps/server/package.json',
    pkg = read(file)
  const enabled = resolveModules([...config.server.modules, ...name.split(',')])
  const files = moduleFiles(enabled)
    .map((id) => 'apps/server/src/' + id + '.ts')
    .filter((path) => !existsSync(path))
  if (files.some((path) => !existsSync(join(root, path))))
    throw Error('请提供完整模板目录，例如 pnpm kivo add upload ../Kivo')
  const template = read(join(root, file))
  for (const key of packagesFor(enabled)) {
    if (!template.dependencies[key]) throw Error('模板缺少依赖 ' + key)
    pkg.dependencies[key] ??= template.dependencies[key]
  }
  for (const path of files) copyFileSync(join(root, path), path, constants.COPYFILE_EXCL)
  config.server.modules = enabled
  save(file, pkg)
  save('project.config.json', config)
  console.log('已启用 ' + enabled.join(', ') + '。请运行 pnpm install 后重启服务。')
} else throw Error('pnpm kivo list 或 pnpm kivo add 模块名 [完整模板目录]')
