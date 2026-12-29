import { openSystemSettings, openLaunchpad } from './shell'
import { expect, test, type Page } from '@playwright/test'

const errorsByPage = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  errorsByPage.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
})
test.afterEach(async ({ page }) => {
  expect(errorsByPage.get(page)).toEqual([])
})

test('menu bar restores focus after keyboard navigation and Spotlight', async ({ page }) => {
  await page.goto('/')
  const bar = page.locator('.menu-bar')
  await expect(bar).toBeVisible()
  await page.locator('.skip-link').focus()
  await page.keyboard.press('Tab')
  const appMenu = bar.locator('[data-menu="Inftab"]')
  await expect(appMenu).toBeFocused()
  await appMenu.press('ArrowDown')
  await expect(bar.getByRole('menuitem', { name: '系统设置…' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(appMenu).toBeFocused()
  const search = bar.getByRole('button', { name: '打开 Spotlight' })
  await search.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Spotlight 搜索' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toBeFocused()
})

test.describe('touch menu bar', () => {
  test.use({ hasTouch: true })
  for (const [width, height, columns] of [[320,568,3],[390,844,4],[844,390,5]]) {
    test(`one shell at ${width}×${height} keeps menus, sheets, Launchpad and Finder in reach`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await page.goto('/')
      const bar = page.locator('.menu-bar')
      await expect(bar.locator('.desktop-menus [data-menu]')).toHaveText(['Inftab', '更多'])
      expect(await bar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await bar.locator('[data-menu="更多"]').tap()
      await bar.getByRole('menuitem', { name: '新建快捷入口' }).tap()
      const sheet = page.locator('.shortcut-editor')
      await expect(sheet).toBeVisible()
      const box = (await sheet.boundingBox())!
      expect(box.y + box.height).toBeCloseTo(height, 0)
      await sheet.getByRole('button', { name: '关闭', exact: true }).tap()
      await openLaunchpad(page)
      await expect(page.locator('.shortcut-grid-viewport')).toHaveCSS('--grid-columns', String(columns))
      await page.locator('.home-dock [data-system="desktop:finder"]').tap()
      const finder = page.locator('.finder.active')
      await expect(finder).toBeVisible()
      await expect(finder.locator('.window-resize-edge,.maximize')).toHaveCount(0)
      const frame = (await finder.boundingBox())!
      expect(frame.width).toBeGreaterThan(width * .9)
      expect(frame.y + frame.height).toBeLessThanOrEqual((await page.locator('.home-dock').boundingBox())!.y)
    })
  }
})

const hiddenTools = ['weather', 'countdowns', 'habits', 'todos', 'focus-timer', 'notes', 'bookmarks', 'history', 'calculator', 'calendar']
for (const effect of ['particles', 'slide', 'trails'] as const) {
  for (const layout of [
    { width: 1440, height: 1000, columns: 6, rows: 3, names: true },
    { width: 390, height: 844, columns: 4, rows: 3, names: true },
    { width: 390, height: 360, columns: 4, rows: 2, names: false },
  ]) {
    test(`page dots stay anchored on a one-item last page: ${effect}, ${layout.width}×${layout.height}`, async ({ page }) => {
      await page.setViewportSize(layout)
      await page.addInitScript(({ effect, layout, hiddenTools }) => {
        localStorage.setItem('inftab.preferences.v1', JSON.stringify({
          columns: layout.columns, rows: layout.rows, showNames: layout.names,
          pageTransitionEffect: effect, pageTransitionMs: 160, hiddenLauncherIds: hiddenTools,
        }))
        // One visible built-in plus a full page of websites leaves exactly one
        // item on the last page, independent of defaults or future new tools.
        localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: layout.columns * layout.rows }, (_, index) => ({
          id: `geometry-${index}`, title: `Website ${index}`, url: `https://site-${index}.example/`, color: '#467d68', mark: 'W',
        }))))
      }, { effect, layout, hiddenTools })
      await page.goto('/')
      await openLaunchpad(page)
      const active = page.locator('.shortcut-page[aria-hidden="false"]')
      await expect(active.locator('.shortcut-cell')).toHaveCount(layout.columns * layout.rows)
      const pager = page.getByRole('navigation', { name: '快捷入口页码' })
      await expect(pager.getByRole('button')).toHaveCount(2)
      await expect(page.locator('.page-arrow')).toHaveCount(0)
      const fullGrid = await active.boundingBox()
      const first = await pager.boundingBox()
      const second = pager.getByRole('button', { name: '第2页', exact: true })
      // The pointer is still over the Launchpad Dock icon. Its transparent
      // magnification area must not cover the dots, even before pointerleave.
      await expect.poll(() => second.evaluate(el => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      })).toBe(true)
      await second.click()
      await expect(active.locator('.shortcut-cell')).toHaveCount(1)
      await expect(page.locator('.particles-out, .particles-in, .trails-out')).toHaveCount(0)
      if (effect === 'particles') await expect(page.locator('#shortcut-particle-canvas')).toHaveCount(0)
      const shortGrid = await active.boundingBox()
      const last = await pager.boundingBox()
      expect(Math.abs(shortGrid!.height - fullGrid!.height)).toBeLessThan(1)
      expect(Math.abs(last!.y - first!.y)).toBeLessThan(1)
      expect(Math.abs(last!.x + last!.width / 2 - layout.width / 2)).toBeLessThan(1)
      expect(last!.y + last!.height).toBeLessThan(layout.height - 24)
      await page.keyboard.press('ArrowLeft')
      await expect(pager.locator('[aria-current="page"]')).toHaveAttribute('aria-label', '第1页')
    })
  }
}

