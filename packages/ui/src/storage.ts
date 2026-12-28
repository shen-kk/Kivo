// Hydrate once before mounting Vue. Legacy callers can read synchronously, writes
// return a promise that resolves only after the underlying transaction commits.
type Rows = Record<string, string>
type Backend = {
  load(legacy: Rows): Promise<Rows>
  write(key: string, value: string): Promise<void>
  ordered?: boolean
}
const cache = new Map<string, string>()
let backend: Backend | undefined
let channel: BroadcastChannel | undefined
let host: typeof device | undefined
let tail = Promise.resolve()

export const device = {
  get(key: string): string | null {
    if (host) return host.get(key)
    if (!backend) return localStorage.getItem(key)
    return cache.get(key) ?? null
  },
  async set(key: string, value: string): Promise<void> {
    if (host) return host.set(key, value)
    if (!backend) {
      localStorage.setItem(key, value)
      return
    }
    const target = backend
    const previous = cache.get(key)
    cache.set(key, value)
    const write = () => target.write(key, value)
    const result = (target.ordered ? write() : tail.then(write)).then(() =>
      channel?.postMessage({ key, value }),
    )
    tail = result.catch(() => {
      if (cache.get(key) === value) {
        if (previous === undefined) cache.delete(key)
        else cache.set(key, previous)
      }
      window.dispatchEvent(new Event('kivo-storage-error'))
    })
    return result
  },
}

function indexedStore(): Backend {
  let db: IDBDatabase
  function committed(tx: IDBTransaction) {
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  }
  return {
    ordered: true,
    async load(legacy) {
      db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('kivo-device', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('settings')
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const rows: Rows = Object.create(null)
      const tx = db.transaction('settings', 'readwrite')
      const store = tx.objectStore('settings')
      const cursor = store.openCursor()
      cursor.onsuccess = () => {
        const item = cursor.result
        if (item) {
          rows[String(item.key)] = item.value
          item.continue()
        } else
          for (const [key, value] of Object.entries(legacy)) {
            if (!(key in rows)) store.add((rows[key] = value), key)
          }
      }
      await committed(tx)
      return rows
    },
    write(key, value) {
      const tx = db.transaction('settings', 'readwrite')
      tx.objectStore('settings').put(value, key)
      const done = committed(tx)
      tx.commit?.()
      return done
    },
  }
}

export async function initDevice(native?: Backend, pet = false) {
  if (window.parent !== window) {
    try {
      host = (window.parent as Window & { kivoDevice?: typeof device }).kivoDevice
    } catch {}
    if (host) return
  }
  const legacy: Rows = {}
  if (!pet)
    try {
      for (const key of Object.keys(localStorage)) {
        if (/^(kit\.(desktop\.|local\.|cols\.|prefs$)|kivo\.language$)/.test(key))
          legacy[key] = localStorage.getItem(key)!
      }
    } catch {}
  const store = native ?? indexedStore()
  let rows: Rows
  try {
    rows = await store.load(legacy)
  } catch (error) {
    if (native) throw error
    // Some web previews disable IndexedDB. Preserve the legacy store in that case.
    return
  }
  for (const [key, value] of Object.entries(rows)) cache.set(key, value)
  backend = store
  for (const [key, value] of Object.entries(legacy))
    try {
      if (rows[key] === value && localStorage.getItem(key) === value) localStorage.removeItem(key)
    } catch {}
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('kivo-device')
    channel.onmessage = ({ data }) => {
      if (
        typeof data?.key !== 'string' ||
        typeof data.value !== 'string' ||
        (pet && data.key !== 'kit.desktop.preferences.v1')
      )
        return
      cache.set(data.key, data.value)
      window.dispatchEvent(new CustomEvent('kivo-device-change', { detail: data.key }))
    }
  }
}
