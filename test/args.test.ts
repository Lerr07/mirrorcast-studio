import test from 'node:test'
import assert from 'node:assert/strict'
import { buildScrcpyArgs, commandPreview } from '../src/main/core/scrcpyArgs'
import { defaultProfile } from '../src/main/config/defaults'
import { parseAdbDevices, classifyScrcpyError } from '../src/main/core/adbParse'
import { buildStreamPlan, maskKey, withKey, pickEncoder, parseFfmpegProgress, normalizeServer } from '../src/main/core/ffmpegArgs'
import { Backoff, isTerminalFailure } from '../src/main/core/backoff'
import { explainDevice } from '../src/main/core/permissionBroker'

const prof = () => defaultProfile()

test('scrcpy args map UI values to flags', () => {
  const p = prof()
  p.video.maxSize = 1280
  p.video.fps = 30
  p.video.bitrateMbps = 6
  p.video.codec = 'h265'
  p.audio.source = 'mic'
  p.behavior.turnScreenOff = true
  p.behavior.stayAwake = true
  const args = buildScrcpyArgs({ serial: 'ABC123', profile: p })
  assert.ok(args.includes('--max-size=1280'))
  assert.ok(args.includes('--max-fps=30'))
  assert.ok(args.includes('--video-bit-rate=6M'))
  assert.ok(args.includes('--video-codec=h265'))
  assert.ok(args.includes('--audio-source=mic'))
  assert.ok(args.includes('--turn-screen-off'))
  assert.ok(args.includes('--stay-awake'))
  assert.equal(args[args.indexOf('-s') + 1], 'ABC123')
})

test('native resolution emits no --max-size', () => {
  const p = prof(); p.video.maxSize = 0
  assert.ok(!buildScrcpyArgs({ profile: p }).some(a => a.startsWith('--max-size')))
})

test('audio none disables audio entirely', () => {
  const p = prof(); p.audio.source = 'none'
  const args = buildScrcpyArgs({ profile: p })
  assert.ok(args.includes('--no-audio'))
  assert.ok(!args.some(a => a.startsWith('--audio-codec')))
})

test('pipe mode records mkv to stdout and opens no window', () => {
  const p = prof()
  const args = buildScrcpyArgs({ profile: p, pipeToStdout: true })
  // The preview and the RTMP leg both read this container from stdin.
  assert.ok(args.includes('--record=-'))
  assert.ok(args.includes('--record-format=mkv'))
  assert.ok(args.includes('--no-window'))
  // FLV carries AAC only, so the phone must produce AAC for the copy path.
  assert.ok(args.includes('--audio-codec=aac'))
  // 2 s GOP is a hard requirement of YouTube/Twitch live ingest.
  assert.ok(args.some(a => a.includes('i-frame-interval') && a.endsWith('=2')))
  // With --no-window there is nobody to see a caption or always-on-top.
  assert.ok(!args.includes('--always-on-top'))
})

test('controlWindow brings the scrcpy window back for touch input', () => {
  const p = prof()
  p.behavior.controlWindow = true
  const args = buildScrcpyArgs({ profile: p, pipeToStdout: true })
  assert.ok(!args.includes('--no-window'), 'control window needs scrcpy to open its window')
  assert.ok(args.some(a => a.startsWith('--window-title=')))
  // The pipe is still what feeds preview/stream.
  assert.ok(args.includes('--record=-'))
})

test('v4l2 sink still works for the legacy Linux path', () => {
  const p = prof()
  p.behavior.v4l2Sink = '/dev/video10'
  const args = buildScrcpyArgs({ profile: p })
  assert.ok(args.includes('--v4l2-sink=/dev/video10'))
})

test('record adds path and format', () => {
  const p = prof()
  p.record = { enabled: true, path: '/tmp/a.mkv', format: 'mkv' }
  const args = buildScrcpyArgs({ profile: p })
  assert.ok(args.includes('--record=/tmp/a.mkv'))
  assert.ok(args.includes('--record-format=mkv'))
})

test('command preview quotes paths with spaces', () => {
  assert.equal(commandPreview('scrcpy', ['--record=/a b/c.mkv']), 'scrcpy "--record=/a b/c.mkv"')
})

