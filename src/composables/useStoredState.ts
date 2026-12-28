import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { localStorageAdapter, type StorageAdapter } from '../data/storageAdapter'
import { sanitizeStoredValue } from '../data/sanitize'

export const storageWriteErrorEvent = 'inftab:storage-write-error'
export const storageWriteSuccessEvent = 'inftab:storage-write-success'
const flushers = new WeakMap<object, () => boolean>()
// Guard multi-key operations against writes whose storage event has not arrived yet.
// Compare the accepted bytes, since normalizing a v1 record can change its JSON.
const baselines = new WeakMap<object, string | null>()
export function matchesStoredBaseline(cell: object, raw: string | null) {
  return baselines.get(cell) === raw
}
const discarders = new WeakMap<object, () => void>()
/** Only used after explicit recovery has replaced the persisted value, before reload. */
export function discardStoredWrite(ref:object){discarders.get(ref)?.()}
/** For guarded multi-record operations only; normal editing keeps debounce. */
export function flushStoredState(ref: object): boolean {
  return flushers.get(ref)?.() ?? false
}

export interface StoredStateOptions<T = unknown> {
  storageAdapter?: StorageAdapter
  /** Injected by focused tests so merge failures can be exercised without network or chunk faults. */
  loadConcurrentState?: () => Promise<typeof import('./concurrentState')>
  /** Report whether the initial value came from storage, the fallback, or a failed read. */
  onInitialRead?: (status: StoredStateReadStatus) => void
  /** Reject an externally supplied value before normalization can turn it into a fallback. */
  validateExternalValue?: (value: unknown) => boolean
  /** Keep the incoming value intact for state where external changes should always win. */
  mergeConcurrentChanges?: boolean
  /** Resolve domain-specific conflicts after the standard concurrent edit merge. */
  resolveConcurrentChanges?: (
    current: T,
    previous: T,
    external: T,
    mergeDefault: (current: T, previous: T, external: T) => T,
    mergeWorkspace: typeof import('../data/workspaceOwnership').mergeHomeWorkspaceChanges,
  ) => T
  /** Use a clean default when another tab clears the entire local storage area. */
  clearFallback?: T
}

export type StoredStateReadStatus = 'missing' | 'valid' | 'corrupt' | 'unavailable'

let concurrentStateModule: Promise<typeof import('./concurrentState')> | undefined

function loadConcurrentState() {
  concurrentStateModule ??= import('./concurrentState').catch((error: unknown) => {
    concurrentStateModule = undefined
    throw error
  })
  return concurrentStateModule
}

