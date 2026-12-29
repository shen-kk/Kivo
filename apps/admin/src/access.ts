import { connected, api, hasModule, activeTeam } from './server'
import { computed, ref } from 'vue'
import { pages } from './pages'
import { Toast } from '@kit/ui'
import type { Operation } from '@kit/pro'

export const profiles = [
  { id: 'admin', name: '林一凡', role: '系统管理员', description: '管理菜单和角色权限' },
  { id: 'editor', name: '沈淮', role: '普通成员', description: '按授权查看和编辑页面' },
  { id: 'viewer', name: '许欣', role: '只读访客', description: '浏览已开放的页面' },
]
export const operations = [
  { key: 'view', label: '查看' },
  { key: 'create', label: '新增' },
  { key: 'edit', label: '编辑' },
  { key: 'delete', label: '删除' },
  { key: 'export', label: '导出' },
] as const
type Action = Operation | 'view'
export type MenuEntry = {
  key: string
  title: string
  visible: boolean
  grants: Record<string, Action[]>
}
const identityKey = 'kit.demo.identity'
const accessKey = 'kit.demo.access.v1'

export function defaultMenus(): MenuEntry[] {
  const system: MenuEntry[] = []
  for (const [key, title] of Object.entries({
    access: '菜单与权限',
    dictionaries: '字典管理',
    logs: '系统日志',
    settings: '系统设置',
  })) {
    if (key === 'access' ? !connected || hasModule('permission') : connected)
      system.push({ key, title, visible: true, grants: { editor: [], viewer: [] } })
  }
  return pages
    .map<MenuEntry>((p) => ({
      key: p.key,
      title: p.title,
      visible: true,
      grants: {
        editor: ['view'],
        viewer: ['view'],
      },
    }))
    .concat(system)
}
export const isSystem = (key: string) =>
  ['accounts', 'teams', 'access', 'dictionaries', 'logs', 'settings'].includes(key)
export function actionsFor(key: string) {
  if (key === 'access') return []
  if (key === 'dictionaries') return operations.filter((op) => op.key !== 'export')
  if (!isSystem(key)) return operations
  return operations.filter((op) => op.key === 'view' || (key === 'settings' && op.key === 'edit'))
}
function loadMenus(remote?: MenuEntry[]) {
  const entries = defaultMenus()
  try {
    const saved = connected ? (remote ?? []) : JSON.parse(localStorage.getItem(accessKey) || '[]')
    if (!Array.isArray(saved)) return entries
    const order = new Map(saved.map((entry, i) => [entry.key, i]))
    for (const menu of entries) {
      const item = saved.find((x) => x.key === menu.key)
      if (!item) continue
      if (typeof item.title === 'string' && item.title.trim())
        menu.title = item.title.trim().slice(0, 24)
      if (menu.key === 'access') continue
      menu.visible = item.visible !== false
      for (const id of ['editor', 'viewer']) {
        const rules = item.grants?.[id]
        if (Array.isArray(rules))
          menu.grants[id] = actionsFor(menu.key)
            .map((o) => o.key)
            .filter((k) => rules.includes(k))
      }
    }
    return entries.sort((a, b) => (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity))
  } catch {
    return defaultMenus()
  }
}
export const menus = ref(loadMenus())
export async function saveMenus(entries: MenuEntry[]) {
  if (!admin.value) return false
  const titles = entries.map((entry) => entry.title.trim())
  if (
    titles.some((t) => !t) ||
    new Set([...titles, '工作台', '个人中心', '账号管理', '团队管理']).size !== titles.length + 4
  ) {
    Toast.error('菜单名称不能为空或重复')
    return false
  }
  try {
    const result = entries.map((entry, i) => ({ ...entry, title: titles[i] }))
    if (connected) {
      if (!hasModule('permission')) return false
      await api('admin/permissions', 'PUT', result)
      menus.value = loadMenus(result)
      return true
    }
    localStorage.setItem(accessKey, JSON.stringify(result))
    menus.value = loadMenus()
    return true
  } catch {
    Toast.error(connected ? '权限保存失败' : '无法保存到本机')
    return false
  }
}

