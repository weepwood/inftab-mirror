// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ShortcutGrid from './ShortcutGrid.vue'
import type { LauncherItem } from '../types'
import { launcherItems } from '../data/defaults'
import { applyDockDrop } from '../data/dockDrop'

const items: LauncherItem[] = Array.from({ length: 4 }, (_, index) => ({
  id: `item-${index}`,
  title: `入口 ${index}`,
  color: '#3567aa',
  mark: String(index),
}))

function installAnimationEnvironment() {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0))
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => window.clearTimeout(handle))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: () => {}, removeListener: () => {} }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

describe('ShortcutGrid page cycling', () => {
  it.each(['particles', 'slide', 'trails'] as const)('offers creation only for a completely empty %s grid', async (transitionEffect) => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: { items: [], columns: 2, rows: 1, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 0, transitionDirection: 1, transitionEffect, transitionDuration: 0 },
    })
    const create = wrapper.get('.launcher-empty')
    expect(create.text()).toContain('添加快捷入口')
    expect(create.attributes('tabindex')).toBe('-1')
    await create.trigger('click')
    expect(wrapper.emitted('create')).toEqual([[]])

    await wrapper.setProps({ items: launcherItems.filter(item => item.id === 'settings') })
    expect(wrapper.find('.shortcut-open').exists()).toBe(true)
    expect(wrapper.find('.launcher-empty').exists()).toBe(false)
    await wrapper.setProps({ items: [] })
    expect(wrapper.findAll('.launcher-empty')).toHaveLength(1)
    wrapper.unmount()
  })

  it('reserves the fullest page row count even when particle mode renders only one last-page item', async () => {
    installAnimationEnvironment()
    const manyItems = Array.from({ length: 7 }, (_, index) => ({ ...items[index % items.length]!, id: `row-${index}` }))
    const wrapper = mount(ShortcutGrid, {
      props: { items: manyItems, columns: 2, rows: 3, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 1, transitionDirection: 1, transitionEffect: 'particles', transitionDuration: 0 },
    })
    expect(wrapper.findAll('.shortcut-cell')).toHaveLength(1)
    expect(wrapper.get('.shortcut-grid-viewport').attributes('style')).toContain('--grid-rows: 3')
    await wrapper.setProps({ showNames: false, currentPage: 0 })
    expect(wrapper.get('.shortcut-grid-viewport').attributes('style')).toContain('--grid-rows: 3')
    await wrapper.setProps({ items: manyItems.slice(0, 3) })
    expect(wrapper.get('.shortcut-grid-viewport').attributes('style')).toContain('--grid-rows: 2')
    wrapper.unmount()
  })

  it('keeps keyboard focus on the matching slot after a page turn', async () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: Array.from({ length: 5 }, (_, index) => ({ ...items[index % items.length]!, id: `focus-${index}` })),
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
      attachTo: document.body,
    })

    const firstButton = wrapper.get('[data-item-id="focus-1"] .shortcut-open').element as HTMLElement
    firstButton.focus()
    await wrapper.setProps({ currentPage: 1 })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-item-id="focus-3"] .shortcut-open').element)
    expect(document.activeElement?.closest('.shortcut-page[aria-hidden="false"]')).not.toBeNull()

    const thirdButton = wrapper.get('[data-item-id="focus-3"] .shortcut-open').element as HTMLElement
    thirdButton.focus()
    await wrapper.setProps({ currentPage: 2 })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-item-id="focus-4"] .shortcut-open').element)
    expect(document.activeElement?.closest('.shortcut-page[aria-hidden="false"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('falls back from a broken icon and retries when its URL changes', async () => {
    installAnimationEnvironment()
    const shortcut: LauncherItem = { ...items[0]!, icon: 'https://icons.example/broken.png' }
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: [shortcut],
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    await wrapper.get('.shortcut-picture').trigger('error')
    expect(wrapper.find('.shortcut-picture').exists()).toBe(false)
    expect(wrapper.get('.shortcut-icon .shortcut-mark').text()).toBe(shortcut.mark)

    await wrapper.setProps({ items: [{ ...shortcut, icon: 'https://icons.example/recovered.png' }] })
    expect(wrapper.get('.shortcut-picture').attributes('src')).toBe('https://icons.example/recovered.png')

    await wrapper.setProps({ items: [] })
    await wrapper.setProps({ items: [shortcut] })
    expect(wrapper.get('.shortcut-picture').attributes('src')).toBe(shortcut.icon)
    wrapper.unmount()
  })

  it.each(['particles', 'slide', 'trails'] as const)('switches %s immediately with reduced motion', async (transitionEffect) => {
    installAnimationEnvironment()
    vi.stubGlobal('matchMedia', () => ({ matches: true, addListener: () => {}, removeEventListener: () => {} }))
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: Array.from({ length: 8 }, (_, index) => ({ ...items[index % items.length]!, id: `reduced-${index}` })),
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect,
        transitionDuration: 1800,
      },
    })

    await wrapper.setProps({ currentPage: 1 })

    expect(wrapper.find('.particles-out, .particles-in, .trails-out').exists()).toBe(false)
    expect(document.getElementById('shortcut-particle-canvas')).toBeNull()
    expect(wrapper.emitted('animationState')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it.each(['particles', 'trails'] as const)('keeps long %s durations without reduced motion', async (transitionEffect) => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: Array.from({ length: 8 }, (_, index) => ({ ...items[index % items.length]!, id: `long-${index}` })),
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect,
        transitionDuration: 1800,
      },
    })

    await wrapper.setProps({ currentPage: 1 })

    expect(wrapper.get('.shortcut-grid-viewport').attributes('style')).toContain('--outgoing-duration: 1800ms')
    wrapper.unmount()
  })

  it('renders a non-empty icon for every built-in launcher action', () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: launcherItems,
        columns: 6,
        rows: 3,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    for (const item of launcherItems.filter((launcherItem) => launcherItem.action)) {
      const icon = wrapper.get(`[data-item-id="${item.id}"] .shortcut-icon`)
      expect(icon.find('svg').exists(), item.id).toBe(true)
      expect(icon.attributes('data-action')).toBe(item.action)
      expect(icon.find('img').exists()).toBe(false)
    }
    expect(wrapper.get('[data-item-id="weather"] .shortcut-open').attributes('aria-label')).toBe('打开天气')
    expect(wrapper.get('[data-item-id="settings"] .shortcut-open').attributes('aria-label')).toBe('打开设置')
    wrapper.unmount()
  })

  it('keeps the correct page interactive when rapid turns reach the loop rebase', async () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items,
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    for (const page of [1, 0, 1, 0]) {
      await wrapper.setProps({ currentPage: page, transitionDirection: 1 })
      await flushPromises()
    }

    const activePage = wrapper.find('.shortcut-page[aria-hidden="false"]')
    expect(activePage.exists()).toBe(true)
    expect(activePage.attributes('data-page-index')).toBe('0')
    expect(activePage.text()).toContain('入口 0')
    expect(activePage.text()).toContain('入口 1')
    wrapper.unmount()
  })

  it('keeps only one interactive copy of each page in a two-page loop', () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items,
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 1,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    const active = wrapper.findAll('.shortcut-page[aria-hidden="false"]')
    const inactive = wrapper.findAll('.shortcut-page[aria-hidden="true"]')
    expect(active).toHaveLength(1)
    expect(active[0]?.attributes('data-page-index')).toBe('1')
    expect(inactive).toHaveLength(1)
    expect(inactive[0]!.attributes('inert')).toBeDefined()
    expect(active[0]!.attributes('inert')).toBeUndefined()
    wrapper.unmount()
  })

  it('mounts shortcut cells only for the active slide and its neighbors', () => {
    installAnimationEnvironment()
    const manyItems = Array.from({ length: 500 }, (_, index) => ({ ...items[index % items.length], id: 'entry-' + index }))
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: manyItems,
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 10,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    expect(wrapper.findAll('.shortcut-page').map(page => page.attributes('data-page-index')).sort()).toEqual(['10', '11', '9'])
    expect(wrapper.findAll('.shortcut-cell')).toHaveLength(6)
    wrapper.unmount()
  })

  it('mounts only the current page when particles are idle', () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: Array.from({ length: 20 }, (_, index) => ({ ...items[index % items.length], id: 'entry-' + index })),
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 3,
        transitionDirection: 1,
        transitionEffect: 'particles',
        transitionDuration: 0,
      },
    })

    expect(wrapper.findAll('.shortcut-cell')).toHaveLength(2)
    expect(wrapper.findAll('.shortcut-page')).toHaveLength(1)
    wrapper.unmount()
  })

  it('releases the navigation lock and timeout if unmounted during a turn', async () => {
    vi.useFakeTimers()
    installAnimationEnvironment()
    const busy = vi.fn()
    const wrapper = mount(ShortcutGrid, { props: { items, columns: 2, rows: 1, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 0, transitionDirection: 1, transitionEffect: 'slide', transitionDuration: 300, onAnimationState: busy } })
    await wrapper.setProps({ currentPage: 1 })
    expect(busy).toHaveBeenLastCalledWith(true)
    wrapper.unmount()
    expect(busy).toHaveBeenLastCalledWith(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels a running particle canvas when the transition effect changes', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16))
    const cancelFrame = vi.fn((handle: number) => window.clearTimeout(handle))
    vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: () => {}, removeListener: () => {} }))
    const pixels = new Uint8ClampedArray(48 * 48 * 4)
    for (let index = 3; index < pixels.length; index += 4) pixels[index] = 255
    const context = {
      scale: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(),
      save: vi.fn(), clip: vi.fn(), drawImage: vi.fn(), restore: vi.fn(), fillText: vi.fn(),
      getImageData: () => ({ data: pixels }),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const wrapper = mount(ShortcutGrid, {
      props: {
        items,
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'particles',
        transitionDuration: 0,
      },
    })

    await wrapper.setProps({ currentPage: 1 })
    expect(document.getElementById('shortcut-particle-canvas')).not.toBeNull()
    await wrapper.setProps({ transitionEffect: 'slide' })

    expect(cancelFrame).toHaveBeenCalled()
    expect(document.getElementById('shortcut-particle-canvas')).toBeNull()
    wrapper.unmount()
  })

  it('supports keyboard context menus and restores focus after Escape', async () => {
    installAnimationEnvironment()
    const shortcut = {
      id: 'shortcut',
      title: 'Example',
      url: 'https://example.com/',
      color: '#3567aa',
      mark: 'E',
    }
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: [{ id: shortcut.id, title: shortcut.title, color: shortcut.color, mark: shortcut.mark, shortcut }],
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
      attachTo: document.body,
    })

    const trigger = wrapper.get('.shortcut-open').element as HTMLElement
    trigger.focus()
    await wrapper.get('.shortcut-open').trigger('keydown', { key: 'F10', shiftKey: true })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('[role="menuitem"]').exists()).toBe(true))
    expect(document.activeElement).toBe(wrapper.get('[role="menuitem"]').element)

    const moveDown = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(moveDown)
    await flushPromises()
    expect(moveDown.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(wrapper.findAll('[role="menuitem"]')[1]!.element)

    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
    wrapper.unmount()
  })
})

