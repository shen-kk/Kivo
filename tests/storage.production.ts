import { test as base, expect, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fork } from 'node:child_process'
import { once } from 'node:events'

const url = 'http://127.0.0.1:4186'
const test = base.extend<{ service: { open: (page: Page) => Promise<void>; password: string } }>({
  service: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'kivo-sync-'))
    const env = { ...process.env }
    const password = randomBytes(16).toString('hex')
    for (const key of Object.keys(env)) if (key.startsWith('KIVO_S3_')) delete env[key]
    Object.assign(env, {
      KIVO_DATA_DIR: dir,
      KIVO_UPLOAD_ROOT: dir,
      KIVO_SQLITE_PATH: 'test.sqlite',
      DATABASE_DRIVER: 'sqlite',
      KIVO_ADMIN_PASSWORD: password,
      KIVO_VIEWER_PASSWORD: password,
    })
    const app = fork('tests/storage-server.mjs', [], { env })
    const exit = once(app, 'exit')
    try {
      const [api] = await Promise.race([
        once(app, 'message'),
        exit.then(() => {
          throw Error('测试服务已退出')
        }),
      ])
      await use({
        password,
        async open(page) {
          await page.route(url + '/api/v1/**', async (route) => {
            const { pathname, search } = new URL(route.request().url())
            const r = await route.fetch({ url: api + pathname + search })
            await route.fulfill({ response: r })
          })
          await page.goto(url)
          await expect(page.getByRole('main', { name: '工作台' })).toBeVisible()
        },
      })
    } finally {
      if (app.connected) app.disconnect()
      await exit
      rmSync(dir, { recursive: true, force: true })
    }
  },
})
test('独立设备共享账号头像与网址，访客清单、本机偏好和其他账号保持隔离', async ({
  browser,
  service,
}) => {
  const a = await browser.newPage(),
    b = await browser.newPage()
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
  async function login(page: Page, name: string) {
    await button(page, '点击登录').click()
    const frame = page.frameLocator('.admin-frame')
    await frame.locator('#account').fill(name)
    await frame.locator('#password').fill(service.password)
    await frame.locator('#password').press('Enter')
    await expect(button(page, '刷新应用清单')).toBeEnabled()
    await expect(page.locator('.sync-error')).toHaveCount(0)
  }
  try {
    for (const page of [a, b]) await service.open(page)
    const legacy = 'kit.desktop.sites.v1'
    await a.evaluate(
      (key) =>
        localStorage.setItem(
          key,
          JSON.stringify([{ id: 'site:a1', url: 'https://docs.example.com/', name: '本机文档' }]),
        ),
      legacy,
    )
    await a.reload()
    await expect(button(a, '本机文档')).toBeVisible()
    expect(await a.evaluate((key) => localStorage.getItem(key), legacy)).toBeNull()
    await a.reload()
    await expect(button(a, '本机文档')).toBeVisible()
    await login(a, 'admin')
    await expect(button(a, '本机文档')).toHaveCount(0)
    const png = readFileSync('apps/desktop/src-tauri/icons/64x64.png').toString('base64')
    expect(
      await a.evaluate(
        async (png) =>
          (
            await fetch('/api/v1/auth/avatar', {
              method: 'PUT',
              headers: { 'X-Kivo-Request': '1', 'Content-Type': 'application/json' },
              body: JSON.stringify({ png }),
            })
          ).status,
        png,
      ),
    ).toBe(200)
    await button(a, '系统设置').click()
    await button(a, '内置浏览器').click()
    await button(a, '导入本机应用').click()
    const dialog = a.getByRole('dialog')
    await dialog.getByRole('checkbox').check()
    await button(a, '确认导入').click()
    await expect(dialog).toBeHidden()
    await button(a, '工作台').click()
    await expect(button(a, '本机文档')).toBeVisible()
    await login(b, 'admin')
    await expect(button(b, '本机文档')).toBeVisible()
    await expect(b.locator('.account img')).toHaveAttribute('src', 'data:image/png;base64,' + png)
    await button(b, '系统设置').click()
    await expect(button(b, '外部浏览器')).toHaveAttribute('aria-pressed', 'true')
    await button(b, '工作台').click()
    for (const page of [a, b]) {
      await button(page, '本机文档').hover()
      await button(page, '编辑应用 本机文档').click()
      await page.getByLabel('应用名称').fill(page === a ? '已同步文档' : '旧版本修改')
      await button(page, '保存修改').click()
      if (page === a) await expect(button(a, '已同步文档')).toBeVisible()
    }
    await expect(b.getByRole('alert')).toContainText('其他设备')
    await button(b, '取消').click()
    await button(b, '刷新应用清单').click()
    await expect(button(b, '已同步文档')).toBeVisible()
    await b.route(
      '**/api/v1/auth/data/desktop/sites',
      (route) => route.abort('internetdisconnected'),
      { times: 1 },
    )
    await button(b, '刷新应用清单').click()
    await expect(b.locator('.sync-error')).toContainText('只读')
    await expect(button(b, '已同步文档')).toBeVisible()
    await expect(button(b, '添加应用')).toBeDisabled()
    await button(b, '刷新应用清单').click()
    await expect(button(b, '添加应用')).toBeEnabled()
    await button(b, '退出登录').click()
    await expect(button(b, '已同步文档')).toHaveCount(0)
    await login(b, 'viewer')
    await expect(button(b, '已同步文档')).toHaveCount(0)
    await expect(b.locator('.account img')).toHaveCount(0)
    await button(a, '退出登录').click()
    await expect(button(a, '本机文档')).toBeVisible()
  } finally {
    await Promise.all([a.close(), b.close()])
  }
})

