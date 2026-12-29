export const labels = {
  view: '查看成员',
  add: '添加成员',
  remove: '移除成员',
  createGroup: '新建分组',
  rename: '修改团队名称',
}
export type Right = keyof typeof labels
export const rights = Object.keys(labels) as Right[]
export const roles = { manager: '团队管理员', member: '成员', guest: '成员' }
export type Group = { id: string; parent: string | null; name: string; grants: Right[] }
export type Member = {
  managed?: boolean
  accountRevision?: number
  account: string
  name: string
  enabled: boolean
  groups: string[]
  role: keyof typeof roles
  allow?: Right[]
  deny?: Right[]
  rights?: Right[]
}
export type Summary = { id: string; name: string; archived: boolean }
export type Plan = {
  id: string
  name: string
  delegated?: boolean
  groups: string[]
  accounts: string[]
  pages: { key: string; actions: string[] }[]
}
export type Team = Summary & {
  desktopApps?: { id: string; name: string }[]
  owner?: string
  canManageAccounts: boolean
  plans?: Plan[]
  usePlans: boolean
  revision: string
  manager: boolean
  rights: Right[]
  members: Member[]
  groups: Group[]
}
export type Action =
  | 'owner'
  | 'rename'
  | 'archive'
  | 'group'
  | 'deleteGroup'
  | 'add'
  | 'edit'
  | 'remove'
  | 'inspect'
  | 'assign'
export type Dialog = {
  action: Action
  team: Team
  group?: Group
  member?: Member
  parent?: string
}
export function flatten(groups: Group[]) {
  type Node = Group & { path: string; ancestors: string[] }
  const nodes: Node[] = []
  function visit(parent: string | null, prefix: string, ancestors: string[]) {
    for (const group of groups.filter((g) => g.parent === parent)) {
      const path = prefix + group.name
      nodes.push({ ...group, path, ancestors })
      visit(group.id, path + ' / ', [...ancestors, group.id])
    }
  }
  visit(null, '', [])
  return nodes
}
export function teamRights(team?: Team) {
  return team?.owner ? rights.filter((key) => key !== 'add') : rights
}
export function appliesTo(p: Plan, member: Member, nodes: ReturnType<typeof flatten>) {
  return (
    p.accounts.includes(member.account) ||
    member.groups.some(
      (id) =>
        p.groups.includes(id) ||
        nodes.find((n) => n.id === id)?.ancestors.some((parent) => p.groups.includes(parent)),
    )
  )
}
