// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MacShell from './MacShell.vue'
import { storageWriteErrorEvent, storageWriteSuccessEvent } from '../composables/useStoredState'
import { hasWindowSession, initialSurface } from './shellState'
import * as intent from '../desktop/transactionIntent'

const mode = 'inftab.desktop-mode.v1'
const session = 'inftab.window-session.v1'
const preferences = 'inftab.preferences.v1'
let app: VueWrapper
const finder = '[data-system="desktop:finder"]'
const pad = '[data-system="launchpad"]'
const key = (value: string) => window.dispatchEvent(new KeyboardEvent('keydown', {key: value, cancelable: true}))
const loaded = (selector: string) => vi.waitFor(() => expect(app.find(selector).exists(), selector).toBe(true), { timeout: 3000 })

async function start() {
  app = mount(MacShell, { attachTo: document.body })
  // A cold Vite transform can outlast the selector poll while Vue still shows the loading view.
  await vi.dynamicImportSettled()
  await flushPromises()
  for (const selector of ['.desktop-surface', '.menu-bar', '.home-dock']) {
    expect(app.find(selector).exists(), selector).toBe(true)
  }
}
afterEach(() => {
  app?.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  localStorage.clear()
  sessionStorage.clear()
})

describe('read-only startup hints', () => {
  it.each([['true','desktop'],[' false ','launchpad'],['"false"','desktop'],['{','desktop']])('maps %s without writing the old key', (raw, expected) => {
    localStorage.setItem(mode, raw)
    expect(initialSurface()).toBe(expected)
    expect(localStorage.getItem(mode)).toBe(raw)
  })
  it('handles denied storage and malformed or empty sessions', () => {
    for (const raw of ['null','{','{"windows":[]}', '{"windows":"bad"}']) {
      sessionStorage.setItem(session, raw)
      expect(hasWindowSession()).toBe(false)
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    expect(initialSurface()).toBe('desktop')
    expect(hasWindowSession()).toBe(false)
  })
})

it('starts on a single desktop, loads the grid on demand and keeps the Dock independent of pins', async () => {
  await start()
  expect(app.findAll('.desktop-layer:not(.concealed):not([inert]) .desktop-surface')).toHaveLength(1)
  expect(app.find('.home-actions,.desktop-toolbar,.search-area,.desktop-windows,.launchpad').exists()).toBe(false)
  expect(app.findAll('.desktop-menus [data-menu]').map(b => b.text())).toEqual(['Inftab','文件','显示','窗口'])
  expect(app.find('.menu-bar .home-workspace-trigger').exists()).toBe(true)
  expect(app.findAll('.home-dock-item').map(b => b.attributes('aria-label'))).toEqual(['Finder', 'Launchpad'])
  const icons = app.findAll('.desktop-icon')
  expect(icons[0]!.attributes('style')).toContain('translate(864px,0px)')
  expect(icons[1]!.attributes('style')).toContain('translate(864px,96px)')
  await app.get(pad).trigger('click')
  await loaded('.shortcut-grid-wrap')
  expect(app.get('.active-app').text()).toBe('Launchpad')
  expect(app.get('.desktop-layer').attributes('inert')).toBeDefined()
  await app.get('.launchpad-filter input').setValue('计算器')
  expect(app.findAll('.shortcut-open')).toHaveLength(1)
  expect(app.get('.shortcut-open').attributes('aria-label')).toBe('打开计算器')
  await app.get('.launchpad-pages').trigger('click')
  expect(app.find('.launchpad').exists()).toBe(false)
  key('F4')
  await loaded('.launchpad')
  key('Escape')
  await nextTick()
  expect(app.find('.launchpad').exists()).toBe(false)
  expect(app.get('.desktop-layer').attributes('inert')).toBeUndefined()
  expect(localStorage.getItem(mode)).toBeNull()
  expect(localStorage.getItem(preferences)).toBeNull()
})

it('preserves explicit legacy layout, pins, selection and grid settings across switches', async () => {
  const layout = {version: 1, snap: false, positions: { weather: {x: 17, y: 22} }}
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    {id:'default', name:'主页',itemIds:[]},
    {id:'work', name:'工作',itemIds:[], desktop:layout, layout:{columns:3,rows:2}},
  ]))
  localStorage.setItem('inftab.active-home-workspace.v1', '"work"')
  localStorage.setItem(preferences, JSON.stringify({ dockItemIds: ['notes', 'weather'], showClock:true, themeMode:'dark' }))
  localStorage.setItem(mode, 'false')
  await start()
  await loaded('.launchpad')
  expect(app.get('.shortcut-grid-viewport').attributes('style')).toContain('--grid-columns: 3')
  expect(app.get('.home-workspace-trigger').text()).toContain('工作')
  expect(app.get('.mac-shell').classes()).toContain('theme-dark')
  await loaded('.menu-bar .home-clock')
  await app.get(pad).trigger('click')
  await flushPromises()
  expect(app.get('.desktop-icon[data-item-id=weather]').attributes('style')).toContain('translate(17px,22px)')
  expect(app.findAll('[data-dock-item-id]').map(b => b.attributes('data-dock-item-id'))).toEqual(['notes','weather'])
  window.dispatchEvent(new Event('pagehide'))
  expect(localStorage.getItem(mode)).toBe('false')
  expect(JSON.parse(localStorage.getItem('inftab.home-workspaces.v1')!)[1].desktop).toEqual(layout)
})

it('browses Dock folders above Launchpad and opens a nested link or its exact Finder location', async () => {
  const shared = { color: '#3567aa', mark: 'D' }
  localStorage.setItem(preferences, JSON.stringify({ dockItemIds: ['root'], openShortcutsInNewTab: false }))
  localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
    { ...shared, id: 'doc', title: '文档', url: 'https://docs.example/' },
  ]))
  localStorage.setItem('inftab.folders.v1', JSON.stringify([
    { ...shared, id: 'root', title: '项目', shortcutIds: [] },
    { ...shared, id: 'child', parentId: 'root', title: '资料', shortcutIds: ['doc'] },
  ]))
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    { id: 'default', name: '个人', itemIds: ['root', 'child', 'doc'] },
  ]))
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  await start()
  await app.get(pad).trigger('click')
  await loaded('.launchpad')
  const pin = app.get('[data-dock-item-id=root]')
  const child = () => document.querySelector<HTMLButtonElement>('.dock-grid button')!
  await pin.trigger('click')
  await nextTick()
  expect(child().title).toBe('资料')
  expect(app.find('.finder').exists()).toBe(false)
  child().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick()
  expect(app.find('.launchpad').exists()).toBe(true)
  expect(document.activeElement).toBe(pin.element)
  async function enterChild() {
    await pin.trigger('click')
    child().click()
    await nextTick()
    expect(child().title).toBe('文档')
  }
  await enterChild()
  child().dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  await nextTick()
  expect(open).toHaveBeenCalledExactlyOnceWith('https://docs.example/', '_blank', 'noopener,noreferrer')
  expect(document.querySelector('.dock-folder')).toBeNull()
  await enterChild()
  document.querySelector<HTMLButtonElement>('.dock-folder footer button:last-child')!.click()
  await loaded('.finder-breadcrumb')
  expect(app.get('.finder-breadcrumb').text()).toBe('个人项目资料')
  expect(app.get('[data-finder-id=doc]').text()).toContain('文档')
  expect(app.find('.folder-dialog').exists()).toBe(false)
})

it('searches the current Launchpad including nested websites, tags and visible app aliases, with IME-safe opening', async () => {
  const shared = { color: '#3567aa', mark: 'D' }
  const links = ['local', 'remote'].map(id => ({
    ...shared, id, title: 'Docs ' + id, url: 'https://' + id + '.example/', tags: ['前端', 'Guide'],
    icon: 'https://icons.example/' + id + '.png',
  }))
  localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(links))
  localStorage.setItem('inftab.folders.v1', JSON.stringify([
    { ...shared, id: 'parent', title: '项目', shortcutIds: [] },
    { ...shared, id: 'child', parentId: 'parent', title: '资料', shortcutIds: ['local'] },
  ]))
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    { id: 'default', name: '个人', itemIds: ['parent', 'child', 'local'] },
    { id: 'work', name: '工作', itemIds: ['remote'] },
  ]))
  localStorage.setItem(preferences, JSON.stringify({ hiddenLauncherIds: ['calculator'], pageTransitionMs: 0 }))
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  await start()
  await app.get(pad).trigger('click')
  await loaded('.launchpad-filter input')
  const input = app.get('.launchpad-filter input')
  const ids = () => app.findAll('.launchpad .shortcut-cell').map(cell => cell.attributes('data-item-id'))
  const original = ids()
  expect(original).toContain('child')
  expect(original).not.toContain('local')
  for (const term of ['calculator', 'remote.example', '工作', '计算器']) {
    await input.setValue(term)
    expect(ids()).toEqual([])
    await input.trigger('keydown', { key: 'Enter' })
  }
  await input.setValue('ＴＡＳＫＳ')
  expect(ids()).toEqual(['todos'])
  await input.setValue('资料')
  expect(ids()).toEqual(['child', 'local'])
  expect(app.find('.launchpad img[src^="https:"]').exists()).toBe(false)
  await input.setValue('   ')
  expect(ids()).toEqual(original)
  await input.setValue('前端 ＧＵＩＤＥ')
  expect(ids()).toEqual(['local'])
  await input.setValue('资料   Docs local.example')
  expect(ids()).toEqual(['local'])
  await input.trigger('keydown', { key: 'Enter', isComposing: true })
  await input.trigger('keydown', { key: 'Enter', keyCode: 229 })
  expect(open).not.toHaveBeenCalled()
  await input.trigger('keydown', { key: 'Enter' })
  expect(open).toHaveBeenCalledExactlyOnceWith('https://local.example/', '_blank', 'noopener,noreferrer')
  expect(app.get('.mission-control-trigger').text()).toBe('个人')
})

it('keeps the same Finder and query when switching to Launchpad, Spotlight and minimal view', async () => {
  await start()
  await app.get(finder).trigger('click')
  await loaded('.finder')
  const input = app.get<HTMLInputElement>('[aria-label="搜索 Finder"]')
  await input.setValue('workspace draft')
  expect(app.get(finder).attributes('data-running')).toBe('true')
  await app.get(pad).trigger('click')
  await loaded('.launchpad')
  expect(app.get('.desktop-windows').attributes('inert')).toBeDefined()
  await app.get('.spotlight-trigger').trigger('click')
  await loaded('.spotlight input')
  await app.get('.spotlight input').trigger('keydown', {key:'Escape'})
  expect(app.find('.launchpad').exists()).toBe(true)
  key('Escape')
  await nextTick()
  await app.get('[data-menu="Inftab"]').trigger('click')
  await app.findAll('[role=menuitem]').find(b => b.text().includes('极简'))!.trigger('click')
  await loaded('.exit-minimal')
  expect(app.find('.menu-bar,.home-dock').exists()).toBe(false)
  expect(app.get('.desktop-layer').attributes('inert')).toBeDefined()
  key('Escape')
  await loaded('.menu-bar')
  expect(app.get('[aria-label="搜索 Finder"]').element).toBe(input.element)
  expect(input.element.value).toBe('workspace draft')
  expect(app.get('.desktop-windows').attributes('inert')).toBeUndefined()
})