describe('ShortcutGrid keyboard reordering', () => {
  it('copies a shortcut URL from its accessible keyboard context menu', async () => {
    installAnimationEnvironment()
    const writeText = vi.fn().mockResolvedValue(undefined)
    const requestPermission = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('chrome', { permissions: { request: requestPermission } })
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const shortcut = { id: 'shortcut', title: 'Example', url: 'https://example.com/', color: '#3567aa', mark: 'E' }
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: [{ id: shortcut.id, title: shortcut.title, color: shortcut.color, mark: shortcut.mark, shortcut }],
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
      attachTo: document.body,
    })

    const trigger = wrapper.get('.shortcut-open')
    await trigger.trigger('keydown', { key: 'F10', shiftKey: true })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('[role="menuitem"]').exists()).toBe(true))
    await wrapper.findAll('[role="menuitem"]')[0]!.trigger('keydown', { key: 'ArrowDown' })
    const copyAction = wrapper.findAll('[role="menuitem"]').find((item) => item.text().includes('复制网址'))!
    expect(document.activeElement).toBe(copyAction.element)
    await copyAction.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('https://example.com/')
    expect(requestPermission).toHaveBeenCalledWith({ permissions: ['clipboardWrite'] })
    expect(wrapper.get('[role="status"]').text()).toContain('已复制Example的网址')
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
    wrapper.unmount()
  })

  it('announces when clipboard permission is denied', async () => {
    installAnimationEnvironment()
    const writeText = vi.fn()
    vi.stubGlobal('chrome', { permissions: { request: vi.fn().mockResolvedValue(false) } })
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const shortcut = { id: 'shortcut', title: 'Example', url: 'https://example.com/', color: '#3567aa', mark: 'E' }
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: [{ id: shortcut.id, title: shortcut.title, color: shortcut.color, mark: shortcut.mark, shortcut }],
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    await wrapper.get('.shortcut-open').trigger('keydown', { key: 'F10', shiftKey: true })
    await vi.waitFor(() => expect(wrapper.find('[role="menuitem"]').exists()).toBe(true))
    await wrapper.findAll('[role="menuitem"]').find((item) => item.text().includes('复制网址'))!.trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toContain('无法复制网址')
    expect(writeText).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('offers a keyboard alternative and emits bounded adjacent moves', async () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, {
      props: {
        items,
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })
    const secondButton = wrapper.get('[data-item-id="item-1"] .shortcut-open')
    expect(secondButton.attributes('aria-keyshortcuts')).toContain('Shift+ArrowLeft')

    await secondButton.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(wrapper.emitted('moveByKeyboard')).toEqual([['item-1', -1]])
    expect(wrapper.get('[role="status"]').text()).toContain('移动到第1个位置')

    await wrapper.get('[data-item-id="item-0"] .shortcut-open').trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(wrapper.emitted('moveByKeyboard')).toHaveLength(1)
    expect(wrapper.get('[role="status"]').text()).toContain('已经是第一个入口')
    wrapper.unmount()
  })
})

