<script setup lang="ts">
import { trapOverlayTab, isComposingKey } from '../composables/overlayFocus'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FolderOpen, Pencil, Trash2, X } from '@lucide/vue'
import type { Shortcut, ShortcutFolder } from '../types'
import { createLocalId } from '../data/createId'
import { truncateCodePoints } from '../data/text'

const props = defineProps<{ folder?: ShortcutFolder; shortcuts: Shortcut[]; unavailableShortcutIds?: string[]; saveError?: string; limitReached?: boolean }>()
const emit = defineEmits<{
  close: []
  save: [folder: ShortcutFolder]
  remove: [id: string]
  openShortcut: [shortcut: Shortcut, event?: MouseEvent]
  openAllShortcuts: [shortcuts: Shortcut[]]
}>()

const editing = ref(false)
const title = ref('')
const color = ref('')
const selectedIds = ref<string[]>([])
const error = ref('')
const dialog = ref<HTMLElement>()
const titleInput = ref<HTMLInputElement>()
const shortcutById = computed(() => new Map(props.shortcuts.map((shortcut) => [shortcut.id, shortcut])))
const folderShortcutItems = computed(() => selectedIds.value.flatMap((id) => {
  const shortcut = shortcutById.value.get(id)
  return shortcut ? [shortcut] : []
}))
const returnFocusTarget = document.activeElement

function resetDraft(folder?: ShortcutFolder) {
  editing.value = !folder
  title.value = folder?.title ?? ''
  color.value = folder?.color ?? '#4176e8'
  selectedIds.value = [...(folder?.shortcutIds ?? [])]
  error.value = ''
}
watch(() => props.folder, resetDraft, { immediate: true })

function focusInitialElement() {
  if (editing.value) titleInput.value?.focus()
  else (dialog.value?.querySelector<HTMLElement>('.folder-launcher')
    ?? dialog.value?.querySelector<HTMLElement>('header button'))?.focus()
}

watch(editing, focusInitialElement, { flush: 'post' })
onMounted(focusInitialElement)
onBeforeUnmount(() => {
  // An inert opener is restored by App after the backdrop has left.
  if (returnFocusTarget instanceof HTMLElement && returnFocusTarget.isConnected && !returnFocusTarget.closest('[inert]')) {
    returnFocusTarget.focus()
  }
})

function toggleShortcut(id: string, checked: boolean) {
  selectedIds.value = checked
    ? [...new Set([...selectedIds.value, id])]
    : selectedIds.value.filter((itemId) => itemId !== id)
}

function shortcutIconSource(shortcut: Shortcut) {
  if (!shortcut.icon) return undefined
  return /^(https?:|data:|\/)/i.test(shortcut.icon)
    ? shortcut.icon
    : `${import.meta.env.BASE_URL}inftab-icons/${shortcut.icon}`
}

function cancelEditing() {
  if (props.folder) resetDraft(props.folder)
  else emit('close')
}

function handleDialogKeydown(event: KeyboardEvent) {
  if (isComposingKey(event)) { event.stopPropagation(); return }
  if (event.defaultPrevented) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (editing.value) cancelEditing()
    else emit('close')
    return
  }
  const target = event.target
  if (target instanceof HTMLElement && target.matches('.folder-launcher') && event.key.startsWith('Arrow')) {
    const grid = target.parentElement!
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key]
    if (step) {
      event.preventDefault()
      const buttons = [...grid.querySelectorAll<HTMLElement>('.folder-launcher')]
      buttons[buttons.indexOf(target) + step]?.focus()
    }
  }
  trapOverlayTab(event, dialog.value)
}
function nameKey(event:KeyboardEvent){
  if(event.key==='Enter'&&!isComposingKey(event)){event.preventDefault();event.stopPropagation();save()}
}
function save() {
  if(props.limitReached)return
  const cleanTitle = title.value.trim()
  if (!cleanTitle) {
    error.value = '请输入文件夹名称。'
    titleInput.value?.focus()
    return
  }
  emit('save', {
    id: props.folder?.id ?? createLocalId(),
    title: truncateCodePoints(cleanTitle, 80),
    shortcutIds: [...new Set(selectedIds.value)],
    color: color.value,
    mark: '▣',
  })
}
</script>

