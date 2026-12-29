import { ref, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Toast } from '@kit/ui'

// The host owns one session. Apps only receive the account name, never the cookie.
export const account = ref('')
type Entry = { id: string; name: string }
type Access = { active: string; teams: Entry[]; desktopApps: Entry[] }
export const access = ref<Access>()
export const accessPending = ref(false)
export const accessFailed = ref(false)
export const canOpen = (id: string) => !!access.value?.desktopApps.some((app) => app.id === id)
let attempt = 0
watch(
  account,
  () => {
    attempt++
    access.value = undefined
    accessPending.value = accessFailed.value = false
  },
  { flush: 'sync' },
)
export async function refreshAccess(team = access.value?.active || '') {
  if (!account.value) return
  const current = ++attempt
  accessPending.value = true
  accessFailed.value = false
  try {
    const [status, text] = await adminRequest(
      'permissions/context' + (team ? '?team=' + encodeURIComponent(team) : ''),
      'GET',
    )
    if (current !== attempt) return
    if (status !== 200) throw Error()
    const data: Access = JSON.parse(text).data
    if (
      !Array.isArray(data.desktopApps) ||
      !Array.isArray(data.teams) ||
      typeof data.active !== 'string' ||
      (team && data.active !== team)
    )
      throw Error()
    access.value = data
  } catch {
    if (current === attempt) {
      access.value = undefined
      accessFailed.value = true
    }
  } finally {
    if (current === attempt) accessPending.value = false
  }
}
export const displayName = ref('')
export const avatar = ref('')
export const role = ref('')
export const signingOut = ref(false)
export async function logout() {
  if (signingOut.value) return false
  signingOut.value = true
  try {
    const [status] = await adminRequest('auth/logout', 'POST')
    if (status !== 401 && (status < 200 || status >= 300)) throw Error()
    return true
  } catch {
    Toast.error('退出失败，请检查服务连接')
    return false
  } finally {
    signingOut.value = false
  }
}
let generation = 0
let avatarRevision = 0
export async function adminRequest(
  path: string,
  method: string,
  body?: string,
): Promise<[number, string]> {
  const before = generation
  const avatarBefore = avatarRevision
  let result: [number, string]
  if (isTauri()) {
    result = await invoke('admin_request', { path, method, body })
  } else {
    if (!/^(auth|admin|permissions|notifications)(\/|\?|$)/.test(path)) throw Error('无效请求')
    const response = await fetch('/api/v1/' + path, {
      method,
      body,
      headers: { 'X-Kivo-Request': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(12000),
    })
    result = [response.status, await response.text()]
  }
  const [status, text] = result
  const success = status >= 200 && status < 300
  if (before === generation) {
    if (status === 401 || (success && ['auth/logout', 'auth/password'].includes(path))) {
      generation++
      account.value = ''
      displayName.value = ''
      avatar.value = ''
      role.value = ''
    } else if (success && path === 'auth/avatar') {
      if (method === 'GET' && avatarBefore !== avatarRevision) return result
      if (method !== 'GET') avatarRevision++
      const png = method === 'GET' ? JSON.parse(text).data : body && JSON.parse(body).png
      avatar.value = typeof png === 'string' && png ? 'data:image/png;base64,' + png : ''
    } else if (success && ['auth/login', 'auth/me'].includes(path)) {
      const actor = JSON.parse(text).data
      if (actor.client !== 'admin' || typeof actor.id !== 'string') throw Error('需要后台会话')
      if (path === 'auth/login' || actor.id !== account.value) {
        generation++
        avatar.value = ''
        void adminRequest('auth/avatar', 'GET').catch(() => {})
      }
      const roles: Record<string, string> = {
        admin: '系统管理员',
      }
      role.value = roles[actor.role] || '已登录'
      displayName.value = actor.name || actor.id
      account.value = actor.id
    } else if (success && method === 'PUT' && path === 'admin/accounts/' + account.value && body) {
      displayName.value = JSON.parse(body).name || account.value
    }
  }
  return result
}
