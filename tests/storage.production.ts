import { test, expect, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fork } from 'node:child_process'
import { once } from 'node:events'

test('独立设备共享账号头像与网址，访客清单、本机偏好和其他账号保持隔离', async ({ browser }) => {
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
  const a = await browser.newPage(),
    b = await browser.newPage()
  const url = 'http://127.0.0.1:4186'
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
  async function login(page: Page, name: string) {
    await button(page, '点击登录').click()
    const frame = page.frameLocator('.admin-frame')
    await frame.locator('#account').fill(name)
    await frame.locator('#password').fill(password)
    await frame.locator('#password').press('Enter')
    await expect(button(page, '刷新应用清单')).toBeEnabled()
    await expect(page.locator('.sync-error')).toHaveCount(0)
  }
  const app = fork('tests/storage-server.mjs', [], { env })
  const exit = once(app, 'exit')
  try {
    const [api] = await Promise.race([
      once(app, 'message'),
      exit.then(() => {
        throw Error('测试服务已退出')
      }),
    ])
    for (const page of [a, b]) {
      await page.route(url + '/api/v1/**', async (route) => {
        const r = await route.fetch({ url: api + new URL(route.request().url()).pathname })
        await route.fulfill({ response: r })
      })
      await page.goto(url)
      await expect(page.getByRole('main', { name: '工作台' })).toBeVisible()
    }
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
    if (app.connected) app.disconnect()
    await exit
    rmSync(dir, { recursive: true, force: true })
  }
})
