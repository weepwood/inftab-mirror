import { describe, expect, it } from 'vitest'
import { createLauncherSearchIndex, findLauncherMatches } from './launcherSearch'
import { launcherItems } from './defaults'
import type { LauncherItem, ShortcutFolder } from '../types'

function site(id: string, title: string, url = `https://${id}.example/`): LauncherItem {
  return { id, title, color: '#467d68', mark: 'S', shortcut: { id, title, url, color: '#467d68', mark: 'S' } }
}
const nested = site('nested', '离线手册')
const local = site('local', 'Vue Guide')
const remote = site('remote', 'Vue Guide')
const calculator: LauncherItem = { id: 'calculator', title: '计算器', color: '#fff', mark: 'C', action: 'calculator' }
const folder: ShortcutFolder = { id: 'reading', title: '阅读资料', color: '#467d68', mark: 'R', shortcutIds: ['nested'] }
const options = {
  query: 'Vue',
  activeWorkspaceId: 'home',
  hiddenItemIds: [] as string[],
  items: [local, remote, nested, calculator, { id: folder.id, title: folder.title, color: folder.color, mark: folder.mark, folder }],
  folders: [folder],
  workspaces: [
    { id: 'work', name: '工作', itemIds: ['remote', 'calculator'] },
    { id: 'home', name: '主页', itemIds: ['local', 'nested', 'reading', 'calculator'] },
  ],
}

