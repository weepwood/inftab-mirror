import { describe, it, expect } from 'vitest'
import { cell, fitPoint, normalizeLayout, arrangeDesktop, arrangeFromRight, projectGrid } from './layout'
describe('desktop layout', () => {
  it.each([308, 378, 756, 832])('packs rows in reading order at %i px, including overflow', width => {
    const ids = Array.from({ length: 500 }, (_, index) => 'item-' + index)
    const points = projectGrid(ids, width)
    const columns = Math.floor(width / cell)
    expect(Object.keys(points)).toEqual(ids)
    ids.forEach((id, index) => {
      const { x, y } = points[id]!
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + cell).toBeLessThanOrEqual(width)
      expect(y).toBe(Math.floor(index / columns) * cell)
      if (index % columns) expect(x - points[ids[index-1]!]!.x).toBeGreaterThanOrEqual(cell)
    })
  })
  it('clamps view without mutating saved coordinates', () => {
    const p={x:700,y:400}
    expect(fitPoint(p,300,300)).toEqual({x:204,y:204})
    expect(p).toEqual({x:700,y:400})
  })
  it('snaps and bounds',()=>expect(fitPoint({x:110,y:-4},500,500,true)).toEqual({x:96,y:0}))
  it('rejects malformed records',()=>expect(Object.keys(normalizeLayout({version:1,positions:{bad:{x:NaN,y:2},good:{x:2,y:3}}}).positions)).toEqual(['good']))
  it('handles narrow surfaces',()=>expect(arrangeFromRight(["1","2","3"],50,120)["3"]).toEqual({x:0,y:192}))
})

import { resolvePoints } from './layout'
describe('desktop collision resolution', () => {
  it('preserves non-overlapping free coordinates even when spatial buckets intersect',()=>{
    const saved={a:{x:5,y:5},b:{x:102,y:5},c:{x:5,y:101}}
    expect(resolvePoints(['a','b','c'],saved,480,480)).toEqual(saved)
  })
  it('still relocates genuine free-coordinate overlaps',()=>{
    const saved={a:{x:5,y:5},b:{x:100,y:5}}
    const points=resolvePoints(['a','b'],saved,480,480)
    expect(points.a).toEqual(saved.a)
    expect(points.b).not.toEqual(saved.b)
    expect(Math.abs(points.a!.x-points.b!.x)>=96||Math.abs(points.a!.y-points.b!.y)>=96).toBe(true)
  })

  it('resolves duplicate and clamped slots without changing the saved layout', () => {
    const saved = {a:{x:960,y:0},b:{x:960,y:0}}
    const points=resolvePoints(['a','b','c'],saved,192,300)
    expect(new Set(Object.values(points).map(p=>p.x+':'+p.y)).size).toBe(3)
    expect(saved.a).toEqual({x:960,y:0})
  })
  for(const count of [50,200,1000]) it('allocates '+count+' non-overlapping grid slots',()=>{
    const ids=Array.from({length:count},(_,i)=>'item-'+i)
    const points=resolvePoints(ids,{},1200,800)
    expect(new Set(Object.values(points).map(p=>p.x+':'+p.y)).size).toBe(count)
  })
})

import { translateGroup } from './layout'
describe('desktop group movement', () => {
  it('preserves offsets and clamps the entire group at the edge', () => {
    const source = { a: { x: 0, y: 96 }, b: { x: 96, y: 192 } }
    expect(translateGroup(source, { x: 400, y: -100 }, 384, 384, true)).toEqual({ a: { x: 192, y: 0 }, b: { x: 288, y: 96 } })
    expect(source.a).toEqual({ x: 0, y: 96 })
  })
  it('preserves unsnapped geometry and handles an empty group', () => {
    expect(translateGroup({ a: { x: 14, y: 22 }, b: { x: 115, y: 25 } }, { x: -20, y: 13 }, 400, 400)).toEqual({ a: { x: 0, y: 35 }, b: { x: 101, y: 38 } })
    expect(translateGroup({}, { x: 10, y: 10 }, 400, 400)).toEqual({})
  })
})

