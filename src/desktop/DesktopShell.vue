<script setup lang="ts">
import { computed, ref, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { maxDockItems, type LauncherItem } from '../types'
import { navigateMenu } from '../components/menuNavigation'
import { BuiltinIcon, launcherLabel } from '../components/launcherIcons'
import { folderParents } from '../data/folderTree'
import { describeDockDrop, dockPointerTarget, setDockDragData, type DockDropHandler } from '../data/dockDrop'
import type { HomeWorkspace } from '../data/homeWorkspaces'
import { useCompactShell, useDockPreview } from '../shell/shellState'
import { cell, arrangeDesktop, projectGrid, resolvePoints, fitPoint, freshLayout, normalizeLayout, translateGroup, type Point, type DesktopLayout } from './layout'
const compact = useCompactShell()
const dropTarget = useDockPreview()
const props = defineProps<{items: LauncherItem[]; workspaceId: string; workspaces?: HomeWorkspace[]; layout?: DesktopLayout; pinned?:string[]; dockDrop?:DockDropHandler; blocked?:boolean; showNames?:boolean}>()
const emit = defineEmits<{open: [item: LauncherItem, event?: MouseEvent]; edit: [item: LauncherItem]; layout: [layout: DesktopLayout]; order:[ids:string[]]; finder:[]; create:[]; remove:[item:LauncherItem]; membership:[item:LauncherItem,folderId:string]; moveWorkspace:[ids:string[],workspaceId:string]; membershipBatch:[ids:string[],folderId:string|null]; deleteBatch:[ids:string[]]; run:[command:string]; pin:[id:string]}>()
const surface = ref<HTMLElement>()
const selected = ref<string[]>([])
const announcement = ref('')
const visibleItems=computed(()=>{const parents=folderParents(props.items.flatMap(i=>i.folder?[i.folder]:[]),{id:props.workspaceId,name:'',itemIds:props.items.map(i=>i.id)});return props.items.filter(i=>!parents.has(i.id))})
const menu = ref<{x:number;y:number;item?:LauncherItem}>()
const menuRoot=ref<HTMLElement>()
const isPinned = computed(() => menu.value?.item && props.pinned?.includes(menu.value.item.id))
const dockFull = computed(() => !isPinned.value && (props.pinned?.length ?? 0) >= maxDockItems)
const selectedItems = computed(() => visibleItems.value.filter(item => selected.value.includes(item.id)))
const movableItems = computed(() => selectedItems.value.filter(item => item.shortcut || item.folder))
const selectedLinks = computed(() => selectedItems.value.filter(item => item.shortcut))
const folderTargets = computed(() => visibleItems.value.filter(item => item.folder && !selected.value.includes(item.id)))
let menuTrigger:HTMLElement|undefined
const marquee=ref<{x:number;y:number;endX:number;endY:number}>()
let marqueePointer:number|undefined,marqueeOwner:HTMLElement|undefined
function boxStart(e:PointerEvent){
 if(props.blocked||press||e.button!==0||e.target!==e.currentTarget)return
 selected.value=[];closeMenu()
 // Touch scroll is not a mouse selection gesture.
 if(compact.value||e.pointerType==='touch')return
 const el=surface.value;if(!el)return
 const r=el.getBoundingClientRect(),x=e.clientX-r.left+el.scrollLeft,y=e.clientY-r.top+el.scrollTop
 marquee.value={x,y,endX:x,endY:y};marqueePointer=e.pointerId;marqueeOwner=e.currentTarget as HTMLElement
 marqueeOwner.setPointerCapture(e.pointerId)
}
function boxMove(e:PointerEvent){if(!marquee.value||e.pointerId!==marqueePointer||!surface.value)return;const r=surface.value.getBoundingClientRect();const m=marquee.value;m.endX=e.clientX-r.left+surface.value.scrollLeft;m.endY=e.clientY-r.top+surface.value.scrollTop;selected.value=positions.value.filter(p=>p.point.x<Math.max(m.x,m.endX)&&p.point.x+cell>Math.min(m.x,m.endX)&&p.point.y<Math.max(m.y,m.endY)&&p.point.y+cell>Math.min(m.y,m.endY)).map(p=>p.item.id)}
function boxEnd(e?:PointerEvent){
 if(e&&e.pointerId!==marqueePointer)return
 const owner=marqueeOwner,pointer=marqueePointer
 marquee.value=undefined;marqueePointer=undefined;marqueeOwner=undefined
 if(owner&&pointer!==undefined&&owner.hasPointerCapture(pointer))owner.releasePointerCapture(pointer)
}
const failedIcons = ref<Record<string,string>>({})
// Parent keys this component by workspace ID; each space has an independent record.
const fallback = legacyLayout() ?? freshLayout()
const layout = computed(() => props.layout ?? fallback)
function update(next: DesktopLayout) { emit('layout', next) }
function arrangeRight(byName = false) {
  if (dragging) return
  update(arrangeDesktop(layout.value, visibleItems.value, width.value, height.value, byName))
}
function legacyLayout() {
  if (props.layout) return
  try {
    const raw = localStorage.getItem('inftab.desktop.v1.' + encodeURIComponent(props.workspaceId))
    if (raw) return normalizeLayout(JSON.parse(raw))
  } catch { /* invalid legacy data is ignored */ }
}
const width = ref(960)
const height = ref(480)
const visibleIds = computed(() => visibleItems.value.map(i => i.id))
const resolved = computed(() => compact.value
  ? projectGrid(visibleIds.value, width.value)
  : resolvePoints(visibleIds.value, layout.value.positions, width.value, height.value))
const positions = computed(() => visibleItems.value.map(item => ({item,point:resolved.value[item.id]!})))
function dropIndex(point: Point) {
  return positions.value.findIndex(p => Math.abs(p.point.x - point.x) < cell / 2 && Math.abs(p.point.y - point.y) < cell / 2)
}
function moveInGrid(id: string, target: number) {
  const order = [...visibleIds.value]
  const from = order.indexOf(id)
  if (from < 0 || target < 0 || target >= order.length || from === target) return
  order.splice(from, 1)
  order.splice(target, 0, id)
  emit('order', order)
}
const renderedHeight = computed(() => Math.max(height.value,...positions.value.map(p=>p.point.y+cell)))
let observer: ResizeObserver | undefined
type DragMember = { id:string; el:HTMLElement }
let dragging: {id:string; x:number; y:number; delta:Point; source:Record<string,Point>; members:DragMember[]} | undefined
const holdMs=180,touchHoldMs=450,moveThreshold=5
type Press={pointer:number;button:number;item:LauncherItem;el:HTMLElement;x:number;y:number;at:number;travelled:boolean;touch?:boolean;timer?:ReturnType<typeof setTimeout>}
let press:Press|undefined
let suppressClick=false
let pendingPointerContext=false
const moving=ref(false),touchArrange=ref(false)
// Snap from the same right edge as unsaved icons, even at fractional grid widths.
function landingPoint(p: Point) {
  const right = width.value - cell
  if (!layout.value.snap) return fitPoint(p, width.value, renderedHeight.value)
  const point = fitPoint({x:right-p.x, y:p.y}, width.value, renderedHeight.value, true)
  return {x:Math.max(0, right-point.x), y:point.y}
}
function occupied(id:string, point:Point) {
  return positions.value.some(p => p.item.id !== id && Math.abs(p.point.x-point.x)<cell && Math.abs(p.point.y-point.y)<cell)
}
function selectedGroup(id:string) {
  return selected.value.includes(id) ? [id,...selected.value.filter(candidate=>candidate!==id&&resolved.value[candidate])] : [id]
}
function commitPositions(moved:Record<string,Point>){
  // Materialize the visible baseline before moving: unsaved defaults must
  // not fill the vacated cell and shift unrelated icons.
  const next={...resolved.value,...layout.value.positions,...moved}
  const candidate=resolvePoints(visibleIds.value,next,width.value,renderedHeight.value)
  if(positions.value.some(({item,point})=>{
    const expected=moved[item.id]??point,actual=candidate[item.id]
    return !actual||actual.x!==expected.x||actual.y!==expected.y
  }))return
  update({...layout.value,positions:next})
}
function groupPoints(ids:string[]) {
  return Object.fromEntries(ids.map(id=>[id,resolved.value[id]!]))
}
function saveMove(ids:string[], delta:Point, destination?:Point) {
  const id=ids[0]!, start=resolved.value[id]!
  const moved=ids.length===1
    ? {[id]:landingPoint(destination ?? {x:start.x+delta.x,y:start.y+delta.y})}
    : translateGroup(groupPoints(ids),delta,width.value,renderedHeight.value,layout.value.snap)
  const point=moved[id]!
  // A rigid group shares one delta. commitPositions checks every member for collisions.
  if(point.x!==start.x||point.y!==start.y)commitPositions(moved)
}
function restoreDrag(members:DragMember[]) {
  dropTarget.value=undefined
  // The underlying transform follows Vue's resolved layout, including a successful
  // commit on the next tick. Only the live preview overrides it.
  for(const {el} of members){
    const {transform}=el.style
    el.style.transform=el.style.zIndex=''
    delete el.dataset.drop
    if(window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches)
      el.animate?.([{transform,offset:0}],{duration:190,easing:'cubic-bezier(.2,.86,.32,1.07)'})
  }
}
function activate(item: LauncherItem, event: MouseEvent) {
  if(props.blocked)return
  if(event.detail!==0&&suppressClick){suppressClick=false;return}
  if(touchArrange.value&&event.detail!==0){selected.value=[item.id];return}
  if(event.ctrlKey||event.metaKey||event.shiftKey){
    selected.value=selected.value.includes(item.id)?selected.value.filter(id=>id!==item.id):[...selected.value,item.id]
    return
  }
  // A double click is one activation, not two browser tabs or requests.
  if(event.button===0&&event.detail>1)return
  selected.value=[item.id]
  closeMenu()
  emit('open',item,event)
}
function startDockDrag(event: DragEvent, item: LauncherItem) {
  if (props.blocked || compact.value || !layout.value.snap || touchArrange.value) {
    event.preventDefault()
    return
  }
  // Native dragging takes over the mouse and may swallow the icon's pointerup.
  if (press?.button === 0) cancelDrag()
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    setDockDragData(event.dataTransfer, item.id)
  }
}
function pointerStart(event:PointerEvent,item:LauncherItem){
  if(props.blocked||press||marquee.value||![0,2].includes(event.button))return
  closeMenu()
  const el=event.currentTarget as HTMLElement
  suppressClick=false
  press={pointer:event.pointerId,button:event.button,item,el,x:event.clientX,y:event.clientY,at:performance.now(),travelled:false,touch:event.pointerType==='touch'}
  const p=press
  if(p.button===0 && (p.touch || compact.value) && !touchArrange.value)p.timer=setTimeout(()=>{
    if(press!==p||p.travelled||props.blocked)return
    suppressClick=true;selected.value=[item.id]
    openMenu(p.x,p.y,item,el,false)
  },touchHoldMs)
  if(event.button===2){
    pendingPointerContext=true
    event.preventDefault();event.stopPropagation()
    el.focus({preventScroll:true})
    if(!selected.value.includes(item.id))selected.value=[item.id]
  }
  try{el.setPointerCapture(event.pointerId)}catch{/* pointer already cancelled */}
}
function dockAt(p:Press, event:PointerEvent) {
  if(p.button===0 && props.dockDrop)return dockPointerTarget(document.elementFromPoint(event.clientX,event.clientY),event.clientX)
}
function pointerMove(event:PointerEvent){
  const p=press
  if(!p||p.pointer!==event.pointerId)return
  const dx=event.clientX-p.x,dy=event.clientY-p.y
  const delta={x:dx,y:dy}
  if(Math.hypot(dx,dy)>=moveThreshold)p.travelled=true
  if(compact.value && p.button===2)return
  const freeDrag=p.button===0&&(p.touch||compact.value?touchArrange.value:!layout.value.snap)
  if(p.button===0){
    if(p.travelled){
      suppressClick=true
      clearTimeout(p.timer)
      if((p.touch||compact.value)&&!touchArrange.value)closeMenu()
    }
    if(!freeDrag)return
  }
  if(!(event.buttons&(freeDrag?1:2))){cancelDrag();return}
  if(!dragging){
    if(!p.travelled||(!freeDrag&&performance.now()-p.at<holdMs))return
    if(compact.value||freeDrag&&!selected.value.includes(p.item.id))selected.value=[p.item.id]
    if(!resolved.value[p.item.id])return cancelDrag()
    const members=selectedGroup(p.item.id).flatMap(id=>{
      const el=id===p.item.id?p.el:surface.value?.querySelector<HTMLElement>('[data-item-id="'+CSS.escape(id)+'"]')
      return el?[{id,el}]:[]
    })
    dragging={id:p.item.id,x:0,y:0,delta,source:groupPoints(members.map(m=>m.id)),members}
    moving.value=true
    for(const {el} of members){
      el.getAnimations?.().forEach(animation=>animation.cancel())
      el.style.zIndex='2'
    }
  }
  const d=dragging,point=d.source[d.id]!
  dropTarget.value=dockAt(p,event)
  d.x=point.x+dx;d.y=point.y+dy;d.delta=delta
  const preview=translateGroup(d.source,d.delta,width.value,renderedHeight.value)
  for(const member of d.members){
    const pos=preview[member.id];if(!pos)continue
    member.el.style.transform='translate('+pos.x+'px,'+pos.y+'px)'
    if(d.members.length===1&&p.button===0){
      if(compact.value){
        const index = dropIndex(d)
        member.el.dataset.drop = index >= 0 && visibleIds.value[index] !== d.id ? 'ready' : 'blocked'
        continue
      }
      member.el.dataset.drop=occupied(d.id,landingPoint(d))?'blocked':'ready'
    }
  }
}
function releasePress(p:Press){
  clearTimeout(p.timer);press=undefined
  try{if(p.el.hasPointerCapture(p.pointer))p.el.releasePointerCapture(p.pointer)}catch{/* detached */}
}
function pointerEnd(event:PointerEvent){
  const p=press
  if(!p||p.pointer!==event.pointerId)return
  const d=dragging
  dragging=undefined;moving.value=false
  releasePress(p)
  if(p.button===0&&!d){
    if(p.touch&&!touchArrange.value&&!p.travelled&&performance.now()-p.at>=touchHoldMs){
      suppressClick=true;event.preventDefault();event.stopPropagation()
      if(!menu.value)openMenu(p.x,p.y,p.item,p.el,false)
    }
    return
  }
  event.preventDefault();event.stopPropagation()
  if(!d){
    if(!p.travelled)openMenu(event.clientX,event.clientY,p.item,p.el)
    return
  }
  const dock=dockAt(p,event)
  if(dock && props.dockDrop)announcement.value=describeDockDrop(p.item.title,props.dockDrop(d.id,dock.id,dock.after))
  else if(compact.value)moveInGrid(d.id, dropIndex(d))
  else{
    const target=p.button===2&&d.members.length===1&&p.item.shortcut&&positions.value.find(q=>q.item.id!==d.id&&q.item.folder&&Math.abs(q.point.x-d.x)<40&&Math.abs(q.point.y-d.y)<40)
    if(target)emit('membership',p.item,target.item.id)
    else saveMove(d.members.map(m=>m.id),d.delta,d)
  }
  restoreDrag(d.members)
}
function pointerCancel(event:PointerEvent){if(press?.pointer===event.pointerId)cancelDrag()}
function keyMove(event: KeyboardEvent,id: string) {
  if(props.blocked||press)return
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();selected.value=visibleItems.value.map(i=>i.id);return}
  if(event.key===' '){event.preventDefault();selected.value=selected.value.includes(id)?selected.value.filter(i=>i!==id):[...selected.value,id];return}
  if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){event.preventDefault();event.stopPropagation();const el=event.currentTarget as HTMLElement,r=el.getBoundingClientRect();openMenu(r.left,r.bottom,visibleItems.value.find(i=>i.id===id),el);return}
  if(event.ctrlKey&&event.key==='ArrowUp')return
  if(!event.altKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
    event.preventDefault();event.stopPropagation()
    const p=resolved.value[id];if(!p)return
    const dx=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0,dy=event.key==='ArrowDown'?1:event.key==='ArrowUp'?-1:0
    const candidates=positions.value.filter(q=>(q.point.x-p.x)*dx+(q.point.y-p.y)*dy>0).sort((a,b)=>Math.hypot(a.point.x-p.x,a.point.y-p.y)-Math.hypot(b.point.x-p.x,b.point.y-p.y))
    const next=candidates[0]?.item.id;if(next){surface.value?.querySelector<HTMLElement>('[data-item-id="'+CSS.escape(next)+'"]')?.focus();selected.value=event.shiftKey?[...new Set([...selected.value,id,next])]:[next]}return
  }
  if (!event.altKey || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return
  event.preventDefault(); event.stopPropagation()
  if (!resolved.value[id]) return
  if (compact.value) {
    const step = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? Math.max(1, Math.floor(width.value / cell)) : 1
    moveInGrid(id, visibleIds.value.indexOf(id) + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -step : step))
    return
  }
  const step = layout.value.snap ? cell : 8
  const dx=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0
  const dy=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0
  saveMove(selectedGroup(id),{x:dx,y:dy})
}
onMounted(() => {
  const root = surface.value
  if (!root) return
  const measure = () => { const w=root.clientWidth || 960, h=root.clientHeight || 480; if(w!==width.value || h!==height.value) blur(); width.value=w; height.value=h }
  measure()
  if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(measure); observer.observe(root) }
})
function cancelDrag() {
  const p=press,d=dragging
  dragging=undefined;moving.value=false
  if(p){if(p.button===0)suppressClick=true;releasePress(p)}
  if(d)restoreDrag(d.members)
}
function closeMenu(restore=false){
  if(!menu.value)return
  const trigger=menuTrigger
  menu.value=undefined;menuTrigger=undefined
  if(restore&&trigger?.isConnected)trigger.focus({preventScroll:true})
}
function cancelKey(event:KeyboardEvent){
  if(event.key!=='Escape'||(!press&&!menu.value&&!marquee.value&&!touchArrange.value))return
  event.preventDefault();event.stopImmediatePropagation()
  if(!menu.value&&!press)touchArrange.value=false
  cancelDrag();boxEnd();closeMenu(true)
}
function openMenu(x:number,y:number,item?:LauncherItem,trigger?:HTMLElement,focus=true){
  if(props.blocked)return
  if(item&&!selected.value.includes(item.id))selected.value=[item.id]
  menuTrigger=trigger
  menu.value={x,y,item}
  void nextTick(()=>{
    const root=menuRoot.value
    if(!root||!menu.value)return
    const r=root.getBoundingClientRect()
    const inset = compact.value ? surface.value?.closest('.desktop-layer')?.getBoundingClientRect() : undefined
    const top = inset ? document.querySelector('.menu-bar')?.getBoundingClientRect().bottom ?? 0 : 0
    menu.value.x=Math.max(inset?.left ?? 4, Math.min(menu.value.x, (inset?.right ?? innerWidth) - r.width - 4))
    menu.value.y=Math.max(top + 4, Math.min(menu.value.y, innerHeight - r.height - 4))
    if(focus)root.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true})
  })
}
function context(event:MouseEvent,item?:LauncherItem){
  // A right press leaves the decision to pointerEnd, including after a drag.
  // Its native contextmenu can arrive on either side of pointerup.
  if(pendingPointerContext){pendingPointerContext=false;return}
  // WebKit can omit pointerdown on the first right click after native dragging.
  if(item && (press || marquee.value || event.button!==2 || menuTrigger===event.currentTarget ||
    ('pointerType' in event && event.pointerType==='touch')))return
  openMenu(event.clientX,event.clientY,item,item ? event.currentTarget as HTMLElement : surface.value)
}
function menuAction(action:()=>void){closeMenu(true);action()}
function openMenuItem(){const item=menu.value?.item;menuAction(()=>{if(item)emit('open',item)})}
function pinMenuItem(){const item=menu.value?.item;menuAction(()=>{if(item)emit('pin',item.id)})}
function editMenuItem(remove=false){const item=menu.value?.item;menuAction(()=>{if(item){if(remove)emit('remove',item);else emit('edit',item)}})}
function deleteSelected(){const ids=movableItems.value.map(item=>item.id);if(ids.length)menuAction(()=>emit('deleteBatch',ids))}
function moveSelected(workspaceId:string){const ids=movableItems.value.map(item=>item.id);if(ids.length)menuAction(()=>emit('moveWorkspace',ids,workspaceId))}
function membershipSelected(folderId:string|null){const ids=selectedLinks.value.map(item=>item.id);if(ids.length)menuAction(()=>emit('membershipBatch',ids,folderId))}

