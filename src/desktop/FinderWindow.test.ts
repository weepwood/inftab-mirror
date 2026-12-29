// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, expect, it } from 'vitest'
import { useLauncherItems } from '../composables/useLauncherItems'
import { defaultPreferences } from '../data/defaults'
import { defaultHomeWorkspace } from '../data/homeWorkspaces'
import type { PanelPluginContext } from '../plugins/registry'
import DesktopWindows from './DesktopWindows.vue'
import FinderWindow from './FinderWindow.vue'

let wrapper: VueWrapper
afterEach(() => {
  wrapper.unmount()
  sessionStorage.clear()
})

const look = '[role="dialog"][aria-label="快速预览"]'
const previewButton = 'nav [aria-label="快速预览"]'
const mark = { mark: '资', color: '#467d68' }
const url = 'https://match.test/' + 'a'.repeat(1800)

async function setup() {
  const source: Parameters<typeof useLauncherItems>[0] = {
    preferences: ref({ ...defaultPreferences }),
    shortcuts: ref([
      { ...mark, id: 'a', title: 'Alpha', url: 'https://match.test/a' },
      { ...mark, id: 'b', title: 'Bravo', url: 'https://example.test/b' },
      { ...mark, id: 'z', title: 'Zulu', url, tags: ['资料', '收藏'], icon: 'https://example.test/icon.png' },
      { ...mark, id: 'inside', title: '内部', url: 'https://match.test/inside' },
    ]),
    folders: ref([
      { ...mark, id: 'dir', title: 'Delta', shortcutIds: ['inside'] },
      { ...mark, id: 'child', title: '子目录', parentId: 'dir', shortcutIds: [] },
      { ...mark, id: 'leaf', title: '空文件夹', parentId: 'child', shortcutIds: [] },
    ]),
    launcherOrder: ref(['z', 'dir', 'a', 'b', 'child', 'leaf']),
    homeWorkspaces: ref([defaultHomeWorkspace(['a', 'b', 'z', 'dir', 'inside', 'child', 'leaf'])]),
    activeHomeWorkspaceId: ref('default'),
    todos: ref([]),
  }
  const { availableLauncherItems } = useLauncherItems(source, ref({ width: 1280, height: 720 }))
  const windows = mount(DesktopWindows, {
    attachTo: document.body,
    props: {
      request: { workspaceId: 'default', sequence: 1 },
      items: availableLauncherItems.value, workspaces: source.homeWorkspaces.value, workspaceId: 'default',
      context: {} as PanelPluginContext, history: { undo: false, redo: false },
      saveSpace: () => false, mutate: async () => false,
    },
  })
  wrapper = windows
  await nextTick()
  const finder = windows.getComponent(FinderWindow)
  const item = (id: string) => finder.get<HTMLButtonElement>(`[data-finder-id="${id}"]`)
  const ids = () => finder.findAll('[data-finder-id]').map(node => node.attributes('data-finder-id'))
  const apply = () => windows.setProps({ items: availableLauncherItems.value, workspaces: source.homeWorkspaces.value })
  return { windows, finder, item, ids, source, apply }
}

async function press(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
  document.activeElement!.dispatchEvent(event)
  await nextTick()
  return event
}

it('previews a focused selection locally and consumes Escape before the frame closes', async () => {
  const { finder, item, windows } = await setup()
  const origin = item('z')
  expect(finder.get(previewButton).attributes('disabled')).toBeDefined()
  origin.element.focus()
  await origin.trigger('click')
  expect((await press(' ')).defaultPrevented).toBe(true)
  const card = finder.get(look)
  expect(document.activeElement).toBe(card.element)
  expect(card.get('strong').text()).toBe('Zulu')
  for (const value of [url, '资', '主页', '资料', '收藏']) expect(card.text()).toContain(value)
  expect(card.find('img, iframe, [src], [href]').exists()).toBe(false)
  expect(finder.get('main').attributes('inert')).toBeDefined()
  await press(' ', { repeat: true })
  await press('Escape', { isComposing: true })
  expect(finder.find(look).exists()).toBe(true)
  expect((await press('Escape')).defaultPrevented).toBe(true)
  await press('Escape', { repeat: true })
  expect(finder.find(look).exists()).toBe(false)
  expect(finder.emitted('close')).toBeUndefined()
  expect(document.activeElement).toBe(origin.element)
  expect(origin.attributes('aria-pressed')).toBe('true')
  await press('ArrowRight')
  expect(document.activeElement).toBe(item('dir').element)
  expect(windows.emitted('open')).toBeUndefined()
})

