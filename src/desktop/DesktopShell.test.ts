// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { compactShell, dockPreview } from '../shell/shellState'
import { afterEach, expect, it, vi } from 'vitest'
import { launcherItems } from '../data/defaults'
import { dockDragMime } from '../data/dockDrop'
import DesktopShell from './DesktopShell.vue'

const link = (id: string) => {
  const shortcut = {id, title:id, mark:id, url:`https://${id}.example/`, color:'#123456'}
  return {...shortcut, shortcut}
}
const folder = {id:'folder', title:'资料', mark:'F', color:'#123456', shortcutIds:[]}
const items = [link('a'), link('b'), {...folder,folder}, launcherItems[0]!]
const workspaces = [{id:'default',name:'主页',itemIds:items.map(i=>i.id)}, {id:'work',name:'工作',itemIds:[]}]
let wrapper: VueWrapper
function setup(preview = ref()) {
  wrapper = mount(DesktopShell,{attachTo:document.body,props:{items,workspaces,workspaceId:'default'},global:{provide:{[dockPreview]:preview}}})
  return wrapper
}
function mouseDrag(element: Element, button = 0) {
  const buttons = button === 2 ? 2 : 1
  return (type:string,x=870,y=2) => element.dispatchEvent(new PointerEvent(type, {
    bubbles:true, cancelable:true, pointerId:1, pointerType:'mouse', clientX:x, clientY:y,
    button:type === 'pointermove' ? -1 : button,
    buttons:type === 'pointerdown' || type === 'pointermove' ? buttons : 0,
  }))
}
afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('routes wallpaper settings from the blank desktop only and restores focus without saving', async () => {
  const shell = setup()
  await shell.get('[data-item-id=a]').trigger('keydown', { key: 'ContextMenu' })
  expect(shell.get('.desktop-menu').text()).not.toMatch(/更换墙纸|按名称整理/)
  await shell.get('.desktop-menu').trigger('keydown', { key: 'Escape' })
  await shell.get('.desktop-canvas').trigger('contextmenu')
  await shell.findAll('.desktop-menu [role=menuitem]').find(b => b.text() === '更换墙纸…')!.trigger('click')
  expect(shell.find('.desktop-menu').exists()).toBe(false)
  expect(document.activeElement).toBe(shell.get('.desktop-surface').element)
  expect(shell.emitted('run')).toEqual([['settings:wallpaper']])
  expect(shell.emitted('layout')).toBeUndefined()
})

it('only arranges visible desktop titles on request, preserving nested positions and launcher order across resize', async () => {
  let measure!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { measure = callback }
    observe() {}
    disconnect() {}
  })
  const shell = setup()
  const surface = shell.get('.desktop-surface').element
  let width = 480
  Object.defineProperties(surface, { clientWidth: { get: () => width }, clientHeight: { value: 192 } })
  const child = { ...folder, id: 'child', title: '阿', parentId: folder.id }
  const positions = { child: { x: 12, y: 14 }, hidden: { x: 71, y: 14 } }
  await shell.setProps({
    items: [{ ...folder, folder }, { ...child, folder: child }, { ...link('a'), title: '笔记' }, { ...link('b'), title: '安全' }],
    layout: { version: 1, snap: false, positions },
  })
  measure()
  await nextTick()
  expect(shell.find('[data-item-id=child]').exists()).toBe(false)
  await shell.get('.desktop-canvas').trigger('contextmenu')
  expect(shell.emitted('layout')).toBeUndefined()
  await shell.get('.desktop-menu').trigger('keydown', { key: 'End' })
  expect(document.activeElement?.textContent).toBe('按名称整理')
  await shell.findAll('.desktop-menu button').find(b => b.text() === '按名称整理')!.trigger('click')
  const arranged = { version: 1, snap: false, positions: {
    ...positions, b: { x: 384, y: 0 }, a: { x: 384, y: 96 }, folder: { x: 288, y: 0 },
  } }
  expect(shell.emitted('layout')).toEqual([[arranged]])
  await shell.setProps({ layout: arranged })
  width = 288
  measure()
  await nextTick()
  expect(shell.emitted('layout')).toHaveLength(1)
  expect(shell.emitted('order')).toBeUndefined()
  expect(shell.findAll('.desktop-icon').map(icon => icon.attributes('data-item-id'))).toEqual(['folder', 'a', 'b'])
})

