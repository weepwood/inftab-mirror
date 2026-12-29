<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { X } from '@lucide/vue'
import { BuiltinIcon, launcherLabel } from './launcherIcons'
import { closeMenuOnFocusout, navigateMenu } from './menuNavigation'
import { maxDockItems, type LauncherItem, type ShortcutFolder } from '../types'
import { launcherPanel } from '../plugins/routes'
import WindowMenu from '../shell/WindowMenu.vue'
import type { DesktopWindow, WindowApp, WindowView } from '../desktop/windowManager'
import { useDockPreview } from '../shell/shellState'
import { applyDockDrop, describeDockDrop, dockPointerTarget, dockRelease, unpinDockItem, slotBounds, hasDockDragData, readDockDragId, setDockDragData, type DockDropHandler } from '../data/dockDrop'

const props = withDefaults(defineProps<{
  items: LauncherItem[]
  folderItems?: (folder: ShortcutFolder) => LauncherItem[]
  launcherById?: ReadonlyMap<string, LauncherItem>
  magnificationEnabled?: boolean
  iconSize?: number
  iconGap?: number
  darkTheme?: boolean
  autoHide?: boolean
  view?: WindowView
  launched?: DesktopWindow
  pinned?: string[]
  launchpad?: boolean
  blocked?: boolean
  dockDrop?: DockDropHandler
}>(), {
  magnificationEnabled: false,
  iconSize: 44,
  iconGap: 2,
  darkTheme: false,
})
const emit = defineEmits<{ run: [id: string]; activate: [id: number]; overview: [app: WindowApp]; hide: [app: WindowApp]; show: [app: WindowApp]; quit: [app: WindowApp]; open: [item: LauncherItem, event?: MouseEvent]; remove: [id: string]; reorder: [sourceId: string, targetId?: string, after?: boolean] }>()
type DockItem = LauncherItem & { system?: 'desktop:finder' | 'launchpad'; windowId?: number }
const systemItems: DockItem[] = [
  { id: 'finder', title: 'Finder', mark: '', color: '', system: 'desktop:finder' },
  { id: 'launchpad', title: 'Launchpad', mark: '', color: '', system: 'launchpad' },
]
function appId(item: DockItem): WindowApp | undefined {
  return item.system === 'desktop:finder' || (item.windowId && !item.action) ? 'finder' : launcherPanel(item)
}
const applications = computed<DockItem[]>(() => {
  const visible = new Set(props.items.map(launcherPanel))
  const running: DockItem[] = []
  for (const w of props.view?.windows ?? []) {
    if (w.panelId ? visible.has(w.panelId) : !w.minimized) continue
    running.push({ id: String(w.id), windowId: w.id, title: w.title, mark: '', color: '', action: w.panelId, badge: w.panelId && props.launcherById?.get(w.panelId)?.badge })
  }
  return [...systemItems, ...props.items, ...running]
})
function running(item: DockItem) {
  if (item.system === 'launchpad') return props.launchpad
  return !!props.view?.forApp(appId(item)).length
}
function indicator(item: DockItem) {
  if (item.system === 'launchpad') return 'current'
  const windows = props.view?.forApp(appId(item))
  const group = item.windowId ? windows?.filter(w => w.id === item.windowId) : windows
  if (group?.[0]?.hidden) return 'hidden'
  if (group?.every(w => w.minimized)) return 'minimized'
  if (!props.launchpad && group?.some(w => w.current)) return 'current'
}
function openItem(item: DockItem, event?: MouseEvent) {
  const finder = item.system === 'desktop:finder' && props.view?.apps.find(w => w.app === 'finder')
  if (finder) emit('activate', finder.id)
  else if (item.system) emit('run', item.system)
  else if (item.windowId) emit('activate', item.windowId)
  else emit('open', item, event)
}
const pinnedItem = (item: DockItem) => !item.system && !item.windowId
const dock = ref<HTMLElement>()
const appButton = (app: WindowApp) => dock.value?.querySelector<HTMLElement>('[data-panel="' + app + '"]')
const contextMenu = ref<HTMLElement>()
const contextItem = ref<DockItem>()
// Both menus share one anchor. The folder path starts at the pin, even for a nested pin.
const grid = ref<HTMLElement>()
const folderPath = ref<LauncherItem[]>([])
const folder = computed(() => folderPath.value.at(-1))
const children = computed(() => folder.value?.folder && props.folderItems?.(folder.value.folder))
const contextPosition = ref<Record<string, string>>()
const contextWindows = computed(() => contextItem.value && props.view?.forApp(appId(contextItem.value)))
const pinId = computed(() => {
  const item = contextItem.value
  if (item && !item.system) return item.windowId ? item.action : item.id
})
const pinned = computed(() => !!pinId.value && (props.pinned?.includes(pinId.value) ?? props.items.some(i => i.id === pinId.value)))
const full = computed(() => (props.pinned ?? props.items).length >= maxDockItems)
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
let pointerY: number | undefined
let lastFrame = 0
let dirty = false
let hovering = false
type Slot = { el: HTMLElement; x: number; size: number }
let geometry: { slots: Slot[]; left: number; right: number; y: number } | undefined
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
// Only a successful allocation emits a launch. Wait for transient icons to render.
watch(() => props.launched, opened => {
  if (!opened || reducedMotion()) return
  appButton(opened.panelId ?? 'finder')?.querySelector('.home-dock-icon')
    ?.animate?.({ translate: ['0', '0 -16px', '0'] }, { duration: 420, easing: 'ease-in-out' })
}, { flush: 'post' })
const dragId = ref<string>()
const removing = ref(false)
const nativeDrag = shallowRef<AbortController>()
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
watch(() => [props.magnificationEnabled, props.iconSize, props.iconGap], onResize)
watch([() => props.items, () => props.launchpad, nativeDrag, dropTarget], () => {
  if (folder.value) closeContextMenu()
})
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
function beginDrag() {
  endDrag()
  clearDockMagnification()
  nativeDrag.value = new AbortController()
  const options = { signal: nativeDrag.value.signal }
  window.addEventListener('blur', endDrag, options)
  window.addEventListener('keydown', e => { if (e.key === 'Escape') endDrag() }, { ...options, capture: true })
  return options
}
// Let desktop and Finder drags reveal the tray, without arming removal.
function revealForDrag(event: DragEvent) {
  if (props.autoHide && !props.blocked && !dragId.value && !event.defaultPrevented && hasDockDragData(event.dataTransfer)) beginDrag()
}
function startDrag(event: DragEvent, id: string) {
  if (props.blocked) return event.preventDefault()
  const options = beginDrag()
  dragId.value = id
  suppressClick = true
  if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; setDockDragData(event.dataTransfer, id) }
  const source = event.currentTarget as HTMLElement
  const canRemove = (e: DragEvent) => !props.launchpad && !props.blocked && dockRelease(source, e.target) === 'remove'
  window.addEventListener('dragleave', () => { removing.value = false }, options)
  window.addEventListener('dragover', e => {
    removing.value = canRemove(e)
    if (!removing.value) return
    dropTarget.value = undefined
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  }, options)
  // Only an accepted desktop drop commits. A Dock drop runs dropItem first.
  window.addEventListener('drop', e => {
    if (removing.value && canRemove(e) && (!e.dataTransfer || readDockDragId(e.dataTransfer) === id)) {
      e.preventDefault()
      removePin(id)
    }
    endDrag()
  }, options)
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
function endDrag() {
  nativeDrag.value?.abort()
  nativeDrag.value = undefined
  removing.value = false
  dragId.value = dropTarget.value = undefined
}
function removePin(id: string) {
  if (props.dockDrop) {
    const result = props.dockDrop(id, unpinDockItem)
    moveAnnouncement.value = describeDockDrop(props.launcherById?.get(id)?.title ?? '入口', result)
  } else emit('remove', id)
}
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
  closeContextMenu()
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
  if (suppressedClickPointerId !== undefined && pointerId !== undefined && pointerId !== suppressedClickPointerId) {
    clearSuppressedClick()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  clearSuppressedClick()
}

