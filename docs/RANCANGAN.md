# Rancangan Aplikasi — "MirrorCast Studio"

GUI desktop untuk scrcpy: colok HP → muncul izin mirroring → atur FPS/resolusi/bitrate → langsung live ke YouTube/TikTok/Twitch/custom RTMP.

Versi dokumen: 1.0 (rancangan, belum implementasi)
Target platform: Windows 10/11 (utama), Linux (bonus), macOS (fase 3)
Stack: Electron + React + TypeScript, proses native: adb, scrcpy, ffmpeg

---

## 1. Tujuan & Ruang Lingkup

Masalah sekarang: scrcpy powerful tapi CLI-only. User harus hafal flag, tidak ada feedback
saat HP minta izin, dan tidak ada jalur langsung ke platform live.

Yang dibangun:

1. Deteksi HP otomatis (USB & wireless) + alur perizinan yang jelas dan terpandu.
2. Panel pengaturan visual: resolusi, FPS, bitrate, codec, audio, orientasi, crop.
3. Satu tombol: Mirror / Record / Live.
4. Output streaming ke platform (RTMP/SRT) dengan preset per platform.
5. Semua opsi tersimpan sebagai profil, bisa di-export/import.

Non-tujuan (fase awal): editing video, multi-device simultan, kontrol file manager Android,
root-based features.

---

## 2. Arsitektur

```
┌────────────────────────────── Electron App ──────────────────────────────┐
│  Renderer (React UI)                                                     │
│   Dashboard · Device · Video/Audio · Output · Logs                       │
│        │  IPC (contextBridge, typed)                                     │
│  Main Process (Node/TS)                                                  │
│   ├─ DeviceWatcher     : polling `adb devices -l` + hotplug (WM_DEVICECHANGE)│
│   ├─ PermissionBroker  : state machine izin USB debugging / wireless      │
│   ├─ ScrcpyRunner      : spawn scrcpy, parse stderr, restart, stop        │
│   ├─ SinkManager       : v4l2 / OBS virtual cam / file                    │
│   ├─ EncoderManager    : spawn ffmpeg, pilih encoder HW/SW, health check  │
│   ├─ ProfileStore      : electron-store (JSON), schema zod                │
│   └─ SecretStore       : safeStorage (DPAPI/Keychain) untuk stream key    │
└──────────────────────────────────────────────────────────────────────────┘
        │                    │                      │
     adb server          scrcpy.exe              ffmpeg.exe
        │                    │                      │
   HP Android  ── video/audio ──► scrcpy ──► sink ──► ffmpeg ──► RTMP/SRT
```

Prinsip: aplikasi TIDAK menulis ulang protokol scrcpy. Kita orkestrasi binary resmi
(scrcpy + adb) dan ffmpeg. Kalau scrcpy update, kita tinggal update bundled binary.

Poin penting transport video ke enkoder:

- Linux: `scrcpy --v4l2-sink=/dev/videoN --no-playback` (dukungan native).
- Windows/macOS: tidak ada v4l2. Jalur yang dipakai: scrcpy jendela → OBS Virtual Camera
  (dikendalikan via obs-websocket) ATAU scrcpy `--record` ke MKV yang dibaca ffmpeg
  (mode "record & relay", latensi lebih tinggi, dipakai kalau OBS tidak terpasang).
- Alternatif lanjutan (fase 3): pakai scrcpy server + socket video langsung, decode/encode
  sendiri. Ini yang bikin latensi paling rendah tapi butuh kerja paling banyak.

---

## 3. Alur Perizinan (bagian paling penting buat Jack)

Ada 3 gerbang izin yang berbeda, dan user harus dibimbing satu per satu:

Gerbang A — USB debugging di HP
- Kalau `adb devices` balas "no permissions" / device tidak muncul:
  UI menampilkan kartu "Aktifkan Opsi Pengembang → USB Debugging" dengan gambar langkah.
- Tombol "Buka Pengaturan Developer" → `adb shell am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS`.
  (Butuh adb minimal sudah authorized; kalau belum, tampilkan panduan manual.)

Gerbang B — Dialog "Allow USB debugging?" di HP
- Setelah mode debugging nyala, HP menampilkan dialog RSA fingerprint + "Always allow from this computer".
- Aplikasi mendeteksi status `unauthorized` dan menampilkan overlay:
  "Lihat layar HP kamu — tekan Izinkan" + animasi + tombol ulangi + auto-retry tiap 1.5 s.
