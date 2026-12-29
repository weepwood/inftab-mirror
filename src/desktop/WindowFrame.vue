<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PanelLeft, PanelRight } from '@lucide/vue'
import { useCompactShell } from '../shell/shellState'
import { navigateMenu } from '../components/menuNavigation'
import { isComposingKey } from '../composables/overlayFocus'
import { canQuarter, fitSnap, snapAtEdge, fitWindow, dockWindow, resizeEdges, resizeWindow, readGeometry, saveGeometry, type WindowGeometry, type WindowSnap, type ResizeEdges } from './windowGeometry'
const props=defineProps<{kind:'finder'|'tool'; title:string; description?:string; label:string; geometryKey:string; active:boolean; minimized:boolean; maximized:boolean; cascade:number; layer:number; dark?:boolean; hidden?:boolean; blocked?:boolean}>()
const emit=defineEmits<{activate:[];close:[];minimize:[];minimizeApp:[];maximize:[];keydown:[event:KeyboardEvent]}>()
const compact = useCompactShell()
const concealed = computed(() => props.minimized || props.hidden || (compact.value && !props.active))
type Layout = WindowSnap | 'fill' | 'zoom'
const root=ref<HTMLElement>(),snap=ref<WindowSnap|'zoom'>(null)
const panelId = props.kind === 'tool' ? props.geometryKey.slice(5) : undefined
const size = panelId === 'settings' ? {width: 840, height: 640}
  : props.kind === 'finder' ? {width: 850, height: 570} : {width: 640, height: 530}
