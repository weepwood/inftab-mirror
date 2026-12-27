import { effectScope, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultPreferences } from '../data/defaults'
import { sanitizePreferences } from '../data/sanitize'
import { isRecord } from '../data/validation'
import { discardStoredWrite, flushStoredState, storageWriteErrorEvent, storageWriteSuccessEvent, useStoredState } from './useStoredState'

function installMemoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  vi.stubGlobal('localStorage', storage)
  return values
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useStoredState', () => {
  it('sanitizes stale persisted preference values before exposing them', () => {
    installMemoryStorage({ 'prefs.v1': JSON.stringify({ columns: 0, engine: 'unknown', showNames: false }) })
    const preferences = useStoredState('prefs.v1', defaultPreferences, sanitizePreferences)

    expect(preferences.value.columns).toBe(2)
    expect(preferences.value.engine).toBe(defaultPreferences.engine)
    expect(preferences.value.showNames).toBe(false)
  })

  it('recovers from malformed JSON and persists the next valid update', async () => {
    vi.useFakeTimers()
    const storage = installMemoryStorage({ 'prefs.v1': '{invalid-json' })
    const preferences = useStoredState('prefs.v1', defaultPreferences, sanitizePreferences)
    preferences.value.columns = 8
    await nextTick()
    await vi.advanceTimersByTimeAsync(180)

    expect(preferences.value.columns).toBe(8)
    expect(JSON.parse(storage.get('prefs.v1') ?? '{}').columns).toBe(8)
  })

  it('keeps malformed storage bytes untouched until an explicit edit', async () => {
    vi.useFakeTimers()
    const malformed = '{invalid-json'
    const storage = installMemoryStorage({ 'prefs.v1': malformed })
    const statuses: string[] = []
    const state = useStoredState('prefs.v1', defaultPreferences, sanitizePreferences, {
      onInitialRead: (status) => statuses.push(status),
    })

    await vi.advanceTimersByTimeAsync(180)
    expect(statuses).toEqual(['corrupt'])
    expect(storage.get('prefs.v1')).toBe(malformed)

    state.value.columns = 8
    await nextTick()
    await vi.advanceTimersByTimeAsync(180)
    expect(JSON.parse(storage.get('prefs.v1') ?? '{}').columns).toBe(8)
  })

  it('reports unavailable storage without attempting a replacement write', () => {
    const write = vi.fn()
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: write,
    })
    const statuses: string[] = []
    useStoredState('prefs.v1', defaultPreferences, sanitizePreferences, {
      onInitialRead: (status) => statuses.push(status),
    })

    expect(statuses).toEqual(['unavailable'])
    expect(write).not.toHaveBeenCalled()
  })

  it('coalesces rapid edits into a single storage write', async () => {
    vi.useFakeTimers()
    const values = new Map<string, string>()
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const preferences = useStoredState('prefs.v1', defaultPreferences, sanitizePreferences)
    preferences.value.columns = 7
    preferences.value.columns = 8
    preferences.value.columns = 9
    await nextTick()
    await vi.advanceTimersByTimeAsync(180)

    expect(setItem).toHaveBeenCalledTimes(1)
    expect(JSON.parse(values.get('prefs.v1') ?? '{}').columns).toBe(9)
  })

  it('flushes the latest edit when its effect scope is disposed before the debounce', () => {
    vi.useFakeTimers()
    const storage = installMemoryStorage()
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const scope = effectScope()
    const preferences = scope.run(() => useStoredState('prefs.v1', defaultPreferences, sanitizePreferences))!

    preferences.value.columns = 11
    scope.stop()

    expect(JSON.parse(storage.get('prefs.v1') ?? '{}').columns).toBe(11)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('flushes a pending write when the page becomes hidden', () => {
    vi.useFakeTimers()
    const storage = installMemoryStorage()
    const listeners = new Map<string, (event?: Event) => void>()
    const document = {
      visibilityState: 'visible',
      addEventListener: (type: string, listener: (event?: Event) => void) => listeners.set(type, listener),
      removeEventListener: vi.fn((type: string) => listeners.delete(type)),
    }
    vi.stubGlobal('window', {
      document,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    const scope = effectScope()
    const preferences = scope.run(() => useStoredState('prefs.v1', defaultPreferences, sanitizePreferences))!

    preferences.value.columns = 11
    document.visibilityState = 'hidden'
    listeners.get('visibilitychange')!()

    expect(JSON.parse(storage.get('prefs.v1') ?? '{}').columns).toBe(11)
    expect(vi.getTimerCount()).toBe(0)
    scope.stop()
    expect(document.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })

  it('keeps defaults isolated and follows changes from another tab', async () => {
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    const removeListener = vi.fn((type: string) => listeners.delete(type))
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: removeListener,
    })
    installMemoryStorage()
    const scope = effectScope()
    const preferences = scope.run(() => useStoredState('prefs.v1', defaultPreferences, sanitizePreferences))!
    preferences.value.columns = 9
    await nextTick()

    expect(defaultPreferences.columns).toBe(6)
    await listeners.get('storage')!({ key: 'prefs.v1', newValue: JSON.stringify({ columns: 4, engine: 'invalid' }) } as StorageEvent)
    expect(preferences.value.columns).toBe(4)
    expect(preferences.value.engine).toBe(defaultPreferences.engine)

    scope.stop()
    expect(removeListener).toHaveBeenCalledWith('storage', expect.any(Function))
  })

  it('resets to cloned defaults when another tab clears storage', async () => {
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener), removeEventListener: vi.fn() })
    installMemoryStorage()
    const scope = effectScope()
    const preferences = scope.run(() => useStoredState('prefs.v1', defaultPreferences, sanitizePreferences))!
    preferences.value.columns = 10
    await listeners.get('storage')!({ key: null, newValue: null } as StorageEvent)

    expect(preferences.value.columns).toBe(6)
    expect(defaultPreferences.columns).toBe(6)
    scope.stop()
  })

  it('ignores matching keys and clear events from sessionStorage', async () => {
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    const removeListener = vi.fn()
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: removeListener,
    })
    installMemoryStorage()
    const scope = effectScope()
    const value = scope.run(() => useStoredState('prefs.v1', { theme: 'local' }))!
    const sessionStorage = {}

    await listeners.get('storage')!({
      key: 'prefs.v1',
      oldValue: null,
      newValue: JSON.stringify({ theme: 'session' }),
      storageArea: sessionStorage,
    } as StorageEvent)
    await listeners.get('storage')!({
      key: null,
      oldValue: null,
      newValue: null,
      storageArea: sessionStorage,
    } as StorageEvent)

    expect(value.value).toEqual({ theme: 'local' })
    scope.stop()
    expect(removeListener).toHaveBeenCalledWith('storage', expect.any(Function))
  })

  it('cancels stale writes and does not echo external storage updates', async () => {
    vi.useFakeTimers()
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    const values = new Map<string, string>()
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const scope = effectScope()
    const preferences = scope.run(() => useStoredState('prefs.v1', defaultPreferences, sanitizePreferences))!

    preferences.value.columns = 9
    const externalValue = { ...defaultPreferences, columns: 4 }
    const previousValue = JSON.stringify(defaultPreferences)
    const serializedExternalValue = JSON.stringify(externalValue)
    values.set('prefs.v1', serializedExternalValue)
    await listeners.get('storage')!({ key: 'prefs.v1', oldValue: previousValue, newValue: serializedExternalValue } as StorageEvent)
    await vi.advanceTimersByTimeAsync(180)

    expect(preferences.value.columns).toBe(4)
    expect(setItem).not.toHaveBeenCalled()
    expect(values.get('prefs.v1')).toBe(serializedExternalValue)
    scope.stop()
    expect(setItem).not.toHaveBeenCalled()
  })

  it('persists queued storage merges immediately when their scope is disposed', async () => {
    vi.useFakeTimers()
    const previousValue = JSON.stringify({ first: 'before', second: 'before' })
    const externalValue = JSON.stringify({ first: 'before', second: 'remote' })
    const values = new Map([['state.v1', previousValue]])
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', { first: 'before', second: 'before' }))!
    state.value.first = 'local'
    values.set('state.v1', externalValue)
    const onStorage = listeners.get('storage')!
    const pendingMerge = onStorage({ key: 'state.v1', oldValue: previousValue, newValue: externalValue } as StorageEvent)
    const latestValue = JSON.stringify({ first: 'before', second: 'latest' })
    values.set('state.v1', latestValue)
    const queuedMerge = onStorage({ key: 'state.v1', oldValue: externalValue, newValue: latestValue } as StorageEvent)

    scope.stop()
    await Promise.all([pendingMerge, queuedMerge])

    const mergedValue = { first: 'local', second: 'latest' }
    expect(state.value).toEqual(mergedValue)
    expect(JSON.parse(values.get('state.v1') ?? '{}')).toEqual(mergedValue)
    expect(setItem).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('merges concurrent edits to different object fields and persists the combined value', async () => {
    vi.useFakeTimers()
    const previousValue = JSON.stringify({ first: 'before', second: 'before' })
    const externalValue = JSON.stringify({ first: 'before', second: 'remote' })
    const values = new Map([['state.v1', previousValue]])
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', { first: 'before', second: 'before' }))!
    state.value.first = 'local'
    values.set('state.v1', externalValue)
    await listeners.get('storage')!({ key: 'state.v1', oldValue: previousValue, newValue: externalValue } as StorageEvent)

    expect(state.value).toEqual({ first: 'local', second: 'remote' })
    await vi.advanceTimersByTimeAsync(180)
    expect(JSON.parse(values.get('state.v1') ?? '{}')).toEqual({ first: 'local', second: 'remote' })

    scope.stop()
  })

  it('applies rapid storage events in arrival order while a merge is loading', async () => {
    vi.useFakeTimers()
    const previous = JSON.stringify({ value: 'before' })
    const first = JSON.stringify({ value: 'shared' })
    const latest = JSON.stringify({ value: 'latest' })
    const values = new Map([['state.v1', first]])
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void | Promise<void>) => listeners.set(type, listener),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', { value: 'fallback' }))!
    const listener = listeners.get('storage')!
    values.set('state.v1', latest)

    const earlierEvent = listener({ key: 'state.v1', oldValue: previous, newValue: first } as StorageEvent)
    const laterEvent = listener({ key: 'state.v1', oldValue: first, newValue: latest } as StorageEvent)
    await Promise.all([earlierEvent, laterEvent])

    expect(state.value).toEqual({ value: 'latest' })
    await vi.advanceTimersByTimeAsync(180)
    expect(JSON.parse(values.get('state.v1') ?? '{}')).toEqual({ value: 'latest' })
    scope.stop()
  })

  it('merges concurrent list additions, deletions, and nested ID lists', async () => {
    vi.useFakeTimers()
    const previous = {
      todos: [{ id: 'keep', title: 'Keep' }, { id: 'remove', title: 'Remove' }],
      notes: [{ id: 'note', title: 'Before', body: 'Before' }],
      widgetIds: ['keep-widget'],
    }
    const external = {
      todos: [{ id: 'external', title: 'External' }, { id: 'keep', title: 'Keep updated' }, { id: 'remove', title: 'Remove' }],
      notes: [{ id: 'note', title: 'Before', body: 'Remote body' }],
      widgetIds: ['keep-widget', 'external-widget'],
    }
    const serializedPrevious = JSON.stringify(previous)
    const serializedExternal = JSON.stringify(external)
    const values = new Map([['state.v1', serializedPrevious]])
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', previous))!
    state.value.todos = [
      { id: 'local', title: 'Local' },
      { id: 'keep', title: 'Keep' },
    ]
    state.value.notes = [{ id: 'note', title: 'Local title', body: 'Before' }]
    state.value.widgetIds = ['keep-widget', 'local-widget']
    values.set('state.v1', serializedExternal)
    await listeners.get('storage')!({ key: 'state.v1', oldValue: serializedPrevious, newValue: serializedExternal } as StorageEvent)

    expect(state.value.todos).toEqual([
      { id: 'external', title: 'External' },
      { id: 'local', title: 'Local' },
      { id: 'keep', title: 'Keep updated' },
    ])
    expect(state.value.notes).toEqual([{ id: 'note', title: 'Local title', body: 'Remote body' }])
    expect(state.value.widgetIds).toEqual(['keep-widget', 'external-widget', 'local-widget'])
    await vi.advanceTimersByTimeAsync(180)
    expect(JSON.parse(values.get('state.v1') ?? '{}')).toEqual(state.value)

    scope.stop()
  })
})


