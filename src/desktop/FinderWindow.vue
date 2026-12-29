<script setup lang="ts">
import SelectField from "../components/SelectField.vue"
import { menuItems, navigateMenu } from '../components/menuNavigation'
import { isComposingKey } from '../composables/overlayFocus'
import {computed,nextTick,ref,watch} from 'vue'
import WindowFrame from './WindowFrame.vue'
import { Folder, Grid2X2, List, Search, ArrowUpRight, ChevronLeft, ChevronRight, Undo2, Redo2, FolderPlus } from '@lucide/vue'
import type {LauncherItem} from '../types'
import type {FinderClipboard} from './ownership'
import { setDockDragData } from '../data/dockDrop'
import { folderParents, folderDescendants } from '../data/folderTree'
import type {HomeWorkspace} from '../data/homeWorkspaces'
import { primaryModifier } from '../shell/shellState'
const mod = primaryModifier()
const props=defineProps<{items:LauncherItem[]; workspaces:HomeWorkspace[]; workspaceId:string; folderId?:string; dark?:boolean; active:boolean; minimized:boolean; maximized:boolean; cascade:number; layer:number; hidden?:boolean; clipboard?:FinderClipboard; pasting?:boolean; browseWorkspaceId?:string; browseFolderId?:string; history:{undo:boolean;redo:boolean}}>()
const emit=defineEmits<{close:[];open:[item:LauncherItem,event?:MouseEvent];edit:[item:LauncherItem];remove:[item:LauncherItem];move:[ids:string[],id:string];membership:[ids:string[],folderId:string|null];create:[workspaceId:string,parentId?:string];activate:[];minimize:[];maximize:[];title:[title:string]; clipboard:[value:FinderClipboard]; paste:[workspaceId:string,folderId:string|null]; location:[workspaceId:string,folderId:string|undefined];historyAction:[kind:'undo'|'redo'];reparent:[ids:string[],workspaceId:string,folderId:string|null]}>()
const search=ref('')
const itemGrid=ref<HTMLElement>(), focusId=ref<string>()
const currentSpace=ref(props.browseWorkspaceId??props.workspaceId), currentFolder=ref((props.browseWorkspaceId?props.browseFolderId:props.folderId)??'')
const list=ref(false), selected=ref<string[]>([])
const back=ref<{workspaceId:string;folderId:string}[]>([])
const forward=ref<{workspaceId:string;folderId:string}[]>([])
const order=ref<'default'|'name'|'type'>('default')
const fields={name:'名称',type:'种类'}
const descending=ref(false), grouped=ref(false)
const direction=computed(()=>descending.value?'↓':'↑')
const previewId=ref<string>(), card=ref<HTMLElement>(), previewContent=ref<HTMLElement>()
const anchor=ref<string>()
const dropTarget=ref<string>()
const inspector=ref(false)
const body=ref<HTMLElement>(), menuRoot=ref<HTMLElement>()
const contextMenu=ref<{x:number;y:number}>()
let returnFocus:HTMLElement|undefined
const space=computed(()=>props.workspaces.find(w=>w.id===currentSpace.value))
const folders=computed(()=>props.items.filter(i=>i.folder&&space.value?.itemIds.includes(i.id)))
const parents=computed(()=>folderParents(folders.value.flatMap(i=>i.folder?[i.folder]:[]),space.value))
const roots=computed(()=>folders.value.filter(f=>!parents.value.has(f.id)))
const breadcrumbs=computed(()=>{
 const result:LauncherItem[]=[]
 let id=currentFolder.value
 while(id){const item=folders.value.find(f=>f.id===id);if(!item)break;result.unshift(item);id=parents.value.get(id)??''}
 return result
})
const folder=computed(()=>folders.value.find(i=>i.id===currentFolder.value))
function byType(a:LauncherItem,b:LauncherItem){return Number(!!b.folder)-Number(!!a.folder)}
function kind(item:LauncherItem){return item.folder?'文件夹':'快捷入口'}
function sortBy(field:keyof typeof fields){
 descending.value=order.value===field&&!descending.value
 order.value=field
}
const visible=computed(()=>{
 const members=new Set(folder.value?.folder?.shortcutIds??[])
 const hidden=new Set(folders.value.flatMap(i=>i.folder!.shortcutIds))
 const query=search.value.toLocaleLowerCase().trim()
 const matches=props.items.filter(i=>space.value?.itemIds.includes(i.id)&&!i.action&&(i.folder?(parents.value.get(i.id)??'')===currentFolder.value:currentFolder.value?members.has(i.id):!hidden.has(i.id))&&(i.title+' '+(i.shortcut?.url??'')).toLocaleLowerCase().includes(query))
 // Only sort the filtered copy. Stable grouping preserves the order within each kind.
 if(order.value!=='default')matches.sort((a,b)=>order.value==='type'&&byType(a,b)||a.title.localeCompare(b.title))
 if(descending.value)matches.reverse()
 if(grouped.value&&order.value!=='type')matches.sort(byType)
 return matches
})
function createFolder(){emit('create',currentSpace.value,currentFolder.value||undefined)}
function location(){return {workspaceId:currentSpace.value,folderId:currentFolder.value}}
function applyLocation(id:string,folderId=''){contextMenu.value=undefined;currentSpace.value=id;currentFolder.value=folderId;selected.value=[];anchor.value=undefined;focusId.value=undefined;search.value=''}
function navigate(id:string,folderId=''){
 if(id===currentSpace.value&&folderId===currentFolder.value)return
 back.value=[...back.value.slice(-49),location()];forward.value=[];applyLocation(id,folderId)
}
function traverse(direction:'back'|'forward'){
 const source=direction==='back'?back:forward,target=direction==='back'?forward:back
 while(source.value.length){
  const next=source.value.pop()!
  const workspace=props.workspaces.find(w=>w.id===next.workspaceId)
  if(!workspace||(next.folderId&&(!workspace.itemIds.includes(next.folderId)||!props.items.some(i=>i.id===next.folderId&&i.folder))))continue
  target.value=[...target.value.slice(-49),location()];applyLocation(next.workspaceId,next.folderId);return
 }
}
function select(item:LauncherItem,event:MouseEvent){
 focusId.value=item.id
 const from=visible.value.findIndex(i=>i.id===anchor.value),to=visible.value.findIndex(i=>i.id===item.id)
 if(event.shiftKey&&from>=0&&to>=0){selected.value=visible.value.slice(Math.min(from,to),Math.max(from,to)+1).map(i=>i.id);return}
 if(event.metaKey||event.ctrlKey)toggle(item.id)
 else{selected.value=[item.id];anchor.value=item.id}
}
function toggle(id:string){
 selected.value=selected.value.includes(id)?selected.value.filter(i=>i!==id):[...selected.value,id]
 anchor.value=id
}
function startDrag(item:LauncherItem,event:DragEvent){
 if(!event.dataTransfer)return
 const ids=selected.value.includes(item.id)?selectedIds.value:[item.id]
 if(ids.every(id=>props.items.some(i=>i.id===id&&i.shortcut)))event.dataTransfer.setData('application/x-inftab-shortcuts',JSON.stringify(ids))
 setDockDragData(event.dataTransfer,item.id)
 event.dataTransfer.effectAllowed='move'
}
function dragOver(id:string,event:DragEvent){
 if(!event.dataTransfer?.types.includes('application/x-inftab-shortcuts'))return
 event.preventDefault();event.dataTransfer.dropEffect='move';dropTarget.value=id
}
function drop(id:string,event:DragEvent){
 dropTarget.value=undefined
 if(!event.dataTransfer?.types.includes('application/x-inftab-shortcuts'))return
 event.preventDefault()
 try{const ids:unknown=JSON.parse(event.dataTransfer.getData('application/x-inftab-shortcuts'))
 if(Array.isArray(ids)&&ids.length&&ids.length<=500&&ids.every(i=>typeof i==='string'))emit('membership',ids,id)
 }catch{/* malformed payload */}
}
function clearDrop(){dropTarget.value=undefined}
function open(item:LauncherItem,event?:MouseEvent){if(item.folder)navigate(currentSpace.value,item.id);else emit('open',item,event)}
const selectedItems=computed(()=>visible.value.filter(i=>selected.value.includes(i.id)))
const selectedIds=computed(()=>selectedItems.value.map(i=>i.id))
const single=computed(()=>selectedItems.value.length===1?selectedItems.value[0]:undefined)
const shortcuts=computed(()=>selectedItems.value.length&&selectedItems.value.every(i=>i.shortcut))
// Browsing never moves the selection or its range anchor. Resolve both IDs
// against the current directory so a removed item cannot leave a stale card.
const preview=computed(()=>single.value&&visible.value.find(i=>i.id===previewId.value))
function stepPreview(delta:number){
 const items=visible.value
 if(!preview.value||items.length<2)return
 previewId.value=items[(items.indexOf(preview.value)+delta+items.length)%items.length]!.id
 if(previewContent.value)previewContent.value.scrollTop=0
}
function details(item:LauncherItem){
 return item.shortcut?.url??((item.folder?.shortcutIds.length??0)+folders.value.filter(f=>parents.value.get(f.id)===item.id).length+' 项')
}
watch(()=>!!preview.value,open=>{
 if(open)card.value?.focus()
 else{
  previewId.value=undefined
  if(props.active&&!props.minimized&&!props.hidden)itemGrid.value?.querySelector<HTMLElement>(single.value?'[aria-pressed=true]':'[tabindex="0"]')?.focus()
 }
},{flush:'post'})
watch([currentSpace,currentFolder],([id,folderId])=>emit('location',id,folderId||undefined))
watch(()=>folder.value?.title??space.value?.name??'Finder', title=>emit('title',title),{immediate:true})
watch(visible,items=>{selected.value=selected.value.filter(id=>items.some(i=>i.id===id));if(!items.some(i=>i.id===focusId.value))focusId.value=items[0]?.id},{immediate:true})
watch([space,folder],([workspace,current])=>{
 if(!workspace)navigate(props.workspaces.find(w=>w.id===props.workspaceId)?.id??props.workspaces[0]?.id??'')
 else if(currentFolder.value&&!current)applyLocation(workspace.id)
})
function copySelection(mode:'cut'|'copy'){
 if(!shortcuts.value)return
 emit('clipboard',{mode,ids:selectedIds.value,workspaceId:currentSpace.value,folderId:currentFolder.value||null})
}
function pasteSelection(){if(props.clipboard&&!props.pasting)emit('paste',currentSpace.value,currentFolder.value||null)}
// A group can end with a partial row. Find the closest column in the
// adjacent row instead of using the first group's width as the grid stride.
function adjacentRow(buttons:HTMLElement[],index:number,step:number){
 const start=buttons[index]!
 let next=index+step
 while(buttons[next]?.offsetTop===start.offsetTop)next+=step
 const row=buttons[next]?.offsetTop
 while(buttons[next+step]&&buttons[next+step]!.offsetTop===row&&(buttons[next]!.offsetLeft-start.offsetLeft)*step<0)next+=step
 return next
}
async function navigateKey(e:KeyboardEvent){
 const key=e.key
 if(isComposingKey(e)||e.defaultPrevented||e.ctrlKey&&key==='ArrowUp')return
 if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End',' '].includes(key))return
 const items=visible.value
 const id=(e.target as HTMLElement).dataset.finderId
 if(!id)return
 e.preventDefault();e.stopPropagation()
 if(key===' '){
  if(e.repeat)return
  if(single.value?.id===id&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
   previewId.value=id
   return
  }
  toggle(id)
  return
 }
 const index=items.findIndex(i=>i.id===id)
 const buttons=[...(itemGrid.value?.querySelectorAll<HTMLButtonElement>('button[data-finder-id]')??[])]
 const step=key==='ArrowLeft'||key==='ArrowUp'?-1:1
 const target=!list.value&&(key==='ArrowUp'||key==='ArrowDown')?adjacentRow(buttons,index,step):index+step
 const next=key==='Home'?0:key==='End'?items.length-1:Math.max(0,Math.min(items.length-1,target))
 const item=items[next]!
 if(e.shiftKey){const start=Math.max(0,items.findIndex(i=>i.id===(anchor.value??items[index]?.id)));anchor.value=items[start]?.id;selected.value=items.slice(Math.min(start,next),Math.max(start,next)+1).map(i=>i.id)}
 else if(!e.ctrlKey&&!e.metaKey){selected.value=[item.id];anchor.value=item.id}
 focusId.value=item.id
 await nextTick()
 buttons[next]?.focus()
}
function closeMenu(restore=false){
 const target=returnFocus
 contextMenu.value=undefined;returnFocus=undefined
 if(restore&&target?.isConnected)target.focus({preventScroll:true})
}
watch(()=>props.active&&!props.hidden&&!props.minimized,active=>{if(!active)closeMenu()})
async function showMenu(event:MouseEvent|KeyboardEvent,item?:LauncherItem){
 event.preventDefault();event.stopPropagation()
 if(item&&!selected.value.includes(item.id)){selected.value=[item.id];anchor.value=item.id;focusId.value=item.id}
 if(!item)selected.value=[]
 returnFocus=event.currentTarget instanceof HTMLElement?(event.currentTarget.matches('button')?event.currentTarget:event.currentTarget.closest<HTMLElement>('.window-frame')??undefined):undefined
 const bounds=body.value?.getBoundingClientRect()
 if(!bounds)return
 const target=returnFocus?.getBoundingClientRect()
 const x=event instanceof MouseEvent?event.clientX:target?.left??bounds.left
 const y=event instanceof MouseEvent?event.clientY:target?.bottom??bounds.top
 contextMenu.value={x:Math.max(4,x-bounds.left),y:Math.max(4,y-bounds.top)}
 await nextTick()
 const menu=menuRoot.value
 if(!menu||!contextMenu.value)return
 contextMenu.value={x:Math.max(4,Math.min(contextMenu.value.x,bounds.width-menu.offsetWidth-4)),y:Math.max(4,Math.min(contextMenu.value.y,bounds.height-menu.offsetHeight-4))}
 menuItems(menu)[0]?.focus()
}
function menuAction(action:()=>void){closeMenu(true);action()}
function menuKeys(e:KeyboardEvent){
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu(true);return}
 if(e.key==='Tab'){closeMenu();return}
 navigateMenu(e)
}
function keys(e:KeyboardEvent){
 if(e.defaultPrevented||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
 if(preview.value){
  const key=e.key
  if(!['Escape',' ','ArrowLeft','ArrowRight'].includes(key))return
  e.preventDefault();e.stopPropagation()
  if(key==='ArrowLeft'||key==='ArrowRight')stepPreview(key==='ArrowLeft'?-1:1)
  else if(!e.repeat)previewId.value=undefined
  return
 }
 if(e.ctrlKey||e.metaKey){
  const key=e.key.toLowerCase()
  if(key==='z'||key==='y'){e.preventDefault();emit('historyAction',key==='y'||e.shiftKey?'redo':'undo');return}
  if(key==='x'||key==='c'){e.preventDefault();copySelection(key==='x'?'cut':'copy');return}
  if(key==='v'){e.preventDefault();pasteSelection();return}
 }
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();selected.value=visible.value.map(i=>i.id);return}
 if(e.key==='Enter'&&e.target instanceof HTMLElement&&e.target.classList.contains('window-frame')&&single.value){e.preventDefault();open(single.value)}
}
</script>
<template>
 <WindowFrame kind="finder" :title="folder?.title??space?.name??'Finder'" description="Finder" label="Finder 入口管理" :geometry-key="'finder:'+workspaceId+':'+(folderId??'')" :active="active" :minimized="minimized" :maximized="maximized" :cascade="cascade" :layer="layer" :dark="dark" :hidden="hidden" @activate="emit('activate')" @close="emit('close')" @minimize="emit('minimize')" @maximize="emit('maximize')" @keydown="keys">
  <div ref="body" class="finder-body" @pointerdown.capture="!menuRoot?.contains($event.target as Node)&&closeMenu()">
   <aside :inert="!!preview"><small>工作区</small><button v-for="w in workspaces" :key="w.id" :class="{active:currentSpace===w.id&&!currentFolder}" @click="navigate(w.id)"><Grid2X2 :size="16"/>{{w.name}}</button><small>文件夹</small><button v-for="f in roots" :key="f.id" :class="{active:currentFolder===f.id,'drop-target':dropTarget===f.id}" @dragover="dragOver(f.id,$event)" @dragleave="clearDrop" @drop="drop(f.id,$event)" @click="navigate(currentSpace,f.id)"><Folder :size="17"/>{{f.title}}</button></aside>
   <main :inert="!!preview"><nav aria-label="Finder 工具栏">
     <div class="finder-toolgroup"><button aria-label="撤销操作" data-title="撤销操作" :disabled="!history.undo" @click="emit('historyAction','undo')"><Undo2 :size="16"/></button><button aria-label="重做操作" data-title="重做操作" :disabled="!history.redo" @click="emit('historyAction','redo')"><Redo2 :size="16"/></button></div>
     <div class="finder-toolgroup"><button aria-label="返回" data-title="返回" :disabled="!back.length" @click="traverse('back')"><ChevronLeft :size="18"/></button><button aria-label="前进" data-title="前进" :disabled="!forward.length" @click="traverse('forward')"><ChevronRight :size="18"/></button></div>
     <button class="finder-create" aria-label="新建文件夹" data-title="新建文件夹" @click="createFolder"><FolderPlus :size="18"/></button>
     <div class="finder-toolgroup"><button :aria-pressed="!list" aria-label="图标视图" data-title="图标视图" @click="list=false"><Grid2X2 :size="17"/></button><button :aria-pressed="list" aria-label="列表视图" data-title="列表视图" @click="list=true"><List :size="17"/></button></div>
     <button aria-label="快速预览" aria-haspopup="dialog" :disabled="!single" @click="previewId=single?.id">预览</button>
     <SelectField v-model="order" aria-label="排序入口"><option value="default">默认顺序</option><option value="name">名称</option><option value="type">类型</option></SelectField>
     <button aria-label="降序排列" data-title="降序排列" :aria-pressed="descending" @click="descending=!descending">{{direction}}</button>
     <button aria-label="按类型分组" :aria-pressed="grouped" @click="grouped=!grouped">分组</button>
     <label><Search :size="15"/><input v-model="search" placeholder="搜索入口" aria-label="搜索 Finder"/></label>
    </nav>
    <div class="finder-breadcrumb" aria-label="当前位置"><button :aria-label="'路径：'+space?.name" @click="navigate(currentSpace)">{{space?.name}}</button><template v-for="crumb in breadcrumbs" :key="crumb.id"><ChevronRight :size="12" aria-hidden="true"/><button :aria-label="'路径：'+crumb.title" @click="navigate(currentSpace,crumb.id)">{{crumb.title}}</button></template></div>
    <div v-if="list" class="finder-column-head">
     <button v-for="(label,field) in fields" :key="field" :aria-pressed="order===field" @click="sortBy(field)">{{label}} {{order===field?direction:''}}</button>
    </div>
    <div ref="itemGrid" class="finder-items" :class="{list}" @contextmenu.self="showMenu($event)" @keydown="navigateKey">
     <template v-for="(item,index) in visible" :key="item.id">
      <h3 v-if="grouped&&(!index||byType(item,visible[index-1]!))" class="finder-group">{{kind(item)}}</h3>
      <button :data-finder-id="item.id" :tabindex="focusId===item.id?0:-1" @focus="focusId=item.id"
       :aria-pressed="selected.includes(item.id)" draggable="true" :class="{'drop-target':dropTarget===item.id}"
       @dragstart="startDrag(item,$event)" @dragend="clearDrop" @dragover="item.folder&&dragOver(item.id,$event)" @dragleave="clearDrop" @drop="item.folder&&drop(item.id,$event)"
       @click="select(item,$event)" @dblclick="open(item,$event)" @keydown.enter.stop.prevent="open(item)"
       @contextmenu="showMenu($event,item)" @keydown.shift.f10="showMenu($event,item)" @keydown.context-menu="showMenu($event,item)">
       <span v-if="item.folder" class="mac-folder-icon finder-folder-icon" aria-hidden="true"/>
       <img v-else-if="item.icon" :src="item.icon" alt="" draggable="false"/>
       <span v-else class="mark" :style="{background:item.color}">{{item.mark}}</span>
       <span class="finder-name">{{item.title}}</span><span v-if="list" class="finder-type">{{kind(item)}}</span>
      </button>
     </template>
     <p v-if="!visible.length">
      <span v-if="search.trim()">没有匹配的入口</span>
      <button v-else type="button" tabindex="-1" @click="createFolder">目录为空，创建文件夹</button>
     </p>
    </div>
    <section v-if="inspector&&single" class="finder-inspector" aria-label="入口详情">
     <strong>{{single.title}}</strong><span>{{details(single)}}</span>
    </section>
    <footer>
     <span>{{visible.length}} 项 · 已选 {{selectedItems.length}} 项<template v-if="order!=='default'||descending"> · {{order==='default'?'默认':fields[order]}}{{direction}}</template><template v-if="grouped"> · 已分组</template></span>
     <template v-if="single"><button @click="open(single!)"><ArrowUpRight :size="14"/>打开</button><button @click="emit('edit',single!)">编辑</button><button :aria-pressed="inspector" @click="inspector=!inspector">详情</button><button @click="emit('remove',single!)">删除</button></template>
     <template v-if="shortcuts"><button @click="copySelection('cut')">剪切</button><button @click="copySelection('copy')">复制</button></template>
     <button v-if="clipboard" :disabled="pasting" @click="pasteSelection">粘贴 {{clipboard.ids.length}} 项</button>
     <SelectField v-if="selectedItems.length" aria-label="移动到工作区" :model-value="''" @change="emit('move',selectedIds,($event.target as HTMLSelectElement).value);($event.target as HTMLSelectElement).value=''"><option value="" disabled>移动到…</option><option v-for="w in workspaces.filter(w=>w.id!==currentSpace)" :key="w.id" :value="w.id">{{w.name}}</option></SelectField>
     <SelectField v-if="selectedItems.length&&selectedItems.every(i=>i.folder)" aria-label="移动文件夹到" :model-value="''" @change="emit('reparent',selectedIds,currentSpace,($event.target as HTMLSelectElement).value==='__root'?null:($event.target as HTMLSelectElement).value);($event.target as HTMLSelectElement).value=''"><option value="" disabled>移动目录…</option><option value="__root">根目录</option><option v-for="f in folders.filter(f=>!selected.includes(f.id)&&!selected.some(id=>folderDescendants(id,parents).includes(f.id)))" :key="f.id" :value="f.id">{{f.title}}</option></SelectField>
     <SelectField v-if="shortcuts" aria-label="移动到文件夹" :model-value="''" @change="emit('membership',selectedIds,($event.target as HTMLSelectElement).value==='__root'?null:($event.target as HTMLSelectElement).value);($event.target as HTMLSelectElement).value=''"><option value="" disabled>文件夹…</option><option value="__root">移出文件夹</option><option v-for="f in folders.filter(f=>f.id!==currentFolder)" :key="f.id" :value="f.id">{{f.title}}</option></SelectField>
    </footer>
   </main>
   <div v-if="preview" class="finder-look" @click.self="previewId=undefined">
    <section ref="card" tabindex="-1" role="dialog" aria-label="快速预览">
     <div class="finder-look-controls">
      <button aria-label="上一项" :disabled="visible.length<2" @click="stepPreview(-1)"><ChevronLeft :size="18"/></button>
      <button aria-label="下一项" :disabled="visible.length<2" @click="stepPreview(1)"><ChevronRight :size="18"/></button>
      <button aria-label="关闭预览" @click="previewId=undefined">×</button>
     </div>
     <div ref="previewContent" tabindex="0" aria-live="polite" aria-atomic="true">
      <span v-if="preview.folder" class="mac-folder-icon"><b>{{preview.mark}}</b></span>
      <span v-else class="mark" :style="{backgroundColor:preview.color}">{{preview.mark}}</span>
      <strong>{{preview.title}}</strong>
      <small>{{[space?.name,...breadcrumbs.map(i=>i.title)].join(' / ')}}</small>
      <span>{{details(preview)}}</span>
      <small v-if="preview.shortcut?.tags?.length">{{preview.shortcut.tags.join(' · ')}}</small>
     </div>
    </section>
   </div>
   <div v-if="contextMenu" ref="menuRoot" class="finder-context" role="menu" aria-label="Finder 操作菜单" :style="{left:contextMenu.x+'px',top:contextMenu.y+'px'}" @keydown="menuKeys">
    <template v-if="single"><button role="menuitem" @click="menuAction(()=>open(single!))">打开</button><button role="menuitem" @click="menuAction(()=>emit('edit',single!))">编辑</button><button role="menuitem" @click="menuAction(()=>inspector=true)">显示详情</button></template>
    <template v-if="shortcuts"><button role="menuitem" @click="menuAction(()=>copySelection('cut'))">剪切 <small>{{ mod }}X</small></button><button role="menuitem" @click="menuAction(()=>copySelection('copy'))">复制 <small>{{ mod }}C</small></button></template>
    <button role="menuitem" :disabled="!clipboard||pasting" @click="menuAction(pasteSelection)">粘贴 <small>{{ mod }}V</small></button>
    <button role="menuitem" :disabled="!history.undo" @click="menuAction(()=>emit('historyAction','undo'))">撤销</button><button role="menuitem" :disabled="!history.redo" @click="menuAction(()=>emit('historyAction','redo'))">重做</button>
    <button role="menuitem" @click="menuAction(createFolder)">新建文件夹</button>
    <button v-if="single" role="menuitem" class="danger" @click="menuAction(()=>emit('remove',single!))">删除</button>
   </div>
  </div>
 </WindowFrame>
