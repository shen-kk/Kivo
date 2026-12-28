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
  await expect(frame.getByText('角色权限', { exact: true })).toBeVisible()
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
