<script setup lang="ts">
import { computed, defineAsyncComponent, h, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import type { DesktopLayout } from '../desktop/layout'
import { lazyPluginComponent, retryAsyncLoad } from '../plugins/asyncComponent'
import { useLocalWorkspace } from '../composables/useLocalWorkspace'
import { useLauncherItems } from '../composables/useLauncherItems'
import { useShellActions } from '../composables/useShellActions'
import { useHomeLayout } from '../composables/useHomeLayout'
import { trapOverlayTab, isComposingKey } from '../composables/overlayFocus'
import { storageWriteErrorEvent, storageWriteSuccessEvent } from '../composables/useStoredState'
import type { LayoutEditorDraft } from '../data/layoutEditor'
import { applyCustomTheme } from '../data/customTheme'
import { buildSearchUrl } from '../data/search'
import { createLocalId } from '../data/createId'
import { truncateCodePoints } from '../data/text'
import { normalizeWebUrl } from '../data/urls'
import type { LauncherSearchMatch } from '../data/launcherSearch'
import { launcherPanel } from '../plugins/routes'
import type { PanelId, PanelPluginContext } from '../plugins/registry'
import type { HomeWidgetId, HomeWidgetSize, LauncherItem, Shortcut, ShortcutFolder } from '../types'

import { compactShell, dockPreview, hasWindowSession, initialSurface, type Surface } from './shellState'
import type { NotificationGroups } from './NotificationCenter.vue'
import type { DesktopWindow, OverviewRequest, WindowAction, WindowApp, WindowRequest, WindowView } from '../desktop/windowManager'

const lazyHome = (loader: Parameters<typeof lazyPluginComponent>[0], name: string, retry = false) => lazyPluginComponent(loader, '正在加载' + name + '…', name + (retry ? '暂时无法加载，请重试。' : '暂时无法加载。'))

const SearchBar = defineAsyncComponent({
  loader: () => retryAsyncLoad(() => import('../components/SearchBar.vue')),
  errorComponent: { render: () => h('button', { type: 'button', class: 'plugin-page-reload', onClick: () => location.reload() }, '搜索加载失败，重新加载页面') },
})
const ClockWidget = lazyHome(() => import('../components/ClockWidget.vue'), '时钟')
const DesktopWindows = lazyHome(() => import('../desktop/DesktopWindows.vue'), '桌面窗口', true)
const windowRequest = shallowRef<WindowRequest>()
let windowSequence = 0
const overviewRequest = shallowRef<OverviewRequest>()
const overviewOpen = ref(false)
const restoreWindows = hasWindowSession()
const running = shallowRef<WindowView>()
const launched = shallowRef<DesktopWindow>()
const recoveryPending = ref(false)
const DesktopRecovery = lazyHome(() => import('./DesktopRecovery.vue'), '事务恢复', true)
const finderOperationError = ref('')
const desktopHistory = shallowRef({undo:false,redo:false})
const MenuBar = defineAsyncComponent(() => import('./MenuBar.vue'))
const NotificationCenter = lazyHome(() => import('./NotificationCenter.vue'), '通知中心', true)
const DesktopShell = lazyHome(() => import('../desktop/DesktopShell.vue'), '自由桌面', true)
const Launchpad = lazyHome(() => import('./Launchpad.vue'), 'Launchpad', true)
const homeRequest = ref(0)
const launchpadTransitionCss = !(typeof process !== 'undefined' && process.env?.VITEST)
const HomeWidgetShelf = lazyHome(() => import('../components/HomeWidgetShelf.vue'), '首页组件')
const HomeDock = lazyHome(() => import('../components/HomeDock.vue'), '常驻 Dock')
const FolderDialog = lazyHome(() => import('../components/FolderDialog.vue'), '文件夹', true)
const ConfirmDialog = lazyHome(() => import('../components/ConfirmDialog.vue'), '确认对话框', true)
const ShortcutEditor = lazyHome(() => import('../components/ShortcutEditor.vue'), '快捷入口表单', true)
const Spotlight = lazyHome(() => import('./Spotlight.vue'), 'Spotlight', true)
const BackupDialog = lazyHome(() => import('../components/BackupDialog.vue'), '备份预览', true)
const HomeLayoutEditor = lazyHome(() => import('../components/HomeLayoutEditor.vue'), '布局编辑器')

const workspace = useLocalWorkspace()
const {
  preferences, updatePreferences, resetPreferences,
  shortcuts, folders, launcherOrder, applyShortcutBatch,
  homeWorkspaces, activeHomeWorkspaceId, saveHomeLayout,
  createHomeWorkspace, renameHomeWorkspace, moveHomeWorkspace,
  todos, addTodo, updateTodo, removeTodo, clearCompletedTodos,
  habits, addHabit, updateHabit, toggleHabitToday, removeHabit,
  countdowns, addCountdown, updateCountdown, removeCountdown,
  notes, activeNoteId, addNote, updateNote, removeNote,
  weatherCity, customSearchEngines, addCustomSearchEngine, removeCustomSearchEngine,
  focusTimer, startFocusTimer, pauseFocusTimer, resetFocusTimer, setFocusDuration, tickFocusTimer,
  createBackup, restoreBackup,
} = workspace

const query = ref('')
const webSearch = ref(false)
const surface = ref<Surface>(initialSurface())
const minimalMode = computed(() => surface.value === 'minimal')
const launchpadOpen = computed(() => surface.value === 'launchpad')
const systemPrefersDark = ref(false)
const effectiveTheme = computed(() => preferences.value.themeMode === 'system'
  ? (systemPrefersDark.value ? 'dark' : 'light')
  : preferences.value.themeMode)
watch(() => preferences.value.themePalette, (palette) => { document.documentElement.dataset.themePalette = palette }, { immediate: true })
watch(() => preferences.value.customTheme, theme => applyCustomTheme(document.documentElement, theme), { immediate: true })
const spotlight = ref<'spotlight' | 'find'>()
const notificationsOpen = ref(false)
const notificationTrigger = ref<HTMLButtonElement>()
const widgetColumn = ref<HTMLElement>()
const alertColumn = ref<HTMLElement>()
// Session history is deliberately separate from live, actionable save errors.
const notifications = reactive<NotificationGroups>(new Map())
let notificationId = 0
function notify(panel: PanelId, text: string, targetId?: string) {
  const messages = notifications.get(panel) ?? []
  const time = new Date().toTimeString().slice(0, 5)
  notifications.delete(panel)
  notifications.set(panel, [{ id: ++notificationId, text, targetId, time }, ...messages.slice(0, 2)])
}
function toggleTodo(id: string) {
  workspace.toggleTodo(id)
  const task = todos.value.find(item => item.id === id)
  if (task) notify('todos', (task.done ? '已完成' : '已恢复') + ' · ' + task.title, id)
}
watch(focusTimer, (current, previous) => {
  if (previous.endsAt && previous.endsAt <= Date.now() && current.phase !== previous.phase)
    notify('focus-timer', current.phase === 'focus' ? '休息结束' : '已完成一轮专注')
})
function closeNotifications() {
  notificationsOpen.value = false
  void nextTick(() => notificationTrigger.value?.focus())
}
function clearNotifications(panel?: PanelId, id?: number) {
  if (!panel) return notifications.clear()
  const remaining = id === undefined ? undefined : notifications.get(panel)?.filter(message => message.id !== id)
  if (remaining?.length) notifications.set(panel, remaining)
  else notifications.delete(panel)
}
const pendingBackup = shallowRef<import('../data/backup').WorkspaceBackup>()
const layoutEditorOpen = ref(false)
const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)')
const backupExportError = ref('')
const storageError = ref('')
const failedStorageWriteKeys = new Set<string>()
const pendingDestructiveAction = ref<{ title: string; description: string; confirmLabel?: string; run: () => void }>()
const searchBar = ref<{ focusSearch: () => void; showTranslationError: () => void }>()
const folderDialogOpen = ref(false)
const activeFolder = ref<ShortcutFolder>()
const folderWorkspaceId = ref('default')
const folderSaveError = ref('')
const shortcutDialog = ref(false)
const shortcutDraft = ref<Partial<Shortcut>>()
const shortcutWorkspaceId = ref('default')
const shortcutSaveError = ref('')
const coarsePointer = window.matchMedia?.('(pointer: coarse)')
const readViewport = () => ({ width: window.innerWidth, height: window.innerHeight, coarse: coarsePointer?.matches })
const viewport = ref(readViewport())
const desktopLayer = ref<HTMLElement>()
const spaceContent = ref<HTMLElement>()
let spaceAnimations: { element: HTMLElement; animation: Animation }[] = []
const {
  compact, activeHomeWorkspace, launchpadPreferences, layoutColumns,
  availableLauncherItems, allLauncherItems, folderPreviewItems, homeDockItems, dockFolderItems, launcherById,
} = useLauncherItems(workspace, viewport)
provide(compactShell, compact)
provide(dockPreview, shallowRef())
const desktopCovered = computed(() => overviewOpen.value || (compact.value && !!running.value?.active))
const { toggleDockItem, dockLauncherItem, reorderItems, moveLauncherItemByKeyboard } = useShellActions(workspace, allLauncherItems)
const shortcutLimitReached = computed(() => !shortcutDraft.value?.id && shortcuts.value.length >= 500)
const folderLimitReached = computed(() => !activeFolder.value && folders.value.length >= 500)
let wallpaperRotationTimer: number | undefined
let wallpaperRotationRequest = 0
let focusTimerInterval: number | undefined
const unavailableFolderShortcutIds = computed(() => folders.value
  .filter((folder) => folder.id !== activeFolder.value?.id)
  .flatMap((folder) => folder.shortcutIds))