for (const themeMode of ['light', 'dark'] as const) {
  test(`the ${themeMode} native dropdown stays in the viewport and Escape closes only the picker`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 360 })
    await page.addInitScript((themeMode) => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ themeMode })), themeMode)
    await page.goto('/')
    await openSystemSettings(page)
    const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
    const select = panel.getByRole('combobox', { name: '颜色主题' })
    await expect(select).toHaveClass(/ui-select/)
    await select.click()
    const enhanced = await page.evaluate(() => CSS.supports('appearance', 'base-select'))
    if (enhanced) {
      await expect.poll(() => select.evaluate((element) => element.matches(':open'))).toBe(true)
      for (const label of ['浅色', '深色', '跟随系统']) {
        const option = page.getByRole('option', { name: label, exact: true })
        const bounds = await option.boundingBox()
        expect(bounds!.y).toBeGreaterThanOrEqual(0)
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(360)
        expect(bounds!.x).toBeGreaterThanOrEqual(0)
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
      }
      await page.keyboard.press('Escape')
      await expect(panel).toBeVisible()
      await expect(select).toBeFocused()
      await expect.poll(() => select.evaluate((element) => element.matches(':open'))).toBe(false)
    } else await page.keyboard.press('Escape')
    await select.selectOption(themeMode === 'light' ? 'dark' : 'light')
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').themeMode))
      .toBe(themeMode === 'light' ? 'dark' : 'light')
    await select.focus()
    await page.keyboard.press('Tab')
    await expect(panel.getByRole('combobox', { name: '界面配色' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(panel.getByRole('checkbox', { name: '显示时间和日期' })).toBeFocused()
  })
}

test('native dropdown fallback remains keyboard-accessible without the enhanced picker', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.addStyleTag({ content: '.select-field > .ui-select, .ui-select::picker(select) { appearance: auto !important; }' })
  await openSystemSettings(page)
  const select = page.getByRole('combobox', { name: '颜色主题' })
  await select.focus()
  await page.keyboard.press('ArrowDown')
  await expect(select).toHaveValue('dark')
  await expect(page.locator('.home')).toHaveClass(/theme-dark/)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('combobox', { name: '界面配色' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('checkbox', { name: '显示时间和日期' })).toBeFocused()
})

test('forced-colors mode restores a system picker and keeps keyboard selection usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('/')
  await openSystemSettings(page)
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  const select = panel.getByRole('combobox', { name: '颜色主题' })
  await expect(select).toHaveCSS('appearance', 'auto')
  await expect(panel.locator('.select-chevron').first()).toBeHidden()
  await select.focus()
  await page.keyboard.press('ArrowDown')
  await expect(select).toHaveValue('dark')
})

test('all opening choices survive reload and are included in the on-demand JSON download', async ({ page }) => {
  await page.goto('/')
  await openSystemSettings(page, 'home')
  let panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  const choices = {
    openShortcutsInNewTab: false, openSearchInNewTab: true, openBookmarksInNewTab: false, openHistoryInNewTab: false,
  }
  await panel.getByRole('checkbox', { name: '在新标签页中打开网站', exact: true }).uncheck()
  await panel.getByRole('checkbox', { name: '在新标签页中打开搜索结果', exact: true }).check()
  await panel.getByRole('checkbox', { name: '在新标签页中打开书签链接', exact: true }).uncheck()
  await panel.getByRole('checkbox', { name: '在新标签页中打开历史记录', exact: true }).uncheck()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}'))).toMatchObject(choices)
  await page.reload()
  await openSystemSettings(page, 'home')
  panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await expect(panel.getByRole('checkbox', { name: '在新标签页中打开网站', exact: true })).not.toBeChecked()
  await expect(panel.getByRole('checkbox', { name: '在新标签页中打开搜索结果', exact: true })).toBeChecked()
  await panel.locator('[data-section="data"]').click()
  const downloadPromise = page.waitForEvent('download')
  await panel.getByRole('button', { name: '导出 JSON 备份' }).click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  expect(JSON.parse(Buffer.concat(chunks).toString('utf8')).preferences).toMatchObject(choices)
  expect(download.suggestedFilename()).toMatch(/^inftab-backup-\d{4}-\d{2}-\d{2}\.json$/)
})

test('opt-in third-party search opens a new tab without navigating the launcher', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true, openSearchInNewTab: true, engine: 'google' })))
  await context.route('https://www.google.com/search*', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Search result</title>' }))
  await page.goto('/')
  const homeUrl = page.url()
  const openedPromise = context.waitForEvent('page')
  await page.getByRole('searchbox', { name: '输入并搜索' }).fill('opening choice')
  await page.getByRole('searchbox', { name: '输入并搜索' }).press('Enter')
  const opened = await openedPromise
  await expect(opened).toHaveURL('https://www.google.com/search?q=opening%20choice')
  expect(page.url()).toBe(homeUrl)
  await opened.close()
})

