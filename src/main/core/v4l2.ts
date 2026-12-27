import { existsSync, readdirSync } from 'node:fs'

/** Lists /dev/video* so the UI can offer real sink devices. */
export function listV4l2Devices(dir = '/dev'): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(f => /^video\d+$/.test(f))
    .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
    .map(f => `${dir}/${f}`)
}