describe('ShortcutGrid Dock pointer drops', () => {
  it.each([
    ['new entry before a target', ['target'], 'target', ['new', 'target'], '已将新入口固定到 Dock。'],
    ['new entry into blank space', ['target'], undefined, ['target', 'new'], '已将新入口固定到 Dock。'],
    ['docked entry before a target', ['target', 'new', 'other'], 'target', ['new', 'target', 'other'], '已调整新入口在 Dock 中的位置。'],
    ['docked entry into blank space', ['target', 'new', 'other'], undefined, ['target', 'other', 'new'], '已调整新入口在 Dock 中的位置。'],
    ['docked entry onto itself', ['target', 'new', 'other'], 'new', ['target', 'new', 'other'], '已保持新入口在 Dock 中的原顺序。'],
    ['new entry rejected by a full Dock', [ ...Array.from({ length: 24 }, (_, index) => `dock-${index}`) ], 'dock-0', [ ...Array.from({ length: 24 }, (_, index) => `dock-${index}`) ], 'Dock 最多固定 24 个入口。'],
    ['existing entry reordered in a full Dock', ['dock-0', 'dock-1', 'new', ...Array.from({ length: 21 }, (_, index) => `dock-${index + 2}`) ], 'dock-0', ['new', 'dock-0', 'dock-1', ...Array.from({ length: 21 }, (_, index) => `dock-${index + 2}`) ], '已调整新入口在 Dock 中的位置。'],
  ] as const)('uses the actual pointer path for %s', async (_name, initialIds, targetId, expectedIds, announcement) => {
    installAnimationEnvironment()
    let dockIds = [...initialIds]
    const dock = document.createElement('nav')
    dock.className = 'home-dock'
    const target = document.createElement('button')
    if (targetId) target.dataset.dockItemId = targetId
    dock.append(target)
    document.body.append(dock)
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: [{ ...items[0]!, id: 'new', title: '新入口' }],
        dockItemIds: dockIds,
        dockDrop: (sourceId, id) => {
          const result = applyDockDrop(dockIds, sourceId, id)
          dockIds = result.dockItemIds
          return result
        },
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target })
    const event = (type: string, values: Record<string, unknown>) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), values)
    wrapper.get('[data-item-id="new"]').element.dispatchEvent(event('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: 10 }))
    window.dispatchEvent(event('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 30, clientY: 10 }))
    window.dispatchEvent(event('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 30, clientY: 10 }))
    await nextTick()
    expect(dockIds).toEqual(expectedIds)
    expect(wrapper.get('[role="status"]').text()).toBe(announcement)
    wrapper.unmount()
    dock.remove()
  })
})

describe('ShortcutGrid folder previews', () => {
  it('shows up to four contained shortcuts in the folder tile', () => {
    const shortcuts: LauncherItem[] = Array.from({ length: 5 }, (_, index) => ({
      id: `nested-${index}`,
      title: `网站 ${index + 1}`,
      color: '#3567aa',
      mark: String(index + 1),
      icon: `/icons/${index}.png`,
      shortcut: { id: `nested-${index}`, title: `网站 ${index + 1}`, url: `https://example${index}.com/`, color: '#3567aa', mark: String(index + 1), icon: `/icons/${index}.png` },
    }))
    const folder: LauncherItem = {
      id: 'folder',
      title: '工作',
      color: '#4176e8',
      mark: '▣',
      folder: { id: 'folder', title: '工作', color: '#4176e8', mark: '▣', shortcutIds: shortcuts.map((shortcut) => shortcut.id) },
    }
    const wrapper = mount(ShortcutGrid, {
      props: {
        items: [folder],
        folderShortcuts: shortcuts,
        columns: 2,
        rows: 1,
        iconSize: 64,
        iconRadius: 24,
        showNames: true,
        currentPage: 0,
        transitionDirection: 1,
        transitionEffect: 'slide',
        transitionDuration: 0,
      },
    })

    expect(wrapper.findAll('.folder-preview-tile')).toHaveLength(4)
    expect(wrapper.findAll('.folder-preview-tile img')).toHaveLength(4)
    wrapper.unmount()
  })
})

const pagerProps = {
  items, columns: 2, rows: 1, iconSize: 64, iconRadius: 24, showNames: true,
  currentPage: 0, transitionDirection: 1, transitionEffect: 'slide' as const, transitionDuration: 300,
}
const active = '.shortcut-page[aria-hidden="false"]'
const endTransform = () => Object.assign(new Event('transitionend', { bubbles: true }), { propertyName: 'transform' })

it('keeps a single searchable tab stop on the visible page without loading remote result icons', async () => {
  installAnimationEnvironment()
  const results = items.map(item => ({ ...item, icon: 'https://icons.example/' + item.id }))
  const wrapper = mount(ShortcutGrid, { attachTo: document.body, props: {
    ...pagerProps, items: results, transitionDuration: 0, searching: true, searchIndex: 0,
  } })
  try {
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get(active + ' [aria-current=true]').attributes('id')).toBe('lp-0')
    await wrapper.setProps({ currentPage: 1, searchIndex: 3 })
    const selected = wrapper.get<HTMLButtonElement>(active + ' [aria-current=true]')
    expect(wrapper.findAll('.shortcut-open[aria-current]')).toHaveLength(1)
    expect(selected.attributes('id')).toBe('lp-3')
    expect(wrapper.findAll('.shortcut-open:not([tabindex="-1"])')).toHaveLength(1)
    selected.element.focus()
    expect(document.activeElement).toBe(selected.element)
    await selected.trigger('click')
    expect(wrapper.emitted('open')?.[0]?.[0]).toEqual(results[3])
    await wrapper.setProps({ searching: false, searchIndex: undefined })
    expect(wrapper.find('.shortcut-open[aria-current], .shortcut-open[tabindex], .shortcut-open[id]').exists()).toBe(false)
    expect(wrapper.find('img').exists()).toBe(true)
  } finally {
    wrapper.unmount()
  }
})

it('keeps one destination interactive across rapid two-page wraps and reversal', async () => {
  installAnimationEnvironment()
  const wrapper = mount(ShortcutGrid, { props: pagerProps })
  for (let i = 1; i <= 12; i++) {
    await wrapper.setProps({ currentPage: i % 2, transitionDirection: i < 9 ? 1 : -1 })
    expect(wrapper.findAll(active)).toHaveLength(1)
    expect(wrapper.get(active).attributes('data-page-index')).toBe(String(i % 2))
    expect(wrapper.findAll('.shortcut-page')).toHaveLength(2)
    expect(wrapper.get('.shortcut-page[aria-hidden="true"]').attributes('inert')).toBeDefined()
  }
  await wrapper.get(active + ' .shortcut-open').trigger('click')
  expect(wrapper.emitted('open')?.[0]?.[0]).toEqual(items[0])
  wrapper.unmount()
})

it.each([1, -1])('slides to the requested side of a two-page loop (%i) and recenters only on track completion', async direction => {
  installAnimationEnvironment()
  const wrapper = mount(ShortcutGrid, { props: pagerProps })
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  const source = wrapper.get(active).element
  await wrapper.setProps({ currentPage: 1, transitionDirection: direction })
  expect(track.style.transitionDuration).toBe('300ms')
  expect(track.style.transform).toBe(`translate3d(${-100 * direction}%, 0, 0)`)
  expect(wrapper.get<HTMLElement>(active).element.style.left).toBe(`${100 * direction}%`)
  expect(wrapper.get('.shortcut-page[aria-hidden="true"]').element).toBe(source)
  source.dispatchEvent(endTransform())
  track.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'opacity' }))
  expect(wrapper.emitted('animationState')).toEqual([[true]])
  track.dispatchEvent(endTransform())
  await nextTick()
  expect(wrapper.emitted('animationState')?.at(-1)).toEqual([false])
  expect(track.style.transitionDuration).toBe('0ms')
  expect(wrapper.get<HTMLElement>(active).element.style.left).toBe('0%')
  wrapper.unmount()
})

