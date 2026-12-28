import { contextBridge, ipcRenderer } from 'electron'

const on = (channel: string, cb: (...a: any[]) => void) => {
  const listener = (_e: unknown, ...args: any[]) => cb(...args)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  devices: {
    refresh: () => ipcRenderer.invoke('devices:refresh'),
    select: (serial: string) => ipcRenderer.invoke('devices:select', serial),
    onList: (cb: (d: any) => void) => on('device:list', cb),
    onDetail: (cb: (d: any) => void) => on('device:detail', cb)
  },
  permission: {
    openDevSettings: () => ipcRenderer.invoke('permission:openDevSettings'),
    retry: () => ipcRenderer.invoke('permission:retry'),
    pair: (hostPort: string, code: string) => ipcRenderer.invoke('permission:pair', hostPort, code),
    connect: (hostPort: string) => ipcRenderer.invoke('permission:connect', hostPort),
    onChange: (cb: (r: any) => void) => on('permission:changed', cb)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch: any) => ipcRenderer.invoke('settings:save', patch),
    onChange: (cb: (s: any) => void) => on('settings:changed', cb)
  },
  profile: {
    save: (p: any) => ipcRenderer.invoke('profile:save', p),
    remove: (id: string) => ipcRenderer.invoke('profile:delete', id)
  },
  session: {
    start: (p: any, serial?: string) => ipcRenderer.invoke('session:start', p, serial),
    stop: () => ipcRenderer.invoke('session:stop'),
    restart: (p: any, serial?: string) => ipcRenderer.invoke('session:restart', p, serial),
    status: () => ipcRenderer.invoke('session:status'),
    onStatus: (cb: (s: any) => void) => on('session:status', cb)
  },
  // Preview frames: ffmpeg writes fragmented MP4 to a pipe, main forwards the
  // bytes here, and PreviewView feeds them to a MediaSource. No native window,
  // no reparenting, no OBS.
  preview: {
    onInit: (cb: (msg: { mime: string; width?: number; height?: number; initSegment: ArrayBuffer }) => void) =>
      on('preview:init', cb),
    onData: (cb: (chunk: ArrayBuffer) => void) => on('preview:data', cb),
    onState: (cb: (s: { status: string; message?: string }) => void) => on('preview:state', cb),
    state: () => ipcRenderer.invoke('preview:state')
  },
  stream: {
    start: (s: any) => ipcRenderer.invoke('stream:start', s),
    stop: () => ipcRenderer.invoke('stream:stop'),
    status: () => ipcRenderer.invoke('stream:status'),
    setKey: (k: string) => ipcRenderer.invoke('stream:setKey', k),
    onProgress: (cb: (p: any) => void) => on('stream:progress', cb)
  },
  record: {
    pick: () => ipcRenderer.invoke('record:pick')
  },
  encoder: { probe: () => ipcRenderer.invoke('encoder:probe') },
  logs: {
    clear: () => ipcRenderer.invoke('logs:clear'),
    save: () => ipcRenderer.invoke('logs:save'),
    onLine: (cb: (l: any) => void) => on('log:line', cb),
    onSaved: (cb: (p: string) => void) => on('logs:saved', cb)
  },
  diag: {
    run: () => ipcRenderer.invoke('diag:run'),
    openLogs: () => ipcRenderer.invoke('diag:openLogs'),
    onAdbError: (cb: (msg: string | null) => void) => on('adb:error', cb)
  },
  version: () => ipcRenderer.invoke('app:version'),
  log: (source: string, line: string) => ipcRenderer.invoke('log:renderer', source, line)
}

contextBridge.exposeInMainWorld('mc', api)
export type McApi = typeof api
