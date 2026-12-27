import type { StreamSettings } from '../../shared/types'

export interface FfmpegInput {
  /** 'dshow' | 'v4l2' | 'gdigrab' */
  driver: 'dshow' | 'v4l2' | 'gdigrab'
  device: string
  /** dshow only: companion audio device name, empty = no system audio */
  audioDevice?: string
  /** capture size, used by gdigrab */
  size?: string
}

export interface FfmpegPlan {
  args: string[]
  encoder: string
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
  switch (encoder) {
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-rc', 'cbr',
        '-b:v', b, '-maxrate', b, '-bufsize', `${s.videoBitrateMbps * 2}M`,
        '-g', String(fps * 2), '-pix_fmt', 'yuv420p']
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-b:v', b, '-maxrate', b,
        '-bufsize', `${s.videoBitrateMbps * 2}M`, '-g', String(fps * 2), '-pix_fmt', 'nv12']
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'cbr', '-b:v', b,
        '-maxrate', b, '-bufsize', `${s.videoBitrateMbps * 2}M`, '-g', String(fps * 2)]
    case 'h264_videotoolbox':
      return ['-c:v', 'h264_videotoolbox', '-b:v', b, '-maxrate', b, '-bufsize',
        `${s.videoBitrateMbps * 2}M`, '-realtime', '1', '-pix_fmt', 'yuv420p']
    default:
      return ['-c:v', 'libx264', '-preset', X264_PRESET[s.preset] ?? 'veryfast',
        '-tune', 'zerolatency', '-profile:v', 'high', '-b:v', b, '-maxrate', b,
        '-bufsize', `${s.videoBitrateMbps * 2}M`, '-g', String(fps * 2),
        '-pix_fmt', 'yuv420p']
  }
}

export function buildStreamPlan(input: FfmpegInput, s: StreamSettings, encoder: string, fps = 60): FfmpegPlan {
  const args: string[] = ['-hide_banner', '-loglevel', 'info']

  if (input.driver === 'dshow') {
    args.push('-f', 'dshow', '-rtbufsize', '256M',
      '-framerate', String(fps), '-i', `video=${input.device}`)
    if (input.audioDevice) {
      args.push('-f', 'dshow', '-i', `audio=${input.audioDevice}`)
    }
  } else if (input.driver === 'v4l2') {
    args.push('-f', 'v4l2', '-thread_queue_size', '512', '-i', input.device)
  } else {
    args.push('-f', 'gdigrab', '-framerate', String(fps), '-i', 'desktop')
  }

  args.push(...videoCodecArgs(encoder, s, fps))

  if (input.driver === 'dshow' && input.audioDevice) {
    args.push('-c:a', 'aac', '-b:a', `${s.audioBitrateKbps}k`, '-ar', '44100', '-ac', '2')
  } else {
    args.push('-an')
  }

  args.push('-f', 'flv', '-flvflags', 'no_duration_filesize', `${s.server}/${'${KEY}'}`)
  return { args, encoder }
}

/** Replace the placeholder with the real stream key right before spawn (never logged). */
export function withKey(args: string[], key: string): string[] {
  return args.map(a => a.replace('${KEY}', key))
}

/** Same plan with the key masked, for the Logs panel. */
export function maskKey(args: string[]): string[] {
  return args.map(a => a.replace(/(live2|app|rtmp)\/.+$/, '$1/****'))
}

export function parseFfmpegProgress(line: string): Record<string, string> | null {
  const m = /frame=\s*(\d+).*?fps=\s*([\d.]+).*?(?:bitrate=\s*(\S+))?/.exec(line)
  if (!m) return null
  return { frame: m[1], fps: m[2], bitrate: m[3] ?? '' }
}
