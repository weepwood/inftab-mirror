// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { compactShell } from '../shell/shellState'
import type { PanelPluginContext } from '../plugins/registry'
import DesktopWindows from './DesktopWindows.vue'
import WindowFrame from './WindowFrame.vue'
import { readGeometry, saveGeometry } from './windowGeometry'

const key = 'finder:test:'
const free = {x:200, y:180, width:640, height:480}
let wrapper: VueWrapper

function rect(element: HTMLElement) {
  const {left,top,width,height} = element.style
  return {x:parseFloat(left), y:parseFloat(top), width:parseFloat(width), height:parseFloat(height)}
}

async function setup({maximized = false, active = true, settings = false, initial = free} = {}) {
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 960)
  if (!settings) saveGeometry(key, initial, sessionStorage)
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const compact = ref(false)
  wrapper = mount(WindowFrame, {
    attachTo: document.body,
    props: {
      ...(settings
        ? {kind:'tool' as const, title:'系统设置', label:'系统设置', geometryKey:'tool:settings'}
        : {kind:'finder' as const, title:'主页', label:'Finder', geometryKey:key}),
      cascade:0, layer:1,
      active, minimized:false, maximized,
      onActivate: () => { if (!active) void wrapper.setProps({active:true}) },
    },
    global: { provide: { [compactShell]: compact } },
  })
  await nextTick()
  // A native pointerdown reaches Vue's capture handler before the button. The
  // event must be newer than the listeners attached during the frozen mount.
  if (vi.isFakeTimers()) vi.advanceTimersByTime(1)
  const frame = wrapper.get<HTMLElement>('.window-frame')
  const title = wrapper.get('.window-title')
  const geometry = () => rect(frame.element)

  // jsdom dispatches PointerEvents, but does not implement native pointer capture.
  const captured = new Map<number, Element>()
  const capture = vi.fn(function (this: Element, id: number) { captured.set(id, this) })
  const release = vi.fn((id: number) => captured.delete(id))
  for (const {element} of wrapper.findAll('.window-title, .window-resize-edge')) {
    Object.assign(element, {
      setPointerCapture: capture,
      hasPointerCapture: (id: number) => captured.get(id) === element,
      releasePointerCapture: release,
    })
  }
  async function pointer(type: string, options: PointerEventInit = {}, target = title.element) {
    const event = new PointerEvent(type, {
      bubbles:true, cancelable:true, pointerId:7, pointerType:'mouse', isPrimary:true,
      button:type === 'pointermove' ? -1 : 0,
      buttons:type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
      clientX:400, clientY:200, ...options,
    })
    if (type === 'lostpointercapture') captured.delete(event.pointerId)
    target.dispatchEvent(event)
    await nextTick()
  }
  async function dragTitle(x:number, y:number) {
    const start = geometry()
    const clientX = start.x + start.width/2, clientY = start.y + (settings ? 24 : 21)
    await pointer('pointerdown', {clientX, clientY})
    expect(captured.get(7)).toBe(title.element)
    // Replay the original eight moves, including the large first step off the title.
    for (let i=1; i<=8; i++) {
      await pointer('pointermove', {clientX:clientX+(x-clientX)*i/8, clientY:clientY+(y-clientY)*i/8})
    }
  }
  return {frame, title, compact, geometry, pointer, dragTitle, capture, captured, release, write}
}

