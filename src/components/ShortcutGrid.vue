<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Folder } from '@lucide/vue'
import { BuiltinIcon, launcherLabel } from './launcherIcons'
import { maxDockItems, type LauncherItem, type PageTransitionEffect } from '../types'
import { useShortcutDrag } from '../composables/useShortcutDrag'
import { useShortcutPager } from '../composables/useShortcutPager'
import { splitShortcutPages, reservedShortcutRows } from '../data/shortcutPagination'
import type { DockDropHandler } from '../data/dockDrop'

const ShortcutContextMenu = defineAsyncComponent(() => import('./ShortcutContextMenu.vue'))

const props = defineProps<{
  items: LauncherItem[]
  searching?: boolean
  searchIndex?: number
  folderShortcuts?: LauncherItem[]
  dockItemIds?: string[]
  dockDrop?: DockDropHandler
  columns: number
  rows: number
  iconSize: number
  iconRadius: number
  showNames: boolean
  currentPage: number
  transitionDirection: number
  transitionEffect: PageTransitionEffect
  transitionDuration: number
}>()

const emit = defineEmits<{
  create: []
  open: [item: LauncherItem, event?: MouseEvent]
  edit: [item: LauncherItem]
  remove: [item: LauncherItem]
  toggleDock: [id: string]
  dock: [sourceId: string, targetId?: string]
  reorder: [sourceId: string, targetId: string]
  moveByKeyboard: [itemId: string, direction: -1 | 1]
  swipe: [direction: number]
  animationState: [busy: boolean]
}>()

const pageSize = computed(() => props.columns * props.rows)
const reservedRows = computed(() => reservedShortcutRows(props.items.length, props.columns, props.rows))
const pages = computed(() => splitShortcutPages(props.items, pageSize.value))
const contextItem = ref<LauncherItem>()
const contextPosition = ref({ left: 0, top: 0 })
const moveAnnouncement = ref('')
const failedIconUrls = ref(new Map<string, string>())
let contextMenuTrigger: HTMLElement | undefined
const gridViewport = ref<HTMLElement>()
const { draggingId, dragPosition, draggedItem, onPointerDown, openItem, canPreviewSwipe } = useShortcutDrag(props, emit, gridViewport, pages, moveAnnouncement)
const { slots, current, turn, particles, trackStyle, startPreview, movePreview, endPreview, onTransitionEnd } =
  useShortcutPager(props, pages, gridViewport, busy => emit('animationState', busy))

watch(() => [...props.items, ...(props.folderShortcuts ?? [])].map((item) => [item.id, item.icon] as const), (icons) => {
  if (!failedIconUrls.value.size) return
  const currentIcons = new Map(icons.filter(([, icon]) => icon).map(([id, icon]) => [id, icon!]))
  const failed = new Map([...failedIconUrls.value].filter(([id, url]) => currentIcons.get(id) === url))
  if (failed.size !== failedIconUrls.value.size) failedIconUrls.value = failed
})

function openContextMenu(event: MouseEvent, item: LauncherItem) {
  if (!item.shortcut && !item.folder) {
    closeContextMenu()
    return
  }
  event.preventDefault()
  showContextMenu(item, event.clientX, event.clientY, event.currentTarget as HTMLElement)
}

function openContextMenuKeyboard(event: KeyboardEvent, item: LauncherItem) {
  if ((event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) || (!item.shortcut && !item.folder)) return
  event.preventDefault()
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  showContextMenu(item, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, event.currentTarget as HTMLElement)
}

function handleShortcutKeydown(event: KeyboardEvent, item: LauncherItem) {
  if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    event.stopPropagation()
    const direction = event.key === 'ArrowLeft' ? -1 : 1
    const currentIndex = props.items.findIndex((candidate) => candidate.id === item.id)
    const nextIndex = currentIndex + direction
    if (currentIndex < 0) return
    if (nextIndex < 0 || nextIndex >= props.items.length) {
      moveAnnouncement.value = direction < 0 ? '已经是第一个入口。' : '已经是最后一个入口。'
      return
    }
    emit('moveByKeyboard', item.id, direction)
    moveAnnouncement.value = `已将${item.title}移动到第${nextIndex + 1}个位置。`
    return
  }
  openContextMenuKeyboard(event, item)
}

function showContextMenu(item: LauncherItem, x: number, y: number, trigger: HTMLElement) {
  const width = 164
  const height = item.shortcut ? 166 : 130
  contextPosition.value = {
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  }
  contextMenuTrigger = trigger
  contextItem.value = item
}

