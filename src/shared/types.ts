export type DeviceState =
  | 'absent'        // nothing plugged / adb does not list it
  | 'connecting'    // adb lists it but we don't have a usable connection yet
  | 'unauthorized'  // plugged in, RSA dialog pending on the phone
  | 'offline'       // adb says offline (usually cable/auth glitch)
  | 'ready'         // authorized, shell works

export type DeviceMode = 'usb' | 'wireless'

export interface DeviceInfo {
  serial: string
  mode: DeviceMode
  state: DeviceState
  model?: string
  product?: string
  androidVersion?: string
  resolution?: string
  adbVersion?: string
  reason?: string
  lastSeen: number
}

export type Codec = 'h264' | 'h265' | 'av1'
export type AudioSource = 'none' | 'output' | 'playback' | 'mic'

export interface VideoSettings {
  maxSize: number      // 0 = native, otherwise longest edge in px
  fps: number
  bitrateMbps: number
  codec: Codec
  captureOrientation: 'natural' | '0' | '90' | '180' | '270'
}

export interface AudioSettings {
  source: AudioSource
  bitrateKbps: number
  codec: 'opus' | 'aac' | 'flac'
}

export interface BehaviorSettings {
  turnScreenOff: boolean
  stayAwake: boolean
  showTouches: boolean
  noControl: boolean
  alwaysOnTop: boolean
  fullscreen: boolean
  /**
   * Show scrcpy's own window so the phone can be touched. The preview and the
   * stream still work from the piped video; this only adds the input surface.
   */
  controlWindow: boolean
  /** kept for profiles saved by older versions; no longer read */
  noPlayback?: boolean
  v4l2Sink: string | null   // /dev/videoN or null
}

export interface RecordSettings {
  enabled: boolean
  path: string
  format: 'mp4' | 'mkv'
}

export interface Profile {
  id: string
  name: string
  video: VideoSettings
  audio: AudioSettings
  behavior: BehaviorSettings
  record: RecordSettings
}

export type StreamPlatform = 'youtube' | 'twitch' | 'facebook' | 'custom'

export interface StreamSettings {
  platform: StreamPlatform
  server: string
  secretRef: string | null   // key lives in OS secret store, never in the profile
  videoBitrateMbps: number
  preset: 'ultrafast' | 'veryfast' | 'fast'
  audioBitrateKbps: number
}

export interface FfmpegProgress {
  frame?: number
  fps?: number
  bitrate?: string
  dropped?: number
  time?: string
  speed?: string
}

export interface SessionStatus {
  scrcpy: 'idle' | 'running' | 'error' | 'stopped'
  stream: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'stopped'
  scrcpyPid?: number
  streamPid?: number
  message?: string
  startedAt?: number
  reconnects: number
}

export interface AppSettings {
  adbPath: string
  scrcpyPath: string
  ffmpegPath: string
  activeProfileId: string
  profiles: Profile[]
  stream: StreamSettings
  autoStartMirrorOnDevice: boolean
}
