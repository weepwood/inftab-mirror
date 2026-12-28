// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultPreferences, launcherItems, wallpaperChoices } from './data/defaults'
import * as imageProcessing from './data/images'
import WeatherPanel from './components/WeatherPanel.vue'
import App from './App.vue'
import { storageWriteErrorEvent, storageWriteSuccessEvent } from './composables/useStoredState'

// jsdom does not implement the modal top layer; real inertness/pickers are E2E checks.
Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.open = true
    this.querySelector<HTMLElement>('button')?.focus()
  },
})

let wrapper: VueWrapper = null!

async function mountApp(launchpad = false): Promise<VueWrapper> {
  wrapper = mount(App, { attachTo: document.body, global: { stubs: { transition: false } } })
  await vi.waitFor(() => {
    expect(wrapper.find('.desktop-surface').exists()).toBe(true)
    expect(wrapper.find('.menu-bar').exists()).toBe(true)
    expect(wrapper.find('.home-dock').exists()).toBe(true)
  }, { timeout: 5000 })
  if (launchpad) {
    await wrapper.get('[data-system="launchpad"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.shortcut-grid-wrap').exists()).toBe(true))
  } else if (JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').showSearchBar) {
    await vi.waitFor(() => expect(wrapper.find('.search-area').exists()).toBe(true))
  }
  return wrapper
}

async function menuAction(menu: string, item: string) {
  await wrapper.get(`[data-menu="${menu}"]`).trigger('click')
  await wrapper.findAll('.desktop-dropdown button').find(button => button.text().includes(item))!.trigger('click')
  await flushPromises()
}

async function waitForSpotlight() {
  await vi.dynamicImportSettled()
  expect(wrapper.get('.spotlight').attributes('open')).toBeDefined()
  expect(document.activeElement).toBe(wrapper.get('.spotlight input').element)
}

async function flushLocalStorageWrites() {
  await nextTick()
  window.dispatchEvent(new Event('pagehide'))
}

async function openLauncher(id: string) {
  const builtin = launcherItems.find((item) => item.id === id || item.title === id)
  const trigger = builtin && !wrapper.find('.launchpad').exists()
    ? wrapper.get(`.desktop-icon[data-item-id="${builtin.id}"]`)
    : builtin
    ? wrapper.get(`[data-item-id="${builtin.id}"] .shortcut-open`)
    : wrapper.get(`.shortcut-open[aria-label="打开${id}"]`)
  await trigger.trigger('click')
  await flushPromises()
  if (builtin) {
    await vi.waitFor(() => expect(wrapper.find(`.tool-window[data-panel="${builtin.id}"] .tool-content > :not(.panel-loading)`).exists()).toBe(true), {timeout: 5000})
  }
  await vi.waitFor(() => expect(wrapper.findAll('.panel-loading').map(el => el.text())).toEqual([]), { timeout: 5000 })
}

async function openShortcutEditor() {
  await wrapper.get('[data-section=home]').trigger('click')
  await wrapper.get('.settings-add-shortcut').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('.shortcut-editor-form').exists()).toBe(true), { timeout: 5_000 })
  await flushPromises()
}

async function openFolderDialog() {
  await wrapper.get('[data-section=home]').trigger('click')
  await wrapper.get('.folder-add-button').trigger('click')
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('.folder-dialog').exists()).toBe(true), { timeout: 5_000 })
}

async function confirmPendingAction() {
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('.confirm-dialog').exists()).toBe(true), { timeout: 5_000 })
  await wrapper.get('.confirm-dialog .confirm-danger').trigger('click')
  await flushPromises()
}

async function selectBackupFile(contents: unknown) {
  await wrapper.get('[data-section=data]').trigger('click')
  wrapper.get<HTMLButtonElement>('.import-backup-button').element.focus()
  const file = new File(['backup'], 'inftab-backup.json', { type: 'application/json' })
  Object.defineProperty(file, 'text', { value: async () => typeof contents === 'string' ? contents : JSON.stringify(contents) })
  const input = wrapper.get('input[accept="application/json,.json"]')
  Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
  await input.trigger('change')
  await vi.dynamicImportSettled()
  await flushPromises()
}

function validBackup(overrides: Record<string, unknown> = {}) {
  return {
    format: 'inftab-workspace',
    version: 1,
    exportedAt: '2026-10-12T00:00:00.000Z',
    preferences: { ...defaultPreferences },
    shortcuts: [],
    folders: [],
    launcherOrder: [],
    todos: [],
    countdowns: [],
    notes: [],
    activeNoteId: '',
    weatherCity: '上海',
    ...overrides,
  }
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null!
  localStorage.clear()
  sessionStorage.clear()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

describe('new-tab landmarks', () => {
  it('starts with a clean homepage and opens search on demand', async () => {
    await mountApp()
    await vi.waitFor(() => expect(wrapper.find('.menu-bar .clock-date').exists()).toBe(true))
    expect(wrapper.get('.menu-bar .clock-time').text()).toMatch(/^\d{2}:\d{2}$/)
    expect(wrapper.find('.search-area').exists()).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))
    await waitForSpotlight()
  })
  it('offers only direct page dots without previous/next arrow controls', async () => {
    await mountApp(true)
    expect(wrapper.find('.page-arrow').exists()).toBe(false)
    expect(wrapper.find('[aria-label="上一页"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="下一页"]').exists()).toBe(false)
    expect(wrapper.findAll('.page-dot').length).toBeGreaterThan(1)
  })

  it.each([
    { type: 'click', options: { ctrlKey: true } },
    { type: 'click', options: { metaKey: true } },
    { type: 'click', options: { shiftKey: true } },
    { type: 'auxclick', options: { button: 1 } },
  ])('keeps modifier and middle-click shortcut opening available: $type $options', async ({ type, options }) => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ openShortcutsInNewTab: false }))
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await mountApp(true)
    await wrapper.get('[data-item-id="jd"] .shortcut-open').trigger(type, options)
    expect(open).toHaveBeenCalledWith('https://www.jd.com/', '_blank', 'noopener,noreferrer')
  })

  it('provides a skip link and a screen-reader page heading', async () => {
    await mountApp(true)

    expect(document.querySelector('.skip-link')?.getAttribute('href')).toBe('#main-content')
    expect(wrapper.get('main h1').text()).toBe('Infinity 新标签页')
    expect(wrapper.get('#main-content').attributes('tabindex')).toBe('-1')
  })
})

describe('new-tab keyboard launcher ordering', () => {
  it('moves a focused launcher and persists the new order', async () => {
    await mountApp(true)
    const weather = wrapper.get('[data-item-id="weather"] .shortcut-open')
    await weather.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await flushLocalStorageWrites()

    const order = JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]') as string[]
    expect(order.indexOf('weather')).toBe(order.indexOf('countdowns') + 1)
    await vi.waitFor(() => {
      const status = wrapper.findAll('[role="status"]').find((item) => item.text().includes('已将天气移动到第2个位置'))
      expect(status?.text()).toContain('已将天气移动到第2个位置')
    })
  })
})

describe('new-tab Dock pointer drops', () => {
  it('persists the real Dock drop result and restores its order after remount', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, dockItemIds: ['weather'] }))
    await mountApp(true)
    await vi.waitFor(() => expect(wrapper.find('.home-dock').exists()).toBe(true))

    const dockTarget = wrapper.get('[data-dock-item-id="weather"]').element
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => dockTarget })
    const pointerEvent = (type: string, values: Record<string, unknown>) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), values)
    wrapper.get('.shortcut-cell[data-item-id="countdowns"]').element.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: 10 }))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 30, clientY: 10 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 30, clientY: 10 }))

    await nextTick()
    const status = wrapper.findAll('[role="status"]').find(item => item.text().includes('纪念日'))
    expect(status?.text()).toBe('已将纪念日固定到 Dock。')
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').dockItemIds).toEqual(['countdowns', 'weather'])

    wrapper.unmount()
    wrapper = null!
    await mountApp(true)
    expect(wrapper.findAll('[data-dock-item-id]').map(item => item.attributes('data-dock-item-id'))).toEqual(['countdowns', 'weather'])
  })
})

it('keeps a hidden launcher pinned when switching between the grid and desktop', async () => {
  localStorage.setItem('inftab.preferences.v1', JSON.stringify({ hiddenLauncherIds: ['weather'], dockItemIds: ['weather'] }))
  await mountApp(true)
  const weatherPin = '[data-dock-item-id="weather"]'
  await vi.waitFor(() => expect(wrapper.find(weatherPin).exists()).toBe(true))
  expect(wrapper.find('[data-item-id="weather"]').exists()).toBe(false)

  await wrapper.get('[data-system="launchpad"]').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('.desktop-icon[data-item-id="todos"]').exists()).toBe(true))
  expect(wrapper.find('[data-item-id="weather"]').exists()).toBe(false)
  expect(wrapper.find(weatherPin).exists()).toBe(true)

  await wrapper.get('[data-system="launchpad"]').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('.shortcut-grid-wrap').exists()).toBe(true))
  expect(wrapper.find('[data-item-id="weather"]').exists()).toBe(false)
  expect(wrapper.find(weatherPin).exists()).toBe(true)
})

