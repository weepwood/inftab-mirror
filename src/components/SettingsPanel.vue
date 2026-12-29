<script setup lang="ts">
import SelectField from './SelectField.vue'
import RangeField from './RangeField.vue'
import type { WorkspaceTools } from '../data/workspaceTools'
import { lazyPluginComponent } from '../plugins/asyncComponent'
const ShortcutManager = lazyPluginComponent(() => import('./ShortcutManager.vue'), '正在加载数据管理…', '数据管理加载失败。')
const showManager = ref(false)
const CustomThemeEditor = lazyPluginComponent(() => import('./CustomThemeEditor.vue'), '正在加载主题编辑器…', '主题编辑器加载失败。')
const showThemeEditor = ref(false)
const ConfigMigration = lazyPluginComponent(() => import('./ConfigMigration.vue'), '正在加载配置迁移…', '配置迁移加载失败。')
const showMigration = ref(false)
import { Check, Command, Database, FolderPlus, House, Image, LayoutGrid, Palette, Plus, Search, Timer } from '@lucide/vue'
import { primaryModifier } from '../shell/shellState'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { launcherItems, searchModes, wallpaperChoices } from '../data/defaults'
import { parseWorkspaceBackup, type WorkspaceBackup } from '../data/backup'
import { compressImageBlob } from '../data/images'
import { maxImageUploadBytes, maxWallpaperDataUrlLength } from '../data/imageLimits'
import { isValidCustomSearchTemplate } from '../data/search'
import { availableHomeWidgetIds, maxDockItems, type CustomSearchEngine, type HomeWidgetId, type PageTransitionEffect, type Preferences, type SearchMode, type ThemeMode, type ThemePalette, type WallpaperRotation } from '../types'
import { homeWidgetPlugins } from '../plugins/widgetRegistry'
import { homeWidgetPresets } from '../data/homeWidgetPresets'

