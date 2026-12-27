import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeProfile } from '../src/renderer/src/store'
import { defaultProfile } from '../src/main/config/defaults'

const base = defaultProfile()

test('missing sections fall back to defaults instead of undefined', () => {
  const merged = mergeProfile(base, { id: 'x', name: 'lama' })
  assert.equal(merged.video.fps, base.video.fps)
  assert.equal(merged.audio.source, base.audio.source)
  assert.equal(merged.behavior.stayAwake, base.behavior.stayAwake)
  assert.deepEqual(merged.record, base.record)
})

test('saved section overrides only the keys it has', () => {
  const merged = mergeProfile(base, { video: { fps: 30 } })
  assert.equal(merged.video.fps, 30)
  assert.equal(merged.video.maxSize, base.video.maxSize)
  assert.equal(merged.video.codec, base.video.codec)
})

test('junk values do not crash the merge', () => {
  const merged = mergeProfile(base, null)
  assert.equal(merged.video.fps, base.video.fps)
  const merged2 = mergeProfile(base, { video: 'nope' })
  assert.equal(merged2.video.fps, base.video.fps)
})

test('id and name survive when they are strings', () => {
  const merged = mergeProfile(base, { id: 'abc', name: 'Profil 720p' })
  assert.equal(merged.id, 'abc')
  assert.equal(merged.name, 'Profil 720p')
})
