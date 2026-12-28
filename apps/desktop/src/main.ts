import { brand } from '@kit/design'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { device, initDevice } from '@kit/ui/storage'

// A desktop-only scaffold has no admin entry. Keep each app's global CSS in its own document.
const loadAdmin = Object.values(import.meta.glob('../../admin/src/main.ts')).at(0)
const withAdmin = Boolean(loadAdmin && brand.apps.includes('admin') && brand.server.connected)
if (withAdmin && loadAdmin && new URLSearchParams(location.search).get('admin') === '1') {
  await loadAdmin()
} else {
  const pet = location.search === '?companion=1'
  let origin = location.origin
  try {
    await initDevice(
      isTauri()
        ? {
            async load(legacy) {
              const [api, values] = await invoke<[string, Record<string, string>]>('device_load', {
                legacy,
              })
              origin = api
              return values
            },
            write: (key, value) => invoke<void>('device_set', { key, value }),
          }
        : undefined,
      pet,
    )
  } catch (error) {
    document.body.textContent = '无法读取设备数据库，请检查本机数据目录权限后重启。'
    throw error
  }
  Object.assign(window, { kivoDevice: device, kivoApiOrigin: origin })
  const { mount } = await import('./shell')
  mount(withAdmin)
}
