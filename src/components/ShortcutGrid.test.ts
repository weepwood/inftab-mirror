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
  it('reserves the fullest page row count even when particle mode renders only one last-page item', async () => {
    installAnimationEnvironment()
    const manyItems = Array.from({ length: 7 }, (_, index) => ({ ...items[index % items.length]!, id: `row-${index}` }))
    const wrapper = mount(ShortcutGrid, {
      props: { items: manyItems, columns: 2, rows: 3, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 1, transitionDirection: 1, transitionEffect: 'particles', transitionDuration: 0 },
    })
    expect(wrapper.findAll('.shortcut-cell')).toHaveLength(1)
    expect(wrapper.get('.shortcut-page').attributes('style')).toContain('--grid-rows: 3')
    await wrapper.setProps({ showNames: false, currentPage: 0 })
    expect(wrapper.get('.shortcut-page').attributes('style')).toContain('--grid-rows: 3')
    await wrapper.setProps({ items: manyItems.slice(0, 3) })
    expect(wrapper.get('.shortcut-page').attributes('style')).toContain('--grid-rows: 2')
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

  it('keeps playing configured page effects with reduced motion, capping the duration', async () => {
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
        transitionEffect: 'particles',
        transitionDuration: 1800,
      },
    })

    await wrapper.setProps({ currentPage: 1 })

    // The chosen effect still runs under reduced motion instead of being skipped.
    expect(wrapper.find('.particles-out').exists()).toBe(true)
    expect(wrapper.find('.particles-in').exists()).toBe(true)
    expect(wrapper.get('.shortcut-pages').attributes('style')).toContain('transform: none')
    // Long durations are capped so the motion stays gentle.
    expect(wrapper.get('.particles-out').attributes('style')).toContain('1200ms')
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

  it('keeps duplicated cycle pages inert for assistive technology', () => {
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
    expect(inactive.length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('mounts shortcut cells only for the active slide and its neighbors', () => {
    installAnimationEnvironment()
    const manyItems = Array.from({ length: 100 }, (_, index) => ({ ...items[index % items.length], id: 'entry-' + index }))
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

    expect(wrapper.findAll('.shortcut-page').length).toBeLessThanOrEqual(4)
    expect(wrapper.findAll('.shortcut-cell').length).toBeLessThanOrEqual(8)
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

  it('destroys the Swiper instance when the grid unmounts', async () => {
    installAnimationEnvironment()
    const wrapper = mount(ShortcutGrid, { props: { items, columns: 2, rows: 1, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 0, transitionDirection: 1, transitionEffect: 'slide', transitionDuration: 300 } })
    const el = wrapper.get('.launcher-swiper').element as HTMLElement & { swiper?: import('swiper').Swiper }
    const instance = el.swiper!
    expect(instance).toBeDefined()
    await wrapper.setProps({ currentPage: 1 })
    wrapper.unmount()
    expect(instance.destroyed).toBe(true)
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

it('keeps virtual slots bounded and the destination interactive across rapid wrap and reversal', async () => {
  installAnimationEnvironment()
  const wrapper = mount(ShortcutGrid, { props: { items, columns: 2, rows: 1, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 0, transitionDirection: 1, transitionEffect: 'slide', transitionDuration: 300 } })
  for (let i = 1; i <= 12; i++) {
    await wrapper.setProps({ currentPage: i % 2, transitionDirection: i < 9 ? 1 : -1 })
    expect(wrapper.get('.shortcut-page[aria-hidden="false"]').attributes('data-page-index')).toBe(String(i % 2))
    expect(wrapper.findAll('.shortcut-page').length).toBeLessThanOrEqual(4)
  }
  expect(wrapper.find('.launcher-swiper').exists()).toBe(true)
  wrapper.unmount()
})

it('uses the Swiper transform transition for committed pages', async () => {
  installAnimationEnvironment()
  const wrapper = mount(ShortcutGrid, { props: { items, columns: 2, rows: 1, iconSize: 64, iconRadius: 24, showNames: true, currentPage: 0, transitionDirection: 1, transitionEffect: 'slide', transitionDuration: 300 } })
  try {
    await wrapper.setProps({ currentPage: 1 })
    const track = wrapper.get('.swiper-wrapper').element as HTMLElement
    expect(track.style.transitionDuration).toBe('300ms')
    expect(track.style.transform).toContain('translate3d')
    expect(wrapper.emitted('animationState')?.some(args => args[0] === true)).toBe(true)
    track.dispatchEvent(new Event('transitionend', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('animationState')?.at(-1)).toEqual([false])
  } finally { wrapper.unmount() }
})
