// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { compactShell } from '../shell/shellState'
import WindowFrame from './WindowFrame.vue'
import { readGeometry, saveGeometry } from './windowGeometry'

const key = 'finder:test:'
const free = {x:200, y:180, width:640, height:480}
let wrapper: VueWrapper

async function setup(maximized = false, active = true) {
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 960)
  saveGeometry(key, free, sessionStorage)
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const compact = ref(false)
  wrapper = mount(WindowFrame, {
    attachTo: document.body,
    props: {
      kind:'finder', title:'主页', label:'Finder', geometryKey:key, cascade:0, layer:1,
      active, minimized:false, maximized,
      onActivate: () => { if (!active) void wrapper.setProps({active:true}) },
    },
    global: { provide: { [compactShell]: compact } },
  })
  await nextTick()
  const frame = wrapper.get<HTMLElement>('.window-frame')
  const title = wrapper.get('.window-title')
  const geometry = () => {
    const {left,top,width,height} = frame.element.style
    return {x:parseFloat(left), y:parseFloat(top), width:parseFloat(width), height:parseFloat(height)}
  }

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
  return {frame, title, compact, geometry, pointer, capture, captured, release, write}
}

afterEach(() => {
  wrapper?.unmount()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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
  const {title,pointer,captured,release,geometry,write} = await setup(true)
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
  const {frame,pointer,captured,title,geometry} = await setup(false, false)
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
    const {frame,pointer,captured,release,geometry,write} = await setup(true)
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
  const {pointer,geometry,write} = await setup(true)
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
