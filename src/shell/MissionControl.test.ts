// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { compactShell } from './shellState'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { wallpaperChoices } from '../data/defaults'
import MissionControl from './MissionControl.vue'
import { emptyWindows, hideApplication, openWindow, updateWindow, windowView } from '../desktop/windowManager'

const spaces = [
  { id: 'default', name: '主页', itemIds: ['notes'] },
  { id: 'work', name: '工作', itemIds: ['weather'] },
]
const state = openWindow(emptyWindows(), { workspaceId: 'default', panelId: 'notes' })
const { windows } = windowView(state, 'default', spaces)
const saveSpace = vi.fn(() => true)
let wrapper: VueWrapper | undefined
afterEach(() => { saveSpace.mockClear(); wrapper?.unmount(); wrapper = undefined; document.body.innerHTML = '' })

function setup(compact = false) {
  wrapper = mount(MissionControl, { attachTo: document.body, global: { provide: { [compactShell]: ref(compact) } }, props: { saveSpace, workspaces: spaces, activeId: 'default', windows, items: [] } })
  return wrapper
}

describe('MissionControl', () => {
  it('leaves focus with the opener if saving a Space unmounts the overview', async () => {
    const opener = document.body.appendChild(document.createElement('button'))
    const w = setup()
    await w.get('.mission-space-add').trigger('click')
    await w.get('[data-space-name]').setValue('项目')
    const submitted = w.get('form').trigger('submit')
    w.unmount()
    wrapper = undefined
    opener.focus()
    await submitted
    await nextTick()
    expect(saveSpace).toHaveBeenCalledWith('', '项目')
    expect(document.activeElement).toBe(opener)
  })

  it('skips the current app at the end of the list when switching backwards', async () => {
    const hidden = hideApplication(openWindow(state, { workspaceId: 'work' }), 'finder')
    const { apps } = windowView(hidden, 'default', spaces)
    wrapper = mount(MissionControl, { attachTo: document.body, props: {
      saveSpace, workspaces: spaces, activeId: 'default', windows: apps, step: -1,
    } })
    const [finder, notes] = wrapper.findAll('.app-switcher button')
    expect(notes!.attributes('aria-current')).toBe('true')
    expect(finder!.text()).toContain('已隐藏')
    expect(document.activeElement).toBe(finder!.element)
    await finder!.trigger('keydown', { key: 'Tab', shiftKey: true, metaKey: true })
    expect(document.activeElement).toBe(notes!.element)
    await notes!.trigger('keydown', { key: 'Tab', metaKey: true })
    expect(document.activeElement).toBe(finder!.element)
    await finder!.trigger('keyup', { key: 'Meta', isComposing: true })
    expect(wrapper.emitted('activate')).toBeUndefined()
    await finder!.trigger('keyup', { key: 'Meta' })
    expect(wrapper.emitted('activate')).toEqual([[2]])
  })

  it('focuses only Finder cards in App Exposé and wraps arrow navigation without activating them', async () => {
    const all = openWindow(openWindow(state, { workspaceId: 'default' }), { workspaceId: 'work' })
    const view = windowView(updateWindow(all, 3, { minimized: true }), 'default', spaces)
    wrapper = mount(MissionControl, { attachTo: document.body, props: {
      saveSpace, workspaces: spaces, activeId: 'default', windows: view.forApp('finder'), filteredApp: true,
    } })
    const active = wrapper.get('[data-window-id="2"]')
    const other = wrapper.get('[data-window-id="3"]')
    expect(wrapper.get('.mission-header strong').text()).toBe('Finder 的窗口')
    expect(wrapper.find('[data-window-id="1"]').exists()).toBe(false)
    expect(other.text()).toContain('已最小化')
    expect(document.activeElement).toBe(active.element)
    await active.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(other.element)
    await other.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(active.element)
    await active.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(other.element)
    await other.trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(active.element)
    await active.trigger('keydown', { key: 'ArrowDown', isComposing: true })
    await active.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(document.activeElement).toBe(active.element)
    expect(wrapper.emitted('activate')).toBeUndefined()
    await active.trigger('keydown', { key: 'ArrowLeft' })
    await other.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('activate')).toEqual([[3]])
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('starts on a hidden app’s first window and keeps hidden and minimized captions distinct', () => {
    const all = openWindow(openWindow(state, { workspaceId: 'default' }), { workspaceId: 'work' })
    const view = windowView(hideApplication(updateWindow(all, 2, { minimized: true }), 'finder'), 'default', spaces)
    wrapper = mount(MissionControl, { attachTo: document.body, props: {
      saveSpace, workspaces: spaces, activeId: 'default', windows: view.forApp('finder'), filteredApp: true,
    } })
    expect(document.activeElement).toBe(wrapper.get('[data-window-id="3"]').element)
    expect(wrapper.get('[data-window-id="3"]').text()).toContain('已隐藏')
    expect(wrapper.get('[data-window-id="2"]').text()).toContain('已隐藏 已最小化')
    expect(wrapper.find('.mission-window-card.is-active').exists()).toBe(false)
  })

  it('offers a touch action for moving a window without drag or activation', async () => {
    const w = setup(true)
    expect(w.get('.mission-window-card').attributes('draggable')).toBe('false')
    expect(w.get('[data-space-id="work"]').attributes('draggable')).toBe('false')
    await w.get('.mission-window-more').trigger('click')
    await w.findAll('.mission-window-menu button')[1]!.trigger('click')
    expect(w.emitted('moveWindow')).toEqual([[1,'work']])
    expect(w.emitted('activate')).toBeUndefined()
    expect(document.activeElement).toBe(w.get('.mission-window-more').element)
  })
  it('shares the current wallpaper across the overview and Spaces, including live gradient and custom changes', async () => {
    const w = setup()
    const overview = w.get<HTMLElement>('.mission-control').element
    const background = () => overview.style.getPropertyValue('--mission-wallpaper')
    const gradient = wallpaperChoices.find(choice => choice.value.startsWith('linear-gradient'))!.value
    await w.setProps({ wallpaper: 'wallpapers/forest.webp' })
    expect(background()).toBe('url("wallpapers/forest.webp")')
    await w.setProps({ wallpaper: gradient })
    expect(background()).toBe(gradient)
    await w.setProps({ wallpaper: 'data:image/webp;base64,AAAA' })
    expect(background()).toBe('url("data:image/webp;base64,AAAA")')
    expect(w.findAll('.mission-space-preview').every(preview => !preview.attributes('style'))).toBe(true)
    await w.setProps({ wallpaper: '' })
    expect(background()).toBe('')
  })

  it('shows Spaces and windows, and keeps the empty-space management path available', async () => {
    const w = setup()
    expect(w.find('[aria-label="Mission Control"]').exists()).toBe(true)
    expect(w.findAll('[data-space-id]')).toHaveLength(2)
    expect(w.findAll('[data-window-id]')).toHaveLength(1)
    await w.get('[data-space-id="work"] .mission-space-card').trigger('click')
    expect(w.emitted('select')).toEqual([['work']])
  })

  it('uses the panel identity for decorative previews, including Finder windows', async () => {
    const w = setup()
    const settings = openWindow(state, { workspaceId: 'work', panelId: 'settings' })
    const finder = openWindow(settings, { workspaceId: 'default' })
    await w.setProps({ windows: windowView(finder, 'default', spaces).windows })
    expect(w.get('.mission-window-card.is-active').text()).toContain('Finder')
    expect(w.get('[data-window-id="2"]').text()).toContain('工作')
    expect(w.findAll('.mission-window-preview[aria-hidden=true] [data-preview]').map(body => body.attributes('data-preview')))
      .toEqual(['finder', 'settings', 'notes'])
    await w.get('[data-preview=finder]').trigger('click')
    expect(w.emitted('activate')).toEqual([[3]])
  })

  it('creates a Space and moves a window through the context menu', async () => {
    const w = setup()
    expect(w.get('.mission-space-add').text()).toBe('新建工作区')
    await w.get('.mission-space-add').trigger('click')
    await w.get('[data-space-name]').setValue('项目')
    await w.get('.mission-space-form').trigger('submit')
    expect(saveSpace).toHaveBeenCalledWith('', '项目')
    await w.get('[data-window-id="1"]').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await w.findAll('.mission-window-menu [role="menuitem"]')[1]!.trigger('click')
    expect(w.emitted('moveWindow')).toEqual([[1, 'work']])
  })

  it('opens the window Space menu through the keyboard context path', async () => {
    const w = setup()
    await w.get('[data-window-id="1"]').trigger('keydown', { key: 'ContextMenu' })
    expect(w.find('.mission-window-menu').exists()).toBe(true)
    expect(w.get('.mission-window-menu').text()).toContain('工作')
  })

  it('only commits a window move on drop, ignoring unrelated and stale drags', async () => {
    const w = setup()
    const card = w.get('[data-space-id="work"] .mission-space-card')
    let token = '1'
    const dataTransfer = { getData: (type: string) => type === 'application/x-inftab-window' ? token : '' }
    await card.trigger('dragover', { dataTransfer })
    expect(w.emitted('moveWindow')).toBeUndefined()
    await card.trigger('drop', { dataTransfer })
    token = '99'
    await card.trigger('drop', { dataTransfer })
    token = ''
    await card.trigger('drop', { dataTransfer })
    expect(w.emitted('moveWindow')).toEqual([[1, 'work']])
  })

  it('renders a usable management surface with no windows', () => {
    wrapper = mount(MissionControl, { props: { saveSpace, workspaces: spaces, activeId: 'default', windows: [] } })
    expect(wrapper.get('.mission-empty').text()).toContain('没有打开的窗口')
    expect(wrapper.find('.mission-space-add').exists()).toBe(true)
  })

  it('cycles Tab at both ends and navigates Spaces without switching until selection', async () => {
    const w = setup()
    const first = w.get('.mission-layout')
    const last = w.get('[data-window-id="1"]')
    const current = w.get('[data-space-id="default"] .mission-space-card')
    const work = w.get('[data-space-id="work"] .mission-space-card')
    expect(document.activeElement).toBe(current.element)
    await current.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(work.element)
    expect(w.emitted('select')).toBeUndefined()
    await work.trigger('keydown', { key: 'F10', shiftKey: true })
    await nextTick()
    const menu = w.get('.mission-space-menu')
    expect(document.activeElement).toBe(menu.get('button').element)
    await menu.trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(menu.get('.danger').element)
    await menu.trigger('keydown', { key: 'Escape' })
    expect(document.activeElement).toBe(work.element)
    expect(w.emitted('close')).toBeUndefined()
    ;(last.element as HTMLElement).focus()
    await last.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(first.element)
    await first.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last.element)
    await last.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('validates names by code point and keeps a rejected draft available for retry', async () => {
    const w = setup()
    await w.get('.mission-space-add').trigger('click')
    const name = w.get<HTMLInputElement>('[data-space-name]')
    const form = w.get('.mission-space-form')
    for (const [value, message] of [['   ', '请输入'], [' 工作 ', '已被使用'], ['😀'.repeat(41), '40']] as const) {
      await name.setValue(value)
      await form.trigger('submit')
      expect(w.get('[role="alert"]').text()).toContain(message)
    }
    expect(saveSpace).not.toHaveBeenCalled()
    saveSpace.mockReturnValueOnce(false)
    await name.setValue('😀'.repeat(40))
    await form.trigger('submit')
    expect(w.get('[role="alert"]').text()).toContain('创建失败')
    expect(name.element.value).toBe('😀'.repeat(40))
    await form.trigger('submit')
    expect(saveSpace).toHaveBeenLastCalledWith('', '😀'.repeat(40))
    expect(w.find('.mission-space-form').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('.mission-space-add').element)
  })

  it('keeps the default Space first and supports rename, cancel, reorder and removal', async () => {
    const w = setup()
    await w.setProps({workspaces:[...spaces, {id:'tools',name:'工具',itemIds:[]}]})
    const more = (id: string) => w.get(`[data-space-id="${id}"] .mission-space-more`)
    const actions = () => w.findAll('.mission-space-menu button')
    await more('default').trigger('click')
    expect(actions().slice(1).every(el => el.attributes('disabled') !== undefined)).toBe(true)
    await actions()[0]!.trigger('click')
    await w.get('[data-space-name]').trigger('keydown', {key:'Escape'})
    expect(document.activeElement).toBe(more('default').element)
    expect(w.emitted('close')).toBeUndefined()
    await more('tools').trigger('click')
    await actions()[0]!.trigger('click')
    await w.get('[data-space-name]').setValue(' 项目 ')
    await w.get('form').trigger('submit')
    expect(saveSpace).toHaveBeenCalledWith('tools','项目')
    await more('tools').trigger('click')
    await actions()[1]!.trigger('click')
    expect(w.emitted('moveSpace')).toEqual([['tools',-1]])
    await more('tools').trigger('click')
    await actions()[3]!.trigger('click')
    expect(w.emitted('removeSpace')).toEqual([['tools']])
  })

  it('filters twenty Spaces, explains capacity and uses absolute positions when filtered', async () => {
    const w = setup()
    const many = Array.from({length:18},(_, i)=>({id:`t${i}`,name:`项目 ${i}`,itemIds:[]}))
    await w.setProps({workspaces:[...spaces, ...many]})
    const filter = w.get('[type="search"]')
    await filter.setValue('17')
    expect(w.findAll('[data-space-id]')).toHaveLength(1)
    expect(w.get('.mission-space-add').attributes('disabled')).toBeDefined()
    expect(w.get('.mission-space-add').text()).toContain('上限')
    await w.get('.mission-space-more').trigger('click')
    expect(w.findAll('.mission-space-menu button')[1]!.attributes('disabled')).toBeUndefined()
    document.body.dispatchEvent(new Event('pointerdown',{bubbles:true}))
    await nextTick()
    expect(w.find('.mission-space-menu').exists()).toBe(false)
    await filter.setValue('不存在')
    expect(w.get('[role="status"]').text()).toContain('没有找到')
  })

  it('reorders only on a valid Space drop and leaves the default fixed', async () => {
    const w = setup()
    await w.setProps({workspaces:[...spaces, {id:'tools',name:'工具',itemIds:[]}]})
    const dataTransfer = { getData: vi.fn((type:string) => type === 'application/x-inftab-space' ? 'tools' : '') }
    const target = w.get('[data-space-id="work"]')
    await target.trigger('dragover', {dataTransfer})
    expect(dataTransfer.getData).not.toHaveBeenCalled()
    await w.get('[data-space-id="default"]').trigger('drop',{dataTransfer})
    await w.get('[data-space-id="tools"]').trigger('drop',{dataTransfer})
    expect(w.emitted('moveSpace')).toBeUndefined()
    await target.trigger('drop',{dataTransfer})
    expect(w.emitted('moveSpace')).toEqual([['tools', -1]])
  })
})