test('adb devices parsing covers ready/unauthorized/offline/wireless', () => {
  const out = [
    'List of devices attached',
    'ABC123 device product:rubens model:Redmi_Note_12 transport_id:1',
    'DEF456 unauthorized transport_id:2',
    'GHI789 offline transport_id:3',
    '192.168.1.50:5555 device product:x model:Pixel_7 transport_id:4',
    ''
  ].join('\n')
  const d = parseAdbDevices(out)
  assert.equal(d.length, 4)
  assert.equal(d[0].state, 'ready')
  assert.equal(d[0].model, 'Redmi Note 12')
  assert.equal(d[0].mode, 'usb')
  assert.equal(d[1].state, 'unauthorized')
  assert.equal(d[2].state, 'offline')
  assert.equal(d[3].mode, 'wireless')
})

test('adb no permissions line is unauthorized with udev reason', () => {
  const d = parseAdbDevices('List of devices attached\nABC no permissions (user in plugdev group);\n')
  assert.equal(d[0].state, 'unauthorized')
  assert.match(d[0].reason!, /udev|plugdev/)
})

test('scrcpy stderr classification', () => {
  assert.equal(classifyScrcpyError('ERROR: Could not find ADB device'), 'absent')
  assert.equal(classifyScrcpyError('adb: device unauthorized'), 'unauthorized')
})

test('permission explain picks the right gate', () => {
  assert.equal(explainDevice(undefined).gate, 'usb-debugging')
  assert.equal(explainDevice({ serial: 'a', mode: 'usb', state: 'unauthorized', lastSeen: 1 }).gate, 'rsa-dialog')
  assert.equal(explainDevice({ serial: 'a', mode: 'usb', state: 'ready', lastSeen: 1 }).gate, 'none')
})

test('encoder preference order', () => {
  assert.equal(pickEncoder(['libx264', 'h264_qsv']).video, 'h264_qsv')
  assert.equal(pickEncoder(['h264_nvenc', 'h264_qsv']).video, 'h264_nvenc')
  assert.equal(pickEncoder(['libx264']).video, 'libx264')
})

test('stream plan produces rtmp url with key placeholder and codec args', () => {
  const s = { platform: 'youtube' as const, server: 'rtmp://a.rtmp.youtube.com/live2', secretRef: null,
    videoBitrateMbps: 8, preset: 'veryfast' as const, audioBitrateKbps: 160 }
  const plan = buildStreamPlan({ driver: 'v4l2', device: '/dev/video10' }, s, 'libx264', { server: s.server, hasAudio: false, fps: 60 })
  const joined = plan.args.join(' ')
  assert.match(joined, /-thread_queue_size 1024 -f v4l2 -i \/dev\/video10/)
  assert.match(joined, /-c:v libx264/)
  assert.match(joined, /-f flv .*rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/\$\{KEY\}/)
  const withK = withKey(plan.args, 'abcd-1234')
  assert.ok(withK.join(' ').includes('abcd-1234'))
  assert.ok(!maskKey(withK).join(' ').includes('abcd-1234'))
})

test('pipe input reads matroska from stdin and never uses the nobuffer flag', () => {
  const s = { platform: 'youtube' as const, server: 'rtmp://a.rtmp.youtube.com/live2', secretRef: null,
    videoBitrateMbps: 8, preset: 'veryfast' as const, audioBitrateKbps: 160 }
  const plan = buildStreamPlan({ driver: 'pipe' }, s, 'libx264', { server: s.server, hasAudio: true, fps: 30 })
  const joined = plan.args.join(' ')
  assert.match(joined, /-f matroska -i pipe:0/)
  // +nobuffer silently discards every frame on a matroska pipe (measured);
  // it must never come back.
  assert.ok(!joined.includes('nobuffer'), 'nobuffer drops all frames on a pipe input')
  assert.match(joined, /-c:a aac/)
})

test('empty server is rejected instead of becoming a local file path', () => {
  // The regression that caused endless reconnects: server '' made the URL
  // "/<streamkey>", which ffmpeg wrote to disk as a file and then exited.
  assert.throws(() => normalizeServer('custom', ''), /Endpoint RTMP belum diisi/)
  assert.throws(() => normalizeServer('custom', '   '), /Endpoint RTMP belum diisi/)
})

