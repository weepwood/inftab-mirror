import { expect, test, type Locator, type Page } from '@playwright/test'

const todosKey = 'inftab.todos.v1'

function storedTitles(page: Page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as { title: string }[]).map((todo) => todo.title)
  }, todosKey)
}

async function openTodos(page: Page) {
  await page.getByRole('button', { name: '打开待办事项', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '待办事项', exact: true })
  await expect(panel.getByRole('textbox', { name: '添加一项待办' })).toBeVisible()
  return panel
}

async function addTodo(panel: Locator, title: string) {
  const draft = panel.getByRole('textbox', { name: '添加一项待办' })
  await draft.fill(title)
  await draft.press('Enter')
  await expect(panel.getByText(title, { exact: true })).toBeVisible()
}

async function editTodo(panel: Locator, title: string) {
  await panel.getByRole('button', { name: '编辑待办', exact: true }).click()
  const edit = panel.getByRole('textbox', { name: '编辑待办' })
  await edit.fill(title)
  await edit.press('Enter')
  await expect(panel.locator('.todo-list li')).toHaveText([title])
}

test('a saved todo edit survives a reload', async ({ page }) => {
  await page.goto('/')
  const panel = await openTodos(page)
  await addTodo(panel, 'Original title')
  await editTodo(panel, 'Edited title')
  await expect.poll(() => storedTitles(page)).toEqual(['Edited title'])

  await page.reload()
  const restored = await openTodos(page)
  await expect(restored.locator('.todo-list li')).toHaveText(['Edited title'])
})

test('does not overwrite corrupt shortcut storage or its valid associations on startup', async ({ page }) => {
  const shortcutsKey = 'inftab.shortcuts.v1'
  const foldersKey = 'inftab.folders.v1'
  const orderKey = 'inftab.launcher-order.v1'
  const preferencesKey = 'inftab.preferences.v1'
  const corruptShortcuts = '{broken-shortcuts'
  const folderValue = JSON.stringify([{ id: 'recovery-folder', title: '保留文件夹', shortcutIds: ['recovery-shortcut'], color: '#369', mark: 'R' }])
  const orderValue = JSON.stringify(['recovery-shortcut'])
  const preferencesValue = JSON.stringify({ dockItemIds: ['recovery-shortcut'] })

  await page.addInitScript(({ shortcutsKey, foldersKey, orderKey, preferencesKey, corruptShortcuts, folderValue, orderValue, preferencesValue }) => {
    localStorage.setItem(shortcutsKey, corruptShortcuts)
    localStorage.setItem(foldersKey, folderValue)
    localStorage.setItem(orderKey, orderValue)
    localStorage.setItem(preferencesKey, preferencesValue)
  }, { shortcutsKey, foldersKey, orderKey, preferencesKey, corruptShortcuts, folderValue, orderValue, preferencesValue })
  await page.goto('/')

  await expect.poll(() => page.evaluate(({ shortcutsKey, foldersKey, orderKey, preferencesKey }) => ({
    shortcuts: localStorage.getItem(shortcutsKey),
    folders: localStorage.getItem(foldersKey),
    order: localStorage.getItem(orderKey),
    preferences: localStorage.getItem(preferencesKey),
  }), { shortcutsKey, foldersKey, orderKey, preferencesKey })).toEqual({
    shortcuts: corruptShortcuts,
    folders: folderValue,
    order: orderValue,
    preferences: preferencesValue,
  })

  await page.waitForTimeout(220)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  expect(await page.evaluate((key) => localStorage.getItem(key), shortcutsKey)).toBe(corruptShortcuts)
})

test('ignores a malformed cross-tab collection while keeping a pending edit', async ({ page, context }) => {
  const other = await context.newPage()
  const start = Date.parse('2026-10-12T16:30:00Z')
  try {
    await page.clock.install({ time: start })
    await Promise.all([page.goto('/'), other.goto('/')])
    const panel = await openTodos(page)
    await addTodo(panel, 'Saved title')
    await expect.poll(() => storedTitles(page)).toEqual(['Saved title'])

    await page.clock.pauseAt(start + 60_000)
    await editTodo(panel, 'Pending edit')
    expect(await storedTitles(page)).toEqual(['Saved title'])

    await other.evaluate((key) => localStorage.setItem(key, JSON.stringify({ broken: true })), todosKey)
    await page.clock.runFor(500)
    await expect.poll(() => storedTitles(page)).toEqual(['Pending edit'])

    await other.evaluate((key) => localStorage.setItem(key, JSON.stringify([
      { id: 'remote-todo', title: 'Remote title', done: false },
    ])), todosKey)
    await expect(panel.locator('.todo-list li')).toHaveText(['Remote title'])
  } finally {
    await other.close()
  }
})

test('a new todo appears in another open tab without a reload', async ({ page, context }) => {
  const other = await context.newPage()
  try {
    await Promise.all([page.goto('/'), other.goto('/')])
    const [writer, reader] = await Promise.all([openTodos(page), openTodos(other)])
    await expect(reader.getByText('还没有待办事项')).toBeVisible()
    await addTodo(writer, 'Shared todo')
    await expect(reader.locator('.todo-list li')).toHaveText(['Shared todo'])
  } finally { await other.close() }
})

test.describe('pending todo edits', () => {
  const start = Date.parse('2026-10-12T16:30:00Z')

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: start })
    await page.goto('/')
  })

  async function stagePendingEdit(page: Page) {
    const panel = await openTodos(page)
    await addTodo(panel, 'Saved title')
    await expect.poll(() => storedTitles(page)).toEqual(['Saved title'])

    // Keep the debounce timer pending while the browser delivers the event.
    await page.clock.pauseAt(start + 60_000)
    await editTodo(panel, 'Pending edit')
    expect(await storedTitles(page)).toEqual(['Saved title'])
    return panel
  }

  test('explicit key removal in another tab cancels the pending write', async ({ page, context }) => {
    const other = await context.newPage()
    try {
      await other.goto('/')
      const panel = await stagePendingEdit(page)
      await other.evaluate((key) => localStorage.removeItem(key), todosKey)
      await expect(panel.getByText('还没有待办事项')).toBeVisible()
      await page.clock.runFor(500)
      expect(await storedTitles(page)).toBeNull()

      await page.clock.resume()
      await page.reload()
      const restored = await openTodos(page)
      await expect(restored.getByText('还没有待办事项')).toBeVisible()
      expect(await storedTitles(page)).toBeNull()
    } finally { await other.close() }
  })

  test('hiding the page flushes the edit before the debounce timer fires', async ({ page }) => {
    await stagePendingEdit(page)
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      try {
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      } finally {
        Reflect.deleteProperty(document, 'hidden')
        Reflect.deleteProperty(document, 'visibilityState')
      }
    })
    expect(await storedTitles(page)).toEqual(['Pending edit'])
  })
})
