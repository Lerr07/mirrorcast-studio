import { app, BrowserWindow, safeStorage, nativeImage, Tray, Menu, shell } from 'electron'
import { join } from 'node:path'
import { SettingsStore, SecretStore } from './core/settings'
import { DeviceWatcher } from './core/deviceWatcher'
import { PermissionBroker } from './core/permissionBroker'
import { ScrcpyRunner } from './core/scrcpyRunner'
import { StreamRunner } from './core/streamRunner'
import { registerIpc, type Ctx } from './ipc'
import { resolveBinary } from './core/bins'

let win: BrowserWindow | null = null
let tray: Tray | null = null

// Chromium refuses to start its sandbox as root (common inside containers/CI).
if (typeof process.getuid === 'function' && process.getuid() === 0) {
  app.commandLine.appendSwitch('no-sandbox')
  app.disableHardwareAcceleration()
}

const userData = app.getPath('userData')

const settings = new SettingsStore(SettingsStore.defaultPath(app.getPath('appData')))
const enc = (s: string) => safeStorage.isEncryptionAvailable()
  ? safeStorage.encryptString(s).toString('base64')
  : Buffer.from(s, 'utf8').toString('base64')
const dec = (s: string) => safeStorage.isEncryptionAvailable()
  ? safeStorage.decryptString(Buffer.from(s, 'base64'))
  : Buffer.from(s, 'base64').toString('utf8')
const secrets = new SecretStore(join(userData, 'secrets.json'), enc, dec)

const watcher = new DeviceWatcher(() => settings.get().adbPath)
const broker = new PermissionBroker(() => settings.get().adbPath, () => ctx.state.selectedSerial)
const stream = new StreamRunner({
  getFfmpegPath: () => settings.get().ffmpegPath,
  getEncoder: () => ctx.state.encoder,
  onLog: (line, source) => {
    ctx.state.logs.push({ t: Date.now(), source, line })
    win?.webContents.send('log:line', { t: Date.now(), source, line })
  },
  onState: (state, extra) => {
    ctx.state.status = { ...ctx.state.status, stream: state, ...(extra ?? {}) }
    win?.webContents.send('session:status', ctx.state.status)
  },
  onProgress: p => win?.webContents.send('stream:progress', p)
})

const ctx: Ctx = {
  getWindow: () => win,
  settings,
  secrets,
  watcher,
  broker,
  scrcpy: null as unknown as ScrcpyRunner,
  stream,
  state: { encoder: 'libx264', encoderNote: 'probing', status: { scrcpy: 'idle', stream: 'idle', reconnects: 0 }, logs: [] }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#0d1014',
    title: 'MirrorCast Studio',
    icon: nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')).isEmpty()
      ? undefined
      : join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.setMenuBarVisibility(false)

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.on('resize', () => {
    void import('./core/embedder').then(m => m.resizePreview())
  })
  win.on('closed', () => { win = null })
  win.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' } })
}

function createTray(): void {
  tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('MirrorCast Studio')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Buka MirrorCast', click: () => { if (win) win.show(); else createWindow() } },
    { type: 'separator' },
    { label: 'Stop mirror', click: () => { ctx.scrcpy.stop(); ctx.stream.stop() } },
    { label: 'Keluar', click: () => { app.exit(0) } }
  ]))
  tray.on('click', () => { if (win) win.isVisible() ? win.hide() : win.show(); else createWindow() })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus() } })

  void app.whenReady().then(async () => {
    // point the binaries at the bundled copies when running from a packaged app
    const resolved = await resolveBinary(app.isPackaged, process.resourcesPath, join(__dirname, '../../resources/bin'))
    settings.save({
      adbPath: settings.get().adbPath === 'adb' ? resolved.adb : settings.get().adbPath,
      scrcpyPath: settings.get().scrcpyPath === 'scrcpy' ? resolved.scrcpy : settings.get().scrcpyPath,
      ffmpegPath: settings.get().ffmpegPath === 'ffmpeg'
        ? (resolved.ffmpeg || settings.get().ffmpegPath)
        : settings.get().ffmpegPath
    })

    process.env.MIRRORCAST_PACKAGED = String(app.isPackaged)
    registerIpc(ctx)
    watcher.start()
    createWindow()
    createTray()

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })

    // headless smoke test hook: MC_SHOT=/path/to.png renders once and exits
    if (process.env.MC_SHOT) {
      const delay = Number(process.env.MC_SHOT_DELAY ?? 3500)
      setTimeout(async () => {
        if (process.env.MC_CLICK) {
          try {
            await win!.webContents.executeJavaScript(
              `[...document.querySelectorAll('${process.env.MC_CLICK}')].forEach(e=>e.dispatchEvent(new MouseEvent('click',{bubbles:true})))`)
            await new Promise(r => setTimeout(r, 900))
          } catch (e) { console.error('click failed', e) }
        }
        try {
          const img = await win!.webContents.capturePage()
          const { writeFileSync } = await import('node:fs')
          writeFileSync(process.env.MC_SHOT!, img.toPNG())
          console.log('shot saved', process.env.MC_SHOT)
        } catch (e) { console.error('shot failed', e) }
        if (process.env.MC_DUMP) {
          try {
            const { writeFileSync } = await import('node:fs')
            const dump = await win!.webContents.executeJavaScript(`JSON.stringify({
              text: document.body.innerText.slice(0,2000),
              side: getComputedStyle(document.querySelector('.side')||document.body).backgroundColor,
              sideRect: (document.querySelector('.logs')||{getBoundingClientRect:()=>({width:0,height:0})}).getBoundingClientRect(),
              cards: [...document.querySelectorAll('.card')].length,
              tabs: [...document.querySelectorAll('.tab')].map(t=>[t.textContent, t.className]),
              btnColor: getComputedStyle(document.querySelector('button.primary')||document.body).backgroundColor,
              bodyBg: getComputedStyle(document.body).backgroundColor,
              errors: (window.__errs||[])
            })`)
            writeFileSync(process.env.MC_DUMP, dump)
            console.log('dump saved')
          } catch (e) { console.error('dump failed', e) }
        }
        app.exit(0)
      }, delay)
    }
  })

  app.on('before-quit', () => {
    void import('./core/embedder').then(m => m.detachWindow())
    watcher.stop()
    ctx.scrcpy.stop()
    stream.stop()
    setTimeout(() => app.exit(0), 120)
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') { /* keep tray alive */ } })
}
