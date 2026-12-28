import type { Profile, StreamSettings } from '../shared/types'

/** Where the encoded preview frames go, once per pipeline start. */
export interface PreviewInitMsg {
  mime: string
  width?: number
  height?: number
  /** ftyp+moov bytes exactly as produced by ffmpeg */
  initSegment: ArrayBuffer
}

export interface PreviewStateMsg {
  status: 'off' | 'starting' | 'playing' | 'error'
  message?: string
}

export interface StreamStatusMsg {
  state: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'stopped'
  message?: string
  reconnects: number
  mask: string | null
}

export interface PreviewApi {
  start: () => Promise<{ ok: boolean; message?: string }>
  stop: () => Promise<boolean>
  state: () => Promise<{ status: string; message?: string; bytes: number }>
  onInit: (cb: (msg: PreviewInitMsg) => void) => () => void
  onData: (cb: (chunk: Uint8Array) => void) => () => void
  onState: (cb: (msg: PreviewStateMsg) => void) => () => void
}

export interface StreamApi {
  start: (profile: Profile, settings: StreamSettings) => Promise<{ ok: boolean; message?: string }>
  stop: () => Promise<boolean>
  status: () => Promise<StreamStatusMsg>
  setKey: (key: string) => Promise<{ ok: boolean; mask: string | null }>
  onProgress: (cb: (p: Record<string, string>) => void) => () => void
}
