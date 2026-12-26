import { brand } from '@kit/design'
import { resumableUpload } from '@kit/ui'

export const connected =
  (brand.server.connected &&
    import.meta.env.MODE !== 'list-tests' &&
    import.meta.env.MODE !== 'ui-tests' &&
    import.meta.env.VITE_KIVO_PREVIEW !== 'true') ||
  import.meta.env.MODE === 'connected' ||
  import.meta.env.VITE_KIVO_SERVER === 'true'
export const hasModule = (name: string) => connected && brand.server.modules.includes(name)
export const serverUpload = resumableUpload('/api/v1/files', { 'X-Kivo-Request': '1' })
export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Kivo-Request': '1',
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(12000),
  })
  if (response.status === 401 && path !== 'auth/login')
    window.dispatchEvent(new Event('kivo-expired'))
  if (path === 'auth/password' && response.status === 403) throw Error('当前密码错误')
  if (response.status === 429) throw Error('操作过于频繁，请稍后重试')
  if (!response.ok)
    throw new Error(response.status === 401 ? '账号或密码错误' : '服务请求失败，请稍后重试')
  return (await response.json()).data
}
