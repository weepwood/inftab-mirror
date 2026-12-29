<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PanelLeft, PanelRight } from '@lucide/vue'
import { useCompactShell } from '../shell/shellState'
import { fitWindow, dockWindow, resizeEdges, resizeWindow, readGeometry, saveGeometry, type WindowGeometry, type WindowSnap, type ResizeEdges } from './windowGeometry'
const props=defineProps<{kind:'finder'|'tool'; title:string; description?:string; label:string; geometryKey:string; active:boolean; minimized:boolean; maximized:boolean; cascade:number; layer:number; dark?:boolean; hidden?:boolean}>()
const emit=defineEmits<{activate:[];close:[];minimize:[];maximize:[];keydown:[event:KeyboardEvent]}>()
const compact = useCompactShell()
const concealed = computed(() => props.minimized || props.hidden || (compact.value && !props.active))
const root=ref<HTMLElement>(),snap=ref<WindowSnap>(null)
const panelId = props.kind === 'tool' ? props.geometryKey.slice(5) : undefined
const size = panelId === 'settings' ? {width: 840, height: 640}
  : props.kind === 'finder' ? {width: 850, height: 570} : {width: 640, height: 530}
const preferred=ref<WindowGeometry>({x:12,y:64,...size})
const preview=ref<WindowSnap|'top'>(null)
// fitWindow already reserves 48px below the window. Use the actual space
// left above the Dock, including the compact layout and safe area.
function windowViewport() {
 const bottom = document.querySelector('.desktop-layer')?.getBoundingClientRect().bottom
 return {w:innerWidth, h:bottom ? Math.min(innerHeight, bottom + 48) : innerHeight}
}
const viewport=ref(windowViewport())
const dragFromMax=ref(false)
const isMaximized=computed(()=>props.maximized&&!dragFromMax.value)
const fitted=computed(()=>isMaximized.value?fitWindow({x:12,y:48,width:viewport.value.w-24,height:viewport.value.h-96},viewport.value.w,viewport.value.h):snap.value?dockWindow(snap.value,viewport.value.w,viewport.value.h):fitWindow(preferred.value,viewport.value.w,viewport.value.h))
const previewStyle=computed(()=>{const {w,h}=viewport.value;const g=preview.value==='top'?fitWindow({x:12,y:48,width:w-24,height:h-96},w,h):dockWindow(preview.value??'left',w,h);return {left:g.x+'px',top:g.y+'px',width:g.width+'px',height:g.height+'px',zIndex:props.layer}})
const style=computed(()=>compact.value ? {zIndex:props.layer} : ({left:fitted.value.x+'px',top:fitted.value.y+'px',width:fitted.value.width+'px',height:fitted.value.height+'px',zIndex:props.layer}))
interface Gesture {
 id: number
 owner: HTMLElement
 x: number
 y: number
 edges?: ResizeEdges
 original: WindowGeometry
 snap: WindowSnap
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
 const usable=!compact.value&&dockMotion&&!props.hidden&&r&&r.width&&r.height&&getComputedStyle(target).visibility!=='hidden'&&r.top<innerHeight&&r.bottom>0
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
  preview.value = w>=600 ? (e.clientY<=44 ? 'top' : e.clientX<=20 ? 'left' : e.clientX>=w-20 ? 'right' : null) : null
 }
}
function finish(e: PointerEvent) {
 const g = gesture
 if (!g || e.pointerId !== g.id) return
 if (e.type !== 'pointerup' || e.button !== 0 || !g.base || g.owner.closest('[inert]')) return cancel()
 if (preview.value) {
  animateGeometry()
  preferred.value = g.original
  snap.value = preview.value === 'top' ? null : preview.value
 } else {
  try { saveGeometry(props.geometryKey,preferred.value,sessionStorage) } catch { /* denied storage */ }
 }
 if ((preview.value === 'top') !== props.maximized) emit('maximize')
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
 if (!gesture) return
 preferred.value = gesture.original
 snap.value = gesture.snap
 release(gesture)
}
function escapeGesture(e: KeyboardEvent) {
 if (e.key !== 'Escape' || e.isComposing) return
 e.preventDefault()
 e.stopPropagation()
 cancel()
}
function toggleSnap(side:Exclude<WindowSnap,null>){cancel();animateGeometry();if(props.maximized)emit('maximize');snap.value=snap.value===side?null:side}
function maximize(){cancel();animateGeometry();snap.value=null;emit('maximize')}
function titleDoubleClick(e:MouseEvent){
 if(!compact.value && !dragged && !(e.target as Element)?.closest('button'))maximize()
}
function handleKey(e:KeyboardEvent){
 emit('keydown',e)
 if(e.defaultPrevented||e.cancelBubble||e.isComposing||e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLSelectElement)return
 if(e.key==='Escape'){e.stopPropagation();emit('close')}
}
onMounted(()=>{
 let saved:WindowGeometry|undefined
 try{saved=readGeometry(props.geometryKey,sessionStorage)}catch{/* denied storage */}
 preferred.value=saved??{...preferred.value,x:(innerWidth-preferred.value.width)/2+props.cascade*18,y:64+props.cascade*16}
 window.addEventListener('resize',onResize);window.addEventListener('blur',cancel)
})
watch(compact, onResize, { flush: 'post' })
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
watch(()=>props.active&&!concealed.value,active=>{
 if(active)void nextTick(focusFrame)
 else{stopMotion();cancel()}
},{immediate:true})
onBeforeUnmount(()=>{stopMotion();cancel();window.removeEventListener('resize',onResize);window.removeEventListener('blur',cancel)})
</script>
<template>
 <div v-if="preview" class="window-snap-preview" aria-hidden="true" :style="previewStyle"/>
 <Transition name="mac-window" appear @before-enter="dockTransition" @before-leave="dockTransition" @after-enter="finishEnter">
 <section v-show="!concealed" ref="root" class="window-frame" :data-panel="panelId" :class="[kind==='finder'?'finder':'tool-window',{active,maximized:isMaximized,dark,snapped:!!snap}]" :style="style" role="dialog" :aria-label="label" :aria-hidden="concealed || undefined" :inert="concealed || undefined" tabindex="-1"
  @pointerdown.capture="($event.isPrimary || !$event.pointerType) && emit('activate')" @focusin="emit('activate')" @keydown="handleKey"
  @pointermove="move" @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish">
  <header @pointerdown="begin($event)" @dblclick="titleDoubleClick" class="window-title" :class="kind==='finder'?'finder-title':'tool-title'">
   <div class="traffic"><button type="button" :aria-label="kind==='finder'?'关闭 Finder':'关闭窗口'" class="close" @click="emit('close')"/><button type="button" :aria-label="kind==='finder'?'最小化 Finder':'最小化窗口'" class="minimize" @click="emit('minimize')"/><button v-if="!compact" type="button" :aria-label="(maximized?'还原':'最大化')+(kind==='finder'?' Finder':'窗口')" class="maximize" @click="maximize"/></div>
   <strong>{{title}}</strong><span v-if="panelId !== 'settings'" class="window-description">{{description}}</span>
   <div v-if="!compact" class="snap-controls"><button type="button" aria-label="左侧停靠" :aria-pressed="snap==='left'" @click="toggleSnap('left')"><PanelLeft :size="15"/></button><button type="button" aria-label="右侧停靠" :aria-pressed="snap==='right'" @click="toggleSnap('right')"><PanelRight :size="15"/></button></div>
  </header>
  <slot/>
  <template v-if="!compact&&!maximized&&!snap"><span v-for="(edges,edge) in resizeEdges" :key="edge" :class="'resize-'+edge" class="window-resize-edge" aria-hidden="true" @pointerdown="begin($event,edges)" @mousedown.prevent/></template>
 </section>
 </Transition>
