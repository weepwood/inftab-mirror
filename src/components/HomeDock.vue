<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import { BuiltinIcon, launcherLabel } from './launcherIcons'
import { closeMenuOnFocusout, navigateMenu } from './menuNavigation'
import type { LauncherItem } from '../types'
import { launcherPanelRoutes, shortcutPanelRoutes } from '../plugins/routes'
import type { DesktopWindow } from '../desktop/windowManager'
import { useDockPreview } from '../shell/shellState'
import { applyDockDrop, describeDockDrop, dockPointerTarget, slotBounds, hasDockDragData, readDockDragId, setDockDragData, type DockDropHandler } from '../data/dockDrop'

const props = withDefaults(defineProps<{ items: LauncherItem[]; launcherById?: ReadonlyMap<string, LauncherItem>; magnificationEnabled?: boolean; iconSize?: number; iconGap?: number; darkTheme?: boolean; autoHide?: boolean; windows?: DesktopWindow[]; launchpad?: boolean; blocked?:boolean; dockDrop?: DockDropHandler }>(), {
  magnificationEnabled: false,
  iconSize: 44,
  iconGap: 2,
  darkTheme: false,
})
const emit = defineEmits<{ run: [id: string]; activate: [id: number]; open: [item: LauncherItem, event?: MouseEvent]; remove: [id: string]; reorder: [sourceId: string, targetId?: string, after?: boolean] }>()
type DockItem = LauncherItem & { system?: 'desktop:finder' | 'launchpad'; windowId?: number }
const systemItems: DockItem[] = [
  { id: 'finder', title: 'Finder', mark: '', color: '', system: 'desktop:finder' },
  { id: 'launchpad', title: 'Launchpad', mark: '', color: '', system: 'launchpad' },
]
const panel = (item: LauncherItem) => item.action ? launcherPanelRoutes[item.action] : shortcutPanelRoutes[item.id]
const applications = computed<DockItem[]>(() => {
  const pinned = new Set(props.items.map(panel))
  const running: DockItem[] = []
  for (const w of props.windows ?? []) {
    if (w.panelId ? pinned.has(w.panelId) : !w.minimized) continue
    running.push({ id: String(w.id), windowId: w.id, title: w.title, mark: '', color: '', action: w.panelId, badge: w.panelId && props.launcherById?.get(w.panelId)?.badge })
  }
  return [...systemItems, ...props.items, ...running]
})
function running(item: DockItem) {
  if (item.system === 'launchpad') return props.launchpad
  return !!item.windowId || props.windows?.some(w => item.system ? !w.panelId : w.panelId && w.panelId === panel(item))
}
function openItem(item: DockItem, event?: MouseEvent) {
  const finder = item.system === 'desktop:finder' && props.windows?.slice().reverse().find(w => !w.panelId)
  if (finder) emit('activate', finder.id)
  else if (item.system) emit('run', item.system)
  else if (item.windowId) emit('activate', item.windowId)
  else emit('open', item, event)
}
const pinnedItem = (item: DockItem) => !item.system && !item.windowId
const dock = ref<HTMLElement>()
const contextMenu = ref<HTMLElement>()
const contextItem = ref<DockItem>()
const contextPosition = ref({ left: 0, top: 0 })
let contextTrigger: HTMLElement | undefined

interface DockTouchGesture {
  pointerId: number
  startX: number
  startY: number
  swipeUp?: boolean
  axis?: 'horizontal' | 'vertical'
  moved: boolean
}

