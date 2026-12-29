// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultPreferences } from '../data/defaults'
import { defaultFocusTimerState } from '../data/focusTimerState'
import * as backupParsing from '../data/backup'
import * as imageProcessing from '../data/images'
import SettingsPanel from './SettingsPanel.vue'
import BackupDialog from './BackupDialog.vue'

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SettingsPanel theme preference', () => {
  it.each([
    ['在新标签页中打开网站', 'openShortcutsInNewTab'],
    ['在新标签页中打开搜索结果', 'openSearchInNewTab'],
    ['在新标签页中打开书签链接', 'openBookmarksInNewTab'],
    ['在新标签页中打开历史记录', 'openHistoryInNewTab'],
  ] as const)('updates only the independent opening choice: %s', async (label, key) => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const row = wrapper.findAll('label.toggle-row').find((row) => row.text() === label)!
    expect((row.get('input').element as HTMLInputElement).checked).toBe(defaultPreferences[key])
    await row.get('input').setValue(!defaultPreferences[key])
    expect(wrapper.emitted('update')?.at(-1)).toEqual([{ [key]: !defaultPreferences[key] }])
  })

  it('emits the selected light, dark, or system theme', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })

    await wrapper.get('select[aria-label=\"颜色主题\"]').setValue('dark')

    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ themeMode: 'dark' })
  })

  it('uses the same preference for appearance previews and the compact selector', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences, themeMode: 'system' } } })
    expect(wrapper.get<HTMLInputElement>('.appearance-picker input:checked').element.value).toBe('system')
    await wrapper.get('.appearance-picker input[value=dark]').setValue(true)
    expect(wrapper.emitted('update')).toEqual([[{ themeMode: 'dark' }]])
    await wrapper.setProps({ preferences: { ...defaultPreferences, themeMode: 'dark' } })
    expect(wrapper.get<HTMLSelectElement>('.compact-appearance select').element.value).toBe('dark')
  })

  it('keeps the selected pane and both appearance controls in sync across external theme changes', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences, themeMode: 'light' } } })
    await wrapper.get('[data-section=wallpaper]').trigger('click')
    for (const themeMode of ['dark', 'system', 'light'] as const) {
      await wrapper.setProps({ preferences: { ...defaultPreferences, themeMode } })
      expect(wrapper.findAll('.settings-nav-button.active').map(button => button.attributes('data-section'))).toEqual(['wallpaper'])
      expect(wrapper.get('.settings-nav-button[aria-current=true]').classes()).toContain('active')
      expect(wrapper.get('[data-group=appearance]').isVisible()).toBe(false)
      expect(wrapper.get('.appearance-picker input:checked').attributes('value')).toBe(themeMode)
      expect(wrapper.get<HTMLSelectElement>('.compact-appearance select').element.value).toBe(themeMode)
    }
    await wrapper.get('[data-section=appearance]').trigger('click')
    expect(wrapper.get('[data-section=wallpaper]').classes()).not.toContain('active')
    expect(wrapper.get('[data-section=appearance]').classes()).toContain('active')
    expect(wrapper.emitted('update')).toBeUndefined()
  })

  it('switches individual panes without discarding drafts or exposing inactive controls', async () => {
    wrapper = mount(SettingsPanel, { attachTo: document.body, props: { preferences: { ...defaultPreferences } } })
    const search = wrapper.get('[data-section="search"]')
    const input = wrapper.get<HTMLInputElement>('.custom-engine-form input')
    expect(wrapper.get('[data-group="appearance"]').isVisible()).toBe(true)
    expect(input.isVisible()).toBe(false)
    await search.trigger('click')
    expect(search.attributes('aria-current')).toBe('true')
    await input.setValue('Draft')
    await wrapper.get('[data-section="data"]').trigger('click')
    expect(input.isVisible()).toBe(false)
    expect(wrapper.get('.import-backup-button').isVisible()).toBe(true)
    await search.trigger('click')
    expect(input.isVisible()).toBe(true)
    expect(input.element.value).toBe('Draft')
  })
})