const entries = (length: number) => Array.from({ length }, (_, i) => ({ ...items[i % items.length]!, id: 'entry-' + i }))

it.each(['slide', 'trails'] as const)('keeps the two visible pages during a %s burst and reverses without reviving a stale transition', async transitionEffect => {
  vi.useFakeTimers()
  const wrapper = mount(ShortcutGrid, { props: { ...pagerProps, items: entries(500), transitionEffect }, attachTo: document.body })
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  let x = 0
  vi.spyOn(track, 'getBoundingClientRect').mockImplementation(() => new DOMRect(-x * 400, 0, 400, 80))
  const page = (index: number) => wrapper.get<HTMLElement>(`[data-page-index="${index}"]`).element
  const first = page(0)
  const second = page(1)
  wrapper.findAll<HTMLButtonElement>(active + ' .shortcut-open')[1]!.element.focus()
  await wrapper.setProps({ currentPage: 1 })
  x = .35
  await wrapper.setProps({ currentPage: 2 })
  expect(page(0)).toBe(first)
  expect(page(1)).toBe(second)
  expect(page(2).style.left).toBe('200%')
  for (let index = 3; index < 15; index++) {
    await wrapper.setProps({ currentPage: index })
    expect(page(0)).toBe(first)
    expect(page(1)).toBe(second)
    expect(wrapper.findAll('.shortcut-page')).toHaveLength(3)
    expect(wrapper.findAll('.shortcut-cell')).toHaveLength(6)
    expect(page(index).style.left).toBe('200%')
    expect(wrapper.get(active).element).toBe(page(index))
    if (transitionEffect === 'trails') expect(wrapper.get('.trails-out.trails-to-next').element).toBe(second)
  }
  x = 1.3
  await wrapper.setProps({ currentPage: 1, transitionDirection: -1 })
  await nextTick()
  expect(track.style.transform).toBe('translate3d(-100%, 0, 0)')
  expect(wrapper.get(active).element).toBe(second)
  if (transitionEffect === 'trails') expect(wrapper.get('.trails-out.trails-to-previous').element).toBe(page(14))
  expect(document.activeElement?.closest('[data-item-id]')?.getAttribute('data-item-id')).toBe('entry-3')
  track.dispatchEvent(endTransform())
  expect(wrapper.emitted('animationState')?.at(-1)).toEqual([true])
  x = 1
  track.dispatchEvent(endTransform())
  await nextTick()
  expect(wrapper.emitted('animationState')?.at(-1)).toEqual([false])
  expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
  expect(second.style.left).toBe('0%')
  expect(document.activeElement?.closest(active)).toBe(second)
  vi.runAllTimers()
  expect(wrapper.emitted('animationState')?.filter(([busy]) => !busy)).toHaveLength(1)
  wrapper.unmount()
})