<template>
  <div class="modal-backdrop folder-backdrop" @click.self="emit('close')">
    <section ref="dialog" class="shortcut-dialog folder-dialog" :class="{ 'folder-view-mode': !editing }" role="dialog" aria-modal="true" :aria-labelledby="editing ? 'folder-edit-title' : 'folder-view-title'" @keydown="handleDialogKeydown">
      <header>
        <div v-if="editing"><h2 id="folder-edit-title">{{ folder ? '编辑文件夹' : '新建文件夹' }}</h2><p>把常用网站整理到一个入口中</p></div>
        <div v-else class="folder-dialog-heading"><FolderOpen :size="21" :style="{ color: folder?.color }" /><div><h2 id="folder-view-title">{{ folder?.title }}</h2><p>{{ folderShortcutItems.length }} 个快捷入口</p></div></div>
        <button type="button" aria-label="关闭文件夹" @click="emit('close')"><X :size="19" /></button>
      </header>

      <template v-if="editing">
        <label>文件夹名称<input ref="titleInput" v-model="title" maxlength="80" required placeholder="例如：工作" @keydown="nameKey" :aria-invalid="error?true:undefined" :aria-describedby="error?'folder-input-error':undefined" @input="error = ''" /></label>
        <label class="color-field">文件夹颜色<input v-model="color" type="color" /></label>
        <p class="folder-selection-label">选择要收纳的快捷入口</p>
        <div class="folder-choice-list">
          <label v-for="shortcut in shortcuts" :key="shortcut.id" class="folder-choice" :class="{ unavailable: unavailableShortcutIds?.includes(shortcut.id) }">
            <input type="checkbox" :checked="selectedIds.includes(shortcut.id)" :disabled="unavailableShortcutIds?.includes(shortcut.id)" @change="toggleShortcut(shortcut.id, ($event.target as HTMLInputElement).checked)" />
            <span class="folder-choice-mark" :style="{ backgroundColor: shortcut.color }">{{ shortcut.mark }}</span>
            <span>{{ shortcut.title }}<small v-if="unavailableShortcutIds?.includes(shortcut.id)">已在其他文件夹</small></span>
          </label>
          <p v-if="!shortcuts.length" class="folder-empty">先添加快捷入口，再将它们放入文件夹。</p>
        </div>
        <p v-if="limitReached" class="backup-error" role="status">最多只能保存 500 个文件夹。</p>
        <p v-if="error || saveError" id="folder-input-error" class="backup-error" role="alert">{{ error || saveError }}</p>
        <footer>
          <button class="button-secondary" type="button" @click="cancelEditing">取消</button>
          <button class="button-primary" type="button" :disabled="limitReached" @click="save">保存文件夹</button>
        </footer>
      </template>

      <template v-else>
        <div v-if="folderShortcutItems.length" class="folder-toolbar">
          <span>将在 {{ folderShortcutItems.length }} 个新标签页打开</span>
          <button class="button-secondary" type="button" @click="emit('openAllShortcuts', folderShortcutItems)">打开全部</button>
        </div>
        <div class="folder-launcher-grid">
          <button v-for="shortcut in folderShortcutItems" :key="shortcut.id" type="button" class="folder-launcher" :title="shortcut.url" @click="emit('openShortcut', shortcut, $event)" @auxclick.middle.prevent="emit('openShortcut', shortcut, $event)">
            <span class="folder-launcher-icon" :style="{ backgroundColor: shortcut.color }" aria-hidden="true">
              <img v-if="shortcutIconSource(shortcut)" :src="shortcutIconSource(shortcut)" decoding="async" alt="" />
              <span v-else>{{ shortcut.mark }}</span>
            </span>
            <span class="folder-launcher-title">{{ shortcut.title }}</span>
            <small aria-hidden="true">{{ shortcut.url.split('/')[2] }}</small>
          </button>
          <p v-if="!folderShortcutItems.length" class="folder-empty">这个文件夹还没有快捷入口。</p>
        </div>
        <footer>
          <button class="button-secondary danger-action" type="button" @click="folder && emit('remove', folder.id)"><Trash2 :size="15" /> 删除文件夹</button>
          <span class="folder-footer-spacer"></span>
          <button class="button-secondary" type="button" @click="editing = true"><Pencil :size="15" /> 编辑</button>
          <button class="button-primary" type="button" @click="emit('close')">返回</button>
        </footer>
      </template>
    </section>
  </div>
</template>
