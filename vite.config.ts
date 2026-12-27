import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  base: './',
  plugins: [vue(), {
    name: 'swiper-budget-isolation',
    apply: 'build',
    generateBundle(_, bundle) {
      const vendor = Object.values(bundle).filter(chunk => chunk.type === 'chunk' && chunk.name === 'swiper-vendor')
      if (vendor.length !== 1 || vendor[0]?.type !== 'chunk') throw new Error('Expected one isolated Swiper vendor chunk')
      const isSwiper = (id: string) => id.replaceAll('\\', '/').includes('/node_modules/swiper/')
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const [id, module] of Object.entries(chunk.modules)) {
          if (!module.renderedLength) continue
          if (isSwiper(id) !== (chunk.name === 'swiper-vendor')) throw new Error('Swiper budget isolation violated: ' + id + ' in ' + chunk.name)
        }
      }
    },
  }],
  server: { allowedHosts: ['.e2b.app'] },
  preview: { allowedHosts: ['.e2b.app'] },
  resolve: {
    alias: {
      // Keep the existing named icon imports while replacing the lazy-only
      // Lucide runtime with the small, path-compatible local renderer.
      '@lucide/vue': fileURLToPath(new URL('./src/components/lucideIcons.ts', import.meta.url)),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep the static startup graph together: tiny shared chunks otherwise
          // add request and gzip overhead. Dynamic panels/widgets stay lazy.
          groups: [
            { name: 'startup', tags: ['$initial'], priority: 20 },
            // Only Swiper-owned modules qualify for the separate gzip allowance.
            { name: 'swiper-vendor', test: /\/node_modules\/swiper\//, priority: 30, includeDependenciesRecursively: false },
            // Coalesce only non-startup Lucide modules and their small renderer
            // runtime: a dozen tiny icon files otherwise repeat request/gzip
            // overhead. Never pull tools into home.
            {
              name: 'shared-icons',
              test: /(?:\/node_modules\/@lucide\/vue\/dist\/esm\/(?:icons\/|createLucideIcon\.mjs$|Icon\.mjs$|context\.mjs$|shared\/)|\/src\/components\/lucideIcons\.ts$)/,
              priority: 10,
              includeDependenciesRecursively: false,
            },
            // Both desktop shell views mount together, but never on classic home.
            { name: 'desktop-shell', test: /\/src\/desktop\/(?:DesktopShell|DesktopMenus)\.vue/, includeDependenciesRecursively: false },
            { name: 'desktop-transactions', test: /\/src\/desktop\/(?:desktopOperations|transactionIntent)\.ts/, includeDependenciesRecursively: false },
            // The daily IndexedDB check runs on classic home without opening settings.
            { name: 'backup-history', test: /\/src\/data\/backupHistory\.ts$/, includeDependenciesRecursively: false },
            // Keep the parser and its small validation/merge helpers in one lazy request.
            { name: 'workspace-recovery', test: /\/src\/(?:data\/(?:backup|mergeById|themeEditorData)|composables\/workspaceBackup)\.ts$/, includeDependenciesRecursively: false },
            // Related opt-in widgets share templates and imports, but never pull
            // a panel or a permission request into the startup graph.
            {
              name: 'local-widgets',
              test: /\/src\/components\/(?:Todo|Habits|Notes|Countdown|Calendar|FocusTimer)SummaryWidget\.vue/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'browser-widgets',
              test: /\/src\/components\/(?:Bookmarks|History|TopSites)SummaryWidget\.vue/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'browser-tools',
              test: /\/src\/components\/(?:BookmarksPanel|HistoryPanel|BrowserTabImport)\.vue/,
              includeDependenciesRecursively: false,
            },
            // Coalesce the optional launcher menu and Dock; neither is a startup dependency.
            { name: 'home-menus', test: /\/src\/components\/(?:HomeDock|ShortcutContextMenu)\.vue|\/src\/components\/menuNavigation\.ts/, includeDependenciesRecursively: false },
            // Optional extension adapters share runtime/permission guards without loading panels.
            { name: 'browser-data', test: /\/src\/data\/(?:browserApiShared|browserBookmarks|browserHistory|browserTabs|browserTabPermissions)\.ts/, includeDependenciesRecursively: false },
            // Related modal editors share validation/focus/form markup. Their
            // native shortcut shell can open before this optional chunk arrives.
            {
              name: 'local-editors',
              test: /\/src\/components\/(?:ShortcutEditor|FolderDialog|ConfirmDialog)\.vue/,
              includeDependenciesRecursively: false,
            },
            // Coalesce optional management forms, sharing template and validation
            // overhead without pulling them into the homepage startup graph.
            {
              name: 'settings-tools',
              test: /\/src\/components\/(?:RangeField|SettingsPanel|CustomThemeEditor|ConfigMigration|ShortcutManager|HomeLayoutEditor)\.vue|\/src\/data\/(?:shortcutBatch|downloadBackup|bookmarkHtml|configMigration|themeExchange|homeWidgetPresets|layoutEditor)\.ts/,
              includeDependenciesRecursively: false,
            },
            // Small offline tools share Vue/icon imports and repeated form markup.
            // Group them for gzip efficiency, but fetch none on the homepage.
            {
              name: 'local-tools',
              // Keep the calculator-only parser here too, avoiding a tiny
              // facade that imports back into the same tools chunk.
              test: /\/src\/(?:components\/(?:Todo|Notes|Countdown|Calendar|Calculator|FocusTimer|Habits)Panel\.vue|data\/calculator\.ts)/,
              // Shared icons are also used by homepage chunks. Capturing them
              // here would indirectly fetch every tool before a panel opens.
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
