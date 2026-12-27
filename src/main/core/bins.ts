import { existsSync, chmodSync } from 'node:fs'
import { join } from 'node:path'

export interface BinPaths { adb: string; scrcpy: string; ffmpeg: string }

const suffix = process.platform === 'win32' ? '.exe' : ''

function pick(candidates: string[], fallback: string): string {
  for (const c of candidates) if (existsSync(c)) return c
  return fallback
}

/** Prefer the bundled binaries; fall back to whatever is on PATH. */
export async function resolveBinary(isPackaged: boolean, resourcesPath: string, devBinDir: string): Promise<BinPaths> {
  const osDir = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
  const base = isPackaged ? join(resourcesPath, 'bin', osDir) : join(devBinDir, osDir)
  const scrcpy = pick([join(base, `scrcpy${suffix}`), join(base, 'scrcpy')], 'scrcpy')
  const adb = pick([join(base, `adb${suffix}`), join(base, 'adb')], 'adb')
  const ffmpeg = pick([join(base, `ffmpeg${suffix}`), join(base, 'ffmpeg')], 'ffmpeg')
  if (process.platform !== 'win32') {
    for (const p of [scrcpy, adb, ffmpeg]) {
      if (p.startsWith(base)) { try { chmodSync(p, 0o755) } catch { /* read-only fs */ } }
    }
  }
  return { adb, scrcpy, ffmpeg }
}
