import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { readBoxes, findBoxPath, parseInitSegment, hasMoov } from '../src/main/core/fmp4'

const INIT = '/tmp/prev8.mp4'

test('box walker returns top-level boxes for a real fMP4 init', { skip: !existsSync(INIT) && 'no fixture' }, () => {
  const buf = readFileSync(INIT)
  const boxes = readBoxes(buf)
  assert.ok(boxes.length > 0)
  assert.equal(boxes[0].type, 'ftyp')
  assert.ok(boxes.some(b => b.type === 'moov'))
})

test('findBoxPath resolves a nested path', { skip: !existsSync(INIT) && 'no fixture' }, () => {
  const buf = readFileSync(INIT)
  const trak = findBoxPath(buf, ['moov', 'trak'])
  assert.ok(trak)
  assert.equal(trak!.type, 'trak')
  assert.equal(findBoxPath(buf, ['moov', 'nope']), null)
})

test('init segment yields a MediaSource mime Chromium accepts', { skip: !existsSync(INIT) && 'no fixture' }, () => {
  const buf = readFileSync(INIT)
  const info = parseInitSegment(buf)
  assert.ok(info.mime, 'mime must be derivable, got ' + JSON.stringify(info))
  assert.match(info.mime!, /^video\/mp4; codecs="avc1\.[0-9A-F]{6}/)
  assert.equal(info.audioCodec, 'mp4a.40.2')
  assert.ok(info.width! > 0 && info.height! > 0)
  assert.ok(hasMoov(buf))
})

test('avc1 codec string is not the hardcoded baseline value', { skip: !existsSync(INIT) && 'no fixture' }, () => {
  const info = parseInitSegment(readFileSync(INIT))
  // x264 ultrafast emits Constrained Baseline 0x42C0xx. The point of parsing is
  // that the value comes from the stream, not a constant.
  assert.equal(info.videoCodec, 'avc1.42C01E')
})

test('a truncated buffer is rejected instead of throwing', () => {
  const junk = Buffer.from([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70])
  const boxes = readBoxes(junk)
  assert.equal(boxes.length, 1)
  assert.equal(findBoxPath(junk, ['moov']), null)
  assert.equal(parseInitSegment(junk).mime, null)
  assert.equal(hasMoov(junk), false)
})

test('a box claiming more bytes than exist does not run past the buffer', () => {
  const b = Buffer.alloc(16)
  b.writeUInt32BE(9999, 0)
  b.write('moov', 4, 'latin1')
  const boxes = readBoxes(b)
  assert.equal(boxes.length, 0)
})