it('restores a saved session and reactivates a minimized tool from a transient Dock entry', async () => {
  sessionStorage.setItem(session, JSON.stringify({ windows: [{ panelId:'notes', workspaceId:'default', minimized:true }] }))
  await start()
  await loaded('.home-dock [data-window]')
  await loaded('.tool-window')
  expect(app.get('.tool-window').attributes('aria-hidden')).toBe('true')
  await app.get('.home-dock [data-window]').trigger('click')
  await nextTick()
  expect(app.get('.tool-window').attributes('aria-hidden')).toBeUndefined()
  expect(app.get('.home-dock [data-window]').attributes('draggable')).toBe('false')
  expect(app.find('[data-dock-item-id]').exists()).toBe(false)
  await app.get('.tool-window .close').trigger('click')
  await flushPromises()
  expect(app.find('.home-dock [data-window]').exists()).toBe(false)
  expect(app.findAll('.home-dock-item')).toHaveLength(2)
})

it('prioritizes a pending transaction over the legacy grid without loading any windows', async () => {
  localStorage.setItem(mode, 'false')
  vi.stubGlobal('indexedDB', {})
  const before = intent.readTransactionValues()
  const read = vi.spyOn(intent, 'readIntent').mockResolvedValue({id:'pending', before, after: before, createdAt:1})
  await start()
  await loaded('.recovery-panel')
  expect(read).toHaveBeenCalledOnce()
  expect(app.find('.launchpad,.desktop-windows').exists()).toBe(false)
  expect(app.get('#main-content').attributes('inert')).toBeDefined()
  expect(app.get('.menu-bar').attributes('inert')).toBeDefined()
  expect(app.get('.home-dock').attributes('inert')).toBeDefined()
  key('F4')
  await flushPromises()
  expect(app.find('.launchpad').exists()).toBe(false)
  expect(localStorage.getItem(mode)).toBe('false')
})

it.each([['MacIntel', '⌘'], ['Win32', 'Ctrl+']])('uses the same %s modifier in the menu bar and Finder', async (platform, mod) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  await start()
  expect(app.get('.spotlight-trigger').attributes('data-title')).toBe('Spotlight (' + mod + 'K)')
  await app.get('[data-menu=显示]').trigger('click')
  expect(app.findAll('.desktop-dropdown kbd').map(node => node.text())).toEqual(['F4', mod + 'F', mod + 'K'])
  await app.get('[role=menuitem]').trigger('keydown', { key: 'Escape' })
  await app.get(finder).trigger('click')
  await loaded('[data-finder-id=jd]')
  await app.get('[data-finder-id=jd]').trigger('keydown', { key: 'F10', shiftKey: true })
  expect(app.findAll('.finder-context small').map(node => node.text())).toEqual([mod + 'X', mod + 'C', mod + 'V'])
})

it('switches the chrome of active and background windows without losing the Finder selection', async () => {
  localStorage.setItem(preferences, JSON.stringify({ themeMode: 'light' }))
  await start()
  await app.get(finder).trigger('click')
  await loaded('.finder.active [data-finder-id=jd]')
  const frame = app.get('.finder')
  const item = frame.get('[data-finder-id=jd]')
  await item.trigger('click')
  const notes = await openTool('notes')
  await app.get('[data-menu="控制中心"]').trigger('click')
  for (const [label, dark] of [['深色', true], ['浅色', false]] as const) {
    const modes = app.findAll('.appearance-switch button')
    await modes.find(button => button.text() === label)!.trigger('click')
    expect(modes.filter(button => button.attributes('aria-pressed') === 'true').map(button => button.text())).toEqual([label])
    expect(app.get('.mac-shell').classes('theme-dark')).toBe(dark)
    expect(frame.classes('dark')).toBe(dark)
    expect(notes.classes('dark')).toBe(dark)
    expect(frame.classes('active')).toBe(false)
    expect(notes.classes('active')).toBe(true)
    expect(frame.get('[data-finder-id=jd]').attributes('aria-pressed')).toBe('true')
  }
  await app.get('[data-menu="控制中心"]').trigger('click')
  await frame.get('.window-title').trigger('pointerdown')
  expect(frame.classes('active')).toBe(true)
  expect(notes.classes('active')).toBe(false)
  expect(app.get('.finder.active [aria-pressed=true][data-finder-id=jd]').element).toBe(item.element)
})

it('propagates system appearance changes to an open Dock menu without changing the saved mode', async () => {
  const scheme = Object.assign(new EventTarget(), { media: '(prefers-color-scheme: dark)', matches: false })
  vi.stubGlobal('matchMedia', (media: string) => media === scheme.media
    ? scheme
    : Object.assign(new EventTarget(), { media, matches: false }))
  localStorage.setItem(preferences, JSON.stringify({ themeMode: 'system', dockItemIds: ['notes'] }))
  await start()
  await app.get('[data-dock-item-id=notes]').trigger('contextmenu')
  const menu = document.querySelector('.mac-dock-context:not(.theme-dark) .dock-context-menu')
  expect(menu).not.toBeNull()
  for (const matches of [true, false]) {
    scheme.matches = matches
    scheme.dispatchEvent(Object.assign(new Event('change'), { matches }))
    await nextTick()
    expect(app.get('.mac-shell').classes('theme-dark')).toBe(matches)
    expect(document.querySelector('.mac-dock-context .dock-context-menu')).toBe(menu)
    expect(menu?.closest('.theme-dark') !== null).toBe(matches)
  }
  window.dispatchEvent(new Event('pagehide'))
  expect(JSON.parse(localStorage.getItem(preferences)!)).toMatchObject({ themeMode: 'system' })
})

it('navigates menus by keyboard and applies real control center preferences', async () => {
  await start()
  await app.get('[data-menu="文件"]').trigger('keydown', { key:'ArrowDown' })
  await nextTick()
  expect(document.activeElement?.textContent).toContain('Finder')
  await app.get('[role=menuitem]').trigger('keydown',{ key:'ArrowRight' })
  expect(app.get('[role=menu]').attributes('aria-label')).toBe('显示菜单')
  await app.get('[role=menuitem]').trigger('keydown',{ key:'Escape' })
  expect(document.activeElement).toBe(app.get('[data-menu="显示"]').element)
  await app.get('[data-menu="控制中心"]').trigger('click')
  const button = (text: string) => app.findAll('.control-center button').find(b => b.text() === text)!
  expect(app.findAll('.control-center [role=menuitem][aria-pressed]')).toHaveLength(7)
  expect(app.findAll('.control-center [role=menuitem]').map(b => b.text())).toEqual([
    '浅色', '深色', '自动', 'Dock 放大', '自动隐藏 Dock', '图标名称（全局）', '显示时间和日期',
    '外观设置…', 'Dock 设置…', '布局与小组件…',
  ])
  await button('浅色').trigger('keydown', { key: 'End' })
  expect(document.activeElement).toBe(button('布局与小组件…').element)
  await button('布局与小组件…').trigger('keydown', { key: 'ArrowDown' })
  expect(document.activeElement).toBe(button('浅色').element)
  for (const item of app.findAll('.control-center [aria-pressed]')) {
    expect(document.activeElement).toBe(item.element)
    await item.trigger('keydown', { key: 'ArrowDown' })
  }
  expect(document.activeElement).toBe(button('外观设置…').element)
  await button('外观设置…').trigger('keydown', { key: 'ArrowUp' })
  expect(document.activeElement).toBe(button('显示时间和日期').element)
  await button('自动').trigger('click')
  expect(button('自动').attributes('aria-pressed')).toBe('true')
  await button('深色').trigger('click')
  expect(button('自动').attributes('aria-pressed')).toBe('false')
  await button('自动隐藏 Dock').trigger('click')
  expect(button('显示时间和日期').attributes('aria-pressed')).toBe('true')
  await button('显示时间和日期').trigger('click')
  expect(app.find('.menu-bar .home-clock').exists()).toBe(false)
  window.dispatchEvent(new Event('pagehide'))
  expect(JSON.parse(localStorage.getItem(preferences)!)).toMatchObject({showClock:false})
  app.unmount()
  await start()
  expect(app.find('.menu-bar .home-clock').exists()).toBe(false)
  await app.get('[data-menu="控制中心"]').trigger('click')
  expect(button('显示时间和日期').attributes('aria-pressed')).toBe('false')
  await button('显示时间和日期').trigger('click')
  expect(app.get('main').classes()).toContain('theme-dark')
  expect(app.get('.home-dock').classes()).toContain('dock-auto-hide')
  await loaded('.menu-bar .clock-date')
  window.dispatchEvent(new Event('pagehide'))
  expect(JSON.parse(localStorage.getItem(preferences)!)).toMatchObject({themeMode:'dark',dockAutoHide:true,showClock:true})
})

describe('Control Center', () => {
  const trigger = '[data-menu="控制中心"]'
  const names = '[data-control=showNames]'
  const spaces = 'inftab.home-workspaces.v1'

  it.each([false, true])('keeps an explicit showNames=%s override even when the global switch matches it', async local => {
    const layout = { showNames: local, columns: 4 }
    localStorage.setItem(spaces, JSON.stringify([{ id: 'default', name: '独立布局', itemIds: [], layout }]))
    localStorage.setItem(preferences, JSON.stringify({ showNames: !local }))
    await start()
    const icons = app.findAll('.desktop-icon').length
    expect(icons).toBeGreaterThan(0)
    await app.get(trigger).trigger('click')
    expect(app.get(names).attributes('aria-describedby')).toBe('name-status')
    expect(app.get(names).attributes('aria-pressed')).toBe(String(!local))
    for (const global of [local, !local]) {
      await app.get(names).trigger('click')
      expect(app.get(names).attributes('aria-pressed')).toBe(String(global))
      expect(app.get('#name-status').text()).toBe('当前工作区已覆盖，' + (local ? '显示' : '隐藏') + '图标名称')
      expect(app.findAll('.desktop-label')).toHaveLength(local ? icons : 0)
      window.dispatchEvent(new Event('pagehide'))
      expect(JSON.parse(localStorage.getItem(preferences)!).showNames).toBe(global)
      expect(JSON.parse(localStorage.getItem(spaces)!)[0].layout).toEqual(layout)
    }
    await app.findAll('.control-links button').find(b => b.text() === '布局与小组件…')!.trigger('click')
    await loaded('.layout-editor')
    expect(app.find('.control-center').exists()).toBe(false)
    expect(app.get('.layout-editor').text()).toContain('独立布局')
    expect(app.get<HTMLInputElement>('.editor-check input').element.checked).toBe(false)
    expect(app.get<HTMLInputElement>('fieldset .editor-check input').element.checked).toBe(local)
  })

  it('applies global visibility when only the column count is overridden', async () => {
    localStorage.setItem(spaces, JSON.stringify([{ id: 'default', name: '主页', itemIds: [], layout: { columns: 3 } }]))
    await start()
    const count = app.findAll('.desktop-icon').length
    expect(count).toBeGreaterThan(0)
    await app.get(trigger).trigger('click')
    expect(app.get('#name-status').text()).toContain('跟随全局')
    expect(app.findAll('.desktop-label')).toHaveLength(count)
    await app.get(names).trigger('click')
    expect(app.findAll('.desktop-label')).toHaveLength(0)
    await app.get(names).trigger('click')
    expect(app.findAll('.desktop-label')).toHaveLength(count)
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem(spaces)!)[0].layout).toEqual({ columns: 3 })
  })

  it('explains compact and Launchpad limits without changing Dock preferences', async () => {
    const prefs = { dockMagnification: true, dockAutoHide: true }
    localStorage.setItem(preferences, JSON.stringify(prefs))
    vi.stubGlobal('innerWidth', 320)
    await start()
    await app.get(trigger).trigger('click')
    expect(app.get('#dock-status').text()).toContain('紧凑模式下暂停 Dock 放大和自动隐藏')
    for (const control of Object.keys(prefs)) {
      const button = app.get('[data-control=' + control + ']')
      expect(button.attributes('aria-pressed')).toBe('true')
      expect(button.attributes('aria-describedby')).toBe('dock-status')
    }
    expect(app.get('.home-dock').classes()).toContain('magnification-off')
    vi.stubGlobal('innerWidth', 1440)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(app.find('.control-center').exists()).toBe(false)
    expect(app.get('.home-dock').classes()).not.toContain('magnification-off')
    await app.get(trigger).trigger('click')
    expect(app.get('#dock-status').text()).toContain('桌面使用鼠标')
    await app.get(trigger).trigger('click')
    await app.get(pad).trigger('click')
    await loaded('.launchpad')
    await app.get(trigger).trigger('click')
    expect(app.get('#dock-status').text()).toContain('Launchpad 中暂停自动隐藏')
    expect(app.get('.home-dock').classes()).not.toContain('dock-auto-hide')
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem(preferences)!)).toEqual(prefs)
  })

  it('retargets one settings window from Control Center and the blank desktop', async () => {
    await start()
    for (const [title, section] of [['Dock 设置…', 'motion'], ['外观设置…', 'appearance'], ['更换墙纸…', 'wallpaper']]) {
      if (section === 'wallpaper') await app.get('.desktop-canvas').trigger('contextmenu')
      else await app.get(trigger).trigger('click')
      await app.findAll('[role=menuitem]').find(b => b.text() === title)!.trigger('click')
      await loaded('.settings-nav [data-section=' + section + '][aria-current=true]')
      expect(app.find('.desktop-menu,.control-center').exists()).toBe(false)
      expect(app.findAll('.window-frame[data-panel=settings]')).toHaveLength(1)
    }
    await app.get('[data-section=keyboard]').trigger('click')
    expect(app.get('[data-group=keyboard]').text()).toContain('控制中心导航↑ ↓ / Home / End')
  })
})