describe('storage failure recovery', () => {
  function installStorageEvents(initial: Record<string, string> = {}) {
    const storage = installMemoryStorage(initial)
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener),
      removeEventListener: vi.fn(),
    })
    return { storage, dispatch: (event: StorageEvent) => listeners.get('storage')!(event) }
  }

  it('rejects wrong remote top-level types while preserving a pending collection edit', async () => {
    vi.useFakeTimers()
    const { storage, dispatch } = installStorageEvents({ 'state.v1': '["saved"]' })
    const scope = effectScope()
    try {
      const state = scope.run(() => useStoredState<string[]>('state.v1', ['fallback'], value => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [], { validateExternalValue: Array.isArray }))!
      state.value = ['local edit']
      await nextTick()

      await dispatch({ key: 'state.v1', oldValue: '["saved"]', newValue: '{"wrong":true}' } as StorageEvent)
      expect(state.value).toEqual(['local edit'])
      expect(vi.getTimerCount()).toBe(1)

      await dispatch({ key: 'state.v1', oldValue: '["saved"]', newValue: 'null' } as StorageEvent)
      expect(state.value).toEqual(['local edit'])
      expect(vi.getTimerCount()).toBe(1)

      await vi.advanceTimersByTimeAsync(180)
      expect(storage.get('state.v1')).toBe('["local edit"]')
    } finally {
      scope.stop()
    }
  })

  it('keeps explicit deletion and clear distinct from JSON null and accepts an empty collection', async () => {
    const { dispatch } = installStorageEvents({ 'state.v1': '["saved"]' })
    const scope = effectScope()
    try {
      const state = scope.run(() => useStoredState<string[]>('state.v1', ['fallback'], value => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [], { validateExternalValue: Array.isArray }))!

      await dispatch({ key: 'state.v1', oldValue: '["saved"]', newValue: 'null' } as StorageEvent)
      expect(state.value).toEqual(['saved'])

      await dispatch({ key: 'state.v1', oldValue: '["saved"]', newValue: '[]' } as StorageEvent)
      expect(state.value).toEqual([])

      await dispatch({ key: 'state.v1', oldValue: '[]', newValue: null } as StorageEvent)
      expect(state.value).toEqual(['fallback'])

      await dispatch({ key: null, oldValue: null, newValue: null } as StorageEvent)
      expect(state.value).toEqual(['fallback'])
    } finally {
      scope.stop()
    }
  })

  it('applies a later valid remote collection after an ignored malformed event', async () => {
    const { dispatch } = installStorageEvents({ 'state.v1': '["before"]' })
    const scope = effectScope()
    try {
      const state = scope.run(() => useStoredState<string[]>('state.v1', [], value => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [], { validateExternalValue: Array.isArray }))!

      await dispatch({ key: 'state.v1', oldValue: '["before"]', newValue: '"wrong"' } as StorageEvent)
      expect(state.value).toEqual(['before'])
      await dispatch({ key: 'state.v1', oldValue: '"wrong"', newValue: '["after"]' } as StorageEvent)
      expect(state.value).toEqual(['after'])
    } finally {
      scope.stop()
    }
  })

  it('rejects non-object remote values for object state before normalization', async () => {
    const { dispatch } = installStorageEvents({ 'prefs.v1': '{"title":"saved"}' })
    const scope = effectScope()
    try {
      const state = scope.run(() => useStoredState('prefs.v1', { title: 'fallback' }, value => isRecord(value) ? { title: typeof value.title === 'string' ? value.title : '' } : { title: '' }, { validateExternalValue: isRecord }))!

      await dispatch({ key: 'prefs.v1', oldValue: '{"title":"saved"}', newValue: '[]' } as StorageEvent)
      expect(state.value).toEqual({ title: 'saved' })
      await dispatch({ key: 'prefs.v1', oldValue: '[]', newValue: 'null' } as StorageEvent)
      expect(state.value).toEqual({ title: 'saved' })
      await dispatch({ key: 'prefs.v1', oldValue: 'null', newValue: '{"title":"remote"}' } as StorageEvent)
      expect(state.value).toEqual({ title: 'remote' })
    } finally {
      scope.stop()
    }
  })

  it('ignores corrupt remote JSON without cancelling pending edits', async () => {
    vi.useFakeTimers()
    const storage = installMemoryStorage({ 'state.v1': '{"title":"saved"}' })
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener), removeEventListener: vi.fn() })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', { title: '' }))!
    state.value.title = 'local edit'
    await listeners.get('storage')!({ key: 'state.v1', oldValue: '{"title":"saved"}', newValue: '{broken' } as StorageEvent)
    expect(state.value.title).toBe('local edit')
    await vi.advanceTimersByTimeAsync(180)
    expect(storage.get('state.v1')).toBe('{"title":"local edit"}')
    scope.stop()
  })

  it('retries a failed write on pagehide without creating a retry loop', async () => {
    vi.useFakeTimers()
    const values = new Map<string, string>()
    let denied = true
    const setItem = vi.fn((key: string, value: string) => {
      if (denied) throw new Error('quota')
      values.set(key, value)
    })
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem })
    const listeners = new Map<string, () => void>()
    vi.stubGlobal('window', { addEventListener: (type: string, listener: () => void) => listeners.set(type, listener), removeEventListener: vi.fn() })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', { title: '' }))!
    state.value.title = 'recover me'
    await vi.advanceTimersByTimeAsync(180)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(state.value.title).toBe('recover me')
    expect(vi.getTimerCount()).toBe(0)
    denied = false
    listeners.get('pagehide')!()
    expect(values.get('state.v1')).toBe('{"title":"recover me"}')
    scope.stop()
    expect(setItem).toHaveBeenCalledTimes(2)
  })

  it('does not retry a failed stale write after a valid remote update', async () => {
    vi.useFakeTimers()
    const setItem = vi.fn(() => { throw new Error('quota') })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem })
    const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
    vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener), removeEventListener: vi.fn() })
    const scope = effectScope()
    const state = scope.run(() => useStoredState('state.v1', 'default', undefined, { mergeConcurrentChanges: false }))!
    state.value = 'local'
    await vi.advanceTimersByTimeAsync(180)
    await listeners.get('storage')!({ key: 'state.v1', oldValue: null, newValue: '"remote"' } as StorageEvent)
    scope.stop()
    expect(state.value).toBe('remote')
    expect(setItem).toHaveBeenCalledTimes(1)
  })
})

