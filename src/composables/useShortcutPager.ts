import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import type { LauncherItem, PageTransitionEffect } from '../types'
import { useShortcutParticles } from './useShortcutParticles'

interface PagerProps {
  currentPage: number
  transitionDirection: number
  transitionEffect: PageTransitionEffect
  transitionDuration: number
  columns: number
  rows: number
}

type PageSlot = { index: number; slot: number }
interface Turn {
  slots: PageSlot[]
  from: number
  direction: number
  target: number
  duration: number
}

export function useShortcutPager(
  props: PagerProps,
  pages: Readonly<Ref<LauncherItem[][]>>,
  viewport: Ref<HTMLElement | undefined>,
  setBusy: (busy: boolean) => void,
) {
  const count = computed(() => pages.value.length)
  const current = computed(() => Math.max(0, Math.min(props.currentPage, count.value - 1)))
  const particles = computed(() => props.transitionEffect === 'particles')
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const { playParticleTransition, cancelParticleTransition } = useShortcutParticles(viewport, () => !!motion?.matches)
  const turn = shallowRef<Turn>()
  const preview = ref(0)
  let touch: { id: number; x: number; y: number; width: number } | undefined
  let timer = 0

  const slots = computed(() => {
    if (turn.value) return turn.value.slots
    if (!count.value) return []
    const index = current.value
    const result = [{ index, slot: 0 }]
    if (!particles.value && count.value > 1) {
      result.push({ index: (index + 1) % count.value, slot: count.value === 2 && preview.value < 0 ? -1 : 1 })
      if (count.value > 2) result.push({ index: (index + count.value - 1) % count.value, slot: -1 })
    }
    return result
  })

  const slideDuration = computed(() => !turn.value || particles.value ? 0
    : props.transitionEffect === 'trails' ? Math.min(1200, turn.value.duration) : turn.value.duration)
  const trackStyle = computed(() => ({
    transform: `translate3d(${-100 * (turn.value?.target ?? preview.value)}%, 0, 0)`,
    transitionDuration: `${slideDuration.value}ms`,
  }))

  function slide(next: Turn) {
    turn.value = next
    setBusy(true)
    // A hidden tab or a coalesced turn may not dispatch transitionend.
    timer = window.setTimeout(finish, slideDuration.value + 120)
  }

  // The fixed viewport previews both gap and cell swipes. Their respective
  // navigation and drag handlers remain the sole owners of the release.
  function startPreview(event: PointerEvent) {
    if (event.pointerType !== 'touch' || event.isPrimary === false || count.value < 2 ||
        turn.value || particles.value || motion?.matches) return
    touch = { id: event.pointerId, x: event.clientX, y: event.clientY, width: viewport.value!.clientWidth || 1 }
  }
  function movePreview(event: PointerEvent) {
    if (!touch || event.pointerId !== touch.id) return
    const dx = touch.x - event.clientX
    preview.value = Math.abs(dx) > Math.abs(touch.y - event.clientY)
      ? Math.max(-1, Math.min(1, dx / touch.width)) : 0
  }
  function endPreview(event: PointerEvent) {
    if (!touch || event.pointerId !== touch.id) return
    touch = undefined
    // Unless a page change retargets this slide, return to the starting page.
    if (preview.value) slide({ slots: slots.value, from: -1, direction: 0, target: 0, duration: 160 })
    preview.value = 0
  }

  // Track position in page widths, including fractional progress during a turn.
  function position() {
    const bounds = viewport.value!.querySelector('.shortcut-pages')!.getBoundingClientRect()
    return bounds.width ? (viewport.value!.getBoundingClientRect().left - bounds.left) / bounds.width : turn.value!.target
  }

  function finish() {
    window.clearTimeout(timer)
    cancelParticleTransition()
    touch = undefined
    preview.value = 0
    turn.value = undefined
    setBusy(false)
  }

  function onTransitionEnd(event: TransitionEvent) {
    if (event.propertyName !== 'transform' || !turn.value || particles.value) return
    // A completion queued before a reversal cannot settle the new destination.
    if (Math.abs(position() - turn.value.target) < .001) finish()
  }

  const buttons = () => Array.from(viewport.value!.querySelectorAll<HTMLElement>('.shortcut-page[aria-hidden="false"] .shortcut-open'))
  function followFocus() {
    const focused = document.activeElement
    if (!(focused instanceof HTMLElement) || !viewport.value?.contains(focused)) return
    const slot = buttons().indexOf(focused)
    if (slot < 0) return
    void nextTick(() => {
      if (!viewport.value || (document.activeElement !== focused && document.activeElement !== document.body)) return
      const targets = buttons()
      targets[Math.min(slot, targets.length - 1)]?.focus({ preventScroll: true })
    })
  }

  watch([current, count, () => props.columns, () => props.rows, () => props.transitionEffect, () => props.transitionDuration],
    ([index, size, columns, rows, effect, ms], [from, oldSize, oldColumns, oldRows, oldEffect]) => {
      const resized = size !== oldSize || columns !== oldColumns || rows !== oldRows
      if (index !== from || resized) followFocus()
      if (index === from || resized || effect !== oldEffect || motion?.matches) return finish()
      touch = undefined
      preview.value = 0
      const direction = props.transitionDirection < 0 ? -1 : 1
      const duration = effect === 'slide' ? ms : Math.max(260, ms)
      if (!duration) return finish()

      window.clearTimeout(timer)
      if (particles.value) {
        cancelParticleTransition()
        playParticleTransition(from, direction, duration)
        turn.value = { slots: [{ index, slot: 0 }, { index: from, slot: 0 }], from, direction, target: 0, duration }
        timer = window.setTimeout(finish, Math.max(duration + 140, 1220))
        return
      }

      // At most two integer slots intersect the viewport. Reuse a visible
      // destination on reversal, otherwise add one page just beyond them.
      const x = turn.value ? position() : 0
      const visible = turn.value ? turn.value.slots.filter(page => Math.abs(page.slot - x) < 1) : [{ index: from, slot: 0 }]
      const target = visible.find(page => page.index === index)?.slot ?? direction * (Math.ceil(direction * x) + 1)
      if (target === x) return finish()
      const windowSlots = [{ index, slot: target }, ...visible.filter(page => page.index !== index)]
      // A burst can replace a destination before it appears. Keep the trail
      // on the page still leaving the viewport, in the actual travel direction.
      slide({ slots: windowSlots, from: windowSlots[1]?.index ?? from, direction: Math.sign(target - x), target, duration })
    })

  motion?.addEventListener?.('change', finish)
  onBeforeUnmount(() => {
    motion?.removeEventListener?.('change', finish)
    finish()
  })
  return { slots, current, turn, particles, trackStyle, startPreview, movePreview, endPreview, onTransitionEnd }
}