describe('Notification Center', () => {
  const trigger = '.notification-trigger'
  const center = '.notification-center'
  const close = '[aria-label="关闭通知中心"]'
  const messageButton = '.notification-row > button:first-child'
  const taskKey = 'inftab.todos.v1'
  const open = async () => {
    await app.get(trigger).trigger('click')
    await vi.dynamicImportSettled()
    expect(app.get(center).attributes('open')).toBeDefined()
    expect(app.get(center).attributes('aria-label')).toBe('通知中心')
  }

  it('opens from the date, traps Tab, blocks shortcuts and restores the trigger above Launchpad', async () => {
    await start()
    await app.get(pad).trigger('click')
    await loaded('.launchpad-filter input')
    await app.get('.launchpad-filter input').setValue('日历')
    const opener = app.get<HTMLButtonElement>(trigger)
    opener.element.focus()
    await opener.get('.clock-date').trigger('click')
    await vi.dynamicImportSettled()
    expect(opener.attributes('aria-expanded')).toBe('true')
    const first = app.get<HTMLButtonElement>(close)
    const last = app.get<HTMLButtonElement>('.notification-widgets')
    expect(document.activeElement).toBe(first.element)
    for (const selector of ['.skip-link', '.menu-bar', '#main-content', '.desktop-layer', '.launchpad', '.home-dock']) {
      expect(app.get(selector).attributes('inert'), selector).toBeDefined()
    }
    await first.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last.element)
    await last.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(first.element)
    await first.trigger('keydown', { key: 'k', ctrlKey: true })
    await first.trigger('keydown', { key: 'F4' })
    await first.trigger('keydown', { key: 'Escape', isComposing: true })
    expect(app.find('.spotlight').exists()).toBe(false)
    expect(app.find(center).exists()).toBe(true)
    await first.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(app.find(center).exists()).toBe(false)
    expect(opener.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(opener.element)
    expect(app.get('.launchpad').attributes('inert')).toBeUndefined()
    expect(app.get<HTMLInputElement>('.launchpad-filter input').element.value).toBe('日历')
    expect(app.get('.desktop-layer').attributes('inert')).toBeDefined()
  })

  it('stays available without a clock and opens widget settings without requesting access', async () => {
    localStorage.setItem(preferences, JSON.stringify({ showClock: false }))
    const request = vi.fn()
    const fetch = vi.fn()
    vi.stubGlobal('chrome', { permissions: { request } })
    vi.stubGlobal('fetch', fetch)
    await start()
    expect(app.find('.home-clock').exists()).toBe(false)
    expect(app.get(trigger).text()).toBe('通知')
    for (const event of ['click', 'cancel']) {
      await open()
      await app.get(center).trigger(event)
      await nextTick()
      expect(app.find(center).exists()).toBe(false)
      expect(document.activeElement).toBe(app.get(trigger).element)
    }
    await open()
    expect(app.find('.home-widget-shelf').exists()).toBe(false)
    expect(app.get('.notification-widgets').text()).toBe('添加小组件')
    await app.get('.notification-widgets').trigger('click')
    await loaded('.settings-nav [data-section=components][aria-current=true]')
    expect(app.find(center).exists()).toBe(false)
    expect(request).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(preferences)!)).toEqual({ showClock: false })
  })

  it('keeps widget settings available when pinned and returns the same draft to the desktop', async () => {
    localStorage.setItem(preferences, JSON.stringify({ homeWidgetIds: ['todo-summary'] }))
    await start()
    const draft = app.get<HTMLInputElement>('.widget-todo-add input')
    await draft.setValue('保留草稿')
    await open()
    expect(app.get('.notification-widgets').text()).toBe('编辑小组件')
    await app.get('.notification-widgets').trigger('click')
    await loaded('.settings-nav [data-section=components][aria-current=true]')
    expect(app.find(center).exists()).toBe(false)
    expect(app.get('.desktop-layer .widget-todo-add input').element).toBe(draft.element)
    expect(draft.element.value).toBe('保留草稿')
  })

  it('dismisses just the chosen notice and removes the empty group without touching a save warning', async () => {
    localStorage.setItem(preferences, JSON.stringify({ homeWidgetIds: ['todo-summary'] }))
    localStorage.setItem(taskKey, JSON.stringify(['甲', '乙', '丙'].map((title, i) => ({ id: 't' + i, title, done: false }))))
    await start()
    window.dispatchEvent(new CustomEvent(storageWriteErrorEvent, { detail: { key: 'inftab.notes.v1', conflict: true } }))
    await open()
    const warning = app.get('.notification-alerts [role=alert]').element
    for (const id of ['t0', 't1', 't2']) await app.get('.notification-center [data-todo-id=' + id + ']').setValue(true)
    const dismiss = async (title: string) => {
      await app.get('[aria-label="关闭通知，已完成 · ' + title + '"]').trigger('click')
      expect(document.activeElement).toBe(app.get(close).element)
      expect(app.get('.notification-alerts [role=alert]').element).toBe(warning)
      expect(app.find('.tool-window').exists()).toBe(false)
    }
    await dismiss('乙')
    expect(app.findAll(messageButton).map(b => b.get('span').text())).toEqual(['已完成 · 丙', '已完成 · 甲'])
    expect(app.get(trigger).classes()).toContain('has-notices')
    await dismiss('丙')
    expect(app.findAll(messageButton)).toHaveLength(1)
    await dismiss('甲')
    expect(app.find('.notification-group').exists()).toBe(false)
    expect(app.get('.notification-empty').text()).toContain('本次会话暂无通知')
    expect(app.get(trigger).classes()).not.toContain('has-notices')
    expect(app.get('.notification-alerts .storage-error-export').text()).toBe('导出备份')
  })

  it('keeps same-title notices attached to the right task when a newer one arrives', async () => {
    localStorage.setItem(preferences, JSON.stringify({ homeWidgetIds: ['todo-summary'] }))
    localStorage.setItem(taskKey, JSON.stringify(['first', 'second'].map(id => ({ id, title: '同名待办', done: false }))))
    await start()
    await open()
    await app.get('.notification-center [data-todo-id=first]').setValue(true)
    const firstDismiss = app.get('.notification-row button:last-child')
    await app.get('.notification-center [data-todo-id=second]').setValue(true)
    expect(app.findAll('.notification-row button:last-child')[1]!.element).toBe(firstDismiss.element)
    await firstDismiss.trigger('click')
    expect(app.findAll(messageButton)).toHaveLength(1)
    await app.get(messageButton).trigger('click')
    await loaded('.tool-window.active[data-panel=todos] .spotlight-target[data-todo-id=second]')
  })

  it('keeps export failures actionable and routes a successful backup to data settings', async () => {
    const download = vi.spyOn(await import('../data/downloadBackup'), 'downloadWorkspaceBackup')
      .mockImplementationOnce(() => { throw new Error('下载失败') })
      .mockImplementation(() => {})
    await start()
    const settings = await openTool('settings')
    await open()
    window.dispatchEvent(new CustomEvent(storageWriteErrorEvent, { detail: { key: taskKey } }))
    await nextTick()
    await app.get('.notification-alerts .storage-error-export').trigger('click')
    await vi.waitFor(() => expect(app.get('.notification-alerts').text()).toContain('下载失败'))
    expect(app.find('.notification-group').exists()).toBe(false)
    await app.get('.notification-alerts .storage-error-export').trigger('click')
    await loaded(messageButton)
    expect(download).toHaveBeenCalledTimes(2)
    expect(app.get('.notification-group').text()).toContain('已发起备份下载')
    await app.get(messageButton).trigger('click')
    expect(app.find(center).exists()).toBe(false)
    expect(app.findAll('.window-frame')).toHaveLength(1)
    expect(settings.get('[data-section=data]').attributes('aria-current')).toBe('true')
  })

  it('yields to a delayed desktop recovery without mounting a second recovery reader', async () => {
    vi.stubGlobal('indexedDB', {})
    const before = intent.readTransactionValues()
    let resolve!: (value: intent.TransactionIntent) => void
    const pending = new Promise<intent.TransactionIntent>(done => { resolve = done })
    const read = vi.spyOn(intent, 'readIntent').mockReturnValue(pending)
    await start()
    await open()
    resolve({ id: 'late', before, after: before, createdAt: 1 })
    await loaded('.recovery-panel')
    expect(read).toHaveBeenCalledOnce()
    expect(app.find(center).exists()).toBe(false)
    expect(document.activeElement).toBe(app.get('.recovery-panel').element)
    expect(app.get('.menu-bar').attributes('inert')).toBeDefined()
    key('Escape')
    await nextTick()
    expect(app.find('.recovery-panel').exists()).toBe(true)
  })

  it('moves the same live shelf out of a covered compact desktop and back, retaining the draft', async () => {
    vi.stubGlobal('innerWidth', 320)
    vi.stubGlobal('innerHeight', 568)
    localStorage.setItem(preferences, JSON.stringify({ homeWidgetIds: ['todo-summary', 'focus-timer-summary'] }))
    await start()
    const shelf = app.get('.desktop-layer .home-widget-shelf')
    const draft = shelf.get<HTMLInputElement>('.widget-todo-add input')
    await draft.setValue('保留未提交的草稿')
    await app.get(finder).trigger('click')
    await loaded('.finder.active')
    expect(shelf.attributes('inert')).toBeDefined()
    for (let i = 0; i < 2; i++) {
      await open()
      expect(app.get('.notification-center .home-widget-shelf').element).toBe(shelf.element)
      expect(app.find('.space-content .widget-placeholder').exists()).toBe(true)
      expect(shelf.element.closest('[inert]')).toBeNull()
      expect(app.findAll('.home-widget-shelf')).toHaveLength(1)
      expect(app.findAll('.focus-timer-summary')).toHaveLength(1)
      expect(app.get('.desktop-windows').attributes('inert')).toBeDefined()
      await app.get(close).trigger('click')
      expect(app.get('.desktop-layer .home-widget-shelf').element).toBe(shelf.element)
      expect(app.find('.widget-placeholder').exists()).toBe(false)
      expect(shelf.attributes('inert')).toBeDefined()
      expect(shelf.get('.widget-todo-add input').element).toBe(draft.element)
      expect(draft.element.value).toBe('保留未提交的草稿')
    }
    await open()
    await shelf.get('.home-widget-title').trigger('click')
    await loaded('.tool-window.active[data-panel=todos]')
    expect(app.find(center).exists()).toBe(false)
    expect(app.get('.desktop-layer .home-widget-shelf').element).toBe(shelf.element)
    expect(app.get('.window-frame.active').element.contains(document.activeElement)).toBe(true)
  })

  it('bounds local task notifications, reveals the selected record and forgets notices on remount', async () => {
    localStorage.setItem(taskKey, JSON.stringify(['a','b','c','d'].map(id => ({ id, title: 'Task ' + id, done: false }))))
    await start()
    const todos = await openTool('todos')
    for (const button of todos.findAll('.todo-check')) await button.trigger('click')
    await todos.get('.collection-search input').setValue('no results')
    expect(app.get(trigger).classes()).toContain('has-notices')
    await open()
    expect(app.findAll('.notification-group')).toHaveLength(1)
    const messages = app.findAll(messageButton)
    expect(messages.map(button => button.get('span').text())).toEqual(['已完成 · Task d', '已完成 · Task c', '已完成 · Task b'])
    expect(messages[0]!.get('time').text()).toMatch(/^\d{2}:\d{2}$/)
    await messages[1]!.trigger('click')
    await flushPromises()
    expect(app.find(center).exists()).toBe(false)
    expect(todos.get('.spotlight-target').attributes('data-todo-id')).toBe('c')
    expect(document.activeElement).toBe(todos.get('.spotlight-target .todo-check').element)
    await open()
    expect(app.findAll(messageButton)).toHaveLength(3)
    app.unmount()
    await start()
    await open()
    expect(app.find('.notification-group').exists()).toBe(false)
    expect(app.get('.notification-empty').text()).toContain('本次会话')
  })

  it('groups completed focus rounds and tasks, preserving live save warnings through both clear actions', async () => {
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    localStorage.setItem('inftab.focus-timer.v1', JSON.stringify({ endsAt: now + 60_000, completedSessions: 3 }))
    localStorage.setItem(preferences, JSON.stringify({ homeWidgetIds: ['todo-summary'] }))
    localStorage.setItem(taskKey, JSON.stringify([{ id: 't', title: 'Check', done: false }]))
    await start()
    // Completing the task below legitimately clears a warning for its own key.
    const detail = { key: 'inftab.notes.v1', conflict: true }
    window.dispatchEvent(new CustomEvent(storageWriteErrorEvent, { detail }))
    await nextTick()
    const warning = app.get('.storage-error-toast').element
    await open()
    expect(app.get('.notification-focus').text()).toContain('专注 · 进行中')
    expect(app.get('.notification-center [role=alert]').element).toBe(warning)
    expect(warning.closest('[inert]')).toBeNull()
    await app.get('.notification-center [data-todo-id=t]').setValue(true)
    clock.mockReturnValue(now + 61_000)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(app.findAll('.notification-group')).toHaveLength(2))
    expect(app.get('.notification-focus').text()).toContain('长休息 · 待开始')
    expect(app.get('.notification-focus').text()).toContain('已完成 4 轮专注')
    await app.get('[aria-label="清除待办事项通知"]').trigger('click')
    expect(document.activeElement).toBe(app.get(close).element)
    expect(app.get('.notification-group').text()).toContain('已完成一轮专注')
    expect(app.get('.notification-center [role=alert]').text()).toContain('未安全保存')
    await app.get('.notification-panel > header button').trigger('click')
    expect(app.find('.notification-group').exists()).toBe(false)
    expect(app.get(trigger).classes()).not.toContain('has-notices')
    expect(app.get('.notification-center .storage-error-export').text()).toBe('导出备份')
    await app.get('.notification-focus').trigger('click')
    await loaded('.tool-window.active[data-panel=focus-timer] .focus-timer-phase')
    expect(app.get('.focus-timer-phase').text()).toBe('长休息')
    expect(app.get('.storage-error-toast').element).toBe(warning)
    expect(warning.closest('[inert]')).toBeNull()
    await open()
    expect(app.get('.notification-center [role=alert]').element).toBe(warning)
    window.dispatchEvent(new CustomEvent(storageWriteSuccessEvent, { detail }))
    await nextTick()
    expect(app.find('.storage-error-toast').exists()).toBe(false)
    window.dispatchEvent(new CustomEvent(storageWriteErrorEvent, { detail }))
    await nextTick()
    expect(app.get('.notification-center .storage-error-toast').text()).toContain('未安全保存')
    await app.get(close).trigger('click')
    expect(app.get('.storage-error-toast').text()).toContain('未安全保存')
  })
})

