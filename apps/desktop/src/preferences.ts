import { brand, palette } from '@kit/design'
import { device } from '@kit/ui/storage'

export const modes = [
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
  { key: 'system', label: '跟随系统' },
] as const

export const defaults = {
  mode: 'system' as (typeof modes)[number]['key'],
  accent: brand.primary,
  large: false,
  compact: false,
  hints: true,
  siteBrowser: 'external' as 'external' | 'internal',
  companion: brand.features.assistant,
  walking: true,
  pinned: true,
  desktopPet: true,
}
export const storageKey = 'kit.desktop.preferences.v1'

export function readPreferences(): typeof defaults {
  try {
    const p = JSON.parse(device.get(storageKey) || '{}')
    return {
      mode: modes.find(({ key }) => key === p.mode)?.key ?? defaults.mode,
      accent: palette.includes(p.accent) ? String(p.accent) : defaults.accent,
      large: p.large === true,
      compact: p.compact === true,
      hints: p.hints !== false,
      siteBrowser: p.siteBrowser === 'internal' ? 'internal' : defaults.siteBrowser,
      companion: brand.features.assistant && p.companion !== false,
      walking: p.walking !== false,
      pinned: p.pinned !== false,
      desktopPet: p.desktopPet !== false,
    }
  } catch {
    return { ...defaults }
  }
}