afterEach(() => {
  wrapper?.unmount()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const menuItem = (name: string) => wrapper.get<HTMLButtonElement>('[data-layout="'+name+'"]')
async function openLayout(key = 'ArrowDown') {
  await wrapper.get('.maximize').trigger('keydown',{key})
  await nextTick()
  return wrapper.get('[role=menu]')
}

it('cancels a short hover, preserves focus on hover and keeps the menu open across the button gap', async () => {
  vi.useFakeTimers()
  const {pointer,frame} = await setup()
  const green = wrapper.get('.maximize')
  await pointer('pointerenter',{},green.element)
  await vi.advanceTimersByTimeAsync(349)
  expect(wrapper.find('[role=menu]').exists()).toBe(false)
  await pointer('pointerleave',{},green.element)
  await vi.advanceTimersByTimeAsync(400)
  expect(green.attributes('aria-expanded')).toBe('false')
  await pointer('pointerenter',{},green.element)
  await vi.advanceTimersByTimeAsync(350)
  expect(green.attributes('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(frame.element)
  await pointer('pointerleave',{},green.element)
  await vi.advanceTimersByTimeAsync(60)
  const menu = wrapper.get('[role=menu]')
  await pointer('pointerenter',{},menu.element)
  await vi.advanceTimersByTimeAsync(350)
  expect(menu.findAll('[role=menuitem]')).toHaveLength(8)
  await pointer('pointerleave',{},menu.element)
  await vi.advanceTimersByTimeAsync(350)
  expect(wrapper.find('[role=menu]').exists()).toBe(false)
  expect(wrapper.emitted('maximize')).toBeUndefined()
})

it('restarts the hold delay on press and executes an ordinary click only once', async () => {
  vi.useFakeTimers()
  const {pointer} = await setup()
  const green = wrapper.get('.maximize')
  await pointer('pointerenter',{},green.element)
  await vi.advanceTimersByTimeAsync(340)
  await pointer('pointerdown',{},green.element)
  await vi.advanceTimersByTimeAsync(50)
  await pointer('pointerup',{},green.element)
  await green.trigger('click')
  await vi.advanceTimersByTimeAsync(500)
  expect(wrapper.find('[role=menu]').exists()).toBe(false)
  expect(wrapper.emitted('maximize')).toEqual([[]])
})

it.each(['mouse','touch','pen'])('suppresses the trailing %s hold click without swallowing the next press', async pointerType => {
  vi.useFakeTimers()
  const {pointer} = await setup()
  const green = wrapper.get('.maximize')
  await pointer('pointerdown',{pointerType},green.element)
  await vi.advanceTimersByTimeAsync(350)
  expect(document.activeElement).toBe(menuItem('left').element)
  await pointer('pointerup',{pointerType},green.element)
  await green.trigger('click')
  expect(wrapper.emitted('maximize')).toBeUndefined()
  expect(green.attributes('aria-expanded')).toBe('true')
  await menuItem('left').trigger('keydown',{key:'Escape'})
  expect(document.activeElement).toBe(green.element)
  expect(wrapper.emitted('close')).toBeUndefined()
  await pointer('pointerdown',{pointerType},green.element)
  await pointer('pointerup',{pointerType},green.element)
  await green.trigger('click')
  expect(wrapper.emitted('maximize')).toEqual([[]])
})

it('discards a cancelled press and consumes a delayed click even if Escape came before release', async () => {
  vi.useFakeTimers()
  const {pointer} = await setup()
  const green = wrapper.get('.maximize')
  await pointer('pointerdown',{},green.element)
  await pointer('pointercancel',{},green.element)
  await vi.advanceTimersByTimeAsync(500)
  expect(wrapper.find('[role=menu]').exists()).toBe(false)
  await pointer('pointerdown',{},green.element)
  await vi.advanceTimersByTimeAsync(350)
  await menuItem('left').trigger('keydown',{key:'Escape'})
  await pointer('pointerup',{},green.element)
  await green.trigger('click')
  expect(wrapper.emitted('maximize')).toBeUndefined()
  expect(wrapper.emitted('close')).toBeUndefined()
  expect(wrapper.find('[role=menu]').exists()).toBe(false)
})

it('navigates a two-column layout, toggles the selected corner and explicitly restores free bounds', async () => {
  const {geometry,write} = await setup()
  const menu = await openLayout()
  expect(document.activeElement).toBe(menuItem('left').element)
  await menu.trigger('keydown',{key:'ArrowRight'})
  await menu.trigger('keydown',{key:'ArrowDown'})
  expect(document.activeElement).toBe(menuItem('top-right').element)
  await menuItem('top-right').trigger('click')
  expect(geometry()).toEqual({x:726,y:48,width:702,height:426})
  expect(document.activeElement).toBe(wrapper.get('.maximize').element)
  expect(wrapper.find('[role=menu]').exists()).toBe(false)
  await openLayout()
  expect(menuItem('top-right').attributes('aria-current')).toBe('true')
  await menuItem('top-right').trigger('click')
  expect(geometry()).toEqual(free)
  await openLayout()
  await menuItem('bottom-left').trigger('click')
  expect(geometry()).toEqual({x:12,y:486,width:702,height:426})
  await openLayout('ArrowUp')
  expect(document.activeElement).toBe(menuItem('restore').element)
  await menuItem('restore').trigger('click')
  expect(geometry()).toEqual(free)
  expect(write).not.toHaveBeenCalled()
})

it('uses the same fill and restore commands from the menu and the title bar', async () => {
  const {geometry,write} = await setup()
  await openLayout()
  await menuItem('fill').trigger('click')
  expect(wrapper.emitted('maximize')).toEqual([[]])
  await wrapper.setProps({maximized:true})
  expect(geometry()).toEqual({x:12,y:48,width:1416,height:864})
  await openLayout()
  await menuItem('restore').trigger('click')
  expect(wrapper.emitted('maximize')).toEqual([[],[]])
  await wrapper.setProps({maximized:false})
  expect(geometry()).toEqual(free)
  expect(write).not.toHaveBeenCalled()
})

it('Option zoom uses the Finder preferred size and preserves both free and tiled positions', async () => {
  const {geometry,write} = await setup()
  const zoom = () => wrapper.get('.maximize').trigger('click',{altKey:true})
  await zoom()
  expect(geometry()).toEqual({x:295,y:195,width:850,height:570})
  await zoom()
  expect(geometry()).toEqual(free)
  await openLayout()
  await menuItem('bottom-right').trigger('click')
  const tile=geometry()
  await zoom()
  expect(geometry().width).toBe(850)
  await zoom()
  expect(geometry()).toEqual(tile)
  expect(wrapper.emitted('maximize')).toBeUndefined()
  expect(write).not.toHaveBeenCalled()
})

it('closes layouts and cancels delayed openings on blur, outside press, Space change and compact mode', async () => {
  vi.useFakeTimers()
  const {compact,pointer} = await setup()
  const green = wrapper.get('.maximize')
  await openLayout()
  window.dispatchEvent(new Event('blur'))
  await nextTick()
  expect(green.attributes('aria-expanded')).toBe('false')
  await openLayout()
  await pointer('pointerdown',{},document.body)
  expect(green.attributes('aria-expanded')).toBe('false')
  for (const prop of ['hidden','blocked','minimized'] as const) {
    await openLayout()
    await wrapper.setProps({[prop]:true})
    expect(wrapper.find('[role=menu]').exists()).toBe(false)
    await wrapper.setProps({[prop]:false})
    await pointer('pointerenter',{},green.element)
    await wrapper.setProps({[prop]:true})
    await wrapper.setProps({[prop]:false})
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.find('[role=menu]').exists()).toBe(false)
  }
  await openLayout()
  compact.value=true
  await nextTick()
  expect(wrapper.find('.maximize,.window-layout,.snap-controls').exists()).toBe(false)
  await wrapper.get('.minimize').trigger('click',{altKey:true})
  expect(wrapper.emitted('minimize')).toEqual([[]])
  expect(wrapper.emitted('minimizeApp')).toBeUndefined()
})

function resizeDesktop(width:number, height:number) {
  vi.stubGlobal('innerWidth',width)
  vi.stubGlobal('innerHeight',height)
  const layer=document.createElement('div')
  layer.className='desktop-layer'
  vi.spyOn(layer,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,width,height-96))
  document.body.append(layer)
  try {
    window.dispatchEvent(new Event('resize'))
  } finally { layer.remove() }
}

it('previews and drops all four corners in sequence, then drags out to the exact starting frame', async () => {
  const initial={x:313,y:80,width:850,height:570}
  const {frame,dragTitle,pointer,geometry,captured,write}=await setup({initial})
  resizeDesktop(1440,900)
  for (const [x,y,left,top] of [[5,5,12,48],[1435,5,726,48],[5,895,12,432],[1435,895,726,432]]) {
    await dragTitle(x,y)
    const preview=rect(wrapper.get<HTMLElement>('.window-snap-preview').element)
    expect(preview).toEqual({x:left,y:top,width:702,height:372})
    await pointer('pointerup',{clientX:x,clientY:y})
    expect(captured.size).toBe(0)
    expect(wrapper.find('.window-snap-preview').exists()).toBe(false)
    expect(geometry()).toEqual(preview)
    expect(frame.classes('snapped')).toBe(true)
    expect(frame.findAll('.window-resize-edge')).toHaveLength(0)
    expect(write).not.toHaveBeenCalled()
  }
  await dragTitle(738,101)
  expect(geometry()).toEqual(initial)
  await pointer('pointerup',{clientX:738,clientY:101})
  expect(geometry()).toEqual(initial)
  expect(frame.classes('snapped')).toBe(false)
  expect(frame.findAll('.window-resize-edge')).toHaveLength(8)
  expect(frame.find('.resize-handle').exists()).toBe(true)
  expect(write).toHaveBeenCalledTimes(1)
})

it('uses the actual desktop bottom for both corner previews and the 800 × 600 menu fallback', async () => {
  const {pointer,geometry,write} = await setup()
  resizeDesktop(800,600)
  const menu=await openLayout()
  expect(menu.text()).toContain('高度不足')
  await menuItem('bottom-left').trigger('click')
  expect(geometry()).toEqual({x:12,y:48,width:382,height:456})
  expect(wrapper.get('[aria-label="左侧停靠"]').attributes('aria-pressed')).toBe('true')
  await pointer('pointerdown')
  await pointer('pointermove',{clientX:799,clientY:10})
  const preview=rect(wrapper.get<HTMLElement>('.window-snap-preview').element)
  expect(preview).toEqual({x:406,y:48,width:382,height:456})
  await pointer('pointerup',{clientX:799,clientY:10})
  expect(geometry()).toEqual(preview)
  expect(write).not.toHaveBeenCalled()
})

it('previews the right half at 800 × 600 even when Settings has no room to move', async () => {
  const {dragTitle,pointer,geometry,write}=await setup({settings:true})
  resizeDesktop(800,600)
  await nextTick()
  const initial={x:12,y:48,width:776,height:456}
  expect(geometry()).toEqual(initial)
  await dragTitle(798,4)
  expect(geometry()).toEqual(initial)
  const preview=rect(wrapper.get<HTMLElement>('.window-snap-preview').element)
  expect(preview).toEqual({x:406,y:48,width:382,height:456})
  await pointer('pointerup',{clientX:798,clientY:4})
  expect(geometry()).toEqual(preview)
  expect(wrapper.get('[aria-label="右侧停靠"]').attributes('aria-pressed')).toBe('true')
  expect(write).not.toHaveBeenCalled()
})

it('keeps the original free size through corner preview, drop, drag-out and cancellation', async () => {
  const {frame,pointer,geometry,write} = await setup()
  await pointer('pointerdown')
  await pointer('pointermove',{clientX:1439,clientY:951})
  const outline=wrapper.get<HTMLElement>('.window-snap-preview').element
  expect(Number(outline.style.zIndex)).toBeGreaterThan(Number(frame.element.style.zIndex))
  const preview=rect(outline)
  expect(preview).toEqual({x:726,y:486,width:702,height:426})
  await pointer('pointerup',{clientX:1439,clientY:951})
  expect(geometry()).toEqual(preview)
  await pointer('pointerdown',{clientX:1077,clientY:506})
  await pointer('pointermove',{clientX:720,clientY:300})
  expect(geometry()).toEqual({...free,x:400,y:280})
  await pointer('pointercancel')
  expect(geometry()).toEqual(preview)
  expect(write).not.toHaveBeenCalled()
})

it('forwards Option-yellow through Finder to all Finder instances across Spaces', async () => {
  const session='inftab.window-session.v1'
  sessionStorage.setItem(session,JSON.stringify({windows:[{workspaceId:'a'},{workspaceId:'b'}]}))
  wrapper=mount(DesktopWindows,{
    attachTo:document.body,
    props:{
      context:{} as PanelPluginContext, items:[], workspaceId:'a',
      workspaces:[{id:'a',name:'主页',itemIds:[]},{id:'b',name:'工作',itemIds:[]}],
      saveSpace:()=>false, history:{undo:false,redo:false}, mutate:async()=>false,
    },
  })
  await nextTick()
  await wrapper.get('.finder.active .minimize').trigger('click',{altKey:true})
  expect(JSON.parse(sessionStorage.getItem(session)!).windows).toMatchObject([
    {workspaceId:'a',minimized:true},{workspaceId:'b',minimized:true},
  ])
})

it('excludes secondary input, title buttons and their descendants from drag and double-click', async () => {
  const {title,pointer,capture,write} = await setup()
  await pointer('pointerdown', {button:2,buttons:2})
  await pointer('pointerdown', {isPrimary:false,pointerType:'touch'})
  for (const button of title.findAll('button')) {
    const target = button.element.firstElementChild ?? button.element
    await pointer('pointerdown', {}, target)
    target.dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))
  }
  await pointer('pointermove', {clientX:500})
  await pointer('pointerup')
  expect(capture).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  expect(wrapper.emitted('maximize')).toBeUndefined()
})