export function useStoredState<T>(
  key: string,
  fallback: T,
  normalize: (value: unknown) => T = (value) => sanitizeStoredValue(value, fallback),
  options: StoredStateOptions<T> = {},
): Ref<T> {
  const adapter = options.storageAdapter ?? localStorageAdapter
  let initial = structuredClone(fallback)
  let initialReadStatus: StoredStateReadStatus = 'missing'
  let saved: string | null = null
  try {
    saved = adapter.read(key)
  } catch {
    initialReadStatus = 'unavailable'
  }
  if (initialReadStatus !== 'unavailable') {
    if (saved === null) {
      initialReadStatus = 'missing'
    } else {
      try {
        initial = normalize(JSON.parse(saved))
        initialReadStatus = 'valid'
      } catch {
        // Keep corrupt storage bytes in memory until an explicit edit succeeds.
        initialReadStatus = 'corrupt'
      }
    }
  }
  options.onInitialRead?.(initialReadStatus)

  const value = ref(initial) as Ref<T>
  if (initialReadStatus === 'valid' || initialReadStatus === 'missing') baselines.set(value, saved)
  const targetWindow = typeof window === 'undefined' ? undefined : window
  const targetDocument = targetWindow?.document
  const parseExternalValue = (serialized: string) => {
    const raw = JSON.parse(serialized)
    if (options.validateExternalValue && !options.validateExternalValue(raw)) throw new Error('invalid external value')
    return normalize(raw)
  }
  let targetStorage: Storage | undefined
  try { targetStorage = adapter.storageArea() } catch { targetStorage = undefined }
  let persistTimer: ReturnType<typeof setTimeout> | undefined
  let isProcessingStorageEvents = false
  let isDisposed = false
  let mergeInFlight = false
  let hasConcurrentConflict = false
  let conflictRecoveryPending = false
  let mergeSequence = 0
  const loadMergeState = options.loadConcurrentState || loadConcurrentState
  const pendingStorageEvents: Array<{
    event: StorageEvent
    resolve: () => void
    reject: (reason?: unknown) => void
  }> = []
  let ignoreNextPersistence = false
  let needsWrite = false
  function dispatchStorageWriteError(conflict = false) {
    targetWindow?.dispatchEvent?.(new CustomEvent(storageWriteErrorEvent, {
      detail: conflict ? { key, conflict: true } : { key },
    }))
  }
  function writeValue(next: T) {
    if (mergeInFlight || (hasConcurrentConflict && !conflictRecoveryPending)) {
      needsWrite = true
      return
    }
    try {
      const raw = JSON.stringify(next)
      adapter.write(key, raw)
      baselines.set(value, raw)
      needsWrite = false
      conflictRecoveryPending = false
      hasConcurrentConflict = false
      targetWindow?.dispatchEvent?.(new CustomEvent(storageWriteSuccessEvent, { detail: { key } }))
    } catch {
      needsWrite = true
      if (conflictRecoveryPending) {
        conflictRecoveryPending = false
        dispatchStorageWriteError(true)
      } else {
        dispatchStorageWriteError()
      }
    }
  }
  function flushPendingWrite() {
    if (persistTimer !== undefined) clearTimeout(persistTimer)
    persistTimer = undefined
    if (mergeInFlight || (hasConcurrentConflict && !conflictRecoveryPending)) {
      needsWrite = true
      return false
    }
    if (needsWrite) writeValue(value.value)
    return !needsWrite && !mergeInFlight && !hasConcurrentConflict
  }
  flushers.set(value, flushPendingWrite)
  discarders.set(value, () => {
    mergeSequence += 1
    mergeInFlight = false
    hasConcurrentConflict = false
    conflictRecoveryPending = false
    clearTimeout(persistTimer)
    persistTimer = undefined
    needsWrite = false
  })
  function reportConcurrentConflict() {
    if (hasConcurrentConflict) return
    hasConcurrentConflict = true
    conflictRecoveryPending = false
    needsWrite = true
    dispatchStorageWriteError(true)
  }
  function resolveConcurrentConflict(requiresPersistence = false) {
    if (!hasConcurrentConflict && !conflictRecoveryPending) return
    if (requiresPersistence) {
      // Keep the guard and warning until the merged value is actually saved.
      // The recovery write is the only write allowed through this state.
      conflictRecoveryPending = true
      return
    }
    hasConcurrentConflict = false
    conflictRecoveryPending = false
    targetWindow?.dispatchEvent?.(new CustomEvent(storageWriteSuccessEvent, { detail: { key } }))
  }
  function scheduleWrite() {
    needsWrite = true
    if (mergeInFlight || (hasConcurrentConflict && !conflictRecoveryPending)) return
    if (isDisposed) {
      // A storage event already accepted before disposal can still be merging
      // concurrent edits. Persist it now instead of creating a timer whose
      // owner has already been torn down.
      writeValue(value.value)
      return
    }
    if (persistTimer !== undefined) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = undefined
      writeValue(value.value)
    }, 180)
  }
  const handleVisibilityChange = () => {
    if (targetDocument?.visibilityState === 'hidden') flushPendingWrite()
  }
  watch(value, () => {
    if (ignoreNextPersistence) return
    scheduleWrite()
    if (options.mergeConcurrentChanges !== false) void loadMergeState().catch(() => undefined)
  }, { deep: true, flush: 'sync' })

  const handleStorage = async (event: StorageEvent) => {
    if (event.storageArea && event.storageArea !== targetStorage) return
    if (event.key !== key && event.key !== null) return
    let externalValue: T
    try {
      externalValue = event.key === null
        ? normalize(structuredClone(options.clearFallback ?? fallback))
        : event.newValue === null
          ? structuredClone(fallback)
          : parseExternalValue(event.newValue)
    } catch {
      // A corrupt remote payload must not reset a valid in-memory state or
      // cancel a pending local edit. Explicit removal/clear is handled above.
      return
    }
    if (hasConcurrentConflict && (event.key === null || event.newValue === null)) {
      // A deletion has no merge result that can preserve both sides. Keep the
      // local edit and the conflict marker until a reliable update or explicit
      // recovery gives us a common baseline.
      return
    }
    if (hasConcurrentConflict && event.key === key && event.newValue !== null
      && typeof event.oldValue !== 'string' && event.oldValue !== null) {
      // A conflict cannot be cleared by an update that carries no baseline.
      return
    }
    if (persistTimer !== undefined) clearTimeout(persistTimer)
    persistTimer = undefined
    let nextValue = externalValue
    let persistMergedValue = false
    if (options.mergeConcurrentChanges !== false && event.key === key && event.newValue !== null
      && (typeof event.oldValue === 'string' || event.oldValue === null)) {
      let previousValue: T
      let hasPreviousValue = false
      try {
        if (event.oldValue === null) {
          previousValue = structuredClone(fallback)
        } else {
          previousValue = parseExternalValue(event.oldValue)
        }
        hasPreviousValue = true
      } catch {
        // Without a usable baseline, do not discard a pending local edit.
        if (needsWrite || hasConcurrentConflict) {
          reportConcurrentConflict()
          return
        }
      }
      if (hasPreviousValue && JSON.stringify(value.value) !== JSON.stringify(previousValue!)) {
        mergeInFlight = true
        needsWrite = true
        const currentMergeSequence = ++mergeSequence
        try {
          const { mergeConcurrentEdits, valuesEqual, mergeHomeWorkspaceChanges } = await loadMergeState()
          if (currentMergeSequence !== mergeSequence) return
          const mergeDefault = (current: T, previous: T, external: T) =>
            mergeConcurrentEdits(current, previous, external, normalize)
          nextValue = options.resolveConcurrentChanges
            ? options.resolveConcurrentChanges(value.value, previousValue!, externalValue, mergeDefault, mergeHomeWorkspaceChanges)
            : mergeDefault(value.value, previousValue!, externalValue)
          persistMergedValue = !valuesEqual(nextValue, externalValue)
        } catch {
          // Keep this tab's edits if the optional merge chunk cannot be loaded.
          nextValue = value.value
          mergeInFlight = false
          reportConcurrentConflict()
          return
        }
      }
    }
    // Local edits can schedule another write while the merge chunk is loading.
    // The merged result below is authoritative; never leave that stale timer.
    clearTimeout(persistTimer)
    persistTimer = undefined
    needsWrite = false
    ignoreNextPersistence = true
    try {
      baselines.set(value, event.key === null ? null : event.newValue)
      value.value = nextValue
    } finally {
      ignoreNextPersistence = false
    }
    if (mergeInFlight) {
      mergeInFlight = false
      resolveConcurrentConflict(persistMergedValue)
    } else if (hasConcurrentConflict) {
      resolveConcurrentConflict()
    }
    if (persistMergedValue) scheduleWrite()
  }
  async function processStorageEvents() {
    if (isProcessingStorageEvents) return
    isProcessingStorageEvents = true
    try {
      while (pendingStorageEvents.length) {
        const pending = pendingStorageEvents.shift()!
        try {
          await handleStorage(pending.event)
          pending.resolve()
        } catch (error) {
          pending.reject(error)
        }
      }
    } finally {
      isProcessingStorageEvents = false
      if (pendingStorageEvents.length) void processStorageEvents()
    }
  }
  const queueStorageEvent = (event: StorageEvent) => new Promise<void>((resolve, reject) => {
    pendingStorageEvents.push({ event, resolve, reject })
    void processStorageEvents()
  })
  targetWindow?.addEventListener('storage', queueStorageEvent)
  targetWindow?.addEventListener('pagehide', flushPendingWrite)
  targetDocument?.addEventListener('visibilitychange', handleVisibilityChange)
  if (targetWindow && getCurrentScope()) onScopeDispose(() => {
    isDisposed = true
    baselines.delete(value)
    flushers.delete(value)
    discarders.delete(value)
    targetWindow.removeEventListener('storage', queueStorageEvent)
    targetWindow.removeEventListener('pagehide', flushPendingWrite)
    targetDocument?.removeEventListener('visibilitychange', handleVisibilityChange)
    // A scope can be disposed before Vue flushes the watcher or the debounce
    // timer fires. Persist the latest value synchronously so short-lived
    // owners (for example, future plugin panels) cannot silently lose edits.
    flushPendingWrite()
  })

  return value
}