describe('new-tab short viewport layout', () => {
  it('fits launcher icons to a short mobile viewport', async () => {
    const heightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    const widthDescriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 360 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    try {
      await mountApp()
      const homeStyle = wrapper.get('main.home').attributes('style') ?? ''
      const fittedIconSize = Number(homeStyle.match(/--fit-icon-size: ([\d.]+)px/)?.[1])

      expect(fittedIconSize).toBeGreaterThan(31)
      expect(fittedIconSize).toBeLessThanOrEqual(defaultPreferences.iconSize)
      expect(Number(homeStyle.match(/--shortcut-gap-y: ([\d.]+)px/)?.[1])).toBeGreaterThanOrEqual(4)
    } finally {
      if (heightDescriptor) Object.defineProperty(window, 'innerHeight', heightDescriptor)
      if (widthDescriptor) Object.defineProperty(window, 'innerWidth', widthDescriptor)
    }
  })
})

describe('new-tab shortcut dialog asynchronous work', () => {
  it('preserves shortcut titles up to the shared 80-character data limit', async () => {
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()

    const title = '长'.repeat(80)
    const titleInput = wrapper.get('.shortcut-dialog input[placeholder="例如：GitHub"]')
    expect(titleInput.attributes('maxlength')).toBe('80')
    await titleInput.setValue(title)
    await wrapper.get('.shortcut-dialog input[placeholder="https://example.com"]').setValue('https://long-title.example/')
    await wrapper.get('.shortcut-editor-form').trigger('submit')
    await flushLocalStorageWrites()

    const shortcuts = JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]') as Array<{ title: string; url: string }>
    expect(shortcuts).toContainEqual(expect.objectContaining({ title, url: 'https://long-title.example/' }))
  })

  it('ignores a shortcut icon upload after its dialog closes and reopens', async () => {
    let resolveCompression!: (dataUrl: string) => void
    vi.spyOn(imageProcessing, 'compressImageBlob').mockImplementation(() => new Promise((resolve) => { resolveCompression = resolve }))
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    const fileInput = wrapper.get('.shortcut-dialog input[type="file"]')
    Object.defineProperty(fileInput.element, 'files', {
      configurable: true,
      value: [new File(['icon'], 'icon.png', { type: 'image/png' })],
    })
    await fileInput.trigger('change')
    await vi.waitFor(() => expect(imageProcessing.compressImageBlob).toHaveBeenCalledOnce())

    await wrapper.get('.shortcut-dialog button[aria-label="关闭"]').trigger('click')
    await openShortcutEditor()
    resolveCompression('data:image/webp;base64,c3RhbGU=')
    await flushPromises()

    expect(wrapper.get('.shortcut-dialog input[placeholder="素材文件名、图片网址或 Base64"]').element).toHaveProperty('value', '')
    expect(wrapper.find('.shortcut-dialog').exists()).toBe(true)
    expect(wrapper.find('.shortcut-dialog [role="alert"]').exists()).toBe(false)
  })

  it('does not save or close a reopened dialog when a previous remote icon save finishes', async () => {
    let resolveImageFetch!: (dataUrl: string) => void
    vi.spyOn(imageProcessing, 'fetchAndCompressImage').mockImplementation(() => new Promise((resolve) => { resolveImageFetch = resolve }))
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    await wrapper.get('.shortcut-dialog input[placeholder="例如：GitHub"]').setValue('Cancelled shortcut')
    await wrapper.get('.shortcut-dialog input[placeholder="https://example.com"]').setValue('https://cancelled.example/')
    await wrapper.get('.shortcut-dialog input[placeholder="素材文件名、图片网址或 Base64"]').setValue('https://images.example/icon.png')
    await wrapper.get('.shortcut-editor-form').trigger('submit')
    await vi.waitFor(() => expect(imageProcessing.fetchAndCompressImage).toHaveBeenCalledOnce())

    await wrapper.get('.shortcut-dialog button[aria-label="关闭"]').trigger('click')
    await openShortcutEditor()
    resolveImageFetch('data:image/webp;base64,c3RhbGU=')
    await flushPromises()
    await flushLocalStorageWrites()

    expect(wrapper.find('.shortcut-dialog').exists()).toBe(true)
    expect(wrapper.get('.shortcut-dialog input[placeholder="例如：GitHub"]').element).toHaveProperty('value', '')
    const shortcuts = JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]') as Array<{ title: string }>
    expect(shortcuts.some((item) => item.title === 'Cancelled shortcut')).toBe(false)
  })
})

describe('new-tab color theme', () => {
  it('applies an explicit dark theme and follows operating-system changes', async () => {
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>()
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => changeListeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => changeListeners.delete(listener),
    }))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, themeMode: 'system' }))
    await mountApp()
    await nextTick()
    expect(wrapper.get('main.home').classes()).not.toContain('theme-dark')

    changeListeners.forEach((listener) => listener({ matches: true } as MediaQueryListEvent))
    await nextTick()
    expect(wrapper.get('main.home').classes()).toContain('theme-dark')

    wrapper.unmount()
    wrapper = null!
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, showSearchBar: true, themeMode: 'dark' }))
    await mountApp()
    await nextTick()
    expect(wrapper.get('main.home').classes()).toContain('theme-dark')
    await wrapper.get('.engine-picker').trigger('click')
    await nextTick()
    expect(document.body.querySelector('.engine-menu')?.classList).toContain('theme-dark')
  })
})

describe('new-tab built-in launcher visibility', () => {
  it('hides a panel from the grid and restores it from settings', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, hiddenLauncherIds: ['weather'] }))
    await mountApp(true)
    await nextTick()
    expect(wrapper.find('[data-item-id="weather"]').exists()).toBe(false)

    await openLauncher('settings')
    await wrapper.get('[data-section=components]').trigger('click')
    const weatherRow = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('显示天气'))!
    const weatherToggle = weatherRow.get('input')
    expect((weatherToggle.element as HTMLInputElement).checked).toBe(false)
    await wrapper.get('.tool-window .close').trigger('click')
    await wrapper.get('[data-system=launchpad]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.shortcut-grid-wrap').exists()).toBe(true))
    await nextTick()
    const settingsButton = wrapper.get('[data-item-id="settings"] .shortcut-open')
    await settingsButton.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    await flushLocalStorageWrites()
    const reordered = JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]') as string[]
    expect(reordered.indexOf('weather')).toBe(0)

    await openLauncher('settings')
    await wrapper.get('[data-section=components]').trigger('click')
    const restoredWeatherRow = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('显示天气'))!
    await restoredWeatherRow.get('input').setValue(true)
    await nextTick()
    await flushLocalStorageWrites()
    expect(wrapper.find('[data-item-id="weather"]').exists()).toBe(true)
    const restoredOrder = JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]') as string[]
    expect(restoredOrder.indexOf('weather')).toBe(0)
  })
})

describe('new-tab wallpaper rotation', () => {
  it('rotates on schedule and persists the new wallpaper for the next tab', async () => {
    vi.useFakeTimers()
    const now = new Date('2026-01-01T12:00:00Z').getTime()
    vi.setSystemTime(now)
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({
      ...defaultPreferences,
      wallpaperRotation: 'hourly',
      wallpaperRotationLastAt: now,
    }))
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout')
    await mountApp()
    await nextTick()
    await flushPromises()
    expect(wrapper.get('main.home').attributes('style')).toContain('forest.webp')
    await vi.waitFor(() => {
      expect(setTimeoutSpy.mock.calls.some(([, delay]) => typeof delay === 'number' && delay > 60 * 60 * 1000 - 1_000 && delay <= 60 * 60 * 1000)).toBe(true)
    })

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    await nextTick()
    expect(wrapper.get('main.home').attributes('style')).toContain('background-image: linear-gradient')
    await flushLocalStorageWrites()
    const savedPreferences = JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}') as typeof defaultPreferences
    expect(savedPreferences.wallpaper).toBe(wallpaperChoices[1]!.value)
    expect(savedPreferences.wallpaperRotationLastAt).toBe(now + 60 * 60 * 1000)
  })

  it('pauses automatic changes while a custom background is active', async () => {
    vi.useFakeTimers()
    const now = new Date('2026-01-01T12:00:00Z').getTime()
    vi.setSystemTime(now)
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({
      ...defaultPreferences,
      wallpaperRotation: 'hourly',
      wallpaperRotationLastAt: now,
      customWallpaper: 'https://example.com/custom-wallpaper.webp',
    }))
    await mountApp()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
    await nextTick()
    expect(wrapper.get('main.home').attributes('style')).toContain('custom-wallpaper.webp')

    await flushLocalStorageWrites()
    const savedPreferences = JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}') as typeof defaultPreferences
    expect(savedPreferences.wallpaper).toBe(defaultPreferences.wallpaper)
    expect(savedPreferences.wallpaperRotationLastAt).toBe(now)
  })
})

describe('focus timer lifecycle', () => {
  it('advances a finished session while its panel is closed', async () => {
    await import('./data/focusTimer')
    vi.useFakeTimers()
    const now = 1_800_000_000_000
    vi.setSystemTime(now)
    localStorage.setItem('inftab.focus-timer.v1', JSON.stringify({
      phase: 'focus', focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15,
      completedSessions: 0, remainingMs: 1_000, endsAt: now + 1_000,
    }))
    await mountApp()

    await vi.advanceTimersByTimeAsync(1_000)
    await flushPromises()
    await flushLocalStorageWrites()

    expect(JSON.parse(localStorage.getItem('inftab.focus-timer.v1') ?? '{}')).toMatchObject({
      phase: 'short-break', completedSessions: 1, endsAt: null, remainingMs: 5 * 60_000,
    })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })
})