const props = withDefaults(defineProps<{ preferences: Preferences; exportError?: string; customEngines?: CustomSearchEngine[]; workspaceTools?: WorkspaceTools; targetId?: string; targetSequence?: number }>(), { customEngines: () => [] })
const transitionEffects: { id: PageTransitionEffect; label: string }[] = [
  { id: 'particles', label: '微粒消散' },
  { id: 'trails', label: '光迹拖尾' },
  { id: 'slide', label: '平滑滑动' },
]
const emit = defineEmits<{
  update: [value: Partial<Preferences>]
  reset: []
  addShortcut: []
  addFolder: []
  exportBackup: []
  previewBackup: [backup: WorkspaceBackup]
  addSearchEngine: [name: string, template: string]
  removeSearchEngine: [id: string]
}>()
const fileInput = ref<HTMLInputElement>()
const wallpaperFileInput = ref<HTMLInputElement>()
const wallpaperError = ref('')
let wallpaperReadId = 0
const importError = ref('')
let backupReadId = 0
const hasLocalWallpaper = computed(() => /^data:image\//i.test(props.preferences.customWallpaper))
const wallpaperPreview = computed(() => {
  const choice = wallpaperChoices.find(item => item.value === props.preferences.wallpaper) ?? wallpaperChoices[0]!
  const value = props.preferences.customWallpaper.trim()
  return { label: value ? (hasLocalWallpaper.value ? '本地壁纸' : '自定义背景') : choice.label,
    image: value ? (value.startsWith('linear-gradient') ? value : `url("${value.replaceAll('"', '%22')}")`) : choice.preview }
})

const searchEngineName = ref('')
const searchEngineTemplate = ref('')
const searchEngineError = ref('')
const engineErrorField = ref<'name'|'template'>()
const engineNameInput = ref<HTMLInputElement>(), engineTemplateInput = ref<HTMLInputElement>()
const manageableLauncherItems = launcherItems.filter((item) => item.action && item.id !== 'settings')

const mod = primaryModifier()
const mac = mod === '⌘'
const shifted = mac ? '⇧⌘' : 'Ctrl+Shift+'
const shortcuts = {
  全局: {
    Spotlight: mod + 'K / ' + shifted + 'P',
    查找快捷入口: mod + 'F',
    聚焦搜索栏或本地查找: '/',
    Launchpad: 'F4 / ' + shifted + 'L',
    'Mission Control': mac ? 'F3 / ⌃↑' : 'F3 / Ctrl+↑',
    关闭或取消: 'Esc',
  },
  搜索与导航: {
    'Spotlight 选择结果': '↑ ↓',
    切换搜索类型: '← → / Home / End',
    选择搜索引擎: '↑ ↓ / Home / End',
    打开或确认: 'Enter',
    切换焦点: 'Tab / Shift+Tab',
    菜单与工作区导航: '方向键 / Home / End',
    控制中心导航: '↑ ↓ / Home / End',
    操作菜单: 'Shift+F10 / 菜单键',
  },
  '桌面、Launchpad 与 Dock': {
    切换应用: mac ? '窗口菜单 / ⌘Tab' : '窗口或更多菜单',
    选择应用: '方向键 / Enter',
    切换同应用窗口: mod + '`',
    'App Exposé': mac ? '⌃↓' : 'Ctrl+↓',
    桌面移动图标: mac ? '⌥方向键' : 'Alt+方向键',
    页内最大化或还原: '点击绿色按钮 / 双击标题栏',
    窗口布局: '悬停或长按绿色按钮 / 聚焦后按 ↓',
    窗口平铺: '拖动标题栏到屏幕两侧或四角',
    缩放到首选尺寸或还原: mac ? '⌥点击绿色按钮' : 'Alt+点击绿色按钮',
    最小化同应用全部窗口: mac ? '⌥点击黄色按钮' : 'Alt+点击黄色按钮',
    'Launchpad 搜索': '直接输入',
    'Launchpad 翻页': '← →',
    'Launchpad 与 Dock 排序': 'Shift+← / Shift+→',
  },
  '桌面与 Finder': {
    移动焦点: '方向键',
    扩展选择: 'Shift+方向键',
    桌面切换选中: '空格',
    全选: mod + 'A',
  },
  Finder: {
    单选并聚焦时预览: '空格',
    多选时切换选中: '空格',
    切换当前项选中状态: 'Shift+空格',
    切换预览: '← →',
    收起预览: '空格 / Esc',
    首项或末项: 'Home / End',
    保留选择并移动焦点: mac ? '⌘方向键' : 'Ctrl+方向键（↑ 除外）',
    保留选择跳到首末项: mod + 'Home / ' + mod + 'End',
    选择到首项或末项: 'Shift+Home / Shift+End',
    剪切: mod + 'X', 复制: mod + 'C', 粘贴: mod + 'V',
    撤销: mod + 'Z', 重做: shifted + 'Z / ' + mod + 'Y',
  },
}

const themeModes = { light: '浅色', dark: '深色', system: '跟随系统' } as const
const settingsGroups = [
  { id: 'appearance', icon: Palette, label: '外观' },
  { id: 'wallpaper', icon: Image, label: '墙纸' },
  { id: 'motion', icon: Timer, label: '动态效果' },
  { id: 'search', icon: Search, label: '搜索' },
  { id: 'keyboard', icon: Command, label: '快捷键' },
  { id: 'home', icon: House, label: '快捷入口' },
  { id: 'components', icon: LayoutGrid, label: '桌面与 Dock' },
  { id: 'data', icon: Database, label: '数据管理' },
] as const
const activeGroup = ref<(typeof settingsGroups)[number]['id']>('appearance')
watch(() => props.targetSequence, () => {
  const group = settingsGroups.find(group => group.id === props.targetId)
  if (group) activeGroup.value = group.id
}, { immediate: true })

onBeforeUnmount(() => {
  wallpaperReadId += 1
  backupReadId += 1
})

function update<K extends keyof Preferences>(key: K, value: Preferences[K]) {
  emit('update', { [key]: value } as Pick<Preferences, K>)
}

function toggleSearchMode(mode: SearchMode, enabled: boolean) {
  const visibleModes = new Set(props.preferences.visibleSearchModes)
  if (enabled) visibleModes.add(mode)
  else visibleModes.delete(mode)
  update('visibleSearchModes', [...visibleModes])
  if (!visibleModes.has(props.preferences.mode)) {
    update('mode', [...visibleModes][0] ?? 'html')
  }
}

function toggleLauncher(id: string, enabled: boolean) {
  const hidden = new Set(props.preferences.hiddenLauncherIds)
  if (enabled) hidden.delete(id)
  else hidden.add(id)
  update('hiddenLauncherIds', [...hidden])
}

function toggleHomeWidget(id: HomeWidgetId, enabled: boolean) {
  const widgets = props.preferences.homeWidgetIds.filter((widgetId) => widgetId !== id)
  if (enabled) widgets.push(id)
  update('homeWidgetIds', widgets)
}

function applyHomeWidgetPreset(widgetIds: readonly HomeWidgetId[]) {
  update('homeWidgetIds', [...widgetIds])
}

function toggleDockItem(id: string, enabled: boolean) {
  const items = props.preferences.dockItemIds.filter((itemId) => itemId !== id)
  if (enabled) items.push(id)
  update('dockItemIds', items)
}

function setTransitionEffect(effect: PageTransitionEffect) {
  update('pageTransitionEffect', effect)
}

function setWallpaper(choice: string) {
  wallpaperReadId += 1
  wallpaperError.value = ''
  update('wallpaper', choice)
  update('customWallpaper', '')
  update('wallpaperRotationLastAt', Date.now())
}

function setWallpaperRotation(mode: WallpaperRotation) {
  update('wallpaperRotation', mode)
  update('wallpaperRotationLastAt', Date.now())
}

function setCustomWallpaper(value: string) {
  wallpaperReadId += 1
  wallpaperError.value = ''
  update('customWallpaper', value)
  update('wallpaperRotationLastAt', Date.now())
}

function clearEngineError(){searchEngineError.value='';engineErrorField.value=undefined}
function addSearchEngine() {
  const name = searchEngineName.value.trim()
  const template = searchEngineTemplate.value.trim()
  if (!name) {
    engineErrorField.value = 'name'
    searchEngineError.value = '请填写搜索引擎名称。'
    engineNameInput.value?.focus()
    return
  }
  if (!isValidCustomSearchTemplate(template)) {
    engineErrorField.value = 'template'
    searchEngineError.value = '请输入 HTTPS 搜索网址，并在查询位置使用 {query}。'
    engineTemplateInput.value?.focus()
    return
  }
  if (props.customEngines.length >= 20) {
    engineErrorField.value = undefined
    searchEngineError.value = '最多可以添加 20 个自定义搜索引擎。'
    return
  }
  emit('addSearchEngine', name, template)
  searchEngineName.value = ''
  searchEngineTemplate.value = ''
  clearEngineError()
}

async function loadWallpaperFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const readId = ++wallpaperReadId
  wallpaperError.value = ''
  if (!file) return
  if (file.size > maxImageUploadBytes) {
    wallpaperError.value = '图片不能超过 10 MB。'
    return
  }
  try {
    const dataUrl = await compressImageBlob(file, 1920, 1_400_000)
    if (readId !== wallpaperReadId) return
    if (dataUrl.length > maxWallpaperDataUrlLength) throw new Error('压缩后的图片仍然过大，请换一张内容更简单的图片。')
    setCustomWallpaper(dataUrl)
  } catch (error) {
    if (readId !== wallpaperReadId) return
    wallpaperError.value = error instanceof Error ? error.message : '无法处理这张图片。'
  }
}

