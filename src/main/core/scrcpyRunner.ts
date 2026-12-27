import { EventEmitter } from 'node:events'
import { spawnLines, type ManagedProcess } from './proc'
import { buildScrcpyArgs, commandPreview } from './scrcpyArgs'
import { classifyScrcpyError } from './adbParse'
import type { Profile, SessionStatus } from '../../shared/types'

export interface RunnerDeps {
  getScrcpyPath: () => string
  onStatus: (s: SessionStatus) => void
  onLog: (line: string, source: 'scrcpy' | 'ffmpeg' | 'app') => void
}

export class ScrcpyRunner extends EventEmitter {
  private proc: ManagedProcess | null = null
  private status: SessionStatus = { scrcpy: 'idle', stream: 'idle', reconnects: 0 }
  private currentArgs: string[] = []
  private userStopped = false

  constructor(private deps: RunnerDeps) { super() }

  getStatus(): SessionStatus { return { ...this.status } }
  getArgs(): string[] { return [...this.currentArgs] }

  isRunning(): boolean { return this.status.scrcpy === 'running' }

  start(profile: Profile, serial?: string, headless = false): void {
    this.stop()
    this.userStopped = false
    const args = buildScrcpyArgs({ serial, profile, headless })
    this.currentArgs = args
    this.deps.onLog(commandPreview(this.deps.getScrcpyPath(), args), 'app')
    this.deps.onStatus(this.patch({ scrcpy: 'running', message: undefined, startedAt: Date.now() }))

    this.proc = spawnLines(this.deps.getScrcpyPath(), args, {
      onLine: (line, stream) => {
        this.deps.onLog(line, 'scrcpy')
        if (stream === 'err') this.checkKnownErrors(line)
      },
      onError: err => {
        const missing = /ENOENT/.test(err.message)
        this.deps.onStatus(this.patch({
          scrcpy: 'error',
          message: missing
            ? 'scrcpy.exe tidak ditemukan di folder instalasi. Pasang MirrorCast 0.2.2 atau lebih baru (instalasi lama kehilangan scrcpy).'
            : `gagal menjalankan scrcpy: ${err.message}`
        }))
      },
      onExit: code => {
        this.proc = null
        if (this.userStopped) {
          this.deps.onStatus(this.patch({ scrcpy: 'stopped', scrcpyPid: undefined }))
          return
        }
        if (code === 0) {
          this.deps.onStatus(this.patch({ scrcpy: 'stopped', scrcpyPid: undefined }))
        } else {
          this.deps.onStatus(this.patch({
            scrcpy: 'error',
            scrcpyPid: undefined,
            message: `scrcpy keluar dengan kode ${code}. Lihat Logs.`
          }))
        }
        this.emit('exit', code)
      }
    })
    if (this.proc.pid) this.deps.onStatus(this.patch({ scrcpyPid: this.proc.pid }))
  }

  stop(): void {
    this.userStopped = true
    if (this.proc) {
      this.proc.stop()
      this.proc = null
      this.deps.onStatus(this.patch({ scrcpy: 'stopped', scrcpyPid: undefined }))
    }
  }

  /** Restart with the same args (used when the user changes a setting live). */
  restart(profile: Profile, serial?: string, headless = false): void {
    this.deps.onLog('[app] restarting scrcpy with new settings', 'app')
    this.start(profile, serial, headless)
  }

  private checkKnownErrors(line: string): void {
    const kind = classifyScrcpyError(line)
    if (kind === 'unauthorized') {
      this.deps.onStatus(this.patch({ message: 'HP belum mengizinkan USB debugging.' }))
      this.emit('permission', 'unauthorized')
    } else if (kind === 'absent') {
      this.deps.onStatus(this.patch({ message: 'Device hilang dari adb.' }))
      this.emit('permission', 'absent')
    } else if (kind === 'server-install') {
      this.deps.onStatus(this.patch({ message: 'Gagal install scrcpy-server ke HP.' }))
    }
  }

  private patch(p: Partial<SessionStatus>): SessionStatus {
    this.status = { ...this.status, ...p }
    return { ...this.status }
  }
}
