import type { Note, TodoItem } from '../types'
import type { HomeWorkspace } from '../data/homeWorkspaces'

export interface SpotlightResult {
  id: string
  label: string
  group: string
  detail: string
  excerpt?: string
}

export function searchDesktopRecords(query: string, data: {workspaces: HomeWorkspace[]; notes: Note[]; todos: TodoItem[]}, category?: string): SpotlightResult[] {
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).slice(0, 12)
  if (!terms.length) return []
  const results: { result: SpotlightResult; score: number }[] = []
  const phrase = terms.join(' ')
  function add(id: string, label: string, group: string, body = '', detail = group) {
    const name = label.normalize('NFKC').toLocaleLowerCase()
    const content = body.normalize('NFKC')
    const text = content.toLocaleLowerCase()
    let hit = -1
    for (const term of terms) {
      if (name.includes(term) || detail.includes(term)) continue
      const index = text.indexOf(term)
      if (index < 0) return
      if (hit < 0) hit = index
    }
    const result: SpotlightResult = { id, label, group, detail }
    // Reuse the match offset. Clip to the matching line, never the entire note.
    if (hit >= 0) {
      const source = content.length === text.length ? content : text
      const before = source.slice(Math.max(0, hit - 18), hit).split('\n').at(-1)!
      const after = source.slice(hit, hit + 46).split('\n')[0]!
      if (before.length + after.length < source.length) {
        result.excerpt = (hit > before.length ? '…' : '') + (before + after).replace(/\p{Surrogate}/gu, '')
          + (hit + after.length < source.length ? '…' : '')
      }
    }
    const score = (name === phrase ? 40 : name.startsWith(phrase) ? 12 : 0)
      + terms.reduce((sum, t) => sum + (name === t ? 8 : name.startsWith(t) ? 4 : name.includes(t) ? 2 : 0), 0)
    results.push({ result, score })
  }
  // Apply the category before the shared result cap so a full category cannot starve another.
  if (!category || category === '工作区') for (const workspace of data.workspaces) add('record:workspace:' + workspace.id, workspace.name, '工作区')
  if (!category || category === '笔记') for (const note of data.notes) add('record:note:' + note.id, note.title || '未命名笔记', '笔记', note.body)
  if (!category || category === '待办') for (const todo of data.todos) add('record:todo:' + todo.id, todo.title, '待办', '', todo.done ? '已完成待办' : '未完成待办事项')
  return results.sort((a, b) => b.score - a.score || a.result.label.localeCompare(b.result.label)).slice(0, 40).map(item => item.result)
}

const recentKey='inftab.spotlight-recent.v1'
export function readRecentCommands(storage:Pick<Storage,'getItem'>):string[]{
 try{
  const value:unknown=JSON.parse(storage.getItem(recentKey)??'[]')
  return Array.isArray(value)?[...new Set(value.filter((id):id is string=>typeof id==='string'&&id.length<=160))].slice(0,8):[]
 }catch{return []}
}
export function rememberCommand(id:string,storage:Pick<Storage,'getItem'|'setItem'>){
 try{storage.setItem(recentKey,JSON.stringify([id,...readRecentCommands(storage).filter(i=>i!==id)].slice(0,8)))}catch{/* presentation only */}
}
