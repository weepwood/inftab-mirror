// @vitest-environment jsdom
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LauncherItem } from '../types'
import HomeDock from './HomeDock.vue'
import { emptyWindows, hideApplication, openWindow, updateWindow, windowView } from '../desktop/windowManager'
import { applyDockDrop } from '../data/dockDrop'

let wrapper: VueWrapper | undefined

const item: LauncherItem = { id: 'weather', title: '天气', action: 'weather', color: '#36b3ff', mark: '☁' }

function pointerEvent(type: string, values: Record<string, unknown>) {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), values)
}

function touchClick(pointerId: number) {
  return Object.assign(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }), { pointerId, pointerType: 'touch' })
}

function beginTouchGesture() {
  wrapper!.get('.home-dock').element.dispatchEvent(pointerEvent('pointerdown', {
    pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 100,
  }))
  window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 120, clientY: 101 }))
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

describe('HomeDock touch gestures', () => {
  it('does not swallow the next tap when the browser cancels a native scroll gesture', async () => {
    wrapper = mount(HomeDock, { props: { items: [item] } })
    beginTouchGesture()
    window.dispatchEvent(pointerEvent('pointercancel', { pointerId: 1 }))

    await wrapper.get('[data-dock-item-id="weather"]').trigger('click')

    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('suppresses the delayed synthetic click after a manually handled page scroll', async () => {
    wrapper = mount(HomeDock, { props: { items: [item] } })
    beginTouchGesture()
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 101, clientY: 140 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1 }))
    await Promise.resolve()

    wrapper.get('[data-dock-item-id="weather"]').element.dispatchEvent(touchClick(1))

    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('allows a new touch tap when the browser did not emit a click for the prior scroll', async () => {
    wrapper = mount(HomeDock, { props: { items: [item] } })
    wrapper.get('.home-dock').element.dispatchEvent(pointerEvent('pointerdown', {
      pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 100,
    }))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 101, clientY: 140 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1 }))

    wrapper.get('.home-dock').element.dispatchEvent(pointerEvent('pointerdown', {
      pointerId: 2, pointerType: 'touch', button: 0, clientX: 100, clientY: 100,
    }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 2 }))
    wrapper.get('[data-dock-item-id="weather"]').element.dispatchEvent(touchClick(2))

    expect(wrapper.emitted('open')).toHaveLength(1)
  })
})

describe('HomeDock icons', () => {
  it('uses the same vector tool icons as the grid while preserving website artwork', () => {
    wrapper = mount(HomeDock, { props: { items: [
      { ...item, icon: '/legacy-weather.png' },
      { id: 'site', title: '网站', color: '#123456', mark: 'S', icon: '/site.png' },
    ] } })
    const tool = wrapper.get('[data-dock-item-id="weather"] .home-dock-icon')
    expect(tool.attributes('data-action')).toBe('weather')
    expect(tool.find('svg').exists()).toBe(true)
    expect(tool.find('img').exists()).toBe(false)
    expect(wrapper.get('[data-dock-item-id="site"] img').attributes('src')).toBe('/site.png')
  })
})

