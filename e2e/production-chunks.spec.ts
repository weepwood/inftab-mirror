import { expect, test, type Page } from '@playwright/test'

const pageErrorsByPage = new WeakMap<Page, string[]>()

async function menuAction(page: Page, name: string, action: string) {
  await page.locator('.menu-bar').getByRole('button', { name, exact: true }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

test.beforeEach(async ({ page }) => {
  const pageErrors: string[] = []
  pageErrorsByPage.set(page, pageErrors)
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
})

test.afterEach(async ({ page }) => {
  expect(pageErrorsByPage.get(page) ?? []).toEqual([])
})

test('quick translation recovers a cached production chunk failure and opens the encoded query', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true })))
  await page.reload()
  let translationChunkAttempts = 0
  let failTranslationChunk = true
  await page.route('**/assets/translation-*.js', async (route) => {
    translationChunkAttempts += 1
    if (failTranslationChunk) return route.fulfill({ status: 503, body: 'temporary failure' })
    await route.continue()
  })
  await page.route('https://translate.google.com/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<title>Translation test</title>',
  }))
  await page.getByRole('searchbox', { name: '输入并搜索' }).fill('hello & 世界')
  await page.getByRole('button', { name: '翻译成简体中文' }).click()

  await expect(page.getByRole('status').filter({ hasText: '翻译工具暂时无法加载' })).toBeVisible()
  // A document reload clears the browser's failed native import() cache.
  failTranslationChunk = false
  const failedTranslationRequests = translationChunkAttempts
  await page.getByRole('button', { name: '重新加载页面', exact: true }).click()
  await page.getByRole('searchbox', { name: '输入并搜索' }).fill('hello & 世界')
  await page.getByRole('button', { name: '翻译成简体中文' }).click()

  await expect(page).toHaveURL(/translate\.google\.com\/\?sl=auto&tl=zh-CN&text=hello%20%26%20%E4%B8%96%E7%95%8C&op=translate/)
  await expect(page).toHaveTitle('Translation test')
  expect(translationChunkAttempts).toBe(failedTranslationRequests + 1)
})

test('quick translation keeps the query that was submitted while its chunk loads', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true })))
  await page.reload()
  let releaseChunk!: () => void
  let chunkRequested!: () => void
  const chunkRequest = new Promise<void>((resolve) => { chunkRequested = resolve })
  const chunkGate = new Promise<void>((resolve) => { releaseChunk = resolve })
  await page.route('**/assets/translation-*.js', async (route) => {
    chunkRequested()
    await chunkGate
    await route.continue()
  })
  await page.route('https://translate.google.com/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<title>Translation test</title>',
  }))
  const search = page.getByRole('searchbox', { name: '输入并搜索' })
  await search.fill('first query')
  await page.getByRole('button', { name: '翻译成简体中文' }).click()
  await chunkRequest
  await search.fill('second query')
  releaseChunk()

  await expect(page).toHaveURL(/translate\.google\.com\/\?sl=auto&tl=zh-CN&text=first%20query&op=translate/)
})

test('quick translation reports an exhausted production chunk without an unhandled page error', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true })))
  await page.reload()
  await page.route('**/assets/translation-*.js', (route) => route.fulfill({ status: 503, body: 'offline' }))
  await page.getByRole('searchbox', { name: '输入并搜索' }).fill('hello')
  await page.getByRole('button', { name: '翻译成简体中文' }).click()

  await expect(page.getByRole('status').filter({ hasText: '翻译工具暂时无法加载' })).toBeVisible()
})

test('loads the ToolWindow plugin registry only after a tool is opened', async ({ page }) => {
  const registryRequests: string[] = []
  page.on('request', (request) => {
    if (/\/assets\/tool-window-[^/]+\.js(?:\?|$)/.test(request.url())) registryRequests.push(request.url())
  })
  await expect(page.locator('main.home')).toBeVisible()
  expect(registryRequests).toEqual([])

  await menuAction(page, 'Inftab', '系统设置')
  await expect(page.getByRole('dialog', { name: '系统设置' })).toBeVisible()
  expect(registryRequests).toHaveLength(1)
})

