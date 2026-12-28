import { brand } from '@kit/design'
import { ref } from 'vue'
export const activeTeam = ref('')
import { resumableUpload } from '@kit/ui'

export const embedded = import.meta.env.KIVO_DESKTOP === 'true'
export const loginTarget = embedded ? new URLSearchParams(location.search).get('loginFor') : null
const desktopRequest = embedded
  ? (
      window.parent as Window & {
        kivoAdminRequest?: (
          path: string,
          method: string,
          body?: string,
        ) => Promise<[number, string]>
      }
    ).kivoAdminRequest
  : undefined
export const apiOrigin = desktopRequest
  ? (window.parent as Window & { kivoApiOrigin: string }).kivoApiOrigin
  : location.origin
export const connected =
  embedded ||
  (brand.server.connected &&
    import.meta.env.MODE !== 'ui-tests' &&
    import.meta.env.VITE_KIVO_PREVIEW !== 'true') ||
  import.meta.env.MODE === 'connected' ||
  import.meta.env.VITE_KIVO_SERVER === 'true'
export const hasModule = (name: string) => connected && brand.server.modules.includes(name)
export const serverUpload = resumableUpload('/api/v1/files', { 'X-Kivo-Request': '1' })
async function request(path: string, method: string, data?: unknown) {
  const body = data === undefined ? undefined : JSON.stringify(data)
  if (desktopRequest) {
    try {
      const [status, text] = await desktopRequest(path, method, body)
      return new Response(text, { status })
    } catch {
      throw Error('无法连接管理服务，请检查服务地址和网络连接')
    }
  }
  return fetch('/api/v1/' + path, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Kivo-Request': '1',
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body,
    signal: AbortSignal.timeout(12000),
  })
}
export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const team = activeTeam.value
  const scoped = /^admin\/(dictionaries|database|logs|upload)(\/|\?|$)/.test(path)
  if (team && scoped) path += (path.includes('?') ? '&' : '?') + 'team=' + encodeURIComponent(team)
  const response = await request(path, method, data)
  if (scoped && team !== activeTeam.value) throw Error('当前团队已切换')
  if (scoped && response.status === 403 && hasModule('permission'))
    window.dispatchEvent(new Event('kivo-access-denied'))
  if (response.status === 401 && path !== 'auth/login')
    window.dispatchEvent(new Event('kivo-expired'))
  if (path === 'auth/password' && response.status === 403) throw Error('当前密码错误')
  if (response.status === 429) throw Error('操作过于频繁，请稍后重试')
  if (/^admin\/(dictionaries|accounts|teams)(\/|$)/.test(path) && !response.ok) {
    if (response.status === 403) throw Error('没有此操作的权限，请联系管理员')
    if ([400, 404, 409].includes(response.status)) {
      const result = await response.json().catch(() => null)
      if (typeof result?.message === 'string') throw Error(result.message)
    }
  }
  if (!response.ok)
    throw new Error(response.status === 401 ? '账号或密码错误' : '服务请求失败，请稍后重试')
  return (await response.json()).data
}