describe('HomeDock context menu', () => {
  it('hides dock labels while keeping accessible names and tooltips', () => {
    wrapper = mount(HomeDock, { props: { items: [item] } })

    const button = wrapper.get('[data-dock-item-id="weather"]')
    expect(wrapper.find('.home-dock-label').exists()).toBe(false)
    expect(button.attributes('aria-label')).toBe('打开天气')
    expect(wrapper.get('.home-dock-entry:has([data-dock-item-id="weather"])').attributes('data-title')).toBe('天气')
    expect(button.attributes('title')).toBeUndefined()
    expect(wrapper.find('.home-dock-remove').exists()).toBe(false)
    expect(wrapper.get('.home-dock').classes()).toContain('magnification-off')
  })

  it('can disable icon magnification', () => {
    wrapper = mount(HomeDock, { props: { items: [item], magnificationEnabled: false } })

    expect(wrapper.get('.home-dock').classes()).toContain('magnification-off')
  })

  it('sizes the icon and its button together', () => {
    wrapper = mount(HomeDock, { props: { items: [item], iconSize: 58 } })

    expect(wrapper.get('.home-dock').attributes('style')).toContain('--dock-size-setting: 58px')
    expect(wrapper.get('.home-dock').attributes('style')).toContain('--dock-gap-setting: 2px')
  })

  it('removes an item from its right-click menu', async () => {
    wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [item] } })

    await wrapper.get('[data-dock-item-id="weather"]').trigger('contextmenu')
    const menu = document.body.querySelector('.dock-context-menu')
    expect(menu).not.toBeNull()
    expect(menu?.getAttribute('role')).toBe('menu')
    expect(menu?.textContent).toContain('从 Dock 移除')
    menu?.querySelector<HTMLButtonElement>('.danger')?.click()
    await nextTick()

    expect(wrapper.emitted('remove')).toEqual([['weather']])
    expect(document.body.querySelector('.dock-context-menu')).toBeNull()
  })

  it('applies the dark theme to its teleported context menu', async () => {
    wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [item], darkTheme: true } })
    await wrapper.get('[data-dock-item-id="weather"]').trigger('contextmenu')

    expect(document.body.querySelector('.dock-context-theme.theme-dark .dock-context-menu')).not.toBeNull()
  })

  it('updates the open teleported menu in place and clears its Dock state on Escape', async () => {
    wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [item] } })
    const trigger = wrapper.get('[data-dock-item-id="weather"]')
    await trigger.trigger('contextmenu')
    const menu = document.body.querySelector<HTMLElement>('.mac-dock-context .dock-context-menu')!
    expect(wrapper.find('.dock-context-menu').exists()).toBe(false)
    expect(menu.closest('.theme-dark')).toBeNull()
    for (const darkTheme of [true, false]) {
      await wrapper.setProps({ darkTheme })
      expect(document.querySelector('.mac-dock-context .dock-context-menu')).toBe(menu)
      expect(menu.parentElement?.classList.contains('theme-dark')).toBe(darkTheme)
      expect(wrapper.get('.home-dock').classes('dock-menu-open')).toBe(true)
      expect(document.activeElement).toBe(menu.querySelector('[role=menuitem]'))
    }
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.querySelector('.mac-dock-context')).toBeNull()
    expect(wrapper.get('.home-dock').classes('dock-menu-open')).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })
})