function updateDockMagnification(event: PointerEvent) {
  if (event.pointerType === 'touch' || nativeDrag.value || dropTarget.value || contextItem.value || !props.magnificationEnabled || !dock.value) return
  pointerX = event.clientX
  pointerY = event.clientY
  hovering = dirty = true
  queueMagnification()
}

function queueMagnification() {
  if (!magnificationFrame) magnificationFrame = requestAnimationFrame(paintMagnification)
}

function paintMagnification(now: number) {
  magnificationFrame = 0
  if (!dock.value) return
  const reduced = reducedMotion()
  if (dirty) {
    dirty = false
    if (!geometry) {
      // Dividers add space only at group boundaries. Cache layout centers,
      // independent of icon scale, displacement and the current FLIP transform.
      const slots = entries().map(el => {
        const { left, width } = slotBounds(el)
        const size = width || 48
        return { el, x: left + size / 2, size }
      })
      if (!slots.length) { clearDockMagnification(); return }
      const first = slots[0]!, last = slots.at(-1)!
      const { top, height } = first.el.getBoundingClientRect()
      const bounds = dock.value.getBoundingClientRect()
      const left = first.x - first.size / 2 - bounds.left
      const right = bounds.right - last.x - last.size / 2
      // The track already clips an overflowing side. Do not let two clipped
      // ends reduce the available expansion to zero midway through a scroll.
      geometry = { slots, y: top + height / 2, left: bounds.width && left >= 0 ? left : Infinity, right: bounds.width && right >= 0 ? right : Infinity }
    }
    const { slots, y } = geometry
    const dy = ((pointerY ?? y) - y) * 2
    slots.forEach(({ el, x, size }) => {
      const p = Math.max(0, 1 - Math.hypot(pointerX - x, dy) / (3 * (size + props.iconGap)))
      const state = springs.get(el) ?? { position: 1, velocity: 0, target: 1 }
      state.target = hovering && !reduced ? 1 + .65 * p * p * (3 - 2 * p) : 1
      springs.set(el, state)
    })
  }
  if (!geometry) return
  // Exact solution of x'' + 2*w*x' + w*w*x = 0, preserving velocity on retarget.
  // Time is milliseconds; w = .028/ms. No frame-rate-dependent Euler integration.
  const dt = lastFrame ? Math.min(64, Math.max(0, now - lastFrame)) : 16
  lastFrame = now
  const { slots, left, right } = geometry
  let moving = false
  const scales = slots.map(({ el }) => {
    const s = springs.get(el)!
    if (reduced) { s.position = s.target; s.velocity = 0 }
    else if (advanceSpring(s, dt, .028, .001)) moving = true
    return Math.max(1, Math.min(1.65, s.position))
  })
  const expansion = scales.map((scale, i) => (scale - 1) * Math.max(0, slots[i]!.size - 4))
  const total = expansion.reduce((sum, value) => sum + value, 0)
  const factor = Math.min(1, (left + right) / (total || 1))
  let offset = Math.max(-left, Math.min(-total * factor / 2, right - total * factor))
  dock.value.classList.add('is-magnifying')
  dock.value.style.setProperty('--dock-lift', String(1 + (Math.max(...scales) - 1) * factor * .18))
  slots.forEach(({ el: entry }, index) => {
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
  if (!contextItem.value) return
  const trigger = contextTrigger
  contextTrigger = undefined
  contextItem.value = undefined
  folderPath.value = []
  if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true })
}