it('clamps a disappearing last page mid-turn and does not move focus away from an external control', async () => {
  vi.useFakeTimers()
  const wrapper = mount(ShortcutGrid, { props: { ...pagerProps, items: entries(5), currentPage: 1 }, attachTo: document.body })
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  wrapper.findAll<HTMLButtonElement>(active + ' .shortcut-open')[1]!.element.focus()
  await wrapper.setProps({ currentPage: 2 })
  await nextTick()
  expect(document.activeElement?.closest('[data-item-id]')?.getAttribute('data-item-id')).toBe('entry-4')
  await wrapper.setProps({ items: entries(4) })
  await nextTick()
  expect(wrapper.get(active).attributes('data-page-index')).toBe('1')
  expect(document.activeElement?.closest(active)).toBe(wrapper.get(active).element)
  expect(wrapper.find('[data-page-index="2"]').exists()).toBe(false)
  expect(track.style.transitionDuration).toBe('0ms')
  vi.runAllTimers()
  expect(wrapper.emitted('animationState')).toEqual([[true], [false]])

  const outside = document.createElement('button')
  document.body.append(outside)
  outside.focus()
  await wrapper.setProps({ currentPage: 0, columns: 4 })
  await nextTick()
  expect(wrapper.findAll('.shortcut-page')).toHaveLength(1)
  expect(wrapper.findAll(active + ' .shortcut-open')).toHaveLength(4)
  expect(document.activeElement).toBe(outside)
  await wrapper.setProps({ items: [] })
  expect(wrapper.findAll('.shortcut-page')).toHaveLength(0)
  outside.remove()
  wrapper.unmount()
})