describe('overlay leave transitions', () => {
  function setMotion(enabled: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === `(prefers-reduced-motion: ${enabled ? 'no-preference' : 'reduce'})`,
    }))
  }

  // jsdom doesn't load the application stylesheet. Give Vue a real CSS
  // transition to wait for, then finish it explicitly instead of sleeping.
  function holdLeave(selector: string) {
    const backdrop = wrapper.get<HTMLElement>(selector).element
    backdrop.style.transitionDuration = '5s'
    backdrop.style.transitionDelay = '0s'
    return async () => {
      await vi.waitFor(() => expect(backdrop.classList.contains('overlay-leave-to')).toBe(true))
      backdrop.dispatchEvent(new Event('transitionend'))
      await flushPromises()
      expect(backdrop.isConnected).toBe(false)
    }
  }

  it('keeps the original settings opener through a cancelled folder sheet leave', async () => {
    setMotion(true)
    await mountApp()
    await openLauncher('settings')
    await wrapper.get('[data-section=home]').trigger('click')
    const opener = wrapper.get<HTMLButtonElement>('.folder-add-button')
    opener.element.focus()
    const focus = vi.spyOn(opener.element, 'focus')
    await openFolderDialog()
    const first = wrapper.get('.folder-backdrop').element
    await wrapper.get('[aria-label="关闭文件夹"]').trigger('click')
    expect(first.classList.contains('overlay-leave-active')).toBe(true)
    expect(wrapper.get('#main-content').attributes('inert')).toBeDefined()
    expect(focus).not.toHaveBeenCalled()

    // Programmatic re-entry can overtake the old transition.
    await openFolderDialog()
    expect(first.isConnected).toBe(false)
    expect(wrapper.findAll('.folder-backdrop')).toHaveLength(1)
    const finish = holdLeave('.folder-backdrop')
    await wrapper.get('[aria-label="关闭文件夹"]').trigger('click')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }))
    await nextTick()
    expect(wrapper.get('.menu-bar').attributes('inert')).toBeDefined()
    expect(wrapper.find('.spotlight').exists()).toBe(false)
    expect(focus).not.toHaveBeenCalled()
    await finish()
    expect(wrapper.find('.folder-backdrop').exists()).toBe(false)
    expect(wrapper.get('#main-content').attributes('inert')).toBeUndefined()
    expect(focus).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(opener.element)
  })

  it.each([
    ['folder', '.folder-add-button'],
    ['confirm', '.reset-settings-button'],
    ['backup', '.import-backup-button'],
  ])('only releases the top %s dialog after leave', async (type, selector) => {
    setMotion(true)
    await mountApp()
    await openLauncher('settings')
    await wrapper.get(type === 'folder' ? '[data-section=home]' : '[data-section=data]').trigger('click')
    const opener = wrapper.get<HTMLButtonElement>(selector)
    opener.element.focus()
    if (type === 'folder') await openFolderDialog()
    else if (type === 'backup') await selectBackupFile(validBackup())
    else {
      await opener.trigger('click')
      await vi.waitFor(() => expect(wrapper.find('.confirm-dialog').exists()).toBe(true))
    }
    const finish = holdLeave('.modal-backdrop')
    await wrapper.get('.modal-backdrop [role]').trigger('keydown', { key: 'Escape' })
    expect(document.activeElement).not.toBe(opener.element)
    const background = ['.menu-bar', '#main-content', '.desktop-layer', '.desktop-windows', '.home-dock']
    for (const selector of background) expect(wrapper.get(selector).attributes('inert')).toBeDefined()
    await finish()
    for (const selector of background) expect(wrapper.get(selector).attributes('inert')).toBeUndefined()
    expect(document.activeElement).toBe(opener.element)
  })

  it.each([false, true])('waits for both closing layers after deleting the opener (folder first %s)', async folderFirst => {
    setMotion(true)
    const folder = { id: 'folder-test', title: '常用', mark: '▣', color: '#4176e8', shortcutIds: ['jd'] }
    localStorage.setItem('inftab.folders.v1', JSON.stringify([folder]))
    localStorage.setItem('inftab.launcher-order.v1', JSON.stringify([folder.id]))
    await mountApp(true)
    const opener = wrapper.get<HTMLButtonElement>('[data-item-id="folder-test"] .shortcut-open')
    opener.element.focus()
    await opener.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.folder-dialog').exists()).toBe(true))
    const remove = wrapper.get<HTMLButtonElement>('.folder-dialog .danger-action')
    remove.element.focus()
    await remove.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.confirm-dialog').exists()).toBe(true))
    const finishFolder = holdLeave('.folder-backdrop')
    const finishConfirm = holdLeave('.confirm-backdrop')
    await wrapper.get('.confirm-danger').trigger('click')
    expect(opener.element.isConnected).toBe(false)
    await (folderFirst ? finishFolder : finishConfirm)()
    expect(wrapper.get('.menu-bar').element.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).not.toBe(wrapper.get('.spotlight-trigger').element)
    await (folderFirst ? finishConfirm : finishFolder)()
    expect(wrapper.get('.menu-bar').element.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.spotlight-trigger').element)
  })

  it('skips the leave frames when motion is reduced', async () => {
    setMotion(false)
    await mountApp()
    await openLauncher('settings')
    await wrapper.get('[data-section=home]').trigger('click')
    const opener = wrapper.get<HTMLButtonElement>('.folder-add-button')
    opener.element.focus()
    await openFolderDialog()
    holdLeave('.folder-backdrop')
    await wrapper.get('.folder-dialog').trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(wrapper.find('.folder-backdrop').exists()).toBe(false)
    expect(wrapper.get('#main-content').element.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener.element)
  })
})

