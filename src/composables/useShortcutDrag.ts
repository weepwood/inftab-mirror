import { computed, ref, onScopeDispose, type Ref } from 'vue'
import { useDockPreview } from '../shell/shellState'
import type { LauncherItem } from '../types'
import { applyDockDrop, describeDockDrop, dockPointerTarget, type DockDropHandler } from '../data/dockDrop'

type DragEmit = {
  (event: 'dock', sourceId: string, targetId?: string): void
  (event: 'reorder', sourceId: string, targetId: string): void
  (event: 'swipe', direction: number): void
  (event: 'open', item: LauncherItem, mouseEvent?: MouseEvent): void
}

type DragProps = { readonly items: LauncherItem[]; readonly dockItemIds?: string[]; readonly dockDrop?: DockDropHandler }

export function useShortcutDrag(props: DragProps, emit: DragEmit, gridViewport: Ref<HTMLElement | undefined>, pages: Readonly<Ref<LauncherItem[][]>>, moveAnnouncement: Ref<string>) {
  const dropPreview = useDockPreview()
  const draggingId = ref('')
  const dragPosition = ref({ x: 0, y: 0 })
  const draggedItem = computed(() => props.items.find((item) => item.id === draggingId.value))
  let pointer: {
    id: number
    type: string
    x: number
    y: number
    clientX: number
    clientY: number
    sourceId: string
    dragging: boolean
    scrolling: boolean
    swiping: boolean
    scrollContainer?: HTMLElement
    scrollStartTop: number
    hold?: number
  } | undefined
  let suppressClick = false
  let suppressClickTimer = 0
  let edgeTimer: number | undefined
  let edgeDirection = 0
  let lastEdgeDirection = 0
  
  function startDrag() {
    if (!pointer || pointer.dragging) return
    pointer.dragging = true
    draggingId.value = pointer.sourceId
    dragPosition.value = { x: pointer.clientX, y: pointer.clientY }
  }
  
  function onPointerDown(event: PointerEvent, item: LauncherItem) {
    if (pointer || event.isPrimary === false || event.button !== 0 || (event.target instanceof Element && event.target.closest('.shortcut-context-menu'))) return
    const scrollContainer = event.currentTarget instanceof HTMLElement
      ? event.currentTarget.closest<HTMLElement>('.launchpad-pages') ?? undefined
      : undefined
    pointer = {
      id: event.pointerId,
      type: event.pointerType,
      x: event.clientX,
      y: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      sourceId: item.id,
      dragging: false,
      scrolling: false,
      swiping: false,
      scrollContainer,
      scrollStartTop: scrollContainer?.scrollTop ?? 0,
    }
    if (event.pointerType === 'touch') {
      pointer.hold = window.setTimeout(startDrag, 360)
    }
    // Classify the touch before the grid's bubbling preview handler runs.
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false })
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', cancelPointer)
    window.addEventListener('blur', cleanPointer)
  }
  
  function onPointerMove(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return
    pointer.clientX = event.clientX
    pointer.clientY = event.clientY
    const deltaX = event.clientX - pointer.x
    const deltaY = event.clientY - pointer.y
    if (pointer.type === 'touch' && !pointer.dragging && !pointer.scrolling) {
      const x = Math.abs(deltaX), y = Math.abs(deltaY)
      if (pointer.swiping || Math.max(x, y) <= 10) return
      window.clearTimeout(pointer.hold)
      pointer.hold = undefined
      // A gradual swipe must not turn into a drag before the release threshold.
      if (x > y * 1.2) {
        pointer.swiping = true
        return
      }
      if (pointer.scrollContainer) pointer.scrolling = y > x * 1.2
      else startDrag()
    } else if (!pointer.dragging && !pointer.scrolling && Math.hypot(deltaX, deltaY) > 7) {
      startDrag()
    }
    if (pointer.scrolling) {
      event.preventDefault()
      pointer.scrollContainer!.scrollTop = pointer.scrollStartTop - deltaY
      return
    }
    if (!pointer.dragging) return
    event.preventDefault()
    dragPosition.value = { x: event.clientX, y: event.clientY }
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    dropPreview.value = dockPointerTarget(hit, event.clientX)
    scheduleEdgePageTurn(dropPreview.value ? undefined : event.clientX)
  }
  
  function scheduleEdgePageTurn(clientX?: number) {
    let direction = 0
    if (clientX !== undefined && gridViewport.value && pages.value.length > 1) {
      const bounds = gridViewport.value.getBoundingClientRect()
      direction = clientX < bounds.left + 26 ? -1 : clientX > bounds.right - 26 ? 1 : 0
    }
    if (direction !== edgeDirection) {
      if (edgeTimer) window.clearTimeout(edgeTimer)
      edgeTimer = undefined
      edgeDirection = direction
    }
    if (!direction) {
      lastEdgeDirection = 0
      return
    }
    if (!edgeTimer && lastEdgeDirection !== direction) {
      edgeTimer = window.setTimeout(() => {
        emit('swipe', direction)
        lastEdgeDirection = direction
        edgeTimer = undefined
      }, 480)
    }
  }
  
  function cleanPointer() {
    if (pointer?.dragging) dropPreview.value = undefined
    draggingId.value = ''
    window.removeEventListener('pointermove', onPointerMove, true)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', cancelPointer)
    window.removeEventListener('blur', cleanPointer)
    if (pointer?.hold) window.clearTimeout(pointer.hold)
    pointer = undefined
    if (edgeTimer) window.clearTimeout(edgeTimer)
    edgeTimer = undefined
    edgeDirection = 0
    lastEdgeDirection = 0
  }
  
  function onPointerUp(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return
    const deltaX = event.clientX - pointer.x
    const deltaY = event.clientY - pointer.y
    const dropTarget = pointer.dragging ? document.elementFromPoint(event.clientX, event.clientY) : null
    const dock = dockPointerTarget(dropTarget, event.clientX)
    if (dock) {
      const sourceId = pointer.sourceId
      const title = draggedItem.value?.title ?? '入口'
      const { id: dockTargetId, after } = dock
      const result = props.dockDrop
        ? props.dockDrop(sourceId, dockTargetId, after)
        : applyDockDrop(props.dockItemIds ?? [], sourceId, dockTargetId, after)
      if (!props.dockDrop && result.status !== 'capacity' && result.status !== 'unchanged') emit('dock', sourceId, dockTargetId)
      moveAnnouncement.value = describeDockDrop(title, result)
    } else if (pointer.dragging) {
      const targetId = dropTarget?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId
      if (targetId && targetId !== pointer.sourceId) emit('reorder', pointer.sourceId, targetId)
    } else if (!pointer.scrolling && !pointer.dragging && pointer.type === 'touch' && Math.abs(deltaX) > 52 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) {
      emit('swipe', deltaX < 0 ? 1 : -1)
      pointer.swiping = true
    }
    if (pointer.scrolling || pointer.swiping || pointer.dragging) suppressNextClick()
    cleanPointer()
  }
  
  function suppressNextClick() {
    suppressClick = true
    if (suppressClickTimer) window.clearTimeout(suppressClickTimer)
    suppressClickTimer = window.setTimeout(() => {
      suppressClick = false
      suppressClickTimer = 0
    }, 100)
  }
  
  function cancelPointer(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return
    cleanPointer()
  }
  
  function openItem(event: MouseEvent, item: LauncherItem) {
    if (suppressClick) {
      event.preventDefault()
      event.stopPropagation()
      suppressClick = false
      if (suppressClickTimer) window.clearTimeout(suppressClickTimer)
      suppressClickTimer = 0
      return
    }
    emit('open', item, event)
  }
  onScopeDispose(() => {
    cleanPointer()
    if (suppressClickTimer) window.clearTimeout(suppressClickTimer)
  })
  // A narrow gap may be hit-tested as the adjacent button. Only a confirmed
  // horizontal cell swipe may share the grid preview with gap gestures.
  const canPreviewSwipe = () => !pointer || pointer.swiping
  return { draggingId, dragPosition, draggedItem, onPointerDown, openItem, canPreviewSwipe }
}