</template>
<style scoped>
.finder-body { position: relative; display: flex; flex: 1; min-height: 0; }
.finder button { font: inherit; color: inherit; cursor: pointer; }
.finder aside {
 width: 180px; flex-shrink: 0; padding: 12px 9px; overflow: auto; overscroll-behavior: contain;
 background-color: var(--mac-sidebar); border-right: 1px solid var(--mac-separator);
}
.finder aside small { display: block; margin: 12px 8px 5px; color: var(--mac-muted); font-size: var(--mac-size-caption); font-weight: 600; }
.finder aside button { width: 100%; border: 0; background: none; padding: 7px 9px; text-align: left; }
.finder aside button.active { background: var(--mac-inactive-selection); font-weight: 500; }
.finder aside button:not(.active):hover { background: var(--bar-hover); }
.finder main { display: flex; flex: 1; flex-direction: column; min-width: 0; background: var(--mac-window); }
.finder nav, .finder footer {
 display: flex; align-items: center; gap: 8px; padding: 8px 10px; flex-wrap: wrap;
 background: var(--mac-toolbar);
}
.finder nav { border-bottom: 1px solid var(--mac-separator); }
.finder footer { gap: 6px; border-top: 1px solid var(--mac-separator); font-size: var(--mac-size-label); }
.finder footer > span { margin-right: auto; color: var(--mac-muted); }
.finder nav button, .finder footer button, .finder-toolgroup, .finder nav label {
 display: inline-flex; align-items: center; gap: 4px;
 border: 1px solid var(--mac-line); border-radius: var(--mac-radius-control);
 background: var(--mac-window); padding: 5px 8px;
}
.finder-toolgroup { padding: 0; gap: 0; flex: none; }
.finder nav .finder-toolgroup button { border: 0; border-radius: 0; padding: 5px 7px; height: 28px; background: transparent; }
.finder nav .finder-toolgroup button:first-child { border-radius: 5px 0 0 5px; }
.finder nav .finder-toolgroup button:last-child { border-radius: 0 5px 5px 0; }
.finder nav .finder-toolgroup button + button { border-left: 1px solid var(--mac-separator); }
.finder nav .finder-toolgroup button:focus-visible { outline-offset: -2px; }
.finder nav button:disabled, .finder footer button:disabled { color: var(--mac-disabled); opacity: 1; }
.finder :is(nav, footer) button:enabled:not([aria-pressed=true]):hover { background: var(--bar-hover); }
.finder nav .finder-toolgroup button[aria-pressed=true], .finder footer button[aria-pressed=true] {
 background: var(--mac-selection-soft); color: var(--mac-accent-ink); box-shadow: var(--mac-edge);
}
.finder nav .finder-create { width: 30px; height: 30px; justify-content: center; padding: 0; }
.finder nav label { margin-left: auto; padding: 0 7px; color: var(--mac-muted); border-color: var(--mac-field-line); }
.finder nav label:focus-within { outline: 2px solid var(--mac-focus); outline-offset: 1px; }
.finder nav label input { border: 0; padding: 5px; background: none; color: var(--mac-ink); width: 92px; }
.finder nav label input:focus-visible { outline: 0; }
.finder nav label input::placeholder { color: var(--mac-muted); }
.finder nav .select-field { width: 108px; --select-height: 30px; }
.finder footer .select-field { width: 112px; --select-height: 30px; }
.finder-breadcrumb {
 display: flex; align-items: center; overflow: auto; min-height: 30px; border-bottom: 1px solid var(--mac-separator);
 color: var(--mac-muted); font-size: var(--mac-size-label);
}
.finder-breadcrumb button { border: 0; background: none; white-space: nowrap; }
.finder-breadcrumb svg { flex: none; }

