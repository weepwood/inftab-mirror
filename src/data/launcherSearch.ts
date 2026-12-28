import type { HomeWorkspace } from './homeWorkspaces'
import type { LauncherItem, ShortcutFolder } from '../types'

export interface LauncherSearchMatch {
  item: LauncherItem
  workspaceId: string
  workspaceName: string
  folderTitle?: string
}

interface SearchOptions {
  items: LauncherItem[]
  folders: ShortcutFolder[]
  workspaces: HomeWorkspace[]
  activeWorkspaceId: string
  hiddenItemIds: string[]
  query: string
  allWorkspaces?: boolean
}
type IndexOptions = Omit<SearchOptions, 'query' | 'allWorkspaces' | 'activeWorkspaceId'>
interface IndexedMatch {
  match: LauncherSearchMatch
  title: string
  url: string
  text: string
}
const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

/** Construct once per source-data revision; typing never rebuilds the index. */
export function createLauncherSearchIndex(options: IndexOptions) {
  const hidden = new Set(options.hiddenItemIds)
  const visible = options.items.filter(item => !hidden.has(item.id))
  const rows = options.workspaces.map(workspace => {
    const members = new Set(workspace.itemIds)
    // Preserve source-folder order, including the last-wins rule for duplicate membership.
    const folderNames = new Map(options.folders.filter(folder => members.has(folder.id) && !hidden.has(folder.id))
      .flatMap(folder => folder.shortcutIds.map(id => [id, folder.title] as const)))
    // Iterating the launcher order directly keeps ties stable, including folder contents.
    const entries = visible.filter(item => members.has(item.id)).map((item): IndexedMatch => {
      const title = normalize(item.title)
      const url = normalize(item.shortcut?.url ?? '')
      const folderTitle = item.shortcut ? folderNames.get(item.id) : undefined
      const context = normalize(item.action ? item.keywords ?? ''
        : `${folderTitle ?? ''} ${workspace.name} ${item.shortcut?.tags?.join(' ') ?? ''}`)
      return {match:{item,workspaceId:workspace.id,workspaceName:workspace.name,folderTitle},title,url,text:`${title} ${url} ${context}`}
    })
    return { id: workspace.id, entries }
  })
  return {
    search(query: string, activeWorkspaceId: string, allWorkspaces = false): LauncherSearchMatch[] {
      const needle = normalize(query).trim()
      if (!needle) return []
      const terms = needle.split(/\s+/u)
      const scopes = rows.filter(row => row.id === activeWorkspaceId)
      if (allWorkspaces) scopes.push(...rows.filter(row => row.id !== activeWorkspaceId))
      const seen = new Set<string>()
      const buckets: LauncherSearchMatch[][] = [[],[],[],[],[]]
      for (const scope of scopes) for (const entry of scope.entries) {
        if (seen.has(entry.match.item.id)) continue
        seen.add(entry.match.item.id)
        if (!terms.every(term => entry.text.includes(term))) continue
        const score = entry.title === needle ? 0 : entry.title.startsWith(needle) ? 1
          : terms.every(term => entry.title.includes(term)) ? 2
            : terms.every(term => entry.url.includes(term)) ? 3 : 4
        buckets[score]!.push(entry.match)
      }
      return buckets.flat()
    },
  }
}

export function findLauncherMatches(options: SearchOptions): LauncherSearchMatch[] {
  if (!options.query.trim()) return []
  return createLauncherSearchIndex(options).search(options.query, options.activeWorkspaceId, options.allWorkspaces)
}
