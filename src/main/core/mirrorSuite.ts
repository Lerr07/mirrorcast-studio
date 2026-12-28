import { EventEmitter } from 'node:events'
import { spawnLines, type ManagedProcess } from './proc'
import { buildScrcpyArgs, commandPreview } from './scrcpyArgs'
import { classifyScrcpyError } from './adbParse'
import { buildStreamPlan, withKey, maskKey, normalizeServer, parseFfmpegProgress, type FfmpegInput } from './ffmpegArgs'
import { Backoff, isTerminalFailure, terminalHint } from './backoff'
import { parseInitSegment, hasMoov } from './fmp4'
import type { Profile, SessionStatus, StreamSettings } from '../../shared/types'

export type StreamState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'stopped'

export interface PreviewInit {
  mime: string
  width?: number
  height?: number
  initSegment: Buffer
}

export interface SuiteDeps {
  getScrcpyPath: () => string
  getFfmpegPath: () => string
  getEncoder: () => string
  onLog: (line: string, source: 'scrcpy' | 'ffmpeg' | 'app') => void
  onStatus: (s: SessionStatus) => void
  onPreviewInit: (init: PreviewInit) => void
  onPreviewData: (chunk: Buffer) => void
  onPreviewState: (s: 'off' | 'starting' | 'playing' | 'error', message?: string) => void
  onStreamState: (s: StreamState, extra?: { message?: string; reconnects?: number }) => void
  onProgress?: (p: Record<string, string>) => void
  sleep?: (ms: number) => Promise<void>
}

/**
 * One scrcpy process drives everything.
 *
 * scrcpy writes a single matroska stream to stdout (`--record=- --record-format=mkv`).
 * That byte stream feeds up to two ffmpeg children:
 *
 *   preview: stdin → fragmented MP4 on stdout → renderer MediaSource
 *   stream : stdin → FLV → RTMP upload
 *
 * Both children read the *same* mkv, so what you watch and what you broadcast
 * are the same frames. The previous design needed OBS Virtual Camera for the
 * RTMP leg — a second capture of a second window — which is why preview and
 * stream could disagree, and why "LIVE" needed OBS installed at all.
 *
 * The pipe is a single-use stream though: a consumer must be attached from byte
 * zero to get the mkv header. So going live restarts the pipeline (scrcpy is
 * cheap to re-attach and the phone keeps mirroring), rather than trying to tap
 * a pipe that already has its header behind it.
 */
export class MirrorSuite extends EventEmitter {
  private scrcpy: ManagedProcess | null = null
  private preview: ManagedProcess | null = null
  private stream: ManagedProcess | null = null

  private userStopped = false
  private session = 0
  private reconnects = 0
  private backoff = new Backoff(1000, 30000, 8)
  private recentStreamOutput = ''

  private status: SessionStatus = { scrcpy: 'idle', stream: 'idle', reconnects: 0 }
  private profile: Profile | null = null
  private serial: string | undefined

  private initBuf: Buffer = Buffer.alloc(0)
  private initSent = false
  private previewBytes = 0
  /**
   * Generation counter for preview bytes. A restart tears down the old ffmpeg,
   * but its stdout can still deliver buffered chunks afterwards; forwarding those
   * into the new MediaSource makes the renderer fail with APPEND_FAILED. Data is
   * only forwarded when the chunk belongs to the current generation.
   */
  private previewGen = 0

  /** live stream parameters, kept so a pipeline restart can resume streaming */
  private live: { settings: StreamSettings; key: string } | null = null

  constructor(private deps: SuiteDeps) {
    super()
    if (!deps.sleep) {
      // Make the default explicit; the reconnect loop awaits it.
      this.deps.sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
    }
  }

  getStatus(): SessionStatus { return { ...this.status } }
  get isRunning(): boolean { return this.scrcpy !== null }
  get previewByteCount(): number { return this.previewBytes }
  get isStreaming(): boolean { return this.live !== null }

  /** Start mirror + preview (and resume streaming if it was live). */
  start(profile: Profile, serial: string | undefined): { ok: boolean; message?: string } {
    this.profile = profile
    this.serial = serial
    this.userStopped = false
    this.reconnects = 0
    this.backoff.reset()
    return this.runPipeline()
  }

