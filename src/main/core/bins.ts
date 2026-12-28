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
  let scrcpy = pick([join(base, `scrcpy${suffix}`), join(base, 'scrcpy')], 'scrcpy')
  let adb = pick([join(base, `adb${suffix}`), join(base, 'adb')], 'adb')
  let ffmpeg = pick([join(base, `ffmpeg${suffix}`), join(base, 'ffmpeg')], 'ffmpeg')

  // Test hook: swap in a stand-in that emits the same matroska container, so the
  // whole preview + stream pipeline can be exercised without a phone attached.
  if (process.env.MIRRORCAST_FAKE_SCRCPY) {
    scrcpy = process.env.MIRRORCAST_FAKE_SCRCPY
  }
  if (process.env.MIRRORCAST_FAKE_FFMPEG) {
    ffmpeg = process.env.MIRRORCAST_FAKE_FFMPEG
  }

  if (process.platform !== 'win32') {
    for (const p of [scrcpy, adb, ffmpeg]) {
      if (p.startsWith(base)) { try { chmodSync(p, 0o755) } catch { /* read-only fs */ } }
    }
  }
  return { adb, scrcpy, ffmpeg }
}