it('captures a title press without moving or saving below the threshold, leaving double-click intact', async () => {
  const {title,pointer,captured,release,geometry,write} = await setup({maximized:true})
  const original = geometry()
  for (let i=0; i<2; i++) {
    await pointer('pointerdown', {}, title.get('strong').element)
    expect(captured.get(7)).toBe(title.element)
    await pointer('pointermove', {clientX:401})
    await pointer('pointerup')
  }
  expect(geometry()).toEqual(original)
  expect(release).toHaveBeenCalledTimes(2)
  expect(write).not.toHaveBeenCalled()
  await title.trigger('dblclick')
  expect(wrapper.emitted('maximize')).toEqual([[]])
})

it('can activate a background window and drag it in the same press', async () => {
  const {frame,pointer,captured,title,geometry} = await setup({active:false})
  expect(frame.classes()).not.toContain('active')
  await pointer('pointerdown', {pointerType:'touch',isPrimary:false})
  expect(frame.classes()).not.toContain('active')
  await pointer('pointerdown')
  expect(frame.classes()).toContain('active')
  expect(captured.get(7)).toBe(title.element)
  await pointer('pointermove', {clientX:450})
  await pointer('pointerup', {clientX:450})
  expect(geometry()).toEqual({...free,x:250})
  expect(readGeometry(key,sessionStorage)).toEqual(geometry())
})