function closeContextMenu(restoreFocus = false) {
  const trigger = contextMenuTrigger
  contextMenuTrigger = undefined
  contextItem.value = undefined
  if (restoreFocus && trigger?.isConnected) void nextTick(() => trigger.focus())
}

function handleWindowClick() {
  closeContextMenu()
}

function hasUsableIcon(item: LauncherItem) {
  return Boolean(item.icon && !(props.searching && /^(https?:)?\/\//i.test(item.icon)) && failedIconUrls.value.get(item.id) !== item.icon)
}

const folderShortcutIndex = computed(() => new Map((props.folderShortcuts ?? []).map(item => [item.id, item])))
const folderPreviews = computed(() => new Map(props.items.flatMap(item => {
  if (!item.folder) return []
  const previews: LauncherItem[] = []
  for (const id of item.folder.shortcutIds) {
    const shortcut = folderShortcutIndex.value.get(id)
    if (shortcut) previews.push(shortcut)
    if (previews.length === 4) break
  }
  return [[item.id, previews] as const]
})))
const emptyPreview: LauncherItem[] = []
function folderPreviewItems(item: LauncherItem) { return folderPreviews.value.get(item.id) ?? emptyPreview }

function handleIconError(item: LauncherItem) {
  if (!item.icon) return
  const failed = new Map(failedIconUrls.value)
  failed.set(item.id, item.icon)
  failedIconUrls.value = failed
}

function editContextItem() {
  if (contextItem.value) emit('edit', contextItem.value)
  closeContextMenu(true)
}

function removeContextItem() {
  if (contextItem.value) emit('remove', contextItem.value)
  closeContextMenu(true)
}

function toggleDockContextItem() {
  const item = contextItem.value
  if (!item) return
  const dockItemIds = props.dockItemIds ?? []
  if (dockItemIds.includes(item.id)) {
    emit('toggleDock', item.id)
    moveAnnouncement.value = `已将${item.title}从 Dock 移除。`
  } else if (dockItemIds.length < maxDockItems) {
    emit('toggleDock', item.id)
    moveAnnouncement.value = `已将${item.title}固定到 Dock。`
  } else {
    moveAnnouncement.value = `Dock 最多固定 ${maxDockItems} 个入口。`
  }
  closeContextMenu(true)
}

async function copyContextItem() {
  const shortcut = contextItem.value?.shortcut
  if (!shortcut) return
  try {
    const extensionPermissions = (globalThis as typeof globalThis & {
      chrome?: { permissions?: { request: (permissions: { permissions: string[] }) => Promise<boolean> } }
    }).chrome?.permissions
    if (extensionPermissions && !(await extensionPermissions.request({ permissions: ['clipboardWrite'] }))) {
      throw new Error('Clipboard permission was not granted')
    }
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable')
    await navigator.clipboard.writeText(shortcut.url)
    moveAnnouncement.value = `已复制${shortcut.title}的网址。`
  } catch {
    moveAnnouncement.value = '无法复制网址，请检查浏览器剪贴板权限。'
  }
  closeContextMenu(true)
}

function closeContextOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && contextItem.value) {
    event.preventDefault()
    closeContextMenu(true)
  }
}

onMounted(() => {
  window.addEventListener('click', handleWindowClick)
})
onBeforeUnmount(() => {
  window.removeEventListener('click', handleWindowClick)
})
</script>

