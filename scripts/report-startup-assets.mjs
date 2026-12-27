import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root, 'dist')
const index = join(dist, 'index.html')
if (!existsSync(index)) throw new Error('Missing dist/index.html. Run npm run build first.')

// check-bundle-size.mjs exports no helpers and runs the gate on import.
// Mirror its HTML matching, file groups, per-file gzip and limits here.
const html = readFileSync(index, 'utf8')
const references = (pattern) => [...html.matchAll(pattern)].map((match) => match[1])
const indexHtml = {
  entryScripts: references(/<script\b(?=[^>]*\btype="module")(?=[^>]*\bsrc="([^"]+)")[^>]*>/g),
  modulepreload: references(/<link\b(?=[^>]*\brel="modulepreload")(?=[^>]*\bhref="([^"]+)")[^>]*>/g),
  stylesheets: references(/<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="([^"]+)")[^>]*>/g),
}
const initial = new Set([...indexHtml.entryScripts, ...indexHtml.modulepreload]
  .map((asset) => resolve(dist, asset.replace(/^\.\//, ''))))
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((entry) => !entry.isDirectory())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort()
if (!initial.size || [...initial].some((path) => !files.includes(path))) {
  throw new Error('Unable to resolve the initial JavaScript assets from dist/index.html.')
}
const javascript = files.filter((path) => path.endsWith('.js'))
const css = files.filter((path) => path.endsWith('.css'))
const swiper = javascript.filter((path) => /^swiper-vendor-[\w-]+\.js$/.test(basename(path)))
if (swiper.length !== 1) throw new Error('Expected exactly one isolated Swiper vendor asset')
const nonSwiper = javascript.filter((path) => !swiper.includes(path))

const chunks = new Map()
for (const path of new Set([...javascript, ...css, ...initial])) {
  const content = readFileSync(path)
  chunks.set(path, {
    path: relative(dist, path).split(sep).join('/'),
    initial: initial.has(path),
    rawBytes: content.byteLength,
    gzipBytes: gzipSync(content).byteLength,
  })
}

function summarize(paths, budgetBytes) {
  let rawBytes = 0
  let gzipBytes = 0
  for (const path of paths) {
    const chunk = chunks.get(path)
    rawBytes += chunk.rawBytes
    gzipBytes += chunk.gzipBytes
  }
  return { rawBytes, gzipBytes, budgetBytes, remainingBytes: budgetBytes - gzipBytes }
}

const git = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
})
const report = {
  gitSha: !git.error && git.status === 0 ? git.stdout.trim() : null,
  nodeVersion: process.version,
  indexHtml,
  summary: {
    initial: summarize(initial, 60.5 * 1024),
    nonSwiper: summarize(nonSwiper, 200 * 1024),
    swiper: summarize(swiper, 30 * 1024),
    css: summarize(css, 64 * 1024),
  },
  chunks: [...chunks.values()],
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('Git HEAD:', report.gitSha ?? 'unavailable', ' Node:', report.nodeVersion)
  console.log('\ndist/index.html')
  for (const [name, paths] of Object.entries(indexHtml)) console.log(name, paths.join(', ') || '(none)')
  const column = (value) => String(value).padStart(11)
  console.log('\n' + 'Group'.padEnd(14), ...['Raw B', 'Gzip B', 'Budget B', 'Remaining B'].map(column))
  const labels = { initial: 'initial JS', nonSwiper: 'non-Swiper JS', swiper: 'Swiper JS', css: 'CSS' }
  for (const [name, size] of Object.entries(report.summary)) {
    console.log(labels[name].padEnd(14), ...[size.rawBytes, size.gzipBytes, size.budgetBytes, size.remainingBytes].map(column))
  }
  console.log('\n' + column('Raw B'), column('Gzip B'), ' Initial  Path in dist/')
  for (const chunk of report.chunks) {
    console.log(column(chunk.rawBytes), column(chunk.gzipBytes), (chunk.initial ? ' yes' : ' -').padEnd(9), chunk.path)
  }
}