function closeOnOutsideClick(event: Event) {
  if (event.type === 'pointerdown') clearSuppressedClick()
  if (!contextItem.value) return
  const target = event.target
  if (target instanceof Node && (contextTrigger?.contains(target) || contextMenu.value?.contains(target))) return
  closeContextMenu()
}

function onMenuFocusout(event: FocusEvent) {
  if (folder.value) {
    if (event.relatedTarget === contextTrigger) return
    // Clicking a heading or scrollbar can blur the active button without leaving the popover.
    if (!event.relatedTarget) {
      const previous = event.target as HTMLElement
      void nextTick(() => {
        if (folder.value && document.activeElement === document.body) previous.focus({ preventScroll: true })
      })
      return
    }
  }
  closeMenuOnFocusout(event, closeContextMenu)
}
function onResize() {
  closeContextMenu()
  clearDockMagnification()
}
function onScroll() {
  if (!hovering) return onResize()
  geometry = undefined
  dirty = true
  queueMagnification()
}
watch(()=>props.blocked,value=>{if(value){closeContextMenu();clearDockMagnification();cleanGestureListeners();gesture=undefined;endDrag();clearSuppressedClick();clearReorders()}})

function focusMenu(index = 0) {
  void nextTick(() => contextMenu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]')[Math.max(0, index)]?.focus())
}

function browse(item?: LauncherItem) {
  if (item) {
    folderPath.value.push(item)
    focusMenu()
  } else if (folderPath.value.length > 1) {
    const previous = folderPath.value.pop()
    focusMenu(children.value?.findIndex(child => child.id === previous?.id))
  }
}

