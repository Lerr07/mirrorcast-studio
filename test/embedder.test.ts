import test from 'node:test'
import assert from 'node:assert/strict'
import { withStyleBits, hwndFromBuffer } from '../src/main/core/embedder'

const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000
const WS_CAPTION = 0x00c00000
const WS_VISIBLE = 0x10000000

test('style maths stays in BigInt (the "Cannot mix BigInt and other types" bug)', () => {
  const original = BigInt(WS_POPUP | WS_CAPTION)
  const next = withStyleBits(original, [WS_POPUP, WS_CAPTION], [WS_CHILD, WS_VISIBLE])
  assert.equal(typeof next, 'bigint')
  assert.equal(next & BigInt(WS_CHILD), BigInt(WS_CHILD))
  assert.equal(next & BigInt(WS_POPUP), 0n)
  assert.equal(next & BigInt(WS_VISIBLE), BigInt(WS_VISIBLE))
})

test('detach restores the popup bits', () => {
  const child = BigInt(WS_CHILD | WS_VISIBLE)
  const freed = withStyleBits(child, [WS_CHILD], [WS_POPUP, WS_CAPTION])
  assert.equal(freed & BigInt(WS_CHILD), 0n)
  assert.equal(freed & BigInt(WS_POPUP), BigInt(WS_POPUP))
})

test('hwnd can be read from a 64-bit and a 32-bit buffer', () => {
  const b64 = Buffer.alloc(8)
  b64.writeBigUInt64LE(0x00000000000A1B2Cn)
  assert.equal(hwndFromBuffer(b64), 0xA1B2Cn)

  const b32 = Buffer.alloc(4)
  b32.writeUInt32LE(0x00a1b2c0)
  assert.equal(hwndFromBuffer(b32), 0xA1B2C0n)

  assert.equal(hwndFromBuffer(Buffer.alloc(0)), 0n)
})