test('normalizeServer fills the preset and strips trailing slashes', () => {
  assert.equal(normalizeServer('youtube', ''), 'rtmp://a.rtmp.youtube.com/live2')
  assert.equal(normalizeServer('youtube', undefined), 'rtmp://a.rtmp.youtube.com/live2')
  assert.equal(normalizeServer('custom', 'rtmp://example.com/live/'), 'rtmp://example.com/live')
  assert.equal(normalizeServer('custom', 'example.com/live2'), 'rtmp://example.com/live2')
  assert.equal(normalizeServer('facebook', 'rtmps://live-api-s.facebook.com:443/rtmp'),
    'rtmps://live-api-s.facebook.com:443/rtmp')
})

test('normalizeServer rejects schemes ffmpeg would treat as a filename', () => {
  assert.throws(() => normalizeServer('custom', 'https://example.com/live'), /bukan RTMP/i)
  assert.throws(() => normalizeServer('custom', 'rtmp://'), /host yang valid/i)
})

test('dshow plan includes audio codec only when audio device present', () => {
  const s = { platform: 'twitch' as const, server: 'rtmp://live.twitch.tv/app', secretRef: null,
    videoBitrateMbps: 6, preset: 'veryfast' as const, audioBitrateKbps: 128 }
  const a = buildStreamPlan({ driver: 'dshow', device: 'OBS Virtual Camera' }, s, 'h264_nvenc', { server: s.server, hasAudio: false })
  assert.ok(a.args.join(' ').includes('-an'))
  const b = buildStreamPlan({ driver: 'dshow', device: 'OBS Virtual Camera', audioDevice: 'Stereo Mix' }, s, 'h264_nvenc', { server: s.server, hasAudio: false })
  assert.ok(b.args.join(' ').includes('-c:a aac'))
})

test('ffmpeg progress parsing', () => {
  const p = parseFfmpegProgress('frame=  120 fps= 60 q=28.0 size=  512kB time=00:00:02.00 bitrate=2097.2kbits/s speed=1x')
  assert.equal(p?.frame, '120')
  assert.equal(p?.fps, '60')
})

test('backoff doubles and caps', () => {
  const b = new Backoff(1000, 8000)
  assert.deepEqual([b.next(), b.next(), b.next(), b.next(), b.next()], [1000, 2000, 4000, 8000, 8000])
  b.reset(); assert.equal(b.next(), 1000)
})

test('terminal failures stop the reconnect loop', () => {
  assert.equal(isTerminalFailure('RTMP_Connect0, failed to connect socket'), false)
  assert.equal(isTerminalFailure('Server error: Invalid stream key'), true)
  assert.equal(isTerminalFailure('HTTP error 403 Forbidden'), true)
})

test('a dropped server is reconnectable, not terminal', () => {
  // Real ffmpeg output when the RTMP server goes away mid-stream. Every one of
  // these must fall through to the backoff loop.
  const lines = [
    'Error opening output rtmp://127.0.0.1:19356/live2/KEY: Connection refused',
    'Error opening output file rtmp://127.0.0.1:19356/live2/KEY.',
    'Error opening output files: Connection refused',
    '[tcp @ 0x1] Connection to tcp://127.0.0.1:19356?tcp_nodelay=0 failed: Connection refused',
    'RTMP_Write err -1: Broken pipe',
    'Error writing trailer: Connection reset by peer'
  ].join('\n')
  assert.equal(isTerminalFailure(lines), false, 'a network blip must be retried')
})

test('a rejected key is still terminal even when the socket is fine', () => {
  const lines = [
    '[rtmp @ 0x1] Server error: Invalid stream key',
    'Error opening output rtmp://a.rtmp.youtube.com/live2/KEY: Input/output error'
  ].join('\n')
  assert.equal(isTerminalFailure(lines), true)
})

test('backoff stops after its attempt limit instead of looping forever', () => {
  const b = new Backoff(1000, 30000, 3)
  assert.equal(b.exhausted(), false)
  b.next(); b.next(); b.next()
  assert.equal(b.exhausted(), true)
})