const folderEditorShortcuts = computed(() => {
  const workspace = homeWorkspaces.value.find(w => w.id === folderWorkspaceId.value)
  return shortcuts.value.filter(shortcut => workspace?.itemIds.includes(shortcut.id))
})
let systemThemeQuery: MediaQueryList | undefined
function updateSystemTheme(event?: MediaQueryListEvent) {
  systemPrefersDark.value = event?.matches ?? systemThemeQuery?.matches ?? false
}
function importBookmarks(items: import('../types').BookmarkShortcutCandidate[]) {
    const normalizedItems = items.flatMap(({ title, url }) => {
      const normalized = normalizeWebUrl(url)
      return normalized ? [{ title, url: normalized }] : []
    })
    if (normalizedItems.length !== items.length) return { added: 0, error: '书签包含无效网址，请重新选择后再导入。' }
    if (shortcuts.value.length + normalizedItems.length > 500) return { added: 0, error: '快捷入口已达到 500 个上限，请先删除一些再导入。' }
    const newShortcuts: Shortcut[] = normalizedItems.map(({ title, url }) => {
      const cleanTitle = truncateCodePoints(title.trim(), 80) || url
      return {
        id: createLocalId(),
        title: cleanTitle,
        url,
        color: '#3d82f6',
        mark: Array.from(truncateCodePoints(cleanTitle, 2)).join(' ').toUpperCase(),
      }
    })
    if (!workspace.addShortcuts(newShortcuts, activeHomeWorkspaceId.value)) {
      return { added: 0, error: '书签未能完整导入；请检查网址或快捷入口数量后重试。' }
    }
    return { added: newShortcuts.length }
}

const homeWidgetContext = computed(() => ({
  preferences: preferences.value,
  todos: todos.value,
  addTodo,
  toggleTodo,
  habits: habits.value,
  countdowns: countdowns.value,
  notes: notes.value,
  activeNoteId: activeNoteId.value,
  weatherCity: weatherCity.value,
  focusTimer: focusTimer.value,
}))
const panelContext = computed<PanelPluginContext>(() => ({
  ...homeWidgetContext.value,
  backupExportError: backupExportError.value,
  customSearchEngines: customSearchEngines.value,
  availableShortcutSlots: Math.max(0, 500 - shortcuts.value.length),
  updatePreferences,
  resetPreferences: () => requestDestructiveAction('恢复默认设置？', '当前外观、组件和布局设置将恢复默认值。', resetPreferences, '恢复默认设置'),
  openShortcut: () => openShortcutDialog(),
  openShortcutFromBookmark: (title, url) => {
    openShortcutDialog()
    shortcutDraft.value = { title, url }
  },
  importBookmarks,
  workspaceTools: { shortcuts: shortcuts.value, workspaces: homeWorkspaces.value, activeId: activeHomeWorkspaceId.value, getBackup: createBackup, restore: restoreBackup, batch: applyShortcutBatch, importBookmarks },
  openFolder: () => openFolderEditor(),
  exportBackup: downloadBackup,
  previewBackup: backup => { pendingBackup.value = backup },
  updateTodo,
  removeTodo: (id) => requestDestructiveAction('删除待办？', '此待办将从本机移除。', () => removeTodo(id)),
  clearCompletedTodos: () => requestDestructiveAction('清除已完成待办？', '所有已完成的待办都将从本机移除。', clearCompletedTodos),
  addHabit,
  updateHabit,
  toggleHabitToday,
  removeHabit: (id) => requestDestructiveAction('删除习惯？', '此习惯及其打卡记录将从本机移除。', () => removeHabit(id)),
  addCountdown,
  updateCountdown,
  removeCountdown: (id) => requestDestructiveAction('删除纪念日？', '此纪念日将从本机移除。', () => removeCountdown(id)),
  addNote,
  selectNote: (id) => { activeNoteId.value = id },
  updateNote,
  removeNote: (id) => requestDestructiveAction('删除笔记？', '此笔记及其内容将从本机移除。', () => removeNote(id)),
  updateWeatherCity: (city) => { weatherCity.value = city },
  addCustomSearchEngine,
  removeCustomSearchEngine: (id) => requestDestructiveAction('删除自定义搜索引擎？', '删除后，将无法再用此搜索引擎搜索。', () => removeCustomSearchEngine(id)),
  startFocusTimer,
  pauseFocusTimer,
  resetFocusTimer,
  setFocusDuration,
}))
const backgroundStyle = useHomeLayout(launchpadPreferences, layoutColumns, viewport)
const [backupPresent, finishBackupLeave] = trackOverlay(pendingBackup)
const [, finishLayoutClose] = trackOverlay(layoutEditorOpen)
const [, finishSpotlightClose] = trackOverlay(spotlight)
const [folderPresent, finishFolderLeave] = trackOverlay(folderDialogOpen)
const [, finishShortcutClose] = trackOverlay(shortcutDialog)
const [confirmPresent, finishConfirmLeave] = trackOverlay(pendingDestructiveAction)
const launchpadPresent = ref(Boolean(launchpadOpen.value))
let launchpadTrigger: Element | null = null
let pendingOverview: typeof overviewRequest.value
watch(launchpadOpen, value => {
  if (value) {
    pendingOverview = undefined
    launchpadTrigger = document.activeElement
    launchpadPresent.value = true
  } else if (!launchpadTransitionCss) launchpadPresent.value = false
}, { flush: 'sync' })
function finishLaunchpadLeave() {
  if (launchpadOpen.value) return
  launchpadPresent.value = false
  const trigger = launchpadTrigger
  launchpadTrigger = null
  if (pendingOverview) {
    if (!desktopBlocked.value) overviewRequest.value = pendingOverview
    pendingOverview = undefined
    return
  }
  void nextTick(() => {
    const target = trigger?.isConnected && !trigger.closest('[inert],[aria-hidden=true]')
      ? trigger
      : document.querySelector<HTMLElement>('.window-frame.active:not([aria-hidden=true])') ?? document.getElementById('main-content')
    if (target instanceof HTMLElement && !target.closest('[inert]')) target.focus({ preventScroll: true })
  })
}
const overlayOpen = computed(() => backupPresent.value || folderPresent.value || confirmPresent.value || shortcutDialog.value
  || !!spotlight.value || notificationsOpen.value || layoutEditorOpen.value || recoveryPending.value)
