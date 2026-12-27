import type { DeviceInfo, DeviceState } from '../../shared/types'

/** Parse the output of `adb devices -l`.
 *  Examples of the 4th field we care about:
 *    "device product:x model:Redmi_Note_12 transport_id:3"
 *    "unauthorized transport_id:3"
 *    "offline transport_id:3"
 *    "no permissions (user in plugdev group; are your udev rules wrong?); see ..."
 */
export function parseAdbDevices(stdout: string): DeviceInfo[] {
  const out: DeviceInfo[] = []
  const lines = stdout.split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('List of devices')) continue
    if (line.startsWith('*')) continue
    const parts = line.split(/\s+/)
    // udev failures print e.g. "?????   no permissions (user in plugdev group)"
    if (/no permissions/i.test(line)) {
      out.push({
        serial: parts[0],
        mode: 'usb',
        state: 'unauthorized',
        reason: 'udev/plugdev: permission denied for the USB device',
        lastSeen: Date.now()
      })
      continue
    }
    const serial = parts[0]
    if (!/^(?:[\w.\-]+:\d+|\d+\.\d+\.\d+\.\d+:\d+|[0-9A-Za-z]{6,})$/.test(serial)) continue
    const rest = parts.slice(1)
    const stateTok = rest.find(t => ['device', 'unauthorized', 'offline', 'bootloader', 'recovery', 'sideload', 'no'].includes(t))
    let state: DeviceState = 'connecting'
    let reason: string | undefined
    if (line.includes('no permissions')) {
      state = 'unauthorized'
      reason = 'udev/plugdev: permission denied for the USB device'
    } else if (stateTok === 'device') {
      state = 'ready'
    } else if (stateTok === 'unauthorized') {
      state = 'unauthorized'
      reason = 'waiting for the "Allow USB debugging?" dialog on the phone'
    } else if (stateTok === 'offline' || stateTok === 'no') {
      state = 'offline'
      reason = 'adb reports offline (usually a stale connection)'
    } else if (stateTok) {
      state = 'connecting'
      reason = `device is in ${stateTok} mode`
    }
    const kv: Record<string, string> = {}
    for (const t of rest) {
      const m = /^(\w+):(.+)$/.exec(t)
      if (m) kv[m[1]] = m[2]
    }
    out.push({
      serial,
      mode: /:\d+$/.test(serial) ? 'wireless' : 'usb',
      state,
      model: kv.model ? kv.model.replace(/_/g, ' ') : undefined,
      product: kv.product ?? kv.device,
      reason,
      lastSeen: Date.now()
    })
  }
  return out
}

/** scrcpy exits with these when the transport is not usable yet. */
export function classifyScrcpyError(stderr: string): DeviceState | 'server-install' | 'generic' {
  const s = stderr.toLowerCase()
  if (s.includes('unauthorized') || s.includes('device unauthorized')) return 'unauthorized'
  if (s.includes('no devices') || s.includes('device not found') || s.includes('could not find')) return 'absent'
  if (s.includes('offline')) return 'offline'
  if (s.includes('failed to install') || s.includes('server')) return 'server-install'
  return 'generic'
}