describe('Dock folder grid', () => {
  function folder(id: string): LauncherItem {
    const data = { id, title: id, color: '#3567aa', mark: 'F', shortcutIds: [] }
    return { ...data, folder: data }
  }
  const root = folder('项目')
  function setup(entries: LauncherItem[] = []) {
    wrapper = mount(HomeDock, { attachTo: document.body, props: {
      items: [root, item], darkTheme: true, autoHide: true,
      folderItems: current => current.id === root.id ? entries : [],
    } })
    return wrapper.get<HTMLButtonElement>('[data-dock-item-id="项目"]')
  }
  const menu = () => document.querySelector<HTMLElement>('.dock-folder')!
  const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

  it('anchors an empty folder to its slot and keeps the usual right-click actions separate', async () => {
    const pin = setup()
    vi.spyOn(pin.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(270, 490, 44, 44))
    await pin.trigger('click')
    await nextTick()
    expect(wrapper!.emitted('open')).toBeUndefined()
    expect(pin.attributes('aria-expanded')).toBe('true')
    expect(menu().closest('.theme-dark')).not.toBeNull()
    expect(menu().style.getPropertyValue('--dock-x')).toBe('292px')
    expect(menu().style.getPropertyValue('--dock-y')).toBe('480px')
    expect(menu().textContent).toContain('空文件夹')
    expect(document.activeElement?.textContent).toBe('在 Finder 中打开')
    expect(press('Escape')).toBe(false)
    await nextTick()
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(pin.element)
    expect(pin.attributes('aria-expanded')).toBe('false')
    await pin.trigger('click')
    await pin.trigger('click')
    expect(menu()).toBeNull()
    await pin.trigger('contextmenu')
    expect(menu()).toBeNull()
    expect(document.querySelector('.dock-context-menu .danger')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('.dock-context-menu button')!.click()
    expect(wrapper!.emitted('open')).toEqual([[root, undefined]])
  })

  it('uses the rendered column count, restores the parent selection and reaches Finder by keyboard', async () => {
    const pin = setup(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(folder))
    await pin.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    menu().querySelector<HTMLElement>('.dock-grid')!.style.gridTemplateColumns = '84px 84px 84px'
    expect(document.activeElement?.textContent).toBe('A')
    press('ArrowDown')
    expect(document.activeElement?.textContent).toBe('D')
    press('ArrowRight')
    expect(document.activeElement?.textContent).toBe('E')
    press('ArrowUp')
    expect(document.activeElement?.textContent).toBe('B')
    press('ArrowLeft')
    expect(document.activeElement?.textContent).toBe('A')
    press('End')
    expect(document.activeElement?.textContent).toBe('在 Finder 中打开')
    press('Home')
    press('ArrowRight')
    const enter = async () => {
      const button = document.activeElement as HTMLButtonElement
      button.click()
      await nextTick()
      await nextTick()
      expect(menu().getAttribute('aria-label')).toBe('B')
      expect(document.activeElement?.textContent).toBe('返回上一级')
      expect(pin.attributes('aria-expanded')).toBe('true')
    }
    await enter()
    press('Backspace')
    await nextTick()
    await nextTick()
    expect(document.activeElement?.textContent).toBe('B')
    await enter()
    press('End')
    const finder = document.activeElement as HTMLButtonElement
    finder.click()
    expect(wrapper!.emitted('open')?.[0]?.[0]).toMatchObject({ id: 'B' })
    expect(document.activeElement).toBe(pin.element)
  })

  it('keeps all 500 shortcuts accessible without loading remote artwork and forwards middle clicks', async () => {
    const links = Array.from({ length: 500 }, (_, i) => {
      const shortcut = { id: String(i), title: '网站' + i, url: 'https://example.test/', mark: 'S', color: '#3567aa' }
      return { ...shortcut, shortcut, icon: i ? 'https://icons.example/test' : '/local.png' }
    })
    const pin = setup(links)
    await pin.trigger('click')
    const cells = menu().querySelectorAll<HTMLButtonElement>('.dock-grid button')
    expect(cells).toHaveLength(500)
    expect(menu().querySelectorAll('img')).toHaveLength(1)
    const image = menu().querySelector('img')!
    expect(image.draggable).toBe(false)
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(cells[0]!.textContent).toContain('S')
    const event = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    cells[499]!.dispatchEvent(event)
    await nextTick()
    expect(wrapper!.emitted('open')).toEqual([[links[499], event]])
    expect(menu()).toBeNull()
  })

  it('dismisses on outside input, scrolling the Dock, blocking or losing the pin', async () => {
    const pin = setup()
    await pin.trigger('click')
    await nextTick()
    const focused = document.activeElement as HTMLElement
    focused.blur()
    await nextTick()
    expect(document.activeElement).toBe(focused)
    document.body.click()
    await nextTick()
    expect(menu()).toBeNull()
    await pin.trigger('click')
    await wrapper!.get('.home-dock-track').trigger('scroll')
    expect(menu()).toBeNull()
    await pin.trigger('click')
    await wrapper!.setProps({ blocked: true })
    expect(menu()).toBeNull()
    await wrapper!.setProps({ blocked: false })
    await pin.trigger('click')
    await wrapper!.setProps({ items: [item] })
    expect(menu()).toBeNull()
    expect(wrapper!.emitted('open')).toBeUndefined()
  })

  it('disambiguates a swipe, a tap and a native pin drag including the trailing click', async () => {
    const pin = setup()
    beginTouchGesture()
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1 }))
    pin.element.dispatchEvent(touchClick(1))
    await nextTick()
    expect(menu()).toBeNull()
    pin.element.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 2 }))
    pin.element.dispatchEvent(touchClick(2))
    await nextTick()
    expect(menu()).not.toBeNull()
    await pin.trigger('dragstart')
    expect(menu()).toBeNull()
    await wrapper!.get('.home-dock-track').trigger('drop')
    await pin.trigger('dragend')
    pin.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await nextTick()
    expect(menu()).toBeNull()
    expect(wrapper!.emitted('reorder')).toEqual([[root.id, undefined, false]])
    expect(wrapper!.emitted('open')).toBeUndefined()
    await pin.trigger('pointerdown')
    pin.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await nextTick()
    expect(menu()).not.toBeNull()
  })
})

