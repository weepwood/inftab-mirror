export interface Point { x: number; y: number }
export interface DesktopLayout { version: 1; snap: boolean; positions: Record<string, Point> }
export const cell = 96
// Compact screens use the visible launcher order, independent of free-form coordinates.
export function projectGrid(ids: string[], width: number): Record<string, Point> {
  const columns = Math.max(1, Math.floor(width / cell))
  const pitch = width / columns
  return Object.fromEntries(ids.map((id, i) => [id, {
    x: Math.max(0, Math.round((i % columns + .5) * pitch - cell / 2)),
    y: Math.floor(i / columns) * cell,
  }]))
}
export const freshLayout = (): DesktopLayout => ({ version: 1, snap: true, positions: Object.create(null) })
export function normalizeLayout(value: unknown): DesktopLayout {
  const result = freshLayout()
  if (!value || typeof value !== 'object') return result
  const raw = value as Partial<DesktopLayout>
  if (raw.version !== 1) return result
  result.snap = raw.snap !== false
  for (const [id, point] of Object.entries(raw.positions ?? {}).slice(0, 2000)) {
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y) && id.length <= 256)
      result.positions[id] = { x: Math.max(0, Math.min(100000, point.x)), y: Math.max(0, Math.min(100000, point.y)) }
  }
  return result
}
export function fitPoint(point: Point, width: number, height: number, snap = false): Point {
  const fit = (v: number, size: number) => Math.max(0, Math.min(Math.max(0, size-cell), snap ? Math.min(Math.floor(Math.max(0,size-cell)/cell)*cell, Math.round(v/cell)*cell) : v))
  return { x: fit(point.x,width), y: fit(point.y,height) }
}
// The first screen fills down and then left. Further screens extend vertically.
function rightSlot(width: number, height: number) {
  const rows = Math.max(1, Math.floor(height / cell))
  const capacity = rows * Math.max(1, Math.floor(width / cell))
  return (index: number): Point => ({
    x: Math.max(0, width - (1 + Math.floor(index % capacity / rows)) * cell),
    y: (Math.floor(index / capacity) * rows + index % rows) * cell,
  })
}

// Resolve visible collisions without altering the canonical coordinates.
export function resolvePoints(ids: string[], saved: Record<string, Point>, width: number, height: number): Record<string, Point> {
  const result: Record<string, Point> = Object.create(null)
  const occupied = new Map<string,Point[]>()
  const slot = rightSlot(width, height)
  const key = (x: number, y: number) => x + ':' + y
  function cells(p: Point) {
    const keys: string[] = []
    for (let y=Math.floor(p.y/cell); y<=Math.ceil((p.y+cell)/cell)-1; y++)
      for (let x=Math.floor(p.x/cell); x<=Math.ceil((p.x+cell)/cell)-1; x++) keys.push(key(x,y))
    return keys
  }
  const overlaps=(p:Point)=>cells(p).some(k=>occupied.get(k)?.some(q=>Math.abs(p.x-q.x)<cell&&Math.abs(p.y-q.y)<cell))
  let cursor=0
  function reserve(id: string, p: Point) {
    result[id]=p
    for(const k of cells(p)){const bucket=occupied.get(k);if(bucket)bucket.push(p);else occupied.set(k,[p])}
  }
  // A clamped or colliding entry must never displace a later valid position.
  for (const id of ids) {
    const p = Object.hasOwn(saved, id) && saved[id]
    if (p && p.x + cell <= width && !overlaps(p)) reserve(id, p)
  }
  for (const id of ids) {
    if (result[id]) continue
    let p: Point
    do { p = slot(cursor++) } while (overlaps(p))
    reserve(id, p)
  }
  return result
}

/** Translate a selected group without distorting relative positions at viewport edges. */
export function translateGroup(points: Record<string, Point>, delta: Point, width: number, height: number, snap = false): Record<string, Point> {
  const entries = Object.entries(points)
  const result: Record<string, Point> = Object.create(null)
  if (!entries.length) return result
  const values = entries.map(([, point]) => point)
  function axis(key: 'x' | 'y', size: number) {
    const lo = -Math.min(...values.map(p => p[key]))
    const hi = Math.max(lo, size - cell - Math.max(...values.map(p => p[key])))
    const requested = delta[key]
    if (snap) {
      const lower = Math.ceil(lo / cell) * cell
      const upper = Math.floor(hi / cell) * cell
      if (lower <= upper) return Math.max(lower, Math.min(upper, Math.round(requested / cell) * cell))
    }
    return Math.max(lo, Math.min(hi, requested))
  }
  const dx = axis('x', width), dy = axis('y', height)
  for (const [id, point] of entries) result[id] = { x: point.x + dx, y: point.y + dy }
  return result
}

/** Explicit arrange operation: columns fill downwards, from the right edge.
 * Overflow remains accessible below the first screen; never discards an ID. */
export function arrangeFromRight(ids:string[],width:number,height:number):Record<string,Point>{
  const slot = rightSlot(width, height)
  return Object.fromEntries(ids.map((id, i) => [id, slot(i)]))
}

/** Only an explicit menu action commits positions. Keep hidden entries and
 * use the original launcher order to break ties between identical titles. */
export function arrangeDesktop(layout: DesktopLayout, visible: readonly { id: string; title: string }[], width: number, height: number, byName: boolean): DesktopLayout {
  const items = byName ? [...visible].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')) : visible
  const positions = arrangeFromRight(items.map(item => item.id), width, height)
  return { ...layout, positions: { ...layout.positions, ...positions } }
}