it('pins, resizes and removes a desktop clock independently of the menu bar clock', async () => {
  const widget = '[data-widget-id="clock-summary"]'
  const menuClock = '.menu-bar .home-clock'
  const toggleMenuClock = async () => {
    await app.get('[data-menu="控制中心"]').trigger('click')
    await app.get('[data-control="showClock"]').trigger('click')
    await app.get('[data-menu="控制中心"]').trigger('click')
  }
  await start()
  await loaded(menuClock)
  expect(app.find(widget).exists()).toBe(false)
  const settings = await openTool('settings')
  await settings.get('[data-section="components"]').trigger('click')
  await settings.get('[aria-label="显示时钟小组件"]').setValue(true)
  await settings.get('.close').trigger('click')
  await loaded(widget + ' .clock-time')
  const card = app.get(widget)
  expect(card.get('.home-widget-title-static').text()).toBe('时钟')
  expect(card.get('time').text()).toBe(app.get(menuClock).text())
  await toggleMenuClock()
  expect(app.find(menuClock).exists()).toBe(false)
  await card.get('[aria-label="将时钟加宽"]').trigger('click')
  expect(card.classes()).toContain('home-widget-card-wide')
  await card.get('[aria-label="将时钟扩展为整行"]').trigger('click')
  expect(card.classes()).toContain('home-widget-card-full')

  app.unmount()
  await start()
  await loaded(widget + ' .clock-date')
  expect(app.find(menuClock).exists()).toBe(false)
  expect(app.get(widget).classes()).toContain('home-widget-card-full')
  await app.get('[aria-label="将时钟恢复标准宽度"]').trigger('click')
  expect(app.get(widget).classes()).not.toContain('home-widget-card-full')
  await toggleMenuClock()
  await loaded(menuClock)
  await app.get('[aria-label="移除时钟"]').trigger('click')
  expect(app.find(widget).exists()).toBe(false)
  expect(app.find(menuClock).exists()).toBe(true)
  window.dispatchEvent(new Event('pagehide'))
  expect(JSON.parse(localStorage.getItem(preferences)!)).toMatchObject({ showClock: true, homeWidgetIds: [] })
})

it('keeps the actual todo count accessible and caps the same badge on all three surfaces', async () => {
  localStorage.setItem(preferences, JSON.stringify({dockItemIds:['todos']}))
  await start()
  await app.get(pad).trigger('click')
  await loaded('.shortcut-grid-wrap')
  await app.get('.launchpad-filter input').setValue('待办事项')
  const surfaces = ['.desktop-icon[data-item-id="todos"]','[data-dock-item-id="todos"]','.shortcut-cell[data-item-id="todos"] .shortcut-open']
  for (const count of [1, 99, 100, 0]) {
    const key = 'inftab.todos.v1'
    const oldValue = localStorage.getItem(key)
    const newValue = JSON.stringify(Array.from({length:count+1},(_,i)=>({id:'task'+i,title:'任务'+i,done:i===count})))
    localStorage.setItem(key,newValue)
    window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue}))
    await flushPromises()
    for (const selector of surfaces) {
      const button = app.get(selector)
      expect(button.attributes('aria-label')).toBe((selector.startsWith('.desktop') ? '' : '打开') + '待办事项' + (count ? `，${count} 项未完成` : ''))
      expect(button.findAll('.shortcut-badge').map(b=>b.text())).toEqual(count ? [count>99 ? '99+' : String(count)] : [])
    }
  }
})

it('clears the badged Launchpad ghost and Dock insertion on blur without committing a delayed release', async () => {
  localStorage.setItem(preferences, JSON.stringify({dockItemIds:['notes']}))
  localStorage.setItem('inftab.todos.v1', JSON.stringify(Array.from({length:100},(_,i)=>({id:'task'+i,title:'任务'+i,done:false}))))
  await start()
  await app.get(pad).trigger('click')
  await loaded('.shortcut-grid-wrap')
  await app.get('.launchpad-filter input').setValue('待办事项')
  const pin = app.get('[data-dock-item-id="notes"]').element
  Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>pin})
  try {
    const cell = app.get('.shortcut-cell[data-item-id="todos"]')
    const pointer = (type:string, x:number) => Object.assign(new Event(type, {bubbles:true,cancelable:true}), {
      pointerId:1,pointerType:'mouse',button:0,clientX:x,clientY:20,
    })
    cell.element.dispatchEvent(pointer('pointerdown',10))
    window.dispatchEvent(pointer('pointermove',35))
    await nextTick()
    expect(app.get('.shortcut-drag-ghost .shortcut-badge').text()).toBe('99+')
    expect(app.get('.dock-drop-before [data-dock-item-id]').element).toBe(pin)
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(pointer('pointerup',35))
    await nextTick()
    expect(app.find('.shortcut-drag-ghost,.dock-drop-before,.dock-dragging').exists()).toBe(false)
    expect(app.findAll('[data-dock-item-id]').map(b=>b.attributes('data-dock-item-id'))).toEqual(['notes'])
  } finally {
    Reflect.deleteProperty(document,'elementFromPoint')
  }
})

it('restores a pinned tool once, keeping the draft and the Dock dot across Launchpad', async () => {
  localStorage.setItem(preferences, JSON.stringify({dockItemIds:['todos']}))
  await start()
  await app.get('[data-dock-item-id="todos"]').trigger('click')
  await loaded('.tool-window .inline-add input')
  const input = app.get<HTMLInputElement>('.tool-window .inline-add input')
  await input.setValue('unsaved')
  expect(app.findAll('.dock-running-dot')).toHaveLength(1)
  expect(app.findAll('[data-window]')).toHaveLength(0)
  await app.get(pad).trigger('click')
  await loaded('.launchpad')
  key('q')
  await nextTick()
  expect(app.get<HTMLInputElement>('.launchpad-filter input').element.value).toBe('q')
  await app.get('[data-dock-item-id="todos"]').trigger('click')
  await flushPromises()
  expect(app.find('.launchpad').exists()).toBe(false)
  expect(app.get('.tool-window .inline-add input').element).toBe(input.element)
  expect(input.element.value).toBe('unsaved')
  await app.get('.tool-window .close').trigger('click')
  await flushPromises()
  expect(app.findAll('.dock-running-dot')).toHaveLength(0)
})

