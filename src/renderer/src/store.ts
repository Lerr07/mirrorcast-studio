import { create } from 'zustand'
import type { AppSettings, DeviceInfo, Profile, SessionStatus } from '../../shared/types'
import { defaultProfile } from '../../main/config/defaults'

export interface LogItem { t: number; source: string; line: string }
export interface PermissionReport {
  gate: 'none' | 'usb-debugging' | 'rsa-dialog' | 'udev' | 'media-audio'
  title: string
  detail: string
  actions: string[]
}

interface State {
  ready: boolean
  settings: AppSettings | null
  profile: Profile | null
  devices: DeviceInfo[]
  selected?: string
  permission: PermissionReport | null
  status: SessionStatus
  logs: LogItem[]
  encoder: { video: string; note: string }
  v4l2: string[]
  dshow: string[]
  hasSecret: boolean
  secretMask: string | null
  toast: string | null
  adbError: string | null
  diag: { sections: Array<{ title: string; ok: boolean | null; body: string }>; summary: string } | null
  diagBusy: boolean

  init: () => Promise<void>
  setProfile: (p: Profile) => void
  resetProfile: () => void
  patchProfile: (fn: (p: Profile) => Profile, restart?: boolean) => void
  setSelected: (serial: string) => void
  refresh: () => Promise<void>
  toastMsg: (m: string) => void
}

const PERSIST_KEY = 'mc.profile.v1'

/** Shallow-merging a saved profile breaks as soon as a nested key is added or
 *  removed between versions — a missing `video` object used to blank the window.
 *  Merge one level deep per section and keep the defaults for anything missing. */
export function mergeProfile(base: Profile, saved: any): Profile {
  const sec = <K extends keyof Profile>(k: K): Profile[K] =>
    saved?.[k] && typeof saved[k] === 'object'
      ? { ...(base[k] as object), ...saved[k] } as Profile[K]
      : base[k]
  return {
    id: typeof saved?.id === 'string' ? saved.id : base.id,
    name: typeof saved?.name === 'string' ? saved.name : base.name,
    video: sec('video'),
    audio: sec('audio'),
    behavior: sec('behavior'),
    record: sec('record')
  }
}

export const useApp = create<State>((set, get) => ({
  ready: false,
  settings: null,
  profile: null,
  devices: [],
  permission: null,
  status: { scrcpy: 'idle', stream: 'idle', reconnects: 0 },
  logs: [],
  encoder: { video: 'libx264', note: '' },
  v4l2: [],
  dshow: [],
  hasSecret: false,
  secretMask: null,
  toast: null,
  adbError: null,
  diag: null,
  diagBusy: false,

  init: async () => {
    const boot = await (window as any).mc.bootstrap()
    const base: Profile = boot.settings?.profiles?.[0] ?? defaultProfile()
    let profile: Profile = base
    const saved = localStorage.getItem(PERSIST_KEY)
    if (saved) {
      try {
        profile = mergeProfile(base, JSON.parse(saved))
      } catch {
        localStorage.removeItem(PERSIST_KEY)
      }
    }
    set({
      ready: true,
      settings: boot.settings,
      profile,
      devices: boot.devices,
      encoder: boot.encoder,
      v4l2: boot.v4l2,
      dshow: boot.dshow,
      hasSecret: boot.hasSecret,
      logs: boot.logs ?? [],
      status: boot.status ?? { scrcpy: 'idle', stream: 'idle', reconnects: 0 }
    })
    const api = (window as any).mc
    api.devices.onList((d: DeviceInfo[]) => set({ devices: d }))
    api.devices.onDetail((d: DeviceInfo) => set({ devices: get().devices.map(x => x.serial === d.serial ? { ...x, ...d } : x) }))
    api.permission.onChange((r: PermissionReport) => set({ permission: r }))
    api.session.onStatus((s: SessionStatus) => set({ status: s }))
    api.logs.onLine((l: LogItem) => set({ logs: [...get().logs.slice(-700), l] }))
    api.settings.onChange((s: AppSettings) => set({ settings: s, hasSecret: Boolean(s.stream.secretRef) }))
    api.diag.onAdbError((msg: string | null) => set({ adbError: msg }))
    const first = boot.devices.find((d: DeviceInfo) => d.state === 'ready') ?? boot.devices[0]
    if (first) { set({ selected: first.serial }); void api.devices.select(first.serial).then((r: PermissionReport) => set({ permission: r })) }
    else set({ permission: null })
  },

  setProfile: (p) => { localStorage.setItem(PERSIST_KEY, JSON.stringify(p)); set({ profile: p }) },

  resetProfile: () => {
    localStorage.removeItem(PERSIST_KEY)
    set({ profile: defaultProfile() })
  },

  patchProfile: (fn, restart) => {
    const cur = get().profile
    if (!cur) return
    const next = fn(structuredClone(cur))
    localStorage.setItem(PERSIST_KEY, JSON.stringify(next))
    set({ profile: next })
    const st = get().status
    if (restart && st.scrcpy === 'running') void (window as any).mc.session.restart(next, get().selected)
  },

  setSelected: (serial) => {
    set({ selected: serial })
    void (window as any).mc.devices.select(serial).then((r: PermissionReport) => set({ permission: r }))
  },

  refresh: async () => {
    const list = await (window as any).mc.devices.refresh()
    set({ devices: list })
    if (!get().selected && list.length) get().setSelected(list[0].serial)
  },

  toastMsg: (m) => {
    set({ toast: m })
    setTimeout(() => set({ toast: null }), 3200)
  }
}))

export const PLATFORMS: Record<string, { label: string; server: string; note: string; maxSize: number; fps: number; bitrate: number }> = {
  youtube: { label: 'YouTube', server: 'rtmp://a.rtmp.youtube.com/live2', note: 'Butuh akun terverifikasi, key dari YouTube Studio', maxSize: 1920, fps: 60, bitrate: 8 },
  twitch: { label: 'Twitch', server: 'rtmp://live.twitch.tv/app', note: 'Key dari Twitch Dashboard → Stream', maxSize: 1920, fps: 60, bitrate: 6 },
  facebook: { label: 'Facebook', server: 'rtmps://live-api-s.facebook.com:443/rtmp/', note: 'Live Producer → Stream key', maxSize: 1280, fps: 30, bitrate: 4 },
  custom: { label: 'Custom RTMP', server: '', note: 'Masukkan endpoint sendiri (RTMP/RTMPS)', maxSize: 1920, fps: 30, bitrate: 6 }
}