function restoreIdentity() {
  if (connected) return null
  try {
    return profiles.find((p) => p.id === sessionStorage.getItem(identityKey)) ?? null
  } catch {
    return null
  }
}
export const avatar = ref('')
export const teamOptions = ref<{ id: string; name: string }[]>([])
type Profile = (typeof profiles)[number] & { account?: string }
export const identity = ref<Profile | null>(restoreIdentity())
export const admin = computed(() => identity.value?.id === 'admin')
export function setIdentity(next: Profile | null) {
  avatar.value = ''
  if (!next) {
    teamOptions.value = []
    activeTeam.value = ''
  }
  identity.value = next
  if (connected) return
  try {
    if (next) sessionStorage.setItem(identityKey, next.id)
    else sessionStorage.removeItem(identityKey)
  } catch {
    Toast.warning('本次身份仅在当前页面有效')
  }
}
export function allowed(resource: string, action: Action) {
  const menu = menus.value.find((m) => m.key === resource)
  if (!identity.value || !menu?.visible) return false
  if (admin.value) return true
  const rules = menu.grants[identity.value.id] ?? []
  return rules.includes('view') && rules.includes(action)
}
export const visibleMenus = computed(() =>
  menus.value.filter((m) => !isSystem(m.key) && allowed(m.key, 'view')),
)
export function permitted(path: string) {
  if (!identity.value) return false
  if (path === '/profile') return connected
  if (path === '/accounts') return connected && admin.value
  if (path === '/teams') return connected
  if (path === '/overview') return true
  if (path === '/access') return admin.value && (!connected || hasModule('permission'))
  if (isSystem(path.slice(1))) return connected && allowed(path.slice(1), 'view')
  return visibleMenus.value.some((menu) => '/' + menu.key === path)
}
export function landing() {
  return '/overview'
}

export async function selectTeam(role: string, id = '') {
  const owner = identity.value
  const previous = activeTeam.value
  const data = await api<{
    teams: { id: string; name: string }[]
    active: string
    teamRole?: string
    menus: MenuEntry[]
    permissions: Record<string, Action[]> | null
  }>('permissions/context' + (id ? '?team=' + encodeURIComponent(id) : ''))
  if (identity.value !== owner || activeTeam.value !== previous) return
  const next = loadMenus(data.menus)
  if (data.permissions)
    for (const entry of next) {
      const grants = data.permissions[entry.key] ?? []
      entry.grants[role] = actionsFor(entry.key)
        .map((o) => o.key)
        .filter((k) => Array.isArray(grants) && grants.includes(k))
    }
  teamOptions.value = data.teams
  activeTeam.value = data.active
  menus.value = next
  const title =
    data.teamRole === 'owner'
      ? '团队负责人'
      : data.teamRole === 'manager'
        ? '团队管理员'
        : data.active
          ? '团队成员'
          : '已登录'
  if (owner) owner.role = title
  return title
}
export async function syncIdentity() {
  const user = await api<{ id: string; name?: string; role: string; client: string }>('auth/me')
  const profile =
    user.role === 'user'
      ? { id: 'user', name: '', role: '已登录', description: '' }
      : profiles.find((p) => p.id === user.role)
  if (!profile || user.client !== 'admin') throw Error('需要后台会话')
  let title = user.role === 'admin' ? '系统管理员' : '已登录'
  if (hasModule('permission') && user.role !== 'admin')
    title = (await selectTeam(user.role)) ?? title
  else {
    teamOptions.value = []
    activeTeam.value = ''
    menus.value = loadMenus(hasModule('permission') ? await api<MenuEntry[]>('permissions') : [])
  }
  setIdentity({
    ...profile,
    role: title,
    name: user.name || user.id,
    account: user.id,
  })
  const owner = identity.value
  void api<string | null>('auth/avatar')
    .then((png) => {
      if (owner === identity.value && png && !avatar.value)
        avatar.value = 'data:image/png;base64,' + png
    })
    .catch(() => {})
}
