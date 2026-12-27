import { ipcMain, Notification, BrowserWindow, app } from 'electron'
import type { AppSettings, DeviceInfo, Profile, SessionStatus, StreamSettings } from '../shared/types'
import { DeviceWatcher } from './core/deviceWatcher'
import { PermissionBroker, explainDevice } from './core/permissionBroker'
import { ScrcpyRunner } from './core/scrcpyRunner'
import { StreamRunner } from './core/streamRunner'
import { SettingsStore, SecretStore } from './core/settings'
import { probeEncoders } from './core/ffmpegProbe'
import { listV4l2Devices } from './core/v4l2'
import { listDshowDevices, pickVirtualCam, pickLoopbackAudio } from './core/sinks'
import { collectDiagnostics } from './core/diagnostics'

export interface Ctx {
  getWindow: () => BrowserWindow | null
  settings: SettingsStore
  secrets: SecretStore
  watcher: DeviceWatcher
  broker: PermissionBroker
  scrcpy: ScrcpyRunner
  stream: StreamRunner
  state: {
    selectedSerial?: string
    encoder: string
    encoderNote: string
    status: SessionStatus
    logs: Array<{ t: number; source: string; line: string }>
    adbError?: string
  }
}

function notify(title: string, body: string): void {
  if (!Notification.isSupported()) return
  new Notification({ title, body, silent: false }).show()
}

