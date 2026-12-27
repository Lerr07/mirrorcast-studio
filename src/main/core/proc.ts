import { spawn, type ChildProcess } from 'node:child_process'

export interface RunResult { code: number; stdout: string; stderr: string }

/** Run a command and collect its output. Never rejects: a non-zero exit is data. */
export function run(bin: string, args: string[], timeoutMs = 8000): Promise<RunResult> {
  return new Promise(resolve => {
    let child: ChildProcess
    try {
      child = spawn(bin, args, { windowsHide: true })
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: String(err) })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => { child.kill('SIGKILL') }, timeoutMs)
    child.stdout?.on('data', d => { stdout += d.toString() })
    child.stderr?.on('data', d => { stderr += d.toString() })
    child.on('error', err => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + String(err) }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }) })
  })
}

export interface LineHandlers {
  onLine: (line: string, stream: 'out' | 'err') => void
  onExit: (code: number | null) => void
}

export interface ManagedProcess {
  child: ChildProcess
  stop: () => void
  pid?: number
}

/** Spawn a long-running process and stream it line by line. */
export function spawnLines(bin: string, args: string[], handlers: LineHandlers, env?: NodeJS.ProcessEnv): ManagedProcess {
  const child = spawn(bin, args, { windowsHide: true, env: { ...process.env, ...env } })
  const pipe = (stream: NodeJS.ReadableStream | null, name: 'out' | 'err') => {
    let buf = ''
    stream?.on('data', (d: Buffer) => {
      buf += d.toString()
      const parts = buf.split(/\r?\n/)
      buf = parts.pop() ?? ''
      for (const p of parts) if (p.trim()) handlers.onLine(p, name)
    })
  }
  pipe(child.stdout, 'out')
  pipe(child.stderr, 'err')
  child.on('close', code => handlers.onExit(code))
  return {
    child,
    pid: child.pid,
    stop: () => { try { child.kill() } catch { /* already gone */ } }
  }
}