<template>
  <div class="shortcut-grid-wrap" @click="closeContextMenu()" @keydown="closeContextOnEscape">
    <span id="launcher-reorder-hint" class="visually-hidden">按 Shift 加左右方向键可调整此入口的位置。</span>
    <span class="visually-hidden" role="status" aria-live="polite">{{ moveAnnouncement }}</span>
    <div
      v-if="draggedItem"
      class="shortcut-drag-ghost"
      aria-hidden="true"
      :style="{ left: `${dragPosition.x}px`, top: `${dragPosition.y}px`, '--shortcut-size': `${iconSize}px`, '--shortcut-radius': `${iconRadius}px` }"
    >
      <span class="shortcut-icon" :class="{ builtin: draggedItem.action }" :data-action="draggedItem.action" :style="{ backgroundColor: draggedItem.action ? undefined : draggedItem.color }">
        <BuiltinIcon v-if="draggedItem.action" :item="draggedItem" :size="35" />
        <img v-else-if="hasUsableIcon(draggedItem)" class="shortcut-picture" :src="draggedItem.icon" decoding="async" alt="" draggable="false" @error="handleIconError(draggedItem)" />
        <Folder v-else-if="draggedItem.folder" :size="35" :stroke-width="2.2" />
        <span v-else class="shortcut-mark">{{ draggedItem.mark }}</span>
      </span>
      <span v-if="showNames" class="shortcut-name">{{ draggedItem.title }}</span>
    </div>
    <button v-if="!items.length" type="button" class="launcher-empty" tabindex="-1" @click="emit('create')">工作区为空，添加快捷入口</button>
    <div
      ref="gridViewport"
      class="shortcut-grid-viewport"
      :style="{
        '--grid-columns': columns,
        '--grid-rows': reservedRows,
        '--shortcut-size': `${iconSize}px`,
        '--shortcut-radius': `${iconRadius}px`,
        '--outgoing-duration': `${turn?.duration ?? 0}ms`,
      }"
      @pointerdown="startPreview"
      @pointermove="canPreviewSwipe() && movePreview($event)"
      @pointerup="endPreview"
      @pointercancel="endPreview"
    >
      <div
        class="shortcut-pages"
        :class="{ 'particles-mode': particles }"
        :style="trackStyle"
        @transitionend.self="onTransitionEnd"
      >
        <section
          v-for="{ index, slot } in slots"
          :key="index"
          class="shortcut-page"
          :class="{
            'particles-out': particles && index === turn?.from,
            'particles-in': particles && turn && index === current,
            'trails-out': transitionEffect === 'trails' && index === turn?.from,
            'trails-to-next': transitionEffect === 'trails' && index === turn?.from && turn.direction > 0,
            'trails-to-previous': transitionEffect === 'trails' && index === turn?.from && turn.direction < 0,
          }"
          :data-page-index="index"
          :aria-hidden="index !== current"
          :inert="index !== current || undefined"
          :style="{ left: `${slot * 100}%` }"
        >
          <article
            v-for="(item, i) in pages[index]"
            :key="item.id"
            class="shortcut-cell"
            :class="{ dragging: draggingId === item.id }"
            :data-item-id="item.id"
            @pointerdown="onPointerDown($event, item)"
            @contextmenu="openContextMenu($event, item)"
          >
            <button class="shortcut-open" type="button" :aria-label="'打开' + launcherLabel(item)"
              :id="searchIndex === undefined ? undefined : 'lp-' + (index * pageSize + i)"
              :aria-current="searchIndex === index * pageSize + i || undefined"
              :tabindex="searchIndex !== undefined && searchIndex !== index * pageSize + i ? -1 : undefined"
              aria-describedby="launcher-reorder-hint" aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight" :aria-haspopup="item.folder ? 'dialog' : item.shortcut ? 'menu' : undefined" @click="openItem($event, item)" @auxclick.middle.prevent="openItem($event, item)" @keydown="handleShortcutKeydown($event, item)">
              <span class="shortcut-icon" :class="{ builtin: item.action }" :data-action="item.action" :style="{ backgroundColor: item.action ? undefined : item.color }">
                <BuiltinIcon v-if="item.action" :item="item" :size="35" />
                <img v-else-if="hasUsableIcon(item)" class="shortcut-picture" :src="item.icon" decoding="async" alt="" draggable="false" @error="handleIconError(item)" />
                <span v-else-if="item.folder" class="folder-preview-grid">
                  <span v-for="shortcut in folderPreviewItems(item)" :key="shortcut.id" class="folder-preview-tile" :style="{ backgroundColor: shortcut.color }">
                    <img v-if="hasUsableIcon(shortcut)" :src="shortcut.icon" decoding="async" alt="" draggable="false" @error="handleIconError(shortcut)" />
                    <span v-else>{{ shortcut.mark }}</span>
                  </span>
                  <Folder v-if="!folderPreviewItems(item).length" :size="35" :stroke-width="2.2" />
                </span>
                <span v-else class="shortcut-mark">{{ item.mark }}</span>
              </span>
              <span v-if="showNames" class="shortcut-name">{{ item.title }}</span>
            </button>
          </article>
        </section>
      </div>
    </div>

    <ShortcutContextMenu
      v-if="contextItem"
      :key="contextItem.id"
      :item="contextItem"
      :dock-item-ids="dockItemIds ?? []"
      :position="contextPosition"
      @close="closeContextMenu()"
      @edit="editContextItem"
      @copy="copyContextItem"
      @toggle-dock="toggleDockContextItem"
      @remove="removeContextItem"
    />
  </div>
</template>