test('the switcher and App Exposé reuse the Finder chunk and keep settings lazy', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => {
    const group = /\/assets\/(window-manager|tool-window|settings-tools|local-tools|launchpad|spotlight)-[^/]+\.js$/
      .exec(new URL(request.url()).pathname)?.[1]
    if (group) requests.push(group)
  })
  const menu = page.locator('[data-menu="窗口"]')
  await menu.click()
  await expect(page.getByRole('menu', { name: '窗口菜单' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /切换应用/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(requests).toEqual([])

  await page.getByRole('button', { name: 'Finder', exact: true }).click()
  const search = page.locator('.finder.active').getByLabel('搜索 Finder')
  await search.fill('留在当前窗口')
  await menuAction(page, 'Inftab', '隐藏 Finder')
  await expect(page.locator('.finder')).toBeHidden()
  await menuAction(page, '窗口', '切换应用')
  const switcher = page.getByRole('dialog', { name: '应用切换器' })
  await expect(switcher.getByRole('button', { name: /Finder.*已隐藏/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(search).toHaveValue('留在当前窗口')
  await menuAction(page, '窗口', '显示 Finder 的全部窗口')
  await expect(page.locator('.mission-window-card.is-active')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  expect(requests).toEqual(['window-manager'])

  await menuAction(page, 'Inftab', 'Finder 快捷键')
  await expect(page.locator('[data-group=keyboard]')).toContainText('App Exposé')
  expect(requests.sort()).toEqual(['settings-tools', 'tool-window', 'window-manager'])
})

test('daily backups leave settings and recovery lazy until the user opens settings', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => {
    const asset = /\/assets\/(backup-history|settings-tools|workspace-recovery)-[\w-]+\.(js|css)$/.exec(new URL(request.url()).pathname)
    if (asset) requests.push(`${asset[1]}.${asset[2]}`)
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  // Wait past the idle timer without creating an empty database ahead of the app.
  await expect.poll(() => requests).toContain('backup-history.js')
  await page.waitForFunction(async () => (await indexedDB.databases()).some(db => db.name === 'inftab-backup-history'))
  expect(requests).toEqual(['backup-history.js'])

  await menuAction(page, 'Inftab', '系统设置')
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await panel.getByRole('button', { name: '数据管理', exact: true }).click()
  await panel.getByRole('button', { name: '打开数据管理' }).click()
  const daily = panel.locator('.manager-history').filter({ hasText: '自动' })
  await expect(daily).toHaveCount(1)
  await daily.getByRole('button', { name: '预览' }).click()
  await expect(panel.locator('.manager-preview')).toContainText('恢复点：')
  expect(requests.sort()).toEqual(['backup-history.js', 'settings-tools.css', 'settings-tools.js', 'workspace-recovery.js'])
})

test('offline tools share a lazy chunk without adding homepage requests', async ({ page }) => {
  const toolRequests: string[] = []
  page.on('request', (request) => {
    if (/\/assets\/local-tools-[^/]+\.js(?:\?|$)/.test(request.url())) toolRequests.push(request.url())
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  expect(toolRequests).toEqual([])

  for (const [title, content] of [
    ['待办事项', '.todo-content'], ['笔记', '.notes-layout'],
    ['日历', '.calendar-content'], ['纪念日', '.countdown-content'],
    ['计算器', '.calculator-content'], ['专注计时', '.focus-timer-content'],
  ] as const) {
    await menuAction(page, '显示', '查找快捷入口')
    await page.getByRole('combobox', { name: '搜索快捷入口名称或网址' }).fill(title)
    await page.getByRole('option', { name: title, exact: true }).click()
    const panel = page.getByRole('dialog', { name: title === '纪念日' ? '纪念日与倒计时' : title, exact: true })
    // The header can render before the async component starts loading.
    await expect(panel.locator(content)).toBeVisible()
    await expect.poll(() => toolRequests.length).toBe(1)
    await panel.getByRole('button', { name: '关闭窗口', exact: true }).click()
  }
})

test('recovers a cached production homepage widget chunk failure after reloading', async ({ page }) => {
  let chunkRequests = 0
  let failWidgetChunk = true
  await page.route(/\/HomeWidgetShelf-[^/]+\.js(?:\?.*)?$/, async (route) => {
    chunkRequests += 1
    if (failWidgetChunk) await route.abort('failed')
    else await route.continue()
  })
  await page.evaluate(() => {
    const key = 'inftab.preferences.v1'
    const preferences = JSON.parse(localStorage.getItem(key) ?? '{}')
    localStorage.setItem(key, JSON.stringify({ ...preferences, homeWidgetIds: ['todo-summary'] }))
  })
  await page.reload()

  await expect(page.getByRole('alert').filter({ hasText: '首页组件暂时无法加载' })).toBeVisible()
  failWidgetChunk = false
  const failedWidgetRequests = chunkRequests
  await page.getByRole('button', { name: '重新加载页面', exact: true }).click()
  await expect(page.locator('[data-widget-id="todo-summary"]')).toBeVisible()
  expect(chunkRequests).toBeGreaterThan(failedWidgetRequests)
})

test('the desktop and each search surface defer all local tools until explicitly opened', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('inftab.notes.v1', JSON.stringify([
    { id: 'hit', title: '本地记录', body: '前'.repeat(100) + '命中 Draft' + '后'.repeat(100), updatedAt: 1 },
  ])))
  const groups: string[] = []
  const external: string[] = []
  const origin = new URL(page.url()).origin
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.origin !== origin) external.push(url.href)
    const group = /\/assets\/(spotlight|launchpad|tool-window|local-tools|settings-tools|browser-tools)-[^/]+\.js$/.exec(url.pathname)?.[1]
    if (group) groups.push(group)
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  await expect(page.locator('.home-dock')).toBeVisible()
  expect(groups).toEqual([])
  await page.getByRole('button', { name: '打开 Spotlight', exact: true }).click()
  const search = page.getByRole('combobox', { name: 'Spotlight 搜索' })
  await search.fill('命中 ＤＲＡＦＴ')
  await expect(page.locator('.spotlight-preview')).toContainText('命中 Draft')
  await search.fill('2*(123+456)')
  await search.press('Enter')
  await expect(search).toBeFocused()
  await search.fill('calculator')
  await expect(page.getByRole('option', { name: '计算器', selected: true })).toBeVisible()
  expect(groups).toEqual(['spotlight'])
  await search.press('Escape')
  await page.getByRole('button', { name: 'Launchpad', exact: true }).click()
  const filter = page.getByRole('searchbox', { name: '搜索 Launchpad' })
  await filter.fill('calculator')
  await expect(page.locator('.launchpad [aria-current=true]')).toHaveAccessibleName('打开计算器')
  expect(groups).toEqual(['spotlight', 'launchpad'])
  expect(external).toEqual([])
  await filter.press('Enter')
  await expect(page.locator('.calculator-content')).toBeVisible()
  expect(groups.sort()).toEqual(['launchpad', 'local-tools', 'spotlight', 'tool-window'])
})

test('Spotlight stays lazy and locks the desktop before the search input is ready', async ({ page }) => {
  const searchRequests: string[] = []
  page.on('request', (request) => {
    if (/\/assets\/spotlight-[^/]+\.js(?:\?|$)/.test(request.url())) searchRequests.push(request.url())
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  expect(searchRequests).toEqual([])

  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/assets/spotlight-*.js', async (route) => {
    await gate
    await route.continue()
  })
  try {
    await menuAction(page, '显示', '查找快捷入口')
    const dialog = page.getByRole('dialog', { name: 'Spotlight' })
    await expect(dialog.getByRole('status')).toContainText('正在加载Spotlight')
    await expect(dialog.getByRole('combobox')).toHaveCount(0)
    await expect(page.locator('.desktop-layer')).toHaveAttribute('inert', '')
    release()
    const input = dialog.getByRole('combobox', { name: '搜索快捷入口名称或网址' })
    await expect(input).toBeFocused()
    await input.fill('计算器')
    await expect(page.getByRole('option', { name: '计算器', exact: true })).toBeVisible()
    await input.press('Enter')
    await expect(page.getByRole('dialog', { name: '计算器', exact: true }).locator('.calculator-content')).toBeVisible()
    expect(searchRequests).toHaveLength(1)
  } finally { release() }
})

for (const showSearchBar of [false, true]) test(`launcher search can leave a failed chunk and recover after a document reload (persistent search: ${showSearchBar})`, async ({ page }) => {
  await page.evaluate(showSearchBar => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar })), showSearchBar)
  await page.reload()
  let fail = true
  await page.route('**/assets/spotlight-*.js', async (route) => {
    if (fail) await route.fulfill({ status: 503, body: 'offline' })
    else await route.continue()
  })
  await menuAction(page, '显示', '查找快捷入口')
  const spotlight = page.getByRole('dialog', { name: 'Spotlight' })
  await expect(spotlight.getByRole('alert')).toContainText('Spotlight暂时无法加载')
  await expect(spotlight.getByRole('combobox')).toHaveCount(0)
  await spotlight.getByRole('button', { name: '关闭 Spotlight' }).click()
  await expect(spotlight).toHaveCount(0)
  await expect(page.locator('.search-area')).toHaveCount(showSearchBar ? 1 : 0)
  await expect(page.locator('[data-menu="显示"]')).toBeFocused()
  await expect(page.locator('.desktop-layer')).not.toHaveAttribute('inert', '')
  fail = false
  await page.reload()
  await menuAction(page, '显示', '查找快捷入口')
  await page.getByRole('combobox', { name: '搜索快捷入口名称或网址' }).fill('计算器')
  await expect(page.getByRole('option', { name: '计算器', exact: true })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: '计算器', exact: true }).locator('.calculator-content')).toBeVisible()
})

