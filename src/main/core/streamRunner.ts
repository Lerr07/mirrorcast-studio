import { EventEmitter } from 'node:events'
import { spawnLines, type ManagedProcess } from './proc'
import { buildStreamPlan, withKey, maskKey, pickEncoder, parseFfmpegProgress, type FfmpegInput } from './ffmpegArgs'
import { Backoff, isTerminalFailure } from './backoff'
import type { StreamSettings } from '../../shared/types'

export interface StreamDeps {
  getFfmpegPath: () => string
  getEncoder: () => string
  onLog: (line: string, source: 'ffmpeg') => void
  onState: (state: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'stopped', extra?: {
    message?: string; pid?: number; reconnects?: number
  }) => void
  onProgress?: (p: Record<string, string>) => void
  sleep?: (ms: number) => Promise<void>
}

export class StreamRunner extends EventEmitter {
  private proc: ManagedProcess | null = null
  private stoppedByUser = false
  private reconnects = 0
  private backoff = new Backoff(1000, 30000)
  private recentOutput = ''
  private sleep: (ms: number) => Promise<void>

  constructor(private deps: StreamDeps) {
    super()
    this.sleep = deps.sleep ?? ((ms: number) => new Promise(r => setTimeout(r, ms)))
  }

  get isLive(): boolean { return this.proc !== null }

  start(input: FfmpegInput, settings: StreamSettings, key: string, fps = 60): void {
    this.stoppedByUser = false
    this.reconnects = 0
    this.backoff.reset()
    void this.launch(input, settings, key, fps)
  }

  private async launch(input: FfmpegInput, settings: StreamSettings, key: string, fps: number): Promise<void> {
    const encoder = this.deps.getEncoder()
    const plan = buildStreamPlan(input, settings, encoder, fps)
    const args = withKey(plan.args, key)
    this.deps.onLog(`[ffmpeg] encoder=${encoder} sink=${settings.server}`, 'ffmpeg')
    this.deps.onLog(`[ffmpeg] ${this.deps.getFfmpegPath()} ${maskKey(args).join(' ')}`, 'ffmpeg')
    this.deps.onState('connecting', { message: `encoder ${encoder}`, reconnects: this.reconnects })

    let sawLive = false
    this.recentOutput = ''

    await new Promise<void>(resolve => {
      this.proc = spawnLines(this.deps.getFfmpegPath(), args, {
        onLine: (line, stream) => {
          this.deps.onLog(line, 'ffmpeg')
          this.recentOutput = (this.recentOutput + ' ' + line).slice(-4000)
          if (stream === 'err' && /frame=\s*\d+/.test(line)) {
            if (!sawLive) {
              sawLive = true
              this.deps.onState('live', { pid: this.proc?.pid, reconnects: this.reconnects })
            }
            const p = parseFfmpegProgress(line)
            if (p) this.deps.onProgress?.(p)
          }
        },
        onExit: async code => {
          this.proc = null
          if (this.stoppedByUser) {
            this.deps.onState('stopped', { message: 'dihentikan user' })
            resolve()
            return
          }
          if (isTerminalFailure(this.recentOutput)) {
            this.deps.onState('error', { message: 'ditolak server: cek stream key / endpoint' })
            resolve()
            return
          }
          this.reconnects++
          const delay = this.backoff.next()
          this.deps.onState('reconnecting', {
            message: `ffmpeg keluar (${code}); coba lagi dalam ${Math.round(delay / 1000)}s`,
            reconnects: this.reconnects
          })
          await this.sleep(delay)
          if (this.stoppedByUser) { resolve(); return }
          resolve()
          void this.launch(input, settings, key, fps)
        }
      })
    })
  }

  stop(): void {
    this.stoppedByUser = true
    if (this.proc) {
      this.proc.stop()
      this.proc = null
      this.deps.onState('stopped', { message: 'dihentikan user' })
    }
  }
}

export { pickEncoder }