it.each([
  ['MacIntel', '⌘', '⇧⌘', '⌃↑', '⌥'],
  ['Win32', 'Ctrl+', 'Ctrl+Shift+', 'Ctrl+↑', 'Alt+'],
  ['Linux x86_64', 'Ctrl+', 'Ctrl+Shift+', 'Ctrl+↑', 'Alt+'],
])('shows grouped keyboard shortcuts for %s without updating preferences', async (platform, mod, shifted, controlUp, alt) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
  await wrapper.get('[data-section=keyboard]').trigger('click')
  const pane = wrapper.get('[data-group=keyboard]')
  expect(pane.findAll('caption').map(node => node.text())).toEqual([
    '全局', '搜索与导航', '桌面、Launchpad 与 Dock', '桌面与 Finder', 'Finder',
  ])
  const keys = Object.fromEntries(pane.findAll('tr').map(row => [row.get('th').text(), row.get('kbd').text()]))
  expect(keys).toMatchObject({
    Spotlight: mod + 'K / ' + shifted + 'P', 查找快捷入口: mod + 'F', 聚焦搜索栏或本地查找: '/',
    Launchpad: 'F4 / ' + shifted + 'L', 'Mission Control': 'F3 / ' + controlUp, 关闭或取消: 'Esc',
    切换应用: mod === '⌘' ? '窗口菜单 / ⌘Tab' : '窗口或更多菜单', 选择应用: '方向键 / Enter',
    切换同应用窗口: mod + '`', 'App Exposé': mod === '⌘' ? '⌃↓' : 'Ctrl+↓',
    桌面移动图标: alt + '方向键', 'Launchpad 与 Dock 排序': 'Shift+← / Shift+→', 操作菜单: 'Shift+F10 / 菜单键',
    全选: mod + 'A', 剪切: mod + 'X', 复制: mod + 'C', 粘贴: mod + 'V', 撤销: mod + 'Z', 重做: shifted + 'Z / ' + mod + 'Y',
  })
  expect(pane.text()).not.toContain(mod === '⌘' ? 'Ctrl+' : '⌘')
  expect(pane.text()).toContain('系统保留键仅在浏览器收到按键时可用')
  expect(wrapper.get('[data-group=search]').text()).toContain(mod + 'K')
  expect(wrapper.emitted('update')).toBeUndefined()
})

describe('SettingsPanel built-in launcher visibility', () => {
  it('emits a hidden panel preference while keeping settings available', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })

    const weatherRow = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('显示天气'))!
    const weatherToggle = weatherRow.get('input')
    expect((weatherToggle.element as HTMLInputElement).checked).toBe(true)
    await weatherToggle.setValue(false)

    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ hiddenLauncherIds: ['weather'] })
    expect(wrapper.findAll('label.toggle-row').some((row) => row.text().includes('显示设置'))).toBe(false)
  })
})

describe('SettingsPanel home widgets', () => {
  it('adds and removes registered widgets without disturbing their order', async () => {
    wrapper = mount(SettingsPanel, {
      props: { preferences: { ...defaultPreferences, homeWidgetIds: ['countdown-summary'] } },
    })
    const todoLabel = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('待办概览小组件'))!
    await todoLabel.get('input').setValue(true)
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ homeWidgetIds: ['countdown-summary', 'todo-summary'] })
    await wrapper.setProps({
      preferences: { ...defaultPreferences, homeWidgetIds: ['countdown-summary', 'todo-summary'] },
    })

    const countdownLabel = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('倒计时小组件'))!
    await countdownLabel.get('input').setValue(false)
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ homeWidgetIds: ['todo-summary'] })
  })

  it('applies a curated widget preset without changing shortcut or widget size preferences', async () => {
    wrapper = mount(SettingsPanel, {
      props: {
        preferences: {
          ...defaultPreferences,
          homeWidgetIds: ['countdown-summary'],
          homeWidgetSizes: { ...defaultPreferences.homeWidgetSizes, 'calendar-summary': 'full' },
          dockItemIds: ['calendar'],
        },
      },
    })

    await wrapper.get('button[aria-label="应用日常效率组件方案"]').trigger('click')

    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({
      homeWidgetIds: ['todo-summary', 'habits-summary', 'focus-timer-summary', 'countdown-summary', 'notes-summary'],
    })
    expect(wrapper.emitted('update')?.at(-1)?.[0]).not.toHaveProperty('homeWidgetSizes')
    expect(wrapper.emitted('update')?.at(-1)?.[0]).not.toHaveProperty('dockItemIds')
  })
})

describe('SettingsPanel home dock', () => {
  it('adds and removes permanent launcher shortcuts without changing their order', async () => {
    wrapper = mount(SettingsPanel, {
      props: { preferences: { ...defaultPreferences, dockItemIds: ['calendar'] } },
    })
    const settings = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('固定设置到 Dock'))!
    await settings.get('input').setValue(true)
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ dockItemIds: ['calendar', 'settings'] })
    const weatherLabel = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('固定天气到 Dock'))!
    await weatherLabel.get('input').setValue(true)
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ dockItemIds: ['calendar', 'weather'] })

    await wrapper.setProps({ preferences: { ...defaultPreferences, dockItemIds: ['calendar', 'weather'] } })
    const calendarLabel = wrapper.findAll('label.toggle-row').find((row) => row.text().includes('固定日历到 Dock'))!
    await calendarLabel.get('input').setValue(false)
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ dockItemIds: ['weather'] })
  })
})