- Setelah authorize, simpan fingerprint adb key supaya tidak muncul lagi.

Gerbang C — Izin media/audio (kalau perlu audio forwarding)
- `scrcpy --audio-source=mic` butuh izin mikrofon di sisi Android (prompt muncul di HP).
- App menampilkan instruksi + tombol "Test audio" untuk verifikasi level.

Jalur nirkabel (Android 11+), dua mode:
- Pairing manual: user buka "Wireless debugging → Pair with code", masukkan IP:port + 6 digit
  kode ke app, kita jalankan `adb pair ip:port code` lalu `adb connect ip:port`.
- QR pairing (Android 13+): app membuat payload pairing dan menampilkan QR, user scan dari HP.
  Payload = `WIFI:T:ADB;S:<service_name>;P:<password>;;`.

State machine DeviceWatcher:

```
ABSENT → CONNECTING → UNAUTHORIZED ─┬─► AUTHORIZED ─► READY
   ▲          │                     │        │
   └──────────┴────── ERROR ◄───────┘        └─► MIRRORING / STREAMING
```
Setiap transisi memicu notifikasi in-app (toast di kanan bawah) + OS notification kalau
jendela sedang minimize. Ini yang bikin "colok HP → langsung ada pemberitahuan izin".

---

## 4. Layar & Wireframe

### 4.1 Dashboard
```
┌ MirrorCast Studio ──────────────────────────────── [−][□][×] ┐
│ ● Device: Redmi Note 12 (adb · USB)      [Refresh] [⚙]      │
│ ┌───────────────┐  ┌─────────────────────────────────────┐  │
│ │  PREVIEW      │  │ Resolusi   [1080p ▾]   (native/max) │  │
│ │  (scrcpy win) │  │ FPS        [60 ▾]                   │  │
│ │  atau placeholder│ Bitrate   [8 Mbps ▬▬▬▬●───]         │  │
│ └───────────────┘  │ Codec     ( )H264  ( )H265  ( )AV1  │  │
│                    │ Audio     [x] Forward  Src[output▾]│  │
│                    │ Orientasi [Auto ▾]  Crop [off]      │  │
│                    └─────────────────────────────────────┘  │
│ [ MULAI MIRROR ]  [ REKAM ]  [ LIVE ▸ ]                      │
│ Log: 12:01:03 scrcpy server v3.x started...                  │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 Panel Device
Daftar device (USB, wireless, tersimpan), tombol connect/pair, info model/Android/resolusi native,
tombol "Putuskan", "Simpan sebagai device favorit".

### 4.3 Panel Output
- Kartu platform: YouTube, TikTok, Twitch, Facebook, Custom.
- Per platform: nama, server URL (read-only preset), stream key (password field),
  tombol "Test koneksi", indikator bitrate/health, tombol copy kunci.
- Preset otomatis mengisi resolusi/FPS/bitrate yang direkomendasikan platform.

### 4.4 Panel Lanjutan
Turn screen off, keep awake, show touches, no control, OTG mode, camera mirroring
(video-source=camera), new-display (virtual display), record path & format.

### 4.5 Logs
Stream stderr scrcpy + ffmpeg, filter level, tombol "Copy command" (lihat CLI yang dijalankan —
penting untuk debug dan untuk user yang ingin belajar).

---

## 5. Pemetaan UI → CLI scrcpy

| UI | Flag scrcpy |
|---|---|
| Resolusi 1080p / 720p / native | `--max-size=1920` / `1280` / `0` |
| FPS 60 / 30 / 15 | `--max-fps=60` |
| Bitrate 8 Mbps | `--video-bit-rate=8M` |
| Codec H264/H265/AV1 | `--video-codec=h264` / `h265` / `av1` |
| Audio forward | `--audio-source=output` (default) atau `playback`/`mic` |
| No audio | `--no-audio` |
| Turn screen off | `--turn-screen-off` |
| Keep awake | `--stay-awake` |
| Show touches | `--show-touches` |
| View only | `--no-control` |
| Kiosk fullscreen | `--fullscreen --always-on-top` |
| Record | `--record=out.mkv --record-format=mkv` |
| Tanpa jendela (sink) | `--no-playback` (+ `--v4l2-sink=/dev/videoN`) |
| Wireless | `--tcpip=ip:port` / `adb connect` |
| Kamera sebagai webcam | `--video-source=camera --camera-size=1920x1080` |
| Virtual display | `--new-display=1920x1080 --start-app=<pkg>` |

Contoh perintah yang di-generate (mode LIVE, Windows, via OBS cam):
```
adb -s <serial> shell settings put global stay_on_while_plugged_in 3
scrcpy -s <serial> --max-size=1920 --max-fps=60 --video-bit-rate=8M \
       --video-codec=h264 --no-audio --window-title="MC:Preview"
