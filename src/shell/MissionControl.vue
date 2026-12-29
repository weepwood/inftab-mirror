<script setup lang="ts">
import { useCompactShell } from './shellState'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Folder, MoreHorizontal, Pencil, Plus, Trash2 } from '@lucide/vue'
import { trapOverlayTab, isComposingKey } from '../composables/overlayFocus'
import { navigateMenu } from '../components/menuNavigation'
import { launcherIcons } from '../components/launcherIcons'
import { defaultHomeWorkspaceId, maxHomeWorkspaceNameLength, maxHomeWorkspaces, type HomeWorkspace } from '../data/homeWorkspaces'
import type { OverviewRequest, WindowView } from '../desktop/windowManager'
import { appName } from '../plugins/routes'
import type { LauncherItem } from '../types'

export interface MissionControlPreview {
  id: string
  x: number
  y: number
}

const compact = useCompactShell()
const props = defineProps<{
  saveSpace: (id: string, name: string) => boolean
  workspaces: HomeWorkspace[]
  activeId: string
  windows: WindowView['windows']
  filteredApp?: boolean
  step?: OverviewRequest['step']
  items?: LauncherItem[]
  previews?: Record<string, MissionControlPreview[]>
  wallpaper?: string
}>()
const emit = defineEmits<{
  close: []
  select: [id: string]
  activate: [id: number]
  moveWindow: [id: number, spaceId: string]
  editLayout: []
  moveSpace: [id: string, direction: -1 | 1]
  removeSpace: [id: string]
}>()

const root = ref<HTMLElement>()
const query = ref('')
const filtered = computed(() => props.workspaces.length <= 8 ? props.workspaces
  : props.workspaces.filter(space => space.name.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())))
let menuTrigger: HTMLElement | undefined
let editTrigger: HTMLElement | undefined
const editingId = ref<string | null>(null)
const draft = ref('')
const error = ref('')
const contextWindow = ref<number>()
const contextSpace = ref<string>()
const contextX = ref(0)
const contextY = ref(0)
const announcement = ref('')
const activeWorkspace = computed(() => props.workspaces.find(space => space.id === props.activeId) ?? props.workspaces[0])
const itemMap = computed(() => new Map((props.items ?? []).map(item => [item.id, item])))
const wallpaperStyle = computed(() => {
  const wallpaper = props.wallpaper?.trim()
  return wallpaper ? { '--mission-wallpaper': wallpaper.startsWith('linear-gradient') ? wallpaper : `url("${wallpaper.replaceAll('"', '%22')}")` } : undefined
})

