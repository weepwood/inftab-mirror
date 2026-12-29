import { openLaunchpad } from './shell'
import { expect, test, type Page } from '@playwright/test'
import { maxDockItems } from '../src/types'

const pageErrorsByPage = new WeakMap<Page, string[]>()

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  pageErrorsByPage.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
})

test.afterEach(async ({ page }) => {
  expect(pageErrorsByPage.get(page) ?? []).toEqual([])
})

test('shortcut menus skip disabled Dock actions and return focus on Escape', async ({ page }) => {
  await page.addInitScript((limit) => {
    const shortcuts = Array.from({ length: limit + 1 }, (_, index) => ({
      id: `example-${index}`, title: `Example ${index}`, url: `https://example.com/${index}`, color: '#336699', mark: 'E',
    }))
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(shortcuts))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: shortcuts.slice(1).map((item) => item.id) }))
  }, maxDockItems)
  await page.goto('/')
  await openLaunchpad(page)

  const opener = page.locator('.shortcut-page[aria-hidden="false"] [data-item-id="example-0"] .shortcut-open')
  await opener.focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '编辑快捷入口', exact: true })).toBeFocused()
  await expect(page.getByRole('menuitem', { name: '固定到 Dock', exact: true })).toBeDisabled()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '复制网址', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '删除快捷入口', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('menuitem', { name: '复制网址', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('cancelling the app switcher restores menu focus and keeps the note editor intact', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['notes'] }))
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Finder', exact: true }).click()
  await expect(page.locator('.finder.active')).toBeVisible()
  const dock = page.locator('[data-dock-item-id="notes"]')
  await dock.click()
  const notes = page.locator('.window-frame[data-panel=notes]')
  await notes.getByRole('button', { name: '新建笔记' }).click()
  const body = notes.getByLabel('笔记内容')
  await body.fill('保留我的笔记草稿')
  const original = await body.elementHandle()
  await body.press('Control+ArrowDown')
  await expect(body).toBeFocused()
  await expect(page.locator('.mission-control')).toHaveCount(0)

  const session = () => page.evaluate(() => sessionStorage.getItem('inftab.window-session.v1'))
  const before = await session()
  const menu = page.locator('[data-menu="窗口"]')
  await menu.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: /Mission Control/ })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: /切换应用/ })).toBeFocused()
  await page.keyboard.press('Enter')
  const switcher = page.getByRole('dialog', { name: '应用切换器' })
  const current = switcher.getByRole('button', { name: /笔记/ })
  const other = switcher.getByRole('button', { name: /Finder/ })
  await expect(current).toBeFocused()
  await expect(current).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.menu-bar')).toHaveAttribute('inert', '')
  await expect(page.locator('.home-dock')).toHaveAttribute('inert', '')
  await page.keyboard.press('Shift+Tab')
  await expect(other).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(current).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(other).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(switcher).toHaveCount(0)
  await expect(menu).toBeFocused()
  await expect(notes).toHaveClass(/active/)
  expect(await session()).toBe(before)

  await page.locator('[data-menu="Inftab"]').click()
  await page.getByRole('menuitem', { name: '隐藏 笔记' }).click()
  await expect(notes).toBeHidden()
  await expect(dock).toHaveAccessibleDescription('已隐藏')
  await dock.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '显示应用' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(notes).toBeFocused()
  await expect(body).toHaveValue('保留我的笔记草稿')
  expect(await body.evaluate((element, previous) => element === previous, original)).toBe(true)
  await page.keyboard.press('Control+ArrowDown')
  await expect(page.locator('.mission-window-card.is-active')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(notes).toBeFocused()
})

test('folders focus the first saved shortcut and restore focus after closing', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'first', title: 'First', url: 'https://example.com/first', color: '#336699', mark: 'F' },
      { id: 'second', title: 'Second', url: 'https://example.com/second', color: '#336699', mark: 'S' },
    ]))
    localStorage.setItem('inftab.folders.v1', JSON.stringify([
      { id: 'work', title: 'Work', shortcutIds: ['second', 'first'], color: '#336699', mark: 'W' },
    ]))
    localStorage.setItem('inftab.launcher-order.v1', JSON.stringify(['work']))
  })
  await page.goto('/')
  await openLaunchpad(page)

  const opener = page.getByRole('button', { name: '打开Work', exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Work', exact: true })
  await expect(dialog.locator('.folder-launcher').first()).toContainText('Second')
  await expect(dialog.locator('.folder-launcher').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
})