it('uses the desktop context menu for arranging and pins, leaving launch order unchanged', async () => {
  await start()
  const stored = localStorage.getItem('inftab.launcher-order.v1')
  await app.get('.desktop-canvas').trigger('contextmenu')
  expect(app.get('.desktop-menu').text()).toContain('整理图标')
  await app.get('.desktop-menu [aria-pressed]').trigger('click')
  await app.get('.desktop-icon[data-item-id="notes"]').trigger('keydown', {key:'ContextMenu'})
  await app.findAll('.desktop-menu button').find(b => b.text().includes('固定到 Dock'))!.trigger('click')
  window.dispatchEvent(new Event('pagehide'))
  expect(app.find('[data-dock-item-id="notes"]').exists()).toBe(true)
  expect(JSON.parse(localStorage.getItem('inftab.home-workspaces.v1')!)[0].desktop.snap).toBe(false)
  expect(localStorage.getItem('inftab.launcher-order.v1')).toBe(stored)
})

it('refuses to enable replay when a journaled key contains an unrelated value', async () => {
  vi.stubGlobal('indexedDB', {})
  const before = intent.readTransactionValues()
  vi.spyOn(intent,'readIntent').mockResolvedValue({ id:'test', before, after:before, createdAt:1 })
  localStorage.setItem('inftab.shortcuts.v1','[]')
  await start()
  await loaded('.recovery-panel')
  expect(app.get('.recovery-panel').text()).toContain('禁止自动回放')
  expect(app.findAll('.recovery-panel button:disabled')).toHaveLength(2)
  expect(localStorage.getItem('inftab.shortcuts.v1')).toBe('[]')
})

async function openTool(id: string) {
  await app.get(`.desktop-icon[data-item-id="${id}"]`).trigger('click')
  const selector = `.window-frame[data-panel="${id}"]`
  await loaded(selector + ' .tool-content > :not(.panel-loading)')
  return app.get(selector)
}

it('shares a single settings window across the Dock, desktop and menu, retaining the pane and draft', async () => {
  localStorage.setItem(preferences, JSON.stringify({ dockItemIds: ['settings'] }))
  await start()
  const dock = app.get<HTMLButtonElement>('.home-dock [data-panel=settings]')
  expect(dock.attributes('data-running')).toBeUndefined()
  await dock.trigger('click')
  await loaded('.settings-content')
  const settings = app.get('.window-frame[data-panel=settings]')
  expect(settings.classes()).toContain('active')
  expect(settings.findAll('.window-resize-edge')).toHaveLength(8)
  dock.element.focus()
  await dock.trigger('click')
  await flushPromises()
  expect(document.activeElement).toBe(settings.element)
  expect(dock.find('.dock-running-dot').exists()).toBe(true)
  expect(app.findAll('.home-dock [data-panel=settings]')).toHaveLength(1)
  await settings.get('[data-section=search]').trigger('click')
  const input = settings.get<HTMLInputElement>('.custom-engine-form input')
  await input.setValue('draft')
  const notes = await openTool('notes')
  expect(settings.classes()).not.toContain('active')
  expect(notes.classes()).toContain('active')
  await settings.get('.window-title').trigger('pointerdown')
  expect(settings.classes()).toContain('active')
  await settings.get('.maximize').trigger('click')
  expect(settings.classes()).toContain('maximized')
  await settings.get('.minimize').trigger('click')
  expect(settings.attributes('inert')).toBeDefined()
  expect(notes.classes()).toContain('active')
  expect(dock.attributes('data-running')).toBe('true')
  await dock.trigger('click')
  expect(settings.classes()).toContain('active')
  expect(settings.attributes('inert')).toBeUndefined()
  expect(settings.classes()).toContain('maximized')
  await settings.get('.maximize').trigger('click')
  await openTool('settings')
  await app.get('[data-menu=Inftab]').trigger('click')
  await app.get('[role=menuitem]').trigger('click')
  await flushPromises()
  expect(app.findAll('.window-frame')).toHaveLength(2)
  expect(app.get('.settings-content .custom-engine-form input').element).toBe(input.element)
  expect(input.element.value).toBe('draft')
  expect(settings.get('[aria-current=true]').attributes('data-section')).toBe('search')
  await app.get('.desktop-icon[data-item-id=wallpapers]').trigger('click')
  await flushPromises()
  expect(settings.get('[aria-current=true]').attributes('data-section')).toBe('wallpaper')
  await settings.get('.close').trigger('click')
  expect(notes.classes()).toContain('active')
  expect(dock.attributes('data-running')).toBeUndefined()
  expect(dock.find('.dock-running-dot').exists()).toBe(false)
})

it('reports the ninth window without evicting any tool and accepts an existing singleton at capacity', async () => {
  const panels = ['history', 'bookmarks', 'notes', 'todos', 'countdowns', 'calendar', 'calculator', 'habits']
  sessionStorage.setItem(session, JSON.stringify({ windows: panels.map(panelId => ({ panelId, minimized: true })) }))
  await start()
  await loaded('.window-frame[data-panel=bookmarks]')
  await app.get('.desktop-icon[data-item-id=settings]').trigger('click')
  await loaded('.desktop-windows .window-limit')
  expect(app.get('.desktop-windows .window-limit').text()).toContain('最多打开 8 个窗口')
  expect(app.find('.window-frame[data-panel=settings]').exists()).toBe(false)
  const history = await openTool('history')
  expect(history.classes()).toContain('active')
  expect(app.find('.desktop-windows .window-limit').exists()).toBe(false)
  expect(app.findAll('.window-frame')).toHaveLength(8)
  await history.get('.close').trigger('click')
  const settings = await openTool('settings')
  await settings.get('.minimize').trigger('click')
  await flushPromises()
  const saved = JSON.parse(sessionStorage.getItem(session)!)
  expect(saved.windows).toHaveLength(8)
  expect(saved.windows.at(-1)).toMatchObject({ panelId: 'settings', minimized: true })
  app.unmount()
  await start()
  await loaded('.settings-content')
  expect(app.get('.window-frame[data-panel=settings]').attributes('inert')).toBeDefined()
  await app.get('.home-dock [data-panel=settings]').trigger('click')
  expect(app.get('.window-frame.active').attributes('data-panel')).toBe('settings')
})

it('keeps browser permissions opt-in on restore and drops both data sets on revocation while minimized', async () => {
  type Listener = (event: { permissions: string[] }) => void
  const callbacks = new Set<Listener>()
  const removed = { addListener: (fn: Listener) => callbacks.add(fn), removeListener: (fn: Listener) => callbacks.delete(fn) }
  const request = vi.fn().mockResolvedValue(true)
  const getTree = vi.fn().mockResolvedValue([{ id: 'root', title: '', children: [{ id: 'one', title: 'Local bookmark', url: 'https://one.example/' }] }])
  const search = vi.fn().mockResolvedValue([{ id: 'two', title: 'Local history', url: 'https://two.example/', lastVisitTime: 100 }])
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension-id' },
    permissions: { contains: vi.fn().mockResolvedValue(false), request, onRemoved: removed },
    bookmarks: { getTree }, history: { search },
  })
  sessionStorage.setItem(session, JSON.stringify({ windows: [{ panelId: 'bookmarks' }, { panelId: 'history' }] }))
  await start()
  await loaded('.bookmark-permission')
  await loaded('.history-permission')
  expect(request).not.toHaveBeenCalled()
  expect(getTree).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
  for (const [id, selector] of [['history', '.history-permission'], ['bookmarks', '.bookmark-permission']]) {
    const frame = app.get(`.window-frame[data-panel="${id}"]`)
    await frame.get(selector + ' button').trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledWith({ permissions: [id] })
    await frame.get('.minimize').trigger('click')
    expect(app.get(`.home-dock [data-panel="${id}"]`).attributes('data-running')).toBe('true')
  }
  expect(app.text()).toContain('Local bookmark')
  expect(app.text()).toContain('Local history')
  callbacks.forEach(fn => fn({ permissions: ['history', 'bookmarks'] }))
  await nextTick()
  expect(app.text()).not.toContain('Local bookmark')
  expect(app.text()).not.toContain('Local history')
  await app.get('.home-dock [data-panel=history]').trigger('click')
  await loaded('.history-permission')
  expect(request).toHaveBeenCalledTimes(2)
  expect(sessionStorage.getItem(session)).not.toContain('Local')
  await app.get('.window-frame.active .close').trigger('click')
  expect(app.find('.home-dock [data-panel=history]').exists()).toBe(false)
  expect(callbacks.size).toBe(1)
})

async function spotlight(text: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, cancelable: true }))
  await loaded('.spotlight input')
  const input = app.get('.spotlight input')
  await input.setValue(text)
  return input
}

it('uses Spotlight to activate existing notes, reveal a filtered task, and switch workspace', async () => {
  localStorage.setItem('inftab.notes.v1', JSON.stringify([
    { id: 'n1', title: 'One', body: '', updatedAt: 1 },
    { id: 'n2', title: 'Two', body: 'UniqueBody', updatedAt: 2 },
  ]))
  localStorage.setItem('inftab.todos.v1', JSON.stringify([{ id: 't1', title: 'UniqueTask', done: true }]))
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    { id: 'default', name: '主页', itemIds: [] }, { id: 'work', name: 'UniqueSpace', itemIds: [] },
  ]))
  await start()
  const notes = await openTool('notes')
  await notes.get('.collection-search input').setValue('absent')
  await notes.get('.minimize').trigger('click')
  const todos = await openTool('todos')
  await todos.get('.collection-search input').setValue('no matches')
  const input = await spotlight('UniqueBody')
  for (const selector of ['.menu-bar', '.desktop-layer', '.desktop-windows', '.home-dock']) {
    expect(app.get(selector).attributes('inert')).toBeDefined()
  }
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(app.find('.spotlight').exists()).toBe(false)
  expect(notes.classes()).toContain('active')
  expect(notes.get<HTMLInputElement>('.note-title').element.value).toBe('Two')
  expect(notes.get('[aria-current=true]').text()).toContain('Two')
  await (await spotlight('UniqueTask')).trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(todos.classes()).toContain('active')
  expect(todos.get('.spotlight-target').text()).toContain('UniqueTask')
  expect(document.activeElement).toBe(todos.get('.spotlight-target .todo-check').element)
  await (await spotlight('UniqueSpace')).trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(app.get('.home-workspace-trigger').text()).toContain('UniqueSpace')
  expect(app.findAll('.window-frame')).toHaveLength(2)
  expect(todos.attributes('inert')).toBeDefined()
  expect(notes.attributes('inert')).toBeDefined()
  expect(sessionStorage.getItem('inftab.spotlight-recent.v1')).toBeNull()
})

it('only searches the web after explicit selection and uses the current mode and engine', async () => {
  localStorage.setItem(preferences, JSON.stringify({ engine: 'google', mode: 'photos', visibleSearchModes: ['html', 'photos'], openSearchInNewTab: true }))
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  await start()
  const input = await spotlight('rare & unique')
  await input.trigger('keydown', { key: 'Enter' })
  expect(open).not.toHaveBeenCalled()
  await input.trigger('keydown', { key: 'ArrowDown' })
  await input.trigger('keydown', { key: 'Enter' })
  expect(open).toHaveBeenCalledExactlyOnceWith('https://www.google.com/search?tbm=isch&q=rare%20%26%20unique', '_blank', 'noopener,noreferrer')
  expect(app.find('.spotlight').exists()).toBe(false)
})

