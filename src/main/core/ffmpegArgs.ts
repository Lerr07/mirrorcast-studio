import type { StreamSettings } from '../../shared/types'

/**
 * Where the video comes from.
 *
 * 'pipe'      scrcpy writes matroska to stdout, ffmpeg reads it from stdin.
 *             No OBS Virtual Camera, no v4l2loopback, video+audio in one
 *             stream, and it works identically on Windows and Linux.
 * 'dshow'     OBS Virtual Camera (Windows, legacy path).
 * 'v4l2'      /dev/videoN loopback (Linux, legacy path).
 * 'gdigrab'   whole desktop grab (Windows, no phone).
 */
export type FfmpegInput =
  | { driver: 'pipe'; size?: string }
  | { driver: 'dshow'; device: string; audioDevice?: string; size?: string }
  | { driver: 'v4l2'; device: string; size?: string }
  | { driver: 'gdigrab'; device?: string; size?: string }

export interface FfmpegPlan {
  args: string[]
  encoder: string
}

/** Ingest endpoints. `custom` has none — the user must type one. */
export const PLATFORM_SERVERS: Record<string, string> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp',
  custom: ''
}

export class ServerUrlError extends Error {}

/**
 * Turn whatever the UI hands us into a publishable RTMP base URL.
 *
 * The bug this replaces: Home.tsx passed `server: ''`, the URL became
 * `"/<streamkey>"`, and ffmpeg happily opened it as a **local file path** —
 * writing your stream key to `C:\<streamkey>` and exiting, which the runner then
 * "reconnected" from forever. An empty or schemeless server is a hard error now,
 * never a silent file write.
 */
export function normalizeServer(platform: string, server: string | undefined | null): string {
  let s = (server ?? '').trim()
  if (!s) {
    const preset = PLATFORM_SERVERS[platform]
    if (!preset) throw new ServerUrlError('Endpoint RTMP belum diisi. Isi alamat server dulu di tab Output.')
    s = preset
  }
  // Strip a trailing slash so `server + '/' + key` never produces `//`.
  s = s.replace(/\/+$/, '')

  if (/^https?:\/\//i.test(s)) {
    throw new ServerUrlError('Endpoint ini http/https, bukan RTMP. Pakai rtmp:// (atau rtmps:// untuk Facebook).')
  }
  if (!/^[a-z0-9+.-]+:\/\//i.test(s)) s = `rtmp://${s}`
  if (!/^rtmps?:\/\//i.test(s)) {
    throw new ServerUrlError('Endpoint harus dimulai dengan rtmp:// atau rtmps://.')
  }
  // Must have a host, otherwise ffmpeg treats it as a relative path.
  const host = s.replace(/^rtmps?:\/\//i, '').split('/')[0]
  if (!host || !host.includes('.') && !/^localhost(:\d+)?$/.test(host) && !/^[\d.]+(:\d+)?$/.test(host)) {
    throw new ServerUrlError(`Endpoint "${s}" tidak punya host yang valid.`)
  }
  return s
}

export function pickEncoder(available: string[]): { video: string; note: string } {
  const has = (n: string) => available.some(e => e === n)
  if (has('h264_nvenc')) return { video: 'h264_nvenc', note: 'NVIDIA NVENC' }
  if (has('h264_qsv')) return { video: 'h264_qsv', note: 'Intel QuickSync' }
  if (has('h264_amf')) return { video: 'h264_amf', note: 'AMD AMF' }
  if (has('h264_videotoolbox')) return { video: 'h264_videotoolbox', note: 'Apple VideoToolbox' }
  return { video: 'libx264', note: 'software x264 (CPU heavy)' }
}

const X264_PRESET: Record<string, string> = {
  ultrafast: 'ultrafast',
  veryfast: 'veryfast',
  fast: 'fast'
}

function videoCodecArgs(encoder: string, s: StreamSettings, fps = 60): string[] {
  const b = `${s.videoBitrateMbps}M`
  const buf = `${Math.max(2, s.videoBitrateMbps * 2)}M`
  switch (encoder) {
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-rc', 'cbr',
        '-b:v', b, '-maxrate', b, '-bufsize', buf,
        '-g', String(fps * 2), '-pix_fmt', 'yuv420p', '-profile:v', 'high']
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-b:v', b, '-maxrate', b,
        '-bufsize', buf, '-g', String(fps * 2), '-pix_fmt', 'nv12']
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'cbr', '-b:v', b,
        '-maxrate', b, '-bufsize', buf, '-g', String(fps * 2), '-pix_fmt', 'yuv420p']
    case 'h264_videotoolbox':
      return ['-c:v', 'h264_videotoolbox', '-b:v', b, '-maxrate', b, '-bufsize',
        buf, '-realtime', '1', '-pix_fmt', 'yuv420p']
    default:
      return ['-c:v', 'libx264', '-preset', X264_PRESET[s.preset] ?? 'veryfast',
        '-tune', 'zerolatency', '-profile:v', 'high', '-b:v', b, '-maxrate', b,
        '-bufsize', buf, '-g', String(fps * 2), '-pix_fmt', 'yuv420p']
  }
}