describe('HomeDock magnification', () => {
  it.each([
    { pins: 0, size: 37, gap: 0 },
    { pins: 4, size: 49, gap: 2 },
    { pins: 24, size: 67, gap: 16 },
  ])('uses measured centers across dividers and scrolling with $pins pins and $size px slots', async ({ pins, size, gap }) => {
    const items = Array.from({ length: pins }, (_, i) => ({ ...item, id: 'pin-' + i }))
    const view = windowView(openWindow(emptyWindows(), { workspaceId: 'home', panelId: 'notes' }), 'home', [])
    wrapper = mount(HomeDock, { props: { items, view, magnificationEnabled: true, iconSize: size - 5, iconGap: gap } })
    const dock = wrapper.get<HTMLElement>('.home-dock').element
    const track = wrapper.get<HTMLElement>('.home-dock-track').element
    const slots = Array.from(track.querySelectorAll<HTMLElement>('.home-dock-entry'))
    const centers: number[] = []
    let left = 100
    for (const slot of slots) {
      if (slot.classList.contains('dock-divider')) left += 16
      Object.defineProperties(slot, { offsetParent: { value: track }, offsetLeft: { value: left }, offsetWidth: { value: size } })
      centers.push(left + size / 2)
      // A FLIP translation must not affect the horizontal center.
      vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue(new DOMRect(left + 18, 100, size, size))
      left += size + gap
    }
    const width = pins === 24 ? 800 : left + 100
    const rect = new DOMRect(0, 0, width, 200)
    vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue(rect)
    const measure = vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(rect)
    const scale = (i: number) => Number(slots[i]!.style.getPropertyValue('--dock-scale'))
    let frame: FrameRequestCallback | undefined, time = 0
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frame = callback; return 1 })
    function settle() {
      for (let i = 0; frame && i < 60; i++) {
        const callback = frame
        frame = undefined
        callback(time += 16)
      }
      expect(frame).toBeUndefined()
    }
    function point(i: number, dy = 0) {
      dock.dispatchEvent(pointerEvent('pointermove', { pointerType: 'mouse', clientX: centers[i]! - track.scrollLeft, clientY: 100 + size / 2 + dy }))
      settle()
    }
    try {
      expect(slots).toHaveLength(pins + 3)
      for (const i of [1, 2, pins === 24 ? 4 : slots.length - 1]) {
        point(i)
        expect(scale(i)).toBe(1.65)
        expect(scale(i - 1)).toBeLessThan(scale(i))
      }
      const reads = measure.mock.calls.length
      point(2, size / 2)
      expect(scale(2)).toBeLessThan(1.65)
      expect(measure).toHaveBeenCalledTimes(reads)
      if (pins === 24) {
        point(4)
        track.scrollLeft = centers[13]! - centers[4]!
        await wrapper.get('.home-dock-track').trigger('scroll')
        settle()
        expect(scale(13)).toBe(1.65)
        expect(scale(4)).toBe(1)
        expect(measure.mock.calls.length).toBeGreaterThan(reads)
        track.scrollLeft = left + 100 - width
        await wrapper.get('.home-dock-track').trigger('scroll')
        point(slots.length - 1)
        expect(scale(slots.length - 1)).toBe(1.65)
      }
    } finally {
      request.mockRestore()
    }
  })

  it('uses stable icon positions while magnifying and clears styles on leave', () => {
    wrapper = mount(HomeDock, {
      props: {
        items: [item, { ...item, id: 'mail', title: '邮件' }, { ...item, id: 'maps', title: '地图' }],
        magnificationEnabled: true,
      },
    })
    const entries = wrapper.findAll('.home-dock-entry')
    entries.forEach((entry, index) => {
      vi.spyOn(entry.element, 'getBoundingClientRect').mockReturnValue({
        left: index * 50, width: 48, right: index * 50 + 48, top: 0, bottom: 48,
        height: 48, x: index * 50, y: 0, toJSON: () => ({}),
      } as DOMRect)
    })
    const frames: { current?: FrameRequestCallback } = {}
    function advance(time: number) {
      const callback = frames.current
      frames.current = undefined
      callback?.(time)
    }
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.current = callback
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})

    wrapper.get('.home-dock').element.dispatchEvent(pointerEvent('pointermove', {
      pointerType: 'mouse', clientX: 24,
    }))
    advance(16)
    const scale = () => Number((entries[0]!.element as HTMLElement).style.getPropertyValue('--dock-scale'))
    expect(scale()).toBeGreaterThan(1)
    expect(scale()).toBeLessThan(1.65)
    advance(32)
    const beforeRetarget = scale()
    wrapper.get('.home-dock').element.dispatchEvent(pointerEvent('pointermove', { pointerType: 'mouse', clientX: 124 }))
    // New target is lower, but the inherited positive velocity means the
    // scale initially continues rising rather than jumping to the new target.
    advance(48)
    expect(scale()).toBeGreaterThan(beforeRetarget)
    wrapper.get('.home-dock').element.dispatchEvent(pointerEvent('pointermove', { pointerType: 'mouse', clientX: 24 }))
    for (let time = 64; time <= 640; time += 16) advance(time)

    expect((entries[0]!.element as HTMLElement).style.getPropertyValue('--dock-scale')).toBe('1.650')
    expect(Number((entries[1]!.element as HTMLElement).style.getPropertyValue('--dock-scale'))).toBeGreaterThan(1)
    expect(parseFloat((entries[2]!.element as HTMLElement).style.getPropertyValue('--dock-shift-x'))).toBeGreaterThan(parseFloat((entries[0]!.element as HTMLElement).style.getPropertyValue('--dock-shift-x')))
    expect((entries[1]!.element as HTMLElement).style.width).toBe('')
    expect(wrapper.get('.home-dock').classes()).toContain('is-magnifying')

    wrapper.get('.home-dock').element.dispatchEvent(pointerEvent('pointerleave', {}))
    for (let time = 656; time <= 1296; time += 16) advance(time)

    expect((entries[0]!.element as HTMLElement).style.getPropertyValue('--dock-scale')).toBe('')
    expect((entries[1]!.element as HTMLElement).style.getPropertyValue('--dock-shift-x')).toBe('')
    expect(wrapper.get('.home-dock').classes()).not.toContain('is-magnifying')
  })
})

