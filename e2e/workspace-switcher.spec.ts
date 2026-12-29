import { expect, test } from '@playwright/test'

test('the app switcher and App Exposé return to the chosen Finder and its Space', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('inftab.window-session.v1')) return
    localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
      { id: 'default', name: '主页', itemIds: [] }, { id: 'work', name: '工作', itemIds: [] },
    ]))
    sessionStorage.setItem('inftab.window-session.v1', JSON.stringify({ windows: [
      { workspaceId: 'default', spaceId: 'default' }, { workspaceId: 'work', spaceId: 'work' },
      { panelId: 'notes', workspaceId: 'default', spaceId: 'default' },
    ] }))
  })
  await page.goto('/')
  const space = page.locator('.mission-control-trigger')
  const finder = page.locator('.finder.active')
  const action = async (name: RegExp) => {
    await page.locator('[data-menu="窗口"]').click()
    await page.getByRole('menuitem', { name }).click()
  }
  await expect(page.locator('.window-frame.active[data-panel=notes] .note-add')).toBeVisible()
  await expect(space).toHaveText('主页')
  await action(/切换应用/)
  const switcher = page.getByRole('dialog', { name: '应用切换器' })
  await expect(switcher.locator('strong')).toHaveText(['笔记', 'Finder'])
  await switcher.getByRole('button', { name: /Finder.*工作/ }).click()
  await expect(space).toHaveText('工作')
  await expect(finder).toBeFocused()
  await finder.getByLabel('搜索 Finder').fill('工作查询')

  await action(/显示 Finder 的全部窗口/)
  const cards = page.locator('.mission-window-card')
  await expect(cards).toHaveCount(2)
  await expect(cards.first()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(cards.last()).toBeFocused()
  await expect(cards.last()).toContainText('主页')
  await page.keyboard.press('Enter')
  await expect(space).toHaveText('主页')
  await expect(finder).toBeFocused()
  await expect(finder.getByLabel('搜索 Finder')).toHaveValue('')
  await action(/切换同应用窗口/)
  await expect(space).toHaveText('工作')
  await expect(finder.getByLabel('搜索 Finder')).toHaveValue('工作查询')

  await page.locator('[data-menu="Inftab"]').click()
  await page.getByRole('menuitem', { name: '隐藏 Finder' }).click()
  await expect(page.locator('[data-system="desktop:finder"]')).toHaveAccessibleDescription('已隐藏')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('inftab.active-home-workspace.v1'))).toBe('"work"')
  const session = await page.evaluate(() => JSON.parse(sessionStorage.getItem('inftab.window-session.v1')!))
  expect(session.windows).toHaveLength(3)
  expect(JSON.stringify(session)).not.toContain('hidden')
  await page.reload()
  await expect(space).toHaveText('工作')
  await expect(finder).toBeVisible()
  await expect(page.locator('.finder')).toHaveCount(2)
  await expect(page.locator('.window-frame[data-panel=notes]')).toHaveCount(1)
})