it('keeps theme, configuration migration and shortcut management available in their settings panes', async () => {
  await start()
  const frame = await openTool('settings')
  const action = async (label: string) => {
    await frame.findAll('button').find(button => button.text() === label)!.trigger('click')
    await vi.dynamicImportSettled()
  }
  await action('打开主题编辑器')
  const editor = frame.get('.custom-theme-editor')
  expect(editor.isVisible()).toBe(true)
  await frame.get('[data-section=data]').trigger('click')
  expect(editor.isVisible()).toBe(false)
  await action('打开配置迁移')
  await action('打开数据管理')
  expect(frame.get('.config-migration').isVisible()).toBe(true)
  expect(frame.get('.shortcut-manager').isVisible()).toBe(true)
  expect(frame.get('.import-backup-button').isVisible()).toBe(true)
  await frame.get('.minimize').trigger('click')
  await app.get('.home-dock [data-panel=settings]').trigger('click')
  expect(frame.get('.config-migration').isVisible()).toBe(true)
  await frame.get('[data-section=appearance]').trigger('click')
  expect(frame.get('.custom-theme-editor').element).toBe(editor.element)
  expect(editor.isVisible()).toBe(true)
})

it('preserves the original focus and keeps Launchpad inert during a Spotlight shortcut', async () => {
  await start()
  await app.get(pad).trigger('click')
  await loaded('.launchpad-filter input')
  const opener = app.get<HTMLInputElement>('.launchpad-filter input')
  opener.element.focus()
  await opener.trigger('keydown', { key: 'p', metaKey: true, shiftKey: true })
  expect(app.get('.spotlight').attributes('open')).toBeDefined()
  expect(app.get('.launchpad').attributes('inert')).toBeDefined()
  await loaded('.spotlight input')
  await app.get('.spotlight-close').trigger('click')
  await flushPromises()
  expect(document.activeElement).toBe(opener.element)
  expect(app.get('.launchpad').attributes('inert')).toBeUndefined()
  expect(app.get('.desktop-layer').attributes('inert')).toBeDefined()
})

it('routes wheel input from the Launchpad grid, preserves vertical overflow and follows page dots', async () => {
  localStorage.setItem(preferences, JSON.stringify({ columns: 2, rows: 1, pageTransitionMs: 0 }))
  await start()
  await app.get(pad).trigger('click')
  await loaded('.page-dot')
  const pages = app.get<HTMLElement>('.launchpad-pages').element
  const grid = app.get('.shortcut-grid-viewport').element
  const wheel = (deltaY: number, deltaX = 0) => {
    const event = new WheelEvent('wheel', { deltaY, deltaX, bubbles: true, cancelable: true })
    grid.dispatchEvent(event)
    return event.defaultPrevented
  }
  const current = () => app.get('.page-dot[aria-current=page]').attributes('aria-label')
  expect(wheel(70)).toBe(true)
  expect(wheel(60)).toBe(true)
  await nextTick()
  expect(current()).toBe('第2页')
  expect(wheel(-30)).toBe(true)
  await nextTick()
  expect(current()).toBe('第2页')
  Object.defineProperties(pages, { clientHeight: { value: 100 }, scrollHeight: { value: 200 } })
  expect(wheel(100)).toBe(false)
  await nextTick()
  expect(current()).toBe('第2页')
  expect(wheel(0, -100)).toBe(true)
  await nextTick()
  expect(current()).toBe('第1页')
  await app.get('.page-dot[aria-label="第2页"]').trigger('click')
  expect(current()).toBe('第2页')
  expect(app.get('.shortcut-page[aria-hidden=false]').attributes('data-page-index')).toBe('1')
})

it('wraps a three-column Launchpad from its one-site final page and restores the same focus slot', async () => {
  vi.stubGlobal('innerWidth', 390)
  localStorage.setItem(preferences, JSON.stringify({
    columns: 3, rows: 1, pageTransitionMs: 0, hiddenLauncherIds: ['countdowns', 'habits', 'history'],
  }))
  localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: 500 }, (_, i) => ({
    id: 'grid-' + i, title: 'Site ' + i, url: 'https://example.com/' + i, color: '#467d68', mark: 'S',
  }))))
  await start()
  await app.get(pad).trigger('click')
  await loaded('.page-dot[aria-label="第170页"]')
  await app.get('.page-dot[aria-label="第170页"]').trigger('click')
  const active = '.shortcut-page[aria-hidden=false]'
  expect(app.findAll(active + ' .shortcut-cell').map(cell => cell.attributes('data-item-id'))).toEqual(['grid-499'])
  const last = app.get<HTMLButtonElement>(active + ' .shortcut-open')
  last.element.focus()
  await last.trigger('keydown', { key: 'ArrowRight' })
  await nextTick()
  expect(app.get(active).attributes('data-page-index')).toBe('0')
  expect(app.findAll('.shortcut-page[inert]')).toHaveLength(2)
  expect(document.activeElement).toBe(app.get(active + ' [data-item-id="weather"] .shortcut-open').element)
})

it('closes only the shortcut menu on Escape and keeps its opener on the active Launchpad page', async () => {
  await start()
  await app.get(pad).trigger('click')
  const selector = '.shortcut-page[aria-hidden="false"] [data-item-id="jd"] .shortcut-open'
  await loaded(selector)
  const opener = app.get<HTMLButtonElement>(selector)
  opener.element.focus()
  await opener.trigger('keydown', { key: 'F10', shiftKey: true })
  await loaded('.shortcut-context-menu [role=menuitem]')
  expect(document.activeElement).toBe(app.get('.shortcut-context-menu [role=menuitem]').element)
  await app.get('.shortcut-context-menu [role=menuitem]').trigger('keydown', { key: 'Escape' })
  await flushPromises()
  expect(app.find('.shortcut-context-menu').exists()).toBe(false)
  expect(app.get(selector).element).toBe(opener.element)
  expect(document.activeElement).toBe(opener.element)
  await opener.trigger('keydown', { key: 'Escape' })
  expect(app.find('.launchpad').exists()).toBe(false)
})

it.each(['Space button', 'F3', 'tool'])('hands off focus after Launchpad leaves via %s', async destination => {
  // Load DesktopWindows first so a slow first import cannot mask the race.
  sessionStorage.setItem(session, JSON.stringify({ windows: [{ workspaceId: 'default', spaceId: 'default' }] }))
  vi.stubEnv('VITEST', '') // Exercise the production Launchpad leave hook.
  try {
    app = mount(MacShell, { attachTo: document.body, global: { stubs: { transition: false } } })
  } finally { vi.unstubAllEnvs() }
  await loaded('.finder.active')
  await loaded(pad)
  const opener = app.get<HTMLButtonElement>(pad)
  opener.element.focus()
  await opener.trigger('click')
  await loaded('.launchpad:not(.launchpad-enter-active) .shortcut-open')
  const space = app.get<HTMLButtonElement>('.mission-control-trigger')
  if (destination === 'Space button') {
    space.element.focus()
    await space.trigger('click')
  } else if (destination === 'F3') key('F3')
  else await app.get('.launchpad [data-item-id="todos"] .shortcut-open').trigger('click')

  await loaded('.desktop-layer:not([inert])')
  expect(app.find('.launchpad').exists()).toBe(false)
  const target = destination === 'tool' ? '.tool-window.active' : '.mission-space.is-active .mission-space-card'
  await loaded(target)
  expect(document.activeElement).toBe(app.get(target).element)
  if (destination === 'Space button') {
    await app.get(target).trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(document.activeElement).toBe(space.element)
  }
})

it('recovers window focus when the first tool mounts after Launchpad and cannot focus during entry', async () => {
  app = mount(MacShell, { attachTo: document.body, global: { stubs: { transition: false } } })
  await loaded(finder)
  await app.get(finder).trigger('click')
  await loaded('.finder.active')
  await app.get(pad).trigger('click')
  await loaded('.launchpad .shortcut-open')
  // A cold ToolWindow import can finish after the Launchpad leave hook.
  // Model a browser declining focus until the entering window is visible.
  const focus = HTMLElement.prototype.focus
  let refused = false
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    if (this.matches('.tool-window.mac-window-enter-active')) { refused = true; return }
    focus.call(this, options)
  })
  await app.get('.launchpad [data-item-id="todos"] .shortcut-open').trigger('click')
  await loaded('.tool-window.active:not(.mac-window-enter-active)')
  expect(refused).toBe(true)
  expect(document.activeElement).toBe(app.get('.tool-window.active').element)
  await app.get('.tool-window .close').trigger('click')
  await nextTick()
  expect(document.activeElement).toBe(app.get('.finder.active').element)
})

it('isolates Mission Control, returns focus to the opener and keeps Finder browsing independent of its Space', async () => {
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    { id: 'default', name: '主页', itemIds: [] }, { id: 'work', name: '工作', itemIds: [] },
  ]))
  sessionStorage.setItem(session, JSON.stringify({ windows: [{ workspaceId: 'default', spaceId: 'default', browseWorkspaceId: 'default' }] }))
  await start()
  await loaded('.finder')
  const icon = app.get<HTMLButtonElement>('.desktop-icon')
  icon.element.focus()
  await icon.trigger('keydown', { key: 'ArrowUp', ctrlKey: true })
  await loaded('.mission-control')
  expect(app.get('.desktop-shell').attributes('inert')).toBeDefined()
  expect(app.get('.home-dock').attributes('inert')).toBeDefined()
  expect(app.get('.finder').element.closest('[inert]')).toBeTruthy()
  const card = app.get('[data-window-id="1"]')
  await card.trigger('keydown', { key: 'ContextMenu' })
  await nextTick()
  const choices = app.findAll('.mission-window-menu button')
  expect(document.activeElement).toBe(choices[0]!.element)
  await choices[1]!.trigger('click')
  expect(document.activeElement).toBe(card.element)
  expect(JSON.parse(sessionStorage.getItem(session)!).windows[0]).toMatchObject({
    workspaceId: 'default', browseWorkspaceId: 'default', spaceId: 'work',
  })
  expect(app.get('.home-workspace-trigger').text()).toBe('主页')
  await card.trigger('keydown', { key: 'F4' })
  expect(app.find('.launchpad').exists()).toBe(false)
  await card.trigger('keydown', { key: 'Escape' })
  await nextTick()
  expect(app.find('.mission-control').exists()).toBe(false)
  expect(document.activeElement).toBe(icon.element)
  key('F3')
  await loaded('.mission-control')
  await app.get('[data-window-id="1"]').trigger('keydown', {key:'Enter'})
  await nextTick()
  expect(app.get('.home-workspace-trigger').text()).toBe('工作')
  expect(document.activeElement).toBe(app.get('.finder').element)
})

it('creates and renames a Space, edits only its layout and reverts to global through Mission Control', async () => {
  await start()
  const trigger = app.get<HTMLButtonElement>('.mission-control-trigger')
  const open = async () => {
    trigger.element.focus()
    await trigger.trigger('click')
    await loaded('.mission-control')
  }
  await open()
  await app.get('.mission-space-add').trigger('click')
  await app.get('[data-space-name]').setValue('工作')
  await app.get('.mission-space-form').trigger('submit')
  await nextTick()
  expect(trigger.text()).toBe('工作')
  expect(document.activeElement).toBe(trigger.element)
  await open()
  await app.get('.mission-space.is-active .mission-space-more').trigger('click')
  await app.get('.mission-space-menu button').trigger('click')
  await app.get('[data-space-name]').setValue('项目')
  await app.get('.mission-space-form').trigger('submit')
  expect(trigger.text()).toBe('项目')
  for (const inherit of [false, true]) {
    if (inherit) await open()
    await app.get('.mission-layout').trigger('click')
    await loaded('.layout-editor')
    expect(app.find('.mission-control').exists()).toBe(false)
    expect(app.get('.layout-editor').text()).toContain('项目')
    await app.get('.editor-check input').setValue(inherit)
    if (!inherit) await app.get('[aria-label="每行图标"]').setValue('4')
    await app.findAll('.layout-editor button').find(button => button.text() === '保存布局与组件')!.trigger('click')
    await vi.waitFor(() => expect(app.find('.layout-editor').exists()).toBe(false))
    window.dispatchEvent(new Event('pagehide'))
    const [home, work] = JSON.parse(localStorage.getItem('inftab.home-workspaces.v1')!)
    expect(home.layout).toBeUndefined()
    expect(work.layout?.columns).toBe(inherit ? undefined : 4)
  }
})