let gesture: DockTouchGesture | undefined
let suppressClickTimer: ReturnType<typeof setTimeout> | undefined
let suppressClick = false
let suppressedClickPointerId: number | undefined
let magnificationFrame = 0
let pointerX = 0
let lastFrame = 0
let dirty = false
let hovering = false
let geometry: { slots: HTMLElement[]; left: number; right: number; size: number; origin: number; pitch: number; radius: number } | undefined
type Spring = { position: number; velocity: number; target: number }
const springs = new Map<HTMLElement, Spring>()
// Critical damping, exact integration; shared between magnification and reorder.
function advanceSpring(s: Spring, dt: number, rate: number, epsilon: number) {
  const distance = s.position - s.target, slope = s.velocity + rate * distance
  const decay = Math.exp(-rate * dt)
  s.position = s.target + (distance + slope * dt) * decay
  s.velocity = (s.velocity - rate * slope * dt) * decay
  if (Math.abs(s.position - s.target) > epsilon || Math.abs(s.velocity) > epsilon * rate) return true
  s.position = s.target
  s.velocity = 0
  return false
}
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const dragId = ref<string>()
const dropTarget = useDockPreview()
const moveAnnouncement = ref('')
const failedIcons = ref<Record<string, string>>({})
// FLIP: capture the visible pre-reorder position, then invert the keyed move.
// Animate only the entry wrapper, not the magnified inner icon.
const entries = () => Array.from(dock.value?.querySelectorAll<HTMLElement>('.home-dock-entry') ?? [])
const reorders = new Map<HTMLElement, Spring>()
let reorderFrame = 0, reorderTime = 0
function clearReorders() {
  cancelAnimationFrame(reorderFrame)
  reorderFrame = reorderTime = 0
  reorders.forEach((_, el) => el.style.removeProperty('transform'))
  reorders.clear()
}
function paintReorder(now: number) {
  reorderFrame = 0
  const dt = Math.min(64, Math.max(0, now - reorderTime))
  reorderTime = now
  const reduced = reducedMotion()
  reorders.forEach((s, el) => {
    if (!reduced && advanceSpring(s, dt, .028, .05)) {
      el.style.transform = `translateX(${s.position}px)`
    } else {
      el.style.removeProperty('transform')
      reorders.delete(el)
    }
  })
  if (reorders.size) reorderFrame = requestAnimationFrame(paintReorder)
}
watch(() => [props.magnificationEnabled, props.iconSize, props.iconGap], clearDockMagnification)
watch(() => applications.value.map(item => item.system ?? item.windowId ?? item.id).join('|'), async (_, __, onCleanup) => {
  const active = document.activeElement
  const focused = active instanceof HTMLElement && dock.value?.contains(active) ? active : undefined
  const before = new Map(entries().map(el => [el, { left: el.getBoundingClientRect().left, velocity: reorders.get(el)?.velocity ?? 0 }]))
  clearReorders()
  clearDockMagnification()
  let cancelled = false
  onCleanup(() => { cancelled = true })
  await nextTick()
  if (cancelled) return
  if (contextItem.value && !contextTrigger?.isConnected) closeContextMenu()
  if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true })
  if (reducedMotion()) return
  for (const el of entries()) {
    const old = before.get(el)
    if (!old) {
      el.querySelector('[data-dock-item-id]')?.animate?.([{ scale: '.72', opacity: 0, offset: 0 }], { duration: 190, easing: 'ease-out' })
      continue
    }
    const dx = old.left - slotBounds(el).left
    if (Math.abs(dx) < .05 && Math.abs(old.velocity) < .001) continue
    reorders.set(el, { position: dx, velocity: old.velocity, target: 0 })
    el.style.transform = `translateX(${dx}px)`
  }
  if (reorders.size) {
    reorderTime = performance.now()
    reorderFrame = requestAnimationFrame(paintReorder)
  }
})
function startDrag(event: DragEvent, id: string) {
  dragId.value = id
  clearDockMagnification()
  if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; setDockDragData(event.dataTransfer, id) }
}
function previewDrop(event: DragEvent) {
  if (props.blocked || (!dragId.value && !hasDockDragData(event.dataTransfer))) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  const target = dockPointerTarget(event.target as Element, event.clientX)
  dropTarget.value = dragId.value && dragId.value === target?.id ? undefined : target
}
function insertion(item: DockItem, index: number) {
  const target = dropTarget.value
  if (!target) return
  if (!target.id) return index === props.items.length + 1 && 'dock-drop-after'
  if (pinnedItem(item) && target.id === item.id) return target.after ? 'dock-drop-after' : 'dock-drop-before'
}
function endDrag() { dragId.value = undefined; dropTarget.value = undefined }
function completeDrop(sourceId: string, targetId?: string, after = false) {
  const source = props.launcherById?.get(sourceId) ?? props.items.find(item => item.id === sourceId)
  if (props.blocked || (props.launcherById && !source)) return
  const result = props.dockDrop
    ? props.dockDrop(sourceId, targetId, after)
    : applyDockDrop(props.items.map(item => item.id), sourceId, targetId, after)
  if (!props.dockDrop && result.status !== 'capacity' && result.status !== 'unchanged') emit('reorder', sourceId, targetId, after)
  moveAnnouncement.value = describeDockDrop(source?.title ?? '入口', result)
}
function dropItem(event: DragEvent) {
  const sourceId = dragId.value || readDockDragId(event.dataTransfer)
  const target = dockPointerTarget(event.target as Element, event.clientX)
  if (sourceId && target) {
    event.preventDefault()
    completeDrop(sourceId, target.id, target.after)
  }
  endDrag()
}

