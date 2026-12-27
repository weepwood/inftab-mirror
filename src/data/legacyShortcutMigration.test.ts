import { describe, expect, it } from 'vitest'
import { migrateLegacyShortcuts } from './legacyShortcutMigration'
import type { Shortcut } from '../types'

describe('migrateLegacyShortcuts', () => {
  it('returns the original array and records when no legacy values are present', () => {
    const shortcuts = [
      { id: 'custom', title: 'Custom', url: 'https://example.com/', color: '#abc', mark: 'C', icon: 'custom.png' },
      { id: 'jd', title: '自定义京东', url: 'https://shop.example/', color: '#abc', mark: 'J', icon: 'custom.png' },
    ]

    expect(migrateLegacyShortcuts(shortcuts)).toBe(shortcuts)
    expect(migrateLegacyShortcuts(shortcuts)[0]).toBe(shortcuts[0])
  })

  it('only replaces known legacy values and keeps unaffected records stable', () => {
    const shortcuts = [
      { id: 'fox', title: '狐猴', url: 'https://www.google.com/', color: '#06b8df', mark: '狐', icon: '24f02a8178e623d22dc563857bf32f8.png' },
      { id: 'custom', title: 'Custom', url: 'https://example.com/', color: '#abc', mark: 'C', icon: 'custom.png' },
    ]

    const migrated = migrateLegacyShortcuts(shortcuts)

    expect(migrated).not.toBe(shortcuts)
    expect(migrated[0]).not.toBe(shortcuts[0])
    expect(migrated[0]).toMatchObject({
      url: 'https://www.lemurbrowser.com/app/zh/',
      icon: '24f02a8178e6236d22dc563857bf32f8.png',
    })
    expect(migrated[1]).toBe(shortcuts[1])
    expect(migrated[1]).toMatchObject({ url: 'https://example.com/', icon: 'custom.png' })
  })

  it('fills omitted fields from the matching default while keeping custom fields', () => {
    const shortcuts = [{ id: 'jd', url: 'https://shop.example/' } as unknown as Shortcut]

    const migrated = migrateLegacyShortcuts(shortcuts)

    expect(migrated[0]).toMatchObject({
      id: 'jd',
      title: '京东商城',
      url: 'https://shop.example/',
      color: '#e9232e',
      mark: 'JD',
      icon: 'cee009549b352def723ba09d6da4b742.png',
    })
    expect(migrated).not.toBe(shortcuts)
  })
})
