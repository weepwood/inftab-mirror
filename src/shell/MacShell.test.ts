// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MacShell from './MacShell.vue'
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
  await loaded('.desktop-surface')
  await loaded('.menu-bar')
  await loaded('.home-dock')
  await flushPromises()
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
  expect(app.find('.home-actions,.desktop-toolbar,.search-area,.desktop-windows,.launchpad').exists()).toBe(false)
  expect(app.findAll('.desktop-menus [data-menu]').map(b => b.text())).toEqual(['Inftab','文件','显示','窗口'])
  expect(app.find('.menu-bar .home-workspace-trigger').exists()).toBe(true)
  expect(app.findAll('.home-dock-item').map(b => b.attributes('aria-label'))).toEqual(['Finder', 'Launchpad'])
  const icons = app.findAll('.desktop-icon')
  expect(icons[0]!.attributes('style')).toContain('translate(864px,0px)')
  expect(icons[1]!.attributes('style')).toContain('translate(864px,96px)')
  await app.get(pad).trigger('click')
  await loaded('.shortcut-grid-wrap')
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
  expect(app.findAll('.control-center [role=menuitem]')).toHaveLength(7)
  await button('浅色').trigger('keydown', { key: 'End' })
  expect(document.activeElement).toBe(button('显示时间和日期').element)
  await button('显示时间和日期').trigger('keydown', { key: 'ArrowDown' })
  expect(document.activeElement).toBe(button('浅色').element)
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
  expect(app.findAll('.desktop-menus [data-menu]').map(b=>b.text())).toEqual(['Inftab','更多'])
  expect(app.get('.desktop-shell').attributes('inert')).toBeDefined()
  expect(frame.attributes('style')).not.toContain('width:')
  expect(frame.find('.window-resize-edge,.maximize,.snap-controls').exists()).toBe(false)
  await frame.get('header').trigger('dblclick')
  await app.get('[data-menu="更多"]').trigger('click')
  const commands = app.findAll('.desktop-dropdown [role=menuitem]')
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