it('offers keyboard reordering without dragging', async () => {
  wrapper = mount(HomeDock, { props: { items: [item, { ...item, id: 'mail', title: '邮件' }] } })
  await wrapper.get('[data-dock-item-id="weather"]').trigger('keydown', { key: 'ArrowRight', shiftKey: true })
  expect(wrapper.emitted('reorder')).toEqual([['weather', 'mail', true]])
})

it('retains the visible position and velocity across interrupted spring reordering', async () => {
  const mail = { ...item, id: 'mail', title: '邮件' }
  wrapper = mount(HomeDock, { props: { items: [item, mail] } })
  const frames: { current?: FrameRequestCallback } = {}
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.current = callback; return 1 })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames.current = undefined })
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const advance = () => { now += 16; const cb = frames.current; frames.current = undefined; cb?.(now) }
  const track = wrapper.get('.home-dock-track').element as HTMLElement
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({ left: 0 } as DOMRect)
  const slots = wrapper.findAll('.home-dock-entry:has([data-dock-item-id])').map(entry => entry.element as HTMLElement)
  const offset = (el: HTMLElement) => Array.from(track.children).indexOf(el) * 50
  const translation = (el: HTMLElement) => Number(el.style.transform.match(/translateX\(([^p]+)px\)/)?.[1] ?? 0)
  slots.forEach(el => {
    Object.defineProperties(el, { offsetParent: { value: track }, offsetLeft: { get: () => offset(el) }, offsetWidth: { value: 48 } })
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => ({ left: offset(el) + translation(el), width: 48 } as DOMRect))
  })
  try {
    await wrapper.setProps({ items: [mail, item] })
    await nextTick()
    expect(translation(slots[0]!)).toBe(-50)
    advance(); advance()
    const before = offset(slots[0]!) + translation(slots[0]!)
    expect(before).toBeGreaterThan(0)
    await wrapper.setProps({ items: [item, mail] })
    await nextTick()
    expect(offset(slots[0]!) + translation(slots[0]!)).toBeCloseTo(before)
    advance()
    // The direction changed but the retained positive velocity initially
    // still moves the item right, instead of restarting at zero velocity.
    expect(offset(slots[0]!) + translation(slots[0]!)).toBeGreaterThan(before)
    for (let i = 0; i < 60; i++) advance()
    expect(slots.every(el => !el.style.transform)).toBe(true)
    expect(frames.current).toBeUndefined()
  } finally { wrapper.unmount(); wrapper = undefined; vi.restoreAllMocks() }
})

it('uses layout geometry instead of a transformed slot for drag insertion', async () => {
  wrapper = mount(HomeDock, { props: { items: [item, { ...item, id: 'mail', title: '邮件' }] } })
  const track = wrapper.get('.home-dock-track').element as HTMLElement
  const target = wrapper.findAll('.home-dock-entry:has([data-dock-item-id])')[1]!.element as HTMLElement
  Object.defineProperties(target, { offsetParent: { value: track }, offsetLeft: { value: 50 }, offsetWidth: { value: 48 } })
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({ left: 100 } as DOMRect)
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ left: 200, width: 48 } as DOMRect)
  await wrapper.get('[data-dock-item-id="weather"]').trigger('dragstart')
  await wrapper.findAll('.home-dock-entry:has([data-dock-item-id])')[1]!.trigger('dragover', { clientX: 180 })
  expect(target.classList.contains('dock-drop-after')).toBe(true)
  await wrapper.findAll('.home-dock-entry:has([data-dock-item-id])')[1]!.trigger('drop', { clientX: 180 })
  expect(wrapper.emitted('reorder')).toEqual([['weather', 'mail', true]])
})

