import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, unlink, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { Context } from './core.js'

// Never expose storage URLs or credentials. The API authorizes the user before reading.
export async function objects(ctx: Context) {
  const root = resolve(ctx.dir, process.env.KIVO_UPLOAD_ROOT || '.')
  const bucket = process.env.KIVO_S3_BUCKET
  const endpoint = process.env.KIVO_S3_ENDPOINT
  if (!!bucket !== !!endpoint) throw Error('请同时配置 KIVO_S3_ENDPOINT 和 KIVO_S3_BUCKET')
  const remote = await (async () => {
    if (!endpoint || !bucket) return
    const url = new URL(endpoint)
    const accessKey = process.env.KIVO_S3_ACCESS_KEY,
      secretKey = process.env.KIVO_S3_SECRET_KEY
    if (
      !accessKey ||
      !secretKey ||
      url.origin !== endpoint.replace(/\/$/, '') ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
      )
    )
      throw Error('请检查对象存储地址和凭据')
    const { Client } = await import('minio')
    return new Client({
      endPoint: url.hostname,
      port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
      useSSL: url.protocol === 'https:',
      accessKey,
      secretKey,
      region: process.env.KIVO_S3_REGION || undefined,
      pathStyle: process.env.KIVO_S3_PATH_STYLE !== 'false',
    })
  })()
  function client() {
    if (!remote) throw Error('存储桶未配置')
    return remote
  }
  const folder = join(root, 'avatars')
  async function local(id: string) {
    if (!/^[a-f0-9-]{36}\.png$/.test(id)) throw Error('图片引用无效')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const stat = await lstat(folder)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('头像目录无效')
    return join(folder, id)
  }
  return {
    remote: !!remote,
    async saveAvatar(data: Buffer) {
      const id = randomUUID() + '.png'
      if (remote) {
        await remote.putObject(bucket!, 'avatars/' + id, data, data.length, {
          'Content-Type': 'image/png',
        })
        return 's3:' + id
      }
      await writeFile(await local(id), data, { flag: 'wx', mode: 0o600, flush: true })
      return id
    },
    async avatar(id: string) {
      return id.startsWith('s3:')
        ? buffer(await client().getObject(bucket!, 'avatars/' + id.slice(3)))
        : readFile(await local(id))
    },
    async removeAvatar(id: string) {
      if (id.startsWith('s3:')) await client().removeObject(bucket!, 'avatars/' + id.slice(3))
      else await unlink(await local(id))
    },
    async publish(key: string, path: string) {
      await client().fPutObject(bucket!, key, path)
    },
    download: (key: string) => client().getObject(bucket!, key),
    discard: (key: string) => client().removeObject(bucket!, key),
  }
}