export function registerIpc(ctx: Ctx): void {
  const send = (channel: string, ...args: unknown[]) => {
    ctx.getWindow()?.webContents.send(channel, ...args)
  }
  const log = (line: string, source: string) => {
    ctx.state.logs.push({ t: Date.now(), source, line })
    if (ctx.state.logs.length > 800) ctx.state.logs.splice(0, 200)
    send('log:line', { t: Date.now(), source, line })
  }

  // wire runners into the UI once
  ctx.scrcpy = new ScrcpyRunner({
    getScrcpyPath: () => ctx.settings.get().scrcpyPath,
    onStatus: s => { ctx.state.status = { ...ctx.state.status, ...s }; send('session:status', ctx.state.status) },
    onLog: (line, source) => log(line, source)
  })
  ctx.scrcpy.on('permission', (gate: string) => {
    const d = ctx.watcher.devices().find(x => x.serial === ctx.state.selectedSerial)
    const rep = explainDevice(d)
    notify(rep.title, rep.detail)
    send('permission:changed', rep)
  })

  // device events → UI + OS notification ("pemberitahuan perizinan" saat HP dicolok)
  ctx.watcher.on('error', (msg: string | null) => {
    ctx.state.adbError = msg ?? undefined
    if (msg) log(`[adb] ${msg}`, 'app')
    send('adb:error', msg)
  })

  ctx.watcher.on('added', (d: DeviceInfo) => {
    send('device:list', ctx.watcher.devices())
    if (d.state === 'ready') notify('HP terhubung', `${d.model ?? d.serial} siap di-mirror.`)
    else notify('HP terdeteksi', explainDevice(d).title)
    if (ctx.settings.get().autoStartMirrorOnDevice && d.state === 'ready') {
      ctx.state.selectedSerial = d.serial
      ctx.scrcpy.start(ctx.settings.activeProfile(), d.serial)
    }
  })
  ctx.watcher.on('state', (d: DeviceInfo, prev: string) => {
    send('device:list', ctx.watcher.devices())
    send('permission:changed', explainDevice(d))
    if (d.state === 'unauthorized' && prev !== 'unauthorized') {
      notify('Izinkan di HP', 'Ada dialog "Allow USB debugging?" di layar HP kamu.')
    }
    if (d.state === 'ready' && prev === 'unauthorized') notify('Izin diterima', 'USB debugging aktif. Siap mirror.')
    if (d.mode === 'usb' && d.state === 'ready') void ctx.broker.inspect(d.serial).then(info => {
      send('device:detail', { ...d, ...info })
    })
  })
  ctx.watcher.on('removed', (d: DeviceInfo) => {
    send('device:list', ctx.watcher.devices())
    if (d.mode === 'usb') notify('HP terputus', `${d.model ?? d.serial} keluar.`)
  })

  ipcMain.handle('app:bootstrap', async () => {
    void ctx.watcher.tick()
    const enc = await probeEncoders(ctx.settings.get().ffmpegPath)
    ctx.state.encoder = enc.video
    ctx.state.encoderNote = enc.note
    return {
      settings: ctx.settings.get(),
      devices: ctx.watcher.devices(),
      platforms: { servers: {}, },
      encoder: { video: enc.video, note: enc.note },
      status: ctx.state.status,
      logs: ctx.state.logs.slice(-200),
      hasSecret: ctx.settings.get().stream.secretRef ? ctx.secrets.has(ctx.settings.get().stream.secretRef!) : false,
      v4l2: process.platform === 'linux' ? listV4l2Devices() : [],
      dshow: process.platform === 'win32'
        ? (await listDshowDevices(ctx.settings.get().ffmpegPath))
        : []
    }
  })

  ipcMain.handle('devices:refresh', async () => {
    const list = await ctx.watcher.tick()
    send('device:list', list)
    return list
  })

  ipcMain.handle('devices:select', (_e, serial: string) => {
    ctx.state.selectedSerial = serial
    const d = ctx.watcher.devices().find(x => x.serial === serial)
    return explainDevice(d)
  })

  ipcMain.handle('permission:openDevSettings', () => ctx.broker.openDevSettings())
  ipcMain.handle('permission:retry', async () => {
    const r = await ctx.broker.restartServer()
    const list = await ctx.watcher.tick()
    send('device:list', list)
    return { ...r, devices: list }
  })
  ipcMain.handle('permission:pair', (_e, hostPort: string, code: string) => ctx.broker.pair(hostPort, code))
  ipcMain.handle('permission:connect', (_e, hostPort: string) => ctx.broker.connect(hostPort))

  ipcMain.handle('settings:get', () => ctx.settings.get())

  ipcMain.handle('settings:save', (_e, patch: Partial<AppSettings>) => {
    const next = ctx.settings.save(patch)
    send('settings:changed', next)
    return next
  })

  ipcMain.handle('profile:save', (_e, p: Profile) => ctx.settings.upsertProfile(p))

  ipcMain.handle('profile:delete', (_e, id: string) => ctx.settings.deleteProfile(id))

  ipcMain.handle('session:start', (_e, profile: Profile, serial?: string) => {
    const s = serial ?? ctx.state.selectedSerial ?? ctx.watcher.devices().find(d => d.state === 'ready')?.serial
    ctx.scrcpy.start(profile, s)
    return ctx.state.status
  })

  ipcMain.handle('session:stop', () => { ctx.scrcpy.stop(); return ctx.state.status })
  ipcMain.handle('session:restart', (_e, profile: Profile, serial?: string) => {
    ctx.scrcpy.restart(profile, serial ?? ctx.state.selectedSerial)
    return ctx.state.status
  })
  ipcMain.handle('session:command', () => ctx.scrcpy.getArgs())

  ipcMain.handle('stream:start', async (_e, profile: Profile, settings: StreamSettings) => {
    const key = settings.secretRef ? ctx.secrets.get(settings.secretRef) : null
    if (!key) return { ok: false, message: 'Stream key belum disimpan.' }

    const platform = process.platform
    let input
    if (platform === 'linux') {
      const sink = profile.behavior.v4l2Sink ?? '/dev/video2'
      input = { driver: 'v4l2' as const, device: sink }
    } else if (platform === 'win32') {
      const names = await listDshowDevices(ctx.settings.get().ffmpegPath)
      const cam = pickVirtualCam(names)
      if (!cam) return { ok: false, message: 'OBS Virtual Camera tidak ditemukan. Pasang OBS lalu aktifkan virtual camera.' }
      input = { driver: 'dshow' as const, device: cam, audioDevice: pickLoopbackAudio(names) ?? undefined }
    } else {
      input = { driver: 'gdigrab' as const, device: 'desktop' }
    }
    ctx.stream.start(input, settings, key, profile.video.fps)
    return { ok: true }
  })

  ipcMain.handle('stream:stop', () => { ctx.stream.stop(); return true })

  ipcMain.handle('stream:setKey', (_e, key: string) => {
    const ref = 'stream.default'
    ctx.secrets.set(ref, key.trim())
    const s = ctx.settings.get().stream
    ctx.settings.save({ stream: { ...s, secretRef: ref } })
    return { ok: true, mask: ctx.secrets.maskedTail(ref) }
  })

  ipcMain.handle('stream:status', () => ({
    ...ctx.state.status,
    mask: ctx.settings.get().stream.secretRef ? ctx.secrets.maskedTail(ctx.settings.get().stream.secretRef!) : null
  }))

  ipcMain.handle('record:pick', async () => {
    const { dialog } = await import('electron')
    const r = await dialog.showSaveDialog({
      title: 'Simpan rekaman',
      defaultPath: `mirrorcast-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.mkv`,
      filters: [{ name: 'Matroska', extensions: ['mkv'] }, { name: 'MP4', extensions: ['mp4'] }]
    })
    return r.canceled ? null : r.filePath
  })

  ipcMain.handle('encoder:probe', () => probeEncoders(ctx.settings.get().ffmpegPath))

  ipcMain.handle('logs:clear', () => { ctx.state.logs = []; return true })

  ipcMain.handle('diag:run', async () => {
    const s = ctx.settings.get()
    const report = await collectDiagnostics(s.adbPath, s.scrcpyPath)
    log(`[diag] ${report.summary}`, 'app')
    return report
  })

  ipcMain.handle('diag:openLogs', async () => {
    const { shell } = await import('electron')
    const dir = app.getPath('userData')
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('log:renderer', (_e, source: string, line: string) => {
    log(`[renderer/${source}] ${line}`, 'app')
    return true
  })

  ipcMain.handle('preview:attach', async (_e, title: string) => {
    const w = ctx.getWindow()
    if (!w) return { ok: false, message: 'window tidak ada' }
    const { embedWindow } = await import('./core/embedder')
    const res = await embedWindow({
      parentHandle: w.getNativeWindowHandle(),
      windowTitle: title
    })
    log(`[preview] ${res.message}`, 'app')
    return res
  })

  ipcMain.handle('preview:detach', async () => {
    const { detachWindow } = await import('./core/embedder')
    return detachWindow()
  })

  ipcMain.handle('preview:info', async () => {
    const { embedderInfo } = await import('./core/embedder')
    return embedderInfo()
  })
}

