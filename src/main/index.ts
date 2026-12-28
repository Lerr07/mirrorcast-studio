import { app, BrowserWindow, safeStorage, nativeImage, Tray, Menu, shell } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { SettingsStore, SecretStore } from './core/settings'
import { DeviceWatcher } from './core/deviceWatcher'
import { PermissionBroker } from './core/permissionBroker'
import { MirrorSuite } from './core/mirrorSuite'
import { registerIpc, type Ctx } from './ipc'
import { resolveBinary } from './core/bins'
import { startStaticServer } from './core/staticServer'

let win: BrowserWindow | null = null
let tray: Tray | null = null

/**
 * The renderer is served over loopback HTTP, not `file://` and not a custom scheme.
 *
 * Chromium's HTMLMediaElement::IsSafeToLoadURL refuses `blob:` media URLs on both
 * file:// and custom-scheme origins — measured here as
 * `MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check`, with the page
 * on mcapp://app and MediaSource.isTypeSupported() returning true. A plain
 * http://127.0.0.1 origin is the one origin where blob: media URLs load, which is
 * what MediaSource needs. The listener binds loopback only and serves exactly the
 * built renderer directory.
 */
let appOrigin = ''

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

/** Options for every decoding ffmpeg child. */
const suite = new MirrorSuite({
  getScrcpyPath: () => settings.get().scrcpyPath,
  getFfmpegPath: () => settings.get().ffmpegPath,
  getEncoder: () => ctx.state.encoder,
  onLog: (line, source) => {
    const entry = { t: Date.now(), source, line }
    ctx.state.logs.push(entry)
    if (ctx.state.logs.length > 800) ctx.state.logs.splice(0, 300)
    win?.webContents.send('log:line', entry)
  },
  onStatus: s => {
    ctx.state.status = s
    win?.webContents.send('session:status', s)
  },
  onPreviewInit: init => {
    // ArrayBuffer survives the IPC boundary; a Buffer would arrive as a mangled
    // typed-array view on some Electron/Node combinations.
    const ab = init.initSegment.buffer.slice(
      init.initSegment.byteOffset,
      init.initSegment.byteOffset + init.initSegment.byteLength
    )
    win?.webContents.send('preview:init', {
      mime: init.mime,
      width: init.width,
      height: init.height,
      initSegment: ab
    })
  },
  onPreviewData: chunk => {
    const ab = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength)
    win?.webContents.send('preview:data', ab)
  },
  onPreviewState: (status, message) => {
    win?.webContents.send('preview:state', { status, message })
  },
  onStreamState: (state, extra) => {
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
  suite,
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
      sandbox: false,
      // Preview frames arrive as ArrayBuffers over IPC; keep the renderer awake
      // while a stream is running instead of letting Chromium throttle it.
      backgroundThrottling: false
    }
  })
  win.setMenuBarVisibility(false)

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    // Served by the loopback HTTP server started in whenReady().
    void win.loadURL(`${appOrigin}/index.html`)
  }

  win.on('closed', () => { win = null })
  win.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' } })
}