it.each(['mouse','touch','pen'])('commits a %s drag once, ignoring duplicate and foreign pointer events', async pointerType => {
  const {title,pointer,capture,captured,release,geometry,write} = await setup()
  await pointer('pointerdown', {pointerType})
  await pointer('pointermove', {pointerType,clientX:460,clientY:230})
  expect(geometry()).toEqual({...free,x:260,y:210})
  await pointer('pointerdown', {pointerType,clientX:460})
  await pointer('pointerdown', {pointerId:9}, wrapper.get('.resize-nw').element)
  for (const type of ['pointermove','pointerup','pointercancel','lostpointercapture']) {
    await pointer(type, {pointerId:9,clientX:10})
  }
  expect(capture).toHaveBeenCalledTimes(1)
  expect(captured.get(7)).toBe(title.element)
  expect(geometry()).toEqual({...free,x:260,y:210})
  expect(write).not.toHaveBeenCalled()
  await pointer('pointermove', {pointerType,clientX:500,clientY:270})
  await pointer('pointerup', {pointerType,clientX:500,clientY:270})
  await pointer('lostpointercapture')
  await pointer('pointerup')
  await title.trigger('dblclick')
  expect(wrapper.emitted('maximize')).toBeUndefined()
  expect(release).toHaveBeenCalledExactlyOnceWith(7)
  expect(write).toHaveBeenCalledTimes(1)
  expect(geometry()).toEqual({...free,x:300,y:250})
  expect(readGeometry(key,sessionStorage)).toEqual(geometry())
})