for (const source of ['grid', 'dock', 'folder', 'local-search'] as const) {
  test(`current-tab website opening is consistent from ${source}`, async ({ page, context }) => {
    await page.addInitScript((source) => {
      localStorage.setItem('inftab.preferences.v1', JSON.stringify({ openShortcutsInNewTab: false, dockItemIds: ['target-link'] }))
      localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([{ id: 'target-link', title: '目标网址', url: 'https://opening.example/landing', color: '#467d68', mark: 'O' }]))
      if (source === 'folder') localStorage.setItem('inftab.folders.v1', JSON.stringify([{ id: 'target-folder', title: '目标文件夹', color: '#467d68', mark: 'F', shortcutIds: ['target-link'] }]))
    }, source)
    await context.route('https://opening.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Target website</title>' }))
    await page.goto('/')
    if (source === 'grid' || source === 'folder') await openLaunchpad(page)
    if (source === 'grid') await page.locator('[data-item-id="target-link"] .shortcut-open').click()
    else if (source === 'dock') await page.getByRole('navigation', { name: '常驻 Dock' }).getByRole('button', { name: '打开目标网址', exact: true }).click()
    else if (source === 'folder') {
      await page.locator('[data-item-id="target-folder"] .shortcut-open').click()
      await page.getByRole('dialog', { name: '目标文件夹' }).getByRole('button', { name: '目标网址', exact: true }).click()
    } else {
      await page.keyboard.press('Control+f')
      await page.getByRole('combobox', { name: '搜索快捷入口名称或网址' }).fill('目标网址')
      await page.getByRole('option', { name: /目标网址/ }).click()
    }
    await expect(page).toHaveURL('https://opening.example/landing')
    expect(context.pages()).toHaveLength(1)
  })
}