it('keeps context focus on the invoking icon and excludes built-ins from batch actions', async () => {
  const shell = setup()
  const first = shell.get<HTMLButtonElement>('[data-item-id="a"]')
  const second = shell.get('[data-item-id="b"]')
  first.element.focus()
  await first.trigger('keydown',{key:' '})
  await second.trigger('keydown',{key:' '})
  await first.trigger('keydown',{key:'F10',shiftKey:true})
  await nextTick()
  expect(document.activeElement).toBe(shell.get('.desktop-menu button').element)
  await shell.get('.desktop-menu').trigger('keydown',{key:'Escape'})
  expect(document.activeElement).toBe(first.element)
  await first.trigger('keydown',{key:'ContextMenu'})
  await shell.get('[aria-label="加入文件夹"] button').trigger('click')
  expect(shell.emitted('membershipBatch')).toEqual([[['a','b'],'folder']])
  await first.trigger('keydown',{key:'a',ctrlKey:true})
  await first.trigger('keydown',{key:'ContextMenu'})
  await shell.findAll('[aria-label="移动到工作区"] button')[1]!.trigger('click')
  expect(shell.emitted('moveWorkspace')).toEqual([[['a','b','folder'],'work']])
  await first.trigger('keydown',{key:'ContextMenu'})
  await shell.findAll('.desktop-menu button').find(button => button.text().includes('删除所选'))!.trigger('click')
  expect(shell.emitted('deleteBatch')).toEqual([[['a','b','folder']]])
  await first.trigger('keydown',{key:' '})
  await first.trigger('keydown',{key:'ContextMenu'})
  expect(shell.find('[aria-label="加入文件夹"]').exists()).toBe(true)
  expect(shell.findAll('.desktop-icon.selected')).toHaveLength(1)
  expect(shell.emitted('open')).toBeUndefined()
})

it.each([true, false])('accepts a right click after an interrupted left drag with the same pointer (native drag=%s)', async native => {
  const shell = setup()
  const icon = shell.get<HTMLButtonElement>('[data-item-id="a"]')
  await shell.get('[data-item-id="b"]').trigger('keydown', {key:' '})
  const pointer = (type:string, button:number, buttons:number, clientY:number) => icon.element.dispatchEvent(
    new PointerEvent(type, {bubbles:true, cancelable:true, pointerId:1, pointerType:'mouse', button, buttons, clientX:870, clientY}),
  )
  pointer('pointerdown', 0, 1, 40)
  if (native) {
    const dataTransfer = {effectAllowed:'', setData:vi.fn()}
    await icon.trigger('dragstart', {dataTransfer})
    expect(dataTransfer.setData).toHaveBeenCalledWith(dockDragMime, 'a')
    await icon.trigger('dragend', {dataTransfer})
    icon.element.dispatchEvent(new MouseEvent('click', {bubbles:true, detail:1}))
    expect(shell.emitted('open')).toBeUndefined()
  } else {
    pointer('pointermove', -1, 1, 232)
  }
  // No pointerup, pointercancel or lostpointercapture reached the icon.
  pointer('pointermove', -1, 0, 48)
  pointer('pointerdown', 2, 2, 48)
  if (native) await icon.trigger('contextmenu', {button:2, buttons:2})
  expect(shell.find('.desktop-menu').exists()).toBe(false)
  pointer('pointerup', 2, 0, 48)
  if (!native) await icon.trigger('contextmenu', {button:2, buttons:0})
  await nextTick()
  expect(icon.attributes('aria-pressed')).toBe('true')
  expect(document.activeElement).toBe(shell.get('.desktop-menu [role="menuitem"]').element)
  await shell.get('.desktop-menu').trigger('keydown', {key:'Escape'})
  expect(document.activeElement).toBe(icon.element)
  expect(shell.emitted('open')).toBeUndefined()
  expect(shell.emitted('layout')).toBeUndefined()
})

