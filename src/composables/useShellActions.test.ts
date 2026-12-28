import { computed, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { defaultPreferences } from '../data/defaults'
import type { Preferences } from '../types'
import { useShellActions } from './useShellActions'

function setup(dockItemIds: string[] = []) {
  const preferences = ref({ ...defaultPreferences, dockItemIds })
  const updatePreferences = vi.fn((patch: Partial<Preferences>) => {
    preferences.value = { ...preferences.value, ...patch }
  })
  const reorderLauncherItems = vi.fn()
  const setVisibleLauncherOrder = vi.fn()
  const source = { preferences, updatePreferences, reorderLauncherItems, setVisibleLauncherOrder }
  const visible = ref(['a', 'b', 'c'])
  const items = computed(() => visible.value.map(id => ({ id, title: id, color: '#abc', mark: id })))
  return { ...source, visible, ...useShellActions(source, items) }
}

describe('useShellActions Dock', () => {
  const fullDock = Array.from({ length: 24 }, (_, index) => 'dock-' + index)

  it('appends a pin and removes an existing pin using the latest preference', () => {
    const { toggleDockItem, updatePreferences, preferences } = setup(['a', 'b'])
    toggleDockItem('c')
    expect(updatePreferences).toHaveBeenCalledWith({ dockItemIds: ['a', 'b', 'c'] })
    toggleDockItem('b')
    expect(preferences.value.dockItemIds).toEqual(['a', 'c'])
    expect(updatePreferences).toHaveBeenCalledTimes(2)
  })

  it('allows the 24th pin, rejects further pins without writing and still permits removal', () => {
    const { toggleDockItem, dockLauncherItem, updatePreferences, preferences } = setup(fullDock.slice(0, -1))
    toggleDockItem('dock-23')
    expect(preferences.value.dockItemIds).toEqual(fullDock)
    updatePreferences.mockClear()
    toggleDockItem('extra')
    expect(dockLauncherItem('extra', 'dock-0')).toEqual({ status: 'capacity', dockItemIds: fullDock })
    expect(updatePreferences).not.toHaveBeenCalled()
    toggleDockItem('dock-0')
    expect(updatePreferences).toHaveBeenCalledWith({ dockItemIds: fullDock.slice(1) })
  })

  it('persists the exact drop order before and after a target', () => {
    const { dockLauncherItem, updatePreferences } = setup(['a', 'c'])
    expect(dockLauncherItem('b', 'c')).toEqual({ status: 'pinned', dockItemIds: ['a', 'b', 'c'] })
    expect(updatePreferences).toHaveBeenCalledWith({ dockItemIds: ['a', 'b', 'c'] })
    expect(dockLauncherItem('a', 'b', true)).toEqual({ status: 'reordered', dockItemIds: ['b', 'a', 'c'] })
    expect(updatePreferences).toHaveBeenLastCalledWith({ dockItemIds: ['b', 'a', 'c'] })
  })

  it('reorders existing pins even when full and skips same-item and same-position drops', () => {
    const { dockLauncherItem, updatePreferences } = setup([...fullDock])
    const order = ['dock-1', 'dock-0', ...fullDock.slice(2)]
    expect(dockLauncherItem('dock-1', 'dock-0')).toEqual({ status: 'reordered', dockItemIds: order })
    expect(updatePreferences).toHaveBeenCalledWith({ dockItemIds: order })
    expect(dockLauncherItem('dock-1', 'dock-1')).toEqual({ status: 'unchanged', dockItemIds: order })
    expect(dockLauncherItem('dock-1', 'dock-0')).toEqual({ status: 'unchanged', dockItemIds: order })
    expect(updatePreferences).toHaveBeenCalledTimes(1)
  })
})

describe('useShellActions ordering', () => {
  it('passes only the current visible IDs to drag and keyboard ordering', () => {
    const { visible, reorderItems, moveLauncherItemByKeyboard, reorderLauncherItems, setVisibleLauncherOrder } = setup()
    reorderItems('c', 'a')
    expect(reorderLauncherItems).toHaveBeenCalledWith('c', 'a', ['a', 'b', 'c'])
    visible.value = ['c', 'a']
    reorderItems('a', 'c')
    expect(reorderLauncherItems).toHaveBeenLastCalledWith('a', 'c', ['c', 'a'])
    expect(setVisibleLauncherOrder).not.toHaveBeenCalled()
    moveLauncherItemByKeyboard('a', -1)
    expect(setVisibleLauncherOrder).toHaveBeenCalledWith(['a', 'c'])
    expect(visible.value).toEqual(['c', 'a'])
  })

  it('moves a single step in either direction and ignores missing IDs and out-of-range steps', () => {
    const { moveLauncherItemByKeyboard: move, setVisibleLauncherOrder } = setup()
    move('a', -1)
    move('c', 1)
    move('missing', 1)
    expect(setVisibleLauncherOrder).not.toHaveBeenCalled()
    move('b', 1)
    move('b', -1)
    expect(setVisibleLauncherOrder).toHaveBeenNthCalledWith(1, ['a', 'c', 'b'])
    expect(setVisibleLauncherOrder).toHaveBeenNthCalledWith(2, ['b', 'a', 'c'])
  })
})
