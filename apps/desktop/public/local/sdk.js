;(() => {
  const id = location.pathname.split('/').at(-2)
  const account = window.frameElement?.getAttribute('data-account') || null
  const prefix = 'kit.local.' + id
  let host
  try {
    if (window.parent !== window && window.parent.kivoDevice) host = window.parent
  } catch {}
  const origin = host?.kivoApiOrigin
  const server =
    !origin || origin === location.origin || origin === 'http://127.0.0.1:3100'
      ? ''
      : '.server.' + encodeURIComponent(origin)
  const owner = account ? server + '.user.' + encodeURIComponent(account) : ''
  const key = prefix + owner + '.draft.v1'
  const read = (k) => (host ? host.kivoDevice.get(k) : localStorage.getItem(k))
  const write = (k, v) => (host ? host.kivoDevice.set(k, v) : localStorage.setItem(k, v))
  function storage(scope) {
    if (!['device', 'personal', 'cloud'].includes(scope)) throw Error('无效的存储范围')
    if (scope !== 'device' && !account) throw Error('请先登录')
    const path = (name) => {
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) throw Error('无效的数据标识')
      return (
        'kit.local.data:' +
        JSON.stringify([id, scope, scope === 'device' ? null : [origin, account], name])
      )
    }
    return Object.freeze({
      async get(name) {
        if (scope === 'cloud') return host.kivoPersonal(id, account, name)
        return { value: read(path(name)), revision: 0 }
      },
      async set(name, value, revision = 0) {
        if (typeof value !== 'string') throw Error('请输入字符串')
        if (scope === 'cloud') return host.kivoPersonal(id, account, name, { value, revision })
        await write(path(name), value)
        return { value, revision: 0 }
      },
    })
  }
  function theme({ dark, accent, large, mode }) {
    const root = document.documentElement
    root.dataset.mode = mode || (dark ? 'dark' : 'light')
    root.dataset.dark = String(dark === true)
    root.style.fontSize = large ? '19px' : '16px'
    if (/^#[a-f0-9]{6}$/i.test(accent)) root.style.setProperty('--accent', accent)
  }
  const init = new URLSearchParams(location.search)
  theme({
    mode: init.get('mode'),
    dark: init.get('dark') === '1',
    large: init.get('large') === '1',
    accent: init.get('accent'),
  })
  addEventListener('message', (e) => {
    if (e.source === parent && e.origin === location.origin && e.data?.type === 'kit.theme')
      theme(e.data)
  })
  window.localApp = Object.freeze({
    setTheme: ({ mode, accent }) => {
      if (parent !== window)
        parent.postMessage({ type: 'kit.setTheme', id, mode, accent }, location.origin)
    },
    account: () => account,
    read: () => read(key) ?? '',
    write: (value) => write(key, String(value)),
    storage,
    ready: () => {
      if (parent !== window) parent.postMessage({ type: 'kit.ready', id }, location.origin)
    },
  })
})()
