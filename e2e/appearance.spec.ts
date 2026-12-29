import { openLaunchpad, openSystemSettings } from './shell'
import { expect, test } from '@playwright/test'

// Geometry and semantics, rather than machine-dependent font/pixel snapshots.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
})

for (const viewport of [
  { width: 1440, height: 900 }, { width: 390, height: 844 },
  { width: 320, height: 568 }, { width: 844, height: 390 },
]) {
  test(`Control Center reports Dock limits and links to the right settings at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => {
      localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockMagnification: true, dockAutoHide: true }))
      localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
        { id: 'default', name: '主页', itemIds: [], layout: { showNames: false } },
      ]))
    })
    await page.goto('/')
    const trigger = page.getByRole('button', { name: '控制中心', exact: true })
    const center = page.getByRole('menu', { name: '控制中心' })
    const compact = viewport.width <= 780 || viewport.height <= 480
    await trigger.click()
    for (const theme of ['浅色', '深色']) {
      await center.getByRole('menuitem', { name: theme }).click()
      await expect(center.locator('#name-status')).toHaveText('当前工作区已覆盖，隐藏图标名称')
      await expect(center.locator('#dock-status')).toContainText(compact ? '紧凑模式下暂停 Dock 放大和自动隐藏' : '桌面使用鼠标')
      await expect(center.getByRole('menuitem', { name: 'Dock 放大' })).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.home-dock.magnification-off')).toHaveCount(compact ? 1 : 0)
      expect(await center.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
    }
    await center.getByRole('menuitem', { name: 'Dock 设置…' }).click()
    const settings = page.getByRole('dialog', { name: '系统设置', exact: true })
    await expect(center).toHaveCount(0)
    await expect(settings.getByRole('checkbox', { name: '自动隐藏 Dock' })).toBeChecked()
    await trigger.click()
    await center.getByRole('menuitem', { name: '外观设置…' }).click()
    await expect(settings).toHaveCount(1)
    await expect(settings.getByRole('region', { name: '外观' })).toBeVisible()
  })
}

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 800, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 760 },
  { width: 1280, height: 600 },
  { width: 390, height: 360 },
]) {
  test(`homepage keeps its visual hierarchy without clipping at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true, showSearchBar: true })))
    await page.goto('/')
    const bar = page.locator('.menu-bar')
    const clock = bar.locator('.home-clock')
    await expect(clock).toBeVisible()
    await expect(page.locator('.desktop-surface')).toBeVisible()
    await expect(page.locator('.search-box')).toBeVisible()
    const menu = (await bar.boundingBox())!
    const search = (await page.locator('.search-box').boundingBox())!
    const time = (await clock.boundingBox())!
    expect(time.x + time.width).toBeLessThanOrEqual(viewport.width)
    expect(time.y + time.height).toBeLessThanOrEqual(menu.height)
    expect(search.y).toBeGreaterThanOrEqual(menu.height)
    expect(search.x + search.width).toBeLessThanOrEqual(viewport.width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
    await openLaunchpad(page)
    await expect(page.locator('.search-area')).toHaveCount(0)
    const pages = (await page.locator('.launchpad-pages').boundingBox())!
    const pager = (await page.locator('.page-dots').boundingBox())!
    expect(pages.y).toBeGreaterThan(menu.height)
    expect(pager.y).toBeGreaterThanOrEqual(pages.y + pages.height - 1)
    expect(pager.y + pager.height).toBeLessThan(viewport.height - 24)
  })
}

test('tall calendar presets remain scrollable instead of clipping the mobile launcher', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await page.addInitScript(() => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true, showSearchBar: true, homeWidgetIds: ['calendar-summary', 'todo-summary', 'notes-summary'] }))
  })
  await page.goto('/')
  await expect(page.locator('.home-widget-calendar')).toBeVisible()
  const shelf = page.locator('.home-widget-shelf')
  await expect(shelf).toHaveCSS('overflow-y', 'auto')
  await expect(page.locator('.search-area')).toBeVisible()
  const cards = await shelf.locator('.home-widget-card').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()))
  expect(cards.length).toBeGreaterThan(1)
  expect(cards[1]!.y).toBeGreaterThanOrEqual(cards[0]!.bottom)
  await shelf.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => shelf.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  expect(await page.locator('.mac-shell').evaluate(el=>el.scrollTop)).toBe(0)
  await openLaunchpad(page)
  const pager = await page.locator('.page-dots').boundingBox()
  expect(pager!.y).toBeGreaterThanOrEqual(0)
  expect(pager!.y + pager!.height).toBeLessThanOrEqual(640)
})

