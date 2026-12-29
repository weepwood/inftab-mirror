import { describe,expect,it } from 'vitest'
import { searchDesktopRecords } from './spotlight'
const fixture={items:[],workspaces:[{id:'w',name:'Alpha',itemIds:[]}],notes:[{id:'n',title:'Alpha note',body:'secret body',updatedAt:0}],todos:[{id:'t',title:'Alpha task',done:false}]}
describe('local spotlight',()=>{
 it('matches full width and ranks exact title first',()=>expect(searchDesktopRecords('ＡＬＰＨＡ',fixture)[0]?.id).toBe('record:workspace:w'))
 it('matches note contents without returning them',()=>expect(searchDesktopRecords('secret body',fixture)).toEqual([{id:'record:note:n',label:'Alpha note',group:'笔记',detail:'笔记'}]))
 it('does not enumerate private records when query is blank',()=>expect(searchDesktopRecords(' ',fixture)).toEqual([]))

 it('keeps a bounded excerpt around a mixed-script body hit and leaves title-only matches private', () => {
   const body = '开头' + '旧段落'.repeat(2000) + '🌲' + '前'.repeat(17) + 'Release 版本' + '后'.repeat(200) + '末尾'
   const data = { ...fixture, notes: [{ ...fixture.notes[0]!, title: '项目', body }] }
   const [result] = searchDesktopRecords('项目  ＲＥＬＥＡＳＥ  版本', data, '笔记')
   expect(result?.excerpt).toContain('Release 版本')
   expect(result?.excerpt).toMatch(/^….*…$/)
   expect(result!.excerpt!.length).toBeLessThanOrEqual(66)
   expect(result?.excerpt).not.toMatch(/开头|末尾|\p{Surrogate}/u)
   expect(JSON.stringify(result)).not.toContain(body)
   expect(searchDesktopRecords('项目', data)[0]).not.toHaveProperty('excerpt')
   expect(searchDesktopRecords('　 ', data, '笔记')).toEqual([])
   expect(searchDesktopRecords('Release', data, '待办')).toEqual([])
   const lines = [{ ...data.notes[0]!, body: '首段隐私\nRelease 版本\n尾段隐私' }]
   expect(searchDesktopRecords('版本', { ...data, notes: lines })[0]?.excerpt).toBe('…Release 版本…')
 })

 it('shows the matching edge and reports the status of each task without returning a short body', () => {
   const notes = ['Edge' + '行'.repeat(90), '行'.repeat(90) + 'Edge', 'Edge 短文'].map((body, i) => ({
     id: String(i), body, title: '段落' + i, updatedAt: i,
   }))
   const todos = [true, false].map((done, i) => ({ id: String(i), title: '发布 Task ' + i, done }))
   const data = { ...fixture, notes, todos }
   const hits = searchDesktopRecords('edge', data)
   expect(hits[0]?.excerpt).toMatch(/^Edge行+…$/)
   expect(hits[1]?.excerpt).toMatch(/^…行+Edge$/)
   expect(hits[2]).not.toHaveProperty('excerpt')
   expect(searchDesktopRecords('发布 ＴＡＳＫ', data, '待办').map(hit => hit.detail))
     .toEqual([expect.stringContaining('已完成'), expect.stringContaining('未完成')])
   expect(searchDesktopRecords('', data, '待办')).toEqual([])
 })
})