ffmpeg -f dshow -i video="OBS Virtual Camera" -f dshow -i audio="<loopback>" \
       -c:v libx264 -preset veryfast -tune zerolatency -b:v 8M -maxrate 8M -bufsize 16M \
       -g 120 -pix_fmt yuv420p -c:a aac -b:a 160k -ar 44100 -f flv rtmp://a.rtmp.youtube.com/live2/<KEY>
```

---

## 6. Modul Streaming

### 6.1 Preset platform
| Platform | Endpoint | Catatan |
|---|---|---|
| YouTube | `rtmp://a.rtmp.youtube.com/live2` | butuh akun verified, stream key dari Studio |
| YouTube backup | `rtmp://b.rtmp.youtube.com/live2?backup=1` | stream kedua |
| Twitch | `rtmp://live.twitch.tv/app` | key dari dashboard |
| Facebook | `rtmps://live-api-s.facebook.com:443/rtmp/` | TLS |
| TikTok | **tidak ada RTMP publik** | lihat 6.3 |
| Custom | user input | RTMP/RTMPS/SRT |

### 6.2 Pipeline enkoder
- Pilih encoder otomatis: NVENC → QSV → AMF → libx264 (deteksi via `ffmpeg -encoders`).
- Mode "low latency": `-tune zerolatency -preset veryfast -g <2×fps>`, buffer minimal.
- Health monitor: parse progress ffmpeg (fps, bitrate, dropped frames) → tampilkan grafik kecil.
- Auto-reconnect: kalau ffmpeg exit code != 0 atau tidak ada data 5 s, restart dengan backoff
  (1s, 2s, 4s, ..., max 30s) sambil mempertahankan scrcpy tetap jalan.
- Audio: loopback sistem (WASAPI loopback di Windows via dshow "Stereo Mix" atau
  `-f dshow -i audio="virtual-audio-capturer"`), atau audio dari HP (`--audio-source=output`).
  Fase 2: mix keduanya.

### 6.3 TikTok — realitanya
TikTok tidak membuka RTMP untuk umum. Tiga jalur realistis:
1. TikTok LIVE langsung dari HP (paling stabil, kualitas terbaik) — app cuma jadi remote:
   buka app TikTok di HP, mulai LIVE, lalu app menampilkan preview + kontrol.
2. TikTok LIVE Studio (desktop, undangan/eligibility) → punya stream key sendiri →
   masuk ke kategori "Custom RTMP" kita.
3. Screen-share ke OBS lalu OBS yang push (kalau akun punya akses RTMP pihak ketiga).
Aplikasi harus jujur menampilkan status akses akun, bukan menjanjikan tombol ajaib.

---

## 7. Data & Profil

```ts
type Profile = {
  id: string; name: string;
  video: { maxSize: 0|1280|1920|2560; fps: 15|30|60; bitrateMbps: number;
           codec: 'h264'|'h265'|'av1'; orientation: 'auto'|'portrait'|'landscape'; crop?: string };
  audio: { enabled: boolean; source: 'output'|'playback'|'mic'|'none'; codec: 'aac'|'opus' };
  device: { serial?: string; preferWireless: boolean };
  output: { kind: 'mirror'|'record'|'stream'; platform: string; server?: string;
            qualityPreset: 'low'|'balanced'|'high' };
  extras: { turnScreenOff: boolean; stayAwake: boolean; showTouches: boolean; noControl: boolean };
};
```
Stream key TIDAK masuk JSON profil; disimpan terpisah di SecretStore (DPAPI/Keychain),
profil hanya menyimpan referensi `secretRef`.

Lokasi file:
- Windows: `%APPDATA%/MirrorCast/profiles/*.json`, `%APPDATA%/MirrorCast/logs/`
- Linux: `~/.config/mirrorcast/`

---

## 8. Struktur Proyek

