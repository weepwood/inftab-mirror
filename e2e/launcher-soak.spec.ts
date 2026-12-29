import { openLaunchpad } from './shell'
import { test, expect } from '@playwright/test'

test('repeated search arrows cross pages without growing the grid or opening anything', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 3, rows: 1, hiddenLauncherIds: ['calculator'] }))
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify(Array.from({ length: 80 }, (_, i) => ({
      id: 'site-' + i, title: '文档 Docs ' + i, url: 'https://example.com/' + i, color: '#467d68', mark: 'D',
    }))))
  })
  await page.goto('/')
  await openLaunchpad(page)
  const requests: string[] = []
  const origin = new URL(page.url()).origin
  page.on('request', request => {
    if (new URL(request.url()).origin !== origin) requests.push(request.url())
  })
  const input = page.getByRole('searchbox', { name: '搜索 Launchpad' })
  await input.fill('文档 ＤＯＣＳ')
  const active = page.locator('.shortcut-page[aria-hidden=false] .shortcut-open[aria-current=true]')
  await expect(active).toHaveAccessibleName('打开文档 Docs 0')
  for (const key of ['ArrowDown', 'Enter', 'Escape']) {
    await input.dispatchEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true })
  }
  await expect(input).toHaveValue('文档 ＤＯＣＳ')
  await expect(active).toHaveAccessibleName('打开文档 Docs 0')
  const peak = await input.evaluate(async el => {
    let max = 0
    for (let i = 0; i < 79; i++) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      await Promise.resolve()
      max = Math.max(max, document.querySelectorAll('.shortcut-page').length)
      const selected = document.querySelectorAll('.shortcut-page[aria-hidden=false] .shortcut-open[aria-current=true]')
      if (selected.length !== 1 || selected[0]!.id !== el.getAttribute('aria-activedescendant')) throw Error('Lost search selection')
    }
    return max
  })
  expect(peak).toBeLessThanOrEqual(3)
  await expect(active).toHaveAccessibleName('打开文档 Docs 79')
  await expect(input).toBeFocused()
  await input.press('ArrowUp')
  await expect(active).toHaveAccessibleName('打开文档 Docs 76')
  await input.press('Escape')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await expect(active).toHaveCount(0)
  await input.fill('calculator')
  await expect(page.getByRole('status').filter({ hasText: '没有匹配的入口' })).toBeVisible()
  await input.press('Enter')
  await page.getByRole('button', { name: '清空搜索', exact: true }).click()
  await expect(input).toBeFocused()
  await expect(page.locator('.shortcut-page[aria-hidden=false]')).toHaveAttribute('data-page-index', '0')
  expect(requests).toEqual([])
})