it('keeps a direct jump one viewport wide and releases the wheel lock when no transitionend arrives', async () => {
  vi.useFakeTimers()
  const wrapper = mount(ShortcutGrid, { props: { ...pagerProps, items: entries(500), transitionEffect: 'trails' } })
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  await wrapper.setProps({ currentPage: 201, transitionDirection: -1 })
  expect(track.style.transform).toBe('translate3d(100%, 0, 0)')
  expect(wrapper.get('.trails-out.trails-to-previous').attributes('data-page-index')).toBe('0')
  expect(wrapper.get(active + ' .shortcut-cell').attributes('data-item-id')).toBe('entry-402')
  vi.advanceTimersByTime(250)
  await wrapper.setProps({ currentPage: 202, transitionDirection: 1 })
  vi.advanceTimersByTime(220)
  expect(wrapper.emitted('animationState')?.at(-1)).toEqual([true])
  expect(wrapper.get('.trails-out.trails-to-next').attributes('data-page-index')).toBe('201')
  vi.runAllTimers()
  await nextTick()
  expect(track.style.transitionDuration).toBe('0ms')
  expect(wrapper.emitted('animationState')?.at(-1)).toEqual([false])
  expect(wrapper.find('.trails-out').exists()).toBe(false)
  expect(wrapper.get(active).attributes('data-page-index')).toBe('202')
  wrapper.unmount()
})

