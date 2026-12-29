<script setup lang="ts">
import { computed, nextTick, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { Search } from '@lucide/vue'
import { navigateMenu } from '../components/menuNavigation'
import type { Preferences } from '../types'
import type { WindowView } from '../desktop/windowManager'
import WindowMenu from './WindowMenu.vue'
import { primaryModifier, useCompactShell } from './shellState'

const props = defineProps<{ preferences: Preferences; showNamesOverride: boolean | undefined; blocked: boolean; launchpad: boolean; view?: WindowView }>()
const emit = defineEmits<{ run: [id: string]; activate: [id: number]; update: [patch: Partial<Preferences>] }>()
const application = computed(() => props.launchpad ? 'Launchpad' : props.view?.name)
const root = ref<HTMLElement>()
const active = ref('')
const about = ref(false)
const compact = useCompactShell()
const mod = primaryModifier()
const menus = {
  Inftab: [['panel:settings', '系统设置…'], ['layout', '布局与小组件…'], ['minimal', '进入极简模式']],
  文件: [['desktop:finder', '打开 Finder'], ['add', '新建快捷入口'], ['desktop:folder', '新建文件夹']],
  显示: [['launchpad', 'Launchpad', 'F4'], ['find', '查找快捷入口', mod + 'F'], ['spotlight', 'Spotlight', mod + 'K'], ['web', '网页搜索'], ['home', '回到首页']],
  窗口: [['desktop:overview', 'Mission Control', 'F3'], ['desktop:finder', 'Finder']],
}
const groups = computed((): Record<string, string[][]> => {
  const view = props.view
  const name = !props.launchpad && view?.name
  const Inftab = [...menus.Inftab]
  const 窗口 = compact.value ? [...menus.文件, ...menus.显示, menus.窗口[0]!] : [...menus.窗口]
  if (view?.apps.length) 窗口.push(['switch', '切换应用…', mod === '⌘' ? '⌘Tab' : ''])
  if (name) {
    Inftab.push(['about', '关于 ' + name])
    if (view.front?.app === 'finder') Inftab.push(['settings:keyboard', 'Finder 快捷键…'])
    else if (view.front?.app !== 'settings') Inftab.push(['settings:components', name + ' 显示设置…'])
    Inftab.push(['hide', '隐藏 ' + name], ['quit', '退出 ' + name])
    窗口.push(['expose', '显示 ' + name + ' 的全部窗口', mod === '⌘' ? '⌃↓' : 'Ctrl+↓'])
    if (view.next) 窗口.push(['cycle', '切换同应用窗口', mod + '`'])
    窗口.push(['minimize', '最小化窗口'])
    if (!compact.value) 窗口.push(['maximize', view.front?.maximized ? '还原窗口' : '最大化窗口'])
  }
  return compact.value ? { Inftab, 更多: 窗口 } : { ...menus, Inftab, 窗口 }
})
const labels = computed(() => Object.keys(groups.value))
const switches = computed(() => ({
  dockMagnification: ['Dock 放大', compact.value ? 'dock-status' : undefined],
  dockAutoHide: ['自动隐藏 Dock', 'dock-status'],
  showNames: ['图标名称（全局）', 'name-status'],
  showClock: ['显示时间和日期'],
}))
function close(restore = false) {
  const previous = active.value
  active.value = ''
  if (restore) root.value?.querySelector<HTMLButtonElement>('[data-menu="' + previous + '"]')?.focus()
}
function open(label: string, last = false) {
  about.value = false
  active.value = label
  void nextTick(() => {
    const items = root.value?.querySelectorAll<HTMLButtonElement>('[role=menuitem]')
    items?.[last ? items.length - 1 : 0]?.focus({ preventScroll: true })
  })
}
function toggle(label: string) {
  if (active.value === label) close(true)
  else open(label)
}
function keys(event: KeyboardEvent) {
  const label = (event.target as HTMLElement).dataset.menu
  const index = labels.value.indexOf(active.value)
  if (event.key === 'Escape' && active.value) close(true)
  else if (label && ['ArrowDown','ArrowUp'].includes(event.key)) open(label, event.key === 'ArrowUp')
  else if (index >= 0 && ['ArrowLeft','ArrowRight'].includes(event.key))
    open(labels.value[(index + (event.key === 'ArrowRight' ? 1 : -1) + labels.value.length) % labels.value.length]!)
  else return
  event.preventDefault()
  event.stopPropagation()
}
function outside(event: PointerEvent | FocusEvent) {
  if (!(event.target as Element)?.closest('.menu-anchor')) close()
}
function run(id: string) {
  if (id === 'about') {
    about.value = !about.value
    return
  }
  close(true)
  emit('run', id)
}
watch([compact, () => props.blocked], () => close())
onMounted(() => {
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside)
})
</script>

