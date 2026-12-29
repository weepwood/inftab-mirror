// Shared by launcher, workspace, Finder and Dock menus. Native form selects keep their
// own platform keyboard behavior; these helpers are only for ARIA action menus.
export function menuItems(menu: HTMLElement) {
  return [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
}

// Fixed grids can supply their column count. The Dock measures its responsive grid.
export function navigateMenu(event: KeyboardEvent, grid?: HTMLElement | number) {
  const key = event.key
  const horizontal = grid && (key === 'ArrowLeft' || key === 'ArrowRight')
  if (!horizontal && !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return
  const items = menuItems(event.currentTarget as HTMLElement)
  if (!items.length) return
  event.preventDefault()
  event.stopPropagation()
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  let step = 1
  if (grid && !horizontal) {
    if (typeof grid === 'number') step = grid
    else if (grid.contains(document.activeElement)) step = getComputedStyle(grid).gridTemplateColumns.split(' ').length
  }
  const target = current + (key === 'ArrowUp' || key === 'ArrowLeft' ? -step : step)
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
    : grid ? Math.max(0, Math.min(target, items.length - 1)) : (target + items.length) % items.length
  items[next]?.focus()
}

export function closeMenuOnFocusout(event: FocusEvent, close: () => void) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) close()
}
