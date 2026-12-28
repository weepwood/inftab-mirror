<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { getFocusTimerDurationMs, type FocusTimerState } from '../data/focusTimerState'
import { appName, type PanelId } from '../plugins/routes'

export type NotificationGroups = Map<PanelId, { text: string; time: string; targetId?: string }[]>
defineProps<{ timer: FocusTimerState; groups: NotificationGroups }>()
const emit = defineEmits<{ open: [id: PanelId, targetId?: string]; clear: [id?: PanelId]; close: [] }>()
const closeButton = ref<HTMLButtonElement>()
onMounted(() => closeButton.value?.focus())
const phases = { focus: '专注', 'short-break': '短暂休息', 'long-break': '长休息' }
function clear(id?: PanelId) {
  emit('clear', id)
  closeButton.value?.focus()
}
</script>

<template>
  <section class="notification-panel">
    <header>
      <h2>通知中心</h2>
      <button v-if="groups.size" @click="clear()">清除全部通知</button>
      <button ref="closeButton" aria-label="关闭通知中心" @click="emit('close')">×</button>
    </header>
    <slot name="alerts" />
    <div class="notification-body">
      <button class="notification-focus" @click="emit('open', 'focus-timer')">
        <strong>{{ phases[timer.phase] }} · {{ timer.endsAt ? '进行中' : timer.remainingMs < getFocusTimerDurationMs(timer) ? '已暂停' : '待开始' }}</strong>
        已完成 {{ timer.completedSessions }} 轮专注
      </button>
      <p v-if="!groups.size" class="notification-empty">本次会话暂无通知</p>
      <section v-for="[id, messages] in Array.from(groups).reverse()" :key="id" class="notification-group">
        <header>
          <h3>{{ appName(id) }}</h3>
          <button :aria-label="'清除' + appName(id) + '通知'" @click="clear(id)">清除</button>
        </header>
        <button v-for="(message, i) in messages" :key="i" @click="emit('open', id, message.targetId)">
          <span :title="message.text">{{ message.text }}</span>
          <time>{{ message.time }}</time>
        </button>
      </section>
      <slot />
    </div>
  </section>
</template>
