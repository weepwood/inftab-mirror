import { computed, type Ref } from 'vue'
import type { Preferences } from '../types'

// Widgets, Spaces and the clock no longer participate in Launchpad geometry.
export function useHomeLayout(preferences: Readonly<Ref<Preferences>>, columns: Readonly<Ref<number>>, viewport: Ref<{ height: number }>) {
  return computed(() => {
    const p = preferences.value
    const wallpaper = p.customWallpaper.trim() || p.wallpaper
    const height = viewport.value.height
    const top = Math.min(p.gridTopGap, height * .06)
    // Reserve the search field, indicators and Dock. Extreme settings scroll.
    const available = height - (height <= 480 ? 139 : 212) - top - (p.showNames ? 24 : 0) * p.rows
    const gap = Math.min(p.gridGapY, Math.max(4, (available - p.rows * 48) / Math.max(1, p.rows - 1)))
    return {
      backgroundImage: wallpaper.startsWith('linear-gradient') ? wallpaper : `url("${wallpaper.replaceAll('"', '%22')}")`,
      '--page-shade': String(p.shade),
      '--grid-columns': String(columns.value),
      '--shortcut-size': p.iconSize + 'px',
      '--shortcut-radius': p.iconRadius + 'px',
      '--search-width': p.searchWidth + 'px',
      '--search-height': p.searchHeight + 'px',
      '--grid-top-gap': top + 'px',
      '--shortcut-gap-x': p.gridGapX + 'px',
      '--shortcut-gap-y': gap + 'px',
      '--fit-icon-size': Math.max(32, Math.min(p.iconSize, (available - (p.rows - 1) * gap) / p.rows)) + 'px',
      '--hover-glow-strength': String(p.hoverGlow / 100),
    }
  })
}