test('Control Center changes only the global name preference across workspace switches', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('inftab.home-workspaces.v1')) return
    localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
      { id: 'default', name: '主页', itemIds: [], layout: { columns: 4 } },
      { id: 'work', name: '工作', itemIds: [], layout: { showNames: false } },
    ]))
    localStorage.setItem('inftab.active-home-workspace.v1', '"work"')
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showNames: true }))
  })
  await page.goto('/')
  const workspace = page.locator('.home-workspace-trigger')
  const controls = page.getByRole('button', { name: '控制中心', exact: true })
  const names = page.getByRole('menuitem', { name: '图标名称（全局）' })
  const labels = page.locator('.desktop-label')
  await expect(workspace).toHaveText('工作')
  await expect(page.locator('.desktop-icon').first()).toBeVisible()
  await controls.click()
  for (const pressed of ['false', 'true']) {
    await names.click()
    await expect(names).toHaveAttribute('aria-pressed', pressed)
    await expect(names).toHaveAccessibleDescription('当前工作区已覆盖，隐藏图标名称')
    await expect(labels).toHaveCount(0)
  }
  await names.press('Escape')
  await expect(controls).toBeFocused()
  await workspace.click()
  await page.getByRole('button', { name: '切换到 主页', exact: true }).click()
  await expect(labels.first()).toBeVisible()
  await controls.click()
  await expect(names).toHaveAccessibleDescription('当前工作区的图标名称跟随全局设置')
  await names.click()
  await expect(labels).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1')!).showNames)).toBe(false)
  await page.reload()
  await expect(workspace).toHaveText('主页')
  await controls.click()
  await expect(names).toHaveAttribute('aria-pressed', 'false')
  const layouts = await page.evaluate(() => JSON.parse(localStorage.getItem('inftab.home-workspaces.v1')!)
    .map((space: { layout: unknown }) => space.layout))
  expect(layouts).toEqual([{ columns: 4 }, { showNames: false }])
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 480 }, { width: 320, height: 360 }]) {
  test(`Mission Control remains usable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(({ dark }) => {
      if (localStorage.getItem('inftab.home-workspaces.v1')) return
      const workspaces = Array.from({ length: 20 }, (_, index) => ({ id: index === 0 ? 'default' : `work-${index}`, name: index === 0 ? '主页' : `工作区 ${index}`, itemIds: [] }))
      localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify(workspaces))
      localStorage.setItem('inftab.active-home-workspace.v1', JSON.stringify('work-1'))
      localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['weather', 'todos', 'calendar', 'notes'], themeMode: dark ? 'dark' : 'light' }))
    }, { dark: viewport.width === 320 })
    await page.goto('/')
    const trigger = page.locator('.home-workspace-trigger')
    await expect(trigger).toContainText('工作区 1')
    const dock = page.locator('.home-dock')
    await expect(dock).toBeVisible()
    const triggerBounds = (await trigger.boundingBox())!
    const dockBounds = (await dock.boundingBox())!
    expect(triggerBounds.y + triggerBounds.height).toBeLessThanOrEqual(dockBounds.y)
    await trigger.click()
    const panel = page.getByRole('dialog', { name: 'Mission Control' })
    await expect(panel).toBeVisible()
    const bounds = (await panel.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.y).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height)
    await expect(page.getByRole('button', { name: '已达到 20 个工作区上限' })).toBeDisabled()
    const filter = page.getByRole('searchbox', { name: '查找工作区' })
    await filter.fill('19')
    await expect(page.locator('.mission-space-card')).toHaveCount(1)
    const filteredBounds = await page.locator('.mission-space-card').boundingBox()
    expect(filteredBounds?.height ?? 0).toBeGreaterThan(0)
    if (viewport.height <= 440) {
      await expect(panel).toHaveCSS('overflow-y', 'auto')
      await expect(page.locator('.mission-space-strip')).toHaveCSS('overflow-x', 'auto')
    }
    await page.getByRole('button', { name: '切换到 工作区 19', exact: true }).click()
    await expect(trigger).toContainText('工作区 19')
    await page.reload()
    await expect(trigger).toContainText('工作区 19')
  })
}

test('creation validates names and deletion names the renamed default workspace', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  const trigger = page.locator('.home-workspace-trigger')
  await trigger.click()
  await page.getByRole('button', { name: '主页 的操作' }).click()
  await page.getByRole('menuitem', { name: '重命名' }).click()
  await page.getByRole('textbox', { name: '工作区名称' }).fill('我的主页')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('button', { name: '新建工作区' }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('请输入')
  await page.getByRole('textbox', { name: '工作区名称' }).fill('我的主页')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('已被使用')
  await page.getByRole('textbox', { name: '工作区名称' }).fill('工作')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(trigger).toContainText('工作')
  await trigger.click()
  await page.getByRole('button', { name: '工作 的操作' }).click()
  await page.getByRole('menuitem', { name: '删除工作区' }).click()
  const confirmation = page.getByRole('alertdialog', { name: '删除工作区？' })
  await expect(confirmation).toContainText('会移回“我的主页”')
  await confirmation.getByRole('button', { name: '确认删除' }).click()
  await expect(trigger).toContainText('我的主页')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.home-workspaces.v1') ?? '[]'))).toHaveLength(1)
})
