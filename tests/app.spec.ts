import { test, expect } from '@playwright/test'
import { defineListPage } from '../packages/pro/src/index'

// Exercise the real shared components with transient records confined to each browser context.
test.beforeEach(async ({ page }, info) => {
  if (info.title.startsWith('桌面')) return
  const statuses = ['已启用', '待审核', '已停用']
  const pages = ['plain', 'composite'].map((key, index) => {
    const entity = index ? '组合记录' : '基础记录'
    return defineListPage({
      key,
      entity,
      title: entity + '管理',
      statuses,
      record: index
        ? {
            titleKey: 'heading',
            label: '组合字段',
            thumbnails: {
              示例标题:
                'data:image/svg+xml,' +
                encodeURIComponent(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><circle cx="48" cy="48" r="36" fill="blue"/></svg>',
                ),
            },
          }
        : undefined,
      fields: [
        { key: 'name', label: index ? '记录编号' : '记录名称', min: 220 },
        ...(index
          ? [
              { key: 'category', label: '分类', searchable: true },
              { key: 'heading', label: '标题', searchable: true },
              { key: 'amount', label: '金额', type: 'money' as const },
            ]
          : [
              { key: 'email', label: '电子邮箱', type: 'email' as const },
              {
                key: 'role',
                label: '角色',
                searchable: true,
                ...(info.title.startsWith('字典字段')
                  ? { dictionary: 'job_role' }
                  : { options: ['读者', '撰稿人'] }),
              },
              { key: 'category', label: '所属分类', searchable: true, options: ['分类1', '分类2'] },
            ]),
        { key: 'status', label: '状态' },
        { key: 'date', label: '日期', type: 'date', min: 155 },
      ],
    })
  })
  await page.route(/localhost:5193\/src\/pages\.ts(\?|$)/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'export const pages = ' + JSON.stringify(pages),
    }),
  )
  await page.addInitScript((statuses) => {
    if (location.port !== '5193') return
    for (const [key, length] of [
      ['plain', 128],
      ['composite', 86],
    ] as const) {
      const cache = 'kit.demo.' + key
      if (localStorage.getItem(cache) === null)
        localStorage.setItem(
          cache,
          JSON.stringify(
            Array.from({ length }, (_, i) => ({
              id: String(10001 + i),
              name: 'ID-' + i,
              date: '2026-01-01',
              status: statuses[i % 3],
              category: '分类' + (i % 20 === 0 ? 1 : 2),
              ...(key === 'plain'
                ? { email: 'record' + i + '@example.org', role: '读者' }
                : { heading: '示例标题', amount: String(i + 1) }),
            })),
          ),
        )
    }
  }, statuses)
  await page.addInitScript(() => {
    if (['5193', '4183'].includes(location.port) && !localStorage.getItem('kit.demo.access.v1'))
      localStorage.setItem(
        'kit.demo.access.v1',
        JSON.stringify([
          { key: 'plain', visible: true },
          {
            key: 'composite',
            visible: true,
            grants: { editor: ['view', 'create', 'edit', 'export'] },
          },
        ]),
      )
  })
  if (info.title.startsWith('登录')) return
  await page.addInitScript(() => {
    if (['5193', '4183'].includes(location.port) && !sessionStorage.getItem('kit.demo.identity'))
      sessionStorage.setItem('kit.demo.identity', 'admin')
  })
})
for (const [key, title, label] of [
  ['plain', '基础记录', '记录名称'],
  ['composite', '组合记录', '记录编号'],
]) {
  test(title + '的列表遵循统一交互', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('/' + key)
    await expect(page.getByRole('heading', { name: title + '管理' })).toBeVisible()
    const total = key === 'plain' ? 128 : 86
    const count = (n: number) => page.getByText('共 ' + n + ' 条记录')
    const query = page.getByPlaceholder('搜索' + title + '信息')
    await expect(count(total)).toBeVisible()
    await page.locator('.ant-pagination-item-2').click()
    if (key === 'composite') {
      const row = page.locator('.composite').first()
      await expect(row.locator('img')).toHaveJSProperty('naturalWidth', 96)
      await expect(row.locator('small')).toContainText('ID-')
      await expect(row.locator('b')).not.toBeEmpty()
      await expect(page.locator('.vxe-table--header').first()).not.toContainText('标题')
    }
    await page.getByTitle('刷新', { exact: true }).click()
    await expect(page.locator('.ant-pagination-item-active')).toHaveText('2')
    await query.fill('没有这样的记录')
    await page.getByRole('button', { name: /查\s*询/ }).click()
    await expect(count(0)).toBeVisible()
    await page.getByRole('button', { name: /重\s*置/ }).click()
    await expect(count(total)).toBeVisible()
    await expect(page.locator('.ant-pagination-item-active')).toHaveText('1')
    await page.getByText('新增' + title, { exact: true }).click()
    const modal = page.getByRole('dialog')
    await modal.getByPlaceholder('请输入' + label).fill('测试记录')
    if (key === 'plain') await modal.getByPlaceholder('请输入电子邮箱').fill('test@example.com')
    else {
      await modal.getByPlaceholder('请输入分类').fill('分类1')
      await modal.getByPlaceholder('请输入标题').fill('测试商品')
      await modal.getByPlaceholder('请输入金额').fill('29.9')
    }
    await modal.getByRole('button', { name: /保\s*存/ }).click()
    await expect(count(total + 1)).toBeVisible()
    await page
      .getByText('编辑', { exact: true })
      .filter({ visible: true })
      .and(page.getByRole('button'))
      .first()
      .click()
    await modal.getByPlaceholder('请输入' + label).fill('已修改')
    await modal.getByRole('button', { name: /保\s*存/ }).click()
    await expect(page.getByText('已修改').first()).toBeVisible()
    await page.getByRole('button', { name: '删除', exact: true }).first().click()
    await page.getByText('确认删除', { exact: true }).click()
    await expect(count(total)).toBeVisible()
    await page.getByTitle('切换主题').click()
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
    await expect(count(total)).toBeVisible()
    expect(errors).toEqual([])
  })
}
test('窄屏导航和列设置', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plain')
  await page.getByTitle('打开菜单').click()
  await page.getByTitle('组合记录管理').click()
  await expect(page.getByText('共 86 条记录')).toBeVisible()
  await page.getByTitle('列设置').click()
  await page.locator('.ant-popover').getByText('金额').click()
  await expect(page.locator('.vxe-header--column').getByText('金额')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
test('桌面从工作台进入系统设置，主题和偏好保存后可恢复', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 450 })
  await page.goto('http://localhost:1420')
  const settings = page.getByRole('button', { name: '系统设置', exact: true })
  await expect(page.getByRole('main', { name: '工作台' })).toBeVisible()
  await settings.click()
  await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible()
  const external = page.getByRole('button', { name: '外部浏览器', exact: true })
  const internal = page.getByRole('button', { name: '内置浏览器', exact: true })
  await expect(external).toHaveAttribute('aria-pressed', 'true')
  await internal.click()
  await page.getByRole('button', { name: '深色', exact: true }).click()
  await page.getByRole('button', { name: '#7452d8' }).click()
  await page.getByRole('switch', { name: '紧凑布局' }).click()
  await page.reload()
  await settings.click()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
  await expect(page.locator('main')).toHaveClass(/compact/)
  await expect(internal).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '#7452d8' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByText('恢复默认', { exact: true }).click()
  await page.getByText('确认恢复').click()
  await page.reload()
  await settings.click()
  await expect(page.getByRole('button', { name: '跟随系统' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.locator('main')).not.toHaveClass(/compact/)
  await expect(external).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(680)
})
test('桌面宽屏预览跟随外观和文字设置，窄屏保留助手入口', async ({ page }) => {
  await page.goto('http://localhost:1420')
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  const preview = page.getByRole('region', { name: '实时预览' })
  await page.getByRole('button', { name: '深色', exact: true }).click()
  await page.getByRole('button', { name: '#7452d8' }).click()
  await page.getByRole('switch', { name: '放大文字' }).click()
  await page.getByRole('switch', { name: '紧凑布局' }).click()
  for (const text of ['深色外观', '#7452D8', '16 px', '紧凑间距'])
    await expect(preview).toContainText(text)
  await page.getByRole('switch', { name: '显示说明' }).click()
  await expect(preview).not.toContainText('紧凑间距')
  await page.setViewportSize({ width: 680, height: 450 })
  await expect(preview).toBeHidden()
  await page
    .locator('main')
    .getByRole('button', { name: /小象助手/ })
    .click()
  await expect(page.getByRole('heading', { name: '助手偏好' })).toBeVisible()
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})
test('桌面独立应用共用账号，按需登录，退出后清除受保护页面', async ({ page }) => {
  const apps = ['便签', '财务', '仓库'].map((name, index) => ({
    id: 'demo-' + index,
    name,
    version: '1.0.0',
    preload: index === 1,
    keepAlive: true,
    desktopLogin: index !== 0,
  }))
  let signedIn = false
  let logins = 0
  let offline = false
  let warehouse = false
  await page.route(/\/src\/localApps\.ts(\?|$)/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'export const localApps = ' + JSON.stringify(apps),
    }),
  )
  await page.route('**/local/demo-*/index.html*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<p></p><script src="../sdk.js"></script><script>document.querySelector("p").textContent=localApp.account() || "guest";localApp.ready()</script>',
    }),
  )
  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url()
    if (signedIn && url.includes('permissions/context')) {
      if (offline) return route.abort()
      const teams = [
        { id: 'main', name: '主团队' },
        { id: 'other', name: '其他团队' },
      ]
      const active = new URL(url).searchParams.get('team') || 'main'
      const desktopApps = active === 'main' ? apps.slice(1, warehouse ? 3 : 2) : []
      return route.fulfill({ json: { data: { teams, active, desktopApps } } })
    }
    if (signedIn && url.endsWith('auth/data/app.demo-1/draft?team=main'))
      return route.fulfill({ json: { data: { owner: 'member', revision: 1, value: '已授权' } } })
    if (signedIn && url.endsWith('auth/data/desktop/sites'))
      return route.fulfill({ json: { data: { owner: 'member', revision: 0, value: null } } })
    if (url.endsWith('auth/login')) {
      logins++
      signedIn = true
    }
    if (url.endsWith('auth/logout')) {
      signedIn = false
      return route.fulfill({ json: { data: true } })
    }
    await route.fulfill(
      signedIn
        ? { json: { data: { id: 'member', client: 'admin', role: 'viewer' } } }
        : { status: 401, json: {} },
    )
  })
  await page.goto('http://localhost:1420')
  async function open(name: string) {
    const home = page.getByRole('button', { name: '返回工作台' })
    if (await home.isVisible()) await home.click()
    if (name !== '主应用') await page.getByRole('button', { name, exact: true }).click()
  }
  await open('便签')
  await expect(page.frameLocator('iframe[title="便签"]').locator('p')).toHaveText('guest')
  const memo = page.frameLocator('iframe[title="便签"]').locator('p')
  await memo.evaluate(async () => {
    const sdk = (window as any).localApp
    await sdk.write('访客草稿')
    await sdk.storage('device').set('layout', 'grid')
  })
  await page
    .frameLocator('iframe[title="便签"]')
    .locator('p')
    .evaluate(() => {
      ;(window as any).localApp.setTheme({ mode: 'dark', accent: '#7452d8' })
    })
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
  await expect(page.frameLocator('iframe[title="便签"]').locator('html')).toHaveAttribute(
    'data-mode',
    'dark',
  )
  await open('主应用')
  await page.getByRole('button', { name: '浅色', exact: true }).click()
  await expect(page.frameLocator('iframe[title="便签"]').locator('html')).toHaveAttribute(
    'data-mode',
    'light',
  )
  await open('财务')
  const login = page.frameLocator('.admin-frame')
  await expect(login.getByRole('heading', { name: '登录财务' })).toBeVisible()
  await expect(page.locator('iframe[title="财务"]')).toHaveCount(0)
  await login.locator('#account').fill('member')
  await login.locator('#password').fill('browser-test')
  await login.locator('#password').press('Enter')
  await expect(page.frameLocator('iframe[title="财务"]').locator('p')).toHaveText('member')
  expect(
    await page.evaluate(
      async () => (await (window as any).kivoPersonal('demo-1', 'member', 'draft')).value,
    ),
  ).toBe('已授权')
  await open('便签')
  await expect(memo).toHaveText('member')
  expect(
    await memo.evaluate(async () => {
      const sdk = (window as any).localApp
      const draft = sdk.read()
      await sdk.write('个人草稿')
      await sdk.storage('personal').set('filter', 'last')
      return [
        draft,
        (await sdk.storage('device').get('layout')).value,
        (await sdk.storage('personal').get('filter')).value,
      ]
    }),
  ).toEqual(['', 'grid', 'last'])
  await open('主应用')
  await expect(page.getByRole('button', { name: '仓库', exact: true })).toHaveCount(0)
  warehouse = true
  await page.getByRole('button', { name: '刷新应用清单' }).click()
  await open('仓库')
  await expect(page.frameLocator('iframe[title="仓库"]').locator('p')).toHaveText('member')
  expect(logins).toBe(1)
  await open('主应用')
  await page.locator('.desktop-bar .ant-select').click()
  await page.getByText('其他团队', { exact: true }).click()
  await expect(page.locator('iframe[title="仓库"],iframe[title="财务"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '财务', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '便签', exact: true })).toBeVisible()
  await page.locator('.desktop-bar .ant-select').click()
  await page.locator('.ant-select-item-option').filter({ hasText: '主团队' }).click()
  await expect(page.getByRole('button', { name: '仓库', exact: true })).toBeVisible()
  warehouse = false
  await open('仓库')
  await expect(page.getByRole('status')).toContainText('未授予')
  await expect(page.locator('iframe[title="仓库"]')).toHaveCount(0)
  await open('主应用')
  await expect(page.getByRole('button', { name: '财务', exact: true })).toBeVisible()
  offline = true
  await open('财务')
  await expect(page.getByRole('status')).toContainText('无法连接')
  await expect(page.locator('iframe[title="财务"]')).toHaveCount(0)
  offline = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.frameLocator('iframe[title="财务"]').locator('p')).toHaveText('member')
  await open('退出登录')
  await expect(page.locator('iframe')).toHaveCount(0)
  await open('便签')
  await expect(memo).toHaveText('guest')
  expect(await memo.evaluate(() => (window as any).localApp.read())).toBe('访客草稿')
  await open('财务')
  await expect(login.locator('#account')).toBeVisible()
})
test('Mock 契约支持增查删', async ({ request }) => {
  const url = 'http://localhost:3001/api/items'
  const id = crypto.randomUUID()
  const r = await request.post(url, { data: { id, name: id, status: '已启用' } })
  expect(r.ok()).toBeTruthy()
  const page = await (await request.get(url + '?q=' + id)).json()
  expect(page.total).toBe(1)
  expect((await request.delete(url + '/' + id)).ok()).toBeTruthy()
  expect((await request.get(url + '?size=0')).status()).toBe(400)
})
test('角色切换统一控制增删改和插件', async ({ page }) => {
  await page.goto('/plain')
  const download = page.waitForEvent('download')
  await page.getByTitle('导出当前页').click()
  expect((await download).suggestedFilename()).toContain('第1页')
  await page.locator('.identity').click()
  await page.getByText('退出登录').click()
  await page.locator('#account').fill('editor')
  await page.locator('#password').fill('123456')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/overview$/)
  await page.getByTitle('基础记录管理').click()
  await expect(page.getByText('共 128 条记录')).toBeVisible()
  await expect(page.getByText('新增基础记录')).toHaveCount(0)
  await expect(page.getByTitle('导出当前页')).toHaveCount(0)
  await page.getByTitle('组合记录管理').click()
  await expect(page.getByText('新增组合记录')).toBeVisible()
  await expect(page.getByTitle('导出当前页')).toBeVisible()
  await expect(page.locator('.remove')).toHaveCount(0)
  await expect(page.locator('.edit').first()).toBeVisible()
})
test('主题和密度跨页面生效', async ({ page }) => {
  await page.goto('/plain')
  await page.getByTitle('切换表格密度').click()
  await page.getByTitle('配置外观').click()
  await page.getByRole('button', { name: '#7452d8' }).click()
  await page.keyboard.press('Escape')
  await page.getByTitle('组合记录管理').click()
  await expect(page.getByText('共 86 条记录')).toBeVisible()
  await expect
    .poll(() =>
      page
        .locator('.vxe-body--row')
        .first()
        .evaluate((el) => el.getBoundingClientRect().height),
    )
    .toBe(48)
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--primary')))
    .toBe('#7452d8')
})
for (const [key, first, second] of [
  ['plain', '已启用', '待审核'],
  ['composite', '已启用', '待审核'],
]) {
  test(key + ' 读取失败可重试，状态页签与查询联动，删除末页唯一条目自动回退', async ({ page }) => {
    const cache = 'kit.demo.' + key
    await page.addInitScript((cache) => localStorage.setItem(cache, '{'), cache)
    await page.goto('/' + key)
    await expect(page.locator('.failure')).toContainText('数据加载失败')
    await page.evaluate(
      ({ cache, first, second }) => {
        const rows = Array.from({ length: 11 }, (_, i) => ({
          id: String(i),
          name: '测试记录' + i,
          status: i === 10 ? second : first,
        }))
        localStorage.setItem(cache, JSON.stringify(rows))
      },
      { cache, first, second },
    )
    await page.locator('.failure button').click()
    const total = page.locator('.sheet footer > span')
    await expect(total).toHaveText('共 11 条记录')
    const card = page.locator('.metrics button').filter({ hasText: second })
    await card.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect(total).toHaveText('共 1 条记录')
    await expect(page.locator('.filterbar .ant-select-selection-item')).toHaveText(second)
    await page.locator('.metrics button').first().click()
    await page.locator('.ant-pagination-item-2').click()
    await expect(page.getByText('测试记录10', { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: '删除', exact: true }).first().click()
    await page.getByText('确认删除', { exact: true }).click()
    await expect(total).toHaveText('共 10 条记录')
    await expect(page.locator('.ant-pagination-item-active')).toHaveText('1')
    await expect(page.getByText('测试记录0', { exact: true }).first()).toBeVisible()
    await expect(card.locator('strong')).toHaveText('0')
  })
}

test('列表删除确认共用危险按钮，操作并排且可取消', async ({ page }) => {
  await page.goto('/plain')
  await page.getByRole('button', { name: '删除', exact: true }).first().click()
  const modal = page.getByRole('dialog')
  const cancel = modal.getByRole('button', { name: '取消' })
  const remove = modal.getByRole('button', { name: '确认删除' })
  await expect(remove).toHaveClass(/dangerous/)
  await expect
    .poll(
      async () =>
        await cancel.evaluate(
          (b) =>
            b.getBoundingClientRect().top === b.nextElementSibling?.getBoundingClientRect().top,
        ),
    )
    .toBe(true)
  await cancel.click()
  await expect(modal).toHaveCount(0)
  await expect(page.getByText('共 128 条记录')).toBeVisible()
})

for (const [key, entity, field] of [
  ['plain', '基础记录', '记录名称'],
  ['composite', '组合记录', '记录编号'],
]) {
  test(entity + '编辑校验紧随字段、聚焦首错并独立清除', async ({ page }) => {
    await page.goto('/' + key)
    await page.getByText('新增' + entity, { exact: true }).click()
    const modal = page.getByRole('dialog')
    await modal.getByRole('button', { name: '保存' }).click()
    const first = modal.getByPlaceholder('请输入' + field)
    await expect(first).toBeFocused()
    await expect(first).toHaveAccessibleDescription('请输入' + field)
    const other = modal.getByPlaceholder(key === 'plain' ? '请输入电子邮箱' : '请输入金额')
    await other.fill('wrong')
    await expect(other).toHaveAccessibleDescription(
      key === 'plain' ? '请输入有效的邮箱地址' : '请输入非负金额，最多两位小数',
    )
    await first.fill('示例')
    await expect(first).toHaveAttribute('aria-invalid', 'false')
    await expect(other).toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
  })
  test(entity + '列表仅滚动数据行，少量与空数据保持满高', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/' + key)
    const scroll = page.locator('.vxe-table--body-inner-wrapper').first()
    const footer = page.locator('.sheet footer')
    const positions = () =>
      page.evaluate(() =>
        ['header', '.filterbar', '.vxe-table--header-wrapper', '.sheet footer'].map((x) =>
          Math.round(document.querySelector(x)!.getBoundingClientRect().top),
        ),
      )
    await expect(scroll).toBeVisible()
    await expect
      .poll(() =>
        footer.evaluate((el) => Math.round(window.innerHeight - el.getBoundingClientRect().bottom)),
      )
      .toBe(11)
    const before = await positions()
    await scroll.hover()
    await page.mouse.wheel(0, 400)
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    expect(await positions()).toEqual(before)
    const input = page.getByPlaceholder('搜索' + entity + '信息')
    for (const [q, n] of [
      ['10001', 1],
      ['无匹配内容', 0],
    ] as const) {
      await input.fill(q)
      await input.press('Enter')
      await expect(footer).toContainText('共 ' + n + ' 条记录')
      expect(await positions()).toEqual(before)
    }
    await page.getByTitle('全屏表格').click()
    await expect
      .poll(() =>
        footer.evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom)),
      )
      .toBe(1)
    await page.keyboard.press('Escape')
    await expect(page.getByTitle('全屏表格')).toBeVisible()
    await page.evaluate(() =>
      localStorage.setItem(
        'kit.prefs',
        JSON.stringify({ mode: 'dark', primary: '#7452d8', layout: 'top', tabs: false }),
      ),
    )
    await page.reload()
    await expect(page.locator('.tabs')).toHaveCount(0)
    await expect(page.locator('.topnav')).toBeVisible()
    await expect
      .poll(() =>
        footer.evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom)),
      )
      .toBe(11)
  })
}
test('字典字段共用一次读取，列表和详情显示名称，编辑与筛选使用稳定值', async ({ page }) => {
  let reads = 0
  await page.route('**/api/v1/auth/dictionaries/job_role', (route) => {
    reads++
    return route.fulfill({
      json: {
        data: [
          { value: 'writer', label: '撰稿人', enabled: true, tone: 'primary' },
          { value: 'reader', label: '读者', enabled: true, tone: 'default' },
          { value: 'retired', label: '旧岗位', enabled: false, tone: 'default' },
        ],
      },
    })
  })
  await page.addInitScript(() =>
    localStorage.setItem(
      'kit.demo.plain',
      JSON.stringify([
        {
          id: '1',
          role: 'retired',
          name: '小梁',
          email: 'liang@example.org',
          status: '已启用',
          category: '分类1',
          date: '2026-01-02',
        },
        { id: '2', role: 'writer_assistant', name: '小王', status: '已启用' },
        { id: '3', role: 'Writer', name: '小陈', status: '已启用' },
      ]),
    ),
  )
  await page.goto('/plain')
  await expect(page.locator('.sheet').getByText('旧岗位').first()).toBeVisible()
  await page.getByTitle('查看基础记录详情').first().click()
  await expect(page.locator('.ant-drawer dd').getByText('旧岗位')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '编辑', exact: true }).first().click()
  const modal = page.getByRole('dialog')
  await expect(modal.getByText('旧岗位（已停用）')).toBeVisible()
  await modal.locator('.kit-field').filter({ hasText: '角色' }).locator('.ant-select').click()
  await modal.getByRole('combobox', { name: /角色/ }).fill('WRIT')
  await expect(page.locator('.ant-select-dropdown:visible')).not.toContainText('读者')
  await page.locator('.ant-select-item-option').getByText('撰稿人').click()
  await modal.getByRole('button', { name: '保存' }).click()
  await expect(modal).toBeHidden()
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('kit.demo.plain')!)[0].role),
  ).toBe('writer')
  await expect(page.locator('.sheet').getByText('撰稿人').first()).toBeVisible()
  await page.getByRole('button', { name: '展开', exact: true }).click()
  await page.locator('.search-field').filter({ hasText: '角色' }).locator('.ant-select').click()
  const menu = page.locator('.ant-select-dropdown:visible')
  await expect(menu).not.toContainText('旧岗位')
  await page.getByRole('search').getByRole('combobox', { name: /角色/ }).fill('撰稿')
  await expect(menu).not.toContainText('读者')
  await menu.getByText('撰稿人').click()
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.locator('.sheet footer')).toContainText('共 1 条记录')
  expect(reads).toBe(1)
})

