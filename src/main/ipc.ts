import { ipcMain, Notification, app } from 'electron'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSettings, DeviceInfo, Profile, SessionStatus, StreamSettings } from '../shared/types'
import { DeviceWatcher } from './core/deviceWatcher'
import { PermissionBroker, explainDevice } from './core/permissionBroker'
import { MirrorSuite } from './core/mirrorSuite'
import { SettingsStore, SecretStore } from './core/settings'
import { probeEncoders } from './core/ffmpegProbe'
import { listV4l2Devices } from './core/v4l2'
import { listDshowDevices } from './core/sinks'
import { collectDiagnostics } from './core/diagnostics'

export interface Ctx {
  getWindow: () => Electron.BrowserWindow | null
  settings: SettingsStore
  secrets: SecretStore
  watcher: DeviceWatcher
  broker: PermissionBroker
  suite: MirrorSuite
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
    const entry = { t: Date.now(), source, line }
    ctx.state.logs.push(entry)
    if (ctx.state.logs.length > 800) ctx.state.logs.splice(0, 300)
    send('log:line', entry)
  }

  // ── preview: ffmpeg fMP4 bytes → renderer MediaSource ──────────────────────
  ctx.suite.on('permission', () => {
    const d = ctx.watcher.devices().find(x => x.serial === ctx.state.selectedSerial)
    const rep = explainDevice(d)
    notify(rep.title, rep.detail)
    send('permission:changed', rep)
  })

  // ── device events → UI + OS notification ───────────────────────────────────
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
      const r = ctx.suite.start(ctx.settings.activeProfile(), d.serial)
      if (!r.ok) log(`[app] autostart gagal: ${r.message}`, 'app')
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

  // ── app ────────────────────────────────────────────────────────────────────
  ipcMain.handle('app:bootstrap', async () => {
    void ctx.watcher.tick()
    const enc = await probeEncoders(ctx.settings.get().ffmpegPath)
    ctx.state.encoder = enc.video
    ctx.state.encoderNote = enc.note
    const s = ctx.settings.get()
    return {
      settings: s,
      devices: ctx.watcher.devices(),
      encoder: { video: enc.video, note: enc.note },
      status: ctx.state.status,
      logs: ctx.state.logs.slice(-200),
      hasSecret: s.stream.secretRef ? ctx.secrets.has(s.stream.secretRef) : false,
      v4l2: process.platform === 'linux' ? listV4l2Devices() : [],
      dshow: process.platform === 'win32' ? await listDshowDevices(s.ffmpegPath) : [],
      platform: process.platform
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

  // ── mirror + preview ───────────────────────────────────────────────────────
  ipcMain.handle('session:start', (_e, profile: Profile, serial?: string) => {
    const s = serial ?? ctx.state.selectedSerial ?? ctx.watcher.devices().find(d => d.state === 'ready')?.serial
    const r = ctx.suite.start(profile, s)
    return { ...r, status: ctx.suite.getStatus() }
  })
  ipcMain.handle('session:stop', () => { ctx.suite.stop(); return ctx.suite.getStatus() })
  ipcMain.handle('session:restart', (_e, profile: Profile, serial?: string) => {
    const r = ctx.suite.start(profile, serial ?? ctx.state.selectedSerial)
    return { ...r, status: ctx.suite.getStatus() }
  })
  ipcMain.handle('session:status', () => ctx.suite.getStatus())
  ipcMain.handle('preview:state', () => ({
    bytes: ctx.suite.previewByteCount,
    running: ctx.suite.isRunning
  }))

  // ── stream ─────────────────────────────────────────────────────────────────
  const streamStatus = () => {
    const s = ctx.settings.get().stream
    return {
      state: ctx.state.status.stream,
      message: ctx.state.status.message,
      reconnects: ctx.state.status.reconnects ?? 0,
      mask: s.secretRef ? ctx.secrets.maskedTail(s.secretRef) : null
    }
  }

  ipcMain.handle('stream:start', async (_e, settings: StreamSettings) => {
    const key = settings.secretRef ? ctx.secrets.get(settings.secretRef) : null
    if (!key) return { ok: false, message: 'Stream key belum disimpan. Buka tab Output dan simpan key dulu.' }
    const r = ctx.suite.goLive(settings, key)
    return { ...r, status: streamStatus() }
  })
  ipcMain.handle('stream:stop', () => { ctx.suite.stopStream(); return true })
  ipcMain.handle('stream:status', () => streamStatus())
  ipcMain.handle('stream:setKey', (_e, key: string) => {
    const ref = 'stream.default'
    ctx.secrets.set(ref, key.trim())
    const s = ctx.settings.get().stream
    ctx.settings.save({ stream: { ...s, secretRef: ref } })
    return { ok: true, mask: ctx.secrets.maskedTail(ref) }
  })

  // ── misc ───────────────────────────────────────────────────────────────────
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
  ipcMain.handle('logs:save', () => {
    try {
      const dir = app.getPath('userData')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `mirrorcast-${Date.now()}.log`)
      writeFileSync(file, ctx.state.logs.map(l => `${new Date(l.t).toISOString()} ${l.source} ${l.line}`).join('\n'))
      send('logs:saved', file)
      return file
    } catch (err) { return `gagal menyimpan log: ${(err as Error).message}` }
  })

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
}
