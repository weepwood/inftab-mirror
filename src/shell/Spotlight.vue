<script setup lang="ts">
import { computed, h, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowUpRight, Command, Grid2X2, Search } from '@lucide/vue'
import { launcherIcons } from '../components/launcherIcons'
import { isComposingKey } from '../composables/overlayFocus'
import { filterCommands } from '../data/commands'
import { createLauncherSearchIndex, type LauncherSearchMatch } from '../data/launcherSearch'
import { searchDesktopRecords, readRecentCommands, rememberCommand, type SpotlightResult } from '../desktop/spotlight'
import type { LauncherItem, Note, ShortcutFolder, TodoItem } from '../types'
import type { HomeWorkspace } from '../data/homeWorkspaces'

const props = defineProps<{
  items: LauncherItem[]
  folders: ShortcutFolder[]
  workspaces: HomeWorkspace[]
  activeWorkspaceId: string
  hiddenItemIds: string[]
  notes: Note[]
  todos: TodoItem[]
  local?: boolean
}>()
const emit = defineEmits<{
  close: []
  run: [id: string]
  open: [match: LauncherSearchMatch, event?: MouseEvent]
  search: [query: string, event?: MouseEvent]
}>()

interface Result extends SpotlightResult {
  action?: string
  match?: LauncherSearchMatch
  path?: string
}

const root = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const composing = ref(false)
const query = ref('')
const local = ref(props.local)
const scope = ref(0)
const categories = ['应用', '文件夹', '工作区', '笔记', '待办', '命令']
const scopes = computed(() => local.value ? ['当前工作区', '全部工作区'] : ['全部', ...categories])
const limit = ref(12)
const selected = ref(0)
let recent: string[] = []
try { recent = readRecentCommands(sessionStorage) } catch { /* Optional session state. */ }

const index = computed(() => createLauncherSearchIndex(props))
const matches = computed(() => query.value.trim()
  ? index.value.search(query.value, props.activeWorkspaceId, !local.value || scope.value === 1)
  : [])

function entry(match: LauncherSearchMatch): Result {
  const { item, workspaceName, folderTitle } = match
  const path = folderTitle ? workspaceName + ' · ' + folderTitle : workspaceName
  const address = item.shortcut?.url.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return {
    id: 'item:' + item.id, label: item.title, action: item.action, match, path,
    group: item.folder ? '文件夹' : '应用',
    detail: item.action ? '内置应用' : address ? path + ' · ' + address : path,
  }
}

const results = computed<Result[]>(() => {
  if (local.value) return matches.value.slice(0, limit.value).map(entry)
  const text = query.value.trim()
  const category = scope.value ? scopes.value[scope.value] : undefined
  const groups: Record<string, Result[]> = Object.fromEntries(categories.map(name => [name, []]))
  for (const command of filterCommands(text)) {
    const id = command.id
    const action = id.startsWith('panel:') ? id.slice(6) : undefined
    if (action && props.hiddenItemIds.includes(action)) continue
    const group = action || id === 'desktop:finder' || id === 'launchpad' ? '应用' : '命令'
    groups[group]!.push({ ...command, action, group })
  }
  if (!text && !category) {
    // Empty Spotlight only shows trusted actions. Never reveal personal records or previous queries.
    const actions = Object.values(groups).flat()
    const pinned = recent.flatMap(id => {
      const item = actions.find(action => action.id === id)
      return item ? [{ ...item, group: '最近使用' }] : []
    })
    return [...pinned, ...actions.filter(item => !recent.includes(item.id))]
  }
  // Built-ins already have a command with English aliases. Website and folder matches use
  // the same cached index, workspace ownership and hidden-item rules as scoped search.
  if (!category || category === '应用' || category === '文件夹') {
    for (const match of matches.value) {
      if (match.item.action) continue
      const group = groups[match.item.folder ? '文件夹' : '应用']!
      if (group.length < 12) group.push(entry(match))
    }
  }
  for (const record of searchDesktopRecords(text, props, category)) groups[record.group]!.push(record)
  if (category) return groups[category]!
  const sections = Object.values(groups)
  // A folder or Space can also match every website inside it. Put its exact
  // name above those contextual matches so Enter opens the intended location.
  const normalized = text.normalize('NFKC').toLowerCase()
  const exact = sections.findIndex(section => section.some(item => item.label.normalize('NFKC').toLowerCase() === normalized))
  if (exact > 0) sections.unshift(...sections.splice(exact, 1))
  return [...sections.flat(), { id: 'search', group: '网页搜索', label: '搜索“' + text + '”', detail: '使用当前搜索引擎' }]
})