function showContextMenu(event: Event, item: DockItem, expand = false) {
  event.preventDefault()
  if (props.blocked || nativeDrag.value || dropTarget.value) return
  if (expand && folder.value && contextTrigger === event.currentTarget) return closeContextMenu(true)
  closeContextMenu()
  contextTrigger = event.currentTarget as HTMLElement
  clearDockMagnification()
  // The button stays at its layout size even while the icon is magnified.
  const button = contextTrigger.getBoundingClientRect()
  contextPosition.value = {
    '--dock-x': button.left + button.width / 2 + 'px',
    '--dock-y': button.top - 10 + 'px',
  }
  contextItem.value = item
  if (expand) browse(item)
  else focusMenu()
}

function handleItemKeydown(event: KeyboardEvent, item: DockItem) {
  if (item.folder && event.key === 'ArrowDown') return showContextMenu(event, item, true)
  if (pinnedItem(item) && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    event.stopPropagation()
    const after = event.key === 'ArrowRight'
    const target = props.items[props.items.findIndex(candidate => candidate.id === item.id) + (after ? 1 : -1)]
    if (target) completeDrop(item.id, target.id, after)
    return
  }
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  showContextMenu(event, item)
}

function openContextItem(item = contextItem.value, event?: MouseEvent) {
  const hidden = contextWindows.value?.[0]
  closeContextMenu(true)
  if (hidden?.hidden) emit('show', hidden.app)
  else if (item) openItem(item, event)
}

function togglePin() {
  const id = pinId.value
  if (!id || !contextItem.value) return
  const app = appId(contextItem.value)
  if (pinned.value) removePin(id)
  else completeDrop(id)
  closeContextMenu()
  // Pinning replaces the transient button and unpinning can recreate it.
  if (app) void nextTick(() => appButton(app)?.focus())
}