  /**
   * Rebuild the whole pipeline from byte 0.
   *
   * Called on start, on "go live", and on profile changes. scrcpy plus one
   * ffmpeg per leg is a couple hundred milliseconds of work; trying to splice
   * consumers onto a partially-consumed pipe instead is what produced a black
   * preview whenever the stream was started after the mirror.
   */
  private runPipeline(): { ok: boolean; message?: string } {
    if (!this.profile) return { ok: false, message: 'profil belum dipilih' }
    const profile = this.profile
    const id = ++this.session

    this.killAll()
    // NOTE: reconnects/backoff are reset only by an explicit start or goLive.
    // Resetting them here (on every rebuild) erased the exponential backoff and
    // the attempt cap, so a dead endpoint reconnected every second forever.
    this.previewGen++
    this.initBuf = Buffer.alloc(0)
    this.initSent = false
    this.previewBytes = 0
    this.deps.onPreviewState('starting')

    const args = buildScrcpyArgs({ serial: this.serial, profile, pipeToStdout: true })
    this.deps.onLog(commandPreview(this.deps.getScrcpyPath(), args), 'app')
    this.patch({ scrcpy: 'running', message: undefined, startedAt: Date.now() })

    this.scrcpy = spawnLines(this.deps.getScrcpyPath(), args, {
      onLine: (line, stream) => {
        this.deps.onLog(line, 'scrcpy')
        if (stream === 'err') this.checkKnownErrors(line)
      },
      onError: err => {
        const missing = /ENOENT/.test(err.message)
        this.patch({
          scrcpy: 'error',
          message: missing
            ? 'scrcpy.exe tidak ditemukan di folder instalasi. Pasang MirrorCast 0.3.0 atau lebih baru.'
            : `gagal menjalankan scrcpy: ${err.message}`
        })
        this.deps.onPreviewState('error', missing ? 'scrcpy tidak ditemukan' : err.message)
      },
      onExit: code => {
        // A superseded scrcpy (from a pipeline rebuild) must not touch the new
        // session's children — killing them here is what sent SIGTERM to a
        // brand-new streaming ffmpeg mid-handshake.
        if (id !== this.session) return
        this.scrcpy = null
        this.killChildren()
        if (this.userStopped) {
          this.patch({ scrcpy: 'stopped', scrcpyPid: undefined })
          return
        }
        this.patch({
          scrcpy: code === 0 ? 'stopped' : 'error',
          scrcpyPid: undefined,
          message: code === 0 ? undefined : `scrcpy keluar dengan kode ${code}. Lihat Logs.`
        })
        this.deps.onPreviewState('error', `scrcpy keluar (${code})`)
        this.emit('exit', code)
      }
    }, { stdout: 'pipe' })

    if (this.scrcpy.pid) this.patch({ scrcpyPid: this.scrcpy.pid })
    const mkv = this.scrcpy.stdout
    if (!mkv) {
      this.patch({ scrcpy: 'error', message: 'scrcpy tidak mengeluarkan stream video (stdout kosong).' })
      this.deps.onPreviewState('error', 'stdout scrcpy kosong')
      return { ok: false, message: 'scrcpy tidak mengeluarkan stream video.' }
    }
    mkv.on('error', err => this.deps.onLog(`[pipe] ${(err as Error).message}`, 'app'))

    this.startPreview(mkv, id)
    if (this.live) this.startStreamLeg(mkv, this.live.settings, this.live.key, profile, id)
    return { ok: true }
  }

  // ── preview leg ────────────────────────────────────────────────────────────

  private startPreview(mkv: NodeJS.ReadableStream, id: number): void {
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-fflags', '+genpts', '-f', 'matroska', '-i', 'pipe:0',
      '-map', '0:v:0',
      // No re-encode: the phone already produced h264. Re-encoding here would
      // add a whole frame of latency to the thing you are watching.
      '-c:v', 'copy',
      '-f', 'mp4',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof+separate_moof',
      '-flush_packets', '1',
      'pipe:1'
    ]
    const ff = spawnLines(this.deps.getFfmpegPath(), args, {
      onLine: (line, stream) => {
        if (stream === 'err' && line.trim()) this.deps.onLog(`[preview] ${line}`, 'ffmpeg')
      },
      onError: err => {
        this.deps.onLog(`[preview] ${err.message}`, 'ffmpeg')
        this.deps.onPreviewState('error', err.message)
      },
      onExit: code => {
        this.preview = null
        if (!this.userStopped && id === this.session && this.scrcpy) {
          this.deps.onLog(`[preview] ffmpeg keluar (${code})`, 'ffmpeg')
          this.deps.onPreviewState('error', `decoder preview keluar (${code})`)
        }
      }
    }, { stdout: 'pipe' })
    this.preview = ff

