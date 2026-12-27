import type { Profile } from '../../shared/types'

export interface BuildOptions {
  serial?: string
  profile: Profile
  /** when true, the window is not drawn (used when feeding a v4l2 sink or an encoder) */
  headless?: boolean
}

/** Every value the user can change in the UI becomes a flag here, and only here. */
export function buildScrcpyArgs({ serial, profile, headless }: BuildOptions): string[] {
  const a: string[] = []
  if (serial) a.push('-s', serial)

  const { video, audio, behavior, record } = profile

  if (video.maxSize > 0) a.push(`--max-size=${video.maxSize}`)
  if (video.fps > 0) a.push(`--max-fps=${video.fps}`)
  if (video.bitrateMbps > 0) a.push(`--video-bit-rate=${video.bitrateMbps}M`)
  if (video.codec !== 'h264') a.push(`--video-codec=${video.codec}`)
  if (video.captureOrientation !== 'natural') {
    a.push(`--capture-orientation=${video.captureOrientation}`)
  }

  if (audio.source === 'none') {
    a.push('--no-audio')
  } else {
    if (audio.source !== 'output') a.push(`--audio-source=${audio.source}`)
    a.push(`--audio-codec=${audio.codec}`)
    a.push(`--audio-bit-rate=${audio.bitrateKbps}K`)
  }

  if (behavior.turnScreenOff) a.push('--turn-screen-off')
  if (behavior.stayAwake) a.push('--stay-awake')
  if (behavior.showTouches) a.push('--show-touches')
  if (behavior.noControl) a.push('--no-control')
  if (behavior.alwaysOnTop) a.push('--always-on-top')
  if (behavior.fullscreen) a.push('--fullscreen')

  if (behavior.v4l2Sink) {
    a.push(`--v4l2-sink=${behavior.v4l2Sink}`)
    if (headless || behavior.noPlayback) a.push('--no-video-playback')
  } else if (headless || behavior.noPlayback) {
    a.push(headless ? '--no-window' : '--no-video-playback')
  }

  if (record.enabled && record.path) {
    a.push(`--record=${record.path}`)
    a.push(`--record-format=${record.format}`)
  }

  a.push(`--window-title=MirrorCast: ${profile.name}`)
  return a
}

/** Human readable one-liner shown in the Logs panel. */
export function commandPreview(bin: string, args: string[]): string {
  return [bin, ...args.map(q)].join(' ')
}

function q(s: string): string {
  return /[\s"']/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s
}