describe('new-tab keyboard search', () => {
  it('filters launcher shortcuts with Ctrl/Command+F and opens a selected result', async () => {
    await mountApp()
    const shortcut = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })
    window.dispatchEvent(shortcut)

    expect(shortcut.defaultPrevented).toBe(true)
    await waitForSpotlight()
    const input = wrapper.get('.spotlight input')
    expect(input.attributes('placeholder')).toBe('搜索快捷入口名称或网址')
    await input.setValue('计算器')
    expect(wrapper.get('.spotlight').text()).toContain('计算器')
    expect(wrapper.findAll('.spotlight-option')).toHaveLength(1)

    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('aria-activedescendant')).toBe(wrapper.get('.spotlight-option').attributes('id'))
    await wrapper.get('.spotlight-option').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.get('.window-frame[role="dialog"]').text()).toContain('计算器'))
    expect(wrapper.find('.spotlight').exists()).toBe(false)
  })

  it('keeps empty local searches local and exits with Escape', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true }))
    await mountApp()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true }))
    await waitForSpotlight()
    const input = wrapper.get('.spotlight input')
    await input.setValue('there-is-no-matching-shortcut')
    expect(wrapper.get('.spotlight-empty').text()).toContain('没有匹配')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.find('.tool-window').exists()).toBe(false)
    expect(wrapper.find('.spotlight-empty').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(wrapper.find('.spotlight').exists()).toBe(false)
    expect(wrapper.get('.search-box input').attributes('placeholder')).toBe('输入并搜索')
  })

  it('focuses a visible search bar with slash and opens Spotlight with Ctrl/Command+K', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true }))
    await mountApp()
    const input = wrapper.get('input[type="search"]').element

    const slash = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })
    window.dispatchEvent(slash)
    expect(slash.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(input)

    document.body.focus()
    const commandK = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    window.dispatchEvent(commandK)
    expect(commandK.defaultPrevented).toBe(true)
    await waitForSpotlight()
    expect(document.activeElement).toBe(wrapper.get('.spotlight input').element)
  })

  it('does not intercept typing shortcuts while a text field is active', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true }))
    await mountApp()
    const input = wrapper.get('input[type="search"]').element as HTMLInputElement
    input.focus()

    const slash = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })
    input.dispatchEvent(slash)
    expect(slash.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(input)
  })

  it('keeps page navigation compact and supports direct jumps on large shortcut collections', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: () => {}, removeListener: () => {} }))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, pageTransitionEffect: 'slide' }))
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: 200 }, (_, index) => ({
      id: 'shortcut-' + index,
      title: 'Shortcut ' + index,
      url: `https://shortcut-${index}.example/`,
      color: '#abc',
      mark: 'S',
    }))))
    await mountApp(true)

    expect(wrapper.findAll('.page-dots .page-dot')).toHaveLength(4)
    expect(wrapper.find('.page-ellipsis').exists()).toBe(true)
    expect(wrapper.get('.page-dots [aria-label="第12页"]').attributes('aria-current')).toBeUndefined()
    await wrapper.get('.page-dots [aria-label="第12页"]').trigger('click')

    expect(wrapper.get('.page-dots [aria-label="第12页"]').attributes('aria-current')).toBe('page')
    expect(wrapper.findAll('.page-dots .page-dot')).toHaveLength(4)
  })

  it('routes wheel, grid gaps, cells, arrows and page dots through one controlled page', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionMs: 300 }))
    await mountApp(true)
    const grid = wrapper.get<HTMLElement>('.shortcut-grid-viewport').element
    const track = wrapper.get<HTMLElement>('.shortcut-pages').element
    const page = () => wrapper.get<HTMLElement>('.shortcut-page[aria-hidden="false"]').element
    const checkPage = (index: number) => {
      expect(page().dataset.pageIndex).toBe(String(index))
      expect(wrapper.get('.page-dot[aria-current="page"]').attributes('aria-label')).toBe(`第${index + 1}页`)
      expect(wrapper.findAll('.shortcut-page').length).toBeLessThanOrEqual(3)
    }
    const settle = async () => {
      track.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'transform' }))
      await nextTick()
      expect(track.style.transitionDuration).toBe('0ms')
      expect(page().style.left).toBe('0%')
    }
    const wheel = (deltaX: number) => grid.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }))
    const touch = (target: Element, type: string, clientX: number) => {
      target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        pointerId: 1, pointerType: 'touch', button: 0, clientX, clientY: 20,
      }))
    }
    vi.spyOn(grid, 'clientWidth', 'get').mockReturnValue(400)
    wheel(45)
    await nextTick()
    checkPage(0)
    expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
    wheel(55)
    await nextTick()
    wheel(100)
    await nextTick()
    checkPage(1)
    await settle()
    const gap = page()
    touch(gap, 'pointerdown', 250)
    touch(gap, 'pointermove', 150)
    await nextTick()
    checkPage(1)
    expect(track.style.transform).toBe('translate3d(-25%, 0, 0)')
    touch(gap, 'pointerup', 150)
    await nextTick()
    checkPage(2)
    await settle()
    const button = page().querySelector('.shortcut-open')!
    touch(button, 'pointerdown', 100)
    touch(button, 'pointermove', 112)
    touch(button, 'pointerup', 180)
    await nextTick()
    checkPage(1)
    await settle()
    await wrapper.get('.page-dot[aria-label="第1页"]').trigger('click')
    checkPage(0)
    await settle()
    const last = wrapper.findAll('.page-dot').at(-1)!.attributes('aria-label')
    page().querySelector<HTMLButtonElement>('.shortcut-open')!.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    await nextTick()
    await nextTick()
    expect(wrapper.get('.page-dot[aria-current="page"]').attributes('aria-label')).toBe(last)
    expect(page().contains(document.activeElement)).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await nextTick()
    await settle()
    checkPage(0)
    expect(page().contains(document.activeElement)).toBe(true)
  })

  it.each(['.shortcut-grid-viewport', '.shortcut-pages', '.shortcut-page', '.shortcut-open'])(
    'previews a narrow gap swipe delivered to %s and commits just once on release', async selector => {
      localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', pageTransitionMs: 320 }))
      await mountApp(true)
      const grid = wrapper.get<HTMLElement>('.shortcut-grid-viewport').element
      const track = wrapper.get<HTMLElement>('.shortcut-pages').element
      const target = wrapper.get(selector).element
      const width = 354
      vi.spyOn(grid, 'clientWidth', 'get').mockReturnValue(width)
      const touch = (type: string, step: number) => {
        target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0, clientX: 195 - step * width * .055, clientY: 310,
        }))
      }
      const current = () => wrapper.get('.shortcut-page[aria-hidden="false"]').attributes('data-page-index')
      touch('pointerdown', 0)
      for (let step = 1; step <= 6; step++) {
        touch('pointermove', step)
        await nextTick()
        expect(current()).toBe('0')
        expect(track.style.transitionDuration).toBe('0ms')
        expect(parseFloat(track.style.transform.slice('translate3d('.length))).toBeCloseTo(-5.5 * step)
      }
      expect(wrapper.find('.shortcut-drag-ghost').exists()).toBe(false)
      touch('pointerup', 6)
      await nextTick()
      expect(current()).toBe('1')
      expect(wrapper.get('.page-dot[aria-current="page"]').attributes('aria-label')).toBe('第2页')
      expect(track.style.transform).toBe('translate3d(-100%, 0, 0)')
      track.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'transform' }))
      await nextTick()
      expect(current()).toBe('1')
      expect(track.style.transform).toBe('translate3d(0%, 0, 0)')
    },
  )

  it('clamps the current page on resize and resets to the first page when switching workspaces', async () => {
    vi.stubGlobal('innerWidth', 480)
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 6, rows: 1 }))
    localStorage.setItem('inftab.shortcuts.v1', '[]')
    localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
      { id: 'default', name: 'Home', itemIds: [] },
      { id: 'work', name: 'Work', itemIds: [], layout: { columns: 3 } },
    ]))
    await mountApp(true)
    const currentPage = () => wrapper.get('.page-dot[aria-current="page"]').attributes('aria-label')
    await wrapper.get('.page-dot[aria-label="第3页"]').trigger('click')
    expect(currentPage()).toBe('第3页')

    vi.stubGlobal('innerWidth', 1024)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(currentPage()).toBe('第2页')

    await wrapper.get('.home-workspace-trigger').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.mission-control').exists()).toBe(true))
    await wrapper.get('[data-space-id="work"] .mission-space-card').trigger('click')
    await wrapper.get('[data-system="launchpad"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.findAll('.page-dot')).toHaveLength(4))
    expect(currentPage()).toBe('第1页')
  })

  it('closes only the top shortcut dialog before its settings panel', async () => {
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    expect(wrapper.find('.shortcut-dialog').exists()).toBe(false)
    expect(wrapper.get('.tool-window[role="dialog"]').text()).toContain('设置')
  })

  it('keeps homepage search and page shortcuts inactive while the folder dialog is open', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, showSearchBar: true, columns: 2, rows: 1, pageTransitionEffect: 'slide' }))
    await mountApp(true)
    await menuAction('Inftab', '系统设置')
    await vi.waitFor(() => expect(wrapper.find('.settings-content').exists()).toBe(true))
    await openFolderDialog()
    const closeButton = wrapper.get('.folder-dialog [aria-label="关闭文件夹"]').element as HTMLButtonElement
    closeButton.focus()
    expect(wrapper.get('.desktop-windows').attributes('inert')).toBeDefined()

    for (const options of [
      { key: '/', ctrlKey: false },
      { key: 'k', ctrlKey: true },
      { key: 'ArrowRight', ctrlKey: false },
      { key: 'ArrowLeft', ctrlKey: false },
    ]) {
      const event = new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true })
      closeButton.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(closeButton)
    }

    expect(wrapper.find('.spotlight, .launchpad').exists()).toBe(false)
    expect(wrapper.find('.search-popup').exists()).toBe(false)
  })

  it('opens settings from Launchpad as a non-modal window and blocks the shell only while editing', async () => {
    await mountApp(true)
    await openLauncher('settings')
    const frame = wrapper.get('.window-frame[data-panel=settings]')
    expect(frame.attributes('role')).toBe('dialog')
    expect(frame.attributes('aria-label')).toBe('系统设置')
    expect(frame.attributes('aria-modal')).toBeUndefined()
    expect(wrapper.find('.launchpad, .side-panel').exists()).toBe(false)
    expect(wrapper.get('.home-dock').attributes('inert')).toBeUndefined()
    await openShortcutEditor()
    for (const selector of ['.desktop-layer', '.desktop-windows', '.home-dock', '.menu-bar']) {
      expect(wrapper.get(selector).attributes('inert')).toBeDefined()
    }
    await wrapper.get('.shortcut-dialog [aria-label="关闭"]').trigger('click')
    expect(wrapper.get('.desktop-windows').attributes('inert')).toBeUndefined()
    expect(wrapper.get('.window-frame').element).toBe(frame.element)
  })

  it('connects plugin events with colons to the workspace state', async () => {
    await mountApp()
    await openLauncher('weather')
    expect(wrapper.findComponent(WeatherPanel).exists()).toBe(true)

    wrapper.findComponent(WeatherPanel).vm.$emit('update:city', '广州')
    await flushLocalStorageWrites()

    expect(JSON.parse(localStorage.getItem('inftab.weather-city.v1') ?? '""')).toBe('广州')
  })

  it('routes the browser bookmarks launcher to its permission-aware panel', async () => {
    await mountApp()
    await openLauncher('书签')
    expect(wrapper.get('.tool-window[role="dialog"]').text()).toContain('此功能需要浏览器扩展')
  })

  it('prepopulates a new shortcut from a browser bookmark', async () => {
    const bookmarkChange = { addListener: vi.fn(), removeListener: vi.fn() }
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { contains: vi.fn().mockResolvedValue(true), request: vi.fn().mockResolvedValue(true) },
      bookmarks: {
        getTree: vi.fn().mockResolvedValue([{
          id: '0', title: '', children: [{
            id: '1', title: 'Bookmarks Bar', children: [{ id: '2', title: 'Vue Docs', url: 'https://vuejs.org/' }],
          }],
        }]),
        onCreated: bookmarkChange,
        onChanged: bookmarkChange,
        onMoved: bookmarkChange,
        onRemoved: bookmarkChange,
        onChildrenReordered: bookmarkChange,
        onImportEnded: bookmarkChange,
      },
    })
    await mountApp()
    await openLauncher('书签')
    await wrapper.get('[aria-label="添加Vue Docs到快捷入口"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.shortcut-editor-form').exists()).toBe(true))

    expect((wrapper.get('input[placeholder="例如：GitHub"]').element as HTMLInputElement).value).toBe('Vue Docs')
    expect((wrapper.get('input[placeholder="https://example.com"]').element as HTMLInputElement).value).toBe('https://vuejs.org/')
    await wrapper.get('.shortcut-editor-form').trigger('submit')
    await flushLocalStorageWrites()

    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toContainEqual(expect.objectContaining({
      title: 'Vue Docs', url: 'https://vuejs.org/',
    }))
  })

  it('bulk imports selected browser bookmarks into the active local workspace', async () => {
    const bookmarkChange = { addListener: vi.fn(), removeListener: vi.fn() }
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { contains: vi.fn().mockResolvedValue(true), request: vi.fn() },
      bookmarks: {
        getTree: vi.fn().mockResolvedValue([{ id: '0', title: '', children: [
          { id: '2', title: 'Vue Docs', url: 'https://vuejs.org/' },
          { id: '3', title: 'Vite Docs', url: 'https://vite.dev/' },
        ] }]),
        onCreated: bookmarkChange,
        onChanged: bookmarkChange,
        onMoved: bookmarkChange,
        onRemoved: bookmarkChange,
        onChildrenReordered: bookmarkChange,
        onImportEnded: bookmarkChange,
      },
    })
    await mountApp()
    await openLauncher('书签')
    await wrapper.get('[aria-label="选择Vue Docs"]').setValue(true)
    await wrapper.get('[aria-label="选择Vite Docs"]').setValue(true)
    await wrapper.get('.bookmark-bulk-actions .button-primary').trigger('click')
    await flushLocalStorageWrites()

    const savedShortcuts = JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]') as Array<{ title: string; url: string }>
    expect(savedShortcuts).toContainEqual(expect.objectContaining({ title: 'Vue Docs', url: 'https://vuejs.org/' }))
    expect(savedShortcuts).toContainEqual(expect.objectContaining({ title: 'Vite Docs', url: 'https://vite.dev/' }))
    expect(wrapper.text()).toContain('已导入 2 个快捷入口')
  })

  it('routes the browser history launcher to its permission-aware panel', async () => {
    await mountApp()
    await openLauncher('history')
    expect(wrapper.get('.tool-window[role="dialog"]').text()).toContain('此功能需要浏览器扩展')
  })

  it('loads the calendar as a built-in on-demand panel', async () => {
    await mountApp()
    await openLauncher('日历')

    expect(wrapper.get('.window-frame[role="dialog"] strong').text()).toBe('日历')
    expect(wrapper.findAll('.calendar-day')).toHaveLength(42)
  })

  it('opens the focus timer from its built-in launcher', async () => {
    await mountApp()
    await openLauncher('focus-timer')

    expect(wrapper.get('.window-frame[role="dialog"] strong').text()).toBe('专注计时')
    expect(wrapper.get('[role="timer"]').text()).toBe('25:00')
  })

  it('rejects unsafe shortcut URLs and restores a valid shortcut after remount', async () => {
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    await wrapper.get('input[placeholder="例如：GitHub"]').setValue('Example')
    await wrapper.get('input[placeholder="https://example.com"]').setValue('javascript:alert(1)')
    await wrapper.get('.shortcut-editor-form').trigger('submit')

    expect(wrapper.get('.shortcut-dialog [role="alert"]').text()).toContain('HTTP 或 HTTPS')
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]').some((item: { title: string }) => item.title === 'Example')).toBe(false)

    await wrapper.get('input[placeholder="https://example.com"]').setValue('https://example.com@evil.example/')
    await wrapper.get('.shortcut-editor-form').trigger('submit')
    expect(wrapper.get('.shortcut-dialog [role="alert"]').text()).toContain('有效的 HTTP 或 HTTPS 网址')
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]').some((item: { title: string }) => item.title === 'Example')).toBe(false)

    await wrapper.get('input[placeholder="https://example.com"]').setValue('example.com')
    await wrapper.get('.shortcut-editor-form').trigger('submit')
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toContainEqual(expect.objectContaining({
      title: 'Example',
      url: 'https://example.com/',
    }))

    wrapper.unmount()
    await mountApp()
    await nextTick()
    expect(JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]')).toContain(
      JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]').find((item: { title: string }) => item.title === 'Example')?.id,
    )
  })

  it('creates a folder, opens it, and launches a contained shortcut', async () => {
    await mountApp(true)
    await openLauncher('settings')
    const columns = wrapper.findAll('.settings-content .range-label').find((label) => label.text().includes('每行图标'))
    await columns!.get('input').setValue('12')
    await openFolderDialog()
    await wrapper.get('.folder-dialog input[placeholder="例如：工作"]').setValue('工作')
    const folderChoices = wrapper.findAll('.folder-choice input[type="checkbox"]')
    await folderChoices[0]!.setValue(true)
    await folderChoices[1]!.setValue(true)
    await wrapper.get('.folder-dialog button.button-primary').trigger('click')
    await flushLocalStorageWrites()

    const folders = JSON.parse(localStorage.getItem('inftab.folders.v1') ?? '[]')
    expect(folders).toHaveLength(1)
    expect(folders[0].shortcutIds).toEqual(['jd', 'tmall'])
    expect(JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]')).toContain(folders[0].id)
    expect(JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]')).not.toContain('jd')
    expect(wrapper.find('[data-item-id="jd"]').exists()).toBe(false)
    expect(wrapper.find('[data-item-id="tmall"]').exists()).toBe(false)

    await wrapper.get('.tool-window .close').trigger('click')
    await wrapper.get('[data-system=launchpad]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.shortcut-grid-wrap').exists()).toBe(true))
    await openLauncher('工作')
    expect(wrapper.get('.folder-dialog').text()).toContain('京东商城')
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await wrapper.get('.folder-launcher').trigger('click')
    expect(open).toHaveBeenCalledWith('https://www.jd.com/', '_blank', 'noopener,noreferrer')
    await wrapper.get('.folder-toolbar button').trigger('click')
    expect(open).toHaveBeenCalledTimes(3)
    expect(open).toHaveBeenNthCalledWith(2, 'https://www.jd.com/', '_blank', 'noopener,noreferrer')
    expect(open).toHaveBeenNthCalledWith(3, 'https://www.tmall.com/', '_blank', 'noopener,noreferrer')
    const folderId = folders[0].id
    await wrapper.get('.folder-dialog .danger-action').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true), { timeout: 5_000 })
    expect(wrapper.find('[role="alertdialog"]').text()).toContain('其中的快捷入口会保留')
    await confirmPendingAction()
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.folders.v1') ?? '[]')).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]').some((item: { id: string }) => item.id === 'jd')).toBe(true)
    expect(JSON.parse(localStorage.getItem('inftab.launcher-order.v1') ?? '[]')).not.toContain(folderId)
  })

  it('discards folder edits when cancelling', async () => {
    await mountApp(true)
    await openLauncher('settings')
    const columns = wrapper.findAll('.settings-content .range-label').find((label) => label.text().includes('每行图标'))
    await columns!.get('input').setValue('12')
    await openFolderDialog()
    await wrapper.get('.folder-dialog input[placeholder="例如：工作"]').setValue('工作')
    await wrapper.get('.folder-choice input[type="checkbox"]').setValue(true)
    await wrapper.get('.folder-dialog button.button-primary').trigger('click')
    await flushLocalStorageWrites()
    await wrapper.get('.tool-window .close').trigger('click')
    await wrapper.get('[data-system=launchpad]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.shortcut-grid-wrap').exists()).toBe(true))
    await openLauncher('工作')
    await wrapper.get('.folder-dialog footer button.button-secondary:not(.danger-action)').trigger('click')

    await wrapper.get('.folder-dialog input[placeholder="例如：工作"]').setValue('未保存的名称')
    await wrapper.get('.folder-choice input[type="checkbox"]').setValue(false)
    await wrapper.get('.folder-dialog footer .button-secondary:not(.danger-action)').trigger('click')

    expect(wrapper.get('#folder-view-title').text()).toBe('工作')
    expect(wrapper.get('.folder-launcher').text()).toContain('京东商城')
    expect(JSON.parse(localStorage.getItem('inftab.folders.v1') ?? '[]')[0].title).toBe('工作')
  })

  it('prevents adding a shortcut to multiple folders', async () => {
    await mountApp()
    await openLauncher('settings')
    await openFolderDialog()
    await wrapper.get('.folder-dialog input[placeholder="例如：工作"]').setValue('工作')
    await wrapper.get('.folder-choice input[type="checkbox"]').setValue(true)
    await wrapper.get('.folder-dialog button.button-primary').trigger('click')
    await openFolderDialog()
    await wrapper.get('.folder-dialog input[placeholder="例如：工作"]').setValue('生活')

    const assignedShortcut = wrapper.findAll('.folder-choice').find((choice) => choice.text().includes('京东商城'))
    expect(assignedShortcut?.get('input[type="checkbox"]').element).toHaveProperty('disabled', true)
    expect(assignedShortcut?.text()).toContain('已在其他文件夹')
  })

  it('loads image compression on demand when a shortcut icon is uploaded', async () => {
    const bitmap = { width: 400, height: 200, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(new Blob(['webp-icon'], { type: 'image/webp' })))
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()

    const file = new File(['source-icon'], 'icon.png', { type: 'image/png' })
    const input = wrapper.get('.shortcut-dialog input[accept="image/png,image/jpeg,image/webp,image/gif"]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
    await input.trigger('change')
    const iconField = wrapper.get('.shortcut-dialog input[placeholder="素材文件名、图片网址或 Base64"]')
    await vi.waitFor(() => expect((iconField.element as HTMLInputElement).value).toMatch(/^data:image\/webp;base64,/))

    expect(vi.mocked(createImageBitmap)).toHaveBeenCalledOnce()
    expect(bitmap.close).toHaveBeenCalledOnce()
  })

  it('keeps remote shortcut icons as image URLs in the extension build', async () => {
    vi.stubGlobal('location', { protocol: 'chrome-extension:' })
    const fetch = vi.spyOn(globalThis, 'fetch')
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    await wrapper.get('input[placeholder="例如：GitHub"]').setValue('Example')
    await wrapper.get('input[placeholder="https://example.com"]').setValue('https://example.com')
    await wrapper.get('.shortcut-dialog input[placeholder="素材文件名、图片网址或 Base64"]').setValue('https://images.example/icon.png')
    await wrapper.get('.shortcut-editor-form').trigger('submit')
    await flushLocalStorageWrites()

    expect(fetch).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toContainEqual(expect.objectContaining({
      title: 'Example',
      icon: 'https://images.example/icon.png',
    }))
  })

  it('normalizes protocol-relative shortcut icon URLs before downloading them on the website', async () => {
    const bitmap = { width: 192, height: 192, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(new Blob(['webp-icon'], { type: 'image/webp' })))
    const remoteIcon = new TextEncoder().encode('remote-icon')
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'image/png', 'content-length': String(remoteIcon.byteLength) }),
      body: new ReadableStream({ start: (controller) => { controller.enqueue(remoteIcon); controller.close() } }),
    } as Response)
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    await wrapper.get('input[placeholder="例如：GitHub"]').setValue('Example')
    await wrapper.get('input[placeholder="https://example.com"]').setValue('https://example.com')
    await wrapper.get('.shortcut-dialog input[placeholder="素材文件名、图片网址或 Base64"]').setValue('//images.example/icon.png')
    await wrapper.get('.shortcut-editor-form').trigger('submit')

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('https://images.example/icon.png', expect.objectContaining({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })))
    await vi.waitFor(() => expect(bitmap.close).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(wrapper.find('.shortcut-dialog').exists()).toBe(false))
    await flushLocalStorageWrites()
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toContainEqual(expect.objectContaining({
      title: 'Example',
      icon: expect.stringMatching(/^data:image\/webp;base64,/),
    })))
    expect(bitmap.close).toHaveBeenCalledOnce()
  })

  it('restores shortcut controls after a remote icon request times out', async () => {
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    await wrapper.get('input[placeholder="例如：GitHub"]').setValue('Example')
    await wrapper.get('input[placeholder="https://example.com"]').setValue('https://example.com')
    await wrapper.get('.shortcut-dialog input[placeholder="素材文件名、图片网址或 Base64"]').setValue('https://images.example/slow.png')
    vi.useFakeTimers()
    vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    }))

    await wrapper.get('.shortcut-editor-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.shortcut-dialog button[type="submit"]').attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('.shortcut-dialog button[type="submit"]').element)
    await vi.advanceTimersByTimeAsync(10_000)
    await flushPromises()

    expect(wrapper.get('.shortcut-dialog').text()).toContain('图标下载超时')
    expect(wrapper.get('.shortcut-dialog button[type="submit"]').element).toHaveProperty('disabled', false)
  })

  it('restores a fresh copy of default preferences', async () => {
    await mountApp()
    await openLauncher('settings')
    const columns = wrapper.findAll('.settings-content .range-label').find((label) => label.text().includes('每行图标'))!
    await columns.get('input').setValue('10')
    await wrapper.findAll('.settings-content button').find((button) => button.text() === '恢复默认设置')!.trigger('click')
    await confirmPendingAction()

    expect(columns.get('input').element).toHaveProperty('value', '6')
  })

  it('keeps the selected search mode visible when its tab visibility changes', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true }))
    await mountApp()
    await openLauncher('settings')
    let newsToggle = wrapper.findAll('.settings-content .toggle-row').find((row) => row.text().trim() === '新闻')!
    await newsToggle.get('input').setValue(true)
    expect(wrapper.get('.search-tab[aria-pressed="true"]').text()).toBe('新闻')

    newsToggle = wrapper.findAll('.settings-content .toggle-row').find((row) => row.text().trim() === '新闻')!
    await newsToggle.get('input').setValue(false)
    expect(wrapper.find('.search-tabs').exists()).toBe(false)
  })

  it('adds, selects, persists, and removes a custom search engine from settings', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, showSearchBar: true, visibleSearchModes: ['html', 'news'] }))
    await mountApp()
    await openLauncher('settings')
    await wrapper.get('input[placeholder="例如：维基百科"]').setValue('Wiki')
    await wrapper.get('input[placeholder="https://example.com/search?q={query}"]').setValue('https://example.com/search?q={query}')
    await wrapper.get('.custom-engine-form').trigger('submit')
    await flushLocalStorageWrites()

    const savedEngines = JSON.parse(localStorage.getItem('inftab.custom-search-engines.v1') ?? '[]')
    expect(savedEngines).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').engine).toBe('custom:' + savedEngines[0].id)
    expect(wrapper.get('.engine-initial').text()).toBe('W')
    expect(wrapper.find('.search-tabs').exists()).toBe(false)

    await wrapper.get('[aria-label="删除搜索引擎Wiki"]').trigger('click')
    await confirmPendingAction()
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.custom-search-engines.v1') ?? '[]')).toEqual([])
    expect(JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').engine).toBe('baidu')
    expect(wrapper.get('.engine-picker').attributes('aria-label')).toContain('Baidu')
  })

  it('allows the homepage clock widget to be hidden from settings', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true }))
    await mountApp()
    await vi.waitFor(() => expect(wrapper.find('.home-clock').exists()).toBe(true))
    await openLauncher('settings')
    const clockToggle = wrapper.findAll('.settings-content .toggle-row').find((row) => row.text().includes('显示时间和日期'))!
    await clockToggle.get('input').setValue(false)

    expect(wrapper.find('.home-clock').exists()).toBe(false)
  })

  it('runs the todo add, edit, complete, and clear flow', async () => {
    await mountApp()
    await openLauncher('待办事项')
    await wrapper.get('.inline-add input').setValue('  Review release  ')
    await wrapper.get('.inline-add').trigger('submit')
    expect(wrapper.get('.todo-list').text()).toContain('Review release')

    await wrapper.get('.todo-check').trigger('click')
    expect(wrapper.get('.todo-list li').classes()).toContain('done')
    await wrapper.get('.todo-list li .icon-action[aria-label=\"编辑待办\"]').trigger('click')
    await wrapper.get('input[aria-label=\"编辑待办\"]').setValue('Ship release')
    await wrapper.get('.todo-edit-form').trigger('submit')
    expect(wrapper.get('.todo-list').text()).toContain('Ship release')

    await wrapper.get('.todo-footer .text-button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    await confirmPendingAction()
    expect(wrapper.find('.todo-list').exists()).toBe(false)
    expect(wrapper.find('.empty-state').exists()).toBe(true)
  })

  it('cancels inline todo editing on Escape without closing its panel', async () => {
    await mountApp()
    await openLauncher('待办事项')
    await wrapper.get('.inline-add input').setValue('保留在面板里的待办')
    await wrapper.get('.inline-add').trigger('submit')
    await wrapper.get('.todo-list li .icon-action[aria-label="编辑待办"]').trigger('click')

    await wrapper.get('input[aria-label="编辑待办"]').trigger('keydown', { key: 'Escape' })

    expect(wrapper.get('[role="dialog"]').attributes('aria-label')).toBe('待办事项')
    expect(wrapper.find('input[aria-label="编辑待办"]').exists()).toBe(false)
    expect(wrapper.get('.todo-list').text()).toContain('保留在面板里的待办')
  })

  it('prevents new todos and notes when their backup-safe item limit is reached', async () => {
    localStorage.setItem('inftab.todos.v1', JSON.stringify(Array.from({ length: 500 }, (_, index) => ({
      id: 'todo-' + index,
      title: 'Task ' + index,
      done: false,
    }))))
    localStorage.setItem('inftab.notes.v1', JSON.stringify(Array.from({ length: 500 }, (_, index) => ({
      id: 'note-' + index,
      title: 'Note ' + index,
      body: '',
      updatedAt: 1,
    }))))
    await mountApp()

    await openLauncher('待办事项')
    expect(wrapper.get('.inline-add input').element).toHaveProperty('disabled', true)
    expect(wrapper.get('.todo-footer').text()).toContain('500 项上限')
    await wrapper.get('.window-frame .close').trigger('click')

    await openLauncher('笔记')
    expect(wrapper.get('.note-add').element).toHaveProperty('disabled', true)
    expect(wrapper.get('.notes-empty[role="status"]').text()).toContain('500 条笔记上限')
  })

  it('prevents adding shortcuts and folders when their backup-safe limits are reached', async () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: 500 }, (_, index) => ({
      id: 'shortcut-' + index,
      title: 'Shortcut ' + index,
      url: `https://shortcut-${index}.example/`,
      color: '#abc',
      mark: 'S',
    }))))
    localStorage.setItem('inftab.folders.v1', JSON.stringify(Array.from({ length: 500 }, (_, index) => ({
      id: 'folder-' + index,
      title: 'Folder ' + index,
      shortcutIds: [],
      color: '#abc',
      mark: 'F',
    }))))
    await mountApp()
    await openLauncher('settings')

    await openShortcutEditor()
    expect(wrapper.get('.shortcut-dialog').text()).toContain('最多只能保存 500 个快捷入口')
    expect(wrapper.get('.shortcut-dialog button[type="submit"]').element).toHaveProperty('disabled', true)
    await wrapper.get('.shortcut-dialog button[type="button"]').trigger('click')

    await openFolderDialog()
    expect(wrapper.get('.folder-dialog').text()).toContain('最多只能保存 500 个文件夹')
    expect(wrapper.get('.folder-dialog button.button-primary').element).toHaveProperty('disabled', true)
  })

  it('keeps the selected note stable while creating and deleting notes', async () => {
    await mountApp()
    await openLauncher('笔记')
    await wrapper.get('.note-add').trigger('click')
    await wrapper.get('input[aria-label=\"笔记标题\"]').setValue('First note')
    await wrapper.get('textarea[aria-label=\"笔记内容\"]').setValue('Saved text')
    await wrapper.get('.note-add').trigger('click')
    await wrapper.get('input[aria-label=\"笔记标题\"]').setValue('Second note')

    expect(wrapper.findAll('.note-list-item')).toHaveLength(2)
    await wrapper.get('.note-delete').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.note-list-item')).toHaveLength(2)
    await wrapper.get('.confirm-dialog').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.confirm-dialog').exists()).toBe(false)
    expect(wrapper.findAll('.note-list-item')).toHaveLength(2)
    await wrapper.get('.note-delete').trigger('click')
    await confirmPendingAction()
    expect(wrapper.get('input[aria-label=\"笔记标题\"]').element).toHaveProperty('value', 'First note')
    expect(wrapper.get('textarea[aria-label=\"笔记内容\"]').element).toHaveProperty('value', 'Saved text')
    expect(wrapper.findAll('.note-list-item')).toHaveLength(1)
  })

  it('creates, edits, removes, and persists annual countdowns', async () => {
    const targetDate = new Date()
    targetDate.setDate(targetDate.getDate() + 30)
    const dateValue = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}-${String(targetDate.getDate()).padStart(2, '0')}`
    await mountApp()
    await openLauncher('纪念日')
    await wrapper.get('input[aria-label="纪念日名称"]').setValue('旅行')
    await wrapper.get('input[aria-label="纪念日日期"]').setValue(dateValue)
    await wrapper.get('.countdown-form').trigger('submit')

    expect(wrapper.get('.countdown-item').text()).toContain('还有 30 天')
    await wrapper.get('[aria-label="编辑旅行"]').trigger('click')
    await wrapper.get('input[aria-label="纪念日日期"]').setValue('')
    await wrapper.get('.countdown-form').trigger('submit')
    expect(wrapper.find('.countdown-item').exists()).toBe(true)

    await wrapper.get('input[aria-label="纪念日日期"]').setValue(dateValue)
    await wrapper.get('input[aria-label="纪念日名称"]').setValue('周年旅行')
    await wrapper.get('select[aria-label="重复频率"]').setValue('yearly')
    await wrapper.get('.countdown-form').trigger('submit')
    await flushLocalStorageWrites()

    const saved = JSON.parse(localStorage.getItem('inftab.countdowns.v1') ?? '[]')
    expect(saved).toEqual([expect.objectContaining({ title: '周年旅行', date: dateValue, recurrence: 'yearly' })])
    expect(wrapper.get('.countdown-item').text()).toContain('每年重复')

    await wrapper.get('[aria-label="编辑周年旅行"]').trigger('click')
    await wrapper.get('[aria-label="删除周年旅行"]').trigger('click')
    await confirmPendingAction()
    expect(wrapper.get('.countdown-form button[type="submit"]').text()).toContain('添加纪念日')
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.countdowns.v1') ?? '[]')).toEqual([])
  })

  it('shows a recoverable warning when browser storage rejects a save', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true }))
    await mountApp()
    const originalSetItem = Storage.prototype.setItem
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === 'inftab.preferences.v1') throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
      return originalSetItem.call(this, key, value)
    })

    await openLauncher('settings')
    const clockToggle = wrapper.findAll('.settings-content .toggle-row').find((row) => row.text().includes('显示时间和日期'))!
    await clockToggle.get('input').setValue(false)
    await flushLocalStorageWrites()

    expect(setItem).toHaveBeenCalled()
    expect(wrapper.get('.storage-error-toast').text()).toContain('本地数据未能保存')
    await wrapper.get('.storage-error-dismiss').trigger('click')
    expect(wrapper.find('.storage-error-toast').exists()).toBe(false)
  })

  it('clears a storage warning after the failed key saves successfully', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showClock: true }))
    const originalSetItem = Storage.prototype.setItem
    let shouldFail = true
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === 'inftab.preferences.v1' && shouldFail) throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
      return originalSetItem.call(this, key, value)
    })
    await mountApp()
    await openLauncher('settings')
    const clockToggle = wrapper.findAll('.settings-content .toggle-row').find((row) => row.text().includes('显示时间和日期'))!
    await clockToggle.get('input').setValue(false)
    await flushLocalStorageWrites()
    expect(wrapper.get('.storage-error-toast').text()).toContain('本地数据未能保存')

    shouldFail = false
    await clockToggle.get('input').setValue(true)
    await flushLocalStorageWrites()

    expect(localStorage.getItem('inftab.preferences.v1')).toContain('"showClock":true')
    expect(wrapper.find('.storage-error-toast').exists()).toBe(false)
  })

  it('shows the existing backup warning when a concurrent merge is unsafe', async () => {
    await mountApp()
    window.dispatchEvent(new CustomEvent(storageWriteErrorEvent, {
      detail: { key: 'inftab.preferences.v1', conflict: true },
    }))
    await nextTick()

    expect(wrapper.get('.storage-error-toast').text()).toContain('本地数据未安全保存')
    expect(wrapper.get('.storage-error-toast').text()).toContain('导出备份')

    window.dispatchEvent(new CustomEvent(storageWriteSuccessEvent, {
      detail: { key: 'inftab.preferences.v1' },
    }))
    await nextTick()
    expect(wrapper.find('.storage-error-toast').exists()).toBe(false)
  })

  it('previews and merges a selected backup without removing existing shortcuts', async () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'existing', title: 'Existing', url: 'https://existing.example/', color: '#369', mark: 'E' },
    ]))
    await mountApp()
    await openLauncher('settings')
    await selectBackupFile(validBackup({
      shortcuts: [{ id: 'imported', title: 'Imported', url: 'https://imported.example/', color: '#936', mark: 'I' }],
      todos: [{ id: 'backup-todo', title: 'From backup', done: false }],
    }))

    expect(wrapper.get('.backup-dialog').text()).toContain('1 个快捷入口')
    expect(wrapper.get('.backup-dialog').text()).toContain('1 条待办')
    await wrapper.findAll('.backup-dialog button').find((button) => button.text().trim() === '合并导入')!.trigger('click')
    await vi.dynamicImportSettled()
    await flushLocalStorageWrites()

    const shortcuts = JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')
    const todos = JSON.parse(localStorage.getItem('inftab.todos.v1') ?? '[]')
    expect(shortcuts.map((shortcut: { id: string }) => shortcut.id)).toEqual(expect.arrayContaining(['existing', 'imported']))
    expect(todos).toContainEqual(expect.objectContaining({ id: 'backup-todo', title: 'From backup' }))
    expect(wrapper.find('.backup-dialog').exists()).toBe(false)
  })

  it('rejects an over-capacity backup merge without partially importing it', async () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: 500 }, (_, index) => ({
      id: 'shortcut-' + index,
      title: 'Shortcut ' + index,
      url: `https://shortcut-${index}.example/`,
      color: '#abc',
      mark: 'S',
    }))))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, showClock: true }))
    await mountApp()
    await openLauncher('settings')
    await selectBackupFile(validBackup({
      shortcuts: [{ id: 'imported', title: 'Imported', url: 'https://imported.example/', color: '#936', mark: 'I' }],
      preferences: { ...defaultPreferences, showClock: false },
    }))
    await wrapper.findAll('.backup-dialog button').find((button) => button.text().trim() === '合并导入')!.trigger('click')
    await vi.dynamicImportSettled()
    await flushLocalStorageWrites()

    expect(wrapper.find('.backup-dialog').exists()).toBe(false)
    expect(wrapper.get('.settings-content [role="alert"]').text()).toContain('快捷入口将超过数量上限')
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toHaveLength(500)
    expect(JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').showClock).toBe(true)
  })

  it('replaces existing data only after backup confirmation and reports malformed files', async () => {
    localStorage.setItem('inftab.todos.v1', JSON.stringify([{ id: 'old-todo', title: 'Keep me?', done: false }]))
    await mountApp()
    await openLauncher('settings')
    await selectBackupFile(validBackup({ todos: [{ id: 'new-todo', title: 'Restored', done: false }] }))
    expect(JSON.parse(localStorage.getItem('inftab.todos.v1') ?? '[]')).toContainEqual(expect.objectContaining({ id: 'old-todo' }))
    await wrapper.findAll('.backup-dialog button').find((button) => button.text().trim() === '覆盖导入')!.trigger('click')
    await vi.dynamicImportSettled()
    await flushLocalStorageWrites()

    expect(JSON.parse(localStorage.getItem('inftab.todos.v1') ?? '[]')).toEqual([
      { id: 'new-todo', title: 'Restored', done: false },
    ])

    await selectBackupFile('{malformed json')
    expect(wrapper.get('.backup-error[role="alert"]').text().trim()).not.toBe('')
    expect(wrapper.find('.backup-dialog').exists()).toBe(false)
  })

  it('keeps keyboard focus inside the backup prompt and closes only that prompt on Escape', async () => {
    await mountApp()
    await openLauncher('settings')
    await selectBackupFile(validBackup())

    expect(document.activeElement).toBe(wrapper.get('.backup-dialog [aria-label="取消导入"]').element)
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(escape)
    await nextTick()
    await flushPromises()

    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.find('.backup-dialog').exists()).toBe(false)
    expect(wrapper.get('.tool-window[role="dialog"]').text()).toContain('设置')
    expect(document.activeElement).toBe(wrapper.get('.import-backup-button').element)
  })

  it('focuses the shortcut name on desktop and avoids opening a mobile keyboard', async () => {
    await mountApp()
    await openLauncher('settings')
    await openShortcutEditor()
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('.shortcut-dialog input[placeholder="例如：GitHub"]').element)
    await wrapper.get('.shortcut-dialog button[aria-label="关闭"]').trigger('click')

    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }))
    await openShortcutEditor()
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('.shortcut-dialog button[aria-label="关闭"]').element)
  })
})


