// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import Spotlight from './Spotlight.vue'
import type { LauncherItem } from '../types'

const site = (id: string, title = 'Docs ' + id): LauncherItem => ({
  id, title, color: '#467d68', mark: 'D',
  shortcut: { id, title, url: 'https://' + id + '.example/', color: '#467d68', mark: 'D', tags: ['manual'] },
})
const folder = { id: 'folder', title: '搜索资料', mark: 'F', color: '#467d68', shortcutIds: ['remote'] }
const props = {
  items: [site('local'), site('remote'), { ...folder, folder }], folders: [folder],
  hiddenItemIds: [], activeWorkspaceId: 'default',
  workspaces: [{ id: 'default', name: '主页', itemIds: ['local'] }, { id: 'work', name: '搜索工作区', itemIds: ['remote', 'folder'] }],
  notes: [{ id: 'n', title: '笔记标题', body: '搜索 private text', updatedAt: 0 }],
  todos: [{ id: 't', title: '搜索待办', done: false }],
}
let wrapper: VueWrapper
function start(local = false) {
  wrapper = mount(Spotlight, { attachTo: document.body, props: { ...props, local } })
  return wrapper.get<HTMLInputElement>('input')
}

afterEach(() => {
  wrapper.unmount()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

it('previews only the selected local result without moving focus, fetching or exposing note bodies', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
  const input = start()
  const preview = () => wrapper.get('.spotlight-preview')
  await input.setValue('calculator')
  expect(preview().find('[data-action="calculator"]').exists()).toBe(true)
  expect(preview().attributes('aria-hidden')).toBe('true')
  expect(wrapper.find('[role=listbox] .spotlight-preview').exists()).toBe(false)

  await input.setValue('搜索资料')
  expect(preview().find('.mac-folder-icon').exists()).toBe(true)
  expect(preview().get('strong').text()).toBe('搜索资料')
  await input.trigger('keydown', { key: 'ArrowDown' })
  expect(preview().get('strong').text()).toBe('Docs remote')
  expect(preview().get('small').text()).toBe('搜索工作区 · 搜索资料')
  expect(preview().text()).toContain('https://remote.example/')
  expect(preview().find('a, img, iframe, button').exists()).toBe(false)
  await wrapper.get('[role=option]').trigger('pointermove', { pointerType: 'touch' })
  expect(preview().get('strong').text()).toBe('Docs remote')
  await wrapper.get('[role=option]').trigger('pointermove', { pointerType: 'mouse' })
  expect(preview().get('strong').text()).toBe('搜索资料')
  expect(document.activeElement).toBe(input.element)

  await input.setValue('private')
  expect(preview().get('strong').text()).toBe('笔记标题')
  expect(preview().text()).not.toContain('private')
  expect(wrapper.text()).not.toContain('private text')
  await input.trigger('keydown', { key: 'ArrowDown' })
  expect(wrapper.find('.spotlight-preview').exists()).toBe(false)
  expect(wrapper.emitted('search')).toBeUndefined()
  expect(fetch).not.toHaveBeenCalled()
})

it('groups matching applications, folders, workspaces, notes, tasks, commands and explicit web search once', async () => {
  const input = start()
  expect(document.activeElement).toBe(input.element)
  for (const text of ['Docs', '搜索工作区', '笔记标题', '搜索待办', '搜索资料']) expect(wrapper.text()).not.toContain(text)
  await input.setValue('搜索')
  expect(wrapper.findAll('.spotlight-group').map(group => group.text())).toEqual(['应用', '文件夹', '工作区', '笔记', '待办', '命令', '网页搜索'])
  expect(wrapper.text()).not.toContain('private text')
  await input.setValue('private text')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('run')).toEqual([['record:note:n']])
  expect(sessionStorage.length).toBe(0)
})

