import { account, adminRequest, access } from './session'

type Snapshot = { owner: string; revision: number; value: string | null }
export const serviceOrigin =
  (window as Window & { kivoApiOrigin?: string }).kivoApiOrigin || location.origin

// Server ownership is determined by the session. The owner in PUT is a stale-session guard.
export async function personal(app: string, key: string, update?: Snapshot, team?: string) {
  const user = account.value
  if (!user || (update && update.owner !== user)) throw Error('请先登录当前账号')
  if (![app, key].every((s) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(s)))
    throw Error('应用或数据标识无效')
  const [status, text] = await adminRequest(
    'auth/data/' + app + '/' + key + (team ? '?team=' + encodeURIComponent(team) : ''),
    update ? 'PUT' : 'GET',
    update ? JSON.stringify(update) : undefined,
  )
  if (account.value !== user) throw Error('账号已切换')
  if (team !== undefined && team !== access.value?.active) throw Error('团队已切换')
  if (status === 403) throw Error('当前账号没有此应用的访问权限')
  if (status === 409) throw Error('数据已在其他设备修改，请刷新后重试')
  if (status === 413 || status === 400) throw Error('数据格式无效或超过同步大小限制')
  if (status !== 200) throw Error('无法同步账号数据')
  const data = JSON.parse(text).data
  if (!Number.isSafeInteger(data?.revision) || data.revision < 0) throw Error('无效的数据版本')
  if (!update && (data.owner !== user || !(data.value === null || typeof data.value === 'string')))
    throw Error('账号数据校验失败')
  return {
    owner: user,
    revision: data.revision,
    value: update ? update.value : data.value,
  } as Snapshot
}