function outside(event:PointerEvent){
  pendingPointerContext=false
  if(menu.value&&!menuRoot.value?.contains(event.target as Node))closeMenu()
  // This runs in capture before pointerStart. A new press can reuse the mouse ID.
  if(press)cancelDrag()
  if(marquee.value&&event.pointerId!==marqueePointer)boxEnd()
}
function blur(){cancelDrag();boxEnd();closeMenu()}
function finishArrange(){blur();touchArrange.value=false}
// A tap after a drag can end without a synthesized click. Touchend still
// targets the original button even when the finger has moved off it.
function finishTouch(event:TouchEvent){
  if(event.touches.length || event.changedTouches.length!==1)return
  const point=event.changedTouches[0]!
  const button=event.currentTarget as HTMLButtonElement
  if(!button.contains(document.elementFromPoint(point.clientX,point.clientY)))return
  // Only suppress the compatibility click when removing the button under the finger.
  if(event.cancelable)event.preventDefault()
  finishArrange()
}
function ancestorScroll(e:Event){if(e.target instanceof Element&&surface.value&&e.target.contains(surface.value))blur()}
watch([compact,()=>props.blocked],finishArrange)
onMounted(()=>{
 window.addEventListener('blur',blur)
 window.addEventListener('keydown',cancelKey,true)
 document.addEventListener('pointerdown',outside,true)
 document.addEventListener('scroll',ancestorScroll,true)
})
onBeforeUnmount(()=>{
 blur();observer?.disconnect()
 window.removeEventListener('blur',blur)
 window.removeEventListener('keydown',cancelKey,true)
 document.removeEventListener('pointerdown',outside,true)
 document.removeEventListener('scroll',ancestorScroll,true)
})
watch(visibleIds, (ids, previous) => {
  if (press && (compact.value && (ids.length !== previous.length || ids.some((id,i) => previous[i] !== id))
    || !ids.includes(press.item.id) || dragging?.members.some(member=>!ids.includes(member.id)))) cancelDrag()
  selected.value=selected.value.filter(id=>ids.includes(id))
})
</script>
<template>
  <section class="desktop-shell" :class="{'is-moving':moving,'hide-names':showNames===false,'touch-arrange':touchArrange}" aria-label="自由桌面">
    <span class="visually-hidden" role="status">{{ announcement }}</span>
    <button v-if="touchArrange" type="button" class="finish-arrange" @touchend="finishTouch" @click="finishArrange">完成排布</button>
    <div ref="surface" tabindex="-1" class="desktop-surface" @click.self="selected=[];closeMenu()" @scroll.passive="cancelDrag();boxEnd();closeMenu()" @mousedown="!press && (pendingPointerContext=false)" @contextmenu.self.prevent="context($event)">
      <div class="desktop-canvas" @dblclick.self="emit('run','launchpad')" @pointerdown="boxStart" @pointermove="boxMove" @pointerup="boxEnd" @pointercancel="boxEnd" @lostpointercapture="boxEnd" @contextmenu.self.prevent="context($event)" :style="{height: renderedHeight+'px'}">
        <button v-if="!visibleItems.length" type="button" class="launcher-empty" tabindex="-1" @click="emit('finder')">桌面为空，打开 Finder</button>
        <button v-for="{item,point} in positions" :key="item.id" type="button" class="desktop-icon" :class="{selected:selected.includes(item.id)}" :data-item-id="item.id" :style="{'--position':'translate('+point.x+'px,'+point.y+'px)'}" :aria-label="launcherLabel(item)" :aria-pressed="selected.includes(item.id)" :draggable="!compact && layout.snap && !touchArrange" @dragstart="startDockDrag($event,item)" @pointerdown="pointerStart($event,item)" @pointermove="pointerMove" @pointerup="pointerEnd" @pointercancel="pointerCancel" @lostpointercapture="pointerCancel" @click="activate(item,$event)" @auxclick.middle.prevent="activate(item,$event)" @auxclick.right.prevent @contextmenu.stop.prevent="context($event,item)" @keydown="keyMove($event,item.id)">
          <span class="desktop-symbol" :class="{builtin:item.action}" :data-action="item.action" :style="{background:item.action ? undefined : item.color}">
            <span v-if="item.folder" class="mac-folder mac-folder-icon" aria-hidden="true"></span>
            <BuiltinIcon v-else-if="item.action" :item="item" :size="30" />
            <img v-else-if="item.icon && failedIcons[item.id]!==item.icon" :src="item.icon" alt="" draggable="false" @error="failedIcons[item.id]=item.icon!"/>
            <span v-else>{{item.mark}}</span>
          </span>
          <span v-if="showNames!==false" class="desktop-label">{{item.title}}</span>
        </button>
        <div v-if="marquee" class="desktop-marquee" :style="{left:Math.min(marquee.x,marquee.endX)+'px',top:Math.min(marquee.y,marquee.endY)+'px',width:Math.abs(marquee.endX-marquee.x)+'px',height:Math.abs(marquee.endY-marquee.y)+'px'}"/>
      </div>
    </div>
    <div v-if="menu" ref="menuRoot" class="desktop-menu" @keydown="navigateMenu" @focusout="!menuRoot?.contains($event.relatedTarget as Node)&&closeMenu()" :style="{left:menu.x+'px',top:menu.y+'px'}" role="menu">
      <template v-if="menu.item">
        <button role="menuitem" @click="openMenuItem">打开</button>
        <button role="menuitem" :disabled="dockFull" @click="pinMenuItem">{{isPinned?'从 Dock 移除':dockFull?'Dock 已满':'固定到 Dock'}}</button>
      </template>
      <button role="menuitem" @click="menuAction(()=>{touchArrange=!touchArrange})">{{touchArrange?'完成排布':'触屏排布'}}</button>
      <template v-if="movableItems.length">
        <button role="menuitem" v-if="selectedItems.length > 1" @click="deleteSelected">删除所选（{{ movableItems.length }}）</button>
        <div v-if="workspaces && workspaces.length > 1" class="desktop-menu-group" role="group" aria-label="移动到工作区"><span>移动到工作区</span><button v-for="space in workspaces" :key="space.id" role="menuitem" :disabled="space.id===workspaceId || !movableItems.length" @click="moveSelected(space.id)">{{ space.name }}</button></div>
        <div v-if="folderTargets.length && selectedLinks.length" class="desktop-menu-group" role="group" aria-label="加入文件夹"><span>加入文件夹</span><button v-for="folder in folderTargets" :key="folder.id" role="menuitem" @click="membershipSelected(folder.id)">{{ folder.title }}</button></div>
      </template>
      <button role="menuitem" @click="menuAction(()=>emit('run','add'))">新建快捷入口</button>
      <button role="menuitem" @click="menuAction(()=>emit('create'))">新建文件夹</button>
      <button role="menuitem" @click="menuAction(()=>emit('finder'))">打开 Finder</button>
      <template v-if="!menu.item">
        <hr />
        <button role="menuitem" @click="menuAction(()=>emit('run','settings:wallpaper'))">更换墙纸…</button>
      </template>
      <button role="menuitem" @click="menuAction(()=>emit('run','layout'))">布局与小组件…</button>
      <template v-if="!compact">
        <hr />
        <button role="menuitem" :aria-pressed="layout.snap" @click="menuAction(()=>update({...layout,snap:!layout.snap}))">网格吸附</button>
        <button role="menuitem" @click="menuAction(arrangeRight)">整理图标</button>
        <button v-if="!menu.item" role="menuitem" @click="menuAction(()=>arrangeRight(true))">按名称整理</button>
      </template>
      <template v-if="selectedItems.length <= 1 && (menu.item?.shortcut||menu.item?.folder)"><button role="menuitem" @click="editMenuItem()">编辑</button><button role="menuitem" @click="editMenuItem(true)">删除</button></template>
    </div>
  </section>