describe('SettingsPanel wallpaper selection', () => {
  it('announces the selected built-in wallpaper only when no custom wallpaper is active', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const forest = wrapper.get('button[aria-label="雾林"]')
    expect(forest.attributes('aria-pressed')).toBe('true')
    expect(forest.classes()).toContain('selected')

    await wrapper.setProps({ preferences: { ...defaultPreferences, customWallpaper: 'https://example.com/forest.jpg' } })
    expect(forest.attributes('aria-pressed')).toBe('false')
    expect(forest.classes()).not.toContain('selected')
  })
})

describe('SettingsPanel local wallpaper upload', () => {
  it('compresses a selected image and emits it as an offline wallpaper', async () => {
    const bitmap = { width: 4000, height: 2000, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(new Blob(['webp-image'], { type: 'image/webp' })))
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })

    const file = new File(['original-image'], 'wallpaper.png', { type: 'image/png' })
    const input = wrapper.get('input[accept="image/png,image/jpeg,image/webp,image/gif"]')
    const inputElement = input.element as HTMLInputElement
    Object.defineProperty(inputElement, 'files', { configurable: true, value: [file] })
    await input.trigger('change')
    await vi.waitFor(() => expect(wrapper?.emitted('update')).toBeDefined())
    await flushPromises()

    expect(inputElement.files?.[0]?.name).toBe('wallpaper.png')
    expect(vi.mocked(createImageBitmap)).toHaveBeenCalledOnce()
    const update = wrapper.emitted('update')?.map(([value]) => value as { customWallpaper?: string }).find((value) => value.customWallpaper)
    expect(update?.customWallpaper).toMatch(/^data:image\/webp;base64,/)
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each(['data:image/webp;base64,YWJj', 'DATA:IMAGE/WEBP;BASE64,YWJj'])(
    'recognizes and clears an imported local wallpaper: %s', async (customWallpaper) => {
      wrapper = mount(SettingsPanel, {
        props: { preferences: { ...defaultPreferences, customWallpaper, shade: 0.35 } },
      })
      expect(wrapper.get('.wallpaper-current figcaption').text()).toContain('本地壁纸')
      expect(wrapper.get('.wallpaper-current figcaption').text()).toContain('35%')
      expect((wrapper.get('input[placeholder="https://example.com/wallpaper.jpg"]').element as HTMLInputElement).value).toBe('')
      expect(wrapper.findAll('.wallpaper-option[aria-pressed="true"]')).toHaveLength(0)
      await wrapper.findAll('button').find((button) => button.text().trim() === '移除本地壁纸')!.trigger('click')
      expect(wrapper.emitted('update')).toContainEqual([{ customWallpaper: '' }])
      await wrapper.setProps({ preferences: { ...defaultPreferences } })
      expect(wrapper.get('.wallpaper-current figcaption').text()).toContain('雾林')
      expect(wrapper.get('button[aria-label="雾林"]').attributes('aria-pressed')).toBe('true')
    },
  )

  it('does not let a slower image upload override the latest wallpaper choice', async () => {
    let resolveCompression!: (dataUrl: string) => void
    vi.spyOn(imageProcessing, 'compressImageBlob').mockImplementation(() => new Promise((resolve) => { resolveCompression = resolve }))
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const input = wrapper.get('input[accept="image/png,image/jpeg,image/webp,image/gif"]')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['image'], 'wallpaper.png', { type: 'image/png' })],
    })
    await input.trigger('change')
    expect(imageProcessing.compressImageBlob).toHaveBeenCalledOnce()

    await wrapper.get('button[aria-label="暮色"]').trigger('click')
    resolveCompression('data:image/webp;base64,c3RhbGU=')
    await flushPromises()

    expect(wrapper.emitted('update')).toContainEqual([{ wallpaper: 'linear-gradient(135deg, #192a3a, #67526f 52%, #e0a777)' }])
    expect(wrapper.emitted('update')).toContainEqual([{ customWallpaper: '' }])
    expect(wrapper.emitted('update')?.some(([value]) => (value as { customWallpaper?: string }).customWallpaper?.startsWith('data:image/'))).toBe(false)
  })

  it('keeps the newest local image when compression completes out of order', async () => {
    const resolveCompression: Array<(dataUrl: string) => void> = []
    vi.spyOn(imageProcessing, 'compressImageBlob').mockImplementation(() => new Promise((resolve) => { resolveCompression.push(resolve) }))
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const input = wrapper.get('input[accept="image/png,image/jpeg,image/webp,image/gif"]')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['first'], 'first.png', { type: 'image/png' })],
    })
    await input.trigger('change')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['second'], 'second.png', { type: 'image/png' })],
    })
    await input.trigger('change')
    expect(resolveCompression).toHaveLength(2)

    resolveCompression[1]!('data:image/webp;base64,bmV3ZXI=')
    await flushPromises()
    resolveCompression[0]!('data:image/webp;base64,ZWxkZXI=')
    await flushPromises()

    const uploadedWallpapers = wrapper.emitted('update')
      ?.map(([value]) => (value as { customWallpaper?: string }).customWallpaper)
      .filter((value): value is string => Boolean(value?.startsWith('data:image/')))
    expect(uploadedWallpapers).toEqual(['data:image/webp;base64,bmV3ZXI='])
  })

  it('does not emit a wallpaper update after the settings panel unmounts', async () => {
    let resolveCompression!: (dataUrl: string) => void
    vi.spyOn(imageProcessing, 'compressImageBlob').mockImplementation(() => new Promise((resolve) => { resolveCompression = resolve }))
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const input = wrapper.get('input[accept="image/png,image/jpeg,image/webp,image/gif"]')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['image'], 'wallpaper.png', { type: 'image/png' })],
    })
    await input.trigger('change')
    const panel = wrapper
    panel.unmount()
    resolveCompression('data:image/webp;base64,c3RhbGU=')
    await flushPromises()

    expect(panel.emitted('update')).toBeUndefined()
  })
})