function clearSuppressedClick() {
  suppressClick = false
  suppressedClickPointerId = undefined
  if (suppressClickTimer !== undefined) {
    clearTimeout(suppressClickTimer)
    suppressClickTimer = undefined
  }
}

function cleanGestureListeners() {
  window.removeEventListener('pointermove', moveDockGesture)
  window.removeEventListener('pointerup', finishDockGesture)
  window.removeEventListener('pointercancel', cancelDockGesture)
}

function startDockGesture(event: PointerEvent) {
  if (props.blocked || event.pointerType !== 'touch' || event.button !== 0 || !dock.value) return
  gesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
  }
  window.addEventListener('pointermove', moveDockGesture, { passive: false })
  window.addEventListener('pointerup', finishDockGesture)
  window.addEventListener('pointercancel', cancelDockGesture)
}

function moveDockGesture(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  const deltaX = event.clientX - gesture.startX
  const deltaY = event.clientY - gesture.startY
  if (!gesture.axis && Math.hypot(deltaX, deltaY) > 8) {
    gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical'
  }
  if (!gesture.axis) return
  gesture.moved = true
  if (gesture.axis === 'horizontal') return
  event.preventDefault()
  gesture.swipeUp = deltaY < -52 && Math.abs(deltaX) < -deltaY
}

function finishDockGesture(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  if (gesture.swipeUp) emit('run', 'launchpad')
  const moved = gesture.moved
  gesture = undefined
  cleanGestureListeners()
  if (!moved) return
  suppressClick = true
  suppressedClickPointerId = event.pointerId
  if (suppressClickTimer !== undefined) clearTimeout(suppressClickTimer)
  suppressClickTimer = setTimeout(clearSuppressedClick, 500)
}

function cancelDockGesture(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  gesture = undefined
  cleanGestureListeners()
}