describe('homepage quick actions', () => {
  it('opens a new shortcut directly and restores the File menu trigger on dismissal', async () => {
    await mountApp()
    const trigger = wrapper.get<HTMLButtonElement>('[data-menu="文件"]')
    trigger.element.focus()
    await menuAction('文件', '新建快捷入口')
    await vi.waitFor(() => expect(wrapper.find('.shortcut-editor-form').exists()).toBe(true))
    await flushPromises()
    expect(wrapper.find('.side-panel').exists()).toBe(false)
    expect(wrapper.get('.shortcut-dialog h2').text()).toBe('添加快捷入口')
    expect(document.activeElement).toBe(wrapper.get('.shortcut-dialog input[placeholder="例如：GitHub"]').element)

    await wrapper.get('.shortcut-dialog').trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(wrapper.find('.shortcut-dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })

  it('provides a menu search action and back action without changing a hidden-search preference', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, showSearchBar: false }))
    await mountApp()
    expect(wrapper.find('.search-area').exists()).toBe(false)
    const toggle = wrapper.get('[data-menu=显示]')
    await menuAction('显示', '查找快捷入口')
    await waitForSpotlight()
    const input = wrapper.get<HTMLInputElement>('.spotlight input')
    expect(document.activeElement).toBe(input.element)

    await input.setValue('计算器')
    await wrapper.get('[aria-label="关闭 Spotlight"]').trigger('click')
    await nextTick()

    expect(wrapper.find('.search-area').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle.element)

    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').showSearchBar).toBe(false)
  })

  it('keeps combobox focus through arrow navigation and opens a tool window', async () => {
    await mountApp()
    await menuAction('显示', '查找快捷入口')
    await waitForSpotlight()
    const input = wrapper.get('.spotlight input')
    await input.setValue('计算器')
    await input.trigger('keydown', { key: 'ArrowDown' })
    const result = wrapper.get('.spotlight-option')
    expect(result.attributes('aria-selected')).toBe('true')
    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(input.element)
    await result.trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('.panel-loading').exists()).toBe(false))
    await vi.waitFor(() => expect(wrapper.find('.tool-window').exists()).toBe(true))
    await wrapper.get('.window-frame .close').trigger('click')
    await nextTick()
    expect(wrapper.find('.tool-window').exists()).toBe(false)
  })

  it('keeps web search independent from Spotlight and executes a settings action', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ showSearchBar: true }))
    await mountApp()
    const web = wrapper.get<HTMLInputElement>('.search-box input')
    await web.setValue('web draft')
    await web.trigger('keydown', { key: 'k', metaKey: true })
    await waitForSpotlight()
    const search = wrapper.get<HTMLInputElement>('.spotlight input')
    expect(search.element.value).toBe('')
    await search.setValue('系统设置')
    await search.trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(wrapper.find('.settings-content').exists()).toBe(true))
    expect(wrapper.find('.spotlight').exists()).toBe(false)
    expect(web.element.value).toBe('web draft')
    expect(wrapper.get('.desktop-windows').attributes('inert')).toBeUndefined()
  })
})

