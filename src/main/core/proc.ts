import { spawn, type ChildProcess } from 'node:child_process'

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

export interface ManagedProcess {
  child: ChildProcess
  stop: () => void
  pid?: number
}

/**
 * Spawn a long-running process and stream it line by line.
 *
 * `child.on('error')` is mandatory: spawning a binary that does not exist
 * (e.g. scrcpy.exe missing from a broken install) emits an 'error' event, and an
 * unhandled one crashes the whole Electron main process with the useless message
 * "A JavaScript error occurred in the main process".
 */
export function spawnLines(bin: string, args: string[], handlers: LineHandlers, env?: NodeJS.ProcessEnv): ManagedProcess {
  let child: ChildProcess
  let spawnFailed = false
  try {
    child = spawn(bin, args, { windowsHide: true, env: { ...process.env, ...env } })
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
      buf += d.toString()
      const parts = buf.split(/\r?\n/)
      buf = parts.pop() ?? ''
      for (const p of parts) if (p.trim()) handlers.onLine(p, name)
    })
    stream?.on('error', err => handlers.onError?.(err as Error))
  }
  pipe(child.stdout, 'out')
  pipe(child.stderr, 'err')
  child.on('close', code => { if (!spawnFailed) handlers.onExit(code) })

  return {
    child,
    pid: child.pid,
    stop: () => { try { child.kill() } catch { /* already gone */ } }
  }
}