it('does not echo a timer scheduled while a remote merge is resolving', async () => {
  vi.useFakeTimers()
  const previous = '{"first":"before","second":"before"}'
  const external = '{"first":"remote","second":"before"}'
  const storage = installMemoryStorage({ 'state.v1': previous })
  const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
  vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener), removeEventListener: vi.fn() })
  const scope = effectScope()
  try {
    const state = scope.run(() => useStoredState('state.v1', { first: 'before', second: 'before' }))!
    state.value.first = 'local'
    storage.set('state.v1', external)
    const pending = listeners.get('storage')!({ key: 'state.v1', oldValue: previous, newValue: external } as StorageEvent)
    state.value.first = 'remote'
    await pending
    expect(state.value).toEqual(JSON.parse(external))
    expect(vi.getTimerCount()).toBe(0)
  } finally { scope.stop() }
})

it('honors an explicit remote key deletion without resurrecting pending local edits', async () => {
  vi.useFakeTimers()
  const oldValue = '{"first":"saved","second":"saved"}'
  const values = installMemoryStorage({ 'state.v1': oldValue })
  const listeners = new Map<string, (event: StorageEvent) => void | Promise<void>>()
  vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: StorageEvent) => void) => listeners.set(type, listener), removeEventListener: vi.fn() })
  const scope = effectScope()
  try {
    const fallback = { first: '', second: '' }
    const state = scope.run(() => useStoredState('state.v1', fallback))!
    state.value.first = 'unsaved'
    values.delete('state.v1')
    await listeners.get('storage')!({ key: 'state.v1', oldValue, newValue: null } as StorageEvent)
    await vi.advanceTimersByTimeAsync(180)
    expect(state.value).toEqual(fallback)
    expect(values.has('state.v1')).toBe(false)
  } finally { scope.stop() }
})