it.each(['slide', 'trails', 'particles'] as const)('cancels %s at runtime when motion is reduced and resumes only on a new turn', async transitionEffect => {
  vi.useFakeTimers()
  const media = Object.assign(new EventTarget(), { matches: false })
  const remove = vi.spyOn(media, 'removeEventListener')
  vi.stubGlobal('matchMedia', () => media)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const wrapper = mount(ShortcutGrid, { props: { ...pagerProps, transitionEffect } })
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  await wrapper.setProps({ currentPage: 1 })
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  media.matches = true
  media.dispatchEvent(new Event('change'))
  await nextTick()
  expect(vi.getTimerCount()).toBe(0)
  expect(wrapper.emitted('animationState')?.at(-1)).toEqual([false])
  expect(track.style.transitionDuration).toBe('0ms')
  expect(wrapper.get(active).attributes('data-page-index')).toBe('1')
  expect(wrapper.find('.particles-out, .particles-in, .trails-out').exists()).toBe(false)
  await wrapper.setProps({ currentPage: 0 })
  expect(vi.getTimerCount()).toBe(0)
  media.matches = false
  media.dispatchEvent(new Event('change'))
  expect(vi.getTimerCount()).toBe(0)
  await wrapper.setProps({ currentPage: 1 })
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  wrapper.unmount()
  expect(remove).toHaveBeenCalledWith('change', expect.any(Function))
  expect(vi.getTimerCount()).toBe(0)
})

function sendPointer(target: EventTarget, type: string, x: number, y: number, pointerType = 'touch', pointerId = 1) {
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    pointerId, pointerType, button: 0, clientX: x, clientY: y,
  }))
}

it('previews either side of a two-page loop and returns to the same page on cancellation', async () => {
  installAnimationEnvironment()
  const wrapper = mount(ShortcutGrid, { props: pagerProps })
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  const page = wrapper.get(active).element
  sendPointer(page, 'pointerdown', 300, 50)
  sendPointer(page, 'pointermove', 100, 50, 'touch', 2)
  await nextTick()
  expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
  for (const dx of [-200, 200]) {
    sendPointer(page, 'pointermove', 300 + dx, 50)
    await nextTick()
    expect(track.style.transform).toBe(`translate3d(${dx / 10}%, 0, 0)`)
    expect(wrapper.get<HTMLElement>('[aria-hidden="true"].shortcut-page').element.style.left).toBe(`${-Math.sign(dx) * 100}%`)
  }
  sendPointer(page, 'pointercancel', 500, 50)
  await nextTick()
  expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
  track.dispatchEvent(endTransform())
  await nextTick()
  expect(wrapper.get(active).element).toBe(page)
  expect(wrapper.emitted('swipe')).toBeUndefined()
  wrapper.unmount()
})

