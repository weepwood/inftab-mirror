// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { launcherItems } from '../data/defaults'
import DesktopShell from './DesktopShell.vue'
import FinderWindow from './FinderWindow.vue'

it('opens Finder from an empty desktop and removes the action as soon as an icon appears', async () => {
  const shell = mount(DesktopShell, { props: { workspaceId: 'work', items: [] } })
  const action = shell.get('.launcher-empty')
  expect(action.text()).toContain('打开 Finder')
  expect(action.attributes('tabindex')).toBe('-1')
  await action.trigger('click')
  expect(shell.emitted('finder')).toEqual([[]])
  await shell.setProps({ items: launcherItems.filter(item => item.id === 'settings') })
  expect(shell.find('.desktop-icon').exists()).toBe(true)
  expect(shell.find('.launcher-empty').exists()).toBe(false)
  shell.unmount()
})

it('offers creation in the current Finder directory only when it is empty and unfiltered', async () => {
  const folder = { id: 'folder', title: '资料', shortcutIds: [], color: '#467d68', mark: '资' }
  const finder = mount(FinderWindow, {
    props: {
      workspaceId: 'work', workspaces: [{ id: 'work', name: '工作', itemIds: [folder.id] }],
      items: [{ ...folder, folder }], history: { undo: false, redo: false },
      active: true, minimized: false, maximized: false, cascade: 0, layer: 1,
    },
    global: { stubs: { WindowFrame: { template: '<div><slot /></div>' } } },
  })
  const grid = finder.get('.finder-items')
  expect(grid.find('p').exists()).toBe(false)
  const search = finder.get('[aria-label="搜索 Finder"]')
  await search.setValue('missing')
  expect(grid.text()).toContain('没有匹配')
  expect(grid.find('button').exists()).toBe(false)
  await search.setValue('')
  await grid.get('[data-finder-id="folder"]').trigger('dblclick')
  await finder.get('[aria-label="列表视图"]').trigger('click')
  const create = grid.get('p button')
  expect(create.text()).toContain('创建文件夹')
  expect(create.attributes('tabindex')).toBe('-1')
  await create.trigger('click')
  expect(finder.emitted('create')).toEqual([['work', folder.id]])
  finder.unmount()
})