it.each(['pointercancel','lostpointercapture','blur','resize','Escape','buttons','inert'])(
  'rolls back a maximized drag and discards its snap preview on %s', async reason => {
    const {frame,pointer,captured,release,geometry,write} = await setup({maximized:true})
    const original = geometry()
    await pointer('pointerdown')
    await pointer('pointermove', {clientX:10})
    expect(frame.classes()).not.toContain('maximized')
    expect(geometry().width).toBe(free.width)
    expect(wrapper.find('.window-snap-preview').exists()).toBe(true)
    if (reason === 'Escape') await frame.trigger('keydown', {key:'Escape'})
    else if (reason === 'blur' || reason === 'resize') window.dispatchEvent(new Event(reason))
    else if (reason === 'buttons') await pointer('pointermove', {buttons:0})
    else if (reason === 'inert') {
      frame.element.setAttribute('inert','')
      await pointer('pointerup')
    } else await pointer(reason)
    await nextTick()
    expect(captured.size).toBe(0)
    expect(release).toHaveBeenCalledTimes(reason === 'lostpointercapture' ? 0 : 1)
    expect(wrapper.find('.window-snap-preview').exists()).toBe(false)
    await pointer('pointermove', {clientX:550})
    await pointer('pointerup')
    expect(frame.classes()).toContain('maximized')
    expect(geometry()).toEqual(original)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('maximize')).toBeUndefined()
    expect(write).not.toHaveBeenCalled()
  },
)

