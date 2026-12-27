import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnLines, run } from '../src/main/core/proc'

test('run() on a missing binary resolves instead of throwing', async () => {
  const res = await run('/definitely/not/here', ['--version'], 2000)
  assert.equal(res.code, -1)
  assert.ok(res.stderr.length > 0)
})

test('spawnLines() reports a missing binary through onError, not an uncaught throw', async () => {
  const events: string[] = []
  const proc = spawnLines('/definitely/not/here', [], {
    onLine: () => events.push('line'),
    onError: e => events.push(`error:${/ENOENT/.test(e.message) ? 'ENOENT' : 'other'}`),
    onExit: code => events.push(`exit:${code}`)
  })
  assert.ok(proc, 'spawnLines should still return a handle')
  await new Promise(r => setTimeout(r, 600))
  assert.ok(events.some(e => e === 'error:ENOENT'), `expected ENOENT, got ${JSON.stringify(events)}`)
  assert.ok(events.some(e => e.startsWith('exit:')))
})

test('spawnLines() streams a real command line by line', async () => {
  const lines: string[] = []
  await new Promise<void>(resolve => {
    spawnLines(process.execPath, ['-e', 'console.log("a");console.log("b")'], {
      onLine: l => lines.push(l),
      onExit: () => resolve()
    })
  })
  assert.deepEqual(lines, ['a', 'b'])
})
