import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'

/** Windows: find the OBS Virtual Camera via ffmpeg's dshow device list. */
export async function listDshowDevices(ffmpegPath: string): Promise<string[]> {
  return new Promise(resolve => {
    let child: ChildProcess
    try {
      child = spawn(ffmpegPath, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { windowsHide: true })
    } catch { resolve([]); return }
    let out = ''
    child.stderr?.on('data', d => { out += d.toString() })
    child.on('error', () => resolve([]))
    child.on('close', () => {
      const names: string[] = []
      for (const line of out.split(/\r?\n/)) {
        const m = /"([^"]+)"\s+\(video\)/.exec(line) ?? /"([^"]+)"\s+\(audio\)/.exec(line)
        if (m) names.push(m[1])
      }
      resolve(names)
    })
    setTimeout(() => { try { child.kill() } catch { /* noop */ } }, 8000)
  })
}

export function pickVirtualCam(names: string[]): string | null {
  const cam = names.find(n => /obs virtual camera/i.test(n))
  if (cam) return cam
  return names.find(n => /virtual.*camera|camera.*virtual/i.test(n)) ?? null
}

export function pickLoopbackAudio(names: string[]): string | null {
  return names.find(n => /virtual-audio-capturer|cable output|stereo mix|virtual audio/i.test(n)) ?? null
}

/** Record-and-relay fallback: scrcpy writes a segmented mkv that ffmpeg follows. */
export function tempRecordingPath(tmpDir: string): string {
  return `${tmpDir}/mirrorcast-relay.mkv`
}

export function listObsProcesses(): boolean {
  return existsSync('/proc')
}
