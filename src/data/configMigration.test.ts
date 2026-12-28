import { expect, it } from 'vitest'
import { defaultPreferences } from './defaults'
import { sanitizeThemePresets } from './customTheme'
import { defaultCustomTheme, validThemePresets } from './themeEditorData'
import { parseWorkspaceBackup } from './backup'
import { planConfigMigration } from './configMigration'
import type { Preferences } from '../types'

function snapshot(title: string, changes: Partial<Preferences> = {}, missing: (keyof Preferences)[] = []) {
  const preferences = { ...defaultPreferences, ...changes }
  for (const key of missing) delete preferences[key]
  return parseWorkspaceBackup({format:'inftab-workspace',version:1,exportedAt:'',preferences,shortcuts:[{id:title,title,url:'https://example.com/',color:'#abc',mark:'A'}],folders:[],launcherOrder:[title],todos:[{id:title,title,done:false}],notes:[],activeNoteId:'',weatherCity:'上海'})
}
it('validates unique theme preset ids and names and caps the library', () => {
  const first = {id:'a',name:' Blue ',theme:defaultCustomTheme}
  expect(sanitizeThemePresets([first,{...first,id:'b',name:'blue'}])).toEqual([{...first,name:'Blue'}])
  expect(validThemePresets([first,{...first,id:'b',name:'blue'}])).toBe(false)
  expect(validThemePresets(Array.from({length:21},(_,i)=>({...first,id:String(i),name:String(i)})))).toBe(false)
})
it('migrates only selected settings, retaining local private data and legacy optional themes', () => {
  const current = snapshot('local'), source = snapshot('remote')
  current.preferences.customTheme = defaultCustomTheme
  source.preferences.columns = 3
  source.preferences.themePalette = 'sand'
  const next = planConfigMigration(current,source,['appearance','layout'])
  expect(next.preferences.columns).toBe(3)
  expect(next.preferences.themePalette).toBe('sand')
  expect(next.preferences.customTheme).toEqual(defaultCustomTheme)
  expect(next.shortcuts).toEqual(current.shortcuts)
  expect(next.todos).toEqual(current.todos)
  expect(current.preferences.themePalette).toBe(defaultPreferences.themePalette)
})
it('replaces entry group together with workspace ownership and keeps private data', () => {
  const current = snapshot('local'), source = snapshot('remote')
  const next = planConfigMigration(current,source,['entries'])
  expect(next.shortcuts.map(item=>item.id)).toEqual(['remote'])
  expect(next.homeWorkspaces?.[0]?.itemIds).toContain('remote')
  expect(next.homeWorkspaces?.[0]?.itemIds).not.toContain('local')
  expect(next.todos).toEqual(current.todos)
  expect(()=>planConfigMigration(current,source,[])).toThrow()
})

it('migrates explicit Dock auto-hide values and retains target value for omitted or unselected entries', () => {
  expect(planConfigMigration(snapshot('local', { dockAutoHide: false }), snapshot('remote', { dockAutoHide: true }), ['entries']).preferences.dockAutoHide).toBe(true)
  expect(planConfigMigration(snapshot('local', { dockAutoHide: true }), snapshot('remote', { dockAutoHide: false }), ['entries']).preferences.dockAutoHide).toBe(false)
  expect(planConfigMigration(snapshot('local', { dockAutoHide: true }), snapshot('remote', { dockAutoHide: false }, ['dockAutoHide']), ['entries']).preferences.dockAutoHide).toBe(true)
  expect(planConfigMigration(snapshot('local', { dockAutoHide: false }), snapshot('remote', { dockAutoHide: true }), ['layout']).preferences.dockAutoHide).toBe(false)
})

it('migrates the desktop clock and the menu bar clock in separate groups', () => {
  const local = snapshot('local', { showClock: false })
  const source = snapshot('source', {
    showClock: true, homeWidgetIds: ['clock-summary'],
    homeWidgetSizes: { ...defaultPreferences.homeWidgetSizes, 'clock-summary': 'wide' },
  })
  expect(planConfigMigration(local, source, ['widgets']).preferences).toMatchObject({
    showClock: false, homeWidgetIds: ['clock-summary'], homeWidgetSizes: { 'clock-summary': 'wide' },
  })
  expect(planConfigMigration(local, source, ['layout']).preferences).toMatchObject({
    showClock: true, homeWidgetIds: [], homeWidgetSizes: { 'clock-summary': 'standard' },
  })
})

it('keeps unselected layout, theme, notes and todos while entry migration survives backup refresh', () => {
  const current = snapshot('local', { dockAutoHide: true, columns: 4, themePalette: 'indigo' })
  const source = snapshot('remote', { dockAutoHide: false, columns: 9, themePalette: 'sand' })
  current.notes = [{ id: 'local-note', title: 'Local note', body: 'Keep', updatedAt: 1 }]
  source.notes = [{ id: 'remote-note', title: 'Remote note', body: 'Replace only entries', updatedAt: 2 }]
  const next = planConfigMigration(current, source, ['entries'])
  expect(next.preferences.dockAutoHide).toBe(false)
  expect(next.preferences.columns).toBe(4)
  expect(next.preferences.themePalette).toBe('indigo')
  expect(next.todos).toEqual(current.todos)
  expect(next.notes).toEqual(current.notes)
  expect(parseWorkspaceBackup(JSON.parse(JSON.stringify(next))).preferences.dockAutoHide).toBe(false)
})