describe('cross-workspace launcher discovery', () => {
  it('opens the first visible result on Enter through the lazy search boundary', async () => {
    await mountApp()
    await menuAction('显示', '查找快捷入口')
    await waitForSpotlight()
    await wrapper.get('.spotlight input').setValue('计算器')
    await wrapper.get('.spotlight input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.get('.window-frame[role="dialog"]').text()).toContain('计算器'))
  })

  it.each(['shortcut', 'folder'])('selects the owning workspace only when a foreign %s result opens', async (kind) => {
    const link = { id: 'remote-link', title: 'Remote target', url: 'https://remote.example/', color: '#467d68', mark: 'R' }
    const folder = { id: 'remote-folder', title: 'Team links', shortcutIds: [link.id], color: '#467d68', mark: 'T' }
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([link]))
    localStorage.setItem('inftab.folders.v1', JSON.stringify([folder]))
    localStorage.setItem('inftab.home-workspaces.v1', JSON.stringify([
      { id: 'default', name: '主页', itemIds: [] },
      { id: 'work', name: '工作', itemIds: [link.id, folder.id] },
    ]))
    localStorage.setItem('inftab.active-home-workspace.v1', JSON.stringify('default'))
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await mountApp()
    await menuAction('显示', '查找快捷入口')
    await waitForSpotlight()
    await wrapper.get('.spotlight input').setValue(kind === 'shortcut' ? 'Remote target' : 'Team links')
    expect(wrapper.findAll('.spotlight-option')).toHaveLength(0)
    await wrapper.get('.spotlight-scopes button:nth-child(2)').trigger('click')
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.active-home-workspace.v1')!)).toBe('default')
    const result = wrapper.findAll('.spotlight-option').find(option =>
      option.text().startsWith(kind === 'shortcut' ? link.title : folder.title))!
    expect(result.text()).toContain('工作')
    if (kind === 'shortcut') expect(result.text()).toContain(folder.title)
    await result.trigger('click')
    await flushPromises()
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.active-home-workspace.v1')!)).toBe('work')
    expect(wrapper.find('.spotlight').exists()).toBe(false)
    if (kind === 'shortcut') expect(open).toHaveBeenCalledWith(link.url, '_blank', 'noopener,noreferrer')
    else {
      await vi.waitFor(() => expect(wrapper.find('.finder').exists()).toBe(true))
      expect(wrapper.get('.finder').text()).toContain('Remote target')
      expect(open).not.toHaveBeenCalled()
    }
  })

  it.each([false, true])('creates from an empty search and returns focus to the original menu trigger: folder %s', async (folder) => {
    await mountApp()
    await menuAction('显示', '查找快捷入口')
    await waitForSpotlight()
    await wrapper.findAll('.spotlight-empty button')[folder ? 1 : 0]!.trigger('click')
    await flushPromises()
    const dialog = folder ? '.folder-dialog' : '.shortcut-dialog'
    await vi.waitFor(() => expect(wrapper.find(dialog).exists()).toBe(true))
    expect(wrapper.find('.spotlight').exists()).toBe(false)
    await wrapper.get(`${dialog} [aria-label="${folder ? '关闭文件夹' : '关闭'}"]`).trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-menu=显示]').element)
  })

  it('lets a search-results wheel scroll without navigating the homepage behind it', async () => {
    await mountApp(true)
    await menuAction('显示', '查找快捷入口')
    await waitForSpotlight()
    await wrapper.get('.spotlight').trigger('wheel', { deltaY: 100 })
    expect(wrapper.get('.page-dot[aria-current="page"]').attributes('aria-label')).toBe('第1页')
  })
})