const current = computed(() => results.value[selected.value])
const preview = computed(() => {
  const match = current.value?.match
  const folder = match?.item.folder
  if (!folder) return current.value?.excerpt
  const members = new Set(props.workspaces.find(w => w.id === match.workspaceId)?.itemIds)
  const links = new Set(folder.shortcutIds)
  const children = props.items.filter(item => members.has(item.id) && !props.hiddenItemIds.includes(item.id)
    && (item.folder?.parentId === folder.id || item.shortcut && links.has(item.id)))
  return [children.length + ' 项', ...children.slice(0, 3).map(item => item.title)].join(' · ')
})
function description(result: Result) {
  return current.value === result && preview.value ? result.detail + ' · ' + preview.value : result.detail
}

function icon(result: Result) {
  if (result.action) return launcherIcons[result.action]
  if (result.match) return ArrowUpRight
  if (result.group === '笔记') return launcherIcons.notes
  if (result.group === '待办') return launcherIcons.todos
  if (result.group === '工作区' || result.id === 'desktop:overview') return Grid2X2
  return result.id === 'search' ? Search : Command
}

function ResultIcon({ result }: { result: Result }) {
  if (result.match?.item.folder) return h('span', { class: 'mac-folder-icon', 'aria-hidden': true })
  return h('span', {
    class: ['spotlight-icon', { builtin: result.action }],
    'data-action': result.action, 'data-system': result.id, 'aria-hidden': true,
  }, h(icon(result) ?? Command, { size: 18, strokeWidth: 1.8 }))
}

watch([query, scope, local], () => {
  limit.value = 12
  root.value?.querySelector('.spotlight-results')?.scrollTo?.(0, 0)
})
watch(results, list => {
  // A missing local result must never turn Enter into an implicit web request.
  selected.value = list.length && list[0]?.id !== 'search' ? 0 : -1
}, { immediate: true })

