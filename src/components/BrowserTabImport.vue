<script setup lang="ts">
import SelectField from './SelectField.vue'
import { onBeforeUnmount, ref } from 'vue'
import {
  hasBrowserTabsPermission,
  hasMostVisitedSitesPermission,
  requestBrowserTabsPermission,
  requestMostVisitedSitesPermission,
  subscribeToBrowserTabsPermissionRevocations,
  subscribeToMostVisitedSitesPermissionRevocations,
} from '../data/browserTabPermissions'
import { getCurrentWindowTabCandidates, getMostVisitedSiteCandidates, type BrowserTabCandidate } from '../data/browserTabs'

const emit = defineEmits<{ select: [candidate: BrowserTabCandidate] }>()
const candidates = ref<BrowserTabCandidate[]>([])
const selectedId = ref('')
const error = ref('')
const loading = ref(false)
const dataSource = ref<'tabs' | 'topSites' | undefined>()
let requestSequence = 0
let isActive = true

function clearRevokedSource(source: 'tabs' | 'topSites', message: string) {
  if (!isActive || dataSource.value !== source) return
  requestSequence += 1
  candidates.value = []
  selectedId.value = ''
  loading.value = false
  error.value = message
  dataSource.value = undefined
}

async function loadCandidates(
  source: 'tabs' | 'topSites',
  requestPermission: () => Promise<boolean>,
  load: () => Promise<BrowserTabCandidate[]>,
  deniedMessage: string,
  emptyMessage: string,
) {
  if (loading.value) return
  dataSource.value = source
  const sequence = ++requestSequence
  loading.value = true
  error.value = ''
  candidates.value = []
  selectedId.value = ''
  try {
    // Start the optional permission request in this click handler so Chrome
    // can associate it with the user's explicit action.
    const granted = await requestPermission()
    if (!isActive || sequence !== requestSequence) return
    if (!granted) {
      error.value = deniedMessage
      return
    }
    const nextCandidates = await load()
    if (!isActive || sequence !== requestSequence) return
    candidates.value = nextCandidates
    selectedId.value = candidates.value[0]?.id ?? ''
    if (candidates.value.length === 0) error.value = emptyMessage
  } catch {
    if (isActive && sequence === requestSequence) error.value = '读取浏览器网站失败，请重试或手动填写网址。'
  } finally {
    if (isActive && sequence === requestSequence) loading.value = false
  }
}

function loadOpenBrowserTabs() {
  return loadCandidates(
    'tabs',
    requestBrowserTabsPermission,
    getCurrentWindowTabCandidates,
    '未授予读取标签页权限，仍可手动填写网址。',
    '当前窗口没有可导入的网页标签页。',
  )
}

function loadMostVisitedSites() {
  return loadCandidates(
    'topSites',
    requestMostVisitedSitesPermission,
    getMostVisitedSiteCandidates,
    '未授予读取常用网站权限，仍可手动填写网址。',
    '浏览器没有可导入的常用网站。',
  )
}

async function importSelectedTab() {
  const candidate = candidates.value.find((tab) => tab.id === selectedId.value)
  const source = dataSource.value
  if (!candidate || !source) return
  const sequence = requestSequence
  let granted = false
  try {
    granted = source === 'tabs' ? await hasBrowserTabsPermission() : await hasMostVisitedSitesPermission()
  } catch {
    granted = false
  }
  if (!isActive || sequence !== requestSequence || source !== dataSource.value) return
  if (!granted) {
    clearRevokedSource(source, source === 'tabs'
      ? '读取标签页权限已关闭，仍可手动填写网址。'
      : '读取常用网站权限已关闭，仍可手动填写网址。')
    return
  }
  if (candidates.value.some((item) => item.id === candidate.id) && selectedId.value === candidate.id) emit('select', candidate)
}

const stopTabsPermissionRevocation = subscribeToBrowserTabsPermissionRevocations(() => {
  clearRevokedSource('tabs', '读取标签页权限已关闭，仍可手动填写网址。')
})
const stopTopSitesPermissionRevocation = subscribeToMostVisitedSitesPermissionRevocations(() => {
  clearRevokedSource('topSites', '读取常用网站权限已关闭，仍可手动填写网址。')
})

onBeforeUnmount(() => {
  isActive = false
  requestSequence += 1
  stopTabsPermissionRevocation()
  stopTopSitesPermissionRevocation()
})
</script>

<template>
  <div class="browser-tab-import">
    <div class="browser-tab-import-actions">
      <button class="button-secondary" type="button" :disabled="loading" @click="loadOpenBrowserTabs">{{ loading ? '正在读取…' : '从打开的标签页导入' }}</button>
      <button class="button-secondary" type="button" :disabled="loading" @click="loadMostVisitedSites">{{ loading ? '正在读取…' : '从常用网站导入' }}</button>
    </div>
    <span>首次使用时按所选来源申请权限，只读取网页名称和网址；也可直接手动填写。</span>
    <label v-if="candidates.length">选择标签页<SelectField v-model="selectedId" aria-label="选择标签页"><option v-for="tab in candidates" :key="tab.id" :value="tab.id">{{ tab.title }} — {{ tab.hostname }}</option></SelectField></label>
    <button v-if="candidates.length" class="button-secondary" type="button" :disabled="!selectedId" @click="importSelectedTab">填入名称和网址</button>
    <p v-if="error" class="backup-error" role="status" aria-live="polite">{{ error }}</p>
  </div>
</template>
