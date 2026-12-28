import type { AppSettings, Profile } from '../../shared/types'

export function defaultProfile(): Profile {
  return {
    id: 'default',
    name: 'Default (1080p60)',
    video: { maxSize: 1920, fps: 60, bitrateMbps: 8, codec: 'h264', captureOrientation: 'natural' },
    // AAC, not opus: FLV can only carry AAC, so choosing AAC here lets the
    // streaming ffmpeg copy the audio track instead of transcoding it.
    audio: { source: 'output', bitrateKbps: 128, codec: 'aac' },
    behavior: {
      turnScreenOff: false,
      stayAwake: true,
      showTouches: false,
      noControl: false,
      alwaysOnTop: false,
      fullscreen: false,
      controlWindow: false,
      v4l2Sink: null
    },
    record: { enabled: false, path: '', format: 'mkv' }
  }
}

export function defaultProfileList(): Profile[] {
  return [defaultProfile()]
}

export function defaultSettings(): AppSettings {
  const p = defaultProfile()
  return {
    adbPath: 'adb',
    scrcpyPath: 'scrcpy',
    ffmpegPath: 'ffmpeg',
    activeProfileId: p.id,
    profiles: [p],
    stream: {
      platform: 'youtube',
      server: PLATFORM_SERVERS.youtube,
      secretRef: null,
      videoBitrateMbps: 8,
      preset: 'veryfast',
      audioBitrateKbps: 160
    },
    autoStartMirrorOnDevice: false
  }
}

export const PLATFORM_SERVERS: Record<string, string> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/',
  custom: ''
}

export const PLATFORM_PRESETS: Record<string, { maxSize: number; fps: number; bitrateMbps: number; note: string }> = {
  youtube: { maxSize: 1920, fps: 60, bitrateMbps: 8, note: 'YouTube: 1080p60 butuh 6-9 Mbps, latency normal' },
  twitch: { maxSize: 1920, fps: 60, bitrateMbps: 6, note: 'Twitch: 1080p60 rekomendasi 6 Mbps' },
  facebook: { maxSize: 1280, fps: 30, bitrateMbps: 4, note: 'Facebook Live: 720p30 paling aman' },
  custom: { maxSize: 1920, fps: 30, bitrateMbps: 6, note: 'Custom RTMP/SRT' }
}
