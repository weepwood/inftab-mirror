<script setup lang="ts">
import type { WindowView } from '../desktop/windowManager'

defineProps<{ windows?: WindowView['windows'] }>()
const emit = defineEmits<{ activate: [id: number] }>()
</script>

<template>
  <button v-for="w in windows?.slice().reverse()" :key="w.id" role="menuitem" class="window-menu-item"
    :aria-current="w.current || undefined" @click="emit('activate', w.id)">
    <span :title="w.title">{{ w.panelId ? w.title : 'Finder · ' + w.title }}</span>
    <span :title="w.space">{{ w.hidden ? '已隐藏 · ' : '' }}{{ w.minimized ? '已最小化 · ' : '' }}{{ w.space }}</span>
  </button>
</template>