it('filters by category, keeps the query and resets the combobox selection without submitting to the web', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
  const input = start()
  const categories = wrapper.get('[aria-label=搜索分类]').findAll('button')
  const select = async (label: string) => {
    const button = categories.find(item => item.text() === label)!
    button.element.focus()
    await button.trigger('click')
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(input.element)
    expect(input.element.value).toBe('搜索')
    expect(input.attributes('aria-activedescendant')).toBe(wrapper.get('[aria-selected=true]').attributes('id'))
  }
  expect(categories.map(item => item.text())).toEqual(['全部', '应用', '文件夹', '工作区', '笔记', '待办', '命令'])
  await input.setValue('搜索')
  await input.trigger('keydown', { key: 'ArrowUp' })
  for (const label of ['文件夹', '笔记', '待办', '应用', '工作区', '命令']) {
    await select(label)
    expect(wrapper.findAll('.spotlight-group').map(item => item.text())).toEqual([label])
    expect(wrapper.find('[data-system=search]').exists()).toBe(false)
    expect(wrapper.get('[aria-selected=true]').attributes('id')).toBe('result-0')
    expect(wrapper.findAll('.spotlight-top')).toHaveLength(1)
    expect(wrapper.get('.spotlight-top').attributes('aria-selected')).toBe('true')
  }
  await select('全部')
  expect(wrapper.find('[data-system=search]').exists()).toBe(true)
  await select('笔记')
  await input.setValue('totally-unmatched-text')
  expect(input.attributes('aria-activedescendant')).toBeUndefined()
  expect(wrapper.find('.spotlight-preview').exists()).toBe(false)
  expect(wrapper.get('[role=status]').text()).toContain('没有匹配')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('search')).toBeUndefined()
  expect(wrapper.emitted('run')).toBeUndefined()
  expect(fetch).not.toHaveBeenCalled()
  await input.setValue('private')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('run')).toEqual([['record:note:n']])
})

it('applies categories before the record limit and keeps blank queries private', async () => {
  const input = start()
  const todos = wrapper.findAll('.spotlight-scopes button').find(item => item.text() === '待办')!
  await wrapper.setProps({
    notes: Array.from({ length: 45 }, (_, i) => ({ id: String(i), title: '搜索', body: '', updatedAt: 0 })),
  })
  await todos.trigger('click')
  expect(wrapper.find('[role=option]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('搜索待办')
  await input.setValue('搜索')
  expect(wrapper.findAll('[role=option]')).toHaveLength(1)
  expect(wrapper.get('[aria-selected=true]').text()).toContain('搜索待办')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('run')).toEqual([['record:todo:t']])
})

it('keeps recent actions in their own category and starts local search in the current Space', async () => {
  sessionStorage.setItem('inftab.spotlight-recent.v1', '["find"]')
  const input = start()
  await wrapper.findAll('.spotlight-scopes button').find(item => item.text() === '命令')!.trigger('click')
  expect(wrapper.get('[aria-selected=true]').text()).toContain('查找快捷入口')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.find('[aria-label=搜索分类]').exists()).toBe(false)
  expect(wrapper.get('[aria-label=查找范围] [aria-pressed=true]').text()).toBe('当前工作区')
  await input.setValue('Docs')
  expect(wrapper.findAll('[role=option]')).toHaveLength(1)
  expect(wrapper.get('[role=option]').text()).toContain('Docs local')
})

it('keeps keyboard selection on the combobox, wraps and only stores action identifiers', async () => {
  const input = start()
  await input.setValue('ＴＨＥＭＥ')
  expect(wrapper.findAll('[role=option]')).toHaveLength(4)
  await input.trigger('keydown', { key: 'ArrowUp' })
  expect(wrapper.get('[aria-selected=true]').text()).toContain('使用当前搜索引擎')
  await input.trigger('keydown', { key: 'ArrowDown' })
  await input.trigger('keydown', { key: 'ArrowDown' })
  expect(document.activeElement).toBe(input.element)
  expect(wrapper.get('[aria-selected=true]').text()).toContain('深色')
  expect(input.attributes('aria-activedescendant')).toBe(wrapper.get('[aria-selected=true]').attributes('id'))
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('run')).toEqual([['dark']])
  expect(sessionStorage.getItem('inftab.spotlight-recent.v1')).toBe('["dark"]')
  await input.trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('close')).toHaveLength(1)
})

it('does not silently submit unmatched private text or run an action during IME composition', async () => {
  const input = start()
  await input.setValue('totally-unmatched-text')
  await wrapper.get('[role=option]').trigger('pointermove', { pointerType: 'mouse' })
  expect(wrapper.find('.spotlight-top').exists()).toBe(false)
  expect(input.attributes('aria-activedescendant')).toBeUndefined()
  expect(wrapper.find('.spotlight-preview').exists()).toBe(false)
  await input.trigger('keydown', { key: 'Enter' })
  for (const key of ['ArrowDown', 'Enter', 'Escape']) await input.trigger('keydown', { key, isComposing: true })
  expect(wrapper.emitted('search')).toBeUndefined()
  expect(wrapper.emitted('run')).toBeUndefined()
  expect(wrapper.emitted('close')).toBeUndefined()
  await input.trigger('keydown', { key: 'ArrowDown' })
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('search')?.[0]?.[0]).toBe('totally-unmatched-text')
  expect(sessionStorage.length).toBe(0)
})

