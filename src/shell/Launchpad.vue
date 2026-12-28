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
// Only the active Space is searchable. The unfiltered grid keeps its original order and folder tiles.
const index = computed(() => createLauncherSearchIndex({
  items: props.searchItems, folders: props.folders, workspaces: [props.workspace], hiddenItemIds: props.preferences.hiddenLauncherIds,
}))
const matches = computed(() => filter.value.trim()
  ? index.value.search(filter.value, props.workspace.id).map(match => match.item)
  : props.items)
const currentPage = ref(0)
const pageDirection = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(matches.value.length / (props.columns * props.preferences.rows))))
const pageNavigation = computed(() => getPageNavigation(pageCount.value, currentPage.value))
const launcherAnimating = ref(false)
const { movePage, goToPage, startHomeSwipe, finishHomeSwipe, handleHomeWheel, cancelHomeSwipe } = useHomeNavigation({
  currentPage, pageDirection, pageCount, launcherAnimating,
  overlayOpen: computed(() => props.blocked),
})
watch(filter, () => { currentPage.value = 0 })
watch(pageCount, count => { currentPage.value = Math.min(currentPage.value, count - 1) })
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
    @click="backgroundClick" @wheel="handleHomeWheel" @pointerdown="pointerDown" @pointerup="finishHomeSwipe" @pointercancel="cancelHomeSwipe">
    <label class="launchpad-filter"><Search :size="14" /><input ref="input" v-model="filter" type="search" aria-label="搜索 Launchpad" placeholder="搜索" autocomplete="off" spellcheck="false"
      @keydown.enter="!blocked && !isComposingKey($event) && root?.querySelector<HTMLButtonElement>('.shortcut-page[aria-hidden=false] .shortcut-open')?.click()" /></label>
    <div class="launchpad-pages">
      <p v-if="filter && !matches.length" role="status">没有匹配的入口</p>
      <ShortcutGrid v-else v-bind="$attrs" :items="matches" :searching="!!filter.trim()" :columns="columns" :rows="preferences.rows" :icon-size="preferences.iconSize"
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
