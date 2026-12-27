import { EventEmitter } from 'node:events'
import { run } from './proc'
import { parseAdbDevices } from './adbParse'
import type { DeviceInfo } from '../../shared/types'

/** Polls `adb devices -l`. Fast poll while a device is unauthorized so the
 *  "Allow USB debugging?" dialog gets picked up within a second. */
export class DeviceWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null
  private last = new Map<string, DeviceInfo>()
  private running = false
  private intervalMs = 2000
  private lastError: string | null = null

  lastAdbError(): string | null { return this.lastError }

  constructor(private getAdbPath: () => string) { super() }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => { void this.tick() }, 1000)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  devices(): DeviceInfo[] { return [...this.last.values()] }

  async tick(): Promise<DeviceInfo[]> {
    if (this.running) return this.devices()
    this.running = true
    try {
      const res = await run(this.getAdbPath(), ['devices', '-l'], 6000)
      const failed = res.code !== 0 || (!res.stdout.includes('List of devices') && res.stderr.trim().length > 0)
      if (failed) {
        const msg = (res.stderr || res.stdout).trim() || `adb exit ${res.code}`
        if (this.lastError !== msg) {
          this.lastError = msg
          this.emit('error', msg)
        }
      } else if (this.lastError) {
        this.lastError = null
        this.emit('error', null)
      }
      const list = res.code === 0 ? parseAdbDevices(res.stdout) : []
      this.reconcile(list)
      // speed up polling while somebody is stuck on the permission dialog
      const wantFast = list.some(d => d.state === 'unauthorized')
      this.intervalMs = wantFast ? 1000 : 2000
      return this.devices()
    } finally {
      this.running = false
    }
  }

  private reconcile(now: DeviceInfo[]): void {
    const seen = new Set<string>()
    for (const d of now) {
      seen.add(d.serial)
      const prev = this.last.get(d.serial)
      const merged: DeviceInfo = { ...prev, ...d, lastSeen: Date.now() }
      this.last.set(d.serial, merged)
      if (!prev) this.emit('added', merged)
      else if (prev.state !== merged.state) this.emit('state', merged, prev.state)
      else this.emit('update', merged)
    }
    for (const serial of [...this.last.keys()]) {
      if (!seen.has(serial)) {
        const old = this.last.get(serial)!
        this.last.delete(serial)
        this.emit('removed', old)
      }
    }
  }
}