// Opt-in: no extra minutes in ordinary PR/full release test invocations.
// The risk-tier workflow enables 120 seconds, manual runs can use 600 seconds.
test('launcher sustained operation reports DOM retention and idle recovery', async ({ page, context }, testInfo) => {
  const seconds = Number(process.env.INFTAB_SOAK_SECONDS || 0)
  test.skip(![120, 600].includes(seconds), 'Dedicated soak workflow only')
  test.setTimeout((seconds + 100) * 1000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('inftab.preferences.v1', JSON.stringify({ columns: 2, rows: 1, pageTransitionEffect: 'slide', dockItemIds: ['weather','notes','calendar'], dockMagnification: true })))
  await page.goto('/')
  await openLaunchpad(page)
  const grid = page.locator('.shortcut-grid-viewport'), dock = page.locator('.home-dock')
  const pinOrder = () => dock.locator('[data-dock-item-id]').evaluateAll(items => items.map(item => item.getAttribute('data-dock-item-id')))
  await expect(grid).toBeVisible()
  await expect(dock).toBeVisible()
  const cdp = await context.newCDPSession(page)
  let layers = 0, peakLayers = 0
  cdp.on('LayerTree.layerTreeDidChange', event => {
    if (event.layers) { layers = event.layers.length; peakLayers = Math.max(peakLayers, layers) }
  })
  const pulse = () => grid.evaluate(async el => {
    const frames: number[] = [], tasks: number[] = []
    let peakPages = 0, turns = 0
    let lastPage = el.querySelector('.shortcut-page[aria-hidden="false"]')?.getAttribute('data-page-index')
    const observer = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => tasks.push(...list.getEntries().map(e => e.duration))) : undefined
    observer?.observe({ type: 'longtask' })
    let previous = performance.now()
    // Pure input loop: no layout reads until the settled checkpoint.
    for (let i = 0; i < 120; i++) await new Promise<void>(resolve => requestAnimationFrame(now => {
      frames.push(now - previous); previous = now
      peakPages = Math.max(peakPages, el.querySelectorAll('.shortcut-page').length)
      const active = el.querySelector('.shortcut-page[aria-hidden="false"]')?.getAttribute('data-page-index')
      if (active && active !== lastPage) turns++
      lastPage = active
      el.dispatchEvent(new WheelEvent('wheel', { deltaX: i % 8 < 4 ? 100 : -100, bubbles: true, cancelable: true }))
      resolve()
    }))
    tasks.push(...(observer?.takeRecords().map(e => e.duration) ?? [])); observer?.disconnect()
    const sorted = [...frames].sort((a,b) => a-b)
    return { peakPages, turns, frames: frames.length, p95: sorted[Math.floor((sorted.length-1)*.95)], max: sorted.at(-1), slow: frames.filter(ms => ms > 25).length, tasks }
  })
  async function checkpoint() {
    await expect(page.locator('.shortcut-page[aria-hidden="false"]')).toHaveCount(1)
    await expect.poll(() => page.locator('.shortcut-page[aria-hidden="false"]').evaluate(el => Math.abs(el.getBoundingClientRect().left - el.closest('.shortcut-grid-viewport')!.getBoundingClientRect().left))).toBeLessThan(2)
    await expect.poll(() => dock.locator('.home-dock-entry').evaluateAll(els => els.every(el => !(el as HTMLElement).style.transform))).toBe(true)
    await expect(dock.locator('.dock-drop-before,.dock-drop-after,.dock-remove-hint')).toHaveCount(0)
    await expect(dock).not.toHaveClass(/dock-dragging/)
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const counters = await cdp.send('Memory.getDOMCounters')
    return { heap: heap.usedSize, ...counters, layers, slots: await page.locator('.shortcut-page').count() }
  }
  try {
    await cdp.send('LayerTree.enable')
    await cdp.send('Performance.enable')
    await pulse()
    const baseline = await checkpoint()
    const before = await cdp.send('Performance.getMetrics')
    const samples = []
    const start = Date.now()
    while (Date.now() - start < seconds * 1000) {
      const input = await pulse()
      const item = dock.locator('[data-dock-item-id="weather"]')
      await item.focus()
      await page.keyboard.press('Shift+ArrowRight')
      await expect(item).toBeFocused()
      expect(await pinOrder()).toEqual(['notes','weather','calendar'])
      // Reverse twice while the previous spring is still moving.
      await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.press('Shift+ArrowRight')
      await page.keyboard.press('Shift+ArrowLeft')
      await expect(item).toBeFocused()
      expect(await pinOrder()).toEqual(['weather','notes','calendar'])
      const idle = await checkpoint()
      expect(input.turns).toBeGreaterThan(0)
      expect(input.peakPages).toBeLessThanOrEqual(3)
      expect(idle.slots).toBeLessThanOrEqual(3)
      samples.push({ elapsedMs: Date.now() - start, input, ...idle })
    }
    const after = await cdp.send('Performance.getMetrics')
    // Experimental method may not exist on the bundled Chromium. Record
    // unsupported explicitly, rather than reporting a false zero.
    let detached: number | null = null
    try {
      const report = await cdp.send('DOM.getDetachedDomNodes')
      detached = report.detachedNodes.length
    } catch { /* optional diagnostic */ }
    const result = { seconds, baseline, samples, peakLayers, detached, cpu: Object.fromEntries(after.metrics.filter(m => /^(TaskDuration|ScriptDuration|LayoutDuration|RecalcStyleDuration)$/.test(m.name)).map(m => [m.name, m.value - (before.metrics.find(x => x.name === m.name)?.value ?? 0)])) }
    await testInfo.attach('launcher-soak', { body: JSON.stringify(result, null, 2), contentType: 'application/json' })
    console.log('Launcher soak diagnostics:', JSON.stringify(result))
    expect(samples.length).toBeGreaterThan(0)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('inftab.preferences.v1') || '{}').dockItemIds)).toEqual(['weather','notes','calendar'])
  } finally {
    await cdp.send('Performance.disable')
    await cdp.send('LayerTree.disable')
    await cdp.detach()
  }
})