it('keeps Space toggling unselected and multi-selected items, and Shift+Space toggling a single item', async () => {
  const { finder, item } = await setup()
  await finder.get('[aria-label="列表视图"]').trigger('click')
  item('a').element.focus()
  await press(' ')
  await press('ArrowDown', { shiftKey: true })
  expect(item('a').attributes('aria-pressed')).toBe('true')
  expect(item('b').attributes('aria-pressed')).toBe('true')
  expect(finder.get(previewButton).attributes('disabled')).toBeDefined()
  await press(' ')
  expect(item('a').attributes('aria-pressed')).toBe('true')
  expect(item('b').attributes('aria-pressed')).toBe('false')
  expect(finder.find(look).exists()).toBe(false)
  await press(' ')
  expect(item('b').attributes('aria-pressed')).toBe('true')
  await press(' ')
  item('a').element.focus()
  await press(' ', { shiftKey: true })
  expect(finder.find('[data-finder-id][aria-pressed=true]').exists()).toBe(false)
  expect(finder.find(look).exists()).toBe(false)
})

it('steps only through filtered, sorted entries and restores the original selection and focus on Space', async () => {
  const { finder, item, ids } = await setup()
  await finder.get('[aria-label="搜索 Finder"]').setValue('match.test')
  await finder.get('[aria-label="排序入口"]').setValue('name')
  expect(ids()).toEqual(['a', 'z'])
  await item('a').trigger('click')
  await finder.get(previewButton).trigger('click')
  await press('ArrowRight')
  expect(finder.get(look + ' strong').text()).toBe('Zulu')
  const content = finder.get<HTMLElement>(look + ' [aria-live]').element
  content.focus()
  content.scrollTop = 120
  await press('ArrowLeft')
  expect(finder.get(look + ' strong').text()).toBe('Alpha')
  expect(document.activeElement).toBe(content)
  expect(content.scrollTop).toBe(0)
  await finder.get('[aria-label="下一项"]').trigger('click')
  expect(finder.get(look + ' strong').text()).toBe('Zulu')
  await press(' ')
  expect(finder.find(look).exists()).toBe(false)
  expect(document.activeElement).toBe(item('a').element)
  expect(item('a').attributes('aria-pressed')).toBe('true')
  expect(item('z').attributes('aria-pressed')).toBe('false')
})

it('counts direct shortcuts and child folders only and shows the complete path for an empty folder', async () => {
  const { finder, item } = await setup()
  await item('dir').trigger('click')
  await finder.get(previewButton).trigger('click')
  expect(finder.get(look).text()).toContain('2 项')
  await finder.get('[aria-label="关闭预览"]').trigger('click')
  await item('dir').trigger('dblclick')
  await item('child').trigger('dblclick')
  await item('leaf').trigger('click')
  await finder.get(previewButton).trigger('click')
  expect(finder.get(look).text()).toContain('主页 / Delta / 子目录')
  expect(finder.get(look).text()).toContain('0 项')
  await finder.get('.finder-look').trigger('click')
  expect(document.activeElement).toBe(item('leaf').element)
})

it.each(['deleted', 'moved to a folder', 'moved out of the workspace'])(
  'invalidates the preview when an item is %s, including after it returns', async change => {
    const { finder, item, source, apply } = await setup()
    await item('z').trigger('click')
    await finder.get(previewButton).trigger('click')
    // Removing the browsed item must also dismiss a preview opened on a different selection.
    if (change === 'deleted') await press('ArrowLeft')
    const id = change === 'deleted' ? 'b' : 'z'
    expect(finder.get(look + ' strong').text()).toBe(id === 'b' ? 'Bravo' : 'Zulu')
    const shortcuts = source.shortcuts.value
    const space = source.homeWorkspaces.value[0]!
    const members = space.itemIds
    if (change === 'deleted') source.shortcuts.value = shortcuts.filter(s => s.id !== id)
    else if (change === 'moved to a folder') source.folders.value[0]!.shortcutIds.push(id)
    else space.itemIds = members.filter(value => value !== id)
    await apply()
    expect(finder.find(look).exists()).toBe(false)
    expect(finder.find(`[data-finder-id="${id}"]`).exists()).toBe(false)
    source.shortcuts.value = shortcuts
    source.folders.value[0]!.shortcutIds = ['inside']
    space.itemIds = members
    await apply()
    expect(item(id).attributes('data-finder-id')).toBe(id)
    expect(finder.find(look).exists()).toBe(false)
  },
)

it('keeps previews independent across real Finder windows and discards them on close', async () => {
  const { windows, finder, item } = await setup()
  await item('a').trigger('click')
  await finder.get(previewButton).trigger('click')
  await windows.setProps({ request: { workspaceId: 'default', folderId: 'dir', sequence: 2 } })
  const second = windows.get('.finder.active')
  await second.get('[data-finder-id="inside"]').trigger('click')
  await second.get(previewButton).trigger('click')
  expect(windows.findAll(look)).toHaveLength(2)
  expect(finder.get(look + ' strong').text()).toBe('Alpha')
  expect(second.get(look + ' strong').text()).toBe('内部')
  await second.get('[aria-label="关闭 Finder"]').trigger('click')
  expect(windows.findAll(look)).toHaveLength(1)
  expect(finder.get(look + ' strong').text()).toBe('Alpha')
  await windows.setProps({ request: { workspaceId: 'default', folderId: 'dir', sequence: 3 } })
  expect(windows.get('.finder.active').find(look).exists()).toBe(false)
})