const preferred=ref<WindowGeometry>({x:12,y:64,...size})
const preview=ref<WindowSnap|'fill'>(null)
// fitWindow already reserves 48px below the window. Use the actual space
// left above the Dock, including the compact layout and safe area.
function windowViewport() {
 const bottom = document.querySelector('.desktop-layer')?.getBoundingClientRect().bottom
 return {w:innerWidth, h:bottom ? Math.min(innerHeight, bottom + 48) : innerHeight}
}
const viewport=ref(windowViewport())
let workArea: ResizeObserver | undefined
const dragFromMax=ref(false)
const isMaximized=computed(()=>props.maximized&&!dragFromMax.value)
function available(target:Layout) {
 return target && target!=='zoom' && target!=='fill' ? fitSnap(target,viewport.value.w,viewport.value.h) : target
}
const layout=computed(()=>isMaximized.value?'fill':available(snap.value))
const quarters=computed(()=>canQuarter(viewport.value.w,viewport.value.h))
function bounds(target:Layout) {
 const {w,h}=viewport.value
 if(target==='zoom')return fitWindow({...size,x:(w-size.width)/2,y:(h-size.height)/2},w,h)
 return target?dockWindow(target,w,h):fitWindow(preferred.value,w,h)
}
const fitted=computed(()=>bounds(layout.value))
function frameStyle({x,y,width,height}:WindowGeometry,zIndex=props.layer){
 return {left:x+'px',top:y+'px',width:width+'px',height:height+'px',zIndex}
}
const style=computed(()=>compact.value ? {zIndex:props.layer} : frameStyle(fitted.value))
interface Gesture {
 id: number
 owner: HTMLElement
 x: number
 y: number
 edges?: ResizeEdges
 original: WindowGeometry
 snap: WindowSnap|'zoom'
 base?: WindowGeometry
}
let gesture: Gesture | undefined
let dragged = false
let motion:Animation|undefined
let motionId=0
let dockMotion=props.minimized
function dockTransition(el:Element){
 const frame=el as HTMLElement
 const target = document.querySelector<HTMLElement>(panelId
   ? '.home-dock [data-panel="' + panelId + '"]'
   : '.home-dock [data-system="desktop:finder"]')
 const r=target&&target.getBoundingClientRect(),g=fitted.value
 const css=target&&getComputedStyle(target)
 // A hiding tray may still be onscreen during its grace period. Also reject
 // buttons clipped by a scrolled track or covered by another surface.
 const usable=!compact.value&&dockMotion&&!props.hidden&&r&&r.width&&r.height&&css?.visibility!=='hidden'
  &&!css?.getPropertyValue('--dock-hidden')&&r.bottom<=innerHeight&&target.contains(document.elementFromPoint?.(r.x+r.width/2,r.y+r.height/2) ?? null)
 frame.style.setProperty('--window-end-x',usable?(r.x+r.width/2-g.x-g.width/2)+'px':'0px')
 frame.style.setProperty('--window-end-y',usable?(r.y+r.height/2-g.y-g.height/2)+'px':'0px')
 frame.style.setProperty('--window-end-scale',usable?'.09':'.97')
 frame.classList.toggle('dock-motion',!!usable)
}
watch(()=>props.minimized,()=>{dockMotion=true},{flush:'sync'})
function stopMotion(){motionId++;motion?.cancel();motion=undefined}
function animateGeometry(){
 const el=root.value
 if(!el||props.hidden||props.minimized||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
 const from=el.getBoundingClientRect()
 stopMotion()
 const id=motionId
 void Promise.resolve().then(()=>nextTick()).then(()=>{
  if(id!==motionId||!el.isConnected||!el.animate)return
  const to=el.getBoundingClientRect()
  if(!to.width||!to.height||from.x===to.x&&from.y===to.y&&from.width===to.width&&from.height===to.height)return
  motion=el.animate([{transformOrigin:'0 0',transform:`translate(${from.x-to.x}px,${from.y-to.y}px) scale(${from.width/to.width},${from.height/to.height})`},{transformOrigin:'0 0',transform:'none'}],{duration:220,easing:'cubic-bezier(.2,.8,.2,1)'})
 })
}
function onResize(){stopMotion();cancel();viewport.value=windowViewport()}
function begin(e: PointerEvent, edges?: ResizeEdges) {
 if (gesture || !e.isPrimary || e.button !== 0 || compact.value || concealed.value) return
 const owner = e.currentTarget as HTMLElement
 if (owner.closest('[inert]') || (e.target as Element).closest('button')) return
 const current: Gesture = {
  id: e.pointerId, owner, x: e.clientX, y: e.clientY, edges,
  original: preferred.value, snap: snap.value,
 }
 gesture = current
 dragged = false
 // Activating a background window can move its DOM node and drop capture.
 function capture() {
  if (gesture !== current) return
  if (!props.active) return cancel()
  try {
   owner.setPointerCapture(current.id)
   if (!owner.hasPointerCapture(current.id)) return cancel()
  } catch { return cancel() }
  window.addEventListener('keydown', escapeGesture, true)
 }
 if (props.active) capture()
 else void nextTick(capture)
}
function move(e: PointerEvent) {
 const g = gesture
 if (!g || e.pointerId !== g.id) return
 if (!(e.buttons & 1) || g.owner.closest('[inert]')) return cancel()
 const {w,h} = viewport.value
 const dx = e.clientX - g.x, dy = e.clientY - g.y
 if (!g.base) {
  if (Math.hypot(dx,dy) <= 1) return
  stopMotion()
  dragged = true
  const current = fitted.value
  g.base = current
  if (g.snap || props.maximized) {
   const free = fitWindow(g.original,w,h)
   const ratio = Math.max(0,Math.min(1,(g.x-current.x)/current.width))
   g.base = {...free, x:g.x-ratio*free.width, y:current.y}
   dragFromMax.value = props.maximized
   snap.value = null
  }
 }
 // Always measure from pointerdown, even after hitting a viewport or size limit.
 if (g.edges) {
  preferred.value = resizeWindow(g.base,{left:dx,right:dx,top:dy,bottom:dy},g.edges,w,h)
 } else {
  preferred.value = fitWindow({...g.base, x:g.base.x+dx, y:g.base.y+dy},w,h)
  preview.value = snapAtEdge(e.clientX,e.clientY,w,h)
 }
}
function finish(e: PointerEvent) {
 const g = gesture
 if (!g || e.pointerId !== g.id) return
 if (e.type !== 'pointerup' || e.button !== 0 || !g.base || g.owner.closest('[inert]')) return cancel()
 if (preview.value) {
  animateGeometry()
  preferred.value = g.original
 } else {
  try { saveGeometry(props.geometryKey,preferred.value,sessionStorage) } catch { /* denied storage */ }
 }
 setLayout(preview.value)
 release(g)
}
function release(g: Gesture) {
 gesture = undefined
 preview.value = null
 dragFromMax.value = false
 window.removeEventListener('keydown', escapeGesture, true)
 if (g.owner.hasPointerCapture?.(g.id)) g.owner.releasePointerCapture(g.id)
}
function cancel() {
 closeLayout()
 if (!gesture) return
 preferred.value = gesture.original
 snap.value = gesture.snap
 release(gesture)
}
function escapeGesture(e: KeyboardEvent) {
 if (e.key !== 'Escape' || isComposingKey(e)) return
 e.preventDefault()
 e.stopPropagation()
 if(menu.value?.contains(document.activeElement))green.value?.focus()
 cancel()
}
function setLayout(target:Layout) {
 snap.value=target==='fill'?null:target
 if((target==='fill')!==props.maximized)emit('maximize')
}
let beforeZoom:Layout=null
function choose(target:Layout) {
 if(menu.value)green.value?.focus()
 cancel()
 animateGeometry()
 const current=layout.value
 target=available(target)
 if(target==='zoom'&&current!=='zoom')beforeZoom=current
 if(target===current)target=target==='zoom'?beforeZoom:null
 setLayout(target)
}

const layouts = { left:'左半屏', right:'右半屏', 'top-left':'左上角', 'top-right':'右上角',
 'bottom-left':'左下角', 'bottom-right':'右下角', fill:'填充', restore:'还原' }
const green=ref<HTMLButtonElement>(), menu=ref<HTMLElement>(), menuOpen=ref(false)
let timer:number, held=false
function stopTimer(){clearTimeout(timer)}
function outside(e:Event) {
 if(e.target!==green.value&&!menu.value?.contains(e.target as Node))closeLayout()
}
function closeLayout(){
 stopTimer()
 if(!menuOpen.value)return
 menuOpen.value=false
 window.removeEventListener('keydown',escapeGesture,true)
 window.removeEventListener('pointerdown',outside,true)
 window.removeEventListener('focusin',outside,true)
}
function openLayout(focus:boolean,last=false){
 stopTimer()
 if(gesture||compact.value||concealed.value||props.blocked||root.value?.closest('[inert]'))return
 menuOpen.value=true
 window.addEventListener('keydown',escapeGesture,true)
 window.addEventListener('pointerdown',outside,true)
 window.addEventListener('focusin',outside,true)
 if(focus)void nextTick(()=>menu.value?.querySelector<HTMLElement>(last?'button:last-of-type':'button')?.focus())
}
function schedule(e:PointerEvent){
 const press=e.type==='pointerdown'
 if(press ? e.button!==0||!e.isPrimary : e.buttons||e.pointerType==='touch')return
 stopTimer()
 if(press)held=false
 timer=window.setTimeout(()=>{
  if(press)held=true
  openLayout(press)
 },350)
}
function leave(){
 stopTimer()
 if(menuOpen.value&&!menu.value?.contains(document.activeElement))timer=window.setTimeout(closeLayout,180)
}
function greenClick(e:MouseEvent) {
 // Only consume the click synthesized by a completed hold, even if Esc closed the menu.
 if(held){held=false;return}
 choose(e.altKey?'zoom':'fill')
}
function greenKey(e:KeyboardEvent) {
 if(isComposingKey(e))return
 if(e.key==='Enter'||e.key===' ')held=false
 if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
  e.preventDefault()
  e.stopPropagation()
  openLayout(true,e.key==='ArrowUp')
 }
}
function titleDoubleClick(e:MouseEvent){
 if(!compact.value && !dragged && !(e.target as Element)?.closest('button'))choose('fill')
}
function handleKey(e:KeyboardEvent){
 if(isComposingKey(e))return
 // Give the window content (e.g. Quick Look) first refusal on Escape.
 emit('keydown',e)
 if(e.key!=='Escape'||e.defaultPrevented||e.cancelBubble||e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLSelectElement)return
 e.stopPropagation()
 if(!e.repeat)emit('close')
}
onMounted(()=>{
 let saved:WindowGeometry|undefined
 try{saved=readGeometry(props.geometryKey,sessionStorage)}catch{/* denied storage */}
 preferred.value=saved??{...preferred.value,x:(innerWidth-preferred.value.width)/2+props.cascade*18,y:64+props.cascade*16}
 const layer=root.value?.closest('.desktop-layer')
 if(layer&&typeof ResizeObserver!=='undefined'){
  workArea=new ResizeObserver(()=>{if(windowViewport().h!==viewport.value.h)onResize()})
  workArea.observe(layer,{box:'border-box'})
 }
 window.addEventListener('resize',onResize);window.addEventListener('blur',cancel)
})
watch(compact, onResize, { flush: 'post' })
watch(()=>props.blocked,blocked=>{if(blocked)cancel()})
function focusFrame(){
 const frame=root.value
 if(props.active&&!concealed.value&&frame&&!frame.closest('[inert]')&&!frame.contains(document.activeElement))frame.focus({preventScroll:true})
}
function finishEnter(){
 dockMotion=false
 // A lazy window may mount after Launchpad has already restored focus to
 // the shell. Retry at visibility, without taking focus from a control.
 if(document.activeElement===document.body||document.activeElement?.id==='main-content')focusFrame()
}
watch([()=>props.active,concealed],([active,hidden])=>{
 if(active&&!hidden)void nextTick(focusFrame)
 else{stopMotion();cancel()}
},{immediate:true})
onBeforeUnmount(()=>{workArea?.disconnect();stopMotion();cancel();window.removeEventListener('resize',onResize);window.removeEventListener('blur',cancel)})
</script>
<template>
 <div v-if="preview" class="window-snap-preview" aria-hidden="true" :style="frameStyle(bounds(preview),layer+1)"/>
 <Transition name="mac-window" appear @before-enter="dockTransition" @before-leave="dockTransition" @after-enter="finishEnter">
 <section v-show="!concealed" ref="root" class="window-frame" :data-panel="panelId" :class="[kind==='finder'?'finder':'tool-window',{active,maximized:isMaximized,dark,snapped:!!snap}]" :style="style" role="dialog" :aria-label="label" :aria-hidden="concealed || undefined" :inert="concealed || undefined" tabindex="-1"
  @pointerdown.capture="($event.isPrimary || !$event.pointerType) && emit('activate')" @focusin="emit('activate')" @keydown="handleKey"
  @pointermove="move" @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish">
  <header @pointerdown="begin($event)" @dblclick="titleDoubleClick" class="window-title" :class="kind==='finder'?'finder-title':'tool-title'">
   <div class="traffic">
    <button type="button" :aria-label="kind==='finder'?'关闭 Finder':'关闭窗口'" class="close" @click="emit('close')"/>
    <button type="button" :aria-label="kind==='finder'?'最小化 Finder':'最小化窗口'" class="minimize" @click="!compact && $event.altKey ? emit('minimizeApp') : emit('minimize')"/>
    <button v-if="!compact" ref="green" type="button" :aria-label="(maximized?'还原':'最大化')+(kind==='finder'?' Finder':'窗口')" class="maximize"
     aria-haspopup="menu" :aria-expanded="menuOpen" aria-keyshortcuts="ArrowDown ArrowUp Shift+F10"
     @pointerenter="schedule" @pointerdown="schedule" @pointerup="stopTimer" @pointerleave="leave" @pointercancel="closeLayout"
     @keydown="greenKey" @contextmenu.prevent @click="greenClick"/>
   </div>
   <strong>{{title}}</strong><span v-if="panelId !== 'settings'" class="window-description">{{description}}</span>
   <div v-if="!compact" class="snap-controls"><button type="button" aria-label="左侧停靠" :aria-pressed="layout==='left'" @click="choose('left')"><PanelLeft :size="15"/></button><button type="button" aria-label="右侧停靠" :aria-pressed="layout==='right'" @click="choose('right')"><PanelRight :size="15"/></button></div>
  </header>
  <div v-if="menuOpen" ref="menu" class="window-layout" role="menu" aria-label="窗口布局"
   @pointerenter="stopTimer" @pointerleave="leave" @keydown.tab="closeLayout" @keydown="navigateMenu($event,2)">
   <button v-for="(label,target) in layouts" :key="target" type="button" role="menuitem" tabindex="-1"
    :data-layout="target" :aria-current="layout===target||undefined" @click="choose(target==='restore'?null:target)">{{ label }}</button>
   <small v-if="!quarters">高度不足，四角改用左右半屏</small>
  </div>
  <slot/>
  <template v-if="!compact&&!maximized&&!snap"><span v-for="(edges,edge) in resizeEdges" :key="edge" :class="'resize-'+edge" class="window-resize-edge" aria-hidden="true" @pointerdown="begin($event,edges)" @mousedown.prevent/></template>
 </section>
 </Transition>
