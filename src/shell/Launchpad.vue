<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { Search } from '@lucide/vue'
import ShortcutGrid from '../components/ShortcutGrid.vue'
import { useHomeNavigation } from '../composables/useHomeNavigation'
import { getPageNavigation } from '../data/pagination'
import { createLauncherSearchIndex } from '../data/launcherSearch'
import type { HomeWorkspace } from '../data/homeWorkspaces'
import { isComposingKey } from '../composables/overlayFocus'
import type { LauncherItem, Preferences, ShortcutFolder } from '../types'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  items: LauncherItem[]
  searchItems: LauncherItem[]
  workspace: HomeWorkspace
  folders: ShortcutFolder[]
  columns: number
  preferences: Preferences
  blocked: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const root = ref<HTMLElement>()
const filter = ref('')
const input = ref<HTMLInputElement>()
const composing = ref(false)
// Only the active Space is searchable. The unfiltered grid keeps its original order and folder tiles.
const index = computed(() => createLauncherSearchIndex({
  items: props.searchItems, folders: props.folders, workspaces: [props.workspace], hiddenItemIds: props.preferences.hiddenLauncherIds,
}))
const matches = computed(() => filter.value.trim()
  ? index.value.search(filter.value, props.workspace.id).map(match => match.item)
  : props.items)
const currentPage = ref(0)
const pageDirection = ref(1)
const pageSize = computed(() => props.columns * props.preferences.rows)
const pageCount = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize.value)))
const slot = ref(0)
const selected = computed(() => filter.value.trim() && matches.value.length
  ? Math.min(currentPage.value * pageSize.value + slot.value, matches.value.length - 1)
  : undefined)
const pageNavigation = computed(() => getPageNavigation(pageCount.value, currentPage.value))
const launcherAnimating = ref(false)
const { movePage, goToPage, startHomeSwipe, finishHomeSwipe, handleHomeWheel, cancelHomeSwipe } = useHomeNavigation({
  currentPage, pageDirection, pageCount, launcherAnimating,
  overlayOpen: computed(() => props.blocked),
})
watch(filter, () => { currentPage.value = slot.value = 0 })
watch(pageSize, () => { slot.value = 0 })
watch(pageCount, count => { currentPage.value = Math.min(currentPage.value, count - 1) })
const currentButton = () => root.value?.querySelector<HTMLButtonElement>('.shortcut-open[aria-current]')
watch(selected, () => currentButton()?.scrollIntoView?.({ block: 'nearest' }), { flush: 'post' })
function clearSearch() {
  filter.value = ''
  input.value?.focus()
}
function searchKey(event: KeyboardEvent) {
  if (composing.value || isComposingKey(event)) { event.stopPropagation(); return }
  if (props.blocked || event.defaultPrevented) return
  const key = event.key
  if (key === 'Escape' && filter.value) {
    event.preventDefault()
    clearSearch()
  } else if (event.target === input.value && selected.value !== undefined) {
    if (key === 'Enter') {
      event.preventDefault()
      currentButton()?.click()
      return
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -props.columns, ArrowDown: props.columns }[key]
    if (!step || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    const next = Math.max(0, Math.min(selected.value + step, matches.value.length - 1))
    slot.value = next % pageSize.value
    goToPage(Math.floor(next / pageSize.value))
  }
}
function keydown(event: KeyboardEvent) {
  if (props.blocked || event.defaultPrevented || isComposingKey(event)
    || (event.target instanceof Element && event.target.closest('input,textarea,[role=menu],[role=listbox],.menu-bar,.home-dock'))) return
  if (event.key === 'ArrowRight') movePage(1)
  if (event.key === 'ArrowLeft') movePage(-1)
  if (event.key.length === 1 && event.key.trim() && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()
    input.value?.focus()
    filter.value += event.key
  }
}
let startX = 0, startY = 0
function pointerDown(event: PointerEvent) {
  startX = event.clientX
  startY = event.clientY
  startHomeSwipe(event)
}
function backgroundClick(event: MouseEvent) {
  // Touch browsers can synthesize a click on the track after a swipe.
  if (event.detail && Math.hypot(event.clientX - startX, event.clientY - startY) > 8) return
  if (!(event.target as Element).closest('input,button,.shortcut-cell,.page-dots,.launchpad-filter')) emit('close')
}
onMounted(() => {
  root.value?.focus({ preventScroll: true })
  window.addEventListener('keydown', keydown)
})
onBeforeUnmount(() => window.removeEventListener('keydown', keydown))
</script>

<template>
  <section ref="root" class="launchpad" aria-label="Launchpad" tabindex="-1" :inert="blocked || undefined"
    @keydown="searchKey" @click="backgroundClick" @wheel="handleHomeWheel" @pointerdown="pointerDown" @pointerup="finishHomeSwipe" @pointercancel="cancelHomeSwipe">
    <div class="launchpad-filter" @click="input?.focus()">
      <Search :size="14" />
      <button v-if="filter" type="button" aria-label="清空搜索" @click="clearSearch">×</button>
      <input ref="input" v-model="filter" type="search" aria-label="搜索 Launchpad" placeholder="搜索" autocomplete="off" spellcheck="false"
        @compositionstart="composing = true" @compositionend="composing = false"
        aria-controls="launchpad-results" :aria-activedescendant="selected === undefined ? undefined : 'lp-' + selected" />
    </div>
    <div id="launchpad-results" class="launchpad-pages">
      <p v-if="filter && !matches.length" role="status">没有匹配的入口</p>
      <ShortcutGrid v-else v-bind="$attrs" :items="matches" :searching="!!filter.trim()" :search-index="selected" :columns="columns" :rows="preferences.rows" :icon-size="preferences.iconSize"
        :icon-radius="preferences.iconRadius" :show-names="preferences.showNames" :dock-item-ids="preferences.dockItemIds"
        :current-page="currentPage" :transition-direction="pageDirection" :transition-effect="preferences.pageTransitionEffect"
        :transition-duration="preferences.pageTransitionMs" @swipe="movePage" @animation-state="launcherAnimating = $event" />
    </div>
    <nav v-if="pageCount > 1" class="page-dots" aria-label="快捷入口页码">
      <template v-for="item in pageNavigation" :key="item.kind === 'page' ? item.page : item.id">
        <button v-if="item.kind === 'page'" type="button" :aria-label="`第${item.page + 1}页`" :aria-current="item.page === currentPage ? 'page' : undefined"
          class="page-dot" :class="{ active: item.page === currentPage }" @click="goToPage(item.page)"></button>
        <span v-else class="page-ellipsis" aria-hidden="true">…</span>
      </template>
    </nav>
  </section>
</template>