it('slides ordered Spaces without rebuilding the desktop and clears motion when reduced', async () => {
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    { id: 'default', name: '主页', itemIds: [] }, { id: 'work', name: '工作', itemIds: [] }, { id: 'later', name: '稍后', itemIds: [] },
  ]))
  await start()
  await app.get(finder).trigger('click')
  await loaded('.finder')
  const finderRoot = app.get('.finder').element
  const finderQuery = app.get<HTMLInputElement>('[aria-label="搜索 Finder"]')
  await finderQuery.setValue('space draft')
  const desktop = app.get('.desktop-shell').element
  const content = app.get('.space-content').element as HTMLElement & { animate?: ReturnType<typeof vi.fn> }
  const cancel = vi.fn()
  const animate = vi.fn(() => ({ cancel, onfinish: undefined }))
  Object.assign(content, { animate })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: no-preference)' }))
  await app.get('.mission-control-trigger').trigger('click')
  await loaded('.mission-control')
  await app.get('[data-space-id="work"] .mission-space-card').trigger('click')
  await nextTick()
  expect(app.get('.desktop-shell').element).toBe(desktop)
  expect(app.get('.finder').element).toBe(finderRoot)
  expect(app.get<HTMLInputElement>('[aria-label="搜索 Finder"]').element).toBe(finderQuery.element)
  expect(finderQuery.element.value).toBe('space draft')
  expect(animate).toHaveBeenCalledWith(
    [expect.objectContaining({ transform: 'translateX(100%)' }), expect.objectContaining({ transform: 'translateX(0)' })],
    expect.objectContaining({ duration: 220 }),
  )
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
  await app.get('.mission-control-trigger').trigger('click')
  await loaded('.mission-control')
  await app.get('[data-space-id="default"] .mission-space-card').trigger('click')
  await nextTick()
  expect(cancel).toHaveBeenCalledOnce()
  expect(content.style.transform).toBe('')
  expect(finderQuery.element.value).toBe('space draft')
  expect(document.activeElement).toBe(finderRoot)
})

it('uses the same full Dock for desktop, Finder, Dock and Launchpad drops, and cancels without writes', async () => {
  const links = Array.from({ length:25 }, (_, i) => ({
    id: 'pin'+i, title: '入口'+i, url: `https://pin${i}.example/`, color: '#123456', mark: 'P',
  }))
  const original = links.slice(0,24).map(item => item.id)
  localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(links))
  localStorage.setItem(preferences, JSON.stringify({dockItemIds:original}))
  await start()
  const order = () => app.findAll('[data-dock-item-id]').map(b => b.attributes('data-dock-item-id'))
  const notice = () => app.get('.home-dock [role="status"]').text()
  const writes = vi.spyOn(Storage.prototype,'setItem')
  const countWrites = () => writes.mock.calls.filter(([key]) => key === preferences).length
  const flush = () => window.dispatchEvent(new Event('pagehide'))
  const native = async (selector: string, targetId: string, cancel = false) => {
    const source = app.get(selector)
    const target = app.get(`[data-dock-item-id="${targetId}"]`)
    const payload = new Map<string,string>()
    const dataTransfer = {
      get types() { return [...payload.keys()] },
      setData: (type:string, value:string) => payload.set(type,value),
      getData: vi.fn((type:string) => payload.get(type) ?? ''),
    }
    await source.trigger('dragstart', {dataTransfer})
    const preview = Object.assign(new Event('dragover', {bubbles:true,cancelable:true}), {dataTransfer,clientX:0})
    target.element.dispatchEvent(preview)
    expect(preview.defaultPrevented).toBe(true)
    expect(dataTransfer.getData).not.toHaveBeenCalled()
    if (!cancel) await target.trigger('drop', {dataTransfer,clientX:0})
    await source.trigger('dragend', {dataTransfer})
    expect(app.find('.dock-drop-before,.dock-drop-after').exists()).toBe(false)
    flush()
  }
  const desktop = (id: string) => `.desktop-icon[data-item-id="${id}"]`
  expect(order()).toEqual(original)
  await native(desktop('pin24'), 'pin0')
  expect(notice()).toContain('最多固定 24')
  await native(desktop('pin1'), 'pin1')
  expect(notice()).toContain('已保持入口1')
  await native(desktop('pin1'), 'pin0', true)
  expect(countWrites()).toBe(0)
  await native(desktop('pin1'), 'pin0')
  const swapped = ['pin1','pin0',...original.slice(2)]
  expect(order()).toEqual(swapped)
  expect(notice()).toContain('已调整入口1')
  await app.get(finder).trigger('click')
  await loaded('.finder')
  const file = (id: string) => `[data-finder-id="${id}"]`
  await app.get(file('pin0')).trigger('click')
  await app.get(file('pin24')).trigger('click', {ctrlKey:true})
  await native(file('pin24'), 'pin1')
  expect(notice()).toContain('最多固定 24')
  await native(file('pin0'), 'pin0')
  expect(notice()).toContain('已保持入口0')
  await native(file('pin0'), 'pin1', true)
  expect(countWrites()).toBe(1)
  await native(file('pin0'), 'pin1')
  expect(order()).toEqual(original)
  expect(notice()).toContain('已调整入口0')
  await native('[data-dock-item-id="pin1"]', 'pin0', true)
  await native('[data-dock-item-id="pin1"]', 'pin1')
  expect(countWrites()).toBe(2)
  await native('[data-dock-item-id="pin1"]', 'pin0')
  expect(order()).toEqual(swapped)
  await app.get(pad).trigger('click')
  await loaded('.shortcut-grid-wrap')
  const hit = app.get('[data-dock-item-id="pin1"]').element
  Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>hit})
  const pointer = async (id: number, cancel = false) => {
    await app.get('.launchpad-filter input').setValue('入口'+id)
    const cell = app.get(`.shortcut-cell[data-item-id="pin${id}"]`)
    const event = (type:string, x:number) => Object.assign(new Event(type, {bubbles:true,cancelable:true}), {
      pointerId:1,pointerType:'mouse',button:0,clientX:x,clientY:20,
    })
    cell.element.dispatchEvent(event('pointerdown',10))
    window.dispatchEvent(event('pointermove',35))
    await nextTick()
    if (cancel) expect(app.get('.dock-drop-before [data-dock-item-id]').element).toBe(hit)
    window.dispatchEvent(event(cancel?'pointercancel':'pointerup',35))
    await nextTick()
    expect(app.find('.dock-drop-before,.dock-drop-after').exists()).toBe(false)
    flush()
  }
  try {
    await pointer(24)
    expect(app.get('.launchpad').text()).toContain('最多固定 24')
    await pointer(1)
    expect(app.get('.launchpad').text()).toContain('已保持入口1')
    await pointer(0,true)
    expect(countWrites()).toBe(3)
    await pointer(0)
    expect(app.get('.launchpad').text()).toContain('已调整入口0')
    expect(countWrites()).toBe(4)
    expect(JSON.parse(localStorage.getItem(preferences)!).dockItemIds).toEqual(original)
  } finally {
    Reflect.deleteProperty(document, 'elementFromPoint')
  }
})

it('confirms Space removal once, restores the default owner and redirects its windows', async () => {
  const history = await import('../data/backupHistory')
  const capture = vi.spyOn(history, 'captureHistory').mockResolvedValue(undefined)
  vi.spyOn(intent,'readIntent').mockResolvedValue(undefined)
  vi.spyOn(intent,'beginIntent').mockImplementation(async (before, after) => ({before,after,id:'test',createdAt:1}))
  vi.spyOn(intent,'finishIntent').mockResolvedValue(undefined)
  localStorage.setItem('inftab.shortcuts.v1',JSON.stringify([{id:'child',title:'链接',url:'https://link.example/',mark:'C',color:'#123456'}]))
  localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
    {id:'default',name:'个人',itemIds:[]}, {id:'work',name:'工作',itemIds:['child']},
  ]))
  localStorage.setItem('inftab.active-home-workspace.v1','"work"')
  sessionStorage.setItem(session, JSON.stringify({windows:[{workspaceId:'default',spaceId:'work'}]}))
  // Keep the real leave hook so cancelling releases the overlay lock.
  app = mount(MacShell, { attachTo: document.body, global: { stubs: { transition: false } } })
  await loaded('.finder')
  const remove = async () => {
    key('F3')
    await loaded('.mission-control')
    await app.get('[data-space-id="work"] .mission-space-more').trigger('click')
    await app.get('.mission-space-menu .danger').trigger('click')
    await loaded('.confirm-dialog')
    expect(app.get('.confirm-dialog').text()).toContain('移回“个人”')
  }
  await remove()
  await app.get('.confirm-dialog .button-secondary').trigger('click')
  await vi.waitFor(() => expect(app.find('.confirm-dialog').exists()).toBe(false))
  expect(capture).not.toHaveBeenCalled()
  expect(app.get('.mission-control-trigger').text()).toBe('工作')
  await remove()
  await app.get('.confirm-danger').trigger('click')
  await vi.waitFor(() => expect(app.get('.mission-control-trigger').text()).toBe('个人'))
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({activeHomeWorkspaceId:'work'}), 'before-change')
  expect(app.find('.desktop-icon[data-item-id="child"]').exists()).toBe(true)
  expect(JSON.parse(sessionStorage.getItem(session)!).windows[0].spaceId).toBe('default')
  window.dispatchEvent(new Event('pagehide'))
  expect(localStorage.getItem('inftab.active-home-workspace.v1')).toBe('"default"')
})

it('returns focus to the tool window when confirmation removes the invoking button', async () => {
  localStorage.setItem('inftab.todos.v1', JSON.stringify([{ id: 'done', title: 'Finished', done: true }]))
  app = mount(MacShell, { attachTo: document.body, global: { stubs: { transition: false } } })
  await loaded('.desktop-surface')
  const frame = await openTool('todos')
  await loaded('.todo-list')
  const clear = frame.findAll('button').find(button => button.text().includes('清除已完成'))!
  clear.element.focus()
  await clear.trigger('click')
  await loaded('.confirm-dialog')
  await app.get('.confirm-danger').trigger('click')
  await vi.waitFor(() => expect(document.activeElement).toBe(frame.element))
  expect(clear.element.isConnected).toBe(false)
})