test('展开查询，收起仍保留条件，重置清空条件', async ({ page, request }) => {
  await page.goto('/composite')
  await page.getByRole('button', { name: '展开', exact: true }).click()
  const customer = page.getByPlaceholder('请输入分类')
  await customer.fill('分类1')
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.locator('.sheet footer')).toContainText('共 5 条记录')
  await page.getByRole('button', { name: '收起', exact: true }).click()
  await expect(page.getByRole('button', { name: '展开 (1)' })).toBeVisible()
  await page.getByTitle('隐藏搜索').click()
  await page.getByTitle('显示搜索').click()
  await page.getByRole('button', { name: '重置', exact: true }).click()
  await expect(page.locator('.sheet footer')).toContainText('共 86 条记录')
  const result = await request.get('http://localhost:3001/api/items', {
    params: { 'filter[category]': '分类1' },
  })
  expect((await result.json()).total).toBe(5)
})

test('登录回到目标页面，角色授权同时限制菜单、路由和工作台', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/composite')
  await expect(page.getByRole('heading', { name: '登录工作空间' })).toBeVisible()
  await page.locator('#account').fill('admin')
  await page.locator('#password').fill('123456')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByText('共 86 条记录')).toBeVisible()
  await page.getByTitle('菜单与权限').click()
  await page.locator('.options').filter({ hasText: '基础记录管理' }).getByText('查看').click()
  await page.getByText('保存更改').click()
  await expect(page.getByText('菜单与角色权限已更新')).toBeVisible()
  await page.locator('.identity').click()
  await page.getByText('退出登录').click()
  await page.locator('#account').fill('editor')
  await page.locator('#password').fill('123456')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/overview$/)
  await expect(page.locator('.actions').getByText('组合记录管理')).toBeVisible()
  await expect(page.getByTitle('基础记录管理')).toHaveCount(0)
  await page.goto('/plain')
  await expect(page).toHaveURL(/\/overview$/)
  await page.reload()
  await expect(page.locator('.actions').getByText('组合记录管理')).toBeVisible()
  await expect(page.locator('.actions').getByText('基础记录管理')).toHaveCount(0)
  await expect(page.getByTitle('菜单与权限')).toHaveCount(0)
  await page.locator('.identity').click()
  await page.getByText('退出登录').click()
  await expect(page.getByRole('heading', { name: '登录工作空间' })).toBeVisible()
})