it('opens the icon menu when WebKit drops the right pointerdown after a native drag', async () => {
  const shell = setup()
  const icon = shell.get('[data-item-id="a"]')
  const symbol = icon.get('.desktop-symbol')
  await shell.get('[data-item-id="b"]').trigger('keydown', {key:' '})
  const pointer = mouseDrag(icon.element)
  pointer('pointerdown')
  await icon.trigger('dragstart')
  pointer('lostpointercapture')
  await icon.trigger('dragend')

  // No left pointerup and no right pointerdown. The mouse events still arrive.
  const right = {button:2, buttons:2, clientX:870, clientY:48}
  await symbol.trigger('mousedown', right)
  await symbol.trigger('contextmenu', right)
  mouseDrag(icon.element, 2)('pointerup', 870, 48)
  await symbol.trigger('mouseup', {...right, buttons:0})
  const menu = shell.get<HTMLElement>('.desktop-menu')
  expect(menu.element.style.left).toBe('870px')
  expect(menu.element.style.top).toBe('48px')
  expect(shell.findAll('.desktop-icon.selected').map(el => el.attributes('data-item-id'))).toEqual(['a'])
  expect(document.activeElement).toBe(menu.get('[role="menuitem"]').element)
  await menu.trigger('keydown', {key:'Escape'})
  expect(document.activeElement).toBe(icon.element)
  expect(shell.emitted('open')).toBeUndefined()
  expect(shell.emitted('layout')).toBeUndefined()
})

it('keeps the release position and menu focus when contextmenu follows pointerup', async () => {
  const shell = setup()
  const icon = shell.get('[data-item-id="a"]')
  const right = mouseDrag(icon.element, 2)
  right('pointerdown', 870, 48)
  right('pointerup', 870, 48)
  await nextTick()
  const menu = shell.get<HTMLElement>('.desktop-menu')
  await menu.trigger('keydown', {key:'ArrowDown'})
  await icon.trigger('contextmenu', {button:2, clientX:872, clientY:49})
  expect(menu.element.style.left).toBe('870px')
  expect(menu.element.style.top).toBe('48px')
  expect(document.activeElement).toBe(menu.findAll('[role="menuitem"]')[1]!.element)
})

it.each([50, 210])('ignores a trailing contextmenu after a right move at %i ms, then accepts a fresh right click', async delay => {
  const shell = setup()
  const icon = shell.get('[data-item-id="a"]')
  const right = mouseDrag(icon.element, 2)
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  right('pointerdown', 870, 48)
  now.mockReturnValue(delay)
  right('pointermove', 678, 48)
  right('pointerup', 678, 48)
  await icon.trigger('contextmenu', {button:2, clientX:678, clientY:48})
  expect(shell.find('.desktop-menu').exists()).toBe(false)
  expect(shell.emitted('layout') ?? []).toHaveLength(delay === 210 ? 1 : 0)
  expect(shell.emitted('open')).toBeUndefined()
  await icon.trigger('contextmenu', {button:2, clientX:678, clientY:48})
  expect(document.activeElement).toBe(shell.get('.desktop-menu button').element)
})

it('does not carry a cancelled right press across a new mousedown without pointerdown', async () => {
  const shell = setup()
  const icon = shell.get('[data-item-id="a"]')
  const right = mouseDrag(icon.element, 2)
  right('pointerdown')
  right('pointercancel')
  await icon.trigger('mousedown', {button:2, buttons:2})
  await icon.trigger('contextmenu', {button:2, buttons:2})
  expect(document.activeElement).toBe(shell.get('.desktop-menu button').element)
})

