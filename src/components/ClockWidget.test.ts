// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ClockWidget from './ClockWidget.vue'

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('ClockWidget', () => {
  it('refreshes its local time and date while mounted', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 12, 8, 5, 0))
    wrapper = mount(ClockWidget, { attachTo: document.body })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('time').text()).toContain('08:05')
    expect(wrapper.get('.clock-date').text()).not.toBe('')

    await vi.advanceTimersByTimeAsync(60_000)
    expect(wrapper.get('time').text()).toContain('08:06')
  })

  it('refreshes immediately when the browser window regains focus', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 12, 8, 5, 0))
    wrapper = mount(ClockWidget, { attachTo: document.body })
    await wrapper.vm.$nextTick()
    vi.setSystemTime(new Date(2026, 9, 12, 9, 47, 0))

    window.dispatchEvent(new Event('focus'))
    await wrapper.vm.$nextTick()

    expect(wrapper.get('time').text()).toContain('09:47')
  })

  it('renders the current time on the first frame after all clocks were off', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 12, 8, 5))
    wrapper = mount(ClockWidget)
    wrapper.unmount()
    vi.setSystemTime(new Date(2026, 9, 12, 9, 47))
    wrapper = mount(ClockWidget)
    expect(wrapper.get('.clock-time').text()).toBe('09:47')
  })

  it('shares the minute tick across midnight and stops after the last clock unmounts', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 12, 23, 59, 58))
    wrapper = mount(ClockWidget)
    await vi.advanceTimersByTimeAsync(1_000)
    const second = mount(ClockWidget)
    try {
      expect(vi.getTimerCount()).toBe(1)
      const previousDate = wrapper.get('.clock-date').text()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(wrapper.get('.clock-time').text()).toBe('00:00')
      expect(wrapper.get('.clock-date').text()).not.toBe(previousDate)
      expect(second.get('time').text()).toBe(wrapper.get('time').text())
    } finally {
      second.unmount()
    }

    vi.setSystemTime(new Date(2026, 9, 13, 7, 15, 59))
    document.dispatchEvent(new Event('visibilitychange'))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.clock-time').text()).toBe('07:15')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(wrapper.get('.clock-time').text()).toBe('07:16')
    wrapper.unmount()
    wrapper = undefined
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
  })
})
