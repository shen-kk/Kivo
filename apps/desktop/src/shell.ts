import { createApp } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import App from './App.vue'
import { adminRequest, account, access, canOpen, accessPending } from './session'
import { personal } from './personal'
import { localApps } from './localApps'
import './style.css'

export function mount(withAdmin: boolean) {
  if (isTauri() && location.search === '?companion=1') {
    document.documentElement.classList.add('pet-window')
    import('./DesktopPet.vue').then(({ default: Pet }) => createApp(Pet).mount('#app'))
  } else {
    if (withAdmin)
      Object.assign(window, {
        kivoAdminRequest: adminRequest,
        kivoPersonal(
          id: string,
          user: string,
          key: string,
          update?: { revision: number; value: string | null },
        ) {
          const app = localApps.find((item) => item.id === id)
          if (!user || account.value !== user || !app) throw Error('请先登录当前账号')
          if (app.desktopLogin && (accessPending.value || !canOpen(id)))
            throw Error('应用尚未获得授权')
          return personal(
            'app.' + id,
            key,
            update && { ...update, owner: user },
            app.desktopLogin ? access.value?.active : undefined,
          )
        },
      })
    createApp(App, { withAdmin }).mount('#app')
  }
}