    // `child.stdin` is null when stdio[0] is 'ignore' — and `readable.pipe(null)`
    // throws inside the main process, which is what left the panel empty with
    // "Cannot read properties of null (reading 'on')".
    const stdin = ff.child.stdin
    if (!stdin) {
      this.deps.onPreviewState('error', 'stdin ffmpeg tidak tersedia')
      return
    }
    stdin.on('error', () => { /* ffmpeg closed first; its exit handler reports */ })
    mkv.pipe(stdin)

    const out = ff.stdout
    if (!out) return
    const gen = this.previewGen
    out.on('data', (chunk: Buffer) => {
      // Drop bytes from a decoder that belonged to an earlier pipeline.
      if (gen !== this.previewGen) return
      this.onPreviewChunk(chunk)
    })
    out.on('error', err => this.deps.onLog(`[preview] ${(err as Error).message}`, 'ffmpeg'))
  }

  /**
   * Split the fMP4 into "init segment" and "media", and only hand bytes to the
   * renderer once the renderer has a SourceBuffer for them.
   */
  private onPreviewChunk(chunk: Buffer): void {
    this.previewBytes += chunk.length
    if (this.initSent) {
      this.deps.onPreviewData(chunk)
      return
    }
    if (this.initBuf.length > 8 * 1024 * 1024) {
      this.deps.onPreviewState('error', 'init segment terlalu besar / tidak valid')
      return
    }
    this.initBuf = Buffer.concat([this.initBuf, chunk])
    if (!hasMoov(this.initBuf)) return

    const info = parseInitSegment(this.initBuf)
    if (!info.mime) {
      this.deps.onPreviewState('error', 'init segment tidak dikenali MediaSource')
      this.deps.onLog('[preview] moov ditemukan tapi codec tidak bisa dibaca', 'app')
      return
    }
    this.initSent = true
    // Everything buffered is the init segment plus the first fragments; the
    // renderer needs it verbatim and in order.
    const initSegment = this.initBuf
    this.initBuf = Buffer.alloc(0)
    this.deps.onPreviewInit({
      mime: info.mime,
      width: info.width,
      height: info.height,
      initSegment
    })
    this.deps.onPreviewState('playing')
  }

  // ── stream leg ─────────────────────────────────────────────────────────────

  /** Go live. Restarts the pipeline so this ffmpeg sees the mkv from byte 0. */
  goLive(settings: StreamSettings, key: string): { ok: boolean; message?: string } {
    let server: string
    try {
      server = normalizeServer(settings.platform, settings.server)
    } catch (err) {
      const msg = (err as Error).message
      this.deps.onStreamState('error', { message: msg })
      return { ok: false, message: msg }
    }
    if (!this.profile) return { ok: false, message: 'profil belum dipilih' }
    if (!key || !key.trim()) return { ok: false, message: 'Stream key kosong. Simpan dulu di tab Output.' }

    this.live = { settings: { ...settings, server }, key: key.trim() }
    this.userStopped = false
    this.deps.onStreamState('connecting', { message: `menyambung ke ${server}` })

    if (this.scrcpy) {
      // Rebuild so the streaming ffmpeg reads the container header.
      const r = this.runPipeline()
      if (!r.ok) this.live = null
      return r
    }
    return this.runPipeline()
  }

  private startStreamLeg(
    mkv: NodeJS.ReadableStream,
    settings: StreamSettings,
    key: string,
    profile: Profile,
    id: number
  ): void {
    if (this.stream) return
    const encoder = this.deps.getEncoder()
    // scrcpy is asked for AAC, so the audio track can be copied. Copying avoids
    // an unnecessary transcode and keeps A/V sync exact.
    const copyAudio = profile.audio.codec === 'aac' && profile.audio.source !== 'none'
    const input: FfmpegInput = { driver: 'pipe' }
    const plan = buildStreamPlan(input, settings, encoder, {
      server: settings.server,
      hasAudio: profile.audio.source !== 'none',
      fps: profile.video.fps,
      copyVideo: true,
      copyAudio
    })
    const args = withKey(plan.args, key)

    this.deps.onLog(`[ffmpeg] encoder=${encoder}(copy) sink=${settings.server} audio=${copyAudio ? 'copy' : 'aac'}`, 'ffmpeg')
    this.deps.onLog(`[ffmpeg] ${this.deps.getFfmpegPath()} ${maskKey(args).join(' ')}`, 'ffmpeg')
    this.deps.onStreamState('connecting', { message: `menyambung ke ${settings.server}`, reconnects: this.reconnects })

    let sawLive = false
    this.recentStreamOutput = ''

    const ff = spawnLines(this.deps.getFfmpegPath(), args, {
      onLine: (line, stream) => {
        this.deps.onLog(line, 'ffmpeg')
        this.recentStreamOutput = (this.recentStreamOutput + ' ' + line).slice(-8000)
        if (stream !== 'err') return
        // ffmpeg prints progress separated by a bare CR; proc.ts splits those,
        // so this fires per progress record instead of only at the next log line.
        if (/frame=\s*\d+/.test(line)) {
          if (!sawLive) {
            sawLive = true
            this.deps.onStreamState('live', { reconnects: this.reconnects })
          }
          const p = parseFfmpegProgress(line)
          if (p) this.deps.onProgress?.(p)
        }
      },
      onExit: async code => {
        this.stream = null
        if (this.userStopped || id !== this.session) {
          this.deps.onStreamState('stopped', { message: 'dihentikan user' })
          return
        }
        if (isTerminalFailure(this.recentStreamOutput)) {
          this.live = null
          this.deps.onStreamState('error', {
            message: terminalHint(this.recentStreamOutput),
            reconnects: this.reconnects
          })
          return
        }
        if (this.backoff.exhausted()) {
          this.live = null
          this.deps.onStreamState('error', {
            message: `Gagal menyambung setelah ${this.reconnects} percobaan. Cek jaringan / endpoint.`,
            reconnects: this.reconnects
          })
          return
        }
        this.reconnects++
        const delay = this.backoff.next()
        this.deps.onStreamState('reconnecting', {
          message: `terputus (ffmpeg ${code}), coba lagi dalam ${Math.round(delay / 1000)}s`,
          reconnects: this.reconnects
        })
        await (this.deps.sleep!(delay))
        if (this.userStopped || id !== this.session) return
        // A retry has to re-read the container from the start, and scrcpy's pipe
        // is already past its header — rebuild the pipeline instead of splicing.
        if (this.live) this.runPipeline()
      }
    }, { stdout: 'ignore' })
    this.stream = ff

    const feed = ff.child.stdin
    if (!feed) {
      this.deps.onStreamState('error', { message: 'stdin ffmpeg tidak tersedia' })
      return
    }
    feed.on('error', () => { /* ffmpeg exited first; its exit handler reports */ })
    mkv.pipe(feed)
  }

  stopStream(): void {
    this.live = null
    if (this.stream) {
      this.stream.stop()
      this.stream = null
    }
    this.deps.onStreamState('stopped', { message: 'stream dihentikan' })
    this.patch({ stream: 'stopped' })
    // Preview keeps running on the still-live scrcpy pipe.
    if (this.scrcpy && this.profile) {
      const mkv = this.scrcpy.stdout
      if (mkv && (!this.preview || this.preview.child.exitCode !== null)) this.startPreview(mkv, this.session)
    }
  }

  stop(): void {
    this.userStopped = true
    this.session++
    this.live = null
    this.killAll()
    this.patch({ scrcpy: 'stopped', stream: 'stopped', scrcpyPid: undefined, message: 'dihentikan user' })
    this.deps.onPreviewState('off')
    this.deps.onStreamState('stopped', { message: 'dihentikan user' })
  }

  private killAll(): void {
    this.killChildren()
    if (this.scrcpy) {
      this.scrcpy.stop()
      this.scrcpy = null
    }
  }

  private killChildren(): void {
    for (const p of [this.preview, this.stream]) if (p) p.stop()
    this.preview = null
    this.stream = null
  }

  private checkKnownErrors(line: string): void {
    const kind = classifyScrcpyError(line)
    if (kind === 'unauthorized') {
      this.patch({ message: 'HP belum mengizinkan USB debugging.' })
      this.emit('permission', 'unauthorized')
    } else if (kind === 'absent') {
      this.patch({ message: 'Device hilang dari adb.' })
      this.emit('permission', 'absent')
    } else if (kind === 'server-install') {
      this.patch({ message: 'Gagal install scrcpy-server ke HP.' })
    }
  }

  private patch(p: Partial<SessionStatus>): SessionStatus {
    this.status = { ...this.status, ...p }
    this.deps.onStatus({ ...this.status })
    return { ...this.status }
  }
}