test('action menus share keyboard navigation and restore focus on Escape', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['calendar'] })))
  await page.goto('/')
  await page.locator('[data-system="launchpad"]').click()
  const shortcut = page.locator('[data-item-id="jd"] .shortcut-open')
  await shortcut.focus()
  await page.keyboard.press('Shift+F10')
  const menu = page.getByRole('menu', { name: '京东商城 的操作' })
  await expect(menu.getByRole('menuitem', { name: '编辑快捷入口' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(menu.getByRole('menuitem', { name: '删除快捷入口' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: '编辑快捷入口' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(shortcut).toBeFocused()
  const dockItem = page.getByRole('navigation', { name: '常驻 Dock' }).getByRole('button', { name: '打开日历' })
  await dockItem.focus()
  await page.keyboard.press('Shift+F10')
  const dockMenu = page.getByRole('menu', { name: '日历 的 Dock 操作' })
  await expect(dockMenu.getByRole('menuitem', { name: '打开', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(dockMenu.getByRole('menuitem', { name: '从 Dock 移除日历' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(dockItem).toBeFocused()

  const workspaceTrigger = page.locator('.home-workspace-trigger')
  await workspaceTrigger.click()
  const workspace = page.getByRole('button', { name: '切换到 主页', exact: true })
  await expect(workspace).toBeFocused()
  const workspaceAction = page.getByRole('button', { name: '主页 的操作' })
  await workspaceAction.click()
  const workspaceMenu = page.getByRole('menu', { name: '主页 的操作' })
  await expect(workspaceMenu.getByRole('menuitem', { name: '重命名' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(workspaceMenu.getByRole('menuitem', { name: '重命名' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(workspaceMenu).toHaveCount(0)
  await expect(workspaceAction).toBeFocused()
  await workspaceAction.click()
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  const workspaceName = page.getByRole('textbox', { name: '工作区名称' })
  await workspaceName.fill('保留')
  await page.mouse.move(0, 0)
  await workspaceName.pressSequentially('名称', { delay: 180 })
  await workspaceName.press('Enter')
  await expect(page.getByRole('button', { name: '切换到 保留名称', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(workspaceTrigger).toBeFocused()
  await page.locator('[data-system="launchpad"]').click()
  await shortcut.focus()
  await page.keyboard.press('Shift+F10')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(menu).toHaveCount(0)
})

test('clean default homepage preserves on-demand search and wheel wrap', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.menu-bar .home-clock')).toBeVisible()
  await openLaunchpad(page)
  await expect(page.locator('.search-area')).toHaveCount(0)
  const dots = page.locator('.page-dot')
  await expect.poll(() => dots.count()).toBeGreaterThan(1)
  await page.locator('.shortcut-grid-viewport').hover()
  await page.mouse.wheel(0, -100)
  await expect(dots.last()).toHaveAttribute('aria-current', 'page')
  await page.mouse.wheel(0, 100)
  await expect(dots.first()).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Control+f')
  await expect(page.getByRole('combobox', { name: '搜索快捷入口名称或网址' })).toBeFocused()
})

test('continuous slide retains visible slots during fast alternating wheel input', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', pageTransitionMs: 300 })))
  await page.goto('/')
  await openLaunchpad(page)
  const viewport = page.locator('.shortcut-grid-viewport')
  await viewport.hover()
  await page.mouse.wheel(0, 100)
  const active = viewport.locator('.shortcut-page[aria-hidden="false"]')
  await expect(active).toHaveAttribute('data-page-index', '1')
  await viewport.evaluate(el => {
    for (const deltaY of [100, -100, 100, -100]) {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true, bubbles: true }))
    }
  })
  await expect(active).toHaveAttribute('data-page-index', '1')
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第2页')
  await expect.poll(() => page.locator('.shortcut-page').count()).toBeLessThanOrEqual(3)
  await expect(page.locator('.shortcut-page[aria-hidden="false"]')).toHaveCount(1)
  await expect.poll(() => page.locator('.shortcut-page[aria-hidden="false"]').evaluate(el => Math.abs(el.getBoundingClientRect().left - el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
})

test('fine wheel input reverses without an extra page and settles the compositor track', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await openLaunchpad(page)
  const grid = page.locator('.shortcut-grid-viewport')
  await grid.hover()
  // Keep the second delta in the same 220ms gesture even when a round trip
  // to the test runner takes longer. Only extend a real, consumed grid event.
  await grid.evaluate(el => {
    window.addEventListener('wheel', event => {
      if (event.defaultPrevented && el.contains(event.target as Node)) {
        event.target!.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true }))
      }
    }, { once: true })
  })
  await page.mouse.wheel(0, 70)
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第2页')
  await page.mouse.wheel(0, -30)
  // Observe past the former idle prediction timeout as well as settling.
  await page.waitForTimeout(250)
  await expect.poll(() => page.locator('.shortcut-page[aria-hidden="false"]').evaluate(el => Math.abs(el.getBoundingClientRect().left - el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第2页')
})

test('clean desktop launcher stays centered with the configured grid and bounded slots', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await openLaunchpad(page)
  const viewport = page.locator('.shortcut-grid-viewport')
  await expect(viewport).toBeVisible()
  const box = (await viewport.boundingBox())!
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(2)
  expect(box.y + box.height / 2).toBeGreaterThan(250)
  expect(box.y + box.height / 2).toBeLessThan(650)
  await expect(page.locator('.shortcut-page[aria-hidden="false"]')).toHaveCount(1)
  expect(await page.locator('.shortcut-page').count()).toBeLessThanOrEqual(3)
})

test('records frame intervals and track coverage during uninterrupted and reversed input', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', pageTransitionMs: 300 })))
  await page.goto('/')
  await openLaunchpad(page)
  await expect(page.locator('.shortcut-grid-viewport')).toBeVisible()
  const stats = await page.evaluate(async () => {
    const grid = document.querySelector<HTMLElement>('.shortcut-grid-viewport')!
    const intervals: number[] = []
    let blank = 0
    const longTasks: number[] = []
    const observer = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => longTasks.push(...list.getEntries().map(entry => entry.duration))) : undefined
    observer?.observe({ type: 'longtask' })
    let maxSlots = 0
    let previous = performance.now()
    let sent = 0
    let lastWheel = 0
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error(`Frame sampling timed out after ${sent}/8 wheel events`)), 10_000)
      // Separate tasks keep the input cadence independent of frame rate and
      // let Vue update the animation state between wheel events.
      function sendWheel() {
        grid.dispatchEvent(new WheelEvent('wheel', { deltaX: sent < 4 ? 55 : -55, bubbles: true, cancelable: true }))
        sent++
        lastWheel = performance.now()
        if (sent < 8) window.setTimeout(sendWheel, 35)
      }
      function frame(now: number) {
        intervals.push(now - previous)
        previous = now
        const viewport = grid.getBoundingClientRect()
        const slots = Array.from(grid.querySelectorAll('.shortcut-page'))
        maxSlots = Math.max(maxSlots, slots.length)
        if (!slots.some(slot => {
          const r = slot.getBoundingClientRect()
          return r.left < viewport.right && r.right > viewport.left && slot.querySelector('.shortcut-cell')
        })) blank++
        if (sent === 0) sendWheel()
        if (sent === 8 && now - lastWheel >= 400) {
          window.clearTimeout(timeout)
          resolve()
        } else {
          requestAnimationFrame(frame)
        }
      }
      requestAnimationFrame(frame)
    })
    longTasks.push(...(observer?.takeRecords().map(entry => entry.duration) ?? []))
    observer?.disconnect()
    const ordered = [...intervals].sort((a,b) => a-b)
    return { intervals, blank, maxSlots, sent, longTasks, p95: ordered[Math.floor((ordered.length - 1) * .95)], maxFrame: ordered.at(-1) }
  })
  await testInfo.attach('frame-diagnostics', { body: JSON.stringify(stats), contentType: 'application/json' })
  console.log('Launcher frame diagnostics:', JSON.stringify({ p95: stats.p95, maxFrame: stats.maxFrame, longTasks: stats.longTasks, blank: stats.blank, maxSlots: stats.maxSlots }))
  expect(stats.sent).toBe(8)
  expect(stats.blank).toBe(0)
  expect(stats.maxSlots).toBeLessThanOrEqual(3)
})

test('Dock keyboard reorder preserves focus and persisted order with bounded magnification', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['weather','notes'], dockMagnification: true })))
  await page.goto('/')
  const dock = page.getByRole('navigation', { name: '常驻 Dock' })
  const first = dock.locator('[data-dock-item-id="weather"]')
  await first.focus()
  await first.press('Shift+ArrowRight')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').dockItemIds)).toEqual(['notes','weather'])
  await expect(first).toBeFocused()
  await first.hover()
  await expect.poll(() => dock.evaluate(el => Number((el as HTMLElement).style.getPropertyValue('--dock-lift')))).toBeGreaterThan(1)
})


for (const [width, height, touch] of [
  [1440, 900, false], [1280, 720, false], [390, 844, true], [844, 390, true], [768, 1024, true],
] as const) {
  test.describe(`Dock at ${width}×${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch })
    for (const themeMode of ['light', 'dark']) {
      test(`system entries, dividers and minimized tools in ${themeMode}`, async ({ page }, info) => {
        await page.addInitScript(themeMode => {
          const count = Number(new URLSearchParams(location.search).get('pins'))
          const pins = Array.from({ length: count }, (_, i) => ({
            id: 'dock-' + i, title: '入口' + (i + 1), url: 'https://example.com/' + i, mark: String(i + 1),
            color: ['#4372bf', '#42916f', '#9b5bb6', '#d17330'][i % 4],
          }))
          localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(pins))
          localStorage.setItem('inftab.preferences.v1', JSON.stringify({
            themeMode, dockItemIds: pins.map(p => p.id), dockAutoHide: matchMedia('(pointer: coarse)').matches,
          }))
          sessionStorage.setItem('inftab.window-session.v1', JSON.stringify({
            windows: count ? ['notes', 'todos'].map(panelId => ({ panelId, minimized: true })) : [],
          }))
        }, themeMode)
        const dock = page.locator('.home-dock')
        for (const pins of [0, 4, 24]) {
          await page.goto('/?pins=' + pins)
          await expect(dock.locator('[data-system]')).toHaveCount(2)
          await expect(dock.locator('[data-dock-item-id]')).toHaveCount(pins)
          await expect(dock.locator('[data-window] [data-state=minimized]')).toHaveCount(pins ? 2 : 0)
          await expect(dock.locator('.dock-divider')).toHaveCount(pins ? 2 : 0)
          await expect(dock.locator('[data-system]').first()).toBeInViewport()
          await page.screenshot({ path: info.outputPath(`dock-${pins}.png`), animations: 'disabled' })
          if (pins) {
            const last = dock.locator('[data-window]').last()
            await last.scrollIntoViewIfNeeded()
            await expect(last).toBeInViewport()
            await page.screenshot({ path: info.outputPath(`dock-${pins}-windows.png`), animations: 'disabled' })
          }
        }
      })
    }
    if (touch) test('swipe up on a pin opens Launchpad without launching the tool', async ({ page, context, browserName }) => {
      test.skip(browserName !== 'chromium', 'Touch input through CDP')
      await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({
        dockAutoHide: true, dockMagnification: true, dockItemIds: ['todos'],
      })))
      await page.goto('/')
      const pin = page.locator('[data-dock-item-id=todos]')
      await expect(pin).toBeInViewport()
      const box = (await pin.boundingBox())!
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      const session = await context.newCDPSession(page)
      try {
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
        for (const dy of [24, 56, 90]) {
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - dy }] })
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await expect(page.locator('.launchpad')).toBeVisible()
        await expect(page.locator('.tool-window,.dock-remove-hint')).toHaveCount(0)
        await expect(pin).toBeInViewport()
      } finally { await session.detach() }
    })
  })
}

test('an overflowing Dock remeasures the slot under a stationary mouse after scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    const pins = Array.from({ length: 24 }, (_, i) => ({ id: 'pin-' + i, title: '入口' + i, url: 'https://example.com/' + i, mark: String(i), color: '#4176e8' }))
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(pins))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({
      dockItemIds: pins.map(item => item.id), dockMagnification: true, dockFollowLauncherSize: false, dockIconSize: 54, dockIconGap: 16,
    }))
  })
  await page.goto('/')
  const track = page.locator('.home-dock-track')
  const entries = track.locator('.home-dock-entry')
  await expect(entries).toHaveCount(26)
  const current = entries.nth(8), next = entries.nth(13)
  const box = (await current.boundingBox())!
  const scale = (index: number) => entries.nth(index).evaluate(el => Number(getComputedStyle(el).getPropertyValue('--dock-scale')))
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(() => scale(8)).toBeCloseTo(1.65, 2)
  const shift = (await next.boundingBox())!.x - box.x
  await track.evaluate((el, px) => { el.scrollLeft += px }, shift)
  await expect.poll(() => scale(13)).toBeCloseTo(1.65, 2)
  await expect.poll(() => scale(8)).toBe(1)
  expect((await next.boundingBox())!.x).toBeCloseTo(box.x, 0)
  await page.mouse.move(100, 100)
  await expect(page.locator('.home-dock')).not.toHaveClass(/is-magnifying/)
})

test('auto-hide keeps the bottom edge live and waits for hover, focus and the Dock menu to leave', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockAutoHide: true, dockItemIds: ['calendar'] })))
  await page.goto('/')
  const dock = page.locator('.home-dock')
  const pin = dock.locator('[data-dock-item-id=calendar]')
  await expect(pin).not.toBeInViewport()
  await page.mouse.move(640, 719)
  await expect(dock).toHaveCSS('transition-delay', '0.06s')
  await expect(pin).toBeInViewport({ ratio: 1 })
  await page.mouse.move(300, 200)
  await expect(dock).toHaveCSS('transition-delay', '0.26s')
  await expect(pin).toBeInViewport({ ratio: 1 })
  await expect(pin).not.toBeInViewport()
  await pin.focus()
  await expect(pin).toBeInViewport({ ratio: 1 })
  await pin.press('Shift+F10')
  const menu = page.locator('.dock-context-menu')
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await expect(dock).toHaveClass(/dock-menu-open/)
  await expect(pin).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(pin).toBeFocused()
  await page.locator('.skip-link').focus()
  await expect(pin).not.toBeInViewport()
})

test('Dock spring retargets across icons and settles without leaving enlarged styles', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['weather','notes','calendar','calculator'], dockMagnification: true })))
  await page.goto('/')
  await openLaunchpad(page)
  const dock = page.locator('.home-dock')
  const slots = dock.locator('.home-dock-entry')
  // Use stable slot centers; an animating icon can move under the mouse while
  // Playwright waits for actionability. Still verify the actual DOM hit target.
  async function pointAt(index: number) {
    const slot = slots.nth(index)
    await expect(slot).toBeVisible()
    const bounds = (await slot.boundingBox())!
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2
    expect(await dock.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), { x, y })).toBe(true)
    await page.mouse.move(x, y)
  }
  await pointAt(0)
  await expect.poll(() => slots.first().evaluate(el => Number((el as HTMLElement).style.getPropertyValue('--dock-scale')))).toBeGreaterThan(1.1)
  await pointAt(await slots.count() - 1)
  await expect.poll(() => slots.last().evaluate(el => Number((el as HTMLElement).style.getPropertyValue('--dock-scale')))).toBeGreaterThan(1.1)
  await expect.poll(() => dock.evaluate(el => {
    const b = el.getBoundingClientRect()
    return Array.from(el.querySelectorAll('.home-dock-icon')).every(icon => { const r = icon.getBoundingClientRect(); return r.left >= b.left - 1 && r.right <= b.right + 1 })
  })).toBe(true)
  const grid = page.locator('.shortcut-grid-viewport')
  // The six-column Launchpad settles after its entrance animation.
  await expect.poll(async () => (await grid.boundingBox())?.width).toBeCloseTo(6 * (72 + 18 + 98), 0)
  const gridBounds = (await grid.boundingBox())!
  expect(Math.abs(gridBounds.x + gridBounds.width / 2 - 720)).toBeLessThan(2)
  await testInfo.attach('launcher-dock-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  await page.mouse.move(720, 130)
  await expect(dock).not.toHaveClass(/is-magnifying/)
  await expect.poll(() => slots.last().evaluate(el => (el as HTMLElement).style.getPropertyValue('--dock-scale'))).toBe('')
})

test('launcher sustained input retains bounded DOM and reports heap and compositor layers', async ({ page, context }, testInfo) => {
  test.setTimeout(90000)
  // Keep the same two-column desktop track and all 9 × 80 real frames.
  // Limit unrelated wallpaper and backdrop rasterization on software renderers.
  await page.setViewportSize({ width: 840, height: 540 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', dockItemIds: ['weather','notes'], dockMagnification: true })))
  await page.goto('/')
  await openLaunchpad(page)
  const grid = page.locator('.shortcut-grid-viewport')
  await expect(grid).toBeVisible()
  await expect(grid).toHaveCSS('--grid-columns', '2')
  const cdp = await context.newCDPSession(page)
  let maxLayers = 0, layerSamples = 0, currentLayers = 0
  cdp.on('LayerTree.layerTreeDidChange', event => {
    if (event.layers) { layerSamples++; currentLayers = event.layers.length; maxLayers = Math.max(maxLayers, currentLayers) }
  })
  try {
    await cdp.send('LayerTree.enable')
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.collectGarbage')
    async function exercise() {
      const stats = await grid.evaluate(async el => {
      let maxSlots = 0, blank = 0
      const visited = new Set<string>()
      const intervals: number[] = [], longTasks: number[] = []
      const observer = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => longTasks.push(...list.getEntries().map(entry => entry.duration))) : undefined
      observer?.observe({ type: 'longtask' })
      let previous = performance.now()
      for (let i = 0; i < 80; i++) {
        await new Promise<void>(resolve => requestAnimationFrame(now => {
          intervals.push(now - previous); previous = now
          const bounds = el.getBoundingClientRect()
          const slots = [...el.querySelectorAll('.shortcut-page')]
          visited.add(el.querySelector('.shortcut-page[aria-hidden="false"]')!.getAttribute('data-page-index')!)
          maxSlots = Math.max(maxSlots, slots.length)
          if (!slots.some(slot => { const r = slot.getBoundingClientRect(); return r.left < bounds.right && r.right > bounds.left && slot.querySelector('.shortcut-cell') })) blank++
          el.dispatchEvent(new WheelEvent('wheel', { deltaX: i % 8 < 4 ? 100 : -100, bubbles: true, cancelable: true }))
          resolve()
        }))
      }
      const sorted = [...intervals].sort((a,b) => a-b)
      longTasks.push(...(observer?.takeRecords().map(entry => entry.duration) ?? []))
      observer?.disconnect()
      return { frames: intervals.length, pages: visited.size, p95: sorted[Math.floor((sorted.length-1)*.95)], maxFrame: sorted.at(-1), maxSlots, blank, slowFrames: intervals.filter(ms => ms > 25).length, longTasks }
    })
      expect(stats.pages).toBeGreaterThan(1)
      await expect(page.locator('.shortcut-page[aria-hidden="false"]')).toHaveCount(1)
      await expect.poll(() => page.locator('.shortcut-page[aria-hidden="false"]').evaluate(el => Math.abs(el.getBoundingClientRect().left - el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
      await cdp.send('HeapProfiler.collectGarbage')
      return { ...stats, heap: (await cdp.send('Runtime.getHeapUsage')).usedSize }
    }
    // First burst warms up the lazy chunks and JIT. Compare subsequent bursts.
    const warm = await exercise()
    const idleBefore = currentLayers
    const cpuBefore = await cdp.send('Performance.getMetrics')
    const rounds = []
    for (let i = 0; i < 8; i++) rounds.push(await exercise())
    const cpuAfter = await cdp.send('Performance.getMetrics')
    const cpu = Object.fromEntries(cpuAfter.metrics.filter(m => /^(TaskDuration|ScriptDuration|LayoutDuration|RecalcStyleDuration)$/.test(m.name)).map(m => [m.name, m.value - (cpuBefore.metrics.find(x => x.name === m.name)?.value ?? 0)]))
    const stats = { frames: rounds.reduce((sum, r) => sum + r.frames, 0), maxSlots: Math.max(...rounds.map(r => r.maxSlots)), blank: rounds.reduce((sum, r) => sum + r.blank, 0) }
    const result = { ...stats, maxLayers, layerSamples, idleBefore, idleAfter: currentLayers, cpu, warmHeap: warm.heap, rounds, heapDelta: rounds.at(-1)!.heap - warm.heap }
    await testInfo.attach('launcher-stress-diagnostics', { body: JSON.stringify(result), contentType: 'application/json' })
    console.log('Launcher stress diagnostics:', JSON.stringify(result))
    expect(stats.frames).toBe(640)
    expect(stats.maxSlots).toBeLessThanOrEqual(3)
    expect(stats.blank).toBe(0)
  } finally {
    await cdp.send('Performance.disable')
    await cdp.send('LayerTree.disable')
    await cdp.detach()
  }
})

test('Dock repeated keyboard reorders settle and preserve focus after interruptions', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['weather','notes','calendar'], dockMagnification: true })))
  await page.goto('/')
  const dock = page.locator('.home-dock')
  const item = dock.locator('[data-dock-item-id="weather"]')
  await item.focus()
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(i % 2 ? 'Shift+ArrowLeft' : 'Shift+ArrowRight')
    await expect(item).toBeFocused()
    await expect.poll(() => dock.locator('[data-dock-item-id]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.dockItemId))).toEqual(i % 2 ? ['weather','notes','calendar'] : ['notes','weather','calendar'])
  }
  await expect.poll(() => dock.locator('.home-dock-entry').evaluateAll(els => els.every(el => !(el as HTMLElement).style.transform))).toBe(true)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').dockItemIds)).toEqual(['weather','notes','calendar'])
  await testInfo.attach('launcher-dock-settled', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const mode of ['light', 'dark'] as const) test(`launcher controls remain visible on a ${mode} wallpaper fixture`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(themeMode => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ themeMode, dockItemIds: ['weather','notes','calendar','calculator'] })), mode)
  await page.goto('/')
  await openLaunchpad(page)
  const home = page.locator('.home')
  await expect(home).toBeVisible()
  await expect(page.locator('.home-dock')).toBeVisible()
  // Controlled backgrounds are explicitly test fixtures, not a changed wallpaper preference.
  await home.evaluate((el, mode) => (el as HTMLElement).style.backgroundImage = mode === 'light' ? 'linear-gradient(140deg,#e9e8e3,#b6c1bc)' : 'linear-gradient(140deg,#101820,#283a39)', mode)
  const tools = page.locator('.menu-bar')
  const workspace = page.locator('.home-workspace-trigger')
  await expect(tools).toBeVisible()
  await expect(workspace).toBeVisible()
  const search = tools.getByRole('button', { name: '打开 Spotlight' })
  await workspace.press('Tab')
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('outline-style', 'solid')
  const label = page.locator('.shortcut-page[aria-hidden="false"] .shortcut-name').first()
  await expect(label).toBeVisible()
  await testInfo.attach(`launcher-${mode}-wallpaper`, { body: await page.screenshot(), contentType: 'image/png' })
})

test('launcher moves the outgoing page continuously and stays still for partial wheel input', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Use a longer configurable slide to resolve the intermediate positions
  // even on low-refresh software renderers. Exercise normal speed in the burst test.
  const duration = 1200
  await page.setViewportSize({ width: 840, height: 540 })
  await page.addInitScript(pageTransitionMs => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', pageTransitionMs })), duration)
  await page.goto('/')
  await openLaunchpad(page)
  const grid = page.locator('.shortcut-grid-viewport')
  const active = () => grid.locator('.shortcut-page[aria-hidden="false"]')
  const align = () => expect.poll(() => active().evaluate(el => Math.abs(el.getBoundingClientRect().left - el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
  await align()
  await grid.hover()
  const start = await active().boundingBox()
  await page.mouse.wheel(0, 30)
  await page.waitForTimeout(300)
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第1页')
  expect((await active().boundingBox())!.x).toBeCloseTo(start!.x, 1)
  // Capture the outgoing page position before the input, through actual rAF
  // samples until the outgoing page has crossed the viewport.
  await grid.evaluate((el, duration) => {
    const first = el.querySelector<HTMLElement>('.shortcut-page[aria-hidden="false"]')!
    const samples: { t: number; x: number; width: number }[] = []
    const state = { samples, done: false }
    ;(el as HTMLElement & { motion?: typeof state }).motion = state
    // Start on delivery, before the wheel bubbles up to Launchpad. Driver
    // latency before the event is not part of the page's trajectory.
    el.addEventListener('wheel', () => {
      const began = performance.now()
      function frame(t: number) {
        const r = first.getBoundingClientRect()
        samples.push({ t, x: (r.left - el.getBoundingClientRect().left) / r.width, width: r.width })
        if (t - began < duration + 330) requestAnimationFrame(frame)
        else state.done = true
      }
      frame(began)
    }, { once: true })
  }, duration)
  await page.mouse.wheel(0, 100)
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第2页')
  await expect.poll(() => grid.evaluate(el => (el as HTMLElement & { motion?: { done: boolean } }).motion?.done)).toBe(true)
  const samples = await grid.evaluate(el => (el as HTMLElement & { motion: { samples: { t: number; x: number; width: number }[] } }).motion.samples)
  await testInfo.attach('launcher-wheel-trajectory', { body: JSON.stringify(samples), contentType: 'application/json' })
  const during = samples.filter(s => s.x < -.05 && s.x > -.95)
  const intervals = samples.slice(1).map((sample,i) => sample.t - samples[i]!.t).sort((a,b) => a-b)
  console.log('Launcher trajectory', JSON.stringify({ total: samples.length, intermediate: during.length, p95Ms: intervals[Math.floor((intervals.length-1)*.95)], maxMs: intervals.at(-1), start: samples[0]?.x, end: samples.at(-1)?.x }))
  expect(samples.every(sample => sample.width > 0)).toBe(true)
  expect(samples[0]!.x).toBeCloseTo(0, 2)
  expect(samples.at(-1)!.x).toBeCloseTo(-1, 2)
  expect(during.length).toBeGreaterThanOrEqual(3)
  for (let i=1; i<during.length; i++) expect(during[i]!.x-during[i-1]!.x).toBeLessThanOrEqual(.02)
  await align()
  await page.mouse.wheel(0, -100)
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第1页')
  await align()
})

test('touch in a grid gap follows the finger and commits exactly one page on release', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })
  try {
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', pageTransitionMs: 320 })))
    await page.goto('/')
    await openLaunchpad(page)
    const slider = page.locator('.shortcut-grid-viewport')
    const active = slider.locator('.shortcut-page[aria-hidden="false"]')
    await expect(active).toHaveAttribute('data-page-index', '0')
    const rect = (await slider.boundingBox())!
    // Find the actual gap between cells, because icon drag handles own their touch gestures.
    const gap = await slider.evaluate(el => {
      const cells = el.querySelectorAll('.shortcut-page[aria-hidden="false"] .shortcut-cell')
      const a = cells[0]!.getBoundingClientRect(), b = cells[1]!.getBoundingClientRect()
      return { x: (a.right+b.left)/2, y: a.top+10 }
    })
    const cdp = await context.newCDPSession(page)
    try {
      await cdp.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{ x:gap.x, y:gap.y }] })
      for(let i=1;i<=6;i++) {
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:gap.x-i*rect.width*.055,y:gap.y}]})
        await page.waitForTimeout(16)
      }
      await expect(active).toHaveAttribute('data-page-index', '0')
      await expect.poll(async () => (await active.boundingBox())!.x).toBeLessThan(rect.x - rect.width * .2)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label','第2页')
      await expect(active).toHaveAttribute('data-page-index', '1')
      await expect.poll(() => page.locator('.shortcut-page[aria-hidden="false"]').evaluate(el=>Math.abs(el.getBoundingClientRect().left-el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
      expect(await page.locator('.shortcut-page').count()).toBeLessThanOrEqual(3)
      await testInfo.attach('launcher-touch-page', {body: await page.screenshot(),contentType:'image/png'})
    } finally { await cdp.detach() }
  } finally { await context.close() }
})

test('first-row hover and keyboard focus are not clipped by the launcher viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', pageTransitionMs: 320 })))
  await page.goto('/')
  await openLaunchpad(page)
  const viewport = page.locator('.shortcut-grid-viewport')
  const button = viewport.locator('.shortcut-page[aria-hidden="false"] .shortcut-open').first()
  const icon = button.locator('.shortcut-icon')
  const measure = () => icon.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const bounds = el.closest('.shortcut-grid-viewport')!.getBoundingClientRect()
    const x = rect.left + rect.width / 2, y = rect.top + 1
    const hit = document.elementFromPoint(x, y)
    return { lift: bounds.top - rect.top, visible: !!hit && el.contains(hit) }
  })
  await button.hover()
  await expect.poll(async () => (await measure()).lift).toBeGreaterThan(4)
  await expect.poll(async () => (await measure()).visible).toBe(true)
  await testInfo.attach('launcher-first-row-hover', { body: await page.screenshot(), contentType: 'image/png' })
  await page.mouse.move(10, 10)
  await page.keyboard.press('Tab')
  await button.focus()
  await expect(button).toBeFocused()
  await expect.poll(async () => (await measure()).lift).toBeGreaterThan(1)
  await expect.poll(async () => (await measure()).visible).toBe(true)
  // Outer clip still masks the adjacent pages horizontally.
  const clip = await viewport.evaluate(el => getComputedStyle(el).clipPath)
  expect(clip).toBe('inset(-25px 0px)')
  await viewport.hover()
  await page.mouse.wheel(0, 100)
  await expect(page.locator('.page-dot[aria-current="page"]')).toHaveAttribute('aria-label', '第2页')
  await expect.poll(() => viewport.locator('.shortcut-page[aria-hidden="false"]').evaluate(el => Math.abs(el.getBoundingClientRect().left - el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
})

test.describe('touch launcher with 500 shortcuts', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('wraps from a sparse final page and accepts a long press into the Dock', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Uses CDP touch input')
    await page.addInitScript(() => {
      localStorage.setItem('inftab.preferences.v1', JSON.stringify({
        // Eight visible tools plus 500 sites occupy 169 full pages and one last cell.
        columns: 3, rows: 1, hiddenLauncherIds: ['countdowns','habits','history'], pageTransitionEffect: 'slide', dockItemIds: ['notes'], dockMagnification: false,
      }))
      localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: 500 }, (_, i) => ({
        id: 'grid-' + i, title: 'Site ' + i, url: 'https://example.com/' + i, color: '#467d68', mark: 'S',
      }))))
    })
    await page.goto('/')
    await openLaunchpad(page)
    const grid = page.locator('.shortcut-grid-viewport')
    const active = grid.locator('.shortcut-page[aria-hidden="false"]')
    await page.locator('.page-dot').last().click()
    await expect(active.locator('.shortcut-cell')).toHaveCount(1)
    await expect(active.locator('[data-item-id="grid-499"]')).toBeVisible()
    await active.locator('.shortcut-open').focus()
    await page.keyboard.press('ArrowRight')
    await expect(active).toHaveAttribute('data-page-index', '0')
    await expect(grid.locator('.shortcut-page')).toHaveCount(3)
    await expect(grid.locator('.shortcut-page[inert]')).toHaveCount(2)
    const source = active.locator('[data-item-id="weather"] .shortcut-open')
    await expect(source).toBeFocused()
    const point = (el: Element) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }
    const start = await source.evaluate(point)
    // Drop unambiguously before Notes, away from the insertion midpoint.
    const target = await page.locator('[data-dock-item-id="notes"]').evaluate(el => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 4, y: rect.top + rect.height / 2 }
    })
    const cdp = await context.newCDPSession(page)
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
      await expect(page.locator('.shortcut-drag-ghost')).toBeVisible()
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [target] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect(page.locator('.shortcut-drag-ghost')).toHaveCount(0)
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').dockItemIds))
        .toEqual(['weather', 'notes'])
      await expect(active).toHaveAttribute('data-page-index', '0')
    } finally { await cdp.detach() }
  })
})