const desktopBlocked = computed(() => overlayOpen.value || launchpadPresent.value || surface.value !== 'desktop' || webSearch.value)
function saveDesktopLayout(layout: DesktopLayout) {
  homeWorkspaces.value = homeWorkspaces.value.map(w => w.id === activeHomeWorkspaceId.value ? {...w,desktop:layout} : w)
}
watch(() => [preferences.value.wallpaperRotation, preferences.value.wallpaperRotationLastAt, preferences.value.wallpaper, preferences.value.customWallpaper] as const, () => { void scheduleWallpaperRotation() })

// The trigger and the background lock belong to the whole open/leave cycle.
// A new enter can finish the previous leave before the new backdrop mounts.
function trackOverlay(open: Ref<unknown>) {
  const present = ref(Boolean(open.value))
  let trigger: Element | null = null
  watch(open, value => {
    if (value && !present.value) {
      trigger = document.activeElement?.closest('.mission-control')
        ? document.querySelector('.mission-control-trigger') : document.activeElement
      present.value = true
    }
  })
  async function afterLeave() {
    if (open.value || !present.value) return
    present.value = false
    await nextTick()
    if (present.value) return
    // A confirmed action can remove its own trigger. Prefer the active
    // window before falling back to the earlier menu bar in document order.
    const target = trigger?.isConnected ? trigger
      : document.querySelector('.window-frame.active:not([aria-hidden=true])') ?? document.querySelector('.spotlight-trigger')
    trigger = null
    if (target instanceof HTMLElement && !target.closest('[inert]')) target.focus({ preventScroll: true })
  }
  return [present, afterLeave] as const
}

function showModal(dialog: HTMLDialogElement) {
  if (dialog.showModal) dialog.showModal()
  else dialog.open = true
}

function handleOverlayKeydown(event: KeyboardEvent) {
  if (isComposingKey(event)) { event.stopPropagation(); return }
  trapOverlayTab(event, event.currentTarget as HTMLElement)
}

function openWebUrl(url: string, newTab: boolean, event?: MouseEvent) {
  if (newTab || event?.ctrlKey || event?.metaKey || event?.shiftKey || event?.button === 1) {
    window.open(url, '_blank', 'noopener,noreferrer')
  } else window.location.assign(url)
}

function submitSearch(text = query.value, event?: MouseEvent) {
  spotlight.value = undefined
  const destination = buildSearchUrl(preferences.value.engine, preferences.value.mode, text, customSearchEngines.value)
  if (destination) openWebUrl(destination, preferences.value.openSearchInNewTab, event)
}

async function submitTranslation() {
  const submittedQuery = query.value
  try {
    const { buildTranslationUrl } = await retryAsyncLoad(() => import('../data/translation'))
    const destination = buildTranslationUrl(submittedQuery)
    if (destination) window.location.assign(destination)
  } catch {
    searchBar.value?.showTranslationError()
  }
}

function openLocalSearchResult(match: LauncherSearchMatch, event?: MouseEvent) {
  spotlight.value = undefined
  switchDesktopWorkspace(match.workspaceId)
  desktopOpen(match.item, event)
}

function requestWindow(request: Omit<WindowRequest, 'sequence'>) {
  showDesktop()
  // A newly activated window takes focus instead of the Launchpad opener.
  launchpadTrigger = null
  windowRequest.value = { sequence: ++windowSequence, ...request }
}

function openPanel(id: PanelId, targetId?: string) {
  requestWindow({ workspaceId: activeHomeWorkspaceId.value, panelId: id, targetId })
}

