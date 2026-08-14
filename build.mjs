/**
 * Build script for dsh-file-upload.
 *
 * Host half: lib/index.js — copied verbatim from src/index.js (ESM).
 * Client half: lib/client.js — src/client/index.js wrapped in the
 * `window.__ModuleLoader__.load({ id, factory })` protocol consumed by the
 * web shell. Platform modules (react, cordis, …) resolve through the frozen
 * module table at runtime, so the bundle carries only plugin-owned code.
 *
 * Usage: node build.mjs [--watch]
 */

import { readFileSync, writeFileSync, mkdirSync, watchFile, unwatchFile } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ID = 'dsh-file-upload'

function build() {
  mkdirSync(join(ROOT, 'lib'), { recursive: true })

  // 1) Host half: verbatim ESM copy.
  const hostSource = readFileSync(join(ROOT, 'src', 'index.js'), 'utf8')
  writeFileSync(join(ROOT, 'lib', 'index.js'), hostSource)

  // 2) Client half: wrap in the ModuleLoader protocol.
  const clientSource = readFileSync(join(ROOT, 'src', 'client', 'index.js'), 'utf8')
  const clientBundle = `window.__ModuleLoader__.load({
\tid: ${JSON.stringify(PLUGIN_ID)},
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
${clientSource.split('\n').map((line) => `\t\t${line}`).join('\n')}
\t\treturn module.exports;
\t}
});
`
  writeFileSync(join(ROOT, 'lib', 'client.js'), clientBundle)

  console.log('[dsh-file-upload] built lib/index.js + lib/client.js')
}

build()

if (process.argv.includes('--watch')) {
  const watch = (path) => watchFile(path, { interval: 300 }, () => {
    console.log(`[dsh-file-upload] ${path} changed, rebuilding…`)
    try {
      build()
    } catch (error) {
      console.error('[dsh-file-upload] build failed:', error)
    }
  })
  watch(join(ROOT, 'src', 'index.js'))
  watch(join(ROOT, 'src', 'client', 'index.js'))
  console.log('[dsh-file-upload] watching src/ for changes (Ctrl+C to stop)')
  process.on('SIGINT', () => {
    unwatchFile(join(ROOT, 'src', 'index.js'))
    unwatchFile(join(ROOT, 'src', 'client', 'index.js'))
    process.exit(0)
  })
}