</template>
<style scoped>
.window-frame{position:fixed;pointer-events:auto;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--mac-line);border-radius:var(--mac-radius-window);background:var(--mac-window);color:var(--mac-ink);box-shadow:var(--mac-shadow);font:13px var(--mac-font);box-sizing:border-box}
.window-frame.active{box-shadow:var(--mac-shadow-active)}.window-frame:not(.active) .window-title{background:var(--mac-window);color:var(--mac-muted)}.window-frame.active .window-title{box-shadow:inset 0 1px 0 #ffffff28}.window-frame.finder{background:var(--mac-window);color:var(--mac-ink)}.window-frame.maximized{border-radius:8px}
.window-title{display:flex;align-items:center;gap:12px;min-height:40px;padding:7px 14px;background:var(--mac-toolbar);border-bottom:1px solid var(--mac-line);touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab}.window-title strong{min-width:0;flex-shrink:1;font-size:13px;font-weight:600;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.window-description{min-width:0;flex-shrink:2;margin-left:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.65;font-size:11px}
.traffic{display:flex;gap:8px;flex-shrink:0}.traffic button{position:relative;width:12px;height:12px;padding:0;border:1px solid #0002;border-radius:50%;cursor:pointer}.window-frame:not(.active) .traffic button{background:#a0a0a5}.window-frame:not(.active) .traffic:hover .close{background:#ff5f57}.window-frame:not(.active) .traffic:hover .minimize{background:#febc2e}.window-frame:not(.active) .traffic:hover .maximize{background:#28c840}.traffic:hover button::after,.traffic button:focus-visible::after{position:absolute;inset:0;display:grid;place-items:center;color:#0009;font:10px/1 var(--mac-font);font-weight:700}.traffic .close::after{content:"×"}.traffic .minimize::after{content:"−"}.traffic .maximize::after{content:"↗↙";font-size:8px;letter-spacing:-3px}.close{background:#ff5f57}.minimize{background:#febc2e}.maximize{background:#28c840}.snap-controls{display:flex;gap:2px;flex-shrink:0;margin-left:auto}.snap-controls button{border:0;border-radius:4px;background:transparent;color:inherit;font-size:16px;cursor:pointer;display:grid;place-items:center;padding:4px 5px}.snap-controls button:hover,.snap-controls button[aria-pressed=true]{background:var(--mac-selection-soft);color:var(--mac-ink)}
.window-title button:focus-visible{outline:2px solid var(--ui-accent-text);outline-offset:2px}.resize-handle{bottom:0;right:0;width:18px;height:18px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 50%,var(--ui-border) 51%,transparent 56%,transparent 67%,var(--ui-border) 68%,transparent 75%)}
.window-snap-preview{position:fixed;pointer-events:none;border:2px solid var(--mac-selection);background:var(--mac-selection-soft);opacity:.45;border-radius:12px}
.window-resize-edge{position:absolute;z-index:3;touch-action:none;user-select:none;-webkit-user-select:none}
.resize-n,.resize-s{height:5px;left:14px;right:14px;cursor:ns-resize}.resize-n{top:0}.resize-s{bottom:0}
.resize-w,.resize-e{width:5px;top:14px;bottom:14px;cursor:ew-resize}.resize-w{left:0}.resize-e{right:0}
.resize-nw,.resize-ne,.resize-sw{width:14px;height:14px}.resize-nw{top:0;left:0;cursor:nwse-resize}.resize-ne{top:0;right:0;cursor:nesw-resize}.resize-sw{bottom:0;left:0;cursor:nesw-resize}
.compact .window-frame {
 inset: calc(var(--bar-height) + 4px) max(5px, env(safe-area-inset-right)) var(--dock-clearance) max(5px, env(safe-area-inset-left));
 border-radius: 14px;
}
.compact .window-title { flex: none; gap: 10px; padding: 3px 8px; cursor: default; touch-action: auto; }
.compact .window-description { display: none; }
.compact .traffic { gap: 0; }
.compact .traffic button { width: 40px; height: 40px; border: 10px solid transparent; background-clip: padding-box; }
.compact .traffic button::after {
 position: absolute; inset: 0; display: grid; place-items: center;
 color: #251d12; font: 600 14px/1 var(--mac-font);
}
@media(prefers-reduced-motion:no-preference){
 .mac-window-enter-active,.mac-window-leave-active{transition:opacity .18s ease,filter .18s ease,scale .18s cubic-bezier(.2,.8,.2,1),translate .18s cubic-bezier(.2,.8,.2,1);filter:brightness(1);scale:1;translate:0 0;transform-origin:50% 50%}
 .mac-window-enter-from,.mac-window-leave-to{opacity:0;filter:brightness(.97);scale:var(--window-end-scale,.97);translate:var(--window-end-x,0px) var(--window-end-y,8px)}
 .mac-window-leave-active.dock-motion,.mac-window-enter-active.dock-motion{transition:none;scale:1;translate:0;transform-origin:50% 50%;animation-duration:.22s;animation-timing-function:cubic-bezier(.2,.8,.2,1);animation-fill-mode:both}
 .mac-window-leave-active.dock-motion{animation-name:mac-window-genie-out}
 .mac-window-enter-active.dock-motion{animation-name:mac-window-genie-in}
 .mac-window-leave-active,.mac-window-enter-active.dock-motion{pointer-events:none}
 .window-snap-preview{animation:preview-in .12s ease-out}
 @keyframes preview-in{from{opacity:0}}
 @keyframes mac-window-genie-out{
  0%{opacity:1;transform:translate(0,0) scaleX(1) scaleY(1)}
  42%{opacity:.96;transform:translate(calc(var(--window-end-x,0px)*.18),calc(var(--window-end-y,0px)*.12)) scaleX(.94) scaleY(.78)}
  72%{opacity:.72;transform:translate(calc(var(--window-end-x,0px)*.65),calc(var(--window-end-y,0px)*.56)) scaleX(.42) scaleY(.48)}
  100%{opacity:0;transform:translate(var(--window-end-x,0px),var(--window-end-y,0px)) scaleX(.09) scaleY(.07)}
 }
 @keyframes mac-window-genie-in{
  0%{opacity:0;transform:translate(var(--window-end-x,0px),var(--window-end-y,0px)) scaleX(.09) scaleY(.07)}
  28%{opacity:.72;transform:translate(calc(var(--window-end-x,0px)*.65),calc(var(--window-end-y,0px)*.56)) scaleX(.42) scaleY(.48)}
  58%{opacity:.96;transform:translate(calc(var(--window-end-x,0px)*.18),calc(var(--window-end-y,0px)*.12)) scaleX(.94) scaleY(.78)}
  100%{opacity:1;transform:translate(0,0) scaleX(1) scaleY(1)}
 }
}
</style>
