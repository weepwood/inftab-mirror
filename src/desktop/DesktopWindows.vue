<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import FinderWindow from './FinderWindow.vue'
import MissionControl, { type MissionControlPreview } from '../shell/MissionControl.vue'
import { defineAsyncComponent } from 'vue'
import type { DesktopMutation, FinderClipboard } from './ownership'
import type { PanelPluginContext } from '../plugins/registry'
const ToolWindow=defineAsyncComponent(()=>import('./ToolWindow.vue'))
import type { LauncherItem } from '../types'
import type { HomeWorkspace } from '../data/homeWorkspaces'
import { folderParents } from '../data/folderTree'
import { readWindowSession, saveWindowSession } from './windowSession'
import { windowView, activateWindow, closeWindow, hideApplication, showApplication, quitApplication, minimizeApplication, matchesWindow, openWindow, updateWindow, maxWindows, reconcileWindowSpaces, type WindowRequest, type WindowView, type OverviewRequest, type DesktopWindow } from './windowManager'

const props = defineProps<{ request?: WindowRequest; context:PanelPluginContext; overviewRequest?:OverviewRequest; saveSpace:(id:string,name:string)=>boolean; history:{undo:boolean;redo:boolean}; mutate:(action:DesktopMutation)=>Promise<boolean>; items:LauncherItem[]; workspaces:HomeWorkspace[]; workspaceId:string; dark?:boolean; blocked?:boolean; wallpaper?:string }>()
const emit = defineEmits<{ open:[item:LauncherItem,event?:MouseEvent]; edit:[item:LauncherItem]; remove:[item:LauncherItem]; create:[workspaceId:string,parentId?:string]; switchWorkspace:[id:string]; running:[view:WindowView]; launch:[window:DesktopWindow]; overviewChange:[open:boolean]; editLayout:[]; moveSpace:[id:string,direction:-1|1]; removeSpace:[id:string] }>()
const state=ref(readWindowSession(props.workspaces,props.items.filter(i=>i.folder).map(i=>i.id))), overview=ref(false), limit=ref(false)
// The app visibility list is memory-only. Hiding an app never writes a session.
watch(() => state.value.windows, () => saveWindowSession(state.value))
const clipboard=ref<FinderClipboard>(),pasting=ref(false)
const view = computed(() => windowView(state.value, props.workspaceId, props.workspaces))
const overviewWindows = computed(() => {
  const { app, step } = props.overviewRequest ?? {}
  return step !== undefined ? view.value.apps : app ? view.value.forApp(app) : view.value.windows
})
function previewItems(space:HomeWorkspace){
 const members=new Set(props.items.filter(i=>i.folder&&space.itemIds.includes(i.id)).flatMap(i=>i.folder!.shortcutIds))
 const parents=folderParents(props.items.flatMap(i=>i.folder?[i.folder]:[]),space)
 return space.itemIds.filter(id=>!members.has(id)&&!parents.has(id)).slice(0,30).map((id,index)=>{
  const point=space.desktop?.positions[id]
  return {id,x:point?Math.min(94,Math.max(0,point.x/1440*100)):5+index%6*15,y:point?Math.min(85,Math.max(0,point.y/900*100)):8+Math.floor(index/6)*16}
 })
}
const previews = computed<Record<string, MissionControlPreview[]>>(() => Object.fromEntries(props.workspaces.map(space => [space.id, previewItems(space)])))
watch(()=>props.workspaces.map(w=>w.id),ids=>{state.value=reconcileWindowSpaces(state.value,ids,ids[0]??props.workspaceId)})
function moveWindowToSpace(id:number, spaceId:string) {
  if (!props.workspaces.some(space => space.id === spaceId)) return
  state.value=updateWindow(state.value,id,{spaceId})
}
watch(view, value => emit('running', value), { immediate: true })
let overviewTrigger:HTMLElement|undefined
function openOverview(){
 if(props.blocked)return
 overviewTrigger=document.activeElement instanceof HTMLElement?document.activeElement:undefined
 overview.value=true
 emit('overviewChange',true)
}
function closeOverview(restore=false){
 if(!overview.value)return
 overview.value=false
 emit('overviewChange',false)
 const trigger=overviewTrigger;overviewTrigger=undefined
 if(restore)void nextTick(()=>{
   const target=trigger?.isConnected && trigger!==document.body && !trigger.closest('[inert],[aria-hidden=true]') ? trigger : document.querySelector<HTMLElement>('.mission-control-trigger')
   target?.focus({preventScroll:true})
 })
}
function overviewOutside(event:PointerEvent){
 const root=document.querySelector('.mission-control')
 if(overview.value&&root&&!root.contains(event.target as Node))closeOverview()
}
watch(()=>props.overviewRequest,value=>{if(value){if(overview.value)closeOverview(true);else openOverview()}},{immediate:true})
watch(()=>props.blocked,value=>{if(value)closeOverview()})
watch(()=>props.workspaceId,()=>closeOverview(true))
onMounted(()=>document.addEventListener('pointerdown',overviewOutside,true))
onBeforeUnmount(()=>document.removeEventListener('pointerdown',overviewOutside,true))
watch(() => props.request, request => {
  if (!request) return
  closeOverview()
  limit.value = false
  const { action, app } = request
  if (action) {
    const id = view.value.active
    if (action === 'quit' && app) state.value = quitApplication(state.value, app)
    if (action === 'hide' && app) state.value = hideApplication(state.value, app)
    if (action === 'show' && app) {
      const target = view.value.apps.find(w => w.app === app)
      // Showing an app alone must not restore an explicitly minimized window.
      if (target && !target.minimized) activate(target.id)
      else state.value = showApplication(state.value, app)
    }
    if (action === 'minimize' && id) minimize(id)
    if (action === 'maximize' && id) maximize(id)
  } else if (request.windowId) {
    activate(request.windowId)
  } else {
    const next = openWindow(state.value, request)
    const opened = next.windows.at(-1)
    // At capacity the manager keeps all eight windows, including minimized ones.
    limit.value = !opened || !matchesWindow(opened, request)
    if (limit.value || !opened) return
    if (next.nextId !== state.value.nextId) emit('launch', opened)
    state.value = next
    if (opened.spaceId !== props.workspaceId) emit('switchWorkspace', opened.spaceId)
  }
  focusActive()
}, { immediate: true })
function focusActive() {
  // Reopening the frontmost app does not change its active flag. Return keyboard
  // focus from the menu or Dock without stealing focus from a targeted control.
  void nextTick(() => {
    const frame = document.querySelector<HTMLElement>('.window-frame.active')
    if (frame && !frame.closest('[inert]') && !frame.contains(document.activeElement)) frame.focus({ preventScroll: true })
    else if (!frame && document.activeElement === document.body) document.getElementById('main-content')?.focus()
  })
}
function activate(id:number){
 const target=state.value.windows.find(w=>w.id===id)
 if(target&&target.spaceId!==props.workspaceId)emit('switchWorkspace',target.spaceId)
 state.value=activateWindow(state.value,id)
 if(overview.value){
   closeOverview()
   focusActive()
 }
}
function moveSpace(id:string,direction:-1|1){ emit('moveSpace',id,direction) }
function removeSpace(id:string){ emit('removeSpace',id) }
function close(id:number){state.value=closeWindow(state.value,id);limit.value=false;if(!state.value.windows.length)closeOverview()}
function minimize(id:number){state.value=updateWindow(state.value,id,{minimized:true})}
// FinderWindow and ToolWindow forward this additional listener to their single WindowFrame root.
function minimizeApp(window:DesktopWindow){state.value=minimizeApplication(state.value,window.panelId??'finder')}
function maximize(id:number){const w=state.value.windows.find(w=>w.id===id);if(w)state.value=updateWindow(state.value,id,{maximized:!w.maximized})}
function browse(id:number,workspaceId:string,folderId?:string){state.value=updateWindow(state.value,id,{browseWorkspaceId:workspaceId,browseFolderId:folderId})}
function title(id:number,value:string){state.value=updateWindow(state.value,id,{title:value})}
function historyAction(kind:'undo'|'redo'){void props.mutate({kind})}
function forwardOpen(item:LauncherItem,event?:MouseEvent){emit('open',item,event)}
function reparent(ids:string[],workspaceId:string,folderId:string|null){void props.mutate({kind:'reparent',ids,workspaceId,folderId})}
function createFolder(id:string,parentId?:string){emit('create',id,parentId)}
function forwardMove(ids:string[],id:string){void props.mutate({kind:'move',ids,workspaceId:id})}
function forwardMembership(ids:string[],id:string|null){void props.mutate({kind:'membership',ids,folderId:id})}
async function paste(workspaceId:string,folderId:string|null){
 if(!clipboard.value||pasting.value)return
 const value=clipboard.value
 pasting.value=true
 try{if(await props.mutate({kind:'paste',clipboard:value,workspaceId,folderId})&&value.mode==='cut'&&clipboard.value===value)clipboard.value=undefined}
 finally{pasting.value=false}
}
</script>
<template>
 <div class="desktop-windows" :inert="blocked || undefined" :class="{dark}">
  <div :inert="overview || undefined">
  <template v-for="(window,index) in view.windows" :key="window.id">
  <ToolWindow v-if="window.panelId" :panel-id="window.panelId" :target-id="window.targetId" :target-sequence="window.sequence" :context="context" :dark="dark" :active="window.id===view.active" :blocked="blocked || overview" :hidden="window.hidden || window.spaceId!==workspaceId" :minimized="window.minimized" :maximized="window.maximized" :cascade="window.cascade" :layer="index+1" @activate="activate(window.id)" @close="close(window.id)" @minimize="minimize(window.id)" @minimize-app="minimizeApp(window)" @maximize="maximize(window.id)" />
  <FinderWindow v-else :history="history" @history-action="historyAction" :clipboard="clipboard" :pasting="pasting" @clipboard="clipboard=$event" @paste="paste" :items="items" :workspaces="workspaces" :workspace-id="window.workspaceId" :folder-id="window.folderId" :browse-workspace-id="window.browseWorkspaceId" :browse-folder-id="window.browseFolderId" @location="(workspaceId:string,folderId?:string)=>browse(window.id,workspaceId,folderId)" :dark="dark" :active="window.id===view.active" :blocked="blocked || overview" :hidden="window.hidden || window.spaceId!==workspaceId" :minimized="window.minimized" :maximized="window.maximized" :cascade="window.cascade" :layer="index+1" @activate="activate(window.id)" @close="close(window.id)" @minimize="minimize(window.id)" @minimize-app="minimizeApp(window)" @maximize="maximize(window.id)" @title="title(window.id,$event)" @open="forwardOpen" @edit="emit('edit',$event)" @remove="emit('remove',$event)" @move="forwardMove" @membership="forwardMembership" @reparent="reparent" @create="createFolder" />
  </template>
  </div>
  <MissionControl v-if="overview" :save-space="saveSpace" :workspaces="workspaces" :active-id="workspaceId" :windows="overviewWindows" :step="overviewRequest?.step" :filtered-app="!!overviewRequest?.app" :items="items" :previews="previews" :wallpaper="wallpaper"
    @close="closeOverview(true)" @select="emit('switchWorkspace',$event);closeOverview(true)" @activate="activate" @move-window="moveWindowToSpace"
    @edit-layout="closeOverview(true);emit('editLayout')" @move-space="moveSpace" @remove-space="removeSpace" />
  <p v-if="limit" role="status" class="window-limit">最多打开 {{maxWindows}} 个窗口，请先关闭一个。</p>
 </div>
</template>
<style scoped>
.desktop-windows{position:fixed;inset:0;pointer-events:none}
.desktop-windows:has(.mission-control){z-index:30}
.window-limit{position:absolute;z-index:20;pointer-events:auto;color:var(--mac-ink);background:var(--mac-menu);border:1px solid var(--mac-line);border-radius:var(--mac-radius-popover);box-shadow:var(--mac-shadow);backdrop-filter:blur(20px) saturate(140%)}
.window-limit{left:12px;bottom:130px;padding:10px;max-width:calc(100vw - 24px)}
</style>