test('widget and browser-tool groups download only on demand without mounting sibling views', async ({ page }) => {
  const groups: string[] = []
  page.on('request', (request) => {
    const group = /\/assets\/(local-widgets|browser-widgets|browser-tools)-[^/]+\.js(?:\?|$)/.exec(request.url())?.[1]
    if (group) groups.push(group)
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  expect(groups).toEqual([])
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
    const key = 'inftab.preferences.v1'
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), homeWidgetIds: ['todo-summary'] }))
  })
  await page.reload()
  await expect(page.getByRole('textbox', { name: '快速添加待办', exact: true })).toBeVisible()
  expect(groups).toEqual(['local-widgets'])
  await expect(page.locator('.home-widget-card')).toHaveCount(1)
  await menuAction(page, '显示', '查找快捷入口')
  await page.getByRole('combobox', { name: '搜索快捷入口名称或网址' }).fill('书签')
  await page.getByRole('option', { name: '书签', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '浏览器书签', exact: true }).getByText('此功能需要浏览器扩展', { exact: true })).toBeVisible()
  expect(groups).toEqual(['local-widgets', 'browser-tools'])
  await expect(page.locator('.home-widget-card')).toHaveCount(1)
})

test('shortcut editor stays lazy while its native modal remains usable during loading', async ({ page }) => {
  let requests = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/assets/local-editors-*.js', async (route) => {
    requests += 1
    await gate
    await route.continue()
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  expect(requests).toBe(0)
  await menuAction(page, 'Inftab', '系统设置')
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await expect(panel.locator('.settings-content')).toBeVisible()
  expect(requests).toBe(0)
  await panel.getByRole('button', { name: '关闭窗口', exact: true }).click()
  const trigger = page.locator('[data-menu="文件"]')
  await menuAction(page, '文件', '新建快捷入口')
  const dialog = page.getByRole('dialog', { name: '添加快捷入口', exact: true })
  await expect(dialog.getByRole('status')).toContainText('正在加载快捷入口表单')
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await expect.poll(() => dialog.evaluate((element) => element.matches(':modal'))).toBe(true)
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  release()
  await menuAction(page, '文件', '新建快捷入口')
  await expect(dialog.locator('#shortcut-name')).toBeFocused()
  expect(requests).toBe(1)
})