</template>
<style scoped>
.desktop-shell{width:100%;min-width:0;color:#fff;flex:1;display:flex;flex-direction:column;min-height:0}
.desktop-surface{position:relative;flex:1;min-height:0;overflow:auto}
.desktop-canvas{position:relative;min-width:100%;touch-action:pan-y}
.desktop-icon{transform:var(--position);position:absolute;top:0;left:0;width:96px;height:96px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;padding:5px 0 0;gap:4px;border:0;background:none;color:white;touch-action:pan-y;user-select:none;-webkit-touch-callout:none;cursor:pointer}
.desktop-shell.is-moving,.desktop-shell.is-moving .desktop-icon{cursor:grabbing}
.touch-arrange .desktop-icon{touch-action:none;cursor:grab}.desktop-icon[data-drop=ready]{border-radius:8px;background:#559aff20}.desktop-icon[data-drop=blocked]{border-radius:8px;background:#d84c4c35;outline:1px solid #ffaaa7;outline-offset:-2px}
.desktop-icon:focus-visible{outline:2px solid white;outline-offset:-3px;border-radius:8px}
.desktop-shell{--desktop-symbol-size:clamp(32px,calc(var(--shortcut-size,72px) * .75 + 2px),56px)}.desktop-shell.hide-names{--desktop-symbol-size:clamp(32px,calc(var(--shortcut-size,72px) * .75 + 2px),80px)}
.desktop-shell.hide-names .desktop-icon{justify-content:center;padding:0}
.desktop-symbol{width:var(--desktop-symbol-size);height:var(--desktop-symbol-size);flex:none;border-radius:var(--mac-icon-radius);border:1px solid var(--mac-icon-edge);display:grid;place-items:center;overflow:hidden;color:white;box-shadow:var(--mac-icon-shadow);font-size:24px}

.desktop-symbol img{width:100%;height:100%;object-fit:contain;pointer-events:none}
.desktop-label{max-width:90px;padding:1px 5px;border-radius:5px;box-sizing:border-box;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere;white-space:normal;font-size:12px;font-weight:500;line-height:14px;text-align:center;color:var(--mac-desktop-label-ink)}
.desktop-icon.selected .desktop-symbol{outline:2px solid #90c9ff;outline-offset:3px}.desktop-icon:focus-visible .desktop-symbol{outline:2px solid #fff;outline-offset:3px}.desktop-icon.selected .desktop-label{background:var(--mac-selection)}.desktop-symbol:has(.mac-folder){background:none!important;box-shadow:none;border:0;overflow:visible}.mac-folder{--folder-size:var(--desktop-symbol-size)}
.desktop-menu{position:fixed;z-index:10;color:var(--mac-ink);padding:var(--mac-menu-padding);border:1px solid var(--mac-line);border-radius:var(--mac-radius-menu);width:170px;max-width:calc(100vw - 8px);max-height:calc(100dvh - 8px);overflow:auto;overscroll-behavior:contain}
.desktop-menu button{display:block;width:100%;text-align:left;padding:7px 9px;background:none;border:0;border-radius:var(--mac-radius-menu-item);color:inherit;cursor:pointer}.desktop-menu button:hover,.desktop-menu button:focus-visible{background:var(--mac-selection);color:var(--mac-selection-ink)}.desktop-menu button:disabled{opacity:.5;cursor:default}.desktop-menu button:disabled:hover{background:none;color:inherit}
.desktop-menu-group{margin:3px 0;padding-top:3px;border-top:1px solid var(--mac-line)}.desktop-menu-group>span{display:block;padding:4px 9px;color:var(--mac-muted);font-size:11px}.desktop-menu-group button{padding-left:16px}
.desktop-marquee{position:absolute;pointer-events:none;border:1px solid #93c9ff;background:#559aff30;z-index:4}@media(prefers-reduced-motion:no-preference){.desktop-icon.selected .desktop-symbol{transition:outline-color .12s}}
@media(forced-colors:active){.desktop-label{color:CanvasText;background:Canvas}.desktop-icon.selected .desktop-label{color:HighlightText;background:Highlight}.desktop-icon:focus-visible{outline-color:Highlight}}
@media(pointer:coarse){.desktop-menu button{min-height:44px;padding:9px 12px}}
</style>
