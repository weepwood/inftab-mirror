import { openSystemSettings } from './shell'
import { expect, test } from '@playwright/test'
test('selective migration preserves entries and creates a recovery point', async ({page}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('inftab.shortcuts.v1')) localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([{id:'migration-local',title:'Local entry',url:'https://local.example/',color:'#abc',mark:'L'}]))
  })
  await page.goto('/')
  // The init script seeds storage synchronously. Wait for the shell to render
  // that entry before taking the baseline, without retrying an incorrect value.
  await page.locator('.desktop-icon[data-item-id="migration-local"]').waitFor()
  const shortcutIds = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]').map((item: { id: string }) => item.id))
  expect(await shortcutIds()).toEqual(['migration-local'])
  const backup = {format:'inftab-workspace',version:1,exportedAt:'',preferences:{engine:'baidu',mode:'html',wallpaper:'wallpapers/forest.webp',customWallpaper:'',shade:.24,iconSize:72,columns:6,showNames:true,iconRadius:22,themePalette:'sand'},shortcuts:[],folders:[],launcherOrder:[],todos:[],notes:[],activeNoteId:'',weatherCity:'上海'}
  await openSystemSettings(page)
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await panel.getByRole('button',{name: '数据管理',exact:true}).click()
  await panel.getByRole('button',{name:'打开配置迁移'}).click()
  const migration = panel.locator('.config-migration')
  await migration.getByLabel('选择迁移备份').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))})
  await migration.getByLabel(/外观与主题/).check()
  await expect(migration.getByRole('button',{name:'执行选择性迁移'})).toBeDisabled()
  await migration.getByLabel('确认替换所选分类').check()
  await migration.getByRole('button',{name:'执行选择性迁移'}).click()
  await expect(migration.getByRole('status')).toContainText('迁移完成')
  await expect(page.locator('html')).toHaveAttribute('data-theme-palette','sand')
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('inftab.preferences.v1') ?? '{}').themePalette)).toBe('sand')
  expect(await shortcutIds()).toEqual(['migration-local'])
  await expect.poll(()=>page.evaluate(()=>new Promise<boolean>((resolve,reject)=>{
    const request = indexedDB.open('inftab-backup-history')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const records=db.transaction('snapshots').objectStore('snapshots').getAll()
      records.onsuccess=()=>{resolve(records.result.some(item=>item.reason==='before-change' && JSON.parse(item.content).shortcuts.some((entry:{id:string})=>entry.id==='migration-local')));db.close()}
      records.onerror=()=>{reject(records.error);db.close()}
    }
  }))).toBe(true)
})

test('entry migration keeps explicit Dock auto-hide false after reload', async ({page}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('inftab.preferences.v1')) localStorage.setItem('inftab.preferences.v1', JSON.stringify({dockAutoHide:true, columns:4, themePalette:'indigo'}))
    if (!localStorage.getItem('inftab.shortcuts.v1')) localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([{id:'migration-local',title:'Local entry',url:'https://local.example/',color:'#abc',mark:'L'}]))
    if (!localStorage.getItem('inftab.todos.v1')) localStorage.setItem('inftab.todos.v1', JSON.stringify([{id:'local-todo',title:'Keep todo',done:false}]))
    if (!localStorage.getItem('inftab.notes.v1')) localStorage.setItem('inftab.notes.v1', JSON.stringify([{id:'local-note',title:'Keep note',body:'Keep',updatedAt:1}]))
  })
  await page.goto('/')
  const backup = {format:'inftab-workspace',version:1,exportedAt:'',preferences:{engine:'baidu',mode:'html',wallpaper:'wallpapers/forest.webp',customWallpaper:'',shade:.24,iconSize:72,columns:9,showNames:true,iconRadius:22,themePalette:'sand',dockAutoHide:false},shortcuts:[{id:'migration-remote',title:'Remote entry',url:'https://remote.example/',color:'#abc',mark:'R'}],folders:[],launcherOrder:['migration-remote'],todos:[{id:'remote-todo',title:'Do not import',done:false}],notes:[{id:'remote-note',title:'Do not import',body:'Keep local',updatedAt:2}],activeNoteId:'',weatherCity:'上海'}
  await openSystemSettings(page)
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await panel.getByRole('button',{name: '数据管理',exact:true}).click()
  await panel.getByRole('button',{name:'打开配置迁移'}).click()
  const migration = panel.locator('.config-migration')
  await migration.getByLabel('选择迁移备份').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))})
  await migration.getByLabel(/快捷入口与工作区/).check()
  await migration.getByLabel('确认替换所选分类').check()
  await migration.getByRole('button',{name:'执行选择性迁移'}).click()
  await expect(migration.getByRole('status')).toContainText('迁移完成')
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('inftab.preferences.v1')??'{}'))).toMatchObject({dockAutoHide:false,columns:4,themePalette:'indigo'})
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('inftab.todos.v1')??'[]').map((item:{id:string})=>item.id))).toEqual(['local-todo'])
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('inftab.notes.v1')??'[]').map((item:{id:string})=>item.id))).toEqual(['local-note'])
  await page.reload()
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('inftab.preferences.v1')??'{}').dockAutoHide)).toBe(false)
})