it('restores docked bounds on cancellation and saves only the completed free drag', async () => {
  const {frame,pointer,geometry,write} = await setup()
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:10})
  await pointer('pointerup', {clientX:10})
  const docked = geometry()
  expect(docked).toEqual({x:12,y:48,width:702,height:864})
  expect(frame.find('.resize-handle').exists()).toBe(false)
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:700,clientY:256})
  expect(geometry().width).toBe(free.width)
  await pointer('pointercancel')
  expect(geometry()).toEqual(docked)
  expect(write).not.toHaveBeenCalled()
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:700,clientY:256})
  await pointer('pointerup', {clientX:700,clientY:256})
  expect(geometry().width).toBe(free.width)
  expect(geometry().y).toBe(104)
  expect(readGeometry(key,sessionStorage)).toEqual(geometry())
  expect(write).toHaveBeenCalledTimes(1)
})

it('keeps the original free bounds while a maximized window is dragged to the other snap targets', async () => {
  const {pointer,geometry,write} = await setup({maximized:true})
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:1440})
  await pointer('pointerup', {clientX:1440})
  expect(wrapper.emitted('maximize')).toEqual([[]])
  await wrapper.setProps({maximized:false})
  expect(geometry()).toEqual({x:726,y:48,width:702,height:864})
  await pointer('pointerdown', {clientX:800})
  await pointer('pointermove', {clientY:44})
  await pointer('pointerup', {clientY:44})
  expect(wrapper.emitted('maximize')).toEqual([[],[]])
  await wrapper.setProps({maximized:true})
  await wrapper.get('.maximize').trigger('click')
  await wrapper.setProps({maximized:false})
  expect(geometry()).toEqual(free)
  expect(write).not.toHaveBeenCalled()
})

it('resizes from the same anchor after overshoot and cancels even when focus is elsewhere', async () => {
  const {pointer,captured,geometry,write} = await setup()
  const corner = wrapper.get('.resize-nw').element
  await pointer('pointerdown', {}, corner)
  expect(captured.get(7)).toBe(corner)
  await pointer('pointermove', {clientX:1200,clientY:800}, corner)
  expect(geometry()).toEqual({x:560,y:420,width:280,height:240})
  await pointer('pointermove', {clientX:360,clientY:160}, corner)
  expect(geometry()).toEqual({x:160,y:140,width:680,height:520})
  window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}))
  await pointer('pointerup', {}, corner)
  expect(geometry()).toEqual(free)
  expect(write).not.toHaveBeenCalled()
  await pointer('pointerdown', {}, corner)
  await pointer('pointermove', {clientX:360,clientY:160}, corner)
  await pointer('pointerup', {clientX:360,clientY:160}, corner)
  expect(readGeometry(key,sessionStorage)).toEqual({x:160,y:140,width:680,height:520})
  expect(write).toHaveBeenCalledTimes(1)
})