export interface PlanOpts {
  /** server base URL already normalised (no trailing slash, has scheme) */
  server: string
  /** true when the mkv pipe carries an audio track (scrcpy recorded it) */
  hasAudio: boolean
  fps?: number
  /**
   * Stream-copy the video instead of re-encoding. Correct for the pipe path:
   * scrcpy already produced h264 at the size/bitrate the user picked, so a
   * second encode only burns CPU and adds latency. The encoder argument is
   * still respected for dshow/v4l2/gdigrab where the source is raw.
   */
  copyVideo?: boolean
  /** Stream-copy audio when the source is already AAC (what scrcpy is asked for). */
  copyAudio?: boolean
}

/**
 * Build the ffmpeg argument vector.
 *
 * The stream key is a `${KEY}` placeholder here and is substituted by
 * `withKey()` immediately before spawn, so nothing upstream of the spawn can
 * log the real key.
 */
export function buildStreamPlan(input: FfmpegInput, s: StreamSettings, encoder: string, opts: PlanOpts): FfmpegPlan {
  const fps = opts.fps ?? 60
  const args: string[] = ['-hide_banner', '-loglevel', 'info', '-nostdin', '-y']

  switch (input.driver) {
    case 'pipe':
      // Measured on ffmpeg 9: `-fflags +nobuffer` on a matroska pipe makes the
      // demuxer discard every buffered frame ("Output file is empty, nothing was
      // encoded") — the stream connects, reports 0 frames, then stalls. Keep the
      // probe window small instead; `+genpts` alone is safe and keeps timestamps
      // monotonic when a scrcpy restart changes the base.
      args.push('-thread_queue_size', '1024',
        '-analyzeduration', '1000000', '-probesize', '500000',
        '-fflags', '+genpts', '-flags', 'low_delay',
        '-f', 'matroska', '-i', 'pipe:0')
      break
    case 'dshow':
      args.push('-thread_queue_size', '1024', '-f', 'dshow', '-rtbufsize', '256M',
        '-framerate', String(fps), '-i', `video=${input.device}`)
      if (input.audioDevice) args.push('-f', 'dshow', '-i', `audio=${input.audioDevice}`)
      break
    case 'v4l2':
      args.push('-thread_queue_size', '1024', '-f', 'v4l2', '-i', input.device)
      break
    default:
      args.push('-thread_queue_size', '1024', '-f', 'gdigrab', '-framerate', String(fps), '-i', 'desktop')
  }

  if (opts.copyVideo) {
    args.push('-c:v', 'copy')
    // YouTube wants a keyframe every 2 s; scrcpy's i-frame-interval handles the
    // encode side, and copy must not touch it. Copying also keeps the phone's
    // colour profile, which a re-encode on a low-power box tends to flatten.
    args.push('-bsf:v', 'h264_mp4toannexb')
  } else {
    args.push(...videoCodecArgs(encoder, s, fps))
  }

  const audioIn = input.driver === 'pipe' ? opts.hasAudio : Boolean((input as { audioDevice?: string }).audioDevice)
  if (!audioIn) {
    args.push('-an')
  } else if (opts.copyAudio) {
    args.push('-c:a', 'copy')
  } else {
    // FLV only carries AAC, so anything else (opus from an older phone, PCM
    // from dshow) has to be transcoded — this is the only place we pay for it.
    args.push('-c:a', 'aac', '-b:a', `${s.audioBitrateKbps}k`, '-ar', '44100', '-ac', '2')
  }

  args.push(
    // A slow uplink makes the muxer queue packets; the default 1280 maxes out
    // and ffmpeg exits with "Too many packets buffered for output stream",
    // which is what a "random" reconnect every few minutes looks like.
    '-max_muxing_queue_size', '2048',
    '-flvflags', 'no_duration_filesize',
    '-rtmp_live', 'live',
    '-f', 'flv',
    `${opts.server}/${'${KEY}'}`
  )
  return { args, encoder }
}

/** Substitute the real key right before spawn. Never logged. */
export function withKey(args: string[], key: string): string[] {
  return args.map(a => a.replace(/\$\{KEY\}/g, key))
}

/**
 * Same vector with the key blurred, for the Logs panel.
 *
 * Must work on both shapes: the templated `${KEY}` form (before substitution)
 * and the real key already spliced in — the log line is written after
 * `withKey()`, and the previous implementation only matched the template, so it
 * printed the live stream key straight into the UI and the log file.
 */
export function maskKey(args: string[]): string[] {
  return args.map(a => {
    if (a.includes('${KEY}')) {
      return `${a.slice(0, a.indexOf('${KEY}'))}****`
    }
    const m = /^(rtmps?:\/\/[^/]+\/[^/]*)(\/.+)$/i.exec(a)
    if (m) return `${m[1]}/****`
    // A bare rtmp url with nothing after the host still carries no key.
    return a
  })
}

export function parseFfmpegProgress(line: string): Record<string, string> | null {
  const m = /frame=\s*(\d+).*?fps=\s*([\d.]+).*?(?:bitrate=\s*(\S+))?/.exec(line)
  if (!m) return null
  return { frame: m[1], fps: m[2], bitrate: m[3] ?? '' }
}
