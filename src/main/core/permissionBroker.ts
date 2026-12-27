import { run } from './proc'
import type { DeviceInfo } from '../../shared/types'

export type PermissionGate = 'none' | 'usb-debugging' | 'rsa-dialog' | 'udev' | 'media-audio'

export interface PermissionReport {
  gate: PermissionGate
  title: string
  detail: string
  actions: Array<'open-dev-settings' | 'retry' | 'wireless-pair' | 'open-udev-help'>
}

/** Turns a raw device state into something the UI can render as a guided step. */
export function explainDevice(d: DeviceInfo | undefined): PermissionReport {
  if (!d) {
    return {
      gate: 'usb-debugging',
      title: 'Tidak ada HP terdeteksi',
      detail:
        'Colok HP pakai kabel data, pilih mode "Transfer file (MTP)". Di HP: Pengaturan → Tentang HP → ' +
        'ketuk "Nomor Build" 7x → kembali → Opsi Pengembang → aktifkan "USB Debugging".',
      actions: ['retry', 'wireless-pair']
    }
  }
  if (d.state === 'unauthorized') {
    if (d.reason?.includes('udev')) {
      return {
        gate: 'udev',
        title: 'Izin sistem (udev) ditolak',
        detail:
          'Linux tidak mengizinkan user mengakses USB device. Tambahkan rule udev untuk vendor HP-mu, ' +
          'lalu cabut dan colok ulang kabel.',
        actions: ['open-udev-help', 'retry']
      }
    }
    return {
      gate: 'rsa-dialog',
      title: 'Lihat layar HP kamu',
      detail:
        'Akan muncul dialog "Allow USB debugging?" dengan fingerprint RSA. Centang "Always allow from this ' +
        'computer" lalu tekan Izinkan. Jendela ini akan lanjut sendiri setelah kamu setuju.',
      actions: ['retry']
    }
  }
  if (d.state === 'offline') {
    return {
      gate: 'rsa-dialog',
      title: 'Koneksi adb offline',
      detail: 'Biasanya karena kabel/port. Coba cabut-colok, atau tekan Retry untuk restart adb server.',
      actions: ['retry', 'open-dev-settings']
    }
  }
  return { gate: 'none', title: 'Siap', detail: 'HP terhubung dan sudah diizinkan.', actions: [] }
}

export class PermissionBroker {
  constructor(private getAdbPath: () => string, private getSerial: () => string | undefined) {}

  /** Opens the Developer Options screen on the phone (requires an authorized shell). */
  async openDevSettings(): Promise<{ ok: boolean; message: string }> {
    const serial = this.getSerial()
    if (!serial) return { ok: false, message: 'Belum ada device yang authorized untuk dikirimi perintah.' }
    const res = await run(this.getAdbPath(), ['-s', serial, 'shell', 'am', 'start', '-a',
      'android.settings.APPLICATION_DEVELOPMENT_SETTINGS'], 6000)
    if (res.code !== 0) return { ok: false, message: res.stderr.slice(0, 300) }
    return { ok: true, message: 'Opsi Pengembang dibuka di HP.' }
  }

  /** Restart the adb server; clears most "offline"/stale states. */
  async restartServer(): Promise<{ ok: boolean; message: string }> {
    await run(this.getAdbPath(), ['kill-server'], 5000)
    const res = await run(this.getAdbPath(), ['start-server'], 8000)
    return { ok: res.code === 0, message: (res.stdout + res.stderr).trim().slice(0, 300) }
  }

  /** Android 11+ wireless pairing with a 6 digit code. */
  async pair(hostPort: string, code: string): Promise<{ ok: boolean; message: string }> {
    const res = await run(this.getAdbPath(), ['pair', hostPort, code], 20000)
    const msg = (res.stdout + res.stderr).trim()
    return { ok: /successfully paired/i.test(msg), message: msg.slice(0, 400) }
  }

  async connect(hostPort: string): Promise<{ ok: boolean; message: string }> {
    const res = await run(this.getAdbPath(), ['connect', hostPort], 10000)
    return { ok: res.code === 0, message: (res.stdout + res.stderr).trim().slice(0, 300) }
  }

  /** Detailed device facts for the Device panel. */
  async inspect(serial: string): Promise<Partial<DeviceInfo>> {
    const props = ['ro.product.model', 'ro.build.version.release', 'ro.product.name']
    const out: Partial<DeviceInfo> = {}
    const res = await run(this.getAdbPath(), ['-s', serial, 'shell',
      `getprop ${props.join('; getprop ')}`], 6000)
    if (res.code === 0) {
      const [model, version, product] = res.stdout.trim().split(/\r?\n/)
      out.model = model?.trim()
      out.androidVersion = version?.trim()
      out.product = product?.trim()
    }
    const size = await run(this.getAdbPath(), ['-s', serial, 'shell', 'wm', 'size'], 6000)
    const m = /Physical size: (\d+x\d+)/.exec(size.stdout)
    if (m) out.resolution = m[1]
    const ver = await run(this.getAdbPath(), ['-s', serial, 'shell', 'getprop',
      'ro.build.version.sdk'], 4000)
    out.adbVersion = ver.stdout.trim() || undefined
    return out
  }
}
