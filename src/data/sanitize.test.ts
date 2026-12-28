import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultPreferences } from './defaults'
import {
  sanitizeActiveNoteId,
  sanitizeCountdowns,
  sanitizeCustomSearchEngines,
  sanitizeFolders,
  sanitizeLauncherOrder,
  sanitizeNotes,
  sanitizePreferences,
  sanitizeShortcuts,
  sanitizeTodos,
  sanitizeWeatherCity,
} from './sanitize'
import { sanitizeHabits } from './habits'

afterEach(() => vi.restoreAllMocks())

describe('local state sanitization', () => {
  it.each(['openShortcutsInNewTab', 'openSearchInNewTab', 'openBookmarksInNewTab', 'openHistoryInNewTab'] as const)('preserves and strictly validates %s without changing legacy defaults', (key) => {
    expect(sanitizePreferences({})[key]).toBe(defaultPreferences[key])
    expect(sanitizePreferences({ [key]: true })[key]).toBe(true)
    expect(sanitizePreferences({ [key]: false })[key]).toBe(false)
    for (const invalid of ['false', 'true', 0, 1, null]) {
      expect(sanitizePreferences({ [key]: invalid })[key]).toBe(defaultPreferences[key])
    }
  })

  it('clamps numeric preferences and restores unknown choices to defaults', () => {
    const result = sanitizePreferences({
      engine: 'javascript',
      mode: 'image',
      shade: -20,
      columns: 500,
      pageTransitionMs: Number.POSITIVE_INFINITY,
      visibleSearchModes: ['map', 'map', 'unsupported'],
    })

    expect(result.engine).toBe(defaultPreferences.engine)
    expect(result.mode).toBe('map')
    expect(result.shade).toBe(0)
    expect(result.columns).toBe(12)
    expect(result.pageTransitionMs).toBe(defaultPreferences.pageTransitionMs)
    expect(result.visibleSearchModes).toEqual(['map'])
  })

  it('preserves valid theme choices and falls back for invalid values', () => {
    expect(sanitizePreferences({ themeMode: 'dark' }).themeMode).toBe('dark')
    expect(sanitizePreferences({ themeMode: 'system' }).themeMode).toBe('system')
    expect(sanitizePreferences({ themeMode: 'neon' }).themeMode).toBe('light')
  })

  it('keeps the selected search type visible and falls back when every type is hidden', () => {
    expect(sanitizePreferences({ mode: 'photos', visibleSearchModes: ['html', 'news'] }).mode).toBe('html')
    expect(sanitizePreferences({ mode: 'news', visibleSearchModes: ['html', 'news'] }).mode).toBe('news')
    expect(sanitizePreferences({ mode: 'photos', visibleSearchModes: [] }).mode).toBe(defaultPreferences.mode)
  })

  it('keeps only unique hideable built-in launcher ids', () => {
    expect(sanitizePreferences({ hiddenLauncherIds: ['weather', 'weather', 'settings', 'custom', 7] }).hiddenLauncherIds).toEqual(['weather'])
    expect(sanitizePreferences({}).hiddenLauncherIds).toEqual([])
  })

  it('keeps unique valid dock ids, including custom entries, within the dock limit', () => {
    expect(sanitizePreferences({ dockItemIds: ['weather', 'shortcut-a', 'folder-a', 'weather', ''] }).dockItemIds)
      .toEqual(['weather', 'shortcut-a', 'folder-a'])
    expect(sanitizePreferences({ dockItemIds: Array.from({ length: 30 }, (_, index) => `entry-${index}`) }).dockItemIds).toHaveLength(24)
    expect(sanitizePreferences({}).dockItemIds).toEqual([])
  })

  it('defaults dock magnification on and validates its toggle', () => {
    expect(sanitizePreferences({}).dockMagnification).toBe(true)
    expect(sanitizePreferences({ dockMagnification: false }).dockMagnification).toBe(false)
    expect(sanitizePreferences({ dockMagnification: 'off' }).dockMagnification).toBe(true)
  })

  it('defaults Dock icon sizing to follow the launcher and validates its toggle', () => {
    expect(sanitizePreferences({}).dockFollowLauncherSize).toBe(true)
    expect(sanitizePreferences({ dockFollowLauncherSize: false }).dockFollowLauncherSize).toBe(false)
    expect(sanitizePreferences({ dockFollowLauncherSize: 'match' }).dockFollowLauncherSize).toBe(true)
  })

  it('bounds and rounds the configurable dock icon size', () => {
    expect(sanitizePreferences({}).dockIconSize).toBe(44)
    expect(sanitizePreferences({ dockIconSize: 53.5 }).dockIconSize).toBe(54)
    expect(sanitizePreferences({ dockIconSize: 100 }).dockIconSize).toBe(60)
    expect(sanitizePreferences({ dockIconGap: 14 }).dockIconGap).toBe(14)
    expect(sanitizePreferences({ dockIconGap: 30 }).dockIconGap).toBe(16)
  })

  it('keeps enabled home widgets unique and limited to registered ids', () => {
    expect(sanitizePreferences({ homeWidgetIds: ['todo-summary', 'todo-summary', 'unknown', 3, 'countdown-summary'] }).homeWidgetIds)
      .toEqual(['todo-summary', 'countdown-summary'])
    expect(sanitizePreferences({ homeWidgetIds: ['notes-summary'] }).homeWidgetIds).toEqual(['notes-summary'])
    expect(sanitizePreferences({}).homeWidgetIds).toEqual([])
  })

  it('keeps only supported home widget sizes and defaults older settings to standard', () => {
    expect(Object.values(defaultPreferences.homeWidgetSizes).every(size => size === 'standard')).toBe(true)
    expect(sanitizePreferences({ homeWidgetSizes: { 'todo-summary': 'wide', 'notes-summary': 'full', 'calendar-summary': 'huge', unknown: 'wide' } }).homeWidgetSizes)
      .toEqual({ ...defaultPreferences.homeWidgetSizes, 'todo-summary': 'wide', 'notes-summary': 'full' })
    expect(sanitizePreferences({}).homeWidgetSizes).toEqual(defaultPreferences.homeWidgetSizes)
  })

  it('keeps the desktop clock opt-in regardless of menu bar visibility', () => {
    expect(sanitizePreferences({ showClock: true }).homeWidgetIds).toEqual([])
    expect(sanitizePreferences({
      showClock: false,
      homeWidgetIds: ['clock-summary', 'todo-summary', 'clock-summary'],
      homeWidgetSizes: { 'clock-summary': 'huge' },
    })).toMatchObject({
      showClock: false,
      homeWidgetIds: ['clock-summary', 'todo-summary'],
      homeWidgetSizes: { 'clock-summary': 'standard' },
    })
  })

  it('drops unsafe shortcuts, duplicate ids, and malformed records', () => {
    const shortcuts = sanitizeShortcuts([
      { id: 'safe', title: ' Safe ', url: 'https://example.com', color: '#abc', mark: 'S' },
      { id: 'unsafe', title: 'Run', url: 'javascript:alert(1)', color: '#abc', mark: '!' },
      { id: 'credentialed', title: 'Trusted', url: 'https://trusted.example@evil.example/', color: '#abc', mark: 'T' },
      { id: 'safe', title: 'Duplicate', url: 'https://other.example', color: '#abc', mark: 'D' },
      null,
    ])

    expect(shortcuts).toEqual([{ id: 'safe', title: 'Safe', url: 'https://example.com/', color: '#abc', mark: 'S', icon: undefined }])
    expect(sanitizeShortcuts([{ id: 'bundled', title: 'Bundled', url: 'https://example.com', color: '#abc', mark: 'B', icon: 'site-icon.png' }])[0]?.icon).toBe('site-icon.png')
  })

  it('keeps emoji intact at stored title and mark limits', () => {
    const shortcut = sanitizeShortcuts([{
      id: 'unicode', title: `${'x'.repeat(79)}😀tail`, url: 'https://example.com',
      color: '#abc', mark: `${'m'.repeat(11)}😀tail`,
    }])[0]
    const todo = sanitizeTodos([{ id: 'todo', title: `${'x'.repeat(499)}😀tail`, done: false }])[0]
    const note = sanitizeNotes([{
      id: 'note', title: `${'x'.repeat(499)}😀tail`, body: `${'b'.repeat(499_999)}😀tail`, updatedAt: 1,
    }])[0]

    expect(shortcut?.title).toBe(`${'x'.repeat(79)}😀`)
    expect(shortcut?.mark).toBe(`${'m'.repeat(11)}😀`)
    expect(todo?.title).toBe(`${'x'.repeat(499)}😀`)
    expect(note?.title).toBe(`${'x'.repeat(499)}😀`)
    expect(note?.body).toBe('b'.repeat(499_999))
  })

  it('keeps legacy overlong canonical URLs when reading stored shortcuts', () => {
    const rawUrl = `https://example.com/${'é'.repeat(340)}`
    expect(sanitizeShortcuts([{ id: 'legacy', title: 'Legacy', url: rawUrl, color: '#abc', mark: 'L' }])).toEqual([expect.objectContaining({
      id: 'legacy',
      url: `https://example.com/${'%C3%A9'.repeat(340)}`,
    })])
    expect(sanitizeShortcuts([{ id: 'new', title: 'New', url: rawUrl, color: '#abc', mark: 'N' }], { allowOverlongCanonical: false })).toEqual([])
  })

  it('keeps bounded engine, folder, countdown, habit, and city labels intact', () => {
    const emoji40 = `${'x'.repeat(39)}😀tail`
    const emoji80 = `${'x'.repeat(79)}😀tail`
    const emoji100 = `${'x'.repeat(99)}😀tail`
    const folder = sanitizeFolders([{
      id: 'folder', title: emoji80, shortcutIds: [], color: '#abc', mark: `${'m'.repeat(11)}😀tail`,
    }], [])[0]

    expect(sanitizeCustomSearchEngines([{ id: 'wiki', name: emoji40, template: 'https://example.com/?q={query}' }])[0]?.name)
      .toBe(`${'x'.repeat(39)}😀`)
    expect(folder?.title).toBe(`${'x'.repeat(79)}😀`)
    expect(folder?.mark).toBe(`${'m'.repeat(11)}😀`)
    expect(sanitizeCountdowns([{ id: 'countdown', title: emoji80, date: '2030-01-01', recurrence: 'once' }])[0]?.title)
      .toBe(`${'x'.repeat(79)}😀`)
    expect(sanitizeHabits([{ id: 'habit', title: emoji80, completedDates: [] }])[0]?.title)
      .toBe(`${'x'.repeat(79)}😀`)
    expect(sanitizeWeatherCity(emoji100)).toBe(`${'x'.repeat(99)}😀`)
  })

  it('keeps launchers when imported colors are invalid and accepts only CSS hex lengths', () => {
    const validHexColors = ['#abc', '#abcd', '#abcdef', '#abcdef12']
    const shortcuts = sanitizeShortcuts([
      ...validHexColors.map((color, index) => ({ id: `valid-${index}`, title: 'Valid', url: 'https://example.com', color, mark: 'V' })),
      { id: 'five-digits', title: 'Five digits', url: 'https://five.example', color: '#12345', mark: 'F' },
      { id: 'seven-digits', title: 'Seven digits', url: 'https://seven.example', color: '#1234567', mark: 'S' },
      { id: 'unsafe-color', title: 'Unsafe color', url: 'https://unsafe.example', color: 'url(https://tracker.example)', mark: 'U' },
    ])
    const folders = sanitizeFolders([
      { id: 'invalid-folder-color', title: 'Imported folder', shortcutIds: [], color: '#12345', mark: 'I' },
    ], shortcuts)

    expect(shortcuts.map((shortcut) => shortcut.color)).toEqual([
      ...validHexColors,
      '#3d82f6',
      '#3d82f6',
      '#3d82f6',
    ])
    expect(folders).toEqual([{
      id: 'invalid-folder-color', title: 'Imported folder', shortcutIds: [], color: '#4176e8', mark: 'I',
    }])
  })

  it('keeps a shortcut when its optional icon is unsafe and strips protocol-relative image URLs', () => {
    const shortcuts = sanitizeShortcuts([
      { id: 'scheme-relative', title: 'Link', url: 'https://example.com', color: '#abc', mark: 'L', icon: '//tracker.example/pixel' },
      { id: 'unsafe-icon', title: 'Other link', url: 'https://other.example', color: '#abc', mark: 'O', icon: 'javascript:alert(1)' },
    ])

    expect(shortcuts).toEqual([
      { id: 'scheme-relative', title: 'Link', url: 'https://example.com/', color: '#abc', mark: 'L', icon: undefined },
      { id: 'unsafe-icon', title: 'Other link', url: 'https://other.example/', color: '#abc', mark: 'O', icon: undefined },
    ])
  })

  it('reserves built-in launcher ids for built-in entries', () => {
    expect(sanitizeShortcuts([
      { id: 'weather', title: 'Replacement', url: 'https://example.com', color: '#abc', mark: 'R' },
      { id: 'custom', title: 'Custom', url: 'https://custom.example', color: '#abc', mark: 'C' },
    ])).toEqual([{ id: 'custom', title: 'Custom', url: 'https://custom.example/', color: '#abc', mark: 'C', icon: undefined }])
  })

  it('repairs launcher order and stale active note references', () => {
    const shortcuts = sanitizeShortcuts([{ id: 'custom', title: 'Custom', url: 'https://example.com', color: '#abc', mark: 'C' }])
    const order = sanitizeLauncherOrder(['ghost', 'custom', 'custom', 'weather'], shortcuts)
    const notes = sanitizeNotes([{ id: 'note-1', title: 'A', body: 'B', updatedAt: -1 }])

    expect(order.slice(0, 2)).toEqual(['custom', 'weather'])
    expect(new Set(order).size).toBe(order.length)
    expect(order).not.toContain('ghost')
    expect(notes[0]?.updatedAt).toBe(0)
    expect(sanitizeActiveNoteId('stale', notes)).toBe('note-1')
    expect(sanitizeTodos([{ id: 'todo', title: '  task ', done: false }])).toEqual([{ id: 'todo', title: 'task', done: false }])
  })

  it('keeps folder membership limited to existing shortcuts', () => {
    const shortcuts = sanitizeShortcuts([{ id: 'shortcut', title: 'Link', url: 'https://example.com', color: '#abc', mark: 'L' }])
    const folders = sanitizeFolders([
      { id: 'folder', title: 'Work', shortcutIds: ['shortcut', 'missing', 'shortcut'], color: '#369', mark: '▣' },
      { id: 'weather', title: 'Collision', shortcutIds: [], color: '#369', mark: '!' },
    ], shortcuts)
    const order = sanitizeLauncherOrder([], shortcuts, folders)

    expect(folders).toEqual([{ id: 'folder', title: 'Work', shortcutIds: ['shortcut'], color: '#369', mark: '▣' }])
    expect(order).toContain('folder')
    expect(order).not.toContain('shortcut')
    expect(folders.some((folder) => folder.id === 'weather')).toBe(false)
  })

  it('does not expose mutable default arrays through sanitized preferences', () => {
    const preferences = sanitizePreferences({})
    preferences.visibleSearchModes.push('news')

    expect(defaultPreferences.visibleSearchModes).toEqual([])
  })

  it('shows the clock by default and keeps explicit preferences', () => {
    const preferences = sanitizePreferences({ showSearchBar: false })

    expect(preferences.showClock).toBe(true)
    expect(sanitizePreferences({ showClock: false }).showClock).toBe(false)
    expect(sanitizePreferences({ showClock: true }).showClock).toBe(true)
    expect(sanitizePreferences({ dockAutoHide: true }).dockAutoHide).toBe(true)
    expect(sanitizePreferences({ dockAutoHide: 'true' }).dockAutoHide).toBe(false)
    expect(preferences.showSearchBar).toBe(false)
  })

  it('preserves compressed local wallpapers and rejects unsupported embedded data', () => {
    const localWallpaper = `data:image/webp;base64,${'a'.repeat(64)}`
    expect(sanitizePreferences({ customWallpaper: localWallpaper }).customWallpaper).toBe(localWallpaper)
    expect(sanitizePreferences({ customWallpaper: 'data:image/png;base64,YWJj' }).customWallpaper).toBe('data:image/png;base64,YWJj')
    expect(sanitizePreferences({ customWallpaper: 'data:image/svg+xml;base64,PHN2Zz4=' }).customWallpaper).toBe('')
    expect(sanitizePreferences({ customWallpaper: 'linear-gradient(#12345, #abcdef)' }).customWallpaper).toBe('')
    expect(sanitizePreferences({ customWallpaper: `data:image/webp;base64,${'a'.repeat(2_000_001)}` }).customWallpaper).toHaveLength(0)
  })

  it('keeps custom background CSS to a single safe gradient and canonical web image URL', () => {
    expect(sanitizePreferences({ customWallpaper: 'linear-gradient(red), url(https://tracker.example/pixel)' }).customWallpaper).toBe('')
    expect(sanitizePreferences({ customWallpaper: 'https://images.example/a.jpg"),url(https://tracker.example/pixel)' }).customWallpaper)
      .toBe('https://images.example/a.jpg%22),url(https://tracker.example/pixel)')
    expect(sanitizePreferences({ customWallpaper: 'https://user:pass@images.example/a.jpg' }).customWallpaper).toBe('')
    expect(sanitizePreferences({ customWallpaper: 'linear-gradient(135deg, #192a3a, #e0a777 52%)' }).customWallpaper)
      .toBe('linear-gradient(135deg, #192a3a, #e0a777 52%)')
    expect(sanitizePreferences({ customWallpaper: 'LINEAR-GRADIENT(135deg, #192a3a, #e0a777 52%)' }).customWallpaper)
      .toBe('linear-gradient(135deg, #192a3a, #e0a777 52%)')
  })

  it('normalizes wallpaper rotation settings and clamps future schedule timestamps', () => {
    const now = 1_800_000_000_000
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const preferences = sanitizePreferences({ wallpaperRotation: 'daily', wallpaperRotationLastAt: now + 60_000 })

    expect(preferences.wallpaperRotation).toBe('daily')
    expect(preferences.wallpaperRotationLastAt).toBe(now)
    expect(sanitizePreferences({ wallpaperRotation: 'weekly' }).wallpaperRotation).toBe('off')
  })

  it('assigns a shortcut to only the first folder and restores it when unassigned', () => {
    const shortcuts = sanitizeShortcuts([{ id: 'shortcut', title: 'Link', url: 'https://example.com', color: '#abc', mark: 'L' }])
    const folders = sanitizeFolders([
      { id: 'folder-a', title: 'A', shortcutIds: ['shortcut'], color: '#369', mark: 'A' },
      { id: 'folder-b', title: 'B', shortcutIds: ['shortcut'], color: '#369', mark: 'B' },
    ], shortcuts)

    expect(folders.map((folder) => folder.shortcutIds)).toEqual([['shortcut'], []])
    expect(sanitizeLauncherOrder(['folder-a'], shortcuts, folders)).not.toContain('shortcut')
    expect(sanitizeLauncherOrder(['folder-a'], shortcuts, [])).toContain('shortcut')
  })

  it('keeps only valid, uniquely identified countdown records', () => {
    expect(sanitizeCountdowns([
      { id: 'birthday', title: '  Birthday ', date: '2000-02-29', recurrence: 'yearly' },
      { id: 'invalid-date', title: 'Invalid', date: '2025-02-29', recurrence: 'once' },
      { id: 'birthday', title: 'Duplicate', date: '2025-05-01', recurrence: 'once' },
      { id: 'unsupported', title: 'Unsupported', date: '2025-05-01', recurrence: 'monthly' },
    ])).toEqual([{ id: 'birthday', title: 'Birthday', date: '2000-02-29', recurrence: 'yearly' }])
  })

  it('keeps custom search engines safe, bounded, and uniquely identified', () => {
    expect(sanitizeCustomSearchEngines([
      { id: 'wiki', name: ' Wiki ', template: 'https://example.com/?q={query}' },
      { id: 'wiki', name: 'Duplicate', template: 'https://duplicate.example/?q={query}' },
      { id: 'unsafe', name: 'Unsafe', template: 'javascript:{query}' },
      { id: '../bad', name: 'Bad ID', template: 'https://example.com/?q={query}' },
    ])).toEqual([{ id: 'wiki', name: 'Wiki', template: 'https://example.com/?q={query}' }])
  })
})


it('preserves legacy forest palette and validates the new palette independently of color mode', () => {
  expect(sanitizePreferences({}).themePalette).toBe('forest')
  expect(sanitizePreferences({ themePalette: 'sand', themeMode: 'dark' })).toMatchObject({ themePalette: 'sand', themeMode: 'dark' })
  expect(sanitizePreferences({ themePalette: 'invalid' }).themePalette).toBe('forest')
})