describe('local launcher search', () => {
  it('keeps the default scope in the active workspace', () => {
    expect(findLauncherMatches(options).map(({ item }) => item.id)).toEqual(['local'])
  })

  it('matches mixed title, tag and folder terms only where the entry is visible', () => {
    const link = site('nested', 'Vue 离线手册')
    link.shortcut!.tags = ['前端']
    const data = { ...options, items: [link, remote], hiddenItemIds: ['remote'] }
    const index = createLauncherSearchIndex(data)
    const query = '阅读 ＶＵＥ 前端 离线'
    expect(index.search(query, 'work')).toEqual([])
    expect(index.search(query, 'work', true)).toEqual([
      { item: link, workspaceId: 'home', workspaceName: '主页', folderTitle: '阅读资料' },
    ])
    expect(index.search('vue', 'work', true).map(match => match.item.id)).toEqual(['nested'])
    expect(index.search('　', 'work', true)).toEqual([])
    expect(createLauncherSearchIndex({ ...data, hiddenItemIds: ['nested'] }).search(query, 'work', true)).toEqual([])
  })

  it('searches all workspaces on request, keeping the active workspace first on ties', () => {
    const matches = findLauncherMatches({ ...options, allWorkspaces: true })
    expect(matches.map(({ item }) => item.id)).toEqual(['local', 'remote'])
    expect(matches[1]).toMatchObject({ workspaceId: 'work', workspaceName: '工作' })
  })

  it('includes folder contents with their real location and matches folder names', () => {
    const matches = findLauncherMatches({ ...options, query: '阅读' })
    expect(matches.map(({ item }) => item.id)).toEqual(['reading', 'nested'])
    expect(matches[1]).toMatchObject({ folderTitle: '阅读资料', workspaceName: '主页' })
  })

  it('requires every query term while allowing terms across title, URL and context', () => {
    expect(findLauncherMatches({ ...options, query: '工作 Vue', allWorkspaces: true }).map(({ item }) => item.id)).toEqual(['remote'])
    expect(findLauncherMatches({ ...options, query: '阅读 nested' }).map(({ item }) => item.id)).toEqual(['nested'])
    expect(findLauncherMatches({ ...options, query: 'Vue impossible' })).toEqual([])
  })

  it('normalizes full-width characters, case and repeated spaces without stripping Unicode titles', () => {
    expect(findLauncherMatches({ ...options, query: '  ＶＵＥ   Ｇｕｉｄｅ  ' }).map(({ item }) => item.id)).toEqual(['local'])
    expect(findLauncherMatches({ ...options, query: '离线' })[0]?.item.id).toBe('nested')
  })

  it('ranks exact titles, prefixes and title words ahead of URL-only hits', () => {
    const items = [site('url', 'Reference', 'https://vue.example/'), site('words', 'Learn Vue'), site('prefix', 'Vue Docs'), site('exact', 'Vue')]
    expect(findLauncherMatches({ ...options, items, workspaces: [{ id: 'home', name: '主页', itemIds: items.map(({ id }) => id) }] }).map(({ item }) => item.id))
      .toEqual(['exact', 'prefix', 'words', 'url'])
  })

  it('deduplicates built-in tools and respects hidden entries in both scopes', () => {
    expect(findLauncherMatches({ ...options, query: '计算', allWorkspaces: true })).toMatchObject([{ workspaceId: 'home', item: { id: 'calculator' } }])
    expect(findLauncherMatches({ ...options, query: '计算', allWorkspaces: true, hiddenItemIds: ['calculator'] })).toEqual([])
    expect(findLauncherMatches({ ...options, query: '工作', allWorkspaces: true }).some(({ item }) => item.action)).toBe(false)
  })

  it('indexes the registered app names and aliases within each visible workspace', () => {
    const index = createLauncherSearchIndex({
      items: launcherItems, folders: [], hiddenItemIds: ['calculator'],
      workspaces: [
        { id: 'home', name: '主页', itemIds: ['calculator', 'todos', 'countdowns', 'settings'] },
        { id: 'work', name: '工作', itemIds: ['calculator', 'todos', 'history'] },
      ],
    })
    expect(index.search('ＴＡＳＫＳ 待办', 'home', true)).toMatchObject([{ workspaceId: 'home', item: { id: 'todos' } }])
    expect(index.search('倒计时', 'home')[0]?.item.id).toBe('countdowns')
    expect(index.search('preferences', 'home')[0]?.item.id).toBe('settings')
    expect(index.search('calculator', 'home', true)).toEqual([])
    expect(index.search('历史记录', 'home')).toEqual([])
    expect(index.search('历史记录', 'work')[0]?.item.id).toBe('history')
    expect(index.search('主页', 'home')).toEqual([])
  })

  it('does not index hidden or foreign folder names as a local shortcut context', () => {
    const hidden = createLauncherSearchIndex({ ...options, hiddenItemIds: ['reading'] })
    expect(hidden.search('阅读', 'home')).toEqual([])
    const split = createLauncherSearchIndex({ ...options, workspaces: [
      { id: 'home', name: '主页', itemIds: ['reading'] },
      { id: 'work', name: '工作', itemIds: ['nested'] },
    ] })
    expect(split.search('nested', 'home')).toEqual([])
    expect(split.search('阅读', 'work')).toEqual([])
  })

  it('never invents a workspace, mutates records, or falls back to external search', () => {
    const before = JSON.stringify(options)
    expect(findLauncherMatches({ ...options, query: '   ' })).toEqual([])
    expect(findLauncherMatches({ ...options, activeWorkspaceId: 'removed' })).toEqual([])
    expect(findLauncherMatches({ ...options, query: 'https://new.example/' })).toEqual([])
    expect(JSON.stringify(options)).toBe(before)
  })
})


it('reuses one index for queries and scope changes at the 500-entry / 20-workspace limit', () => {
  const items = Array.from({length:500},(_,index)=>site('site-'+index,'Reference '+index))
  items[499]!.shortcut!.tags = ['前端', 'Vue']
  const workspaces = Array.from({length:20},(_,index)=>({id:'ws-'+index,name:'Workspace '+index,itemIds:[...items.slice(index*25,index*25+25).map(item=>item.id),'calculator']}))
  const data = {items:[...items,calculator],folders:[],workspaces,hiddenItemIds:['site-1']}
  const index = createLauncherSearchIndex(data)
  expect(index.search('reference','ws-0')).toHaveLength(24)
  expect(index.search('reference','ws-19',true)).toHaveLength(499)
  expect(index.search('前端 vue','ws-0',true).map(row=>row.item.id)).toEqual(['site-499'])
  expect(index.search('计算','ws-19',true)).toMatchObject([{workspaceId:'ws-19',item:{id:'calculator'}}])
  expect(index.search('reference 499','ws-0')).toEqual([])
  expect(index.search('reference 499','ws-0',true).map(row=>row.item.id)).toEqual(['site-499'])
})