async function readBackup(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const readId = ++backupReadId
  importError.value = ''
  if (!file) return
  if (file.size > 10 * 1024 * 1024) {
    importError.value = '备份文件不能超过 10 MB。'
    return
  }
  try {
    const content = await file.text()
    if (readId !== backupReadId) return
    emit('previewBackup', parseWorkspaceBackup(JSON.parse(content)))
    importError.value = ''
  } catch (error) {
    if (readId !== backupReadId) return
    importError.value = error instanceof Error ? error.message : '无法读取此备份文件。'
  }
}
</script>

<template>
  <div class="settings-content">
    <nav class="settings-nav" aria-label="设置分区">
      <button
        v-for="group in settingsGroups"
        :key="group.id"
        class="settings-nav-button"
        :class="{ active: activeGroup === group.id }"
        type="button"
        :aria-current="activeGroup === group.id ? 'true' : undefined"
        :data-section="group.id"
        @click="activeGroup = group.id"
      ><component :is="group.icon" :size="16" aria-hidden="true" /><span>{{ group.label }}</span></button>
      <p class="local-hint">设置保存在这台设备的浏览器中。</p>
    </nav>

    <div v-show="activeGroup === 'appearance'" class="settings-group" data-group="appearance" role="region" aria-label="外观">
      <h2>外观</h2>
    <section class="settings-section">
      <div class="appearance-picker" role="radiogroup" aria-label="颜色主题">
        <label v-for="(label, mode) in themeModes" :key="mode" :data-mode="mode">
          <input type="radio" name="theme-mode" :value="mode" :checked="preferences.themeMode === mode"
            @change="update('themeMode', mode)" />
          <span class="appearance-preview" aria-hidden="true"><i></i></span>
          {{ label }}
        </label>
      </div>
      <label class="toggle-row compact-appearance">颜色主题
        <SelectField aria-label="颜色主题" :model-value="preferences.themeMode" @update:model-value="update('themeMode', $event as ThemeMode)">
          <option v-for="(label, mode) in themeModes" :key="mode" :value="mode">{{ label }}</option>
        </SelectField>
      </label>
      <label class="toggle-row">界面配色
        <SelectField aria-label="界面配色" :model-value="preferences.themePalette" @update:model-value="update('themePalette', $event as ThemePalette)">
          <option value="forest">雾林 · 原版</option><option value="slate">岩灰</option><option value="indigo">靛蓝</option><option value="sand">暖砂</option>
        </SelectField>
      </label>
      <label class="toggle-row"><span>显示时间和日期</span><input type="checkbox" :checked="preferences.showClock" @change="update('showClock', ($event.target as HTMLInputElement).checked)" /></label>
    </section>

    <section class="settings-section">
      <div class="section-heading"><div><h3>自定义主题</h3><p>{{ preferences.customTheme ? '已启用自定义配色，关闭后恢复内置配色' : '独立编辑浅色和深色外观' }}</p></div></div>
      <button class="button-secondary" type="button" :aria-expanded="showThemeEditor" @click="showThemeEditor = !showThemeEditor">{{ showThemeEditor ? '收起主题编辑器' : '打开主题编辑器' }}</button>
      <CustomThemeEditor v-if="showThemeEditor" :theme="preferences.customTheme" :presets="preferences.themePresets" @apply="update('customTheme', $event)" @update-presets="update('themePresets', $event)" />
    </section>
    </div>

    <div v-show="activeGroup === 'wallpaper'" class="settings-group" data-group="wallpaper" role="region" aria-label="墙纸">
      <h2>墙纸</h2>
    <section class="settings-section">
      <div class="section-heading">
        <div><h3>背景图库</h3><p>选择归档壁纸或本地背景主题</p></div>
      </div>
      <figure class="wallpaper-current">
        <div class="wallpaper-current-image" :style="{ backgroundImage: wallpaperPreview.image, '--preview-shade': preferences.shade }" aria-hidden="true">
          <div class="wallpaper-preview-bar"></div>
          <div class="wallpaper-preview-icons"><i/><i/><i/></div>
          <div class="wallpaper-preview-dock"><i/><i/><i/><i/></div>
        </div>
        <figcaption><strong>{{ wallpaperPreview.label }}</strong><span>当前背景 · {{ Math.round(preferences.shade * 100) }}% 暗度</span></figcaption>
      </figure>
      <div class="wallpaper-options">
        <button
          v-for="choice in wallpaperChoices"
          :key="choice.value"
          class="wallpaper-option"
          :class="{ selected: preferences.wallpaper === choice.value && !preferences.customWallpaper }"
          :style="{ background: choice.preview }"
          type="button"
          :aria-label="choice.label"
          :aria-pressed="preferences.wallpaper === choice.value && !preferences.customWallpaper"
          @click="setWallpaper(choice.value)"
        ><Check v-if="preferences.wallpaper === choice.value && !preferences.customWallpaper" class="wallpaper-check" :size="17" aria-hidden="true" /><span>{{ choice.label }}</span></button>
      </div>
      <p class="wallpaper-note">内置壁纸与渐变无需依赖外站加载。</p>
      <label class="toggle-row">定时轮换内置壁纸
        <SelectField aria-label="壁纸轮换" :model-value="preferences.wallpaperRotation" @update:model-value="setWallpaperRotation($event as WallpaperRotation)">
          <option value="off">关闭</option>
          <option value="hourly">每小时</option>
          <option value="daily">每天</option>
        </SelectField>
      </label>
      <p class="wallpaper-note">轮换顺序与图库一致；使用自定义背景期间会暂停，移除后重新计时。</p>
      <label class="field-label">自定义背景图片网址
        <input :value="hasLocalWallpaper ? '' : preferences.customWallpaper" placeholder="https://example.com/wallpaper.jpg" @input="setCustomWallpaper(($event.target as HTMLInputElement).value)" />
      </label>
      <div class="backup-actions wallpaper-upload-actions">
        <input ref="wallpaperFileInput" class="visually-hidden" type="file" tabindex="-1" aria-hidden="true" accept="image/png,image/jpeg,image/webp,image/gif" @change="loadWallpaperFile" />
        <button class="button-secondary" type="button" @click="wallpaperFileInput?.click()">上传本地壁纸</button>
        <button v-if="hasLocalWallpaper" class="button-secondary" type="button" @click="setCustomWallpaper('')">移除本地壁纸</button>
      </div>
      <p v-if="hasLocalWallpaper" class="wallpaper-note">本地壁纸已压缩并离线保存在此浏览器中。</p>
      <p v-if="wallpaperError" class="backup-error" role="alert">{{ wallpaperError }}</p>
      <RangeField label="背景暗度" :min="0" :max="0.65" :step="0.05" :model-value="preferences.shade" unit="%" :scale="100" @update:model-value="update('shade',$event)" />
    </section>

    </div>

    <div v-show="activeGroup === 'motion'" class="settings-group" data-group="motion" role="region" aria-label="动态效果">
      <h2>动态效果</h2>
    <section class="settings-section">
      <div class="section-heading"><div><h3>动画与反馈</h3><p>紧凑模式暂停 Dock 放大。自动隐藏仅在桌面鼠标模式下生效。</p></div></div>
      <p class="settings-subheading">翻页效果</p>
      <label v-for="effect in transitionEffects" :key="effect.id" class="toggle-row transition-option">
        <span>{{ effect.label }}</span><input type="radio" name="page-transition-effect" :checked="preferences.pageTransitionEffect === effect.id" @change="setTransitionEffect(effect.id)" />
      </label>
      <RangeField label="翻页动画时长" :min="0" :max="2000" :step="40" :model-value="preferences.pageTransitionMs" unit="ms" @update:model-value="update('pageTransitionMs',$event)" />
      <label class="toggle-row"><span>自动隐藏 Dock</span><input type="checkbox" :checked="preferences.dockAutoHide" @change="update('dockAutoHide', ($event.target as HTMLInputElement).checked)" /></label>
      <label class="toggle-row"><span>Dock 图标放大效果</span><input type="checkbox" :checked="preferences.dockMagnification" @change="update('dockMagnification', ($event.target as HTMLInputElement).checked)" /></label>
      <label class="toggle-row"><span>Dock 图标跟随 Launchpad 大小</span><input type="checkbox" :checked="preferences.dockFollowLauncherSize" @change="update('dockFollowLauncherSize', ($event.target as HTMLInputElement).checked)" /></label>
      <RangeField label="Dock 图标大小" :min="32" :max="60" :step="2" :model-value="preferences.dockIconSize" unit="px" :disabled="preferences.dockFollowLauncherSize" @update:model-value="update('dockIconSize',$event)" />
      <p class="wallpaper-note">跟随 Launchpad 时同步图标大小，窄屏或浏览器放大时自动缩小。</p>
      <RangeField label="Dock 图标间距" :min="0" :max="16" :step="2" :model-value="preferences.dockIconGap" unit="px" @update:model-value="update('dockIconGap',$event)" />
      <RangeField label="悬停光晕强度" :min="0" :max="100" :step="5" :model-value="preferences.hoverGlow" unit="%" @update:model-value="update('hoverGlow',$event)" />
    </section>
    </div>

    <div v-if="activeGroup === 'keyboard'" class="settings-group" data-group="keyboard" role="region" aria-label="快捷键">
      <h2>快捷键</h2>
      <p>系统保留键仅在浏览器收到按键时可用。也可从「窗口」或「更多」菜单切换应用和窗口。</p>
      <table v-for="(rows, group) in shortcuts" :key="group" class="settings-section">
        <caption>{{ group }}</caption>
        <tbody><tr v-for="(keys, action) in rows" :key="action">
          <th scope="row">{{ action }}</th><td><kbd>{{ keys }}</kbd></td>
        </tr></tbody>
      </table>
    </div>
    <div v-show="activeGroup === 'search'" class="settings-group" data-group="search" role="region" aria-label="搜索">
      <h2>搜索</h2>
    <section class="settings-section">
      <div class="section-heading"><div><h3>搜索栏</h3><p>在桌面左侧显示网页搜索，也可通过「显示」菜单临时打开。按 {{ mod }}K 打开 Spotlight。</p></div></div>
      <label class="toggle-row"><span>显示搜索栏</span><input type="checkbox" :checked="preferences.showSearchBar" @change="update('showSearchBar', ($event.target as HTMLInputElement).checked)" /></label>
      <RangeField label="搜索框宽度" :min="280" :max="1000" :step="10" :model-value="preferences.searchWidth" unit="px" @update:model-value="update('searchWidth',$event)" />
      <RangeField label="搜索框高度" :min="36" :max="100" :step="2" :model-value="preferences.searchHeight" unit="px" @update:model-value="update('searchHeight',$event)" />
      <p class="settings-subheading">显示搜索类型</p>
      <label v-for="item in searchModes" :key="item.id" class="toggle-row"><span>{{ item.label }}</span><input type="checkbox" :checked="preferences.visibleSearchModes.includes(item.id)" @change="toggleSearchMode(item.id, ($event.target as HTMLInputElement).checked)" /></label>
      <p class="settings-subheading">自定义搜索引擎（最多 20 个）</p>
      <form class="custom-engine-form" novalidate @submit.prevent="addSearchEngine" @keydown.enter="($event.isComposing||$event.keyCode===229)&&$event.preventDefault()">
        <label class="field-label">名称<input ref="engineNameInput" v-model="searchEngineName" required maxlength="40" placeholder="例如：维基百科" :aria-invalid="engineErrorField==='name'||undefined" :aria-describedby="engineErrorField==='name'?'search-engine-error':undefined" @input="clearEngineError" /></label>
        <label class="field-label">搜索网址模板<input ref="engineTemplateInput" v-model="searchEngineTemplate" required inputmode="url" autocomplete="off" autocapitalize="off" :spellcheck="false" maxlength="500" placeholder="https://example.com/search?q={query}" :aria-invalid="engineErrorField==='template'||undefined" :aria-describedby="engineErrorField==='template'?'search-engine-error search-engine-hint':'search-engine-hint'" @input="clearEngineError" /></label>
        <p id="search-engine-hint" class="wallpaper-note">必须使用 HTTPS，并用 {query} 标记搜索词的位置。</p>
        <p v-if="searchEngineError" id="search-engine-error" class="backup-error" role="alert">{{ searchEngineError }}</p>
        <button class="button-secondary" type="submit" :disabled="customEngines.length >= 20">添加搜索引擎</button>
      </form>
      <ul v-if="customEngines.length" class="custom-engine-list" aria-label="自定义搜索引擎">
        <li v-for="engine in customEngines" :key="engine.id"><span>{{ engine.name }}</span><button class="text-button" type="button" :aria-label="'删除搜索引擎' + engine.name" @click="emit('removeSearchEngine', engine.id)">删除</button></li>
      </ul>
    </section>
    </div>

    <div v-show="activeGroup === 'home'" class="settings-group" data-group="home" role="region" aria-label="快捷入口">
      <h2>快捷入口</h2>
    <section class="settings-section">
      <div class="section-heading"><div><h3>添加入口</h3><p>添加新的入口或把多个入口收进文件夹</p></div></div>
      <button class="settings-add-shortcut" type="button" @click="emit('addShortcut')"><span aria-hidden="true"><Plus :size="16" /></span> 添加快捷入口</button>
      <button class="settings-add-shortcut folder-add-button" type="button" @click="emit('addFolder')"><span aria-hidden="true"><FolderPlus :size="16" /></span> 新建文件夹</button>
      <p class="wallpaper-note">右键或长按图标可编辑或固定到 Dock。右键桌面空白处可更换墙纸，非紧凑模式下还可按名称整理。</p>
    </section>

    <section class="settings-section">
      <div class="section-heading"><div><h3>打开方式</h3><p>分别选择网站、搜索和浏览器链接的打开位置</p></div></div>
      <label class="toggle-row"><span>在新标签页中打开网站</span><input type="checkbox" :checked="preferences.openShortcutsInNewTab" @change="update('openShortcutsInNewTab', ($event.target as HTMLInputElement).checked)" /></label>
      <label class="toggle-row"><span>在新标签页中打开搜索结果</span><input type="checkbox" :checked="preferences.openSearchInNewTab" @change="update('openSearchInNewTab', ($event.target as HTMLInputElement).checked)" /></label>
      <label class="toggle-row"><span>在新标签页中打开书签链接</span><input type="checkbox" :checked="preferences.openBookmarksInNewTab" @change="update('openBookmarksInNewTab', ($event.target as HTMLInputElement).checked)" /></label>
      <label class="toggle-row"><span>在新标签页中打开历史记录</span><input type="checkbox" :checked="preferences.openHistoryInNewTab" @change="update('openHistoryInNewTab', ($event.target as HTMLInputElement).checked)" /></label>
      <p class="wallpaper-note">关闭后在当前标签页打开。{{ mod }}点击、Shift+点击或鼠标中键仍可新开标签。文件夹“打开全部”始终新开标签。</p>
    </section>

    <section class="settings-section">
      <div class="section-heading"><div><h3>图标与网格</h3><p>桌面和 Launchpad 共用图标大小和名称显示设置。工作区的独立布局优先，可在控制中心打开「布局与小组件」调整。</p></div></div>
      <RangeField label="每行图标" :min="2" :max="12" :step="1" :model-value="preferences.columns" unit="" @update:model-value="update('columns',$event)" />
      <RangeField label="每页行数" :min="1" :max="8" :step="1" :model-value="preferences.rows" unit="" @update:model-value="update('rows',$event)" />
      <RangeField label="图标大小" :min="32" :max="160" :step="2" :model-value="preferences.iconSize" unit="px" @update:model-value="update('iconSize',$event)" />
      <RangeField label="圆角" :min="0" :max="100" :step="2" :model-value="preferences.iconRadius" unit="px" @update:model-value="update('iconRadius',$event)" />
      <RangeField label="图标横向间距" :min="0" :max="80" :step="2" :model-value="preferences.gridGapX" unit="px" @update:model-value="update('gridGapX',$event)" />
      <RangeField label="图标纵向间距" :min="0" :max="100" :step="2" :model-value="preferences.gridGapY" unit="px" @update:model-value="update('gridGapY',$event)" />
      <RangeField label="搜索栏与图标间距" :min="0" :max="180" :step="2" :model-value="preferences.gridTopGap" unit="px" @update:model-value="update('gridTopGap',$event)" />
      <label class="toggle-row"><span>显示网站名称</span><input type="checkbox" :checked="preferences.showNames" @change="update('showNames', ($event.target as HTMLInputElement).checked)" /></label>
    </section>
    </div>

    <div v-show="activeGroup === 'components'" class="settings-group" data-group="components" role="region" aria-label="桌面与 Dock">
      <h2>桌面与 Dock</h2>
    <section class="settings-section">
      <div class="section-heading"><div><h3>桌面小组件</h3><p>桌面与通知中心共用已固定的小组件</p></div></div>
      <div class="home-widget-presets" aria-label="首页小组件方案">
        <button v-for="preset in homeWidgetPresets" :key="preset.title" class="button-secondary" type="button" :aria-label="`应用${preset.title}组件方案`" @click="applyHomeWidgetPreset(preset.widgetIds)">
          {{ preset.title }}
        </button>
      </div>
      <p class="wallpaper-note">应用方案会替换当前显示的小组件顺序，已调整的组件尺寸会保留；新闻和天气按各自授权规则运行。</p>
      <label v-for="id in availableHomeWidgetIds" :key="id" class="toggle-row">
        <span>{{ homeWidgetPlugins[id].title }}小组件</span><input type="checkbox" :aria-label="`显示${homeWidgetPlugins[id].title}小组件`" :checked="preferences.homeWidgetIds.includes(id)" @change="toggleHomeWidget(id, ($event.target as HTMLInputElement).checked)" />
      </label>
      <p class="wallpaper-note">小组件会保存在本机设置中，可在首页拖动排序，也可用上下按钮调整。</p>
      <p class="wallpaper-note">天气和资讯仅在启用后联网；Chrome 扩展还会在你点击组件中的授权按钮后，才请求对应数据源的访问权限。</p>
      <p class="wallpaper-note">浏览器书签、历史和常用网站仅在扩展中按需启用；权限可随时在浏览器扩展设置中撤销。</p>
    </section>

    <section class="settings-section">
      <div class="section-heading"><div><h3>常驻 Dock</h3><p>把常用入口固定在页面底部</p></div></div>
      <label v-for="item in launcherItems" :key="`dock-${item.id}`" class="toggle-row">
        <span>固定{{ item.title }}到 Dock</span><input type="checkbox" :checked="preferences.dockItemIds.includes(item.id)" :disabled="!preferences.dockItemIds.includes(item.id) && preferences.dockItemIds.length >= maxDockItems" @change="toggleDockItem(item.id, ($event.target as HTMLInputElement).checked)" />
      </label>
      <p class="wallpaper-note">Dock 会固定显示在页面底部，翻页后也可直接打开。</p>
    </section>

    <section class="settings-section">
      <div class="section-heading"><div><h3>内置应用</h3><p>选择要显示在桌面和 Launchpad 的应用</p></div></div>
      <label v-for="item in manageableLauncherItems" :key="item.id" class="toggle-row">
        <span>显示{{ item.title }}</span><input type="checkbox" :checked="!preferences.hiddenLauncherIds.includes(item.id)" @change="toggleLauncher(item.id, ($event.target as HTMLInputElement).checked)" />
      </label>
      <p class="wallpaper-note">系统设置始终可见，可随时恢复已隐藏的应用。</p>
    </section>
    </div>

    <div v-show="activeGroup === 'data'" class="settings-group" data-group="data" role="region" aria-label="数据管理">
      <h2>数据管理</h2>
    <section v-if="workspaceTools" class="settings-section">
      <div class="section-heading"><div><h3>选择性配置迁移</h3><p>从现有 JSON 备份中选择配置，保留其他数据。</p></div></div>
      <button class="button-secondary" type="button" :aria-expanded="showMigration" @click="showMigration = !showMigration">{{ showMigration ? '收起配置迁移' : '打开配置迁移' }}</button>
      <ConfigMigration v-if="showMigration" :tools="workspaceTools" />
    </section>
    <section v-if="workspaceTools" class="settings-section">
      <div class="section-heading"><div><h3>快捷入口与备份历史</h3><p>批量管理、标签、HTML 书签与本地恢复点</p></div></div>
      <button class="button-secondary" type="button" :aria-expanded="showManager" @click="showManager = !showManager">{{ showManager ? '收起数据管理' : '打开数据管理' }}</button>
      <ShortcutManager v-if="showManager" :tools="workspaceTools" />
    </section>
    <section class="settings-section">
      <div class="section-heading"><div><h3>备份与迁移</h3><p>导出或恢复本机数据</p></div></div>
      <div class="backup-actions">
        <button class="button-secondary" type="button" @click="emit('exportBackup')">导出 JSON 备份</button>
        <button class="button-secondary import-backup-button" type="button" @click="fileInput?.click()">导入备份</button>
        <input ref="fileInput" class="visually-hidden" type="file" tabindex="-1" aria-hidden="true" accept="application/json,.json" @change="readBackup" />
      </div>
      <p v-if="importError" class="backup-error" role="alert">{{ importError }}</p>
      <p v-if="exportError" class="backup-error" role="alert">{{ exportError }}</p>
      <p class="backup-description">备份包含快捷入口、文件夹、主页工作区、待办、习惯、纪念日、笔记、自定义搜索引擎、专注计时状态和页面设置；浏览器书签与历史不包含在内。</p>
    </section>

    <section class="settings-section">
      <div class="section-heading"><div><h3>重置</h3><p>把外观、组件和布局设置恢复到初始状态</p></div></div>
      <div class="backup-actions">
        <button class="button-secondary reset-settings-button" type="button" @click="$emit('reset')">恢复默认设置</button>
      </div>
      <p class="wallpaper-note">只重置页面设置，不会删除快捷入口、待办、笔记等本机数据。</p>
    </section>
    </div>
  </div>
</template>
