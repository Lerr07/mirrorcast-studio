import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { defaultSettings, defaultProfile } from '../config/defaults'
import type { AppSettings, Profile } from '../../shared/types'

/** Tiny JSON store with atomic writes. Keeps the profile list and paths. */
export class SettingsStore {
  private data: AppSettings
  constructor(private file: string) {
    this.data = this.load()
  }

  private load(): AppSettings {
    try {
      if (!existsSync(this.file)) return defaultSettings()
      const raw = JSON.parse(readFileSync(this.file, 'utf8'))
      const merged: AppSettings = { ...defaultSettings(), ...raw }
      // A settings file with an empty profile list would leave the UI with no
      // profile at all — always keep at least one usable default.
      if (!Array.isArray(merged.profiles) || merged.profiles.length === 0) {
        merged.profiles = [defaultProfile()]
      }
      if (!merged.profiles.some(p => p.id === merged.activeProfileId)) {
        merged.activeProfileId = merged.profiles[0].id
      }
      return merged
    } catch {
      return defaultSettings()
    }
  }

  get(): AppSettings { return this.data }

  save(next: Partial<AppSettings>): AppSettings {
    this.data = { ...this.data, ...next }
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    renameSync(tmp, this.file)
    return this.data
  }

  upsertProfile(p: Profile): AppSettings {
    const profiles = this.data.profiles.filter(x => x.id !== p.id)
    profiles.push(p)
    return this.save({ profiles })
  }

  deleteProfile(id: string): AppSettings {
    const profiles = this.data.profiles.filter(x => x.id !== id)
    return this.save({ profiles: profiles.length ? profiles : defaultSettings().profiles })
  }

  activeProfile(): Profile {
    return this.data.profiles.find(p => p.id === this.data.activeProfileId) ?? this.data.profiles[0]
  }

  static defaultPath(appDataDir: string): string {
    return join(appDataDir, 'mirrorcast', 'settings.json')
  }

  /**
   * A settings file written by an earlier install can point at binaries in a
   * temp/AppData path that no longer exists (or belongs to an older build).
   * Bundled binaries always win when they are present.
   */
  reconcileBinaries(bundled: { adb: string; scrcpy: string; ffmpeg?: string }): AppSettings {
    const cur = this.data
    const next: Partial<AppSettings> = {}
    const missing = (p: string) => !p || !existsSync(p)

    if (bundled.adb && missing(cur.adbPath)) next.adbPath = bundled.adb
    if (bundled.scrcpy && missing(cur.scrcpyPath)) next.scrcpyPath = bundled.scrcpy
    if (bundled.ffmpeg && missing(cur.ffmpegPath)) next.ffmpegPath = bundled.ffmpeg

    // Even when the old paths exist, prefer our own bundled copies: the stale
    // path may point into another version's temp folder.
    if (bundled.adb) next.adbPath = bundled.adb
    if (bundled.scrcpy) next.scrcpyPath = bundled.scrcpy
    if (bundled.ffmpeg && existsSync(bundled.ffmpeg)) next.ffmpegPath = bundled.ffmpeg

    if (Object.keys(next).length === 0) return cur
    return this.save(next)
  }
}

/** Stream keys never touch settings.json. */
export class SecretStore {
  constructor(
    private file: string,
    private encrypt: (plain: string) => string,
    private decrypt: (cipher: string) => string
  ) {}

  private readAll(): Record<string, string> {
    try {
      if (!existsSync(this.file)) return {}
      return JSON.parse(readFileSync(this.file, 'utf8'))
    } catch { return {} }
  }

  private writeAll(obj: Record<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(obj, null, 2), { mode: 0o600 })
  }

  set(key: string, value: string): void {
    const all = this.readAll()
    all[key] = this.encrypt(value)
    this.writeAll(all)
  }

  get(key: string): string | null {
    const all = this.readAll()
    if (!all[key]) return null
    try { return this.decrypt(all[key]) } catch { return null }
  }

  remove(key: string): void {
    const all = this.readAll()
    delete all[key]
    this.writeAll(all)
  }

  has(key: string): boolean { return Boolean(this.readAll()[key]) }

  /** Only the last 4 chars, for the UI. */
  maskedTail(key: string): string | null {
    const v = this.get(key)
    if (!v) return null
    return v.length <= 4 ? '••••' : `••••${v.slice(-4)}`
  }
}
