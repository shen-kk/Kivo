import { LayoutDashboard } from '@lucide/vue'
import { brand } from '@kit/design'
import { localApps } from './localApps'

export interface DesktopApp {
  id: string
  name: string
  description?: string
  url?: string
  version?: string
  desktopLogin?: boolean
  icon?: typeof LayoutDashboard
  iconData?: string
  color?: string
}

export const assistantName = brand.mascotName + ' 小象助手'

export function catalog(withAdmin: boolean) {
  const apps: DesktopApp[] = []
  if (withAdmin)
    apps.push({
      id: '@admin',
      name: brand.adminTitle,
      desktopLogin: true,
      icon: LayoutDashboard,
      description: '打开管理工作台与业务菜单',
    })
  apps.push(...localApps.filter((app) => !app.desktopLogin || withAdmin))
  return apps
}

export function matchApps(apps: DesktopApp[], query: string) {
  const term = query.trim().toLowerCase()
  return apps.filter(
    (app) =>
      app.name.toLowerCase().includes(term) ||
      (app.url && app.description?.toLowerCase().includes(term)),
  )
}