for (const [key, entity, other, field, before] of [
  ['plain', '基础记录', '组合记录', '所属分类', '角色'],
  ['composite', '组合记录', '基础记录', '金额', '分类'],
]) {
  test(entity + '详情、调整列顺序、选中导出与标签状态', async ({ page }) => {
    await page.goto('/' + key)
    await page
      .getByTitle('查看' + entity + '详情')
      .first()
      .click()
    await page.getByTitle('下一条').click()
    await expect(page.locator('.detail-nav')).toContainText('2 / 10')
    await page.keyboard.press('Escape')
    await page.getByTitle('列设置').click()
    await page.getByTitle('上移' + field).click()
    await page.getByTitle('列设置').click()
    const header = page.locator('.vxe-table--header').first()
    await expect(header).toHaveText(new RegExp(field + '.*' + before))
    await page.locator('.vxe-body--row input[type=checkbox]').first().click()
    const download = page.waitForEvent('download')
    await page.getByTitle('导出选中').click()
    expect((await download).suggestedFilename()).toContain('选中1条')
    await page.locator('.ant-pagination-item-2').click()
    await expect(page.getByTitle('导出当前页')).toBeVisible()
    const q = page.getByPlaceholder('搜索' + entity + '信息')
    await q.fill('未提交的条件')
    await page.getByTitle(other + '管理').click()
    await expect(page.getByRole('heading', { name: other + '管理' })).toBeVisible()
    await page.getByTitle(entity + '管理').click()
    await expect(q).toHaveValue('未提交的条件')
    await expect(page.locator('.ant-pagination-item-active')).toHaveText('2')
    await page.getByLabel('关闭' + entity + '管理').click()
    await expect(q).toHaveCount(0)
    await page.getByTitle(entity + '管理').click()
    await expect(q).toHaveValue('')
    await expect(page.locator('.ant-pagination-item-active')).toHaveText('1')
    await expect(header).toHaveText(new RegExp(field + '.*' + before))
  })
}