onMounted(() => {
  window.addEventListener('pointerdown', closeOnOutsideClick, true)
  window.addEventListener('click', closeOnOutsideClick, true)
  window.addEventListener('resize', onResize)
  document.addEventListener('dragstart', revealForDrag)
  document.addEventListener('dragend', endDrag, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', closeOnOutsideClick, true)
  window.removeEventListener('click', closeOnOutsideClick, true)
  window.removeEventListener('resize', onResize)
  document.removeEventListener('dragstart', revealForDrag)
  document.removeEventListener('dragend', endDrag, true)
  endDrag()
  cleanGestureListeners()
  clearSuppressedClick()
  clearDockMagnification()
  clearReorders()
})
</script>

<template>
  <nav ref="dock" class="home-dock" aria-label="常驻 Dock" :inert="props.blocked || undefined" :data-auto-hide="props.autoHide || undefined"
    :class="{ 'magnification-off': !props.magnificationEnabled, 'dock-auto-hide': props.autoHide && !launchpad, 'dock-menu-open': Boolean(contextItem), 'dock-dragging': nativeDrag || dropTarget }"
    :style="{ '--dock-size-setting': `${props.iconSize}px`, '--dock-gap-setting': `${props.iconGap}px` }"
    @pointerdown="startDockGesture" @pointermove="updateDockMagnification" @pointerleave="releaseDockMagnification" @click.capture="preventGestureClick"
    @transitionend.self="hovering && onScroll()" @dragleave="!dock?.contains($event.relatedTarget as Node) && (dropTarget = undefined)" @dragover="previewDrop" @drop="dropItem">
    <span :class="removing ? 'dock-remove-hint' : 'visually-hidden'" role="status" aria-live="polite">{{ removing ? '从 Dock 移除' : moveAnnouncement }}</span>
    <div class="home-dock-track" @scroll.passive="onScroll">
      <div v-for="(item,index) in applications" :key="item.system ? -index-1 : item.windowId ?? item.id" class="home-dock-entry" :data-title="item.title" :class="[insertion(item, index), { 'dock-divider': index === 2 || index === items.length + 2, 'dock-drag-source': pinnedItem(item) && dragId === item.id }]">
        <button
          type="button"
          class="home-dock-item"
          :data-dock-item-id="pinnedItem(item) ? item.id : undefined"
          :data-system="item.system"
          :data-window="item.windowId"
          :data-panel="appId(item)"
          :aria-pressed="item.system === 'launchpad' ? launchpad : undefined"
          :aria-haspopup="item.folder && 'menu'"
          :aria-expanded="item.folder && folderPath[0]?.id === item.id"
          :aria-label="item.system ? item.title : (item.windowId ? '显示' : '打开') + launcherLabel(item)"
          :data-running="running(item) || undefined"
          :aria-description="indicator(item) === 'hidden' ? '已隐藏' : undefined"
          :draggable="pinnedItem(item)"
          @dragstart="pinnedItem(item) && startDrag($event, item.id)"
          @dragend="endDrag"
          :aria-keyshortcuts="pinnedItem(item) ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined"
          @click="item.folder ? showContextMenu($event, item, true) : openItem(item, $event)"
          @auxclick.middle.prevent="openItem(item, $event)"
          @contextmenu="showContextMenu($event, item)"
          @keydown="handleItemKeydown($event, item)"
        >
          <span class="home-dock-icon" :class="{ builtin: item.action }" :data-action="item.action" :style="{ backgroundColor: item.action ? undefined : item.color }">
            <span v-if="item.folder || (item.windowId && !item.action)" class="mac-folder-icon" aria-hidden="true"/>
            <BuiltinIcon v-else-if="item.action" :item="item" :size="24" />
            <img v-else-if="item.icon && failedIcons[item.id] !== item.icon" :src="item.icon" decoding="async" alt="" draggable="false" @error="failedIcons[item.id] = item.icon!" />
            <span v-else-if="!item.system">{{ item.mark }}</span>
          </span>
          <span v-if="running(item)" class="dock-running-dot" :data-state="indicator(item)" aria-hidden="true"/>
        </button>
      </div>
    </div>
  </nav>
  <Teleport to="body">
    <div v-if="contextItem" class="dock-context-theme mac-dock-context" :class="{ 'theme-dark': props.darkTheme }">
      <div
        ref="contextMenu"
        class="shortcut-context-menu dock-context-menu"
        :class="{ 'dock-folder': folder }"
        role="menu"
        :aria-label="folder?.title ?? `${contextItem.title} 的 Dock 操作`"
        :style="contextPosition"
        @click.stop
        @keydown="navigateMenu($event, grid)"
        @keydown.tab="folder && closeContextMenu(true)"
        @keydown.backspace.stop.prevent="browse()"
        @focusout="onMenuFocusout"
        @keydown.esc.stop.prevent="closeContextMenu(true)"
      >
        <template v-if="folder">
          <strong :title="folder.title">{{ folder.title }}</strong>
          <div :key="folder.id" ref="grid" class="dock-grid">
            <p v-if="!children?.length">空文件夹</p>
            <button v-for="child in children" :key="child.id" role="menuitem" tabindex="-1" :title="child.title" :aria-description="child.folder && '文件夹'"
              @click="child.folder ? browse(child) : openContextItem(child, $event)"
              @auxclick.middle.prevent="openContextItem(child, $event)">
              <span v-if="child.folder" class="mac-folder-icon" />
              <img v-else-if="child.icon && !/^(https?:)?\/\//i.test(child.icon) && failedIcons[child.id] !== child.icon" :src="child.icon"
                alt="" draggable="false" loading="lazy" @error="failedIcons[child.id] = child.icon!" />
              <span v-else aria-hidden="true" :style="{ backgroundColor: child.color }">{{ child.mark }}</span>
              <span>{{ child.title }}</span>
            </button>
          </div>
          <footer>
            <button v-if="folderPath.length > 1" role="menuitem" @click="browse()">返回上一级</button>
            <button role="menuitem" @click="openContextItem(folder)">在 Finder 中打开</button>
          </footer>
        </template>
        <template v-else>
          <button type="button" role="menuitem" @click="openContextItem()">{{contextItem.system === 'launchpad' && launchpad ? '显示桌面' : contextWindows?.[0]?.hidden ? '显示应用' : running(contextItem) ? '显示窗口' : '打开'}}</button>
          <WindowMenu :windows="contextWindows" @activate="closeContextMenu(); emit('activate', $event)" />
          <button v-if="pinned" type="button" role="menuitem" class="danger" :aria-label="`从 Dock 移除${contextItem.title}`" @click="togglePin"><X :size="14" /> 从 Dock 移除</button>
          <button v-else-if="pinId" type="button" role="menuitem" :disabled="full" @click="togglePin">{{ full ? 'Dock 已满' : '固定到 Dock' }}</button>
          <template v-if="contextWindows?.length">
            <button type="button" role="menuitem" @click="emit('overview', contextWindows[0].app); closeContextMenu(true)">显示全部窗口</button>
            <button v-if="!contextWindows[0].hidden" type="button" role="menuitem" @click="emit('hide', contextWindows[0].app); closeContextMenu(true)">隐藏</button>
            <button type="button" role="menuitem" @click="emit('quit', contextWindows[0].app); closeContextMenu(true)">退出</button>
          </template>
        </template>
      </div>
    </div>
  </Teleport>
</template>