it('previews empty, first, middle and trailing slots without reading the protected drag payload', async () => {
  const dataTransfer = {types:['application/x-inftab-dock'], getData:vi.fn(()=>'notes')}
  wrapper = mount(HomeDock, { props: { items: [] } })
  const track = wrapper.get('.home-dock-track')
  await track.trigger('dragover',{dataTransfer})
  expect(wrapper.get('.dock-drop-after [data-system]').attributes('data-system')).toBe('launchpad')
  await track.trigger('dragleave')
  expect(wrapper.find('.dock-drop-after').exists()).toBe(false)
  await wrapper.setProps({items:[item, {...item,id:'mail',title:'邮件'}]})
  const first = wrapper.get('.home-dock-entry:has([data-dock-item-id="weather"])')
  vi.spyOn(first.element,'getBoundingClientRect').mockReturnValue(new DOMRect(100,0,40,40))
  await first.trigger('dragover',{dataTransfer,clientX:105})
  expect(first.classes()).toContain('dock-drop-before')
  await first.trigger('dragleave',{relatedTarget:track.element})
  expect(first.classes()).toContain('dock-drop-before')
  await first.trigger('dragover',{dataTransfer,clientX:135})
  expect(first.classes()).toContain('dock-drop-after')
  await track.trigger('dragover',{dataTransfer})
  expect(wrapper.get('.dock-drop-after [data-dock-item-id]').attributes('data-dock-item-id')).toBe('mail')
  expect(dataTransfer.getData).not.toHaveBeenCalled()
  await track.trigger('drop',{dataTransfer})
  expect(wrapper.emitted('reorder')).toEqual([['notes',undefined,false]])
  expect(wrapper.find('.dock-drop-after,.dock-drop-before,.dock-dragging').exists()).toBe(false)
})

it('reveals auto-hide for incoming Finder or desktop drags without granting removal', async () => {
  wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [item], autoHide: true } })
  const dock = wrapper.get('.home-dock')
  const desktop = document.createElement('div')
  desktop.className = 'desktop-canvas'
  document.body.append(desktop)
  try {
    for (const type of ['text/plain', 'application/x-inftab-dock', 'application/x-inftab-shortcuts']) {
      const dataTransfer = { types: [type], getData: vi.fn(() => item.id) }
      desktop.dispatchEvent(pointerEvent('dragstart', { dataTransfer }))
      await nextTick()
      expect(dock.classes().includes('dock-dragging')).toBe(type !== 'text/plain')
      desktop.dispatchEvent(pointerEvent('dragover', { dataTransfer }))
      desktop.dispatchEvent(pointerEvent('drop', { dataTransfer }))
      desktop.dispatchEvent(pointerEvent('dragend', { dataTransfer }))
      await nextTick()
      expect(dock.classes()).not.toContain('dock-dragging')
      expect(dataTransfer.getData).not.toHaveBeenCalled()
      expect(wrapper.emitted('remove')).toBeUndefined()
    }
  } finally {
    desktop.remove()
  }
})

it('only commits a previewed desktop drop and cancels stale, foreign and returned drags', async () => {
  wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [item], autoHide: true } })
  const pin = wrapper.get('[data-dock-item-id]')
  const desktop = document.createElement('div')
  desktop.className = 'desktop-canvas'
  const icon = desktop.appendChild(document.createElement('button'))
  document.body.append(desktop)
  const dataTransfer = { dropEffect: 'none', setData: vi.fn(), getData: vi.fn(() => item.id) }
  const send = async (type: string, target: Element = desktop) => {
    const event = pointerEvent(type, { dataTransfer })
    target.dispatchEvent(event)
    await nextTick()
    return event.defaultPrevented
  }
  const preview = async () => {
    await pin.trigger('dragstart', { dataTransfer })
    expect(await send('dragover')).toBe(true)
    expect(wrapper!.get('.dock-remove-hint').text()).toBe('从 Dock 移除')
    expect(wrapper!.get('.home-dock').classes()).toContain('dock-dragging')
  }
  try {
    expect(await send('dragover')).toBe(false)
    await pin.trigger('dragstart', { dataTransfer })
    expect(await send('drop')).toBe(false)
    for (const cancel of ['Escape', 'blur', 'dragend', 'invalid', 'return', 'mismatch', 'blocked']) {
      await preview()
      if (cancel === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      if (cancel === 'blur') window.dispatchEvent(new Event('blur'))
      if (cancel === 'dragend') {
        dataTransfer.dropEffect = 'none'
        await pin.trigger('dragend', { dataTransfer })
      }
      if (cancel === 'invalid') expect(await send('drop', icon)).toBe(false)
      if (cancel === 'return') {
        await pin.trigger('dragover', { dataTransfer })
        expect(wrapper.find('.dock-remove-hint').exists()).toBe(false)
        await pin.trigger('drop', { dataTransfer })
      }
      if (cancel === 'mismatch') dataTransfer.getData.mockReturnValueOnce('other')
      if (cancel === 'blocked') await wrapper.setProps({ blocked: true })
      expect(await send('drop')).toBe(false)
      expect(wrapper.find('.dock-remove-hint,.dock-dragging').exists()).toBe(false)
      expect(wrapper.emitted('remove')).toBeUndefined()
    }
    await wrapper.setProps({ blocked: false })
    dataTransfer.getData.mockClear()
    await preview()
    expect(dataTransfer.getData).not.toHaveBeenCalled()
    expect(await send('drop')).toBe(true)
    expect(await send('drop')).toBe(false)
    await pin.trigger('dragend')
    expect(wrapper.emitted('remove')).toEqual([[item.id]])
    expect(wrapper.emitted('reorder')).toBeUndefined()
  } finally {
    desktop.remove()
  }
})