test('a failed shortcut editor can be dismissed safely and recovers after an explicit reload', async ({ page }) => {
  let failing = true
  await page.route('**/assets/local-editors-*.js', (route) => failing
    ? route.fulfill({ status: 503, body: 'offline' })
    : route.continue())
  const trigger = page.locator('[data-menu="文件"]')
  await menuAction(page, '文件', '新建快捷入口')
  const dialog = page.getByRole('dialog', { name: '添加快捷入口', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('快捷入口表单暂时无法加载')
  await expect(dialog.getByRole('button', { name: '重试加载', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await menuAction(page, '文件', '新建快捷入口')
  await expect(dialog.getByRole('button', { name: '重新加载页面', exact: true })).toBeVisible()
  failing = false
  await dialog.getByRole('button', { name: '重新加载页面', exact: true }).click()
  await menuAction(page, '文件', '新建快捷入口')
  await expect(dialog.locator('#shortcut-name')).toBeFocused()
})

test('the menu bar loads the clock by default and respects an explicit opt-out', async ({ page }) => {
  await expect(page.locator('.menu-bar .clock-time')).toBeVisible()
  const widget = page.locator('[data-widget-id="clock-summary"]')
  await expect(widget).toHaveCount(0)
  await page.evaluate(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: false })))
  const clockRequests: string[] = []
  page.on('request', (request) => {
    if (/\/assets\/ClockWidget-[^/]+\.js(?:\?|$)/i.test(request.url())) clockRequests.push(request.url())
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  await expect(page.locator('.home-clock')).toHaveCount(0)
  expect(clockRequests).toEqual([])
  await menuAction(page, 'Inftab', '系统设置')
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await panel.getByRole('button', { name: '桌面与 Dock', exact: true }).click()
  expect(clockRequests).toEqual([])
  await panel.getByLabel('显示时钟小组件').check()
  await panel.getByRole('button', { name: '关闭窗口', exact: true }).click()
  await expect(widget.locator('.clock-time')).toBeVisible()
  await expect(page.locator('.menu-bar .home-clock')).toHaveCount(0)
  expect(clockRequests).toHaveLength(1)
  await page.getByRole('button', { name: '控制中心' }).click()
  await page.getByRole('menuitem', { name: '显示时间和日期' }).click()
  await expect(page.locator('.menu-bar .home-clock')).toBeVisible()
  await expect(widget.locator('.clock-time')).toBeVisible()
  expect(clockRequests).toHaveLength(1)
})

test('desktop labels gain a background only while selected after the lazy stylesheet loads', async ({ page }) => {
  const icon = page.locator('.desktop-icon').first()
  const label = icon.locator('.desktop-label')
  await expect(label).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(label).not.toHaveCSS('text-shadow', 'none')
  await icon.press('Space')
  await expect(label).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await icon.press('Space')
  await expect(label).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('default launcher only fetches the search component when requested', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => { if (/\/assets\/SearchBar-[^/]+\.js(?:\?|$)/.test(request.url())) requests.push(request.url()) })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  expect(requests).toHaveLength(0)
  await page.keyboard.press('Control+f')
  await expect(page.getByRole('combobox', { name: '搜索快捷入口名称或网址' })).toBeFocused()
  expect(requests).toHaveLength(0)
  await page.keyboard.press('Escape')
  await menuAction(page, '显示', '网页搜索')
  await expect(page.getByRole('searchbox', { name: '输入并搜索' })).toBeFocused()
  expect(requests).toHaveLength(1)
})


test('a desktop with no session checks transactions without loading windows or the Launchpad grid', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => {
    const group = /\/assets\/(mac-shell|desktop-transactions|desktopOperations|window-manager|tool-window|local-tools|launchpad|spotlight)-[^/]+\.js$/.exec(new URL(request.url()).pathname)?.[1]
    if (group) requests.push(group)
  })
  await expect(page.locator('.desktop-icon').first()).toBeVisible()
  await page.evaluate(() => {
    localStorage.setItem('inftab.shortcuts.v1', '[]')
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({hiddenLauncherIds: [...document.querySelectorAll<HTMLElement>('.desktop-icon')].map(icon => icon.dataset.itemId)}))
    sessionStorage.clear()
  })
  await page.reload()
  await expect(page.locator('.desktop-surface')).toBeVisible()
  // Settings is deliberately excluded from the hideable built-in IDs.
  await expect(page.locator('.desktop-icon')).toHaveCount(1)
  await expect(page.locator('.desktop-icon')).toHaveAttribute('data-item-id','settings')
  await expect(page.locator('[data-dock-item-id]')).toHaveCount(0)
  await expect(page.locator('[data-system]')).toHaveCount(2)
  await page.waitForFunction(async () => (await indexedDB.databases()).some(db => db.name === 'inftab-desktop-transactions'))
  await expect.poll(() => [...requests].sort()).toEqual(['desktop-transactions', 'mac-shell'])
  await page.getByRole('button', {name: 'Launchpad', exact: true}).click()
  await expect(page.locator('.shortcut-grid-wrap')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(requests).toContain('launchpad')
  expect(requests).not.toContain('window-manager')
  await page.getByRole('button', {name: 'Finder', exact: true}).click()
  await expect(page.getByRole('dialog', {name: 'Finder 入口管理'})).toBeVisible()
  expect(requests.sort()).toEqual(['desktop-transactions', 'launchpad', 'mac-shell', 'window-manager'])
})

test('Launchpad and the minimal view keep the same Finder instance and query', async ({page}) => {
  await page.getByRole('button', {name: 'Finder', exact: true}).click()
  const search = page.getByRole('dialog', {name: 'Finder 入口管理'}).getByLabel('搜索 Finder')
  await search.fill('inftab')
  await page.getByRole('button', {name: 'Launchpad', exact: true}).click()
  await expect(page.locator('.launchpad')).toBeVisible()
  await expect(page.locator('.desktop-layer')).toHaveAttribute('inert', '')
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('inftab')
  await menuAction(page, 'Inftab', '进入极简模式')
  await expect(page.locator('.home-dock')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('inftab')
})