.finder-items {
 display: grid; grid-template-columns: repeat(auto-fill,minmax(100px,1fr)); align-content: start;
 gap: 6px; overflow: auto; overscroll-behavior: contain; flex: 1; padding: 14px;
}
.finder-items button {
 display: flex; flex-direction: column; align-items: center; gap: 5px;
 background: none; border: 0; border-radius: 7px; padding: 8px; min-width: 0;
}
.finder-items button span, .finder-inspector span {
 min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.finder-items button .finder-folder-icon { --folder-size: 44px; overflow: visible; flex: none; }
.finder-items img, .mark { width: 40px; height: 40px; object-fit: contain; flex: none; }
.mark { display: grid; place-items: center; color: var(--mac-desktop-label-ink); }
.finder-column-head {
 display: flex; justify-content: space-between; padding: 6px 16px; border-bottom: 1px solid var(--mac-line);
 color: var(--mac-muted); font-size: var(--mac-size-caption); font-weight: 600;
}
.finder-items.list { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; }
.finder-items.list button { flex-direction: row; gap: 9px; min-height: 29px; padding: 4px 8px; border-radius: 4px; }
.finder-items.list img, .finder-items.list .mark { width: 24px; height: 24px; font-size: var(--mac-size-label); }
.finder-items.list .finder-folder-icon { --folder-size: 24px; }
.finder-items.list .finder-name { flex: 1; text-align: left; }
.finder-type { flex: 0 0 64px; text-align: right; font-size: var(--mac-size-label); color: var(--mac-muted); }
.finder-items.list button:where(:nth-child(even)) { background: var(--mac-toolbar); }
.finder-items button:not([aria-pressed=true]):hover { background: var(--mac-selection-soft); }
.finder .finder-items button[aria-pressed=true] { background: var(--mac-inactive-selection); }
.finder.active .finder-items button[aria-pressed=true] { background: var(--mac-selection); color: var(--mac-selection-ink); }
.finder-items button[aria-pressed=true] .finder-type { color: inherit; }
.finder .drop-target { outline: 2px solid var(--mac-focus); outline-offset: -2px; background: var(--mac-selection-soft); }
.finder.active button.drop-target:is(.active,[aria-pressed=true]) { outline-color: var(--mac-selection-ink); }
.finder-items > p { grid-column: 1/-1; text-align: center; color: var(--mac-muted); }
.finder .finder-items > p button {
 margin: auto; min-height: 44px; padding: 8px 14px; justify-content: center;
 color: var(--mac-ink); background: var(--mac-selection-soft);
}
.finder .finder-items > p button:hover { color: var(--mac-selection-ink); background: var(--mac-selection); }
.finder-inspector { display: flex; gap: 8px; align-items: center; min-width: 0; border-top: 1px solid var(--mac-separator); padding: 8px 12px; }
.finder-inspector span { color: var(--mac-muted); }
.finder-context { position: absolute; z-index: 4; width: 174px; max-width: calc(100% - 8px); max-height: calc(100% - 8px); overflow: auto; }
.finder-context button {
 display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 29px;
 padding: 6px 9px; border: 0; background: none; border-radius: var(--mac-radius-menu-item); text-align: left;
}
@media (forced-colors: active) {
 .finder :is(button[aria-pressed=true], aside button.active) { outline: 1px solid Highlight; outline-offset: -1px; }
 .finder .drop-target { outline: 2px dashed Highlight; }
}
/* Keep the working area scrollable even with a selection and the keyboard open. */
.compact .finder aside { width: 136px; padding: 4px; }
.compact .finder aside button { min-height: 40px; overflow-wrap: anywhere; }
.compact .finder main { min-height: 0; }
.compact .finder :is(nav,footer,.finder-breadcrumb,.finder-inspector) {
 flex: none; flex-wrap: nowrap; gap: 5px; padding: 4px 8px;
 overflow: auto; overscroll-behavior-x: contain; scrollbar-width: thin;
}
.compact .finder :is(nav,footer) > * { flex: none; white-space: nowrap; }
.compact .finder :is(nav,footer) button, .compact .finder-items.list button { min-height: 38px; }
.compact .finder nav .finder-create { width: 38px; }
.compact .finder :is(nav,footer) .select-field { --select-height: 38px; }
.compact .finder nav label input { width: 118px; font-size: 16px; }
.compact .finder-inspector strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.compact .finder-items { padding: 8px; grid-template-columns: repeat(auto-fill,minmax(80px,1fr)); }
@media (max-width: 780px) {
 .finder-body { flex-direction: column; }
 .compact .finder aside {
  width: 100%; display: flex; align-items: center; gap: 4px; border: 0;
  border-bottom: 1px solid var(--mac-line); scrollbar-width: thin;
 }
 .finder aside small { margin: 0 4px; }
 .finder aside :is(small,button) { width: auto; flex: none; white-space: nowrap; }
}
@media (max-height: 480px) {
 .compact .finder-body { flex-direction: row; }
 .compact .finder aside { display: block; width: min(22vw, 138px); }
 .compact .finder aside button { width: 100%; white-space: normal; }
 .compact .finder-column-head { display: none; }
 .compact .finder main { overflow-y: auto; }
 .compact .finder-items { min-height: 92px; }
}
</style>