it('moves a dock drag to the blank end and announces a self-drop without changing order', async () => {
  let dockIds = ['weather', 'mail']
  const mail = { ...item, id: 'mail', title: '邮件' }
  wrapper = mount(HomeDock, {
    props: {
      items: [item, mail],
      dockDrop: (sourceId, targetId, after) => {
        const result = applyDockDrop(dockIds, sourceId, targetId, after)
        dockIds = result.dockItemIds
        return result
      },
    },
  })

  await wrapper.get('[data-dock-item-id="weather"]').trigger('dragstart')
  await wrapper.get('.home-dock-track').trigger('drop')
  expect(dockIds).toEqual(['mail', 'weather'])
  expect(wrapper.get('[role="status"]').text()).toBe('已调整天气在 Dock 中的位置。')

  await wrapper.get('[data-dock-item-id="weather"]').trigger('dragstart')
  await wrapper.get('[data-dock-item-id="weather"]').trigger('dragover')
  await wrapper.get('.home-dock-entry:has([data-dock-item-id="weather"])').trigger('drop')
  expect(dockIds).toEqual(['mail', 'weather'])
  expect(wrapper.get('[role="status"]').text()).toBe('已保持天气在 Dock 中的原顺序。')
})

it('accepts the shared native drag payload from Finder or the desktop and uses the same result text', async () => {
  let dockIds = ['mail']
  const dataTransfer = { getData: (type: string) => type === 'application/x-inftab-dock' ? 'weather' : '' }
  wrapper = mount(HomeDock, {
    props: {
      items: [item, { ...item, id: 'mail', title: '邮件' }],
      dockDrop: (sourceId, targetId, after) => {
        const result = applyDockDrop(dockIds, sourceId, targetId, after)
        dockIds = result.dockItemIds
        return result
      },
    },
  })
  const track = wrapper.get('.home-dock-track')
  await track.trigger('dragover', { dataTransfer })
  await track.trigger('drop', { dataTransfer })
  expect(dockIds).toEqual(['mail', 'weather'])
  expect(wrapper.get('[role="status"]').text()).toBe('已将天气固定到 Dock。')
})

it('restores focus lost during a keyed move even with reduced motion', async () => {
  const mail = { ...item, id: 'mail', title: '邮件' }
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [item, mail] } })
  const button = wrapper.get('[data-dock-item-id="weather"]').element as HTMLButtonElement
  button.focus()
  const pending = wrapper.setProps({ items: [mail, item] })
  await pending
  await nextTick()
  expect(document.activeElement).toBe(button)
  expect(wrapper.findAll('.home-dock-entry:has([data-dock-item-id])').every(entry => !(entry.element as HTMLElement).style.transform)).toBe(true)
  vi.unstubAllGlobals()
})

it('toggles Launchpad on a Dock swipe and suppresses the synthesized tap', async () => {
  wrapper = mount(HomeDock, { props: { items: [] } })
  const dock = wrapper.get('.home-dock')
  dock.element.dispatchEvent(pointerEvent('pointerdown', { pointerId:1, pointerType:'touch', button:0, clientX:30, clientY:145 }))
  window.dispatchEvent(pointerEvent('pointermove', { pointerId:1, clientX:33, clientY:80 }))
  window.dispatchEvent(pointerEvent('pointerup', { pointerId:1 }))
  wrapper.get('[data-system="launchpad"]').element.dispatchEvent(touchClick(1))
  expect(wrapper.emitted('run')).toEqual([['launchpad']])
  expect(wrapper.emitted('open')).toBeUndefined()
})

it('keeps both system entries outside the 24-pin list, with their own context actions', async () => {
  const items = Array.from({length:24}, (_, i) => ({...item, id: i ? String(i) : 'finder'}))
  wrapper = mount(HomeDock, { attachTo: document.body, props: {items} })
  expect(wrapper.findAll('[data-dock-item-id]')).toHaveLength(24)
  expect(wrapper.findAll('[data-system]')).toHaveLength(2)
  expect(wrapper.findAll('.dock-divider')).toHaveLength(1)
  await wrapper.get('[data-system="desktop:finder"]').trigger('contextmenu')
  const menu = document.querySelector('.dock-context-menu')!
  expect(menu.querySelector('.danger')).toBeNull()
  menu.querySelector('button')!.click()
  expect(wrapper.emitted('run')).toEqual([['desktop:finder']])
  expect(wrapper.emitted('remove')).toBeUndefined()
})