</template>
<style scoped>
.window-frame {
 position: fixed; pointer-events: auto; display: flex; flex-direction: column; overflow: hidden;
 border: 1px solid var(--mac-line); border-radius: var(--mac-radius-window);
 background: var(--mac-window); color: var(--mac-ink); box-shadow: var(--mac-shadow);
 font: var(--mac-size-body) var(--mac-font); box-sizing: border-box;
}
.window-frame.active { border-color: var(--mac-glass-edge); box-shadow: var(--mac-shadow-active); }
.window-frame.maximized { border-radius: 8px; }
.window-title {
 display: flex; align-items: center; gap: 12px; min-height: 40px; padding: 7px 14px;
 background: var(--mac-inactive); color: var(--mac-muted); border-bottom: 1px solid var(--mac-line);
 touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab;
}
.window-frame.active .window-title { color: var(--mac-ink); border-color: var(--mac-separator); box-shadow: var(--mac-edge); }
.window-title strong, .window-description { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.window-title strong { font-weight: 600; letter-spacing: -.01em; }
.window-description { flex-shrink: 2; margin-left: auto; color: var(--mac-muted); font-size: var(--mac-size-caption); }

/* Draw the marks inside the painted disc, independently of font metrics and hit area. */
.traffic { display: flex; gap: 8px; flex-shrink: 0; }
.traffic button {
 position: relative; width: 12px; height: 12px; padding: 0; border: 1px solid #0002;
 border-radius: 50%; cursor: pointer; color: #211500bf;
 box-shadow: inset 0 1px 1px #fff3;
}
.close { background-color: var(--mac-traffic-close); }
.minimize { background-color: var(--mac-traffic-minimize); }
.maximize { background-color: var(--mac-traffic-zoom); }
.window-frame:not(.active) .traffic:not(:hover,:focus-within) button { background-color: var(--mac-traffic-muted); }
.traffic button::after, .traffic button:not(.minimize)::before {
 content: ""; position: absolute; inset: 42% 14%; background: currentColor; opacity: 0;
}
.traffic:is(:hover,:focus-within) button::after, .traffic:is(:hover,:focus-within) button::before,
.compact .traffic button::after, .compact .traffic button::before { opacity: 1; }
.traffic .close::before { transform: rotate(45deg); }
.traffic .close::after { transform: rotate(-45deg); }
.traffic button.maximize::before, .traffic button.maximize::after {
 inset: 15%; clip-path: polygon(0 0, 74% 0, 0 74%);
}
.traffic .maximize::after { transform: rotate(180deg); }
.maximized .traffic button.maximize::before, .maximized .traffic button.maximize::after {
 clip-path: polygon(43% 43%, 43% 0, 0 43%);
}
.snap-controls { display: flex; gap: 2px; flex-shrink: 0; margin-left: auto; }
.snap-controls button {
 border: 0; border-radius: 4px; background: transparent; color: inherit;
 cursor: pointer; display: grid; place-items: center; padding: 4px 5px;
}
.snap-controls button:hover, .snap-controls button[aria-pressed=true] { background: var(--mac-selection-soft); color: var(--mac-accent-ink); }
.window-title button:focus-visible { outline: 2px solid var(--mac-focus); outline-offset: 2px; }
.window-resize-edge{position:absolute;z-index:3;touch-action:none;user-select:none;-webkit-user-select:none}
.resize-n,.resize-s{height:5px;left:14px;right:14px;cursor:ns-resize}.resize-n{top:0}.resize-s{bottom:0}
.resize-w,.resize-e{width:5px;top:14px;bottom:14px;cursor:ew-resize}.resize-w{left:0}.resize-e{right:0}
.resize-nw,.resize-ne,.resize-sw,.resize-handle{width:14px;height:14px}
.resize-nw{top:0;left:0;cursor:nwse-resize}.resize-ne{top:0;right:0;cursor:nesw-resize}
.resize-sw{bottom:0;left:0;cursor:nesw-resize}.resize-handle{bottom:0;right:0;cursor:nwse-resize}
.compact .window-frame {
 inset: calc(var(--bar-height) + 4px) max(5px, env(safe-area-inset-right)) var(--dock-clearance) max(5px, env(safe-area-inset-left));
 border-radius: 14px;
}
.compact .window-title { flex: none; gap: 10px; padding: 3px 8px; cursor: default; touch-action: auto; }
.compact .window-description { display: none; }
.compact .traffic { gap: 0; }
.compact .traffic button { width: 40px; height: 40px; border: 10px solid transparent; background-clip: padding-box; }
@media (forced-colors: active) {
 .window-frame .traffic button::before, .window-frame .traffic button::after { opacity: 1; forced-color-adjust: none; background: ButtonText; }
 .window-frame.active { border-color: Highlight; }
 .snap-controls button[aria-pressed=true] { outline: 1px solid Highlight; }
}
@media(prefers-reduced-motion:no-preference){
 .window-frame:not(.mac-window-enter-active,.mac-window-leave-active) { transition: box-shadow .15s, border-color .15s; }
 .window-title { transition: color .15s, background-color .15s; }
 .traffic button { transition: background-color .12s; }
 .mac-window-enter-active,.mac-window-leave-active{transition:opacity .18s ease,filter .18s ease,scale .18s cubic-bezier(.2,.8,.2,1),translate .18s cubic-bezier(.2,.8,.2,1);filter:brightness(1);scale:1;translate:0 0;transform-origin:50% 50%}
 .mac-window-enter-from,.mac-window-leave-to{opacity:0;filter:brightness(.97);scale:var(--window-end-scale,.97);translate:var(--window-end-x,0px) var(--window-end-y,8px)}
 .mac-window-leave-active.dock-motion,.mac-window-enter-active.dock-motion {
  transition: none; scale: 1; translate: 0; animation: mac-window-genie .22s linear both;
 }
 .mac-window-enter-active.dock-motion { animation-direction: reverse; }
 .mac-window-leave-active,.mac-window-enter-active.dock-motion{pointer-events:none}
 .window-snap-preview{animation:preview-in .12s ease-out}
 @keyframes preview-in{from{opacity:0}}
 /* Narrow first, then pull the remaining height into the measured Dock target. */
 @keyframes mac-window-genie {
  0% { opacity: 1; transform: translate(0,0) scale(1); animation-timing-function: ease-in; }
  32% { opacity: 1; transform: translate(calc(var(--window-end-x)*.14),calc(var(--window-end-y)*.1)) scale(.8,.94); }
  62% { opacity: .94; transform: translate(calc(var(--window-end-x)*.52),calc(var(--window-end-y)*.43)) scale(.38,.66); }
  84% { opacity: .72; transform: translate(calc(var(--window-end-x)*.86),calc(var(--window-end-y)*.82)) scale(.16,.31); animation-timing-function: ease-out; }
  100% { opacity: 0; transform: translate(var(--window-end-x),var(--window-end-y)) scale(.09,.07); }
 }
}
</style>