it('keeps one Finder, query and geometry when compact menus and sheets replace desktop controls', async () => {
  const geometry = JSON.stringify({'finder:default:': {x:40,y:64,width:700,height:500}})
  sessionStorage.setItem('inftab.window-geometry.v1', geometry)
  const resize = async (width:number, height:number) => {
    vi.stubGlobal('innerWidth', width)
    vi.stubGlobal('innerHeight', height)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
  }
  await resize(1440,900)
  await start()
  await app.get(finder).trigger('click')
  await loaded('.finder-body')
  const frame = app.get('.window-frame.finder')
  const input = frame.get<HTMLInputElement>('input')
  await input.setValue('keep')
  expect(frame.attributes('style')).toContain('width: 700px')
  await resize(320,568)
  expect(app.findAll('.desktop-menus [data-menu]').map(b=>b.text())).toEqual(['Finder','更多'])
  expect(app.get('[data-menu=Inftab]').attributes('aria-describedby')).toBe('active-app')
  expect(app.get('.desktop-shell').attributes('inert')).toBeDefined()
  expect(frame.attributes('style')).not.toContain('width:')
  expect(frame.find('.window-resize-edge,.maximize,.snap-controls').exists()).toBe(false)
  await frame.get('header').trigger('dblclick')
  await app.get('[data-menu="更多"]').trigger('click')
  const commands = app.findAll('.desktop-dropdown [role=menuitem]')
  expect(app.get('.desktop-dropdown .window-menu-item').attributes('aria-current')).toBe('true')
  for (const title of ['新建文件夹','Mission Control','打开 Finder','网页搜索']) {
    expect(commands.some(button=>button.text().includes(title))).toBe(true)
  }
  await commands.find(button=>button.text().includes('Launchpad'))!.trigger('click')
  await loaded('.shortcut-grid-viewport')
  expect(app.get('.shortcut-grid-viewport').attributes('style')).toContain('--grid-columns: 3')
  await resize(844,390)
  const grid = app.get('.shortcut-grid-viewport')
  expect(grid.attributes('style')).toContain('--grid-columns: 5')
  expect(grid.attributes('style')).toContain('--grid-rows: 2')
  key('Escape')
  await nextTick()
  await app.get('[data-menu="Inftab"]').trigger('click')
  await app.get('.desktop-dropdown button').trigger('click')
  await loaded('[data-panel="settings"].window-frame')
  expect(frame.attributes('inert')).toBeDefined()
  await app.get('.window-frame.active .minimize').trigger('click')
  expect(frame.attributes('inert')).toBeUndefined()
  await resize(1440,900)
  expect(app.get('.window-frame.finder').element).toBe(frame.element)
  expect(input.element.value).toBe('keep')
  expect(frame.attributes('style')).toContain('width: 700px')
  expect(frame.find('.window-resize-edge').exists()).toBe(true)
  expect(sessionStorage.getItem('inftab.window-geometry.v1')).toBe(geometry)
  expect(localStorage.getItem(mode)).toBeNull()
})

describe('Dock and menu bar window actions', () => {
  const context = () => document.querySelector<HTMLElement>('.dock-context-menu')!
  const choose = async (text: string) => {
    const action = [...context().querySelectorAll('button')].find(b => b.textContent?.trim() === text)
    expect(action, text).toBeDefined()
    action!.click()
    await flushPromises()
    expect(context()).toBeNull()
  }
  const pinIds = () => app.findAll('[data-dock-item-id]').map(b => b.attributes('data-dock-item-id'))

  it('activates the exact Finder across Spaces, scopes overview and quit to Finder, and leaves other apps intact', async () => {
    localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
      { id: 'default', name: '主页', itemIds: [] }, { id: 'work', name: '工作', itemIds: [] },
    ]))
    sessionStorage.setItem(session, JSON.stringify({ windows: [
      { workspaceId: 'default', spaceId: 'default' },
      { workspaceId: 'work', spaceId: 'work', minimized: true },
      { panelId: 'notes', workspaceId: 'default', spaceId: 'default' },
    ] }))
    await start()
    await loaded('.window-frame.active[data-panel=notes]')
    expect(app.get('.active-app').text()).toBe('笔记')
    const frames = app.findAll('.window-frame.finder')
    const input = frames[1]!.get<HTMLInputElement>('input')
    await input.setValue('保留这个查询')
    await app.get(finder).trigger('contextmenu')
    const rows = context().querySelectorAll<HTMLButtonElement>('.window-menu-item')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('已最小化 · 工作')
    rows[0]!.click()
    await flushPromises()
    expect(app.get('.mission-control-trigger').text()).toBe('工作')
    expect(app.get('.active-app').text()).toBe('Finder')
    expect(app.get('.window-frame.active').element).toBe(frames[1]!.element)
    expect(document.activeElement).toBe(frames[1]!.element)
    expect(input.element.value).toBe('保留这个查询')
    await app.get('[data-menu="窗口"]').trigger('click')
    const windows = app.findAll('.desktop-dropdown .window-menu-item')
    expect(windows).toHaveLength(3)
    expect(windows[0]!.attributes('aria-current')).toBe('true')
    await windows.find(row => row.text().includes('笔记'))!.trigger('click')
    await flushPromises()
    expect(app.get('.mission-control-trigger').text()).toBe('主页')
    expect(app.get('.active-app').text()).toBe('笔记')
    expect(app.find('.desktop-dropdown').exists()).toBe(false)

    await app.get(finder).trigger('contextmenu')
    await choose('显示全部窗口')
    await loaded('.mission-control')
    expect(app.get('.mission-header strong').text()).toBe('Finder 的窗口')
    expect(app.findAll('.mission-window-card')).toHaveLength(2)
    expect(app.findAll('[data-preview=finder]')).toHaveLength(2)
    await app.get('[data-mission-close]').trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(app.get(finder).element)
    key('F3')
    await loaded('.mission-control')
    expect(app.findAll('.mission-window-card')).toHaveLength(3)
    expect(app.get('.mission-window-card.is-active').text()).toContain('笔记')
    await app.get('[data-mission-close]').trigger('click')
    await app.get(finder).trigger('contextmenu')
    await choose('退出')
    expect(app.find('.finder').exists()).toBe(false)
    expect(app.get(finder).attributes('data-running')).toBeUndefined()
    expect(app.get('.active-app').text()).toBe('笔记')
    expect(JSON.parse(sessionStorage.getItem(session)!).windows).toEqual([expect.objectContaining({ panelId: 'notes' })])
    expect(localStorage.getItem(preferences)).toBeNull()
  })

  it('unpins a running Dock tool on a desktop drop without losing its launcher, window or draft', async () => {
    localStorage.setItem(preferences, JSON.stringify({ dockItemIds: ['todos','notes'], dockAutoHide: true }))
    await start()
    const frame = await openTool('todos')
    const draft = frame.get<HTMLInputElement>('.inline-add input')
    await draft.setValue('unsaved')
    const pin = app.get('[data-dock-item-id=todos]')
    const canvas = app.get('.desktop-canvas')
    expect(pin.get('.dock-running-dot').attributes('data-state')).toBe('current')
    await pin.trigger('dragstart')
    await canvas.trigger('dragover')
    expect(app.get('.dock-remove-hint').text()).toBe('从 Dock 移除')
    expect(pinIds()).toEqual(['todos','notes'])
    await canvas.trigger('drop')
    await canvas.trigger('drop')
    await pin.trigger('dragend')
    expect(pinIds()).toEqual(['notes'])
    expect(app.find('.desktop-icon[data-item-id=todos]').exists()).toBe(true)
    expect(app.get('.window-frame.active').element).toBe(frame.element)
    const transient = app.get('.home-dock [data-window][data-panel=todos]')
    expect(transient.attributes('data-running')).toBe('true')
    expect(transient.attributes('draggable')).toBe('false')
    await frame.get('.minimize').trigger('click')
    expect(transient.get('.dock-running-dot').attributes('data-state')).toBe('minimized')
    await transient.trigger('click')
    await flushPromises()
    expect(app.get('.window-frame.active .inline-add input').element).toBe(draft.element)
    expect(draft.element.value).toBe('unsaved')
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem(preferences)!)).toMatchObject({ dockItemIds: ['notes'], dockAutoHide: true })
    expect(localStorage.getItem('inftab.launcher-order.v1')).toBeNull()
  })

  it('pins a transient app by launcher ID, unpins without closing and preserves legacy wallpaper routing', async () => {
    const initial = ['calendar', 'wallpapers', 'todos']
    localStorage.setItem(preferences, JSON.stringify({ dockItemIds: initial, hiddenLauncherIds: ['calendar'] }))
    await start()
    const notes = await openTool('notes')
    await app.get('.home-dock [data-panel=notes]').trigger('contextmenu')
    await choose('固定到 Dock')
    expect(pinIds()).toEqual([...initial, 'notes'])
    expect(document.activeElement).toBe(app.get('[data-dock-item-id=notes]').element)
    expect(app.findAll('.home-dock [data-panel=notes]')).toHaveLength(1)
    await app.get('[data-dock-item-id=notes]').trigger('contextmenu')
    await choose('从 Dock 移除')
    expect(pinIds()).toEqual(initial)
    expect(document.activeElement).toBe(app.get('.home-dock [data-window]').element)
    expect(app.get('.window-frame.active').element).toBe(notes.element)
    await app.get('[data-dock-item-id=wallpapers]').trigger('click')
    await loaded('.settings-content')
    expect(app.get('.active-app').text()).toBe('系统设置')
    expect(app.get('.settings-content [aria-current=true]').attributes('data-section')).toBe('wallpaper')
    expect(app.findAll('.home-dock [data-panel=settings]')).toHaveLength(1)
    await app.get('[data-dock-item-id=wallpapers]').trigger('contextmenu')
    await choose('退出')
    expect(app.get('.window-frame.active').element).toBe(notes.element)
    expect(pinIds()).toEqual(initial)
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem(preferences)!)).toMatchObject({ dockItemIds: initial, hiddenLauncherIds: ['calendar'] })
    expect(localStorage.getItem('inftab.launcher-order.v1')).toBeNull()
  })

  it('bounces only a newly allocated icon, excluding session restore, reuse, capacity and reduced motion', async () => {
    const panels = ['history', 'bookmarks', 'notes', 'todos', 'countdowns', 'calendar', 'calculator']
    sessionStorage.setItem(session, JSON.stringify({ windows: panels.map(panelId => ({ panelId, minimized: true })) }))
    localStorage.setItem(preferences, JSON.stringify({ dockItemIds: ['settings'] }))
    const icons: Element[] = []
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value(this: Element) {
      if (this.matches('.home-dock-icon')) icons.push(this)
      return { cancel() {} }
    } })
    try {
      await start()
      await loaded('.window-frame[data-panel=notes]')
      expect(icons).toHaveLength(0)
      expect(app.find('.active-app').exists()).toBe(false)
      const dock = app.get('[data-dock-item-id=settings]')
      await dock.trigger('click')
      await loaded('.settings-content')
      expect(icons).toEqual([dock.get('.home-dock-icon').element])
      await dock.trigger('click')
      await app.get('.window-frame.active .minimize').trigger('click')
      await dock.trigger('click')
      await app.get(finder).trigger('click')
      await loaded('.window-limit')
      expect(icons).toHaveLength(1)
      await dock.trigger('contextmenu')
      await choose('退出')
      expect(app.find('.window-limit').exists()).toBe(false)
      await app.get(finder).trigger('click')
      await loaded('.finder')
      expect(icons).toHaveLength(2)
      expect(icons[1]).toBe(app.get(finder + ' .home-dock-icon').element)
      await app.get('.finder .close').trigger('click')
      await openTool('habits')
      expect(icons).toHaveLength(3)
      expect(icons[2]).toBe(app.get('.home-dock [data-panel=habits] .home-dock-icon').element)
      await app.get('.window-frame.active .close').trigger('click')
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce)') }))
      await dock.trigger('click')
      await loaded('.settings-content')
      expect(icons).toHaveLength(3)
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'animate', original)
      else Reflect.deleteProperty(Element.prototype, 'animate')
    }
  })
})