function focusActive() {
  // Saving a new Space can close the overview before cancelEdit's next tick.
  const el = root.value
  if (!el) return
  if (props.step !== undefined) {
    const apps = el.querySelectorAll('button')
    const start = props.step === -1 ? apps.length - 1 : 0
    const index = apps.length > 1 && props.windows[start]?.current ? start + props.step : start
    apps[index]?.focus()
    return
  }
  const active = props.filteredApp ? '.mission-window-card.is-active' : '.is-active .mission-space-card'
  const target = el.querySelector<HTMLElement>(active) ?? el.querySelector<HTMLElement>(props.filteredApp ? '.mission-window-card' : '[data-mission-close]')
  target?.focus()
}
function edit(space?: HomeWorkspace) {
  editTrigger = space ? menuTrigger : root.value?.querySelector<HTMLElement>('.mission-space-add') ?? undefined
  closeContext()
  editingId.value = space?.id ?? ''
  draft.value = space?.name ?? ''
  error.value = ''
  void nextTick(() => {
    const input = root.value?.querySelector<HTMLInputElement>('[data-space-name]')
    input?.focus()
    input?.select()
  })
}
function cancelEdit() {
  editingId.value = null
  void nextTick(() => {
    if (editTrigger?.isConnected && !editTrigger.matches(':disabled')) editTrigger.focus()
    else focusActive()
  })
}
function submitName() {
  const name = draft.value.trim()
  if (!name) { error.value = '请输入工作区名称。'; return }
  if (Array.from(name).length > maxHomeWorkspaceNameLength) { error.value = `名称最多 ${maxHomeWorkspaceNameLength} 个字符。`; return }
  if (props.workspaces.some(space => space.id !== editingId.value && space.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    error.value = '这个名称已被使用。'
    return
  }
  const id = editingId.value
  if (id === null) return
  if (!props.saveSpace(id, name)) {
    error.value = id ? '保存失败，请检查工作区是否仍存在。' : '创建失败，请检查名称和数量。'
    return
  }
  query.value = ''
  cancelEdit()
}
function moveSpace(id: string, direction: -1 | 1) {
  emit('moveSpace', id, direction)
  dismissMenu()
}
function removeSpace(id: string) {
  if (id === defaultHomeWorkspaceId) return
  dismissMenu()
  emit('removeSpace', id)
}
function openMenu(event: MouseEvent | KeyboardEvent, id: string | number) {
  event.preventDefault()
  event.stopPropagation()
  menuTrigger = event.currentTarget as HTMLElement
  const bounds = menuTrigger.getBoundingClientRect()
  contextSpace.value = typeof id === 'string' ? id : undefined
  contextWindow.value = typeof id === 'number' ? id : undefined
  contextX.value = 'clientX' in event && event.clientX || bounds.left
  contextY.value = 'clientY' in event && event.clientY || bounds.bottom
}
function cardKeydown(event: KeyboardEvent, id: string | number) {
  if (isComposingKey(event) || event.defaultPrevented) return
  const switching = props.step !== undefined
  if (!switching && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
    openMenu(event, id)
    return
  }
  if (typeof id === 'number' && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    emit('activate', id)
    return
  }
  const tab = switching && event.key === 'Tab'
  if (!tab && (event.ctrlKey || event.metaKey || event.altKey)) return
  const selector = switching ? 'button' : typeof id === 'string' ? '.mission-space-card' : '.mission-window-card'
  const cards = [...root.value!.querySelectorAll<HTMLElement>(selector)]
  const index = cards.indexOf(event.currentTarget as HTMLElement)
  const next = tab ? index + (event.shiftKey ? -1 : 1) : event.key === 'Home' ? 0 : event.key === 'End' ? cards.length - 1
    : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? index - 1
    : ['ArrowRight', 'ArrowDown'].includes(event.key) ? index + 1 : undefined
  if (next === undefined) return
  event.preventDefault()
  cards[(next + cards.length) % cards.length]?.focus()
}
function moveWindow(id: number, spaceId: string) {
  if (!props.windows.some(w => w.id === id && w.spaceId !== spaceId)) return
  emit('moveWindow', id, spaceId)
  announcement.value = `窗口已移动到 ${props.workspaces.find(space => space.id === spaceId)?.name ?? '工作区'}`
}
function moveFromMenu(spaceId: string) {
  if (contextWindow.value !== undefined) moveWindow(contextWindow.value, spaceId)
  dismissMenu()
}
function dragWindow(event: DragEvent, id: number) {
  event.dataTransfer?.setData('application/x-inftab-window', String(id))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function dropSpace(event: DragEvent, targetId: string) {
  const windowId = event.dataTransfer?.getData('application/x-inftab-window')
  if (windowId) return moveWindow(Number(windowId), targetId)
  const sourceId = event.dataTransfer?.getData('application/x-inftab-space')
  if (!sourceId || sourceId === targetId) return
  const source = props.workspaces.findIndex(space => space.id === sourceId)
  const target = props.workspaces.findIndex(space => space.id === targetId)
  if (source < 1 || target < 1 || source === target) return
  const direction = source < target ? 1 : -1
  for (let index = source; index !== target; index += direction) emit('moveSpace', sourceId, direction)
}
function dragSpace(event: DragEvent, id: string) {
  event.dataTransfer?.setData('application/x-inftab-space', id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function closeContext(event?: MouseEvent) {
  if (event && (event.target as Element)?.closest('.mission-context-menu')) return
  contextWindow.value = undefined
  contextSpace.value = undefined
}
watch([contextWindow, contextSpace], ([id, space]) => {
  if (id === undefined && !space) return
  void nextTick(() => {
    const menu = root.value?.querySelector<HTMLElement>('.mission-context-menu')
    if (!menu) return
    const bounds = menu.getBoundingClientRect()
    contextX.value = Math.max(4, Math.min(contextX.value, innerWidth - bounds.width - 4))
    contextY.value = Math.max(4, Math.min(contextY.value, innerHeight - bounds.height - 4))
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
  })
})
function dismissMenu() {
  closeContext()
  menuTrigger?.focus({ preventScroll: true })
}
function onKeydown(event: KeyboardEvent) {
  if (isComposingKey(event) || event.defaultPrevented) return
  const menuOpen = contextWindow.value !== undefined || !!contextSpace.value
  if (event.key === 'Tab') {
    if (menuOpen) dismissMenu()
    trapOverlayTab(event, root.value)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    if (menuOpen) dismissMenu()
    else if (editingId.value !== null) cancelEdit()
    else emit('close')
  } else if (!event.altKey && (event.key === 'F3' || (event.ctrlKey && (event.key === 'ArrowUp' || props.filteredApp && event.key === 'ArrowDown')))
    && !(event.target instanceof HTMLInputElement)) {
    event.preventDefault()
    if (!event.repeat) emit('close')
  }
}
function previewFor(space: HomeWorkspace) {
  return props.previews?.[space.id] ?? []
}
function itemTitle(id: string) {
  return itemMap.value.get(id)?.title ?? ''
}
onMounted(focusActive)
onMounted(() => document.addEventListener('pointerdown', closeContext, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeContext, true))
</script>

<template>
  <section ref="root" class="mission-control" :style="wallpaperStyle" role="dialog" aria-modal="true"
    :aria-label="step === undefined ? 'Mission Control' : '应用切换器'" @keydown.stop="onKeydown" @click.self="step !== undefined && emit('close')">
    <div v-if="step !== undefined" class="app-switcher">
      <button v-for="w in windows" :key="w.app" :aria-current="w.current || undefined" @click="emit('activate', w.id)"
        @keydown="cardKeydown($event, w.id)" @keyup="step && $event.key === 'Meta' && !isComposingKey($event) && emit('activate', w.id)">
        <span class="builtin" :data-action="w.app" aria-hidden="true"><component :is="launcherIcons[w.app] ?? Folder" /></span>
        <strong>{{ appName(w.panelId) }}</strong>
        <small>{{ w.hidden ? '已隐藏' : w.minimized ? '已最小化' : w.space }}</small>
      </button>
    </div>
    <template v-else>
    <header class="mission-header">
      <span class="visually-hidden">{{ activeWorkspace?.name ?? '主页' }} · {{ windows.length }} 个窗口</span>
      <strong v-if="filteredApp">{{ appName(windows[0]?.panelId) }} 的窗口</strong>
      <button type="button" class="mission-layout" aria-label="编辑当前工作区布局" title="编辑当前工作区布局" @click="emit('editLayout')">布局…</button>
      <button type="button" data-mission-close @click="emit('close')">完成</button>
    </header>

    <section class="mission-spaces" aria-labelledby="mission-spaces-title">
      <h2 id="mission-spaces-title" class="visually-hidden">工作区 · {{ workspaces.length }} / {{ maxHomeWorkspaces }}</h2>
      <input v-if="workspaces.length > 8" v-model="query" type="search" class="mission-filter" placeholder="查找工作区" aria-label="查找工作区" />
      <p v-if="!filtered.length" role="status">没有找到匹配的工作区</p>
      <div class="mission-space-row">
        <div class="mission-space-strip" role="list" aria-label="工作区">
          <article v-for="space in filtered" :key="space.id" class="mission-space" :class="{ 'is-active': space.id === activeId }" role="listitem" :draggable="!compact && space.id !== defaultHomeWorkspaceId" :data-space-id="space.id" @dragstart="dragSpace($event, space.id)" @dragover.prevent @drop.prevent="dropSpace($event, space.id)">
            <button type="button" class="mission-space-card" @keydown="cardKeydown($event, space.id)" :aria-label="`切换到 ${space.name}`" :aria-pressed="space.id === activeId" @click="emit('select', space.id)" @contextmenu="openMenu($event, space.id)">
              <span class="mission-space-preview" aria-hidden="true">
                <i v-for="preview in previewFor(space)" :key="preview.id" class="mission-preview-icon" :style="{ left: preview.x + '%', top: preview.y + '%', backgroundColor: itemMap.get(preview.id)?.color }" :title="itemTitle(preview.id)" />
              </span>
              <span class="mission-space-name"><strong>{{ space.name }}</strong><small class="visually-hidden">{{ windows.filter(window => window.spaceId === space.id).length }} 个窗口</small></span>
            </button>
            <button type="button" class="mission-space-more" aria-haspopup="menu" :aria-expanded="contextSpace === space.id" :aria-label="`${space.name} 的操作`" @click.stop="openMenu($event, space.id)"><MoreHorizontal :size="15" aria-hidden="true" /></button>
            <div v-if="contextSpace === space.id" class="mission-context-menu mission-space-menu" role="menu" :aria-label="`${space.name} 的操作`" @keydown="navigateMenu" :style="{ left: contextX + 'px', top: contextY + 'px' }" @pointerdown.stop>
              <button type="button" role="menuitem" @click="edit(space)"><Pencil :size="14" aria-hidden="true" />重命名</button>
              <button type="button" role="menuitem" :disabled="workspaces.indexOf(space) <= 1" @click="moveSpace(space.id, -1)"><ChevronLeft :size="14" aria-hidden="true" />上移</button>
              <button type="button" role="menuitem" :disabled="space.id === defaultHomeWorkspaceId || space === workspaces.at(-1)" @click="moveSpace(space.id, 1)"><ChevronRight :size="14" aria-hidden="true" />下移</button>
              <button type="button" role="menuitem" class="danger" :disabled="space.id === defaultHomeWorkspaceId" @click="removeSpace(space.id)"><Trash2 :size="14" aria-hidden="true" />删除工作区</button>
            </div>
          </article>
        </div>
        <button class="mission-space-add" type="button" :disabled="workspaces.length >= maxHomeWorkspaces"
          :title="workspaces.length >= maxHomeWorkspaces ? `已达到 ${maxHomeWorkspaces} 个工作区上限` : '新建工作区'" @click="edit()">
          <template v-if="workspaces.length >= maxHomeWorkspaces">
            <span aria-hidden="true">{{ maxHomeWorkspaces }}/{{ maxHomeWorkspaces }}</span>
            <span class="visually-hidden">已达到 {{ maxHomeWorkspaces }} 个工作区上限</span>
          </template>
          <template v-else><Plus :size="22" aria-hidden="true" /><span class="visually-hidden">新建工作区</span></template>
        </button>
      </div>
      <form v-if="editingId !== null" class="mission-space-form" @keydown.enter="$event.isComposing && $event.preventDefault()" @submit.prevent="submitName">
        <label for="mission-space-name">{{ editingId ? '重命名工作区' : '新建工作区' }}</label>
        <input id="mission-space-name" data-space-name aria-label="工作区名称" v-model="draft" autocomplete="off" placeholder="例如：工作" />
        <p v-if="error" role="alert">{{ error }}</p>
        <div><button type="button" @click="cancelEdit">取消</button><button type="submit">保存</button></div>
      </form>
    </section>

    <section class="mission-windows" aria-labelledby="mission-windows-title">
      <h2 id="mission-windows-title" class="visually-hidden">窗口</h2>
      <div v-if="windows.length" class="mission-window-grid">
        <article v-for="window in [...windows].reverse()" :key="window.id" class="mission-window-card" role="button" aria-haspopup="menu" :class="{ 'is-active': window.current, 'is-minimized': window.minimized }" :data-window-id="window.id" :draggable="!compact" tabindex="0" @dragstart="dragWindow($event, window.id)" @click="emit('activate', window.id)" @keydown.self="cardKeydown($event, window.id)" @contextmenu="openMenu($event, window.id)">
          <span class="mission-window-preview" aria-hidden="true">
            <span class="mission-window-titlebar"><i /><i /><i /></span>
            <span class="mission-window-body" :data-preview="window.app">
              <component :is="launcherIcons[window.app] ?? Folder" :size="34" :stroke-width="1.5" />
            </span>
          </span>
          <span class="mission-window-caption"><strong>{{ window.title }}</strong><small>{{ window.space }} · {{ window.hidden ? '已隐藏' : window.current ? '当前窗口' : window.minimized ? '' : '打开中' }}{{ window.minimized ? ' 已最小化' : '' }}</small></span>
          <button v-if="compact && workspaces.length > 1" type="button" class="mission-window-more" aria-haspopup="menu"
            :aria-label="`移动窗口 ${window.title}`" :aria-expanded="contextWindow === window.id" @click.stop="openMenu($event, window.id)">•••</button>
          <div v-if="contextWindow === window.id" class="mission-context-menu mission-window-menu" role="menu" :aria-label="`移动窗口 ${window.title}`" @keydown="navigateMenu" :style="{ left: contextX + 'px', top: contextY + 'px' }" @pointerdown.stop @click.stop>
            <strong>移动到工作区</strong>
            <button v-for="space in workspaces" :key="space.id" type="button" role="menuitem" :aria-current="space.id === window.spaceId" @click="moveFromMenu(space.id)">{{ space.name }}<span v-if="space.id === window.spaceId">✓</span></button>
          </div>
        </article>
      </div>
      <p v-else class="mission-empty">没有打开的窗口</p>
    </section>
    <p v-if="!compact" class="mission-hint"><span v-if="windows.length">将窗口拖到上方的工作区 · </span>按 Esc 退出 Mission Control</p>
    <div class="visually-hidden" aria-live="polite">{{ announcement }}</div>
    </template>
  </section>
</template>

<style scoped>
.mission-control {
  --mission-blur: min(clamp(12px, 1.3vw, 22px), var(--mac-blur-limit, 48px));
  --mission-shade: .56;
  --caption-shadow: 0 1px 3px #000a, 0 1px 10px #0007;
  position: fixed;
  inset: 0;
  z-index: 30;
  isolation: isolate;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  overflow: auto;
  overscroll-behavior: contain;
  padding: max(12px, env(safe-area-inset-top)) clamp(14px, 3vw, 56px) max(20px, env(safe-area-inset-bottom));
  color: var(--mac-desktop-label-ink);
  font: var(--mac-size-body)/1.4 var(--mac-font);
}
.theme-dark .mission-control { --mission-shade: .62; }

/* Blur only the wallpaper. Overscan keeps all four edges opaque, even on scroll. */
.mission-control::before, .mission-control::after {
  content: "";
  position: fixed;
  pointer-events: none;
}
.mission-control::before {
  z-index: -2;
  /* Blur a half-size wallpaper, preserving the visible overscan and radius. */
  inset: calc(25% - 1.25 * var(--mission-blur));
  transform: scale(2);
  background: #34453f var(--mission-wallpaper, none) center / cover no-repeat;
  filter: blur(calc(var(--mission-blur) / 2)) saturate(125%);
}
.mission-control::after {
  z-index: -1;
  inset: 0;
  background: linear-gradient(#02071155, transparent 35%, transparent 68%, #02071155), rgb(3 8 16 / var(--mission-shade));
}
.mission-control button { font: inherit; cursor: pointer; }
.mission-control :focus-visible { outline: 2px solid var(--mac-desktop-label-ink); outline-offset: 3px; }
.mission-header { display: flex; justify-content: flex-end; gap: 6px; }
.mission-header strong { align-self: center; margin-right: auto; font-size: var(--mac-size-body); }
.mission-header button, .mission-space-add, .mission-space-more {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 99px;
  background: #080d183d;
  color: white;
  text-shadow: 0 1px 3px #0007;
  box-shadow: inset 0 0 0 1px #ffffff24;
}
.mission-header button { padding: 5px 12px; font-size: var(--mac-size-label); }
.mission-control :is(.mission-header button, .mission-space-add, .mission-space-more):is(:hover, :focus-visible) {
  background-color: #080d187a;
  box-shadow: inset 0 0 0 1px #ffffff57;
}

/* The two equal side tracks keep the desktops centered independently of the add button. */
.mission-spaces { flex: none; text-align: center; margin-top: 2px; }
.mission-space-row {
  --action: 40px;
  --label: 26px;
  display: grid;
  grid-template-columns: var(--action) minmax(0, max-content) var(--action);
  justify-content: center;
  align-items: center;
  gap: 8px;
}
.mission-space-strip {
  grid-column: 2;
  display: flex;
  gap: clamp(14px, 1.75vw, 30px);
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  padding: 10px;
  scroll-padding-inline: 10px;
}
.mission-control, .mission-space-strip { --mac-scroll-thumb: #ffffff80; }
.mission-space-card, .mission-window-card { user-select: none; }
.mission-space-preview, .mission-window-preview {
  aspect-ratio: 16 / 10;
  overflow: hidden;
  border-radius: var(--mac-radius-window);
  box-shadow: 0 0 0 1px var(--mac-glass-edge), var(--mac-menu-shadow);
}
.mission-space { position: relative; flex: 0 0 clamp(136px, min(14vw, 23vh), 212px); min-width: 0; }
.mission-space-card {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
}
.mission-space-preview {
  display: block;
  position: relative;
  background: #34453f var(--mission-wallpaper, none) center / cover no-repeat;
}
.mission-preview-icon {
  position: absolute;
  width: 5.5%;
  aspect-ratio: 1;
  border-radius: var(--mac-icon-radius);
  corner-shape: squircle;
  background-color: #fffe;
  box-shadow: 0 1px 2px #0006, inset 0 0 0 1px #fff4;
}
.mission-space.is-active .mission-space-preview,
.mission-window-card:is(.is-active, :hover, :focus-visible) .mission-window-preview {
  box-shadow: 0 0 0 3px var(--mac-focus), var(--mac-menu-shadow);
}
.mission-space-card:focus-visible, .mission-window-card:focus-visible { outline: none; }
.mission-space-card:focus-visible .mission-space-preview,
.mission-window-card:focus-visible .mission-window-preview {
  outline: 2px solid var(--mac-desktop-label-ink);
  outline-offset: 5px;
}
.mission-space-name {
  display: block;
  height: var(--label);
  padding-top: 8px;
  font-size: var(--mac-size-label);
  text-shadow: var(--caption-shadow);
}
.mission-space-name strong, .mission-window-caption strong, .mission-window-caption small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.mission-space-more { position: absolute; top: 5px; right: 5px; width: 25px; height: 25px; }
.mission-space-add { width: var(--action); height: var(--action); margin-bottom: var(--label); }
.mission-space-add:disabled { font-size: var(--mac-size-caption); cursor: default; }
.mission-space:has(.mission-context-menu), .mission-window-card:has(.mission-context-menu) { z-index: 5; }
@media (hover: hover) {
  .mission-space:not(:hover, :focus-within) .mission-space-more { opacity: .55; }
  .mission-space:not(.is-active) .mission-space-card:hover .mission-space-preview {
    box-shadow: 0 0 0 2px var(--mac-desktop-label-ink), var(--mac-menu-shadow);
  }
}

/* Keep controls legible on both light and dark wallpapers. */
.mission-filter, .mission-space-form input {
  min-width: 0;
  max-width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--mac-field-line);
  border-radius: 7px;
  background: var(--mac-window);
  color: var(--mac-ink);
}
.mission-filter {
  width: 210px;
  margin: 0 auto 5px;
  background: #080d185c;
  color: white;
  border-color: #fff4;
  border-radius: 99px;
  padding-inline: 14px;
}
.mission-filter::placeholder { color: #fffd; }
.mission-space-form {
  display: grid;
  grid-template-columns: auto minmax(120px, 248px) auto;
  align-items: center;
  width: fit-content;
  max-width: 100%;
  gap: 8px;
  margin: 6px auto;
  padding: 10px 12px;
  border-radius: var(--mac-radius-window);
  border: 1px solid var(--mac-glass-edge);
  background: var(--mac-sheen, none), var(--mac-menu);
  box-shadow: var(--mac-menu-shadow);
  color: var(--mac-ink);
}
.mission-space-form p { grid-column: 1 / -1; grid-row: 2; margin: 0; color: var(--ui-danger); font-size: var(--mac-size-label); }
.mission-space-form div { display: flex; gap: 6px; }
.mission-space-form button {
  border: 1px solid var(--mac-line);
  border-radius: 6px;
  padding: 5px 12px;
  color: inherit;
  background: var(--mac-window);
}
.mission-space-form button:last-child { background: var(--mac-selection); color: var(--mac-selection-ink); }
.mission-space-form :focus-visible, .mission-context-menu :focus-visible { outline-color: var(--mac-focus); }

/* Equal-sized previews, with the last row centered even when it is incomplete. */
.mission-windows {
  flex: 1 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  padding-block: clamp(22px, 4vh, 52px);
}
.mission-window-grid {
  --tile: clamp(200px, min(21vw, 35vh), 320px);
  --gap: clamp(18px, 2.4vw, 40px);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--gap);
  width: 100%;
  max-width: calc(4 * var(--tile) + 3 * var(--gap));
}
.mission-window-grid:not(:has(> :nth-child(4))) { --tile: clamp(235px, min(28vw, 48vh), 400px); }
.mission-window-grid:has(> :nth-child(5)):not(:has(> :nth-child(7))) {
  max-width: calc(3 * var(--tile) + 2 * var(--gap));
}
.mission-window-card {
  position: relative;
  min-width: 0;
  flex: 0 1 var(--tile);
  text-align: center;
  cursor: pointer;
}
.mission-window-preview {
  display: flex;
  flex-direction: column;
  background: var(--mac-preview);
}
@media (forced-colors: none) and (not (prefers-reduced-transparency: reduce)) {
  .mission-window-card.is-minimized:not(:hover, :focus-visible) .mission-window-preview { opacity: .76; }
}
.mission-window-titlebar {
  display: flex;
  align-items: center;
  gap: 5px;
  height: clamp(20px, 2.8vh, 30px);
  padding-inline: 10px;
  background: var(--mac-inactive);
  border-bottom: 1px solid var(--mac-separator);
}
.is-active .mission-window-titlebar { background: var(--mac-sheen, none), var(--mac-toolbar); box-shadow: var(--mac-edge); }
.mission-window-titlebar i { width: 7px; height: 7px; border-radius: 50%; background: var(--mac-traffic-close); }
.mission-window-titlebar i:nth-child(2) { background: var(--mac-traffic-minimize); }
.mission-window-titlebar i:nth-child(3) { background: var(--mac-traffic-zoom); }
.mission-window-card:not(.is-active) .mission-window-titlebar i { background: var(--mac-traffic-muted); }
.mission-window-body { display: grid; flex: 1; place-items: center; color: var(--mac-muted); }
.mission-window-body svg { width: clamp(30px, 3.6vw, 54px); height: auto; }
/* Schematic previews never copy a live window or any of its contents. */
@media (forced-colors: none) {
  .mac-shell:not(.compact) .mission-window-body:is([data-preview="finder"], [data-preview="settings"], [data-preview="notes"]) {
    position: relative;
    background: linear-gradient(to right, var(--mac-sidebar) 28%, var(--mac-line) 28% calc(28% + 1px), var(--mac-window) 0);
    &::before, &::after { content: ""; position: absolute; border-radius: 4px; }
    &::before {
      inset: 11% 76% 15% 4%;
      background:
        linear-gradient(var(--mac-selection-soft) 0 0) top / 100% 18% no-repeat,
        repeating-linear-gradient(transparent 0 12%, var(--mac-line) 12% 17%, transparent 17% 25%);
    }
    &::after { inset: 12% 6% 10% 34%; }
    &[data-preview="finder"]::after {
      background: linear-gradient(#94dcff, #49a9ed 56%, transparent 56% 68%, var(--mac-line) 68% 75%, transparent 75%) 0 0 / 25% 50%;
      mask: repeating-linear-gradient(to right, black 0 17%, transparent 17% 25%);
    }
    &[data-preview="settings"]::after {
      background:
        radial-gradient(ellipse 6% 16% at 88% 40%, var(--mac-selection) 90%, transparent 100%) 0 0 / 100% 33%,
        linear-gradient(var(--mac-sidebar) 80%, transparent 80%) 0 0 / 100% 33%;
    }
    &[data-preview="notes"]::after {
      background:
        linear-gradient(#efbc45 0 0) left top / 48% 9% no-repeat,
        repeating-linear-gradient(transparent 0 17%, var(--mac-line) 17% 20%);
    }
    & svg {
      position: relative;
      align-self: end;
      margin-bottom: 4%;
      z-index: 1;
      color: var(--mac-accent-ink);
      background: var(--mac-window);
      padding: 2%;
      border-radius: var(--mac-icon-radius);
      corner-shape: squircle;
      box-shadow: var(--mac-icon-shadow);
    }
    &[data-preview="notes"] svg { color: #c58713; }
    &[data-preview="settings"] svg { color: var(--mac-muted); }
  }
}
.mission-window-caption {
  display: block;
  min-width: 0;
  margin-top: 10px;
  text-shadow: var(--caption-shadow);
}
.mission-window-caption small { font-size: var(--mac-size-caption); margin-top: 2px; }
.mission-empty, .mission-hint {
  margin: 0;
  text-align: center;
  text-shadow: var(--caption-shadow);
}
.mission-empty { font-size: var(--mac-size-section); font-weight: 500; }
.mission-hint { font-size: var(--mac-size-label); }

.mission-context-menu {
  position: fixed;
  z-index: 50;
  min-width: 155px;
  max-width: min(290px, calc(100vw - 8px));
  max-height: calc(100dvh - 8px);
  overflow: auto;
  overflow-wrap: anywhere;
  text-align: left;
}
.mission-context-menu button {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 29px;
  padding: 6px 9px;
  border: 0;
  border-radius: var(--mac-radius-menu-item);
  background: transparent;
  color: inherit;
  text-align: left;
}
.mission-window-menu { min-width: 180px; }
.mission-window-menu > strong { display: block; margin-bottom: 3px; padding: 5px 8px; border-bottom: 1px solid var(--mac-separator); color: var(--mac-muted); font-size: var(--mac-size-caption); font-weight: 500; }
.mission-window-menu button { justify-content: space-between; }
.mission-window-menu button span { margin-left: auto; }

.compact .mission-control {
  padding-inline: max(10px, env(safe-area-inset-left)) max(10px, env(safe-area-inset-right));
}
.compact .mission-space-row { grid-template-columns: minmax(0, 1fr) var(--action); gap: 4px; }
.compact .mission-space-strip { grid-column: 1; scroll-snap-type: x proximity; }
.compact .mission-space { flex-basis: clamp(118px, 36vw, 176px); scroll-snap-align: start; }
.compact .mission-space-more { width: 36px; height: 36px; }
.compact :is(.mission-header button,.mission-context-menu button,.mission-space-form button) { min-height: 40px; }
.compact .mission-windows { align-items: start; padding-block: 18px; }
.compact .mission-window-grid { display: grid; gap: 10px; max-width: 580px; grid-template-columns: minmax(0,1fr); }
.compact .mission-window-card {
  display: flex; align-items: center; gap: 12px; padding: 9px 12px;
  border-radius: 14px; background: #0c13264d; text-align: left;
}
.compact .mission-window-preview { flex: none; width: 48px; aspect-ratio: 1; }
.compact .mission-window-titlebar { display: none; }
.compact .mission-window-caption { margin: 0; }
.mission-window-more {
  flex: none; margin-left: auto; width: 40px; height: 40px; color: inherit;
  background: #ffffff24; border: none; border-radius: 50%;
}
@media (max-width: 480px) {
  .mission-space-form { grid-template-columns: minmax(0, 1fr); }
  .mission-space-form p { grid-row: auto; }
  .mission-space-form div { justify-content: flex-end; }
}
@media (max-height: 480px) {
  .compact .mission-space { flex-basis: 116px; }
}
@media (prefers-reduced-motion: reduce) {
  .mission-control, .mission-control *, .mission-control::before, .mission-control::after,
  .mission-control *::before, .mission-control *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .mission-space-strip { animation: mission-space-in .22s cubic-bezier(.2,.8,.2,1); }
  .mission-window-card { animation: mission-window-in .22s cubic-bezier(.2,.8,.2,1); }
  @keyframes mission-space-in { from { opacity: 0; transform: translateY(-8px); } }
  @keyframes mission-window-in { from { opacity: 0; transform: scale(1.05); } }
}
@media (prefers-reduced-transparency: reduce) {
  .mission-control { background: var(--mac-launchpad); }
  .mission-control::before, .mission-control::after { display: none; }
}
@media (forced-colors: active) {
  .mission-control { background: Canvas; color: CanvasText; }
  .mission-control::before, .mission-control::after { display: none; }
  .mission-space-preview, .mission-window-preview { border: 1px solid ButtonText; }
  .is-active :is(.mission-space-preview, .mission-window-preview) { outline: 3px solid Highlight; }
}
</style>
