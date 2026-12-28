import { connected, embedded, loginTarget } from './server'
import { initDevice } from '@kit/ui/storage'
import { loadLanguage } from './locale'
import { syncIdentity } from './access'
import { tablePolicy, dictionaryLoader } from '@kit/pro'
import { loadDictionary } from './api/dictionaries'
import { plugins } from './plugins'
import { setIdentity, profiles, identity, permitted, landing, allowed } from './access'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import App from './App.vue'
import { pages } from './pages'
import './style.css'
await initDevice()
loadLanguage()
const routes = [
  ...(connected
    ? [
        { path: '/accounts', component: () => import('./organization/Accounts.vue') },
        { path: '/teams', component: () => import('./organization/Teams.vue') },
      ]
    : []),
  ...(connected ? [{ path: '/dictionaries', component: () => import('./Dictionaries.vue') }] : []),
  ...(connected
    ? ['logs', 'settings'].map((key) => ({
        path: '/' + key,
        component: () => import('./SystemPage.vue'),
      }))
    : []),
  ...(connected ? [{ path: '/profile', component: () => import('./Profile.vue') }] : []),
  { path: '/login', component: () => import('./Login.vue') },
  { path: '/access', component: () => import('./Access.vue') },
  { path: '/overview', component: () => import('./Overview.vue') },
  ...pages.map((schema) => ({
    path: '/' + schema.key,
    component: () => import('@kit/pro/ListPage'),
    props: { schema },
  })),
  { path: '/:pathMatch(.*)*', redirect: landing },
]
// Preserve bookmarks created before history routing.
if (!embedded && location.pathname === '/' && /^#\/[\w-]+(?:\?|$)/.test(location.hash)) {
  window.history.replaceState(window.history.state, '', location.hash.slice(1))
}
// Static hosting needs a real entry file for each history route.
const relative = location.pathname.slice(import.meta.env.BASE_URL.length)
if (/^[a-z0-9-]+\/$/.test(relative))
  history.replaceState(
    history.state,
    '',
    location.pathname.slice(0, -1) + location.search + location.hash,
  )
if (connected && !loginTarget) await syncIdentity().catch(() => setIdentity(null))
if (
  !connected &&
  import.meta.env.VITE_KIVO_PREVIEW === 'true' &&
  location.search === '?preview=1'
) {
  setIdentity(profiles[0])
  history.replaceState(history.state, '', location.pathname)
}
const router = createRouter({
  history: embedded ? createWebHashHistory() : createWebHistory(import.meta.env.BASE_URL),
  routes,
})
router.beforeEach((to) => {
  if (to.path === '/login') return identity.value ? landing() : true
  if (!identity.value) return { path: '/login', query: { redirect: to.fullPath } }
  if (!permitted(to.path)) return '/overview'
  return true
})
const app = createApp(App).provide(tablePolicy, { plugins, allowed }).use(createPinia()).use(router)
if (connected || import.meta.env.MODE === 'ui-tests') app.provide(dictionaryLoader, loadDictionary)
app.mount('#app')
