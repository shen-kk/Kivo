import { ref, watch } from 'vue'
import { device } from '@kit/ui/storage'
const labels: Record<string, string> = {
  首页: 'Home',
  字典管理: 'Dictionaries',
  账号管理: 'Accounts',
  人员与权限: 'People & access',
  团队管理: 'Teams',
  登录会话: 'Sessions',
  当前会话: 'Current',
  刷新会话: 'Refresh sessions',
  '如有不认识的设备，请退出该设备并修改密码。':
    'Sign out any unfamiliar devices and change your password.',
  显示标签栏: 'Show tab bar',
  页面动效: 'Page animations',
  页面水印: 'Page watermark',
  系统管理员: 'Administrator',
  普通成员: 'Member',
  只读访客: 'Viewer',
  管理后台: 'Admin',
  桌面端: 'Desktop',
  移动端: 'Mobile',
  微信小程序: 'WeChat',
  网站: 'Web',
  到期: 'Expires',
  退出设备: 'Sign out',
  重新加载: 'Retry',
  会话加载失败: 'Unable to load sessions',
  加载中: 'Loading',
  暂无会话: 'No sessions',
  已退出该设备: 'Session revoked',
  清空: 'Clear',
  保存头像: 'Save avatar',
  取消: 'Cancel',
  更换头像: 'Change avatar',
  恢复默认头像: 'Restore default avatar',
  头像已更新: 'Avatar updated',
  '头像保存失败，请重试': 'Could not save avatar. Try again.',
  正在保存头像: 'Saving avatar…',
  系统日志: 'System logs',
  系统设置: 'System settings',
  个人中心: 'My profile',
  修改密码: 'Change password',
  当前密码: 'Current password',
  请输入当前密码: 'Enter your current password',
  新密码: 'New password',
  确认新密码: 'Confirm new password',
  保存密码: 'Save password',
  '6 至 256 个字符': '6–256 characters',
  '新密码需为 6 至 256 个字符': 'Use 6–256 characters for the new password',
  新密码不能与当前密码相同: 'Choose a different password',
  两次输入的新密码不一致: 'Passwords do not match',
  当前密码错误: 'Incorrect current password',
  '修改后，所有设备都需要重新登录。': 'Changing your password signs you out on every device.',
  '密码已修改，请重新登录': 'Password updated. Please sign in again.',
  工作台: 'Workspace',
  导航布局: 'Navigation',
  侧边: 'Side',
  顶部: 'Top',
  菜单与权限: 'Access',
  系统管理: 'System',
  应用页面: 'Pages',
  偏好设置: 'Preferences',
  开发文档: 'Docs',
  搜索页面: 'Search',
  退出登录: 'Sign out',
  切换主题: 'Theme',
  切换全屏: 'Full screen',
  配置外观: 'Appearance',
  登录工作空间: 'Sign in',
  登录管理后台: 'Sign in to admin',
  '使用网页后台的账号和密码登录。': 'Use the same account and password as on the web.',
  账号: 'Account',
  密码: 'Password',
  请输入账号: 'Enter account',
  请输入密码: 'Enter password',
  登录: 'Sign in',
  隐藏密码: 'Hide password',
  显示密码: 'Show password',
  请输入账号和密码: 'Enter your account and password',
  '账号或密码错误，请重新输入': 'Incorrect account or password',
  快捷入口: 'Shortcuts',
  配置导航和角色授权: 'Menus and roles',
  '主题、布局与显示方式': 'Theme and layout',
  按名称或路径查找: 'Find by name or path',
  组件用法和开发指南: 'Guides and components',
  工作台外观: 'Workspace appearance',
  更多设置: 'More settings',
  外观模式: 'Mode',
  主题色: 'Accent',
  浅色: 'Light',
  深色: 'Dark',
  跟随系统: 'System',
}
const key = 'kivo.language'
export const english = ref(false)
export function loadLanguage() {
  try {
    english.value = device.get(key) === 'en'
  } catch {}
}
watch(
  english,
  (value) => {
    document.documentElement.lang = value ? 'en' : 'zh-CN'
  },
  { immediate: true },
)
export function switchLanguage() {
  english.value = !english.value
  try {
    void device.set(key, english.value ? 'en' : 'zh-CN').catch(() => {})
  } catch {}
}
export const t = (text: string) => (english.value ? (labels[text] ?? text) : text)