function preventGestureClick(event: MouseEvent) {
  if (event.detail === 0) {
    clearSuppressedClick()
    return
  }
  if (!suppressClick) return
  const pointerId = 'pointerId' in event && typeof event.pointerId === 'number' ? event.pointerId : undefined
  if (pointerId !== undefined && pointerId !== suppressedClickPointerId) {
    clearSuppressedClick()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  clearSuppressedClick()
}

function updateDockMagnification(event: PointerEvent) {
  if (event.pointerType === 'touch' || dragId.value || dropTarget.value || contextItem.value || !props.magnificationEnabled || !dock.value) return
  pointerX = event.clientX
  hovering = dirty = true
  queueMagnification()
}

function queueMagnification() {
  if (!magnificationFrame) magnificationFrame = requestAnimationFrame(paintMagnification)
}

function paintMagnification(now: number) {
  magnificationFrame = 0
  if (!dock.value) return
  if (dirty) {
    dirty = false
    if (!geometry) {
      const slots = entries()
      if (!slots.length) { clearDockMagnification(); return }
      const first = slotBounds(slots[0]!), last = slotBounds(slots.at(-1)!)
      const size = first.width || 48
      const pitch = (last.left - first.left) / Math.max(1, slots.length - 1)
      const bounds = dock.value.getBoundingClientRect()
      geometry = { slots, size, origin: first.left + size / 2, pitch, radius: Math.max(size, pitch) * 3, left: bounds.width ? Math.max(0, first.left - bounds.left) : size * slots.length, right: bounds.width ? Math.max(0, bounds.right - last.right) : size * slots.length }
    }
    const { slots, origin, pitch, radius } = geometry
    slots.forEach((el, index) => {
      const p = Math.max(0, 1 - Math.abs(pointerX - origin - index * pitch) / radius)
      const state = springs.get(el) ?? { position: 1, velocity: 0, target: 1 }
      state.target = hovering && !reducedMotion() ? 1 + .65 * p * p * (3 - 2 * p) : 1
      springs.set(el, state)
    })
  }
  if (!geometry) return
  // Exact solution of x'' + 2*w*x' + w*w*x = 0, preserving velocity on retarget.
  // Time is milliseconds; w = .028/ms. No frame-rate-dependent Euler integration.
  const dt = lastFrame ? Math.min(64, Math.max(0, now - lastFrame)) : 16
  lastFrame = now
  const reduced = reducedMotion()
  const { slots, left, right, size } = geometry
  let moving = false
  const scales = slots.map(el => {
    const s = springs.get(el)!
    if (reduced) { s.position = s.target; s.velocity = 0 }
    else if (advanceSpring(s, dt, .028, .001)) moving = true
    return Math.max(1, Math.min(1.65, s.position))
  })
  const expansion = scales.map(scale => (scale - 1) * Math.max(0, size - 4))
  const total = expansion.reduce((sum, value) => sum + value, 0)
  const factor = Math.min(1, (left + right) / (total || 1))
  let offset = Math.max(-left, Math.min(-total * factor / 2, right - total * factor))
  dock.value.classList.add('is-magnifying')
  dock.value.style.setProperty('--dock-lift', String(1 + (Math.max(...scales) - 1) * factor * .18))
  slots.forEach((entry, index) => {
    const extra = expansion[index]! * factor
    entry.style.setProperty('--dock-scale', (1 + (scales[index]! - 1) * factor).toFixed(3))
    entry.style.setProperty('--dock-shift-x', `${(offset + extra / 2).toFixed(2)}px`)
    entry.style.zIndex = scales[index]! > 1.05 ? '2' : ''
    offset += extra
  })
  if (moving) queueMagnification()
  else if (!hovering) clearDockMagnification()
  else lastFrame = 0
}

function releaseDockMagnification() {
  hovering = false
  if (geometry) { dirty = true; queueMagnification() }
  else clearDockMagnification()
}

function clearDockMagnification() {
  cancelAnimationFrame(magnificationFrame)
  magnificationFrame = lastFrame = 0
  hovering = dirty = false
  geometry = undefined
  springs.clear()
  dock.value?.classList.remove('is-magnifying')
  dock.value?.style.removeProperty('--dock-lift')
  entries().forEach(entry => {
    entry.style.removeProperty('--dock-scale')
    entry.style.removeProperty('--dock-shift-x')
    entry.style.removeProperty('z-index')
  })
}

function closeContextMenu(restoreFocus = false) {
  const trigger = contextTrigger
  contextTrigger = undefined
  contextItem.value = undefined
  if (restoreFocus && trigger?.isConnected) void nextTick(() => trigger.focus())
}

function closeOnOutsideClick() { closeContextMenu() }
watch(()=>props.blocked,value=>{if(value){closeContextMenu();clearDockMagnification();cleanGestureListeners();gesture=undefined;endDrag();clearSuppressedClick();clearReorders()}})

function showContextMenu(event: Event, item: DockItem, x: number, y: number) {
  event.preventDefault()
  if (props.blocked) return
  contextTrigger = event.currentTarget as HTMLElement
  clearDockMagnification()
  const iconBounds = contextTrigger.querySelector('.home-dock-icon')?.getBoundingClientRect()
  const width = 176
  const height = pinnedItem(item) ? 90 : 52
  contextPosition.value = {
    left: Math.max(8, Math.min(iconBounds ? iconBounds.left+iconBounds.width/2-width/2 : x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min((iconBounds?.top??y)-height-12, window.innerHeight - height - 8)),
  }
  contextItem.value = item
  void nextTick(() => contextMenu.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus())
}

function handleItemKeydown(event: KeyboardEvent, item: DockItem) {
  if (pinnedItem(item) && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    event.stopPropagation()
    const after = event.key === 'ArrowRight'
    const target = props.items[props.items.findIndex(candidate => candidate.id === item.id) + (after ? 1 : -1)]
    if (target) completeDrop(item.id, target.id, after)
    return
  }
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  showContextMenu(event, item, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
}

function openContextItem(){
 const item=contextItem.value
 closeContextMenu()
 if(item)openItem(item)
}

function removeContextItem() {
  if (!contextItem.value) return
  emit('remove', contextItem.value.id)
  closeContextMenu()
}

onMounted(() => {
  window.addEventListener('pointerdown', clearSuppressedClick, true)
  window.addEventListener('click', closeOnOutsideClick)
  window.addEventListener('resize', clearDockMagnification)
  document.addEventListener('dragend', endDrag, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', clearSuppressedClick, true)
  window.removeEventListener('click', closeOnOutsideClick)
  window.removeEventListener('resize', clearDockMagnification)
  document.removeEventListener('dragend', endDrag, true)
  endDrag()
  cleanGestureListeners()
  clearSuppressedClick()
  clearDockMagnification()
  clearReorders()
})
</script>

<template>
  <nav ref="dock" :inert="(props.blocked)||undefined" class="home-dock" :class="{ 'magnification-off': !props.magnificationEnabled, 'dock-auto-hide': props.autoHide && !launchpad, 'dock-menu-open': Boolean(contextItem), 'dock-dragging': dragId || dropTarget }" :style="{ '--dock-size-setting': `${props.iconSize}px`, '--dock-gap-setting': `${props.iconGap}px` }" aria-label="常驻 Dock" @pointerdown="startDockGesture" @pointermove="updateDockMagnification" @pointerleave="releaseDockMagnification" @click.capture="preventGestureClick" @dragleave="!dock?.contains($event.relatedTarget as Node) && (dropTarget = undefined)" @dragover="previewDrop" @drop="dropItem">
    <span class="visually-hidden" role="status" aria-live="polite">{{ moveAnnouncement }}</span>
    <div class="home-dock-track" @scroll.passive="clearDockMagnification">
      <div v-for="(item,index) in applications" :key="item.system ? -index-1 : item.windowId ?? item.id" class="home-dock-entry" :data-title="item.title" :class="[insertion(item, index), { 'dock-divider': index === 2 || index === items.length + 2, 'dock-drag-source': dragId === item.id }]">
        <button
          type="button"
          class="home-dock-item"
          :data-dock-item-id="pinnedItem(item) ? item.id : undefined"
          :data-system="item.system"
          :data-window="item.windowId"
          :data-panel="panel(item)"
          :aria-pressed="item.system === 'launchpad' ? launchpad : undefined"
          :aria-label="item.system ? item.title : (item.windowId ? '显示' : '打开') + launcherLabel(item)"
          :data-running="running(item) || undefined"
          :draggable="pinnedItem(item)"
          @dragstart="pinnedItem(item) && startDrag($event, item.id)"
          @dragend="endDrag"
          :aria-keyshortcuts="pinnedItem(item) ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined"
          @click="openItem(item, $event)"
          @auxclick.middle.prevent="openItem(item, $event)"
          @contextmenu="showContextMenu($event, item, $event.clientX, $event.clientY)"
          @keydown="handleItemKeydown($event, item)"
        >
          <span class="home-dock-icon" :class="{ builtin: item.action }" :data-action="item.action" :style="{ backgroundColor: item.action ? undefined : item.color }">
            <span v-if="item.folder || (item.windowId && !item.action)" class="mac-folder-icon" aria-hidden="true"/>
            <BuiltinIcon v-else-if="item.action" :item="item" :size="24" />
            <img v-else-if="item.icon && failedIcons[item.id] !== item.icon" :src="item.icon" decoding="async" alt="" draggable="false" @error="failedIcons[item.id] = item.icon!" />
            <span v-else-if="!item.system">{{ item.mark }}</span>
          </span>
          <span v-if="running(item)" class="dock-running-dot" aria-hidden="true"/>
        </button>
      </div>
    </div>
  </nav>
  <Teleport to="body">
    <div v-if="contextItem" class="dock-context-theme mac-dock-context" :class="{ 'theme-dark': props.darkTheme }">
      <div
        ref="contextMenu"
        class="shortcut-context-menu dock-context-menu"
        role="menu"
        :aria-label="`${contextItem.title} 的 Dock 操作`"
        :style="{ left: `${contextPosition.left}px`, top: `${contextPosition.top}px` }"
        @click.stop
        @keydown="navigateMenu"
        @focusout="closeMenuOnFocusout($event, closeContextMenu)"
        @keydown.esc.stop.prevent="closeContextMenu(true)"
      >
        <button type="button" role="menuitem" @click="openContextItem">{{contextItem.system === 'launchpad' && launchpad ? '显示桌面' : running(contextItem) ? '显示窗口' : '打开'}}</button>
        <button v-if="pinnedItem(contextItem)" type="button" role="menuitem" class="danger" :aria-label="`从 Dock 移除${contextItem.title}`" @click="removeContextItem"><X :size="14" /> 从 Dock 移除</button>
      </div>
    </div>
  </Teleport>
</template>
