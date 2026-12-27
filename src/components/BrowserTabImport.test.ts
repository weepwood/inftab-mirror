// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import BrowserTabImport from './BrowserTabImport.vue'

let wrapper: VueWrapper | undefined

function createPermissionEvent() {
  const listeners = new Set<(details: unknown) => void>()
  return {
    addListener: vi.fn((listener: (details: unknown) => void) => listeners.add(listener)),
    removeListener: vi.fn((listener: (details: unknown) => void) => listeners.delete(listener)),
    fire: (details: unknown) => listeners.forEach((listener) => listener(details)),
    size: () => listeners.size,
  }
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

describe('browser tab import control', () => {
  it('requests permission on click and emits the selected safe web tab', async () => {
    const request = vi.fn().mockResolvedValue(true)
    const query = vi.fn().mockResolvedValue([
      { id: 4, title: 'Current page', url: 'https://current.example/path' },
      { id: 5, title: 'Extension page', url: 'chrome-extension://extension-id/index.html' },
    ])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request, contains: vi.fn().mockResolvedValue(true) },
      tabs: { query },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(request).toHaveBeenCalledWith({ permissions: ['tabs'] })
    expect(query).toHaveBeenCalledWith({ currentWindow: true })
    await wrapper.get('select').setValue('4')
    await wrapper.get('.browser-tab-import > button').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('select')).toEqual([[
      { id: '4', title: 'Current page', url: 'https://current.example/path', hostname: 'current.example' },
    ]])
  })

  it('keeps manual URL entry available when permission is denied', async () => {
    const request = vi.fn().mockResolvedValue(false)
    const query = vi.fn()
    vi.stubGlobal('chrome', { runtime: { id: 'extension-id' }, permissions: { request }, tabs: { query } })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toContain('仍可手动填写网址')
    expect(query).not.toHaveBeenCalled()
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('does not read tabs if the import dialog closes before permission is granted', async () => {
    let resolvePermission!: (granted: boolean) => void
    const request = vi.fn(() => new Promise<boolean>((resolve) => { resolvePermission = resolve }))
    const query = vi.fn().mockResolvedValue([{ id: 4, title: 'Current page', url: 'https://current.example/' }])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request, contains: vi.fn().mockResolvedValue(true) },
      tabs: { query },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    expect(request).toHaveBeenCalledWith({ permissions: ['tabs'] })
    wrapper.unmount()
    wrapper = undefined
    resolvePermission(true)
    await flushPromises()

    expect(query).not.toHaveBeenCalled()
  })

  it('loads most-visited websites only after requesting the optional topSites permission', async () => {
    const request = vi.fn().mockResolvedValue(true)
    const get = vi.fn().mockResolvedValue([
      { title: 'Frequently visited docs', url: 'https://docs.example/guide' },
      { title: 'Unsafe result', url: 'javascript:alert(1)' },
    ])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request, contains: vi.fn().mockResolvedValue(true) },
      topSites: { get },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button:nth-child(2)').trigger('click')
    await flushPromises()

    expect(request).toHaveBeenCalledWith({ permissions: ['topSites'] })
    expect(get).toHaveBeenCalledOnce()
    expect(wrapper.get('select').text()).toContain('Frequently visited docs — docs.example')
    await wrapper.get('.browser-tab-import > button').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('select')).toEqual([[
      { id: 'top-site-0', title: 'Frequently visited docs', url: 'https://docs.example/guide', hostname: 'docs.example' },
    ]])
  })

  it('keeps manual shortcut entry available when topSites permission is denied', async () => {
    const request = vi.fn().mockResolvedValue(false)
    const get = vi.fn()
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request },
      topSites: { get },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button:nth-child(2)').trigger('click')
    await flushPromises()

    expect(request).toHaveBeenCalledWith({ permissions: ['topSites'] })
    expect(get).not.toHaveBeenCalled()
    expect(wrapper.get('[role="status"]').text()).toContain('仍可手动填写网址')
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('clears tabs candidates immediately when tabs permission is revoked and unregisters on unmount', async () => {
    const onRemoved = createPermissionEvent()
    const request = vi.fn().mockResolvedValue(true)
    const contains = vi.fn().mockResolvedValue(true)
    const query = vi.fn().mockResolvedValue([{ id: 4, title: 'Current page', url: 'https://current.example/' }])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request, contains, onRemoved },
      tabs: { query },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('select').exists()).toBe(true)

    onRemoved.fire({ permissions: ['tabs'] })
    await nextTick()
    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toContain('权限已关闭')

    wrapper.unmount()
    wrapper = undefined
    expect(onRemoved.size()).toBe(0)
    onRemoved.fire({ permissions: ['tabs'] })
    expect(onRemoved.removeListener).toHaveBeenCalled()
  })

  it('does not restore a late tabs response after permission revocation', async () => {
    const onRemoved = createPermissionEvent()
    let resolveQuery!: (tabs: Array<{ id: number; title: string; url: string }>) => void
    const query = vi.fn(() => new Promise<Array<{ id: number; title: string; url: string }>>((resolve) => { resolveQuery = resolve }))
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request: vi.fn().mockResolvedValue(true), contains: vi.fn().mockResolvedValue(true), onRemoved },
      tabs: { query },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    await flushPromises()
    onRemoved.fire({ permissions: ['tabs'] })
    resolveQuery([{ id: 4, title: 'Stale page', url: 'https://stale.example/' }])
    await flushPromises()

    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toContain('权限已关闭')
  })

  it('keeps topSites candidates when an unrelated tabs permission is revoked', async () => {
    const onRemoved = createPermissionEvent()
    const get = vi.fn().mockResolvedValue([{ title: 'Popular docs', url: 'https://docs.example/' }])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request: vi.fn().mockResolvedValue(true), contains: vi.fn().mockResolvedValue(true), onRemoved },
      topSites: { get },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button:nth-child(2)').trigger('click')
    await flushPromises()
    onRemoved.fire({ permissions: ['tabs'] })

    expect(wrapper.get('select').text()).toContain('Popular docs')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('clears topSites candidates when topSites permission is revoked', async () => {
    const onRemoved = createPermissionEvent()
    const get = vi.fn().mockResolvedValue([{ title: 'Popular docs', url: 'https://docs.example/' }])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request: vi.fn().mockResolvedValue(true), contains: vi.fn().mockResolvedValue(true), onRemoved },
      topSites: { get },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button:nth-child(2)').trigger('click')
    await flushPromises()
    onRemoved.fire({ permissions: ['topSites'] })
    await nextTick()

    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toContain('权限已关闭')
  })

  it('can actively request again and reload candidates after revocation', async () => {
    const onRemoved = createPermissionEvent()
    const request = vi.fn().mockResolvedValue(true)
    const query = vi.fn()
      .mockResolvedValueOnce([{ id: 4, title: 'First page', url: 'https://first.example/' }])
      .mockResolvedValueOnce([{ id: 5, title: 'Second page', url: 'https://second.example/' }])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request, contains: vi.fn().mockResolvedValue(true), onRemoved },
      tabs: { query },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    await flushPromises()
    onRemoved.fire({ permissions: ['tabs'] })
    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(request).toHaveBeenCalledTimes(2)
    expect(query).toHaveBeenCalledTimes(2)
    expect(wrapper.get('select').text()).toContain('Second page')
  })

  it('does not emit a candidate when permission is revoked during the final check', async () => {
    const onRemoved = createPermissionEvent()
    let resolvePermission!: (granted: boolean) => void
    const contains = vi.fn(() => new Promise<boolean>((resolve) => { resolvePermission = resolve }))
    const query = vi.fn().mockResolvedValue([{ id: 4, title: 'Current page', url: 'https://current.example/' }])
    vi.stubGlobal('chrome', {
      runtime: { id: 'extension-id' },
      permissions: { request: vi.fn().mockResolvedValue(true), contains, onRemoved },
      tabs: { query },
    })
    wrapper = mount(BrowserTabImport)

    await wrapper.get('button').trigger('click')
    await flushPromises()
    await wrapper.get('.browser-tab-import > button').trigger('click')
    onRemoved.fire({ permissions: ['tabs'] })
    resolvePermission(true)
    await flushPromises()

    expect(wrapper.emitted('select')).toBeUndefined()
    expect(wrapper.find('select').exists()).toBe(false)
  })
})
