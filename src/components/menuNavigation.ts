// Shared by launcher, workspace and Dock menus. Native form selects keep their
// own platform keyboard behavior; these helpers are only for ARIA action menus.
export function navigateMenu(event: KeyboardEvent, grid?: HTMLElement) {
  const key = event.key
  const horizontal = grid && (key === 'ArrowLeft' || key === 'ArrowRight')
  if (!horizontal && !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return
  const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
  if (!items.length) return
  event.preventDefault()
  event.stopPropagation()
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  const step = grid && !horizontal && grid.contains(document.activeElement)
    ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1
  const target = current + (key === 'ArrowUp' || key === 'ArrowLeft' ? -step : step)
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
    : grid ? Math.max(0, Math.min(target, items.length - 1)) : (target + items.length) % items.length
  items[next]?.focus()
}

export function closeMenuOnFocusout(event: FocusEvent, close: () => void) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) close()
}