test('系统账号与团队支持多级组织和个人授权', async ({ page, service, browser }, info) => {
  test.setTimeout(75000)
  await service.open(page)
  await page.getByRole('button', { name: '管理后台', exact: true }).click()
  const frame = page.frameLocator('.admin-frame')
  await frame.locator('#account').fill('admin')
  await frame.locator('#password').fill(service.password)
  await frame.locator('#password').press('Enter')
  const nav = frame.getByRole('navigation', { name: '主导航' })
  const btn = (name: string) => frame.getByRole('button', { name, exact: true })
  const modal = frame.getByRole('dialog')
  const submit = async () => {
    await modal.locator('button[type=submit]').click()
    await expect(modal).toBeHidden()
  }
  await nav.getByRole('link', { name: '账号管理' }).click()
  await btn('开通团队').click()
  await modal.getByLabel('团队名称').fill('设计工作室')
  await modal.getByLabel('登录账号').fill('lead')
  await modal.getByLabel('显示名称').fill('林主管')
  await expect(modal.locator('.kit-modal')).toHaveCSS('width', '720px')
  await modal
    .locator('.kit-modal')
    .screenshot({ path: info.outputPath('form.png'), animations: 'disabled' })
  await modal.getByLabel('初始密码').fill(service.password)
  await modal.getByLabel('确认密码').fill(service.password)
  await submit()
  const card = frame.getByRole('region', { name: '账号 lead' })
  await expect(card).toContainText('林主管')
  await btn('更多操作 lead').click()
  await btn('停用').click()
  await expect(modal.locator('.kit-modal')).toHaveCSS('width', '480px')
  await submit()
  await expect(card).toContainText('已停用')
  await btn('更多操作 lead').click()
  await btn('启用').click()
  await submit()
  await expect(card).toContainText('已启用')
  await expect(frame.locator('.ant-message-notice')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('accounts.png'), animations: 'disabled' })
  await btn('团队设置').click()
  await expect(modal).toContainText('林主管')
  await modal.locator('.ant-modal-close').click()
  await nav.getByRole('link', { name: '团队管理' }).click()
  await expect(frame.getByText('只读', { exact: true })).toBeVisible()
  await expect(frame.getByRole('region', { name: '成员 lead' })).toBeVisible()
  await expect(frame.getByRole('region', { name: '成员 admin' })).toHaveCount(0)
  for (const action of ['分组与权限', '新建分组', '添加成员', '新建成员账号', '团队设置'])
    await expect(btn(action)).toHaveCount(0)
  await btn('查看权限').click()
  await expect(modal.getByRole('button', { name: '保存' })).toHaveCount(0)
  await modal.getByRole('button', { name: '关闭', exact: true }).last().click()
  await nav.getByRole('link', { name: '菜单与权限' }).click()
  await btn('菜单设置').click()
  await expect(frame.getByLabel('logs 菜单名称')).toBeVisible()
  await btn('团队菜单授权').click()
  await btn('分配菜单').click()
  await modal.getByLabel('方案名称').fill('字典查询')
  await modal.getByLabel('字典管理查看').check()
  await modal.getByRole('button', { name: '桌面应用' }).click()
  await expect(modal.getByLabel('字典管理查看')).toHaveCount(0)
  await modal.getByLabel('便签打开').check()
  await modal.getByRole('button', { name: '已选 2' }).click()
  await expect(modal.getByLabel('字典管理查看')).toBeChecked()
  await modal.getByLabel('搜索功能名称').fill('字典')
  await expect(modal.getByLabel('便签打开')).toHaveCount(0)
  await modal.getByLabel('搜索功能名称').clear()
  await expect(modal.getByLabel('便签打开')).toBeChecked()
  await modal.getByRole('button', { name: '全部', exact: true }).click()
  await page.screenshot({ path: info.outputPath('grant-picker.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 780 })
  expect(
    await modal.locator('.ant-modal-body').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
  await page.screenshot({ path: info.outputPath('grant-picker-phone.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1366, height: 900 })
  await submit()
  await expect(frame.locator('.scheme')).toContainText('字典查询')
  await expect(frame.locator('.ant-message-notice')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('access.png'), animations: 'disabled' })
  await frame.locator('.identity').click()
  await btn('退出登录').click()
  await frame.locator('#account').fill('lead')
  await frame.locator('#password').fill(service.password)
  await frame.locator('#password').press('Enter')
  await nav.getByRole('link', { name: '团队管理' }).click()
  await expect(nav.getByRole('link', { name: '账号管理' })).toHaveCount(0)
  await btn('新建分组').click()
  await modal.getByLabel('分组名称').fill('设计部')
  await modal.getByText('修改团队名称', { exact: true }).click()
  await submit()
  await frame.getByRole('button', { name: /^设计部/ }).click()
  await btn('新建子分组').click()
  await modal.getByLabel('分组名称').fill('视觉组')
  await submit()
  await frame.getByRole('button', { name: /^视觉组/ }).click()
  await btn('新建成员账号').click()
  await modal.getByLabel('登录账号').fill('lin.xiao')
  await modal.getByLabel('显示名称').fill('林晓')
  await modal.getByLabel('初始密码').fill(service.password)
  await modal.getByLabel('确认密码').fill(service.password)
  await submit()
  const person = frame.getByRole('region', { name: '成员 lin.xiao' })
  await person.getByRole('button', { name: '分组与权限' }).click()
  await expect(modal.locator('.org-right').filter({ hasText: '修改团队名称' })).toContainText(
    '设计部',
  )
  await btn('修改团队名称 禁止').click()
  await btn('新建分组 允许').click()
  await submit()
  await expect(person).toContainText('视觉组')
  await frame.getByRole('button', { name: /全部成员/ }).click()
  await expect(frame.getByRole('region', { name: '成员 lead' })).toBeVisible()
  await btn('新建分组').click()
  await modal.getByLabel('分组名称').fill('项目组')
  await submit()
  await frame.getByRole('button', { name: /^项目组/ }).click()
  await btn('加入分组').click()
  await modal.locator('.ant-select').first().click()
  await frame.locator('.ant-select-item-option').filter({ hasText: '林晓' }).click()
  await modal.locator('.ant-modal-title').click()
  await submit()
  await expect(person).toContainText('视觉组')
  await expect(person).toContainText('项目组')
  await frame.getByRole('button', { name: /全部成员/ }).click()
  await expect(frame.locator('.ant-message-notice')).toHaveCount(0)
  await page.setViewportSize({ width: 1720, height: 920 })
  await person.locator('.person-select').click()
  await expect(frame.locator('.org-inspector')).toContainText('林晓')
  await page.screenshot({ path: info.outputPath('teams.png'), animations: 'disabled' })
  await person.getByRole('button', { name: '分组与权限' }).click()
  await expect(btn('修改团队名称 禁止')).toHaveAttribute('aria-pressed', 'true')
  await expect(btn('新建分组 允许')).toHaveAttribute('aria-pressed', 'true')
  await expect(modal).toBeVisible()
  await modal.evaluate(async (el) => {
    await Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    )
  })
  await modal
    .locator('.kit-modal')
    .screenshot({ path: info.outputPath('grants.png'), animations: 'disabled' })
  await expect(modal.locator('.kit-modal')).toHaveCSS('width', '920px')
  const managerSwitch = modal.getByRole('switch', { name: '设为团队管理员' })
  await managerSwitch.click()
  await expect(managerSwitch).toHaveAttribute('aria-checked', 'true')
  await modal
    .locator('.kit-modal')
    .screenshot({ path: info.outputPath('manager.png'), animations: 'disabled' })
  await managerSwitch.click()
  await page.setViewportSize({ width: 390, height: 780 })
  await expect(modal).toBeVisible()
  expect(
    await modal.locator('.ant-modal-body').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
  await page.screenshot({ path: info.outputPath('grants-phone.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1366, height: 900 })
  await modal.getByRole('button', { name: '取消' }).click()
  await btn('菜单权限方案').click()
  await btn('分配').click()
  await modal.locator('.ant-select').first().click()
  await frame.locator('.ant-select-item-option').filter({ hasText: '设计部' }).first().click()
  await modal.locator('.ant-modal-title').click()
  await submit()
  await expect(frame.locator('.scheme')).toContainText('设计部')
  await btn('返回成员').first().click()
  const dictionaryMenu = nav.getByRole('link', { name: '字典管理' })
  await expect(dictionaryMenu).toBeVisible()
  await frame.getByRole('button', { name: /^设计部/ }).click()
  await btn('加入分组').click()
  await modal.locator('.ant-select').first().click()
  await frame.locator('.ant-select-item-option').filter({ hasText: '林主管' }).click()
  await modal.locator('.ant-modal-title').click()
  await submit()
  await expect(dictionaryMenu).toBeVisible()
  await page.setViewportSize({ width: 880, height: 640 })
  await expect(person).toBeVisible()
  expect(
    await frame.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
  // Use the connected admin build with the same isolated real service, in a separate browser context.
  const web = await browser.newPage()
  try {
    await service.open(web)
    await web.route(url + '/assets/**', (route) => {
      const file = new URL(route.request().url()).pathname.split('/').pop()!
      return /^[\w.-]+$/.test(file)
        ? route.fulfill({ path: join('apps/admin/dist/assets', file) })
        : route.abort()
    })
    await web.route(url + '/teams', (r) => r.fulfill({ path: 'apps/admin/dist/index.html' }))
    await web.goto(url + '/teams')
    await web.locator('#account').fill('lin.xiao')
    await web.locator('#password').fill(service.password)
    await web.locator('#password').press('Enter')
    await expect(web.getByRole('region', { name: '成员 lin.xiao' })).toContainText('项目组')
    await expect(web.getByRole('button', { name: '新建分组', exact: true })).toBeVisible()
    await expect(web.getByRole('button', { name: '添加成员', exact: true })).toHaveCount(0)
    await expect(web.getByRole('link', { name: '账号管理' })).toHaveCount(0)
    await web.getByRole('link', { name: '字典管理' }).click()
    await expect(web.getByRole('heading', { name: '暂无可查看的字典' })).toBeVisible()
    await expect(web.getByText('创建第一个字典')).toHaveCount(0)
    await btn('菜单权限方案').click()
    await btn('分配').click()
    await modal.locator('.ant-select-selection-item-remove').first().click()
    await submit()
    await expect(frame.locator('.scheme')).toContainText('0 人')
    await expect(dictionaryMenu).toBeVisible()
    await web.getByRole('button', { name: '刷新字典' }).click()
    await expect(web).toHaveURL(/\/overview$/)
    await expect(web.getByRole('link', { name: '字典管理' })).toHaveCount(0)
  } finally {
    await web.close()
  }
})
test('字典管理支持模板、批量录入、停用、排序和跨页面复用', async ({ page, service }, info) => {
  await service.open(page)
  await page.getByRole('button', { name: '管理后台', exact: true }).click()
  const frame = page.frameLocator('.admin-frame')
  await frame.locator('#account').fill('admin')
  await frame.locator('#password').fill(service.password)
  await frame.locator('#password').press('Enter')
  const link = frame
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '字典管理' })
  await link.click()
  const btn = (name: string) => frame.getByRole('button', { name, exact: true })
  const modal = frame.getByRole('dialog')
  const save = async () => {
    await btn('保存').click()
    await expect(modal).toBeHidden()
  }
  await expect(frame.getByText('创建第一个字典')).toBeVisible()
  await page.screenshot({ path: info.outputPath('starter.png'), animations: 'disabled' })
  await frame.getByRole('button', { name: /优先级/ }).click()
  await save()
  await btn('批量添加').click()
  await modal.getByLabel('批量选项').fill('low 低优先级')
  await btn('保存').click()
  await expect(modal.getByRole('alert')).toContainText('已存在')
  await modal.getByLabel('批量选项').fill('later 待定\nbacklog\t暂缓')
  await save()
  await btn('编辑选项 待定').click()
  await modal.getByLabel('选项名称').fill('待评估')
  await expect(modal.getByLabel('选项值')).toBeDisabled()
  await save()
  await btn('排序').click()
  await btn('上移普通 · normal').click()
  await save()
  await frame.getByRole('switch', { name: '启用暂缓' }).click()
  await expect(frame.getByRole('switch', { name: '启用暂缓' })).not.toBeChecked()
  await frame.getByRole('link', { name: '菜单与权限' }).click()
  await expect(frame.getByText('团队菜单授权', { exact: true })).toBeVisible()
  await link.click()
  await expect(frame.locator('.option-row .tag').first()).toHaveText('普通')
  await page.screenshot({ path: info.outputPath('dictionary.png'), animations: 'disabled' })
  await btn('接入示例').click()
  await expect(modal).toContainText("dictionary: 'priority'")
  await btn('关闭').click()
  await frame.getByLabel('搜索选项').fill('later')
  await expect(frame.locator('.option-row .tag')).toHaveText('待评估')
  await btn('删除选项 待评估').click()
  await btn('确认删除').click()
  await expect(modal).toBeHidden()
  await btn('清空筛选').click()
  await btn('新建字典').click()
  await modal.getByLabel('字典名称').fill('订单类型')
  await modal.getByLabel('字典编码').fill('order_type')
  await save()
  await btn('新增选项').click()
  await modal.getByLabel('选项名称').fill('自营')
  await modal.getByLabel('选项值').fill('self')
  await save()
  await frame.getByRole('button', { name: /优先级/ }).click()
  await expect(frame.locator('.option-row .tag')).toHaveCount(5)
  await page.setViewportSize({ width: 680, height: 620 })
  await expect(frame.locator('.dict-layout')).toBeVisible()
  await page.screenshot({ path: info.outputPath('narrow.png'), animations: 'disabled' })
  expect(
    await frame.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 390, height: 800 })
  await page.screenshot({ path: info.outputPath('phone.png'), animations: 'disabled' })
  const heading = frame.locator('.headings')
  const nameColumn = await heading.getByText('选项名称').boundingBox()
  const enabledColumn = await heading.getByText('启用').boundingBox()
  const actionColumn = await heading.getByText('操作').boundingBox()
  expect(nameColumn!.x).toBeLessThan(enabledColumn!.x)
  expect(enabledColumn!.x).toBeLessThan(actionColumn!.x)
  expect(
    await frame.locator('.workspace').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await frame.getByRole('button', { name: /订单类型/ }).click()
  await btn('删除选项 自营').click()
  await btn('确认删除').click()
  await expect(modal).toBeHidden()
  await btn('删除字典').click()
  await btn('确认删除').click()
  await expect(frame.getByRole('button', { name: /订单类型/ })).toHaveCount(0)
})
