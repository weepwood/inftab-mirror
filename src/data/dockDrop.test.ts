// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { applyDockDrop, dockDragMime, dockRelease, readDockDragId, setDockDragData, unpinDockItem } from './dockDrop'

describe('applyDockDrop', () => {
  it.each([
    ['pins a new entry before a target', ['target'], 'new', 'target', ['new', 'target'], 'pinned'],
    ['appends a new entry on blank space', ['target'], 'new', undefined, ['target', 'new'], 'pinned'],
    ['reorders a docked entry before a target', ['target', 'source', 'other'], 'source', 'target', ['source', 'target', 'other'], 'reordered'],
    ['moves a docked entry to the end on blank space', ['target', 'source', 'other'], 'source', undefined, ['target', 'other', 'source'], 'reordered'],
    ['keeps a docked entry in place when dropped on itself', ['target', 'source', 'other'], 'source', 'source', ['target', 'source', 'other'], 'unchanged'],
    ['rejects a new entry when the Dock is full', [ ...Array.from({ length: 24 }, (_, index) => `dock-${index}`) ], 'new', 'dock-0', [ ...Array.from({ length: 24 }, (_, index) => `dock-${index}`) ], 'capacity'],
    ['reorders an existing entry when the Dock is full', [ 'dock-0', 'dock-1', 'source', ...Array.from({ length: 21 }, (_, index) => `dock-${index + 2}`) ], 'source', 'dock-0', [ 'source', 'dock-0', 'dock-1', ...Array.from({ length: 21 }, (_, index) => `dock-${index + 2}`) ], 'reordered'],
  ] as const)('%s', (_name, current, source, target, expected, status) => {
    const result = applyDockDrop(current, source, target)
    expect(result.dockItemIds).toEqual(expected)
    expect(result.status).toBe(status)
  })

  it('removes once at capacity, never appends on repeated release and frees exactly one slot', () => {
    const full = Array.from({ length: 24 }, (_, index) => 'pin-' + index)
    expect(applyDockDrop(full, 'absent', unpinDockItem)).toEqual({ status: 'unchanged', dockItemIds: full })
    const first = applyDockDrop(full, 'pin-1', unpinDockItem)
    expect(first).toEqual({ status: 'removed', dockItemIds: ['pin-0', ...full.slice(2)] })
    expect(applyDockDrop(first.dockItemIds, 'pin-1', unpinDockItem)).toEqual({ ...first, status: 'unchanged' })
    const restored = applyDockDrop(first.dockItemIds, 'pin-1', 'pin-2')
    expect(restored).toEqual({ status: 'pinned', dockItemIds: full })
    expect(applyDockDrop(restored.dockItemIds, 'extra').status).toBe('capacity')
  })
})

it('distinguishes cancellation, invalid targets and the bare desktop, including system ID collisions', () => {
  const shell = document.createElement('div')
  shell.className = 'mac-shell'
  shell.innerHTML = '<button data-system="desktop:finder"></button><button data-system="launchpad"></button><button data-window="1"></button><button data-dock-item-id="finder"></button><div class="desktop-surface"><div class="desktop-canvas"><button class="desktop-icon"></button></div></div>'
  document.body.append(shell)
  try {
    const canvas = shell.querySelector('.desktop-canvas')!
    const pin = shell.querySelector<HTMLElement>('[data-dock-item-id]')!
    expect(dockRelease(undefined, canvas)).toBe('cancelled')
    expect(dockRelease(pin, null)).toBe('cancelled')
    for (const source of shell.querySelectorAll<HTMLElement>('[data-system],[data-window]')) {
      expect(dockRelease(source, canvas)).toBe('invalid')
    }
    expect(dockRelease(pin, canvas.firstElementChild)).toBe('invalid')
    expect(dockRelease(pin, document.body)).toBe('invalid')
    expect(dockRelease(pin, canvas)).toBe('remove')
    expect(dockRelease(pin, canvas.parentElement)).toBe('remove')
    shell.setAttribute('inert', '')
    expect(dockRelease(pin, canvas)).toBe('invalid')
    shell.removeAttribute('inert')
    pin.remove()
    expect(dockRelease(pin, canvas)).toBe('invalid')
  } finally {
    shell.remove()
  }
})

it('round-trips the shared native drag payload and accepts Finder multi-selection fallback', () => {
  const values = new Map<string, string>()
  const transfer = {
    setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? '',
  } as unknown as DataTransfer
  setDockDragData(transfer, 'weather')
  expect(values.get(dockDragMime)).toBe('weather')
  expect(readDockDragId(transfer)).toBe('weather')
  values.delete(dockDragMime)
  values.set('application/x-inftab-shortcuts', JSON.stringify(['countdowns', 'weather']))
  expect(readDockDragId(transfer)).toBe('countdowns')
})