it.each([
  ['n',0,-12], ['s',0,12], ['w',-12,0], ['e',12,0],
  ['nw',-12,-12], ['ne',12,-12], ['sw',-12,12], ['handle',12,12],
] as const)('routes the %s handle to its intended edges and survives touch cancellation', async (edge,dx,dy) => {
  const {pointer,geometry,captured,write} = await setup()
  const handle = wrapper.get('.resize-'+edge).element
  const touch = {pointerType:'touch'}
  await pointer('pointerdown', touch, handle)
  expect(captured.get(7)).toBe(handle)
  await pointer('pointermove', {...touch, clientX:400+dx, clientY:200+dy}, handle)
  expect(geometry()).toEqual({
    x:free.x+Math.min(0,dx), y:free.y+Math.min(0,dy),
    width:free.width+Math.abs(dx), height:free.height+Math.abs(dy),
  })
  await pointer('pointercancel', touch, handle)
  await pointer('pointerup', touch, handle)
  expect(geometry()).toEqual(free)
  expect(captured.size).toBe(0)
  expect(write).not.toHaveBeenCalled()
})

it('cancels live resize on compact layout and disables dragging, resizing and double-click', async () => {
  const {compact,pointer,geometry,title,capture,captured,write} = await setup()
  const handle = wrapper.get('.resize-handle').element
  await pointer('pointerdown', {}, handle)
  await pointer('pointermove', {clientX:510}, handle)
  expect(geometry().width).toBe(750)
  compact.value = true
  await nextTick()
  expect(captured.size).toBe(0)
  expect(wrapper.findAll('.window-resize-edge')).toHaveLength(0)
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:540})
  await pointer('pointerup')
  await title.trigger('dblclick')
  expect(capture).toHaveBeenCalledTimes(1)
  expect(wrapper.emitted('maximize')).toBeUndefined()
  compact.value = false
  await nextTick()
  expect(geometry()).toEqual(free)
  expect(wrapper.findAll('.window-resize-edge')).toHaveLength(8)
  expect(write).not.toHaveBeenCalled()
})

it.each(['throw','no-op'])('aborts failed capture (%s), cancels an unfinished press and accepts the next gesture', async failure => {
  const {frame,pointer,capture,captured,geometry,write} = await setup()
  capture.mockImplementationOnce(() => {
    if (failure === 'throw') throw new DOMException('Inactive pointer', 'NotFoundError')
  })
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:600})
  await pointer('pointerup')
  expect(geometry()).toEqual(free)
  await pointer('pointerdown')
  await frame.trigger('keydown', {key:'Escape'})
  expect(captured.size).toBe(0)
  expect(wrapper.emitted('close')).toBeUndefined()
  await pointer('pointermove', {clientX:610})
  await pointer('pointerup')
  expect(write).not.toHaveBeenCalled()
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:620})
  await pointer('pointerup', {clientX:620})
  expect(readGeometry(key,sessionStorage)).toEqual({...free,x:420})
  await frame.trigger('keydown', {key:'Escape'})
  expect(wrapper.emitted('close')).toEqual([[]])
})

it.each([{active:false},{minimized:true},{hidden:true}])('releases the gesture on %j', async props => {
  const {pointer,captured,geometry,write} = await setup()
  await pointer('pointerdown')
  await pointer('pointermove', {clientX:620})
  await wrapper.setProps(props)
  expect(captured.size).toBe(0)
  await pointer('pointerup')
  expect(geometry()).toEqual(free)
  expect(write).not.toHaveBeenCalled()
})

it.each([false,true])('releases capture and Escape handling on unmount (moved=%s)', async moved => {
  const {pointer,release,write} = await setup()
  await pointer('pointerdown')
  if (moved) await pointer('pointermove', {clientX:540})
  wrapper.unmount()
  expect(release).toHaveBeenCalledExactlyOnceWith(7)
  const escape = new KeyboardEvent('keydown', {key:'Escape',cancelable:true})
  window.dispatchEvent(escape)
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('resize'))
  expect(escape.defaultPrevented).toBe(false)
  expect(write).not.toHaveBeenCalled()
})
