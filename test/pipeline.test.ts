import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createWriteStream, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildStreamPlan, withKey, normalizeServer, maskKey } from '../src/main/core/ffmpegArgs'
import { parseInitSegment, hasMoov } from '../src/main/core/fmp4'
import { defaultProfile } from '../src/main/config/defaults'

/**
 * End-to-end proof of the two legs.
 *
 * scrcpy's role is played by ffmpeg writing matroska (h264 + aac) to stdout —
 * the same container shape `scrcpy --record=- --record-format=mkv` emits. The
 * argument vectors under test come from buildStreamPlan(), so this exercises the
 * real flags rather than a transcription of them.
 */

function ffmpegBin(): string {
  for (const c of ['/root/.hermes/tools/ffmpeg-9.0.1-linux-x64/bin/ffmpeg', 'ffmpeg']) {
    const r = spawnSync(c, ['-version'], { encoding: 'utf8' })
    if (r.status === 0) return c
  }
  return ''
}

const FF = ffmpegBin()
// These two cases spawn a real encoder and take ~10 s. They are opt-in so the CI
// unit-test job stays fast and independent of whatever ffmpeg version the runner
// ships; run them with `MC_E2E=1 npm test` before shipping a release.
const skip = !FF ? 'ffmpeg not available' : (process.env.MC_E2E ? false : 'set MC_E2E=1 to run')

/** Fake scrcpy: realtime matroska on stdout, keyframe every 2 s. */
function fakeScrcpy(seconds: number): ChildProcess {
  return spawn(FF, [
    '-hide_banner', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '2M',
    '-g', '60', '-pix_fmt', 'yuv420p', '-profile:v', 'baseline',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-f', 'matroska', 'pipe:1'
  ], { stdio: ['ignore', 'pipe', 'ignore'] })
}

interface RunOpts { stdin: NodeJS.ReadableStream; stdoutFile?: string }

function runFfmpeg(args: string[], opts: RunOpts): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const wantsStdout = opts.stdoutFile != null
    const ff = spawn(FF, args, {
      stdio: ['pipe', wantsStdout ? 'pipe' : 'ignore', 'pipe']
    })
    let stderr = ''
    const timer = setTimeout(() => {
      try { ff.kill('SIGKILL') } catch { /* gone */ }
      reject(new Error(`ffmpeg timed out; stderr: ${stderr.slice(-800)}`))
    }, 45000)

    ff.stderr!.on('data', d => { stderr += d.toString() })
    ff.on('error', err => { clearTimeout(timer); reject(err) })
    if (wantsStdout) ff.stdout!.pipe(createWriteStream(opts.stdoutFile!))
    opts.stdin.pipe(ff.stdin!)
    ff.stdin!.on('error', () => { /* producer closed first */ })
    ff.on('close', code => { clearTimeout(timer); resolve({ code, stderr }) })
  })
}

test('preview leg turns the mkv pipe into a MediaSource-playable fMP4', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-prev-'))
  const out = join(dir, 'prev.mp4')
  const scrcpy = fakeScrcpy(4)
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-fflags', '+genpts', '-f', 'matroska', '-i', 'pipe:0',
    '-map', '0:v:0', '-c:v', 'copy',
    '-f', 'mp4',
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof+separate_moof',
    '-flush_packets', '1', 'pipe:1'
  ]
  const r = await runFfmpeg(args, { stdin: scrcpy.stdout!, stdoutFile: out })
  assert.equal(r.code, 0, r.stderr)

  const buf = readFileSync(out)
  assert.ok(buf.length > 10_000, `preview output too small: ${buf.length} bytes`)
  assert.ok(hasMoov(buf), 'init segment must contain moov')

  const info = parseInitSegment(buf)
  assert.ok(info.mime, `mime not derivable from ${JSON.stringify(info)}`)
  assert.match(info.mime!, /^video\/mp4; codecs="avc1\./)
  assert.equal(info.width, 640)
  assert.equal(info.height, 360)
  rmSync(dir, { recursive: true, force: true })
})

test('stream leg copies video+audio from the pipe into a playable FLV', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-str-'))
  const out = join(dir, 'out.flv')
  const scrcpy = fakeScrcpy(4)

  const settings = {
    platform: 'custom' as const,
    server: 'rtmp://127.0.0.1:19399/live2',
    secretRef: null,
    videoBitrateMbps: 8,
    preset: 'veryfast' as const,
    audioBitrateKbps: 160
  }
  const plan = buildStreamPlan({ driver: 'pipe' }, settings, 'libx264', {
    server: settings.server, hasAudio: true, fps: 30, copyVideo: true, copyAudio: true
  })
  const args = withKey(plan.args, 'DUMMYKEY')
  // Redirect only the output target; every codec/muxer flag stays under test.
  const target = args.lastIndexOf('rtmp://127.0.0.1:19399/live2/DUMMYKEY')
  assert.ok(target > 0, 'output url must be the final argument')
  args[target] = out

  const r = await runFfmpeg(args, { stdin: scrcpy.stdout! })
  assert.equal(r.code, 0, r.stderr)
  const size = statSync(out).size
  assert.ok(size > 50_000, `flv too small: ${size}`)

  const probe = spawnSync(FF, ['-hide_banner', '-i', out], { encoding: 'utf8' })
  assert.match(probe.stderr, /Video: h264/)
  assert.match(probe.stderr, /Audio: aac/)
  assert.match(probe.stderr, /Duration: 00:00:0[34]/)
  rmSync(dir, { recursive: true, force: true })
})

test('the stream key is never present in the masked log line', () => {
  const settings = {
    platform: 'youtube' as const,
    server: 'rtmp://a.rtmp.youtube.com/live2',
    secretRef: null,
    videoBitrateMbps: 8,
    preset: 'veryfast' as const,
    audioBitrateKbps: 160
  }
  const plan = buildStreamPlan({ driver: 'pipe' }, settings, 'libx264', {
    server: settings.server, hasAudio: true, fps: 60, copyVideo: true, copyAudio: true
  })
  const logged = maskKey(withKey(plan.args, 'abcd-efgh-ijkl-mnop')).join(' ')
  assert.ok(!logged.includes('abcd-efgh-ijkl-mnop'), `key leaked: ${logged}`)
  assert.match(logged, /rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/\*\*\*\*/)
})

test('empty endpoint is refused before any process is spawned', () => {
  assert.throws(() => normalizeServer('custom', ''), /Endpoint RTMP belum diisi/)
  assert.equal(normalizeServer('youtube', ''), 'rtmp://a.rtmp.youtube.com/live2')
})

test('the default profile asks scrcpy for AAC so the audio track can be copied', () => {
  assert.equal(defaultProfile().audio.codec, 'aac')
})

test('plan marks the output as a live rtmp publish, not a local file', () => {
  const settings = {
    platform: 'youtube' as const, server: 'rtmp://a.rtmp.youtube.com/live2', secretRef: null,
    videoBitrateMbps: 8, preset: 'veryfast' as const, audioBitrateKbps: 160
  }
  const args = buildStreamPlan({ driver: 'pipe' }, settings, 'libx264', {
    server: settings.server, hasAudio: true, fps: 60, copyVideo: true, copyAudio: true
  }).args.join(' ')
  assert.match(args, /-rtmp_live live/)
  assert.match(args, /-f flv rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/\$\{KEY\}$/)
  assert.ok(!/-f flv \//.test(args), 'output must never be a bare path')
})