function createTray(): void {
  tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('MirrorCast Studio')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Buka MirrorCast', click: () => { if (win) win.show(); else createWindow() } },
    { type: 'separator' },
    { label: 'Stop mirror', click: () => { suite.stop() } },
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
    // Always prefer the binaries shipped next to this build. A settings.json
    // from an older install can point into a temp folder that no longer exists.
    const resolved = await resolveBinary(app.isPackaged, process.resourcesPath, join(__dirname, '../../resources/bin'))
    settings.reconcileBinaries({
      adb: resolved.adb,
      scrcpy: resolved.scrcpy,
      ffmpeg: resolved.ffmpeg
    })
    for (const [name, p] of Object.entries(resolved)) {
      if (!existsSync(p)) console.error(`[boot] ${name} missing at ${p}`)
    }

    process.env.MIRRORCAST_PACKAGED = String(app.isPackaged)

    if (!process.env.ELECTRON_RENDERER_URL) {
      const srv = await startStaticServer(join(__dirname, '../renderer'))
      appOrigin = srv.origin
      app.on('before-quit', () => { void srv.close() })
    }

    registerIpc(ctx)
    watcher.start()
    createWindow()
    createTray()

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })

    // Test hook: go live without touching the UI. Uses the real secret store and
    // the real StreamSettings path, so this covers key handling too.
    if (process.env.MC_GOLIVE) {
      setTimeout(() => {
        try {
          const s = settings.get().stream
          const server = process.env.MC_GOLIVE_SERVER || s.server
          const key = process.env.MC_GOLIVE_KEY || 'TESTKEY'
          secrets.set('stream.default', key)
          const next = settings.save({ stream: { ...s, platform: 'custom', server, secretRef: 'stream.default' } })
          const r = suite.goLive(next.stream, key)
          console.log('[test] golive', JSON.stringify({ server, ok: r.ok, message: r.message }))
          // Mirror every stream state transition into stdout so a headless run
          // can be checked without a screenshot.
          setInterval(() => {
            const st = ctx.state.status
            console.log(`[test] status stream=${st.stream} reconnects=${st.reconnects ?? 0} msg=${st.message ?? ''}`)
          }, 3000)
          // Stream-leg failures are only visible in the app's log buffer.
          if (process.env.MC_GOLIVE_DUMPLOG) {
            setInterval(() => {
              for (const l of ctx.state.logs.slice(-12)) console.log(`[log] ${l.source} ${l.line}`.slice(0, 300))
              ctx.state.logs = []
            }, 5000)
          }
        } catch (err) {
          console.error('[test] golive failed', err)
        }
      }, Number(process.env.MC_GOLIVE_DELAY ?? 5000))
    }

    // Dump renderer state at a fixed delay (used by the live test).
    if (process.env.MC_DUMP && process.env.MC_DUMP_AT) {
      setTimeout(async () => {
        try {
          const { writeFileSync } = await import('node:fs')
          const dump = await win!.webContents.executeJavaScript(`JSON.stringify({
            video: (()=>{const v=document.querySelector('video');if(!v)return null;return {w:v.videoWidth,h:v.videoHeight,t:+v.currentTime.toFixed(2),ready:v.readyState,err:v.error&&v.error.code+':'+v.error.message}})(),
            text: document.body.innerText.slice(0,1200)
          })`)
          writeFileSync(process.env.MC_DUMP!, dump)
          console.log('dump saved')
        } catch (e) { console.error('dump failed', e) }
      }, Number(process.env.MC_DUMP_AT))
    }

    // Test hook: start the pipeline without a phone (used with MIRRORCAST_FAKE_SCRCPY
    // to exercise main → ffmpeg → IPC → MediaSource end to end).
    if (process.env.MC_AUTOSTART) {
      const delay = Number(process.env.MC_AUTOSTART_DELAY ?? 2500)
      setTimeout(() => {
        const r = suite.start(settings.activeProfile(), 'FAKEDEVICE')
        console.log('[test] autostart', JSON.stringify(r))
      }, delay)
    }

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
              text: document.body.innerText.slice(0,3000),
              cards: [...document.querySelectorAll('.card')].length,
              tabs: [...document.querySelectorAll('.tab')].map(t=>[t.textContent, t.className]),
              video: (()=>{const v=document.querySelector('video');if(!v)return null;const b=v.buffered;const ranges=[];for(let i=0;i<b.length;i++)ranges.push([+b.start(i).toFixed(2),+b.end(i).toFixed(2)]);return {w:v.videoWidth,h:v.videoHeight,t:+v.currentTime.toFixed(2),ready:v.readyState,net:v.networkState,paused:v.paused,muted:v.muted,ended:v.ended,rs:v.readyState,err:v.error&&v.error.code+':'+v.error.message,buffered:ranges}})(),
              ms: (()=>{const m=window.__mcMs;if(!m)return null;return {ready:m.readyState,dur:m.duration,src:m.sourceBuffers.length}})(),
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
    watcher.stop()
    suite.stop()
    setTimeout(() => app.exit(0), 120)
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') { /* keep tray alive */ } })
}
