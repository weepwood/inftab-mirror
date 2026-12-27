<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { readIntent, readTransactionValues, canReplay, type TransactionIntent } from '../desktop/transactionIntent'
import type { DesktopMutation } from '../desktop/ownership'

const props = defineProps<{ operationError: string; mutate: (action: DesktopMutation) => Promise<boolean> }>()
const emit = defineEmits<{ pending: [visible: boolean]; error: [message: string]; dismissError: []; backup: [] }>()
const pending=ref<TransactionIntent>(),replayable=ref(false),recovering=ref(false)
async function refreshIntent(){
 if (!window.indexedDB) return
 try {
   const intent = await readIntent()
   pending.value = intent
   replayable.value = false
   emit('pending', !!intent)
   if (intent) {
     replayable.value = canReplay(intent, readTransactionValues())
   }
 } catch { emit('error', '无法检查桌面事务，请先导出备份。') }
}
onMounted(refreshIntent)
watch(()=>props.operationError,()=>void refreshIntent())
async function recover(direction:'rollback'|'complete'|'keep'){
 if(!pending.value||recovering.value)return
 const question=direction==='keep'?'结束事务记录并保留已写入的数据？这会刷新页面并丢弃四类入口数据尚未写入的修改。请先导出备份，并关闭其他编辑中的标签页。':'恢复将刷新页面，丢弃尚未写入的入口、文件夹、排序和工作区修改。请关闭其他编辑中的标签页。是否继续？'
 if(!window.confirm(question))return
 recovering.value=true
 try{await props.mutate({kind:'recover',id:pending.value.id,direction});await refreshIntent()}
 finally{recovering.value=false}
}
</script>
<template>
  <section v-if="pending" role="alertdialog" tabindex="-1" @vue:mounted="$event.el.focus()" aria-modal="true" class="window-limit recovery-panel" aria-label="桌面事务恢复">
   <strong>发现未完成的桌面事务</strong><p>{{replayable?'可以继续写入或回退到操作前。':'检测到其他修改，禁止自动回放，请先导出备份。'}}</p>
   <div><button @click="emit('backup')">导出备份</button><button :disabled="recovering||!replayable" @click="recover('complete')">完成写入</button><button :disabled="recovering||!replayable" @click="recover('rollback')">回退事务</button><button :disabled="recovering" @click="recover('keep')">保留当前数据</button></div>
   <p v-if="operationError" role="alert">{{operationError}}</p>
  </section>
  <div v-else-if="operationError" class="window-limit" role="alert">{{operationError}} <button type="button" @click="emit('dismissError')">关闭</button></div>
</template>
<style scoped>
.window-limit{position:fixed;z-index:12;bottom:110px;left:12px;padding:14px;max-width:calc(100vw - 24px);color:var(--mac-ink);background:var(--mac-menu);border:1px solid var(--mac-line);border-radius:var(--mac-radius-popover);box-shadow:var(--mac-shadow)}
.recovery-panel{top:50%;bottom:auto;left:50%;transform:translate(-50%,-50%);box-shadow:var(--mac-shadow),0 0 0 100vmax #0005}
.recovery-panel{width:min(400px,calc(100vw - 24px));box-sizing:border-box;font-size:13px}.recovery-panel p{margin:6px 0;line-height:1.5}.recovery-panel>div{display:flex;gap:6px;flex-wrap:wrap}.recovery-panel button{border:1px solid var(--ui-border);background:var(--ui-panel);color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer}.recovery-panel button:disabled{opacity:.4;cursor:default}
</style>
