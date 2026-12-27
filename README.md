# MirrorCast Studio

GUI desktop untuk [scrcpy](https://github.com/Genymobile/scrcpy): colok HP, izinkan, atur FPS/resolusi/bitrate, lalu mirror, rekam, atau langsung live ke YouTube/Twitch/Facebook/custom RTMP.

## Download

Halaman rilis: **https://github.com/Lerr07/mirrorcast-studio/releases**

- **Windows** — `MirrorCast-Studio-0.1.2-win-x64.exe` (installer NSIS, x64). Semua yang dibutuhkan sudah di dalamnya: adb, scrcpy + scrcpy-server, ffmpeg.
- **Linux** — `MirrorCast-Studio-0.1.2-linux-x86_64.AppImage` (chmod +x lalu jalankan).

Kalau HP tidak muncul di tab Device, buka tab **Device** → **Jalankan Diagnosa**. Panel itu memeriksa env, adb, ADB Interface, dan driver Windows, lalu memberi tahu persis di tahap mana rantainya putus.

Installer Windows belum ditandatangani secara komersial, jadi SmartScreen/antivirus bisa memberi peringatan pertama kali ("More info" → "Run anyway"). Itu normal untuk build tanpa sertifikat code signing.

Windows butuh: driver ADB terpasang (biasanya otomatis) dan **OBS Studio** kalau mau live streaming (untuk OBS Virtual Camera).

## Preview tertanam

Di Windows, jendela scrcpy ditanam langsung ke panel preview aplikasi (Win32 `SetParent`),
jadi tidak ada jendela terpisah. Tombol **Lepas preview** mengembalikannya ke jendela sendiri.
Di Linux hanya jalan di X11 (butuh `xdotool`); di Wayland dan macOS preview tetap terpisah
karena OS tidak mengizinkan reparent jendela.

## Fitur

- Deteksi HP otomatis (USB & wireless) dengan panduan izin 3 langkah: aktifkan USB Debugging → tekan "Izinkan" pada dialog RSA di HP → siap.
- Notifikasi OS saat HP dicolok, saat menunggu izin, saat izin diterima, dan saat HP dicabut.
- Pengaturan resolusi, FPS, bitrate, codec (H.264/H.265/AV1), sumber audio.
- Mirror, rekam ke file (MP4/MKV), dan live streaming RTMP.
- Stream key disimpan terenkripsi lewat OS secure storage (DPAPI/Keychain), tidak pernah masuk log.
- Auto-reconnect encoder dengan backoff; deteksi gagal permanen (mis. stream key salah).
- Panel log menampilkan perintah scrcpy/ffmpeg yang benar-benar dijalankan.

## Batasan yang perlu diketahui

- Izin USB debugging tidak bisa di-bypass: itu dialog sistem Android. Aplikasi ini memandu dan otomatis lanjut begitu kamu menekan Izinkan.
- Streaming di Windows melewati **OBS Virtual Camera** (scrcpy tidak punya sink video native di Windows). Kalau OBS belum ada, tombol LIVE akan memberi tahu.
- TikTok tidak menyediakan RTMP publik. Gunakan LIVE dari app TikTok, atau TikTok LIVE Studio bila akunmu eligible, lalu masukkan key-nya di tab Custom RTMP.
- Aplikasi yang memblokir screen capture (Netflix, dsb.) akan tampil hitam. Itu batasan Android, bukan bug.

## Build dari source

```bash
npm ci
npm run dev          # mode development
npm test             # unit test argumen & parser
npm run build        # bundle main/preload/renderer
npx electron-builder --win    # butuh resources/bin/windows terisi
```

Binary yang di-bundle ada di `resources/bin/<os>/` (adb, scrcpy, ffmpeg). Folder itu diisi otomatis oleh workflow CI.

## Lisensi

MIT untuk kode aplikasi ini. scrcpy (Apache-2.0), adb/platform-tools (Apache-2.0), dan ffmpeg (LGPL/GPL sesuai build) tetap milik proyek masing-masing.
