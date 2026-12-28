<script setup lang="ts">
import { computed } from 'vue'
import { X } from '@lucide/vue'
import { isComposingKey, trapOverlayTab } from '../composables/overlayFocus'
import type { WorkspaceBackup } from '../data/backup'

const props = defineProps<{ backup: WorkspaceBackup }>()
const emit = defineEmits<{ close: []; apply: [mode: 'merge' | 'replace'] }>()
const backupExportedAtLabel = computed(() => {
  const timestamp = Date.parse(props.backup.exportedAt)
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : '未知'
})

function handleKeydown(event: KeyboardEvent) {
  if (isComposingKey(event)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  } else trapOverlayTab(event, event.currentTarget as HTMLElement)
}
</script>

<template>
  <div class="modal-backdrop backup-backdrop" @click.self="emit('close')">
    <section class="shortcut-dialog backup-dialog" role="dialog" aria-modal="true" aria-labelledby="backup-title" @keydown="handleKeydown">
      <header><div><h2 id="backup-title">恢复本地备份</h2><p>请先确认导入的数据</p></div><button type="button" aria-label="取消导入" @vue:mounted="$event.el.focus()" @click="emit('close')"><X :size="19" aria-hidden="true" /></button></header>
      <p class="backup-preview">备份时间：{{ backupExportedAtLabel }}</p>
      <ul class="backup-counts">
        <li>{{ backup.shortcuts.length }} 个快捷入口</li>
        <li>{{ backup.folders.length }} 个文件夹</li>
        <li>{{ backup.homeWorkspaces?.length ?? 1 }} 个主页工作区</li>
        <li>{{ backup.todos.length }} 条待办</li>
        <li>{{ backup.habits?.length ?? 0 }} 个习惯</li>
        <li>{{ backup.countdowns.length }} 个纪念日</li>
        <li>{{ backup.notes.length }} 条笔记</li>
        <li>{{ backup.customSearchEngines?.length ?? 0 }} 个自定义搜索引擎</li>
        <li v-if="backup.focusTimer">包含专注计时状态</li>
      </ul>
      <p class="backup-warning">覆盖会替换当前浏览器中的数据；合并会保留现有项目并按 ID 更新重合内容。</p>
      <footer>
        <button class="button-secondary" type="button" @click="emit('close')">取消</button>
        <button class="button-secondary" type="button" @click="emit('apply', 'merge')">合并导入</button>
        <button class="button-primary" type="button" @click="emit('apply', 'replace')">覆盖导入</button>
      </footer>
    </section>
  </div>
</template>