describe('explicit right-aligned arrangement',()=>{
 it('sorts Chinese titles in pinyin order, retaining launcher order for ties and hidden coordinates', () => {
  const visible = [
    { id: 'z', title: '资料' }, { id: 'second', title: '笔记' },
    { id: 'a', title: '安全' }, { id: 'first', title: '笔记' },
  ]
  const layout = { version: 1 as const, snap: false, positions: { hidden: { x: 321, y: 456 }, a: { x: 1, y: 2 } } }
  const before = structuredClone({ visible, layout })
  expect(arrangeDesktop(layout, visible, 192, 192, true)).toEqual({
    version: 1, snap: false, positions: {
      hidden: { x: 321, y: 456 }, a: { x: 96, y: 0 }, second: { x: 96, y: 96 },
      first: { x: 0, y: 0 }, z: { x: 0, y: 96 },
    },
  })
  expect(arrangeDesktop(layout, visible, 192, 192, false).positions.z).toEqual({ x: 96, y: 0 })
  expect({ visible, layout }).toEqual(before)
 })
 it('places all named entries below the fold without collisions or gaps on overflow', () => {
  const ids = Array.from({ length: 500 }, (_, i) => String(i).padStart(3, '0'))
  const visible = ids.map(id => ({ id, title: '资料' + id })).reverse()
  const { positions } = arrangeDesktop({ version: 1, snap: true, positions: {} }, visible, 202, 192, true)
  expect(positions).toEqual(arrangeFromRight(ids, 202, 192))
  expect(positions['004']).toEqual({ x: 106, y: 192 })
  expect(new Set(Object.values(positions).map(p => p.x + ':' + p.y)).size).toBe(ids.length)
 })
 it('fills rightmost column first and preserves every item on overflow',()=>{
  expect(arrangeFromRight(['a','b','c','d','e'],192,192)).toEqual({a:{x:96,y:0},b:{x:96,y:96},c:{x:0,y:0},d:{x:0,y:96},e:{x:96,y:192}})
 })
 it('has no collisions on small screens and large collections',()=>{
  const ids=Array.from({length:1000},(_,i)=>String(i))
  const positions=arrangeFromRight(ids,40,40)
  expect(Object.keys(positions)).toHaveLength(ids.length)
  expect(new Set(Object.values(positions).map(p=>p.x+':'+p.y)).size).toBe(ids.length)
 })
})

describe('default macOS desktop projection', () => {
  it('fills down from the right edge, reserving later saved coordinates first', () => {
    const ids = ['new', 'another', 'fixed', 'last', 'overflow']
    const saved = { fixed: { x: 106, y: 0 } }
    const points = resolvePoints(ids, saved, 202, 192)
    expect(points).toEqual({
      fixed: { x: 106, y: 0 }, new: { x: 106, y: 96 },
      another: { x: 10, y: 0 }, last: { x: 10, y: 96 }, overflow: { x: 106, y: 192 },
    })
    expect(resolvePoints(ids, {}, 202, 192)).toEqual(arrangeFromRight(ids,202,192))
  })

  it('does not overwrite an off-screen position or steal an occupied cell after resizing', () => {
    const saved = { outside: {x: 864, y: 0}, fixed: {x: 96, y: 0}, duplicate: {x: 96, y: 0}, free: {x: 0, y: 96} }
    const ids = Object.keys(saved)
    const narrow = resolvePoints(ids, saved, 192, 192)
    expect(narrow.fixed).toEqual(saved.fixed)
    expect(narrow.free).toEqual(saved.free)
    expect(new Set(Object.values(narrow).map(point => JSON.stringify(point))).size).toBe(ids.length)
    expect(resolvePoints(ids, saved, 960, 768).outside).toEqual({x:864,y:0})
  })
})
