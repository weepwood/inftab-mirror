<script lang="ts">
import { computed, ref } from 'vue'

// The menu bar and desktop share one minute boundary and one set of listeners.
const now = ref(new Date())
let activeClocks = 0
let timer: number | undefined
const time = computed(() => new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}).format(now.value))
const date = computed(() => new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
}).format(now.value))

function refresh() {
  now.value = new Date()
  window.clearTimeout(timer)
  timer = window.setTimeout(refresh, 60_000 - now.value.getTime() % 60_000)
}
</script>

<script setup lang="ts">
import { onBeforeMount, onBeforeUnmount } from 'vue'

onBeforeMount(() => {
  activeClocks++
  if (activeClocks > 1) return
  refresh()
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', refresh)
})
onBeforeUnmount(() => {
  activeClocks--
  if (activeClocks > 0) return
  window.clearTimeout(timer)
  timer = undefined
  window.removeEventListener('focus', refresh)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<template>
  <time class="home-clock" :datetime="now.toISOString()" aria-label="当前时间和日期">
    <span class="clock-time">{{ time }}</span>
    <span class="clock-date">{{ date }}</span>
  </time>
</template>
