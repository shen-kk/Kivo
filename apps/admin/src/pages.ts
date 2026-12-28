import type { ListSchema } from '@kit/pro'

const configs = import.meta.glob<ListSchema>('./views/*.ts', { eager: true, import: 'default' })
export const pages = Object.values(configs)
