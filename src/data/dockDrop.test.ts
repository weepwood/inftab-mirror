import { describe, expect, it } from 'vitest'
import { applyDockDrop, dockDragMime, readDockDragId, setDockDragData } from './dockDrop'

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
