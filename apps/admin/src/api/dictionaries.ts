import type { DictionaryOption } from '@kit/pro'
import { api } from '../server'

export interface Dictionary {
  code: string
  name: string
  note: string
  revision: string
  items: DictionaryOption[]
}
export type Summary = Pick<Dictionary, 'code' | 'name'> & { count: number }

export function loadDictionary(code: string) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(code)) throw Error('字典编码无效')
  return api<DictionaryOption[]>('auth/dictionaries/' + code)
}
const base = 'admin/dictionaries'
export const dictionaries = {
  list: () => api<Summary[]>(base),
  detail: (code: string) => api<Dictionary>(base + '/' + code),
  create: (data: Omit<Dictionary, 'revision'>) => api<Dictionary>(base, 'POST', data),
  save: ({ code, ...body }: Dictionary) => api<Dictionary>(base + '/' + code, 'PUT', body),
  remove: ({ code, revision }: Dictionary) =>
    api<boolean>(base + '/' + code + '?revision=' + revision, 'DELETE'),
}