it('leaves search input and IME composition alone, including legacy keyCode 229', async () => {
  const { finder, item } = await setup()
  await item('z').trigger('click')
  const input = finder.get<HTMLInputElement>('[aria-label="搜索 Finder"]')
  input.element.focus()
  await input.setValue('Z ')
  expect((await press(' ')).defaultPrevented).toBe(false)
  await press(' ', { isComposing: true })
  expect(document.activeElement).toBe(input.element)
  expect(finder.find(look).exists()).toBe(false)
  item('z').element.focus()
  expect((await press(' ', { isComposing: true })).defaultPrevented).toBe(false)
  expect((await press(' ', { keyCode: 229 })).defaultPrevented).toBe(false)
  await press('Escape', { keyCode: 229 })
  expect(item('z').attributes('aria-pressed')).toBe('true')
  expect(finder.find(look).exists()).toBe(false)
  expect(finder.emitted('close')).toBeUndefined()
})

it('sorts and groups both views without mutating launcherOrder, source items or workspace membership', async () => {
  const { finder, source, ids, item } = await setup()
  const order = [...source.launcherOrder.value]
  const members = [...source.homeWorkspaces.value[0]!.itemIds]
  const items = finder.props('items').map(i => i.id)
  const original = ['z', 'dir', 'a', 'b']
  expect(ids()).toEqual(original)
  await item('z').trigger('click')
  const group = finder.get('[aria-label="按类型分组"]')
  const sort = finder.get('[aria-label="排序入口"]')
  await group.trigger('click')
  expect(ids()).toEqual(['dir', 'z', 'a', 'b'])
  expect(finder.findAll('.finder-group').map(el => el.text())).toEqual(['文件夹', '快捷入口'])
  await sort.setValue('name')
  expect(ids()).toEqual(['dir', 'a', 'b', 'z'])
  await finder.get('[aria-label="降序排列"]').trigger('click')
  expect(ids()).toEqual(['dir', 'z', 'b', 'a'])
  await finder.get('[aria-label="列表视图"]').trigger('click')
  await group.trigger('click')
  expect(ids()).toEqual(['z', 'dir', 'b', 'a'])
  const [name, type] = finder.findAll('.finder-column-head button')
  await name!.trigger('click')
  expect(ids()).toEqual(['a', 'b', 'dir', 'z'])
  await type!.trigger('click')
  expect(ids()).toEqual(['dir', 'a', 'b', 'z'])
  await type!.trigger('click')
  expect(ids()).toEqual(['z', 'b', 'a', 'dir'])
  expect(finder.get('footer').text()).toContain('种类↓')
  expect(item('z').attributes('aria-pressed')).toBe('true')
  await sort.setValue('default')
  expect(ids()).toEqual([...original].reverse())
  await finder.get('[aria-label="降序排列"]').trigger('click')
  expect(ids()).toEqual(original)
  expect(source.launcherOrder.value).toEqual(order)
  expect(source.homeWorkspaces.value[0]!.itemIds).toEqual(members)
  expect(finder.props('items').map(i => i.id)).toEqual(items)
})

it('uses the adjacent icon row even when the first group has a single folder', async () => {
  const { finder, item } = await setup()
  await finder.get('[aria-label="按类型分组"]').trigger('click')
  // jsdom has no layout. The second group occupies two columns and two rows.
  finder.findAll('[data-finder-id]').forEach(({element}, index) => {
    Object.defineProperties(element, {
      offsetTop: { value: [0, 100, 100, 200][index] },
      offsetLeft: { value: [0, 0, 100, 0][index] },
    })
  })
  item('z').element.focus()
  await press('ArrowDown')
  expect(document.activeElement).toBe(item('b').element)
  await press('ArrowUp')
  expect(document.activeElement).toBe(item('z').element)
})

it('uses shared action menu navigation, skips disabled commands and restores focus on Escape', async () => {
  const { finder, item } = await setup()
  await item('z').trigger('contextmenu')
  await nextTick()
  const actions = finder.findAll('[role=menuitem]:not(:disabled)')
  expect(document.activeElement).toBe(actions[0]!.element)
  await press('End')
  expect(document.activeElement).toBe(actions.at(-1)!.element)
  await press('ArrowUp')
  expect(document.activeElement).toBe(actions.at(-2)!.element)
  await press('Home')
  await press('ArrowUp')
  expect(document.activeElement).toBe(actions.at(-1)!.element)
  await press('Escape')
  expect(finder.find('[role=menu]').exists()).toBe(false)
  expect(document.activeElement).toBe(item('z').element)
})