describe('actionable homepage tasks', () => {
  it('shares quick additions, completion and undo with the existing panel and persistent data', async () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ ...defaultPreferences, homeWidgetIds: ['todo-summary'] }))
    localStorage.setItem('inftab.todos.v1', JSON.stringify([{ id: 'task', title: 'Read spec', done: false }]))
    await mountApp()
    await vi.waitFor(() => expect(wrapper.find('.widget-todo').exists()).toBe(true))
    await wrapper.get<HTMLInputElement>('.widget-todo [data-todo-id="task"]').setValue(true)
    await flushPromises()
    expect(wrapper.get('.widget-todo .home-widget-metric').text()).toBe('今天的待办都完成了')
    await wrapper.get('.widget-todo-undo button').trigger('click')
    await wrapper.get('.widget-todo-add input').setValue('Plan tomorrow')
    await wrapper.get('.widget-todo-add').trigger('submit')
    await flushLocalStorageWrites()
    expect(JSON.parse(localStorage.getItem('inftab.todos.v1')!)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'task', done: false }), expect.objectContaining({ title: 'Plan tomorrow', done: false }),
    ]))
    await openLauncher('todos')
    expect(wrapper.get('.todo-list').text()).toContain('Plan tomorrow')
    await wrapper.get('.todo-list .todo-check').trigger('click')
    await wrapper.get('.window-frame .close').trigger('click')
    await flushPromises()
    expect(wrapper.get('.widget-todo .home-widget-metric').text()).toBe('还有 1 项待完成')
  })
})