it('turns a marquee into one batch and cancels a pointer move without committing layout', async () => {
  const shell = setup()
  const canvas = shell.get<HTMLElement>('.desktop-canvas')
  Object.assign(canvas.element,{setPointerCapture:vi.fn(),hasPointerCapture:()=>false})
  const pointer = (type:string, x:number, y:number) => Object.assign(new Event(type,{bubbles:true,cancelable:true}), {
    pointerId:1,pointerType:'mouse',button:0,buttons:1,clientX:x,clientY:y,
  })
  canvas.element.dispatchEvent(pointer('pointerdown',865,1))
  canvas.element.dispatchEvent(pointer('pointermove',900,160))
  canvas.element.dispatchEvent(pointer('pointerup',900,160))
  await nextTick()
  expect(shell.findAll('.desktop-icon.selected').map(node=>node.attributes('data-item-id'))).toEqual(['a','b'])
  const first = shell.get('[data-item-id="a"]')
  await first.trigger('keydown',{key:'ContextMenu'})
  await shell.findAll('.desktop-menu button').find(button => button.text().includes('删除所选'))!.trigger('click')
  expect(shell.emitted('deleteBatch')).toEqual([[['a','b']]])
  await shell.setProps({layout:{version:1,snap:false,positions:{}}})
  await first.trigger('click',{ctrlKey:true})
  first.element.dispatchEvent(pointer('pointerdown',865,1))
  first.element.dispatchEvent(pointer('pointermove',600,20))
  first.element.dispatchEvent(pointer('pointercancel',600,20))
  expect(shell.emitted('layout')).toBeUndefined()
  expect(first.attributes('style')).toContain('translate(864px,0px)')
})

it('returns a rejected move, interrupts it on re-grab and never commits a cancelled drag', async () => {
  const shell = setup()
  await shell.setProps({layout:{version:1,snap:false,positions:{}}})
  const first = shell.get<HTMLElement>('[data-item-id="a"]')
  const animate = vi.fn(), cancel = vi.fn()
  let motion = true
  vi.stubGlobal('matchMedia', (query:string) => ({matches:query.includes('no-preference') && motion}))
  Object.assign(first.element, {animate, getAnimations:() => animate.mock.calls.length ? [{cancel}] : []})
  const pointer = mouseDrag(first.element)
  pointer('pointerdown')
  pointer('pointermove',870,98)
  await nextTick()
  expect(first.element.style.transform).toBe('translate(864px,96px)')
  expect(first.attributes('data-drop')).toBe('blocked')
  expect(animate).not.toHaveBeenCalled()
  pointer('pointerup',870,98)
  expect(animate).toHaveBeenCalledWith([expect.objectContaining({transform:'translate(864px,96px)'})], expect.objectContaining({duration:190}))
  expect(first.attributes('data-drop')).toBeUndefined()
  pointer('pointerdown')
  pointer('pointermove',700,12)
  expect(cancel).toHaveBeenCalledOnce()
  expect(first.element.style.transform).toBe('translate(694px,10px)')
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
  pointer('pointerup',700,12)
  expect(animate).toHaveBeenCalledTimes(2)
  expect(first.element.style.transform).toBe('')
  expect(first.element.style.zIndex).toBe('')
  motion = false
  pointer('pointerdown')
  pointer('pointermove',600,22)
  pointer('lostpointercapture')
  expect(animate).toHaveBeenCalledTimes(2)
  expect(shell.emitted('layout')).toBeUndefined()
  pointer('pointerdown')
  pointer('pointerup')
  first.element.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}))
  expect(shell.emitted('open')).toHaveLength(1)
})

it.each([false, true])('snaps a single icon from the right but translates a group rigidly after Escape (group=%s)', async group => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1258)
  vi.stubGlobal('CSS', { escape: (id:string) => id })
  const shell = setup()
  await shell.setProps({layout:{version:1,snap:true,positions:{a:{x:0,y:0},b:{x:96,y:0},folder:{x:384,y:0}}}})
  const first = shell.get<HTMLElement>('[data-item-id="a"]')
  const second = shell.get<HTMLElement>('[data-item-id="b"]')
  if (group) {
    await first.trigger('click',{ctrlKey:true})
    await second.trigger('click',{ctrlKey:true})
  }
  const pointer = mouseDrag(first.element, 2)
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  function preview() {
    pointer('pointerdown',52,82)
    now += 210
    pointer('pointermove',52,274)
    expect(first.element.style.transform).toBe('translate(0px,192px)')
    expect(second.element.style.transform).toBe(group ? 'translate(96px,192px)' : '')
    expect(shell.emitted('layout')).toBeUndefined()
  }
  preview()
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
  pointer('pointerup',52,274)
  await shell.get('.desktop-canvas').trigger('contextmenu', {button:2, clientX:52, clientY:274})
  expect(shell.find('.desktop-menu').exists()).toBe(false)
  expect(first.element.style.transform).toBe('')
  expect(second.element.style.transform).toBe('')
  preview()
  pointer('pointerup',52,274)
  expect(shell.emitted('layout')).toHaveLength(1)
  expect(shell.emitted('layout')![0]![0]).toMatchObject({positions:{
    a:{x:group ? 0 : 10,y:192}, b:{x:96,y:group ? 192 : 0}, folder:{x:384,y:0},
  }})
})