it('keeps the track still when a cell gesture becomes a long-press drag or vertical scroll', async () => {
  vi.useFakeTimers()
  installAnimationEnvironment()
  const wrapper = mount(ShortcutGrid, { props: pagerProps, attachTo: document.body })
  wrapper.element.classList.add('launchpad-pages')
  const button = wrapper.get(active + ' .shortcut-open').element
  const track = wrapper.get<HTMLElement>('.shortcut-pages').element
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => button })

  sendPointer(button, 'pointerdown', 195, 310)
  vi.advanceTimersByTime(360)
  sendPointer(button, 'pointermove', 95, 310)
  await nextTick()
  expect(wrapper.find('.shortcut-drag-ghost').exists()).toBe(true)
  expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
  sendPointer(button, 'pointercancel', 95, 310)

  sendPointer(button, 'pointerdown', 195, 310)
  sendPointer(button, 'pointermove', 195, 275)
  sendPointer(button, 'pointermove', 95, 270)
  await nextTick()
  expect(wrapper.element.scrollTop).toBe(40)
  expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
  sendPointer(button, 'pointerup', 95, 270)
  expect(wrapper.emitted('swipe')).toBeUndefined()
  expect(wrapper.emitted('animationState')).toBeUndefined()
  wrapper.unmount()
})

it('distinguishes gradual horizontal swipes from a long press and suppresses the synthetic click', async () => {
  vi.useFakeTimers()
  const wrapper = mount(ShortcutGrid, { props: pagerProps })
  const button = wrapper.get(active + ' .shortcut-open')
  sendPointer(button.element, 'pointerdown', 200, 40)
  for (const x of [194, 188, 180, 130]) sendPointer(window, 'pointermove', x, 39)
  vi.advanceTimersByTime(400)
  sendPointer(window, 'pointerup', 120, 39)
  await button.trigger('click')
  expect(wrapper.emitted('swipe')).toEqual([[1]])
  expect(wrapper.emitted('open')).toBeUndefined()
  expect(wrapper.emitted('reorder')).toBeUndefined()
  wrapper.unmount()
})

it.each(['mouse', 'touch'])('supports %s sorting after an edge turn and cancels the next edge timer over the Dock', async pointerType => {
  vi.useFakeTimers()
  const wrapper = mount(ShortcutGrid, { props: { ...pagerProps, items: entries(8), dockItemIds: ['anchor'] } })
  const viewport = wrapper.get('.shortcut-grid-viewport').element
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100))
  const dock = document.createElement('nav')
  dock.className = 'home-dock'
  const target = document.createElement('button')
  target.dataset.dockItemId = 'anchor'
  dock.append(target)
  let hit: Element = viewport
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit })
  const begin = () => {
    sendPointer(wrapper.get(active + ' .shortcut-open').element, 'pointerdown', 120, 40, pointerType)
    if (pointerType === 'touch') vi.advanceTimersByTime(360)
    sendPointer(window, 'pointermove', 390, 40, pointerType)
  }
  begin()
  vi.advanceTimersByTime(480)
  expect(wrapper.emitted('swipe')).toEqual([[1]])
  await wrapper.setProps({ currentPage: 1 })
  vi.advanceTimersByTime(500)
  await nextTick()
  hit = wrapper.get(active + ' [data-item-id="entry-3"]').element
  sendPointer(window, 'pointermove', 270, 40, pointerType)
  sendPointer(window, 'pointerup', 270, 40, pointerType)
  expect(wrapper.emitted('reorder')).toEqual([['entry-0', 'entry-3']])
  begin()
  hit = target
  sendPointer(window, 'pointermove', 390, 200, pointerType)
  vi.advanceTimersByTime(500)
  sendPointer(window, 'pointerup', 390, 200, pointerType)
  expect(wrapper.emitted('swipe')).toEqual([[1]])
  expect(wrapper.emitted('dock')).toEqual([['entry-2', 'anchor']])
  expect(wrapper.emitted('reorder')).toHaveLength(1)
  expect(wrapper.emitted('open')).toBeUndefined()
  wrapper.unmount()
})
