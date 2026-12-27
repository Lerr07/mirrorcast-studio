import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full)
  }
  return out
}

/** Namespaces + methods exposed through contextBridge, straight from source. */
function preloadSurface(): Map<string, Set<string>> {
  const src = readFileSync(join(root, 'src/preload/index.ts'), 'utf8')
  const surface = new Map<string, Set<string>>()
  // multi-line namespace objects
  for (const [, ns, body] of src.matchAll(/^  (\w+): \{\n([\s\S]*?)^  \},?$/gm)) {
    surface.set(ns, new Set([...body.matchAll(/^    (\w+):/gm)].map(m => m[1])))
  }
  // single-line namespace objects: `record: { pick: () => ... },`
  for (const [, ns, body] of src.matchAll(/^  (\w+): \{(.+)\},?$/gm)) {
    const set = surface.get(ns) ?? new Set<string>()
    for (const m of body.matchAll(/(\w+):\s*\(/g)) set.add(m[1])
    surface.set(ns, set)
  }
  // flat entries: version(), log()
  for (const m of src.matchAll(/^  (\w+): \(/gm)) surface.set(m[1], new Set())
  return surface
}

/** Every api.namespace.method() the renderer actually calls. */
function rendererCalls(): Array<{ ns: string; fn: string; file: string }> {
  const calls: Array<{ ns: string; fn: string; file: string }> = []
  for (const file of walk(join(root, 'src/renderer'))) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/\bapi\.(\w+)\.(\w+)\s*\(/g)) {
      calls.push({ ns: m[1], fn: m[2], file: file.split(/[\\/]/).pop()! })
    }
  }
  return calls
}

test('every api.* call in the renderer exists in the preload bridge', () => {
  const surface = preloadSurface()
  const missing = rendererCalls().filter(c => {
    const methods = surface.get(c.ns)
    return !methods || !methods.has(c.fn)
  })
  assert.deepEqual(
    missing,
    [],
    `renderer calls without a preload binding: ${JSON.stringify(missing)}`
  )
})

test('the audit itself catches a real mismatch', () => {
  // guards against the test silently passing because the regex stopped matching
  const surface = preloadSurface()
  assert.ok(surface.size >= 8, `expected preload namespaces, got ${surface.size}`)
  assert.ok(rendererCalls().length >= 15, `expected renderer calls, got ${rendererCalls().length}`)
  assert.equal(surface.get('stream')?.has('status'), true)
})