describe('SettingsPanel wallpaper rotation', () => {
  it('starts rotation from the current time and resets its schedule on manual selection', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })

    await wrapper.get('select[aria-label="壁纸轮换"]').setValue('daily')
    expect(wrapper.emitted('update')).toContainEqual([{ wallpaperRotation: 'daily' }])
    expect(wrapper.emitted('update')).toContainEqual([{ wallpaperRotationLastAt: 1_800_000_000_000 }])

    await wrapper.get('button[aria-label="暮色"]').trigger('click')
    expect(wrapper.emitted('update')?.slice(-3).map(([value]) => value)).toEqual([
      { wallpaper: expect.any(String) },
      { customWallpaper: '' },
      { wallpaperRotationLastAt: 1_800_000_000_000 },
    ])
  })
})

describe('SettingsPanel custom search engines', () => {
  it('validates an HTTPS query template and emits a custom search engine', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences }, customEngines: [] } })
    await wrapper.get('input[placeholder=\"例如：维基百科\"]').setValue('Wiki')
    await wrapper.get('input[placeholder=\"https://example.com/search?q={query}\"]').setValue('javascript:{query}')
    await wrapper.get('button[type=\"submit\"]').trigger('submit')
    expect(wrapper.get('[role=\"alert\"]').text()).toContain('HTTPS')
    expect(wrapper.emitted('addSearchEngine')).toBeUndefined()

    await wrapper.get('input[placeholder=\"https://example.com/search?q={query}\"]').setValue('https://example.com/search?q={query}')
    await wrapper.get('button[type=\"submit\"]').trigger('submit')
    expect(wrapper.emitted('addSearchEngine')?.at(-1)).toEqual(['Wiki', 'https://example.com/search?q={query}'])
  })

  it('emits removal for a listed custom search engine', async () => {
    wrapper = mount(SettingsPanel, {
      props: {
        preferences: { ...defaultPreferences },
        customEngines: [{ id: 'wiki', name: 'Wiki', template: 'https://example.com/?q={query}' }],
      },
    })
    await wrapper.get('[aria-label=\"删除搜索引擎Wiki\"]').trigger('click')
    expect(wrapper.emitted('removeSearchEngine')?.at(-1)).toEqual(['wiki'])
  })
})