test('responsive columns do not overwrite the saved desktop grid or icon preferences', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 8, iconSize: 96, iconRadius: 50 }))
  })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/')
  await openLaunchpad(page)
  const grid = page.locator('.shortcut-page[aria-hidden="false"]')
  const columns = () => grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
  await expect.poll(columns).toBe(8)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(columns).toBe(4)
  await page.setViewportSize({ width: 640, height: 900 })
  await expect.poll(columns).toBe(5)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect.poll(columns).toBe(8)
  await expect(grid).toHaveCSS('--shortcut-size', '96px')
  await expect(grid).toHaveCSS('--shortcut-radius', '50px')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}'))
  expect(saved).toMatchObject({ columns: 8, iconSize: 96, iconRadius: 50 })
})

test('settings navigation stays below its measured header and switches remain keyboard operable', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('inftab.preferences.v1')) localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true, showSearchBar: true })) })
  await page.goto('/')
  await page.setViewportSize({ width: 390, height: 844 })
  await openSystemSettings(page)
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  const nav = panel.getByRole('navigation', { name: '设置分区' })
  await nav.getByRole('button', { name: '快捷入口', exact: true }).click()
  await expect(nav.getByRole('button', { name: '快捷入口', exact: true })).toHaveAttribute('aria-current', 'true')
  await expect.poll(async () => {
    const header = await panel.locator('.window-title').boundingBox()
    const navigation = await nav.boundingBox()
    return Math.abs(navigation!.y - (header!.y + header!.height))
  }).toBeLessThan(2)
  await expect.poll(async () => {
    const heading = await panel.getByRole('heading', { name: '快捷入口', exact: true }).boundingBox()
    const navigation = await nav.boundingBox()
    return heading!.y - (navigation!.y + navigation!.height)
  }).toBeGreaterThan(0)

  await nav.getByRole('button', { name: '外观', exact: true }).click()
  const clockToggle = panel.getByRole('checkbox', { name: '显示时间和日期' })
  await clockToggle.focus()
  await page.keyboard.press('Space')
  await expect(clockToggle).not.toBeChecked()
  await expect(page.locator('.home-clock')).toHaveCount(0)
  await page.keyboard.press('Space')
  await expect(clockToggle).toBeChecked()
  await nav.getByRole('button', { name: '墙纸', exact: true }).click()
  await expect(panel.getByRole('button', { name: '雾林', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: '海面', exact: true }).click()
  await expect(panel.getByRole('button', { name: '海面', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByRole('button', { name: '雾林', exact: true })).toHaveAttribute('aria-pressed', 'false')
})

test('dark surfaces and the teleported engine menu share the same theme tokens', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('inftab.preferences.v1')) localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true, showSearchBar: true })) })
  await page.goto('/')
  await page.setViewportSize({ width: 390, height: 844 })
  await openSystemSettings(page)
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await panel.getByRole('combobox', { name: '颜色主题' }).selectOption('dark')
  await expect(page.locator('main.home')).toHaveClass(/theme-dark/)
  await expect.poll(() => panel.locator('.settings-section').first().evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe('rgb(255, 255, 255)')
  const surfaces = await panel.evaluate((element) => {
    const card = element.querySelector('.settings-section')!
    const field = element.querySelector('.field-label input')!
    return { panel: getComputedStyle(element).backgroundColor, card: getComputedStyle(card).backgroundColor, field: getComputedStyle(field).backgroundColor }
  })
  expect(surfaces.panel).not.toBe(surfaces.card)
  expect(surfaces.card).not.toBe('rgb(255, 255, 255)')
  expect(surfaces.field).not.toBe('rgb(255, 255, 255)')
  await panel.getByRole('button', { name: '关闭窗口', exact: true }).click()
  await page.getByRole('button', { name: '当前搜索引擎：Baidu' }).click()
  const menu = page.getByRole('listbox', { name: '选择搜索引擎' })
  await expect(menu).toHaveClass(/theme-dark/)
  await expect(menu).toHaveCSS('background-color', surfaces.card)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '当前搜索引擎：Baidu' })).toBeFocused()
})
