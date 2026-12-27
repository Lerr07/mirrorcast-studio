import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../src/main/core/diagnostics'

const sec = (title: string, ok: boolean | null, body = '') => ({ title, ok, body })

test('adb sees the phone -> says so, even if MTP name detection failed', () => {
  const s = summarize([
    sec('adb version', true),
    sec('adb devices -l', true, 'List of devices attached\nRRGYC08H32M\tdevice product:r13sxxx'),
    sec('Mode USB HP', null, '(tidak terdeteksi sebagai MTP/portable device)')
  ])
  assert.match(s, /authorized|terdeteksi/i)
  assert.doesNotMatch(s, /ADB Interface tidak muncul/)
})

test('phone visible but no ADB interface -> USB debugging off', () => {
  const s = summarize([
    sec('Perangkat Android terlihat Windows', true, 'SAMSUNG Mobile USB Composite Device'),
    sec('ADB Interface', false, '(tidak ada ADB Interface)')
  ])
  assert.match(s, /USB Debugging/i)
})

test('nothing visible at all -> cable/port', () => {
  const s = summarize([sec('Perangkat Android terlihat Windows', false)])
  assert.match(s, /tidak terlihat Windows/i)
})

test('broken driver wins over other hints', () => {
  const s = summarize([
    sec('Perangkat Android terlihat Windows', true),
    sec('Entri bermasalah (driver)', false, 'Error Device'),
    sec('ADB Interface', false)
  ])
  assert.match(s, /[Dd]river/)
})