it('flushes guarded edits immediately, reports failures and allows a retry',()=>{
 vi.useFakeTimers()
 const values=new Map<string,string>()
 let fail=true
 const write=vi.fn((key:string,value:string)=>{if(fail)throw new Error('quota');values.set(key,value)})
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:write})
 const scope=effectScope()
 try{
  const value=scope.run(()=>useStoredState('guarded.v1',0))!
  value.value=1
  expect(flushStoredState(value)).toBe(false)
  expect(values.has('guarded.v1')).toBe(false)
  fail=false
  expect(flushStoredState(value)).toBe(true)
  expect(values.get('guarded.v1')).toBe('1')
  expect(flushStoredState(value)).toBe(true)
  expect(write).toHaveBeenCalledTimes(2)
 }finally{scope.stop()}
})

describe('concurrent merge protection', () => {
  function installWindowEvents() {
    const listeners = new Map<string, Set<(event: Event) => unknown>>()
    const documentListeners = new Map<string, Set<(event?: Event) => unknown>>()
    const document = {
      visibilityState: 'visible',
      addEventListener: (type: string, listener: (event?: Event) => unknown) => {
        const current = documentListeners.get(type) ?? new Set()
        current.add(listener)
        documentListeners.set(type, current)
      },
      removeEventListener: (type: string, listener: (event?: Event) => unknown) => documentListeners.get(type)?.delete(listener),
    }
    const window = {
      document,
      addEventListener: (type: string, listener: (event: Event) => unknown) => {
        const current = listeners.get(type) ?? new Set()
        current.add(listener)
        listeners.set(type, current)
      },
      removeEventListener: (type: string, listener: (event: Event) => unknown) => listeners.get(type)?.delete(listener),
      dispatchEvent: (event: Event) => {
        listeners.get(event.type)?.forEach(listener => { void listener(event) })
        return true
      },
    }
    vi.stubGlobal('window', window)
    return {
      dispatchStorage: async (event: StorageEvent) => {
        await Promise.all([...listeners.get('storage') ?? []].map(listener => listener(event)))
      },
      dispatchPagehide: () => listeners.get('pagehide')?.forEach(listener => { void listener(new Event('pagehide')) }),
      dispatchVisibility: () => documentListeners.get('visibilitychange')?.forEach(listener => { void listener(new Event('visibilitychange')) }),
      addWindowListener: (type: string, listener: (event: Event) => unknown) => window.addEventListener(type, listener),
    }
  }

  it('protects a key when the merge module fails and leaves other keys writable', async () => {
    vi.useFakeTimers()
    const previous = JSON.stringify({ first: 'before' })
    const external = JSON.stringify({ first: 'remote' })
    const values = new Map([
      ['state.v1', previous],
      ['other.v1', '"before"'],
    ])
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const events = installWindowEvents()
    const errors: Event[] = []
    events.addWindowListener(storageWriteErrorEvent, event => errors.push(event))
    const scope = effectScope()
    try {
      const failingLoader = vi.fn(async () => { throw new Error('merge chunk unavailable') })
      const state = scope.run(() => useStoredState('state.v1', { first: 'before' }, undefined, { loadConcurrentState: failingLoader }))!
      const other = scope.run(() => useStoredState('other.v1', 'before', undefined, { mergeConcurrentChanges: false }))!
      state.value.first = 'local'
      other.value = 'other local'
      await nextTick()
      values.set('state.v1', external)

      await events.dispatchStorage({ key: 'state.v1', oldValue: previous, newValue: external } as StorageEvent)
      expect(state.value).toEqual({ first: 'local' })
      expect(values.get('state.v1')).toBe(external)
      expect(flushStoredState(state)).toBe(false)

      events.dispatchPagehide()
      events.dispatchVisibility()
      await vi.advanceTimersByTimeAsync(180)
      expect(setItem).toHaveBeenCalledTimes(1)
      expect(setItem).toHaveBeenCalledWith('other.v1', '"other local"')
      expect(errors.some(event => (event as CustomEvent).detail?.conflict === true)).toBe(true)

      // Explicit recovery clears only this key's guard. A later edit can save.
      discardStoredWrite(state)
      state.value.first = 'recovered'
      await vi.advanceTimersByTimeAsync(180)
      expect(values.get('state.v1')).toBe('{"first":"recovered"}')
    } finally {
      scope.stop()
    }
  })

  it('keeps edits during a pending merge out of storage until a reliable result arrives', async () => {
    vi.useFakeTimers()
    const previous = JSON.stringify({ first: 'before', second: 'before' })
    const external = JSON.stringify({ first: 'before', second: 'remote' })
    const values = new Map([['state.v1', previous]])
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const events = installWindowEvents()
    const scope = effectScope()
    try {
      const mergeModule = await import('./concurrentState')
      let resolveLoader!: (module: typeof mergeModule) => void
      const waitingPromise = new Promise<typeof mergeModule>(resolve => { resolveLoader = resolve })
      const waitingLoader = vi.fn(() => waitingPromise)
      const state = scope.run(() => useStoredState('state.v1', { first: 'before', second: 'before' }, undefined, { loadConcurrentState: waitingLoader }))!
      state.value.first = 'first local'
      await nextTick()
      values.set('state.v1', external)
      const pendingEvent = events.dispatchStorage({ key: 'state.v1', oldValue: previous, newValue: external } as StorageEvent)
      state.value.first = 'latest local'
      await nextTick()

      expect(flushStoredState(state)).toBe(false)
      events.dispatchPagehide()
      await vi.advanceTimersByTimeAsync(180)
      expect(setItem).not.toHaveBeenCalled()

      resolveLoader(mergeModule)
      await pendingEvent
      await vi.advanceTimersByTimeAsync(180)
      expect(state.value).toEqual({ first: 'latest local', second: 'remote' })
      expect(values.get('state.v1')).toBe(JSON.stringify(state.value))
      expect(setItem).toHaveBeenCalledTimes(1)
      expect(flushStoredState(state)).toBe(true)
    } finally {
      scope.stop()
    }
  })

  it('keeps a conflict guarded across deletion and baseline-free events', async () => {
    vi.useFakeTimers()
    const previous = JSON.stringify({ value: 'before' })
    const external = JSON.stringify({ value: 'remote' })
    const values = new Map([['state.v1', previous]])
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem,
      removeItem: (key: string) => { values.delete(key) },
    })
    const events = installWindowEvents()
    const scope = effectScope()
    try {
      const failingLoader = vi.fn(async () => { throw new Error('merge chunk unavailable') })
      const state = scope.run(() => useStoredState('state.v1', { value: 'before' }, undefined, { loadConcurrentState: failingLoader }))!
      state.value.value = 'local'
      await nextTick()
      values.set('state.v1', external)
      await events.dispatchStorage({ key: 'state.v1', oldValue: previous, newValue: external } as StorageEvent)

      values.delete('state.v1')
      await events.dispatchStorage({ key: 'state.v1', oldValue: external, newValue: null } as StorageEvent)
      await events.dispatchStorage({ key: 'state.v1', newValue: JSON.stringify({ value: 'without baseline' }) } as StorageEvent)
      expect(state.value).toEqual({ value: 'local' })
      expect(values.has('state.v1')).toBe(false)
      expect(flushStoredState(state)).toBe(false)
      expect(setItem).not.toHaveBeenCalled()
    } finally {
      scope.stop()
    }
  })

  it('resolves a prior conflict through a later reliable merge and clears the warning state', async () => {
    vi.useFakeTimers()
    const previous = JSON.stringify({ first: 'before', second: 'before' })
    const external = JSON.stringify({ first: 'remote', second: 'before' })
    const latest = JSON.stringify({ first: 'remote', second: 'latest' })
    const values = new Map([['state.v1', previous]])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    })
    const events = installWindowEvents()
    const successes: Event[] = []
    events.addWindowListener(storageWriteSuccessEvent, event => successes.push(event))
    const scope = effectScope()
    try {
      const mergeModule = await import('./concurrentState')
      let fail = true
      const throwingModule = {
        ...mergeModule,
        mergeConcurrentEdits: (() => { throw new Error('merge calculation failed') }) as typeof mergeModule.mergeConcurrentEdits,
      }
      const loader = vi.fn(async () => {
        return fail ? throwingModule : mergeModule
      })
      const state = scope.run(() => useStoredState('state.v1', { first: 'before', second: 'before' }, undefined, { loadConcurrentState: loader }))!
      state.value.first = 'local'
      await nextTick()
      values.set('state.v1', external)
      await events.dispatchStorage({ key: 'state.v1', oldValue: previous, newValue: external } as StorageEvent)
      expect(flushStoredState(state)).toBe(false)

      fail = false
      values.set('state.v1', latest)
      await events.dispatchStorage({ key: 'state.v1', oldValue: external, newValue: latest } as StorageEvent)
      // The merged local edit is still only in memory until the recovery write.
      expect(successes).toHaveLength(0)
      expect(values.get('state.v1')).toBe(latest)
      await vi.advanceTimersByTimeAsync(180)
      expect(state.value).toEqual({ first: 'local', second: 'latest' })
      expect(values.get('state.v1')).toBe(JSON.stringify(state.value))
      expect(successes.length).toBeGreaterThan(0)
      expect(flushStoredState(state)).toBe(true)

      state.value.second = 'after recovery'
      await vi.advanceTimersByTimeAsync(180)
      expect(values.get('state.v1')).toBe(JSON.stringify(state.value))
    } finally {
      scope.stop()
    }
  })
})