describe('application actions in the Dock', () => {
  const spaces = [{ id: 'home', name: '主页', itemIds: [] }, { id: 'work', name: '工作', itemIds: [] }]
  const state = openWindow(openWindow(emptyWindows(), { workspaceId: 'work' }), { workspaceId: 'home', panelId: 'weather' })
  const view = windowView(updateWindow(state, 1, { minimized: true }), 'home', spaces)
  const menu = () => document.querySelector<HTMLElement>('.dock-context-menu')!
  const actions = () => Array.from(menu().querySelectorAll('button'))

  it('keeps the running dot and distinguishes showing a hidden app from restoring one window', async () => {
    const both = updateWindow(openWindow(state, { workspaceId: 'home' }), 3, { minimized: true })
    wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [], view: windowView(both, 'work', spaces) } })
    const finder = wrapper.get('[data-system="desktop:finder"]')
    expect(finder.get('.dock-running-dot').attributes('data-state')).toBe('current')
    await finder.trigger('contextmenu')
    actions().find(b => b.textContent === '隐藏')!.click()
    await nextTick()
    expect(wrapper.emitted('hide')).toEqual([['finder']])
    expect(wrapper.emitted('quit')).toBeUndefined()
    expect(document.activeElement).toBe(finder.element)
    await wrapper.setProps({ view: windowView(hideApplication(both, 'finder'), 'work', spaces) })
    expect(finder.attributes('data-running')).toBe('true')
    expect(finder.get('.dock-running-dot').attributes('data-state')).toBe('hidden')
    expect(finder.attributes('aria-description')).toBe('已隐藏')
    await finder.trigger('contextmenu')
    expect(menu().textContent).toContain('已隐藏 · 已最小化 · 主页')
    expect(actions().map(b => b.textContent)).not.toContain('隐藏')
    actions().find(b => b.textContent === '显示应用')!.click()
    expect(wrapper.emitted('show')).toEqual([['finder']])
    expect(wrapper.emitted('activate')).toBeUndefined()
    await finder.trigger('click')
    await wrapper.get('[data-window="3"]').trigger('click')
    expect(wrapper.emitted('activate')).toEqual([[1], [3]])
  })

  it('uses global pin capacity, skips the disabled action and restores keyboard focus', async () => {
    const pinned = Array.from({ length: 24 }, (_, i) => 'other-' + i)
    const dockDrop = vi.fn((id: string) => applyDockDrop(pinned.slice(1), id))
    const launcherById = new Map([[item.id, item]])
    wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [], pinned, view, dockDrop, launcherById } })
    const button = wrapper.get<HTMLButtonElement>('[data-window="2"]')
    await button.trigger('keydown', { key: 'F10', shiftKey: true })
    await nextTick()
    expect(document.activeElement?.textContent).toBe('显示窗口')
    const disabled = actions().find(b => b.textContent === 'Dock 已满')!
    expect(disabled.disabled).toBe(true)
    disabled.click()
    expect(dockDrop).not.toHaveBeenCalled()
    expect(wrapper.emitted('remove')).toBeUndefined()
    expect(menu().querySelector('[aria-current]')?.textContent).toContain('天气')
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement?.textContent).toBe('显示全部窗口')
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.activeElement).toBe(button.element)
    expect(menu()).toBeNull()
    await wrapper.setProps({ pinned: pinned.slice(1) })
    await button.trigger('contextmenu')
    actions().find(b => b.textContent === '固定到 Dock')!.click()
    await nextTick()
    expect(dockDrop).toHaveBeenCalledWith('weather', undefined, false)
    expect(wrapper.get('[role=status]').text()).toContain('已将天气固定到 Dock')
    expect(menu()).toBeNull()
  })

  it('never interprets a minimized Finder window or a numeric shortcut ID as a tool pin', async () => {
    const shortcut = { id: '1', title: '链接', url: 'https://example.test/', color: '#fff', mark: 'L' }
    wrapper = mount(HomeDock, { attachTo: document.body, props: { items: [{ ...shortcut, shortcut }], view } })
    await wrapper.get('[data-window="1"]').trigger('contextmenu')
    expect(menu().textContent).toContain('已最小化 · 工作')
    expect(menu().textContent).not.toContain('Dock')
    actions().find(b => b.textContent === '退出')!.click()
    await nextTick()
    expect(wrapper.emitted('quit')).toEqual([['finder']])
    await wrapper.get('[data-dock-item-id="1"]').trigger('contextmenu')
    expect(actions().map(b => b.textContent?.trim())).toEqual(['打开', '从 Dock 移除'])
    expect(menu().querySelector('.window-menu-item')).toBeNull()
    await wrapper.setProps({ blocked: true })
    expect(menu()).toBeNull()
  })
})
