export const modules = ['database', 'auth', 'permission', 'upload', 'notification']
const dependencies = {
  database: ['drizzle-orm', 'postgres'],
  auth: ['@fastify/cookie', 'minio'],
  permission: [],
  upload: ['@fastify/multipart', 'file-type'],
  notification: [],
}
export function moduleFiles(enabled) {
  return [
    ...enabled,
    ...(enabled.includes('auth')
      ? ['personal', 'objects', 'dictionaries', 'accounts', 'teams']
      : []),
  ]
}
export function resolveModules(requested) {
  const set = new Set(requested)
  for (const name of set) if (!modules.includes(name)) throw Error('未知服务模块 ' + name)
  if ([...set].some((name) => name !== 'database')) set.add('auth')
  if (set.has('auth')) set.add('database')
  return modules.filter((name) => set.has(name))
}
export function packagesFor(enabled) {
  return enabled.flatMap((name) => dependencies[name])
}