it('uses an indexed local match for folder context, tags and URL and respects hidden entries', async () => {
  const input = start()
  await input.setValue('资料 MANUAL remote.example')
  const match = wrapper.get('[aria-selected=true]')
  expect(match.text()).toContain('搜索工作区 · 搜索资料')
  await match.trigger('auxclick', { button: 1 })
  expect(wrapper.emitted('open')?.[0]).toMatchObject([{ workspaceId: 'work', item: { id: 'remote' } }, { button: 1 }])
  await wrapper.setProps({ hiddenItemIds: ['remote'] })
  expect(wrapper.text()).not.toContain('Docs remote')
  expect(wrapper.find('.spotlight-preview').exists()).toBe(false)
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('open')).toHaveLength(1)
  expect(wrapper.emitted('search')).toBeUndefined()
})

it('offers quick creation in scoped search and removes stale workspace results immediately', async () => {
  const input = start(true)
  expect(wrapper.findAll('[role=option]')).toHaveLength(0)
  expect(wrapper.find('.spotlight-preview').exists()).toBe(false)
  expect(wrapper.get('footer').text()).toContain('仅在本机查找')
  await wrapper.findAll('.spotlight-empty button')[0]!.trigger('click')
  await wrapper.findAll('.spotlight-empty button')[1]!.trigger('click')
  expect(wrapper.emitted('run')).toEqual([['add'], ['desktop:folder']])
  await input.setValue('Docs')
  expect(wrapper.findAll('[role=option]')).toHaveLength(1)
  expect(wrapper.get('.spotlight-preview strong').text()).toBe('Docs local')
  await wrapper.findAll('[aria-label=查找范围] button')[1]!.trigger('click')
  expect(wrapper.get('[role=status]').text()).toContain('2 项结果')
  const results = wrapper.findAll('[role=option]')
  await results[1]!.trigger('click', { ctrlKey: true })
  expect(wrapper.emitted('open')?.[0]).toMatchObject([{ workspaceId: 'work', item: { id: 'remote' } }, { ctrlKey: true }])
  await wrapper.setProps({ workspaces: [props.workspaces[0]!] })
  expect(wrapper.findAll('[role=option]')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('Docs remote')
})

it('enters scoped search from the command list and resets the visible batch for a new query', async () => {
  const input = start()
  const items = Array.from({ length: 26 }, (_, i) => site('entry-' + i))
  await wrapper.setProps({ items, workspaces: [{ id: 'default', name: '主页', itemIds: items.map(item => item.id) }] })
  await input.setValue('查找快捷入口')
  await input.trigger('keydown', { key: 'Enter' })
  expect(input.element.value).toBe('')
  await input.setValue('Docs')
  expect(wrapper.findAll('[role=option]')).toHaveLength(12)
  expect(wrapper.get('[role=status]').text()).toContain('26 项结果')
  await wrapper.get('.spotlight-more').trigger('click')
  expect(wrapper.findAll('[role=option]')).toHaveLength(24)
  await input.setValue('docs entry-')
  expect(wrapper.findAll('[role=option]')).toHaveLength(12)
  await input.setValue('not-found')
  expect(wrapper.get('.spotlight-empty').text()).toContain('没有匹配')
  expect(wrapper.find('.spotlight-more').exists()).toBe(false)
  expect(wrapper.emitted('open')).toBeUndefined()
})

it('prioritizes an exact folder or workspace above links that only match their location', async () => {
  const input = start()
  await input.setValue('搜索资料')
  expect(wrapper.get('[aria-selected=true]').text()).toContain('搜索资料')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('open')?.[0]?.[0]).toMatchObject({ item: { id: 'folder' } })
  await input.setValue('搜索工作区')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.emitted('run')).toEqual([['record:workspace:work']])
})

