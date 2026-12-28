import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

// Keep lazy scripts and their extracted styles under the same surface name.
const surfaceChunks = new Map([
  ['Launchpad', 'launchpad'],
  ['DesktopWindows', 'window-manager'],
  ['ToolWindow', 'tool-window'],
  ['Spotlight', 'spotlight'],
  // These helper paths recur in imports and preload lists.
  ['_plugin-vue_export-helper', 'vue-helper'],
  ['rolldown-runtime', 'runtime'],
])

// The app and its async wrappers use setup exclusively.
const features = { optionsAPI: false }
const lazyForms = /\/src\/(?:components\/\w+(?:Panel|Editor|Dialog)|shell\/Spotlight|desktop\/FinderWindow)\.vue$/

export default defineConfig(({ command }) => ({
  base: './',
  // Inline static template data in lazy forms and search views. Keep hoisting on
  // the desktop, window frames and widgets. The default plugin handles SFC subrequests.
  plugins: command === 'build' ? [
    vue({ features, exclude: lazyForms }),
    vue({ features, include: lazyForms, exclude: /\?vue\b/, template: { compilerOptions: { hoistStatic: false } } }),
  ] : [vue({ features })],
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
        chunkFileNames: chunk => 'assets/' + (surfaceChunks.get(chunk.name) ?? '[name]') + '-[hash].js',
        assetFileNames: ({ names: [name] }) => {
          const surface = name?.endsWith('.css') && surfaceChunks.get(name.slice(0, -4))
          return surface ? `assets/${surface}-[hash].css` : 'assets/[name]-[hash].[ext]'
        },
        codeSplitting: {
          // Keep the static startup graph together: tiny shared chunks otherwise
          // add request and gzip overhead. Dynamic panels/widgets stay lazy.
          groups: [
            { name: 'startup', tags: ['$initial'], priority: 20 },
            // Coalesce only non-startup Lucide modules and their small renderer
            // runtime: a dozen tiny icon files otherwise repeat request/gzip
            // overhead. Never pull tools into home.
            {
              name: 'shared-icons',
              test: /(?:\/node_modules\/@lucide\/vue\/dist\/esm\/(?:icons\/|createLucideIcon\.mjs$|Icon\.mjs$|context\.mjs$|shared\/)|\/src\/components\/(?:lucideIcons|launcherIcons)\.ts$)/,
              priority: 10,
              includeDependenciesRecursively: false,
            },
            // The menu bar includes its local popovers, independent of the grid and windows.
            { name: 'mac-shell', test: /\/src\/(?:desktop\/DesktopShell|shell\/(?:MenuBar|WindowMenu|NotificationCenter)|components\/HomeDock)\.vue|\/src\/components\/menuNavigation\.ts/, includeDependenciesRecursively: false },
            { name: 'desktop-transactions', test: /\/src\/(?:shell\/DesktopRecovery\.vue|desktop\/transactionIntent\.ts)/, includeDependenciesRecursively: false },
            // The daily IndexedDB check runs on the desktop without opening settings.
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
              test: /\/src\/(?:components\/(?:Bookmarks|History|TopSites)SummaryWidget\.vue|data\/bookmarkPreview\.ts|composables\/useOptionalBrowserResource\.ts)/,
              includeDependenciesRecursively: false,
            },
            // Weather stays opt-in. Only the mounted view runs requests or permission checks.
            {
              name: 'weather',
              test: /\/src\/(?:components\/Weather(?:SummaryWidget|Panel)\.vue|data\/weather(?:Permissions|Summary)\.ts)/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'browser-tools',
              test: /\/src\/components\/(?:BookmarksPanel|HistoryPanel|BrowserTabImport)\.vue/,
              includeDependenciesRecursively: false,
            },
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
              test: /\/src\/components\/(?:RangeField|SettingsPanel|BackupDialog|CustomThemeEditor|ConfigMigration|ShortcutManager|HomeLayoutEditor)\.vue|\/src\/data\/(?:shortcutBatch|downloadBackup|bookmarkHtml|configMigration|themeExchange|homeWidgetPresets|layoutEditor)\.ts/,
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
}))