<template>
  <header ref="root" class="menu-bar" :inert="blocked || undefined" @keydown="keys">
    <nav class="desktop-menus" aria-label="桌面功能菜单">
      <div v-for="(items, label) in groups" :key="label" class="menu-anchor"
        @mouseenter="labels.includes(active) && active !== label && open(label)">
        <button :data-menu="label" aria-haspopup="menu" :aria-expanded="active === label" @click="toggle(label)"
          :aria-label="label === 'Inftab' ? label : undefined" :aria-describedby="label === 'Inftab' && application ? 'active-app' : undefined">
          <strong v-if="label === 'Inftab' && application" id="active-app" class="active-app">{{ application }}</strong>
          <template v-else>{{ label }}</template>
        </button>
        <div v-if="active === label" class="desktop-dropdown" role="menu" :aria-label="label + '菜单'" @keydown="navigateMenu">
          <button v-for="[id, title, key] in items" :key="id" role="menuitem" :aria-expanded="id === 'about' ? about : undefined" @click="run(id!)">
            {{ id === 'launchpad' && launchpad ? '显示桌面' : title }}<kbd v-if="key">{{ key }}</kbd>
          </button>
          <WindowMenu v-if="label === '窗口' || label === '更多'" :windows="view?.windows" @activate="close(true); emit('activate', $event)" />
          <small v-if="label === 'Inftab'">
            <span v-if="about && view?.front" class="app-info" role="status">
              <strong>{{ application }} · Inftab</strong>
              {{ view.forApp(view.front.app).length }} 个窗口 · {{ view.front.space }}
            </span>
            渝ICP备15002199号-1
          </small>
        </div>
      </div>
    </nav>
    <slot />
    <button class="spotlight-trigger" aria-label="打开 Spotlight" :data-title="'Spotlight (' + mod + 'K)'" @click="run('spotlight')"><Search :size="16" /></button>
    <div class="menu-anchor">
      <button data-menu="控制中心" aria-label="控制中心" aria-haspopup="menu" :aria-expanded="active === '控制中心'" @click="toggle('控制中心')"><i class="control-symbol" /></button>
      <div v-if="active === '控制中心'" class="desktop-dropdown control-center" role="menu" aria-label="控制中心" @keydown="navigateMenu">
        <div class="appearance-switch" role="group" aria-label="外观">
          <button v-for="(title, mode) in { light: '浅色', dark: '深色', system: '自动' }" :key="mode"
            role="menuitem" :aria-pressed="preferences.themeMode === mode" @click="emit('update', {themeMode: mode})">{{ title }}</button>
        </div>
        <button v-for="([title, description], key) in switches" :key="key" :data-control="key" role="menuitem"
          :aria-pressed="preferences[key]" :aria-describedby="description"
          @click="emit('update', { [key]: !preferences[key] })">{{ title }}<i /></button>
        <small>
          <span id="name-status">{{ showNamesOverride === undefined
            ? '当前工作区的图标名称跟随全局设置'
            : '当前工作区已覆盖，' + (showNamesOverride ? '显示' : '隐藏') + '图标名称' }}</span>
          <span id="dock-status">{{ compact ? '紧凑模式下暂停 Dock 放大和自动隐藏'
            : launchpad ? 'Launchpad 中暂停自动隐藏 Dock' : '仅在桌面使用鼠标时自动隐藏 Dock' }}</span>
        </small>
        <div class="control-links">
          <button role="menuitem" @click="run('settings:appearance')">外观设置…</button>
          <button role="menuitem" @click="run('settings:motion')">Dock 设置…</button>
          <button role="menuitem" @click="run('layout')">布局与小组件…</button>
        </div>
      </div>
    </div>
    <slot name="clock" />
  </header>
</template>