function switchDesktopWorkspace(id: string) {
  if(homeWorkspaces.value.some(w=>w.id===id))activeHomeWorkspaceId.value=id
}
function stopSpaceMotion() {
  for (const { element, animation } of spaceAnimations) {
    const transform = getComputedStyle(element).transform
    animation.cancel()
    if (transform && transform !== 'none') element.style.transform = transform
  }
  spaceAnimations = []
}
function switchSpaceMotion(id: string, previous?: string) {
  if (!previous || id === previous) return
  const from = homeWorkspaces.value.findIndex(space => space.id === previous)
  const to = homeWorkspaces.value.findIndex(space => space.id === id)
  const targets = [spaceContent.value, desktopLayer.value?.querySelector<HTMLElement>('.desktop-windows')].filter((element): element is HTMLElement => !!element)
  stopSpaceMotion()
  if (from < 0 || to < 0 || from === to || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
    targets.forEach(element => { element.style.transform = '' })
    return
  }
  const start = `translateX(${to > from ? 100 : -100}%)`
  for (const element of targets) {
    const transform = getComputedStyle(element).transform
    element.style.transform = !transform || transform === 'none' ? start : transform
    if (!element.animate) { element.style.transform = ''; continue }
    const animation = element.animate([{ transform: element.style.transform }, { transform: 'translateX(0)' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' })
    animation.onfinish = () => {
      const index = spaceAnimations.findIndex(item => item.animation === animation)
      if (index < 0) return
      spaceAnimations.splice(index, 1)
      element.style.transform = ''
    }
    spaceAnimations.push({ element, animation })
  }
}
watch(activeHomeWorkspaceId, switchSpaceMotion)
function openFinder(folderId?: string) {
  const owner=folderId?homeWorkspaces.value.find(w=>w.itemIds.includes(folderId)):undefined
  requestWindow({ workspaceId: owner?.id ?? activeHomeWorkspaceId.value, folderId })
}
function dismissSearch() {
  if (webSearch.value) {
    webSearch.value = false
    query.value = ''
  }
}
function dismissSearchOutside(event: PointerEvent) {
  if (event.target instanceof Element && !event.target.closest('.search-area,.engine-menu')) dismissSearch()
}
function desktopOpen(item: LauncherItem, event?: MouseEvent) {
  showDesktop()
  if (item.folder) openFinder(item.id)
  else openItem(item, event)
}
function setRecoveryPending(pending: boolean) {
  recoveryPending.value = pending
  if (pending) showDesktop()
}
function activateWindow(id: number) {
  requestWindow({ workspaceId: activeHomeWorkspaceId.value, windowId: id })
}
function windowAction(action: WindowAction, app = running.value?.front?.app) {
  requestWindow({ workspaceId: activeHomeWorkspaceId.value, action, app })
}
async function desktopMutation(action: import('../desktop/ownership').DesktopMutation) {
  try {
    const { applyDesktopMutation, desktopHistoryAvailability } = await import('../desktop/desktopOperations')
    finderOperationError.value=(await applyDesktopMutation(action,{preferences,workspaces:homeWorkspaces,folders,shortcuts,launcherOrder,createBackup}))??''
    desktopHistory.value=desktopHistoryAvailability()
    return !finderOperationError.value
  }catch{finderOperationError.value='桌面操作暂时无法加载，请重试。';return false}
}
function finderMembership(item: LauncherItem, folderId: string | null) {
  if(item.shortcut)void desktopMutation({kind:'membership',ids:[item.id],folderId})
}
function openItem(item: LauncherItem, event?: MouseEvent) {
  const panel = launcherPanel(item)
  if (item.folder) openFolderEditor(item.folder)
  else if (panel) openPanel(panel, item.id === 'wallpapers' ? 'wallpaper' : undefined)
  else if (item.shortcut) openWebUrl(item.shortcut.url, preferences.value.openShortcutsInNewTab, event)
}

function openFinderFolderEditor(workspaceId: string, parentId?:string) {
  openFolderEditor(undefined, workspaceId)
  folderParentId.value=parentId
}

const folderParentId=ref<string>()
function openFolderEditor(folder?: ShortcutFolder, workspaceId = activeHomeWorkspaceId.value) {
  folderParentId.value=folder?.parentId
  folderWorkspaceId.value = (folder && homeWorkspaces.value.find(w => w.itemIds.includes(folder.id))?.id) || workspaceId
  folderSaveError.value = ''
  activeFolder.value = folder
  folderDialogOpen.value = true
}

function saveMissionSpace(id: string, name: string): boolean {
  return id ? renameHomeWorkspace(id, name) : Boolean(createHomeWorkspace(name))
}

function requestHomeWorkspaceRemoval(id: string) {
  const workspace = homeWorkspaces.value.find((item) => item.id === id)
  if (!workspace || id === 'default') return
  const expected = JSON.stringify(workspace)
  requestDestructiveAction(
    '删除工作区？',
    `“${workspace.name}”中的快捷入口和文件夹会移回“${homeWorkspaces.value.find((item) => item.id === 'default')?.name ?? '主页'}”，不会被删除。`,
    () => { void performHomeWorkspaceRemoval(id, expected) },
  )
}
async function performHomeWorkspaceRemoval(id: string, expected: string) {
  const removed = await desktopMutation({ kind: 'remove-space', id, expected })
  if (removed && activeHomeWorkspaceId.value === id) activeHomeWorkspaceId.value = 'default'
}

function closeFolderDialog() {
  folderDialogOpen.value = false
  activeFolder.value = undefined
  folderSaveError.value = ''
}

function requestDestructiveAction(title: string, description: string, run: () => void, confirmLabel?: string) {
  if (pendingDestructiveAction.value) return
  pendingDestructiveAction.value = { title, description, run, confirmLabel }
}

function confirmDestructiveAction() {
  const action = pendingDestructiveAction.value
  pendingDestructiveAction.value = undefined
  action?.run()
}

function saveFolder(folder: ShortcutFolder) {
  const target = homeWorkspaces.value.find(w => w.id === folderWorkspaceId.value)
  if (!target || (activeFolder.value && !target.itemIds.includes(activeFolder.value.id)) || folder.shortcutIds.some(id => !target.itemIds.includes(id))) {
    folderSaveError.value = '工作区或入口归属已发生变化，请关闭后重新打开文件夹。'
    return
  }
  if(folderParentId.value&&!folders.value.some(f=>f.id===folderParentId.value&&target.itemIds.includes(f.id))){folderSaveError.value='父文件夹已变化，请重新打开。';return}
  if (!workspace.saveFolder({...folder,...(folderParentId.value?{parentId:folderParentId.value}:{})}, target.id)) {
    folderSaveError.value = '无法保存文件夹，请检查名称、颜色及数量限制。'
    return
  }
  folderSaveError.value = ''
  activeFolder.value = folder
  folderDialogOpen.value = false
}

function editLauncherItem(item: LauncherItem) {
  if (item.folder) openFolderEditor(item.folder)
  else if (item.shortcut) openShortcutDialog(item)
}

function removeLauncherItem(item: LauncherItem) {
  if (!item.folder && !item.shortcut) return
  requestDestructiveAction(
    item.folder ? '删除文件夹？' : '删除快捷入口？',
    item.folder ? `“${item.title}”文件夹将被移除，其中的快捷入口会保留。` : `“${item.title}”快捷入口将从本机移除。`,
    () => item.folder ? workspace.removeFolder(item.folder.id) : workspace.removeShortcut(item.shortcut!.id),
  )
}
function deleteDesktopSelection(ids: string[]) {
  if (!ids.length) return
  const workspaceId = activeHomeWorkspaceId.value
  requestDestructiveAction('删除所选项目？', `将从本机移除 ${ids.length} 个桌面项目。`, () => { void desktopMutation({ kind: 'delete', ids, workspaceId }) })
}
function moveDesktopSelection(ids: string[], workspaceId: string) { void desktopMutation({ kind: 'move', ids, workspaceId }) }
function membershipDesktopSelection(ids: string[], folderId: string | null) { void desktopMutation({ kind: 'membership', ids, folderId }) }

function requestFolderRemoval(id: string) {
  const folder = folders.value.find((candidate) => candidate.id === id)
  if (!folder) return
  requestDestructiveAction('删除文件夹？', `“${folder.title}”文件夹将被移除，其中的快捷入口会保留。`, () => {
    workspace.removeFolder(id)
    closeFolderDialog()
  })
}

function openFolderShortcut(shortcut: Shortcut, event?: MouseEvent) {
  openWebUrl(shortcut.url, preferences.value.openShortcutsInNewTab, event)
}

function openFolderShortcuts(items: Shortcut[]) {
  for (const shortcut of items) window.open(shortcut.url, '_blank', 'noopener,noreferrer')
}

function openShortcutDialog(item?: LauncherItem) {
  shortcutDraft.value = item?.shortcut
  shortcutWorkspaceId.value = item?.shortcut
    ? homeWorkspaces.value.find((workspace) => workspace.itemIds.includes(item.shortcut!.id))?.id ?? activeHomeWorkspaceId.value
    : activeHomeWorkspaceId.value
  shortcutSaveError.value = ''
  shortcutDialog.value = true
}

function saveShortcut(shortcut: Shortcut, workspaceId: string) {
  const normalizedUrl = normalizeWebUrl(shortcut.url)
  if (!normalizedUrl) {
    shortcutSaveError.value = '请输入有效的 HTTP 或 HTTPS 网址，例如 https://example.com。'
    return
  }
  const exists = shortcuts.value.some((item) => item.id === shortcut.id)
  if (!homeWorkspaces.value.some((workspace) => workspace.id === workspaceId)) {
    shortcutSaveError.value = '工作区已变化，请重新选择工作区后再保存。'
    return
  }
  if (!exists && shortcuts.value.length >= 500) {
    shortcutSaveError.value = '最多只能保存 500 个快捷入口，可先删除不用的入口。'
    return
  }
  if (!workspace.saveShortcut(normalizedUrl === shortcut.url ? shortcut : { ...shortcut, url: normalizedUrl }, workspaceId)) {
    shortcutSaveError.value = '快捷入口未能保存，请检查网址、工作区和数量限制后重试。'
    return
  }
  shortcutSaveError.value = ''
  shortcutDialog.value = false
}

function removeHomeWidget(id: HomeWidgetId) {
  updatePreferences({ homeWidgetIds: preferences.value.homeWidgetIds.filter((widgetId) => widgetId !== id) })
}

function resizeHomeWidget(id: HomeWidgetId, size: HomeWidgetSize) {
  updatePreferences({ homeWidgetSizes: { ...preferences.value.homeWidgetSizes, [id]: size } })
}

function reorderHomeWidgets(from: number, to: number) {
  const next = [...preferences.value.homeWidgetIds]
  const [widgetId] = next.splice(from, 1)
  if (!widgetId || to < 0 || to >= next.length + 1) return
  next.splice(to, 0, widgetId)
  updatePreferences({ homeWidgetIds: next })
}

async function downloadBackup() {
  try {
    const { downloadWorkspaceBackup } = await retryAsyncLoad(() => import('../data/downloadBackup'))
    downloadWorkspaceBackup(createBackup())
    notify('settings', '已发起备份下载', 'data')
    backupExportError.value = ''
    storageError.value = ''
  } catch (error) {
    backupExportError.value = error instanceof Error ? `导出失败：${error.message}` : '导出失败，请稍后重试。'
    storageError.value = backupExportError.value
  }
}

async function applyWorkspaceBackup(mode: 'merge' | 'replace') {
  const backup = pendingBackup.value
  if (!backup) return
  pendingBackup.value = undefined
  if (!window.indexedDB) { backupExportError.value = (await restoreBackup(backup, mode)) ?? ''; return }
  const snapshot = createBackup()
  const expected = JSON.stringify({ ...snapshot, exportedAt: '' })
  void import('../data/backupHistory').then(async module => {
    await module.captureHistory(snapshot, 'before-change')
    if (JSON.stringify({ ...createBackup(), exportedAt: '' }) !== expected) throw new Error('备份期间数据已变化，请重新导入。')
    backupExportError.value = (await restoreBackup(backup, mode)) ?? ''
  }).catch(error => { backupExportError.value = '导入已停止：' + (error instanceof Error ? error.message : '无法保存恢复点。') })
}

function openLayoutEditor() {
  if (!overlayOpen.value) layoutEditorOpen.value = true
}
async function applyHomeLayout(draft: LayoutEditorDraft) {
  const error = await saveHomeLayout(draft)
  if (!error) layoutEditorOpen.value = false
  return error
}

function requestOverview(app?: WindowApp, step?: OverviewRequest['step']) {
  showDesktop()
  // DesktopWindows rejects requests while the leaving Launchpad keeps it inert.
  if (launchpadPresent.value) pendingOverview = { app, step }
  else overviewRequest.value = { app, step }
}
function showDesktop() {
  notificationsOpen.value = false
  pendingOverview = undefined
  dismissSearch()
  surface.value = 'desktop'
}
function toggleLaunchpad() {
  dismissSearch()
  surface.value = launchpadOpen.value ? 'desktop' : 'launchpad'
}
watch(surface, (next, previous) => {
  if (next === 'minimal') searchBar.value?.focusSearch()
  if (next === 'desktop' && previous !== 'desktop' && !overlayOpen.value && !launchpadPresent.value) {
    const target = document.querySelector<HTMLElement>('.window-frame.active:not([aria-hidden=true])') ?? document.getElementById('main-content')
    target?.focus({ preventScroll: true })
  }
}, { flush: 'post' })
function openSpotlight(mode: 'spotlight' | 'find' = 'spotlight') {
  dismissSearch()
  spotlight.value = mode
}

async function runCommand(id: string) {
  spotlight.value = undefined
  await nextTick()
  if (id === 'find' || id === 'spotlight') openSpotlight(id)
  else if (id === 'web') {
    webSearch.value = true
    await nextTick()
    searchBar.value?.focusSearch()
  } else if (id === 'add') openShortcutDialog()
  else if (id === 'layout') openLayoutEditor()
  else if (id === 'minimal') {
    dismissSearch()
    surface.value = minimalMode.value ? 'desktop' : 'minimal'
  } else if (id === 'light' || id === 'dark' || id === 'system') updatePreferences({ themeMode: id })
  else if (id === 'home') {
    if (launchpadOpen.value) homeRequest.value++
    else { showDesktop(); switchDesktopWorkspace(homeWorkspaces.value[0]!.id) }
  } else if (id === 'desktop:finder') openFinder()
  else if (id === 'desktop:folder') openFolderEditor()
  else if (id === 'desktop:overview') requestOverview()
  else if (id === 'switch') requestOverview(undefined, 0)
  else if (id === 'expose') requestOverview(running.value?.front?.app)
  else if (id === 'cycle' && running.value?.next) activateWindow(running.value.next.id)
  else if (id === 'hide' || id === 'quit' || id === 'minimize' || id === 'maximize') windowAction(id)
  else if (id === 'launchpad') toggleLaunchpad()
  else if (id.startsWith('settings:')) openPanel('settings', id.slice(9))
  else if (id.startsWith('panel:')) openPanel(id.slice(6) as PanelId)
  else if (id.startsWith('record:')) {
    const [, kind, recordId] = /^record:(workspace|note|todo):(.+)$/s.exec(id) ?? []
    if (!recordId) return
    if (kind === 'workspace') {
      showDesktop()
      switchDesktopWorkspace(recordId)
    } else if (kind === 'note' && notes.value.some(n => n.id === recordId)) {
      activeNoteId.value = recordId
      openPanel('notes', recordId)
    } else if (kind === 'todo' && todos.value.some(t => t.id === recordId)) {
      openPanel('todos', recordId)
    }
  }
}

// Capture only delivered application shortcuts, before a grid consumes Ctrl+Down.
function handleAppKey(event: KeyboardEvent) {
  const view = running.value
  if (!view?.apps.length || desktopBlocked.value || overviewOpen.value || event.defaultPrevented ||
    isComposingKey(event) || event.altKey || !(event.metaKey || event.ctrlKey)) return
  const target = event.target instanceof Element ? event.target : document.activeElement
  if (target?.closest('input, textarea, select, [contenteditable], [role=textbox], [role=menu], [role=listbox], .finder-look')) return
  if (event.metaKey && !event.ctrlKey && event.key === 'Tab') requestOverview(undefined, event.shiftKey ? -1 : 1)
  else if (!event.shiftKey && event.key === '`' && view.next) activateWindow(view.next.id)
  else if (!event.shiftKey && event.ctrlKey && !event.metaKey && event.key === 'ArrowDown' && view.front) requestOverview(view.front.app)
  else return
  event.preventDefault()
  event.stopPropagation()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || isComposingKey(event) || overviewOpen.value || confirmPresent.value || recoveryPending.value) return
  if (event.key === 'Escape') {
    if (notificationsOpen.value) closeNotifications()
    else if (layoutEditorOpen.value) layoutEditorOpen.value = false
    else if (spotlight.value) spotlight.value = undefined
    else if (backupPresent.value) pendingBackup.value = undefined
    else if (shortcutDialog.value) {
      event.preventDefault()
      shortcutDialog.value = false
    } else if (folderPresent.value) closeFolderDialog()
    else if (webSearch.value) dismissSearch()
    else showDesktop()
    return
  }
  if (overlayOpen.value) return
  const modifier = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (modifier && !event.altKey && (key === 'k' || (event.shiftKey && key === 'p'))) {
    event.preventDefault()
    openSpotlight()
    return
  }
  const target = event.target instanceof HTMLElement ? event.target : null
  const editingText = target?.matches('input, textarea, [contenteditable="true"]') ?? false
  const navigatingComposite = Boolean(target?.closest('[role="menu"], [role="listbox"]'))
  // A focused application owns text editing and local keyboard commands.
  if (target?.closest('.window-frame') && (editingText || navigatingComposite)) return
  if (modifier && key === 'f' && (!editingText || target?.closest('.search-area'))) {
    event.preventDefault()
    openSpotlight('find')
    return
  }
  if ((editingText && !target?.closest('.launchpad-filter')) || navigatingComposite) return
  if ((event.key === 'F4' && !event.altKey) || (modifier && event.shiftKey && key === 'l')) {
    event.preventDefault()
    if (!event.repeat) toggleLaunchpad()
  } else if (!editingText && !event.altKey && (event.key === 'F3' || (event.ctrlKey && event.key === 'ArrowUp'))) {
    event.preventDefault()
    if (!event.repeat) requestOverview()
  } else if (!editingText && !modifier && key === '/' && !event.altKey) {
    event.preventDefault()
    if (searchBar.value) searchBar.value.focusSearch()
    else openSpotlight('find')
  }
}

function updateViewport() {
  viewport.value = readViewport()
}

async function scheduleWallpaperRotation() {
  const request = ++wallpaperRotationRequest
  if (wallpaperRotationTimer !== undefined) {
    window.clearTimeout(wallpaperRotationTimer)
    wallpaperRotationTimer = undefined
  }
  const current = preferences.value
  if (current.wallpaperRotation === 'off' || current.customWallpaper.trim()) return

  const { advanceWallpaperRotation, nextWallpaperRotationDelay } = await import('../data/wallpaperRotation')
  if (request !== wallpaperRotationRequest) return
  const latest = preferences.value
  if (latest.wallpaperRotation === 'off' || latest.customWallpaper.trim()) return

  const now = Date.now()
  const nextWallpaper = advanceWallpaperRotation(latest.wallpaper, latest.wallpaperRotation, latest.wallpaperRotationLastAt, now)
  if (nextWallpaper && (nextWallpaper.wallpaper !== latest.wallpaper || nextWallpaper.lastAt !== latest.wallpaperRotationLastAt)) {
    updatePreferences({ wallpaper: nextWallpaper.wallpaper, wallpaperRotationLastAt: nextWallpaper.lastAt })
  }
  const delay = nextWallpaperRotationDelay(latest.wallpaperRotation, preferences.value.wallpaperRotationLastAt, now)
  if (delay !== undefined) wallpaperRotationTimer = window.setTimeout(() => { void scheduleWallpaperRotation() }, delay)
}

function handleWallpaperRotationVisibility() {
  if (document.visibilityState === 'visible') void scheduleWallpaperRotation()
}

function syncFocusTimerInterval() {
  if (focusTimer.value.endsAt === null) {
    if (focusTimerInterval !== undefined) window.clearInterval(focusTimerInterval)
    focusTimerInterval = undefined
  } else if (focusTimerInterval === undefined) {
    focusTimerInterval = window.setInterval(tickFocusTimer, 1000)
  }
}

function handleFocusTimerVisibility() {
  if (document.visibilityState === 'visible') tickFocusTimer()
}

watch(() => focusTimer.value.endsAt, syncFocusTimerInterval, { flush: 'sync' })

function handleStorageWriteError(event: Event) {
  const detail = (event as CustomEvent<{ key?: unknown; conflict?: unknown }>).detail
  const key = detail?.key
  if (typeof key === 'string') failedStorageWriteKeys.add(key)
  storageError.value = detail?.conflict === true
    ? '本地数据未安全保存，当前编辑仍在内存中。请先导出备份。'
    : '本地数据未能保存。请检查浏览器存储空间，并先导出备份。'
}

function handleStorageWriteSuccess(event: Event) {
  const key = (event as CustomEvent<{ key?: unknown }>).detail?.key
  if (typeof key !== 'string') return
  failedStorageWriteKeys.delete(key)
  if (failedStorageWriteKeys.size === 0) storageError.value = backupExportError.value
}

let historyTimer: ReturnType<typeof setTimeout> | undefined
let historyDisposed = false
onMounted(() => {
  if (window.indexedDB) historyTimer = setTimeout(() => { void import('../data/backupHistory').then(module => {
    if (!historyDisposed) return module.captureDailyHistory(() => historyDisposed ? undefined : createBackup())
  }).catch(() => undefined) }, 2000)
  window.addEventListener('keydown', handleAppKey, true)
  window.addEventListener('keydown', handleKeydown)
  document.addEventListener('pointerdown',dismissSearchOutside,true)
  window.addEventListener('resize', updateViewport)
  coarsePointer?.addEventListener?.('change', updateViewport)
  window.addEventListener(storageWriteErrorEvent, handleStorageWriteError)
  window.addEventListener(storageWriteSuccessEvent, handleStorageWriteSuccess)
  document.addEventListener('visibilitychange', handleWallpaperRotationVisibility)
  document.addEventListener('visibilitychange', handleFocusTimerVisibility)
  syncFocusTimerInterval()
  void scheduleWallpaperRotation()
  if (typeof window.matchMedia === 'function') {
    systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
    updateSystemTheme()
    if (systemThemeQuery.addEventListener) systemThemeQuery.addEventListener('change', updateSystemTheme)
    else systemThemeQuery.addListener?.(updateSystemTheme)
  }
})
onBeforeUnmount(() => {
  stopSpaceMotion()
  historyDisposed = true
  if (historyTimer !== undefined) clearTimeout(historyTimer)
  applyCustomTheme(document.documentElement)
  delete document.documentElement.dataset.themePalette
  window.removeEventListener('keydown', handleAppKey, true)
  window.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('pointerdown',dismissSearchOutside,true)
  window.removeEventListener('resize', updateViewport)
  coarsePointer?.removeEventListener?.('change', updateViewport)
  window.removeEventListener(storageWriteErrorEvent, handleStorageWriteError)
  window.removeEventListener(storageWriteSuccessEvent, handleStorageWriteSuccess)
  document.removeEventListener('visibilitychange', handleWallpaperRotationVisibility)
  document.removeEventListener('visibilitychange', handleFocusTimerVisibility)
  if (focusTimerInterval !== undefined) window.clearInterval(focusTimerInterval)
  focusTimerInterval = undefined
  if (wallpaperRotationTimer !== undefined) window.clearTimeout(wallpaperRotationTimer)
  wallpaperRotationTimer = undefined
  wallpaperRotationRequest += 1
  if (systemThemeQuery?.removeEventListener) systemThemeQuery.removeEventListener('change', updateSystemTheme)
  else systemThemeQuery?.removeListener?.(updateSystemTheme)
  systemThemeQuery = undefined
})
</script>

<template>
  <main class="home mac-shell" :class="{ compact, 'theme-dark': effectiveTheme === 'dark', 'home-minimal': minimalMode }" :style="backgroundStyle">
    <a class="skip-link" :inert="overlayOpen || overviewOpen || undefined" href="#main-content">跳到快捷入口</a>
    <h1 class="visually-hidden">Infinity 新标签页</h1>
    <div class="background-shade"></div>
    <MenuBar v-if="!minimalMode" :view="running" @activate="activateWindow" :preferences="preferences" :show-names-override="activeHomeWorkspace.layout?.showNames"
      :blocked="overlayOpen || overviewOpen" :launchpad="launchpadOpen" @run="runCommand" @update="updatePreferences">
      <button type="button" class="home-workspace-trigger mission-control-trigger" :aria-label="`打开 Mission Control，当前：${activeHomeWorkspace.name}`" :aria-expanded="overviewOpen" aria-haspopup="dialog" title="Mission Control (F3)" @click="runCommand('desktop:overview')"><span>{{ activeHomeWorkspace.name }}</span></button>
      <template #clock>
        <button ref="notificationTrigger" class="notification-trigger" :class="{ 'has-notices': notifications.size }"
          aria-label="打开通知中心" title="通知中心" aria-haspopup="dialog"
          :aria-expanded="notificationsOpen" @click="notificationsOpen = true">
          <ClockWidget v-if="preferences.showClock" />
          <template v-else>通知</template>
        </button>
      </template>
    </MenuBar>

    <section id="main-content" :inert="overlayOpen || undefined" tabindex="-1">
      <div ref="desktopLayer" class="desktop-layer" :inert="desktopBlocked || undefined" :class="{ concealed: surface !== 'desktop' }">
        <div ref="spaceContent" class="space-content">
          <div v-if="widgetColumn && preferences.homeWidgetIds.length" class="widget-placeholder" />
          <Teleport :to="widgetColumn" :disabled="!widgetColumn">
            <HomeWidgetShelf
              v-if="preferences.homeWidgetIds.length" :inert="!widgetColumn && desktopCovered || undefined"
              :widget-ids="preferences.homeWidgetIds"
              :widget-sizes="preferences.homeWidgetSizes"
              :context="homeWidgetContext"
              @open="openPanel"
              @remove="removeHomeWidget"
              @reorder="reorderHomeWidgets"
              @resize="resizeHomeWidget"
            />
          </Teleport>
          <DesktopShell :workspace-id="activeHomeWorkspaceId" :workspaces="homeWorkspaces" :items="allLauncherItems"
            :layout="activeHomeWorkspace.desktop" :show-names="launchpadPreferences.showNames" :pinned="preferences.dockItemIds" :dock-drop="dockLauncherItem"
            :blocked="desktopBlocked || desktopCovered" :inert="desktopCovered || undefined" @layout="saveDesktopLayout"
            @order="workspace.setVisibleLauncherOrder" @open="desktopOpen" @edit="editLauncherItem"
            @finder="openFinder()" @create="openFolderEditor()" @remove="removeLauncherItem" @membership="finderMembership"
            @run="runCommand" @pin="toggleDockItem" @delete-batch="deleteDesktopSelection" @move-workspace="moveDesktopSelection" @membership-batch="membershipDesktopSelection" />
        </div>
        <DesktopWindows v-if="restoreWindows || windowRequest || overviewRequest" :blocked="desktopBlocked"
          :request="windowRequest" :context="panelContext" :overview-request="overviewRequest" :history="desktopHistory"
          :items="availableLauncherItems" :workspaces="homeWorkspaces" :workspace-id="activeHomeWorkspaceId" :dark="effectiveTheme==='dark'"
          :wallpaper="preferences.customWallpaper.trim() || preferences.wallpaper"
          @open="openItem" @edit="editLauncherItem" @remove="removeLauncherItem" :mutate="desktopMutation"
          @switch-workspace="switchDesktopWorkspace" @running="running=$event" @launch="launched=$event" @create="openFinderFolderEditor"
          :save-space="saveMissionSpace" @move-space="moveHomeWorkspace" @remove-space="requestHomeWorkspaceRemoval"
          @overview-change="overviewOpen = $event" @edit-layout="openLayoutEditor" />
      </div>
      <Transition name="launchpad" :css="launchpadTransitionCss" @after-leave="finishLaunchpadLeave">
        <Launchpad v-if="launchpadOpen" :key="[activeHomeWorkspaceId,homeRequest].join()" :blocked="overlayOpen || webSearch || !launchpadOpen"
          :items="allLauncherItems" :search-items="availableLauncherItems" :workspace="activeHomeWorkspace" :folders="folders"
          :preferences="launchpadPreferences" :columns="layoutColumns"
          :folder-shortcuts="folderPreviewItems" :dock-drop="dockLauncherItem"
          @close="showDesktop" @open="openItem" @create="openShortcutDialog()" @edit="editLauncherItem"
          @remove="removeLauncherItem" @toggle-dock="toggleDockItem" @reorder="reorderItems" @move-by-keyboard="moveLauncherItemByKeyboard" />
      </Transition>
      <template v-if="minimalMode">
        <button class="exit-minimal" aria-label="退出极简模式" @click="showDesktop">×</button>
        <ClockWidget v-if="preferences.showClock" />
      </template>
      <SearchBar
        ref="searchBar" :class="{ 'search-popup': webSearch }"
        v-if="(preferences.showSearchBar && !launchpadOpen && !launchpadPresent && !(compact && desktopCovered)) || webSearch || minimalMode"
        v-model="query"
        v-model:engine="preferences.engine"
        v-model:mode="preferences.mode"
        :visible-modes="preferences.visibleSearchModes"
        :custom-engines="customSearchEngines"
        :dark-theme="effectiveTheme === 'dark'"
        :blocked="overlayOpen || overviewOpen || launchpadPresent"
        :autofocus="minimalMode || webSearch"
        @search="submitSearch"
        @translate="submitTranslation"
      />
    </section>

    <HomeDock v-if="!minimalMode" :blocked="overlayOpen || overviewOpen" :items="homeDockItems" :launcher-by-id="launcherById" :view="running" :launched="launched" :pinned="preferences.dockItemIds" :launchpad="launchpadOpen"
      :magnification-enabled="!compact && preferences.dockMagnification" :icon-size="preferences.dockFollowLauncherSize ? launchpadPreferences.iconSize : preferences.dockIconSize"
      :icon-gap="preferences.dockIconGap" :dark-theme="effectiveTheme === 'dark'" :auto-hide="preferences.dockAutoHide"
      :folder-items="dockFolderItems" :dock-drop="dockLauncherItem" @open="desktopOpen" @remove="toggleDockItem" @run="runCommand" @activate="activateWindow" @overview="requestOverview" @hide="windowAction('hide', $event)" @show="windowAction('show', $event)" @quit="windowAction('quit', $event)" />
    <Teleport :to="alertColumn" :disabled="!alertColumn">
      <DesktopRecovery :operation-error="finderOperationError" :mutate="desktopMutation" @dismiss-error="finderOperationError=''"
        @pending="setRecoveryPending" @error="storageError=$event" @backup="downloadBackup" />
      <div v-if="storageError" :inert="overlayOpen && !notificationsOpen || undefined" class="storage-error-toast" role="alert">
        <span>{{ storageError }}</span>
        <button class="storage-error-export" type="button" @click="downloadBackup">导出备份</button>
        <button class="storage-error-dismiss" type="button" aria-label="关闭保存提示" @click="storageError = ''">×</button>
      </div>
    </Teleport>

    <dialog v-if="notificationsOpen" class="notification-center" aria-label="通知中心"
      @vue:mounted="showModal($event.el)" @keydown="handleOverlayKeydown" @cancel.prevent="closeNotifications" @click.self="closeNotifications">
      <NotificationCenter :timer="focusTimer" :groups="notifications" :pinned="!!preferences.homeWidgetIds.length"
        @open="openPanel" @close="closeNotifications" @clear="clearNotifications">
        <template #alerts><div ref="alertColumn" class="notification-alerts" /></template>
        <div ref="widgetColumn" />
      </NotificationCenter>
    </dialog>

    <HomeLayoutEditor v-if="layoutEditorOpen" :workspace="activeHomeWorkspace" :preferences="preferences" :save="applyHomeLayout"
      @close="layoutEditorOpen = false" @vue:unmounted="finishLayoutClose" />
    <dialog v-if="spotlight" class="spotlight" aria-label="Spotlight"
      @vue:mounted="showModal($event.el)" @vue:unmounted="finishSpotlightClose"
      @keydown="handleOverlayKeydown" @cancel.prevent="spotlight = undefined" @click.self="spotlight = undefined">
      <Spotlight :local="spotlight === 'find'" :items="availableLauncherItems" :folders="folders"
        :workspaces="homeWorkspaces" :active-workspace-id="activeHomeWorkspaceId" :hidden-item-ids="preferences.hiddenLauncherIds"
        :notes="notes" :todos="todos" @close="spotlight = undefined"
        @run="runCommand" @open="openLocalSearchResult" @search="submitSearch" />
      <button type="button" class="spotlight-close" aria-label="关闭 Spotlight" @click="spotlight = undefined">Esc</button>
    </dialog>

    <Transition name="overlay" :css="!!motion?.matches" @after-leave="finishBackupLeave">
      <BackupDialog v-if="pendingBackup" :backup="pendingBackup" @close="pendingBackup = undefined" @apply="applyWorkspaceBackup" />
    </Transition>

    <Transition name="overlay" :css="!!motion?.matches" @after-leave="finishFolderLeave">
      <FolderDialog
        v-if="folderDialogOpen"
        :inert="confirmPresent || undefined"
        :folder="activeFolder"
        :shortcuts="folderEditorShortcuts"
        :unavailable-shortcut-ids="unavailableFolderShortcutIds"
        :save-error="folderSaveError"
        :limit-reached="folderLimitReached"
        @close="closeFolderDialog"
        @save="saveFolder"
        @remove="requestFolderRemoval"
        @open-shortcut="openFolderShortcut"
        @open-all-shortcuts="openFolderShortcuts"
      />
    </Transition>

    <dialog v-if="shortcutDialog" @vue:mounted="showModal($event.el)" @vue:unmounted="finishShortcutClose" class="shortcut-dialog shortcut-editor" closedby="any" aria-labelledby="shortcut-dialog-title" aria-describedby="shortcut-dialog-description" @cancel.prevent="shortcutDialog = false" @keydown="handleOverlayKeydown">
      <header><div><h2 id="shortcut-dialog-title">{{ shortcutDraft?.id ? '编辑快捷入口' : '添加快捷入口' }}</h2><p id="shortcut-dialog-description">名称和网址为必填项</p></div><button type="button" aria-label="关闭" @click="shortcutDialog = false">×</button></header>
      <ShortcutEditor :shortcut="shortcutDraft" :initial-workspace-id="shortcutWorkspaceId" :workspaces="homeWorkspaces" :limit-reached="shortcutLimitReached" :save-error="shortcutSaveError" @save="saveShortcut" @close="shortcutDialog = false" />
    </dialog>

    <Transition name="overlay" :css="!!motion?.matches" @after-leave="finishConfirmLeave">
      <ConfirmDialog
        v-if="pendingDestructiveAction"
        :title="pendingDestructiveAction.title"
        :description="pendingDestructiveAction.description"
        :confirm-label="pendingDestructiveAction.confirmLabel"
        @cancel="pendingDestructiveAction = undefined"
        @confirm="confirmDestructiveAction"
      />
    </Transition>
  </main>
</template>
