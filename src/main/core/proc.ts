import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process'
import type { Readable } from 'node:stream'

export interface RunResult { code: number; stdout: string; stderr: string }

/** Run a command and collect its output. Never rejects: a non-zero exit is data. */
export function run(bin: string, args: string[], timeoutMs = 8000): Promise<RunResult> {
  return new Promise(resolve => {
    let settled = false
    const done = (r: RunResult) => { if (!settled) { settled = true; resolve(r) } }

    let child: ChildProcess
    try {
      child = spawn(bin, args, { windowsHide: true })
    } catch (err) {
      done({ code: -1, stdout: '', stderr: String(err) })
      return
    }

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } }, timeoutMs)

    child.stdout?.on('data', d => { stdout += d.toString() })
    child.stderr?.on('data', d => { stderr += d.toString() })
    child.on('error', err => { clearTimeout(timer); done({ code: -1, stdout, stderr: stderr + String(err) }) })
    child.on('close', code => { clearTimeout(timer); done({ code: code ?? -1, stdout, stderr }) })
  })
}

export interface LineHandlers {
  onLine: (line: string, stream: 'out' | 'err') => void
  onExit: (code: number | null) => void
  onError?: (err: Error) => void
}

export interface SpawnOpts {
  env?: NodeJS.ProcessEnv
  /**
   * 'lines'  (default) read stdout and emit its lines through onLine.
   * 'pipe'   hand the raw stdout stream to the caller (used to feed ffmpeg).
   * 'ignore' drop stdout entirely.
   */
  stdout?: 'lines' | 'pipe' | 'ignore'
  /** 'pipe' (default) exposes child.stdin so a producer can feed the process. */
  stdin?: 'pipe' | 'ignore'
  /** cwd for the child. scrcpy resolves scrcpy-server relative to its own dir. */
  cwd?: string
}

export interface ManagedProcess {
  child: ChildProcess
  stdout: Readable | null
  stop: () => void
  pid?: number
}

/**
 * Split on CRLF / CR / LF.
 *
 * ffmpeg emits progress with a bare `\r` and no newline. Splitting only on
 * `\n` (the previous behaviour) glued every progress record together, so the
 * `frame=` match only fired when the next real log line arrived — the UI never
 * flipped to "live" and the frame counter sat at zero while the stream ran.
 */
export function splitLines(buf: string, chunk: string): { lines: string[]; rest: string } {
  const all = buf + chunk
  const parts = all.split(/\r\n|\r|\n/)
  const rest = parts.pop() ?? ''
  return { lines: parts.filter(p => p.trim().length > 0), rest }
}

/**
 * Spawn a long-running process and stream it line by line.
 *
 * `child.on('error')` is mandatory: spawning a binary that does not exist
 * (e.g. scrcpy.exe missing from a broken install) emits an 'error' event, and an
 * unhandled one crashes the whole Electron main process with the useless message
 * "A JavaScript error occurred in the main process".
 */
export function spawnLines(bin: string, args: string[], handlers: LineHandlers, opts: SpawnOpts = {}): ManagedProcess {
  const mode = opts.stdout ?? 'lines'
  // stdin defaults to 'pipe': the ffmpeg legs are fed by the scrcpy matroska
  // stream. It has to be explicit — `child.stdin` is null when stdio[0] is
  // 'ignore', and `readable.pipe(null)` throws inside the main process.
  const stdio: StdioOptions = [opts.stdin ?? 'pipe', mode === 'ignore' ? 'ignore' : 'pipe', 'pipe']

  let child: ChildProcess
  let spawnFailed = false
  try {
    child = spawn(bin, args, {
      windowsHide: true,
      stdio,
      cwd: opts.cwd,
      env: opts.env ? { ...process.env, ...opts.env } : process.env
    })
  } catch (err) {
    spawnFailed = true
    const e = err as Error
    // Report asynchronously so callers have already stored the handle.
    queueMicrotask(() => { handlers.onError?.(e); handlers.onExit(-1) })
    child = spawn(process.execPath, ['-e', ''], { windowsHide: true })
  }

  if (!spawnFailed) {
    child.on('error', err => {
      handlers.onError?.(err)
      handlers.onExit(-1)
    })
  }

  const pipe = (stream: NodeJS.ReadableStream | null, name: 'out' | 'err') => {
    let buf = ''
    stream?.on('data', (d: Buffer) => {
      const step = splitLines(buf, d.toString())
      buf = step.rest
      for (const p of step.lines) handlers.onLine(p, name)
    })
    stream?.on('error', err => handlers.onError?.(err as Error))
  }
  if (mode === 'lines') pipe(child.stdout, 'out')
  pipe(child.stderr, 'err')

  child.on('close', code => { if (!spawnFailed) handlers.onExit(code) })

  return {
    child,
    pid: child.pid,
    stdout: mode === 'pipe' ? (child.stdout as Readable | null) : null,
    stop: () => { try { child.kill() } catch { /* already gone */ } }
  }
}