```
scrcpy-studio/
├─ package.json                 (electron-vite, electron-builder)
├─ src/
│  ├─ main/
│  │  ├─ index.ts               bootstrap, single-instance, tray
│  │  ├─ ipc.ts                 typed IPC contract
│  │  ├─ devices/               watcher.ts, adb.ts, pairing.ts
│  │  ├─ permissions/           broker.ts (state machine), notifier.ts
│  │  ├─ scrcpy/                runner.ts, args.ts, parser.ts
│  │  ├─ sinks/                 v4l2.ts, obs.ts, fileRelay.ts, index.ts
│  │  ├─ stream/                ffmpeg.ts, encoderProbe.ts, presets.ts, reconnect.ts
│  │  └─ store/                 profiles.ts, secrets.ts
│  ├─ preload/index.ts
│  └─ renderer/                 React + Tailwind + zustand
│     ├─ pages/  Dashboard · Device · Output · Advanced · Logs
│     └─ components/ DeviceCard · PermissionOverlay · QualitySliders · StreamBar
├─ resources/bin/               adb, scrcpy, ffmpeg (per-OS, di-bundle)
└─ docs/RANCANGAN.md
```

IPC contract contoh:
```ts
interface Api {
  devices: { list(): Promise<Device[]>; onState(cb: (s: DeviceState) => void): void };
  session: { start(p: Profile): Promise<SessionId>; stop(): Promise<void> };
  stream:  { start(p: Profile, key: string): Promise<void>; stop(): Promise<void> };
  permissions: { openDevSettings(serial: string): Promise<void>; retry(serial: string): Promise<void> };
}
```

---

## 9. Roadmap

Fase 0 — Spike (1–2 hari)
- Buktikan: spawn scrcpy, parse `adb devices`, path sink → ffmpeg → rtmp ke YouTube test.

Fase 1 — MVP (1 minggu)
- Electron shell, Dashboard, deteksi device, PermissionOverlay 3 gerbang.
- Slider resolusi/FPS/bitrate, start/stop mirror, rekam ke file, copy CLI.
- Notifikasi OS saat device terhubung.

Fase 2 — Streaming (3–5 hari)
- Preset YouTube/Twitch/Facebook/custom, simpan key aman, health monitor, auto-reconnect.
- Sink OBS virtual cam (Windows) + v4l2 (Linux).

Fase 3 — Polish (1 minggu)
- Profil & import/export, wireless pairing (kode + QR), audio mixing, multi-device,
  tray + auto-start, auto-update (electron-updater), installer NSIS.

Fase 4 — Opsional
- SRT, multiple output bersamaan (YouTube + Twitch), scene/layout (overlay kamera),
  integrasi TikTok LIVE Studio.

---

## 10. Risiko & Catatan Teknis

- Auto-accept izin USB debugging TIDAK mungkin (by design Android). Yang bisa dilakukan:
  membuat prompt-nya sangat jelas, auto-retry, dan menyimpan fingerprint supaya sekali saja.
- Sink virtual kamera di Windows butuh OBS (atau driver VCam lain). Ini dependency eksternal;
  app harus mendeteksi dan menawarkan instalasi terpandu, plus mode fallback record-relay.
- Beberapa app (Netflix, DRM) akan hitam di scrcpy. Tampilkan penjelasan, jangan diakali.
- Audio dari HP (Android 11+) kadang tertinggal dari video; siapkan offset audio
  (`ffmpeg -itsoffset`) yang bisa diatur user.
- Encoding 1080p60 butuh hardware encoder; kalau hanya libx264, otomatis turunkan preset
  dan beri peringatan CPU.
- Antivirus bisa memblokir adb/scrcpy bundled → pakai code signing di installer final.
- Latensi jalur "record-relay" bisa 1–3 s; itu bukan jalur default, hanya fallback.

---

## 11. Definisi Selesai (MVP)

1. Colok HP → dalam 3 s muncul kartu izin yang benar sesuai status (no-dev / unauth / ready).
2. Ubah FPS & resolusi saat mirror berjalan → sesi restart dengan nilai baru tanpa crash.
3. Rekam 5 menit ke MKV, file valid dibuka VLC.
4. Push ke YouTube unlisted dengan stream key dummy (atau akun test) → status "live" terdeteksi.
5. Semua perintah yang dijalankan terlihat di panel Log & bisa dicopy.
