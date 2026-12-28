import type { Profile } from '../../shared/types'

export interface BuildOptions {
  serial?: string
  profile: Profile
  /**
   * Write the video container to stdout instead of (or in addition to) a window.
   *
   * `--record=-` needs an explicit `--record-format` (scrcpy refuses to guess
   * the container for `-`). We force mkv because it is the only container
   * scrcpy can write progressively with both h264 and aac present, and ffmpeg
   * demuxes it from a pipe without seeking.
   */
  pipeToStdout?: boolean
  /** when true, don't open any native window at all */
  headless?: boolean
}

/** Every value the user can change in the UI becomes a flag here, and only here. */
export function buildScrcpyArgs({ serial, profile, pipeToStdout, headless }: BuildOptions): string[] {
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
  // Keyframe every 2 s. YouTube and Twitch both require <= 2 s GOP for live, and
  // without it the server drops the stream on the first segment boundary — one
  // of the causes of a stream that "connects then reconnects forever".
  if (video.codec === 'h264') a.push('--video-codec-options=i-frame-interval:int=2')

  if (audio.source === 'none') {
    a.push('--no-audio')
  } else {
    if (audio.source !== 'output') a.push(`--audio-source=${audio.source}`)
    // The piped container is re-muxed into FLV for RTMP, and FLV carries AAC
    // only. Asking the phone for AAC means the stream leg can copy the track
    // instead of transcoding it, and it makes an old saved profile (opus) work
    // without the user having to touch a setting.
    a.push(`--audio-codec=${pipeToStdout ? 'aac' : audio.codec}`)
    a.push(`--audio-bit-rate=${audio.bitrateKbps}K`)
  }

  if (behavior.turnScreenOff) a.push('--turn-screen-off')
  if (behavior.stayAwake) a.push('--stay-awake')
  if (behavior.showTouches) a.push('--show-touches')
  if (behavior.noControl) a.push('--no-control')

  // Preview is drawn by the renderer from the piped frames, so scrcpy opens no
  // window by default. `controlWindow` brings the scrcpy window back for touch
  // input — scrcpy can keep recording to stdout while its window is on screen,
  // so the preview and the RTMP leg keep working.
  const wantsWindow = Boolean(behavior.controlWindow)
  if (!wantsWindow) {
    a.push('--no-window')
  } else {
    if (behavior.alwaysOnTop) a.push('--always-on-top')
    if (behavior.fullscreen) a.push('--fullscreen')
  }

  if (behavior.v4l2Sink && !pipeToStdout) {
    a.push(`--v4l2-sink=${behavior.v4l2Sink}`)
    if (headless) a.push('--no-video-playback')
  }

  // Pipe takes precedence over the file recorder: scrcpy can only have one
  // recorder, and "record to file" while streaming is served by telling the user
  // to stop streaming first rather than silently dropping one of them.
  if (pipeToStdout) {
    a.push('--record=-', '--record-format=mkv')
  } else if (record.enabled && record.path) {
    a.push(`--record=${record.path}`)
    a.push(`--record-format=${record.format}`)
  }

  if (wantsWindow) a.push(`--window-title=MirrorCast: ${profile.name}`)
  return a
}

/** Human readable one-liner shown in the Logs panel. */
export function commandPreview(bin: string, args: string[]): string {
  return [bin, ...args.map(q)].join(' ')
}

function q(s: string): string {
  return /[\s"']/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s
}
