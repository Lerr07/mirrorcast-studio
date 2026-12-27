import test from 'node:test'
import assert from 'node:assert/strict'
import { withStyleBits, bi } from '../src/main/core/embedder'

const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000
const WS_CAPTION = 0x00c00000
const WS_VISIBLE = 0x10000000

test('bi() normalises every value koffi can return', () => {
  assert.equal(bi(5n), 5n)
  assert.equal(bi(5), 5n)
  assert.equal(bi(5.9), 5n)
  assert.equal(bi('42'), 42n)
  assert.equal(bi(null), 0n)
  assert.equal(bi(undefined), 0n)
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64LE(0x1234n)
  assert.equal(bi(buf), 0x1234n)
})

test('withStyleBits survives a Number coming back from the FFI layer', () => {
  // This is the real failure: koffi returned a Number, then `Number & BigInt` threw.
  const style = 0x86000000 as unknown as bigint
  const next = withStyleBits(style, [WS_POPUP, WS_CAPTION], [WS_CHILD, WS_VISIBLE])
  assert.equal(typeof next, 'bigint')
  assert.equal(next & BigInt(WS_CHILD), BigInt(WS_CHILD))
  assert.equal(next & BigInt(WS_POPUP), 0n)
})

test('withStyleBits accepts a bigint too', () => {
  const next = withStyleBits(0x86000000n, [WS_POPUP], [WS_CHILD])
  assert.equal(next & BigInt(WS_CHILD), BigInt(WS_CHILD))
})