it('returns the whole selection on collision and preserves its offsets on a subsequent move', async () => {
  const shell = setup()
  await shell.setProps({layout:{version:1,snap:false,positions:{}}})
  const first = shell.get<HTMLElement>('[data-item-id="a"]')
  const second = shell.get<HTMLElement>('[data-item-id="b"]')
  vi.stubGlobal('CSS', {escape:(id:string)=>id})
  vi.stubGlobal('matchMedia', () => ({matches:true}))
  const animate = vi.fn()
  for (const icon of [first,second]) {
    Object.assign(icon.element,{animate})
    await icon.trigger('keydown',{key:' '})
  }
  const pointer = mouseDrag(first.element)
  pointer('pointerdown')
  pointer('pointermove',870,98)
  expect(second.element.style.transform).toBe('translate(864px,192px)')
  pointer('pointerup',870,98)
  expect(animate).toHaveBeenCalledTimes(2)
  expect(shell.emitted('layout')).toBeUndefined()
  pointer('pointerdown')
  pointer('pointermove',710,22)
  pointer('pointerup',710,22)
  expect(shell.emitted('layout')).toHaveLength(1)
  expect(shell.emitted('layout')![0]![0]).toMatchObject({positions:{a:{x:704,y:20},b:{x:704,y:116},folder:{x:864,y:192}}})
})

it('uses the release half of the Dock target without saving free desktop coordinates', async () => {
  const preview = ref()
  const shell = setup(preview)
  const dockDrop = vi.fn(() => ({status:'reordered' as const,dockItemIds:['b','a']}))
  await shell.setProps({layout:{version:1,snap:false,positions:{}}, dockDrop})
  const dock = document.createElement('div')
  dock.className = 'home-dock'
  const pin = document.createElement('button')
  pin.dataset.dockItemId = 'b'
  pin.getBoundingClientRect = () => new DOMRect(100, 400, 40, 40)
  dock.append(pin)
  document.body.append(dock)
  Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>pin})
  try {
    const first = shell.get('[data-item-id="a"]')
    const pointer = mouseDrag(first.element)
    pointer('pointerdown',870,2)
    pointer('pointermove',110,410)
    expect(preview.value).toEqual({id:'b',after:false})
    pointer('pointercancel')
    expect(preview.value).toBeUndefined()
    pointer('pointerdown')
    pointer('pointermove',110,410)
    expect(dockDrop).not.toHaveBeenCalled()
    pointer('pointerup',135,412)
    await nextTick()
    expect(dockDrop).toHaveBeenCalledExactlyOnceWith('a','b',true)
    expect(preview.value).toBeUndefined()
    expect(shell.get('[role="status"]').text()).toContain('已调整a')
    expect(shell.emitted('layout')).toBeUndefined()
    expect(first.attributes('style')).toContain('translate(864px,0px)')
  } finally {
    Reflect.deleteProperty(document,'elementFromPoint')
  }
})