function select(index: number) {
  selected.value = index
  void nextTick(() => root.value?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' }))
}

function run(result?: Result, event?: MouseEvent) {
  if (!result) return
  if (result.match) emit('open', result.match, event)
  else if (result.id === 'search') emit('search', query.value.trim(), event)
  else if (result.id === 'find') {
    local.value = true
    scope.value = 0
    query.value = ''
    input.value?.focus()
  } else {
    if (!result.id.startsWith('record:')) {
      try { rememberCommand(result.id, sessionStorage) } catch { /* Storage denied. */ }
    }
    emit('run', result.id)
  }
}

function keydown(event: KeyboardEvent) {
  if (composing.value || isComposingKey(event)) { event.stopPropagation(); return }
  if (event.key === 'Escape') {
    event.stopPropagation()
    event.preventDefault()
    emit('close')
  } else if (event.target === input.value) {
    const count = results.value.length
    if (count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      select((selected.value + (event.key === 'ArrowDown' ? 1 : -1) + count) % count)
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault()
      const last = count - (results.value.at(-1)?.id === 'search' ? 2 : 1)
      if (last >= 0) select(event.key === 'PageUp' ? 0 : last)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(current.value, event.ctrlKey || event.metaKey || event.shiftKey ? new MouseEvent('click', event) : undefined)
    }
  }
}

onMounted(() => input.value?.focus())
</script>

<template>
  <div ref="root" class="spotlight-shell" @keydown="keydown">
    <header>
      <Search :size="28" aria-hidden="true" />
      <input ref="input" v-model="query" type="search" role="combobox" :aria-label="local ? '搜索快捷入口名称或网址' : 'Spotlight 搜索'"
        @compositionstart="composing = true" @compositionend="composing = false"
        :placeholder="local ? '搜索快捷入口名称或网址' : 'Spotlight 搜索'" autocomplete="off" spellcheck="false"
        maxlength="200" aria-expanded="true" aria-controls="spotlight-results" aria-autocomplete="list"
        :aria-activedescendant="selected >= 0 ? 'result-' + selected : undefined" />
    </header>
    <div class="spotlight-scopes" role="group" :aria-label="local ? '查找范围' : '搜索分类'">
      <button v-for="(label, i) in scopes" :key="label" :aria-pressed="scope === i"
        @click="scope = i; input?.focus()">{{ label }}</button>
      <span v-if="local" role="status">{{ matches.length }} 项结果</span>
    </div>
    <div class="spotlight-body">
      <div class="spotlight-results">
        <div id="spotlight-results" role="listbox" aria-label="搜索结果">
          <template v-for="(result, i) in results" :key="result.id">
            <div v-if="!local && results[i-1]?.group !== result.group" class="spotlight-group" aria-hidden="true">{{ result.group }}</div>
            <div :id="'result-' + i" role="option" :aria-label="result.label" :aria-description="description(result)" :aria-selected="i === selected"
              class="spotlight-option" :class="{ 'spotlight-top': i === 0 && result.id !== 'search' }"
              @pointermove="result.id !== 'search' && $event.pointerType !== 'touch' && (selected = i)" @click="run(result, $event)"
              @auxclick.middle.prevent="result.match && run(result, $event)">
              <ResultIcon :result="result" />
              <span>{{ result.label }}</span><small>{{ description(result) }}</small>
            </div>
          </template>
        </div>
        <p v-if="!local && !results.length" class="spotlight-empty" role="status">{{ query.trim() ? '没有匹配的结果' : '输入关键词查找' }}</p>
        <div v-else-if="!results.length" class="spotlight-empty">
          <p role="status">{{ query.trim() ? '没有匹配的快捷入口' : '查找网站、文件夹和内置应用' }}</p>
          <button @click="emit('run', 'add')">添加快捷入口</button>
          <button @click="emit('run', 'desktop:folder')">创建文件夹</button>
        </div>
        <button v-else-if="local && matches.length > limit" class="spotlight-more" @click="limit += 12; input?.focus()">显示更多（还有 {{ matches.length - limit }} 项）</button>
      </div>
      <aside v-if="current && current.id !== 'search'" class="spotlight-preview" aria-hidden="true">
        <ResultIcon :result="current" />
        <strong>{{ current.label }}</strong>
        <small>{{ current.match && !current.action ? current.path : current.group }}</small>
        <span v-if="preview || current.detail !== current.group">{{ preview ?? current.match?.item.shortcut?.url ?? current.detail }}</span>
      </aside>
    </div>
    <footer>
      <span>{{ local ? '仅在本机查找' : 'Spotlight' }}</span>
      <span v-if="current?.match?.item.shortcut" class="spotlight-new-tab">⇧ ↵ 新标签页</span>
      <span>↑ ↓ 选择</span><span>↵ 打开</span><span>Esc 关闭</span>
    </footer>
  </div>
</template>

<style>
.spotlight-shell { display: flex; flex-direction: column; max-height: min(540px, calc(100dvh - 26px - env(safe-area-inset-top) - env(safe-area-inset-bottom))); }
.spotlight header, .spotlight footer, .spotlight-scopes {
  display: flex;
  align-items: center;
  flex: none;
  gap: 14px;
  color: var(--mac-muted);
}
.spotlight header {
  padding: 15px 76px 15px 20px;
  border-bottom: 1px solid var(--mac-separator);
  background: var(--mac-sheen, none);
}
.spotlight header:focus-within { box-shadow: inset 0 -2px var(--mac-focus); }
.spotlight header:focus-within > svg { color: var(--mac-accent-ink); }
.spotlight header input {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--mac-ink);
  font: 400 var(--mac-size-display)/1.25 var(--mac-font);
  letter-spacing: -.02em;
  caret-color: var(--mac-focus);
}
.spotlight header input:focus-visible { outline: none; }
.spotlight header input::placeholder { color: var(--mac-muted); }
.spotlight-scopes {
  margin: 10px 12px 0;
  padding: 4px;
  gap: 2px;
  overflow-x: auto;
  white-space: nowrap;
  border-radius: 24px;
  background: var(--bar-hover);
  font-size: var(--mac-size-label);
}
.spotlight-scopes button { flex: 1 0 auto; border-radius: 18px; background: transparent; min-height: 32px; white-space: nowrap; }
.spotlight-scopes span { margin-inline: 8px; }
.spotlight-scopes button[aria-pressed=true] { color: var(--mac-ink); background: var(--mac-window); box-shadow: var(--mac-edge), 0 1px 4px #0002; font-weight: 600; }
.spotlight-scopes button:focus-visible { outline: 2px solid var(--mac-focus); outline-offset: -2px; }
.spotlight-body { display: flex; min-height: 0; }
.spotlight-results {
  flex: 1;
  min-width: 0;
  padding: 8px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  touch-action: pan-y;
}
.spotlight-group { padding: 9px 11px 5px; font-size: var(--mac-size-label); font-weight: 600; color: var(--mac-muted); }
.spotlight-option {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 6px 12px;
  border-radius: 9px;
  line-height: 1.4;
  cursor: default;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.spotlight-option > span:nth-child(2), .spotlight-option small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.spotlight-option small { max-width: min(260px, 34vw); font-size: var(--mac-size-label); color: var(--mac-muted); }
.spotlight-option.spotlight-top {
  grid-template-columns: 40px minmax(0, 1fr);
  gap: 1px 12px;
  padding-block: 12px;
  border-radius: 14px;
  font-size: var(--mac-size-section);
  font-weight: 600;
}
.spotlight-top[aria-selected=false] { background: var(--bar-hover); }
.spotlight-option.spotlight-top > :first-child { grid-row: span 2; --folder-size: 40px; margin: 0; }
.spotlight-top .spotlight-icon { width: 40px; height: 40px; }
.spotlight-top svg { width: 24px; height: 24px; }
.spotlight-option.spotlight-top small { max-width: 100%; font-weight: 400; }
.spotlight-option[aria-selected=true] {
  background: var(--mac-selection);
  color: var(--mac-selection-ink);
  box-shadow: var(--mac-edge), 0 1px 3px #0002;
}
.spotlight-option[aria-selected=true] small { color: inherit; }
.spotlight-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  background: var(--bar-hover);
}
.spotlight-icon:is([data-system="desktop:finder"],[data-system="launchpad"]) svg { visibility: hidden; }
.spotlight-option .mac-folder-icon { --folder-size: 28px; margin-block: 2.5px; }
.spotlight-empty { padding: 24px 0 32px; text-align: center; color: var(--mac-muted); }
.spotlight-empty button { margin: 5px; color: var(--mac-ink); }
.spotlight-more { display: block; margin: 8px auto; }
.spotlight footer { padding: 10px 20px; border-top: 1px solid var(--mac-separator); font-size: var(--mac-size-label); }
.spotlight footer span:first-child { margin-right: auto; font-weight: 600; }
.spotlight-preview { display: none; }
@media (min-width: 900px) and (min-height: 500px) {
  .spotlight-body:has(.spotlight-preview, [role=option] ~ [role=option]) {
    min-height: min(308px, calc(100dvh - 196px - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
  }
  .spotlight-option small { max-width: 190px; }
  .spotlight-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex: 0 0 calc(35% - 12px);
    min-width: 0;
    margin: 8px 10px 8px 2px;
    padding: 20px;
    border: 1px solid var(--mac-line);
    border-radius: var(--mac-radius-window);
    background: var(--mac-preview);
    box-shadow: var(--mac-edge), 0 2px 5px #0001;
    text-align: center;
    overflow-wrap: anywhere;
    line-height: 1.4;
  }
  .spotlight-preview .spotlight-icon { width: 72px; height: 72px; }
  .spotlight-preview .spotlight-icon[data-system^="item:"]:not(.builtin) { background: var(--mac-selection-soft); color: var(--mac-accent-ink); }
  .spotlight-preview svg { width: var(--mac-icon-glyph); height: var(--mac-icon-glyph); }
  .spotlight-preview .mac-folder-icon { --folder-size: 76px; }
  .spotlight-preview :is(strong, small, span:last-child) {
    max-width: 100%;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
  }
  .spotlight-preview strong { margin-top: 8px; font-size: var(--mac-size-title); font-weight: 600; }
  .spotlight-preview small { color: var(--mac-muted); font-size: var(--mac-size-body); }
  .spotlight-preview span:last-child { font-size: var(--mac-size-body); -webkit-line-clamp: 4; }
}
@media (max-width: 480px), (max-height: 450px) {
  .spotlight header { padding: 8px 56px 8px 12px; gap: 8px; }
  .spotlight header input { font-size: var(--mac-size-title); }
  .spotlight-scopes { margin: 6px 8px 0; }
  .spotlight-scopes button { padding-inline: 4px; }
  .spotlight footer { padding: 9px 12px; font-size: var(--mac-size-caption); gap: 8px; }
  .spotlight-option { gap: 8px; padding: 8px; }
  .spotlight-option small { max-width: 26vw; }
}
@media (pointer: coarse) {
  .spotlight-scopes button { min-height: 40px; }
}
@media (forced-colors: active) {
  .spotlight-scopes [aria-pressed=true] { text-decoration: underline; border: 2px solid Highlight; }
  .spotlight-option[aria-selected=true] { background: Highlight; color: HighlightText; }
  .spotlight-option[aria-selected=true] small { color: HighlightText; }
  .spotlight-icon:is([data-system="desktop:finder"],[data-system="launchpad"]) svg { visibility: visible; }
}
</style>
