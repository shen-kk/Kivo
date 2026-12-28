import { ref, shallowRef, watch } from 'vue'
import { device } from '@kit/ui/storage'
import { account } from './session'
import { personal, serviceOrigin } from './personal'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { palette } from '@kit/design'
import { Toast } from '@kit/ui'

export type Site = {
  id: string
  name: string
  url: string
  color: string
  iconData?: string
  websiteIcon?: boolean
}
const key = 'kit.desktop.sites.v1'

export async function openInBrowser(address: string) {
  try {
    const url = website(address)
    if (!url) throw Error()
    if (isTauri()) await invoke('site_action', { action: 'browser', address: url.href })
    else window.open(url.href, '_blank', 'noopener,noreferrer')
  } catch {
    Toast.error('无法打开外部浏览器，请检查系统默认浏览器设置')
  }
}

// Keep only a small square PNG, preserving transparent edges and the original aspect ratio.
export async function readIcon(file: File) {
  if (
    !['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'].includes(
      file.type,
    ) ||
    file.size > 10 * 1024 * 1024
  )
    throw Error('请选择 10 MB 以内的 PNG、JPEG、WebP 或 ICO 图片')
  return rasterIcon(file)
}

async function rasterIcon(file: Blob) {
  const image = await createImageBitmap(file).catch(() => {
    throw Error('无法读取图标，请选择有效的图片')
  })
  try {
    return drawIcon(image)
  } finally {
    image.close()
  }
}

function drawIcon(image: ImageBitmap | HTMLImageElement) {
  const canvas = document.createElement('canvas')
  const size = 96
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('无法处理图标，请重试')
  const scale = size / Math.max(image.width, image.height)
  const w = image.width * scale
  const h = image.height * scale
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h)
  return canvas.toDataURL('image/png')
}

// Web previews are subject to CORS. The desktop command also checks the homepage's icon links.
async function previewIcon(origin: string) {
  const response = await fetch(origin + '/favicon.ico', {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(4000),
  })
  if (!response.ok || !response.body) throw Error()
  const reader = response.body.getReader()
  const bytes = new Uint8Array(512 * 1024)
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return bytes.buffer.slice(0, length)
      bytes.set(value, length)
      length += value.length
    }
  } finally {
    void reader.cancel()
  }
}

export async function fetchSiteIcon(origin: string) {
  if (!isTauri()) return rasterIcon(new Blob([await previewIcon(origin)]))
  // Decode SVG as an isolated image, never insert remote markup into the app.
  const image = new Image(96, 96)
  image.src = await invoke<string>('site_icon', { origin })
  await image.decode()
  return drawIcon(image)
}

export function website(input: string) {
  const text = input.trim()
  if (!text || /[\u0000-\u001f\\]/.test(text)) return
  const explicit = /^https?:\/\//i.test(text)
  if (
    !explicit &&
    !/^(?:localhost|[^/:?#]+\.[^/:?#]+|\[[\da-f:]+\])(?::\d+)?(?:[/?#]|$)/i.test(text)
  )
    return
  try {
    const url = new URL(explicit ? text : 'https://' + text)
    if (
      !url.hostname ||
      url.username ||
      url.password ||
      url.origin === location.origin ||
      ['tauri.localhost', 'ipc.localhost'].includes(url.hostname.replace(/\.$/, ''))
    )
      return
    return url
  } catch {
    return
  }
}

function decodeSites(raw: string | null): Site[] {
  const saved: unknown = JSON.parse(raw ?? '[]')
  if (!Array.isArray(saved)) throw Error('应用清单无效')
  const items: Site[] = []
  for (const row of saved) {
    if (
      !row ||
      typeof row.url !== 'string' ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      typeof row.id !== 'string' ||
      !/^site:[a-f\d-]+$/.test(row.id) ||
      items.some((item) => item.id === row.id)
    )
      continue
    const url = website(row.url)
    if (url)
      items.push({
        id: row.id,
        name: row.name,
        url: url.href,
        color: palette.includes(row.color) ? row.color : palette[0],
        websiteIcon: row.websiteIcon === true,
        iconData:
          typeof row.iconData === 'string' &&
          row.iconData.length < 65536 &&
          /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(row.iconData)
            ? row.iconData
            : undefined,
      })
  }
  if (items.length !== saved.length) throw Error('应用清单中存在无效的网址或重复标识')
  return items
}

export const sites = shallowRef<Site[]>([])
export const siteError = ref('')
export const syncing = ref(false)
let generation = 0
let revision = 0
let saving = false
const cacheKey = (user: string) =>
  user ? 'kit.desktop.cache.' + JSON.stringify([serviceOrigin, user]) : key
export const guestSites = () => decodeSites(device.get(key))

async function cacheAccount(user: string, items: Site[]) {
  try {
    await device.set(cacheKey(user), JSON.stringify(items))
  } catch {
    Toast.error('账号清单已同步，但本机缓存写入失败')
  }
}

export async function refreshSites() {
  if (saving) return
  const epoch = ++generation
  const user = account.value
  siteError.value = ''
  syncing.value = !!user
  try {
    if (!user) {
      sites.value = guestSites()
      return
    }
    const data = await personal('desktop', 'sites')
    if (epoch !== generation) return
    const items = decodeSites(data.value)
    revision = data.revision
    sites.value = items
    await cacheAccount(user, items)
  } catch {
    if (epoch === generation)
      siteError.value = user ? '账号应用未同步，当前只读' : '无法读取本机应用，原数据已保留'
  } finally {
    if (epoch === generation) syncing.value = false
  }
}

watch(
  account,
  (user) => {
    generation++
    saving = false
    sites.value = []
    if (user)
      try {
        sites.value = decodeSites(device.get(cacheKey(user)))
      } catch {}
    void refreshSites()
  },
  { immediate: true, flush: 'sync' },
)

export async function saveSites(items: Site[]) {
  const user = account.value
  const epoch = generation
  if (saving || syncing.value || siteError.value) throw Error('请先刷新应用清单再操作')
  saving = true
  try {
    const value = JSON.stringify(items)
    if (user) {
      if (value.length > 800000 || new Blob([JSON.stringify({ value })]).size > 1048000)
        throw Error('应用清单过大，请减少自定义图标')
      const data = await personal('desktop', 'sites', { owner: user, revision, value })
      if (epoch !== generation) return
      revision = data.revision
      await cacheAccount(user, items)
    } else await device.set(key, value)
    if (epoch === generation) sites.value = items
  } catch (error) {
    if (user && epoch === generation) siteError.value = '应用未保存，请刷新后重试'
    throw error
  } finally {
    if (epoch === generation) saving = false
  }
}