it('finishes touch arrangement on release inside the button even without a synthesized click', async () => {
  const shell = setup()
  const icon = shell.get('[data-item-id="a"]')
  const enter = async () => {
    await icon.trigger('keydown', {key:'ContextMenu'})
    await shell.findAll('.desktop-menu button').find(b => b.text() === '触屏排布')!.trigger('click')
    return shell.get<HTMLButtonElement>('.finish-arrange')
  }
  const finish = await enter()
  const release = async (target: Element, touches: object[] = [], changedTouches = [{clientX:20,clientY:20}]) => {
    Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>target})
    try {
      const event = Object.assign(new Event('touchend', {bubbles:true, cancelable:true}), {
        touches, changedTouches,
      })
      shell.get('.finish-arrange').element.dispatchEvent(event)
      await nextTick()
      return event.defaultPrevented
    } finally {
      Reflect.deleteProperty(document,'elementFromPoint')
    }
  }
  finish.element.focus()
  expect(await release(icon.element)).toBe(false)
  expect(document.activeElement).toBe(finish.element)
  expect(await release(finish.element, [], [{clientX:20,clientY:20},{clientX:24,clientY:20}])).toBe(false)
  expect(await release(finish.element, [{}])).toBe(false)
  expect(shell.classes()).toContain('touch-arrange')
  await finish.trigger('click')
  expect(shell.classes()).not.toContain('touch-arrange')
  const button = await enter()
  const label = document.createElement('span')
  button.element.appendChild(label)
  const prevented = await release(label)
  expect(shell.classes()).not.toContain('touch-arrange')
  expect(prevented).toBe(true)
  expect(shell.find('.finish-arrange').exists()).toBe(false)
  expect(shell.emitted('open')).toBeUndefined()
  icon.element.dispatchEvent(new MouseEvent('click', {bubbles:true,detail:1}))
  expect(shell.emitted('open')).toHaveLength(1)
  expect(await release((await enter()).element)).toBe(true)
  expect(shell.classes()).not.toContain('touch-arrange')
})

it('separates scrolling, long press and explicit compact reorder from desktop geometry', async () => {
  const compact = ref(true)
  const layout = {version: 1 as const, snap: false, positions: {a:{x:800,y:9800}}}
  wrapper = mount(DesktopShell, {attachTo:document.body, props:{items,workspaces,workspaceId:'default',layout},
    global:{provide:{[compactShell]: compact}}})
  const first = wrapper.get('[data-item-id="a"]')
  const touch = (type: string, x=0, y=0) => first.element.dispatchEvent(Object.assign(
    new Event(type,{bubbles:true,cancelable:true}), {pointerId:2,pointerType:'touch',button:0,buttons:1,clientX:x,clientY:y},
  ))
  expect(first.attributes('style')).toContain('translate(0px,0px)')
  expect(first.attributes('draggable')).toBe('false')
  vi.useFakeTimers()
  try {
    touch('pointerdown')
    touch('pointermove', 0, 48)
    await vi.advanceTimersByTimeAsync(480)
    touch('pointercancel')
    first.element.dispatchEvent(new PointerEvent('contextmenu', {bubbles:true, pointerType:'touch', button:2}))
    await nextTick()
    expect(wrapper.find('.desktop-menu').exists()).toBe(false)
    touch('pointerdown')
    await vi.advanceTimersByTimeAsync(480)
    touch('pointerup')
    const menu = wrapper.get('.desktop-menu')
    expect(menu.text()).not.toContain('网格吸附')
    await menu.findAll('button').find(b => b.text() === '触屏排布')!.trigger('click')
    expect(wrapper.find('.finish-arrange').exists()).toBe(true)
    touch('pointerdown')
    touch('pointermove',96)
    touch('pointercancel')
    expect(wrapper.emitted('order')).toBeUndefined()
    touch('pointerdown')
    touch('pointermove',96)
    expect(first.attributes('data-drop')).toBe('ready')
    touch('pointerup',96)
    await nextTick()
    expect(wrapper.emitted('order')).toEqual([[['b','a','folder',items[3]!.id]]])
    expect(wrapper.emitted('open')).toBeUndefined()
    touch('pointerdown')
    touch('pointermove',192)
    compact.value = false
    await nextTick()
    touch('pointerup',192)
    expect(wrapper.emitted('order')).toHaveLength(1)
    expect(wrapper.find('.finish-arrange').exists()).toBe(false)
    expect(first.attributes('style')).toContain('translate(800px,9800px)')
    expect(wrapper.emitted('layout')).toBeUndefined()
  } finally { vi.useRealTimers() }
})