it('shows only the selected body hit as text, then drops it on changing selection, clearing or switching scopes', async () => {
  const input = start()
  const notes = ['A', 'B'].map(id => ({
    id, title: '计划 ' + id, updatedAt: 0,
    body: '首段隐私' + '前'.repeat(100) + 'Launch 中文 <img> ' + id + '后'.repeat(100) + '尾段隐私',
  }))
  await wrapper.setProps({ notes })
  await input.setValue('计划 ＬＡＵＮＣＨ 中文')
  const selected = () => wrapper.get('[aria-selected=true]')
  expect(wrapper.get('.spotlight-preview').text()).toContain('Launch 中文 <img> A')
  expect(selected().attributes('aria-description')).toContain('Launch 中文 <img> A')
  expect(wrapper.find('img').exists()).toBe(false)
  expect(wrapper.html()).not.toMatch(/首段隐私|尾段隐私/)
  expect(wrapper.text()).not.toContain('<img> B')
  await input.trigger('keydown', { key: 'PageDown', isComposing: true })
  expect(selected().attributes('aria-label')).toBe('计划 A')
  await input.trigger('keydown', { key: 'PageDown' })
  expect(wrapper.get('.spotlight-preview').text()).toContain('Launch 中文 <img> B')
  expect(wrapper.text()).not.toContain('<img> A')
  expect(document.activeElement).toBe(input.element)
  await input.trigger('keydown', { key: 'PageUp' })
  expect(selected().attributes('aria-label')).toBe('计划 A')
  await wrapper.findAll('.spotlight-scopes button').find(button => button.text() === '待办')!.trigger('click')
  expect(wrapper.text()).not.toContain('Launch 中文')
  await input.setValue('　')
  for (const button of wrapper.findAll('.spotlight-scopes button')) {
    await button.trigger('click')
    for (const text of ['计划 A', '计划 B', 'Launch 中文', '搜索待办']) expect(wrapper.html()).not.toContain(text)
  }
  expect(sessionStorage.length).toBe(0)
})

it('limits the selected folder preview to visible members of its own workspace and refreshes task state', async () => {
  const input = start()
  const parent = { ...folder, shortcutIds: ['remote', 'local', 'missing'] }
  const child = { ...folder, id: 'child', title: '收藏', parentId: folder.id, shortcutIds: [] }
  await wrapper.setProps({
    items: [site('local'), site('remote'), { ...parent, folder: parent }, { ...child, folder: child }],
    folders: [parent, child],
    workspaces: [props.workspaces[0]!, { ...props.workspaces[1]!, itemIds: ['remote', 'folder', 'child'] }],
  })
  await input.setValue(folder.title)
  const preview = () => wrapper.get('.spotlight-preview').text()
  expect(preview()).toContain('搜索工作区')
  expect(preview()).toContain('2 项 · Docs remote · 收藏')
  expect(preview()).not.toContain('Docs local')
  await wrapper.setProps({ hiddenItemIds: ['remote', 'calculator'] })
  expect(preview()).toContain('1 项 · 收藏')
  expect(wrapper.text()).not.toContain('Docs remote')
  await input.setValue('calculator')
  expect(wrapper.find('[aria-selected=true]').exists()).toBe(false)
  await input.setValue('搜索待办')
  expect(preview()).toContain('未完成')
  await wrapper.setProps({ todos: [{ ...props.todos[0]!, done: true }] })
  expect(preview()).toContain('已完成')
})

it('opens a selected local link with modifiers but never pages into a web-only result', async () => {
  const input = start()
  await input.setValue('2*(123+456)')
  for (const key of ['PageUp', 'PageDown', 'Enter']) await input.trigger('keydown', { key, shiftKey: true })
  expect(input.attributes('aria-activedescendant')).toBeUndefined()
  expect(wrapper.emitted('search')).toBeUndefined()
  expect(wrapper.emitted('run')).toBeUndefined()
  await input.setValue('docs')
  await input.trigger('compositionstart')
  for (const key of ['PageDown', 'Enter', 'Escape']) await input.trigger('keydown', { key })
  expect(wrapper.get('[aria-selected=true]').attributes('aria-label')).toBe('Docs local')
  expect(wrapper.emitted('close')).toBeUndefined()
  await input.trigger('compositionend')
  await input.trigger('keydown', { key: 'PageDown' })
  await input.trigger('keydown', { key: 'Enter', ctrlKey: true, keyCode: 229 })
  expect(wrapper.emitted('open')).toBeUndefined()
  await input.trigger('keydown', { key: 'Enter', shiftKey: true })
  expect(wrapper.emitted('open')?.[0]).toMatchObject([{ workspaceId: 'work', item: { id: 'remote' } }, { shiftKey: true }])
  expect(wrapper.emitted('search')).toBeUndefined()
})