describe('SettingsPanel backup preview', () => {
  it('rejects oversized backup files before reading or parsing their contents', async () => {
    const parseBackup = vi.spyOn(backupParsing, 'parseWorkspaceBackup')
    const text = vi.fn()
    const oversizedFile = { size: 10 * 1024 * 1024 + 1, text } as unknown as File
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const input = wrapper.get('input[accept="application/json,.json"]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [oversizedFile] })

    await input.trigger('change')

    expect(wrapper.get('[role="alert"]').text()).toBe('备份文件不能超过 10 MB。')
    expect(text).not.toHaveBeenCalled()
    expect(parseBackup).not.toHaveBeenCalled()
    expect(wrapper.emitted('previewBackup')).toBeUndefined()
  })

  it('shows the complete backup scope and previews habits and workspaces', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    expect(wrapper.get('.backup-description').text()).toContain('习惯')
    expect(wrapper.get('.backup-description').text()).toContain('浏览器书签与历史不包含在内')

    const backup = {
      format: 'inftab-workspace',
      version: 1,
      exportedAt: '2026-10-12T00:00:00.000Z',
      preferences: { ...defaultPreferences },
      shortcuts: [],
      folders: [],
      launcherOrder: [],
      todos: [],
      habits: [{ id: 'read', title: '阅读', completedDates: [] }],
      countdowns: [],
      notes: [],
      activeNoteId: '',
      weatherCity: '上海',
      customSearchEngines: [],
      focusTimer: defaultFocusTimerState,
      homeWorkspaces: [
        { id: 'default', name: '主页', itemIds: [] },
        { id: 'work', name: '工作', itemIds: [] },
      ],
      activeHomeWorkspaceId: 'default',
    }
    const file = new File([JSON.stringify(backup)], 'workspace.json', { type: 'application/json' })
    const input = wrapper.get('input[accept="application/json,.json"]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
    await input.trigger('change')
    await flushPromises()

    const [[parsed]] = wrapper.emitted<[backupParsing.WorkspaceBackup]>('previewBackup')!
    const dialog = mount(BackupDialog, { props: { backup: parsed } })
    const preview = dialog.get('[role="dialog"][aria-labelledby="backup-title"]')
    expect(preview.text()).toContain('2 个主页工作区')
    expect(preview.text()).toContain('1 个习惯')
    expect(preview.text()).toContain('包含专注计时状态')
    expect(preview.text()).toContain(new Date(backup.exportedAt).toLocaleString())
    dialog.unmount()
  })

  it('shows unknown instead of an invalid date for malformed backup timestamps', async () => {
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const backup = {
      format: 'inftab-workspace',
      version: 1,
      exportedAt: 'not-a-date',
      preferences: { ...defaultPreferences },
      shortcuts: [],
      folders: [],
      launcherOrder: [],
      todos: [],
      habits: [],
      countdowns: [],
      notes: [],
      activeNoteId: '',
      weatherCity: '上海',
      customSearchEngines: [],
    }
    const input = wrapper.get('input[accept="application/json,.json"]')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File([JSON.stringify(backup)], 'workspace.json', { type: 'application/json' })],
    })
    await input.trigger('change')
    await flushPromises()

    const [[parsed]] = wrapper.emitted<[backupParsing.WorkspaceBackup]>('previewBackup')!
    const dialog = mount(BackupDialog, { props: { backup: parsed } })
    expect(dialog.get('.backup-preview').text()).toBe('备份时间：未知')
    dialog.unmount()
  })

  it('keeps the latest selected backup when an earlier file read finishes later', async () => {
    const parseBackup = vi.spyOn(backupParsing, 'parseWorkspaceBackup')
    wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
    const backup = (exportedAt: string) => JSON.stringify({
      format: 'inftab-workspace',
      version: 1,
      exportedAt,
      preferences: { ...defaultPreferences },
      shortcuts: [],
      folders: [],
      launcherOrder: [],
      todos: [],
      habits: [],
      countdowns: [],
      notes: [],
      activeNoteId: '',
      weatherCity: '上海',
      customSearchEngines: [],
    })
    let resolveFirst!: (content: string) => void
    const firstFile = {
      size: 1,
      text: () => new Promise<string>((resolve) => { resolveFirst = resolve }),
    } as File
    const latestExportedAt = '2026-10-14T00:00:00.000Z'
    const latestFile = new File([backup(latestExportedAt)], 'latest.json', { type: 'application/json' })
    const input = wrapper.get('input[accept="application/json,.json"]')

    Object.defineProperty(input.element, 'files', { configurable: true, value: [firstFile] })
    await input.trigger('change')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [latestFile] })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.emitted('previewBackup')).toEqual([[expect.objectContaining({ exportedAt: latestExportedAt })]])
    expect(parseBackup).toHaveBeenCalledOnce()

    resolveFirst(backup('2020-01-01T00:00:00.000Z'))
    await flushPromises()

    expect(wrapper.emitted('previewBackup')).toEqual([[expect.objectContaining({ exportedAt: latestExportedAt })]])
    expect(parseBackup).toHaveBeenCalledOnce()
  })
})


it('emits a palette change without changing the color mode', async () => {
  wrapper = mount(SettingsPanel, { props: { preferences: { ...defaultPreferences } } })
  await wrapper.get('select[aria-label="界面配色"]').setValue('indigo')
  expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual({ themePalette: 'indigo' })
})
