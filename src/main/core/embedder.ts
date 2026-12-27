import { spawnSync } from 'node:child_process'

export interface EmbedResult { ok: boolean; message: string; hwnd?: string }

const GWL_STYLE = -16
const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000
const WS_CAPTION = 0x00c00000
const WS_THICKFRAME = 0x00040000
const WS_VISIBLE = 0x10000000
const SW_SHOW = 5

interface Win32 {
  FindWindowW: (cls: string | null, title: string) => bigint
  SetParent: (child: bigint, parent: bigint) => bigint
  SetWindowLongPtrW: (hwnd: bigint, index: number, value: bigint) => bigint
  GetWindowLongPtrW: (hwnd: bigint, index: number) => bigint
  MoveWindow: (hwnd: bigint, x: number, y: number, w: number, h: number, repaint: boolean) => boolean
  ShowWindow: (hwnd: bigint, cmd: number) => boolean
  IsWindow: (hwnd: bigint) => boolean
  GetClientRect: (hwnd: bigint, rect: number[]) => boolean
  GetParent: (hwnd: bigint) => bigint
}

interface Embedded {
  hwnd: bigint
  oldParent: bigint
  x11Id?: string
}

let embedded: Embedded | null = null
let api: Win32 | null = null
let parentHwnd: bigint = 0n

/**
 * HWNDs are declared `uint64` rather than pointers so we never have to convert
 * between JS BigInt and opaque pointer objects — every conversion site there was
 * a chance to get the address wrong.
 */
async function win32(): Promise<Win32> {
  if (api) return api
  const mod = await import('koffi')
  const koffi = (mod as any).default ?? mod
  const user32 = koffi.load('user32.dll')
  api = {
    FindWindowW: user32.func('uint64 __stdcall FindWindowW(str16 cls, str16 title)'),
    SetParent: user32.func('uint64 __stdcall SetParent(uint64 child, uint64 parent)'),
    SetWindowLongPtrW: user32.func('int64 __stdcall SetWindowLongPtrW(uint64 hwnd, int index, int64 value)'),
    GetWindowLongPtrW: user32.func('int64 __stdcall GetWindowLongPtrW(uint64 hwnd, int index)'),
    MoveWindow: user32.func('bool __stdcall MoveWindow(uint64 hwnd, int x, int y, int w, int h, bool repaint)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(uint64 hwnd, int cmd)'),
    IsWindow: user32.func('bool __stdcall IsWindow(uint64 hwnd)'),
    GetClientRect: user32.func('bool __stdcall GetClientRect(uint64 hwnd, _Out_ int* rect)'),
    GetParent: user32.func('uint64 __stdcall GetParent(uint64 hwnd)')
  }
  return api
}

export function hwndFromBuffer(buf: Buffer): bigint {
  if (!buf || buf.length < 4) return 0n
  // Electron returns the native handle little-endian; 8 bytes on x64, 4 on ia32.
  return buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))
}

/**
 * All window-style maths must stay in BigInt.
 *
 * Original bug: `setWindowLong(style & ~BigInt(WS_POPUP) | WS_CHILD)` mixes a
 * BigInt with a Number literal and throws "Cannot mix BigInt and other types".
 * Every mask goes through this helper instead of being OR-ed inline.
 */
/** koffi returns `int64`/`uint64` as BigInt only sometimes — for small values it
 *  hands back a plain Number, and `Number & BigInt` throws "Cannot mix BigInt and
 *  other types". Every value crossing the FFI boundary goes through `bi()`. */
export function bi(v: unknown): bigint {
  if (typeof v === 'bigint') return v
  if (typeof v === 'number') return BigInt(Math.trunc(v))
  if (typeof v === 'string') return BigInt(v)
  if (ArrayBuffer.isView(v)) return hwndFromBuffer(v as unknown as Buffer)
  return 0n
}

export function withStyleBits(current: bigint | number | string, remove: number[], add: number[]): bigint {
  const clear = remove.reduce<bigint>((acc, bit) => acc | BigInt(bit), 0n)
  const set = add.reduce<bigint>((acc, bit) => acc | BigInt(bit), 0n)
  return (bi(current) & ~clear) | set
}

/** SDL may append text to the title, so poll for an exact match first. */
async function waitForWindow(title: string, timeoutMs: number): Promise<bigint | null> {
  const u = await win32()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const h = bi(u.FindWindowW(null, title))
    if (h !== 0n && u.IsWindow(h)) return h
    await new Promise(r => setTimeout(r, 300))
  }
  return null
}

export async function embedWindow(opts: { parentHandle: Buffer; windowTitle: string }): Promise<EmbedResult> {
  if (process.platform === 'win32') return embedWin32(opts)
  if (process.platform === 'linux') return embedX11(opts)
  return { ok: false, message: 'Embed preview belum didukung di platform ini.' }
}

async function embedWin32({ parentHandle, windowTitle }: { parentHandle: Buffer; windowTitle: string }): Promise<EmbedResult> {
  let step = 'init'
  try {
    const u = await win32()
    parentHwnd = hwndFromBuffer(parentHandle)
    if (!parentHwnd) return { ok: false, message: 'handle jendela induk tidak valid' }

    let step = 'find'
    const found = await waitForWindow(windowTitle, 15000)
    if (!found) return { ok: false, message: `jendela scrcpy "${windowTitle}" tidak muncul dalam 15 detik` }
    const hwnd = bi(found)

    step = 'GetWindowLongPtrW'
    const style = bi(u.GetWindowLongPtrW(hwnd, GWL_STYLE))
    step = 'SetWindowLongPtrW'
    u.SetWindowLongPtrW(hwnd, GWL_STYLE, withStyleBits(style, [WS_POPUP, WS_CAPTION, WS_THICKFRAME], [WS_CHILD, WS_VISIBLE]))

    step = 'SetParent'
    const oldParent = bi(u.SetParent(hwnd, parentHwnd))
    step = 'ShowWindow'
    u.ShowWindow(hwnd, SW_SHOW)
    await resizePreview()

    embedded = { hwnd, oldParent }
    return { ok: true, message: 'preview tertanam di jendela aplikasi', hwnd: hwnd.toString() }
  } catch (err) {
    return { ok: false, message: `embed gagal pada langkah ${step}: ${(err as Error).message}` }
  }
}

/** Keep the embedded child filling our client area. Call on window resize. */
export async function resizePreview(): Promise<boolean> {
  if (!embedded) return false
  try {
    if (process.platform === 'win32') {
      const u = await win32()
      const rect = [0, 0, 0, 0]
      u.GetClientRect(parentHwnd, rect)
      const w = rect[2] || 854
      const h = rect[3] || 480
      u.MoveWindow(embedded.hwnd, 0, 0, w, h, true)
      return true
    }
    if (embedded.x11Id) {
      const size = process.env.MC_PREVIEW_SIZE?.split('x').map(Number)
      if (size?.length === 2) spawnSync('xdotool', ['windowsize', embedded.x11Id, String(size[0]), String(size[1])])
      return true
    }
  } catch { /* resize is cosmetic — never let it throw into the UI */ }
  return false
}

export async function detachWindow(): Promise<{ ok: boolean; message: string }> {
  if (!embedded) return { ok: false, message: 'tidak ada preview yang tertanam' }
  try {
    if (process.platform === 'win32') {
      const u = await win32()
      const style = bi(u.GetWindowLongPtrW(embedded.hwnd, GWL_STYLE))
      u.SetWindowLongPtrW(embedded.hwnd, GWL_STYLE, withStyleBits(style, [WS_CHILD], [WS_POPUP, WS_CAPTION, WS_THICKFRAME]))
      u.SetParent(embedded.hwnd, embedded.oldParent)
    } else if (embedded.x11Id) {
      spawnSync('xdotool', ['windowreparent', embedded.x11Id, 'root'])
    }
    embedded = null
    return { ok: true, message: 'preview dilepas ke jendela sendiri' }
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}

export function embedderInfo(): { supported: boolean; attached: boolean; platform: string; hint: string } {
  if (process.platform === 'win32') {
    return { supported: true, attached: Boolean(embedded), platform: 'win32', hint: 'Win32 SetParent' }
  }
  if (process.platform === 'linux') {
    const hasXdo = spawnSync('which', ['xdotool']).status === 0
    const wayland = Boolean(process.env.WAYLAND_DISPLAY)
    return {
      supported: hasXdo && !wayland,
      attached: Boolean(embedded),
      platform: `linux${wayland ? '-wayland' : '-x11'}`,
      hint: wayland
        ? 'Wayland tidak mengizinkan reparent jendela — preview tetap terpisah'
        : hasXdo ? 'xdotool reparent' : 'pasang xdotool untuk preview tertanam'
    }
  }
  return { supported: false, attached: false, platform: process.platform, hint: 'macOS tidak mendukung reparent jendela' }
}

/** Linux/X11 path: find the window by title and reparent it under the app window. */
async function embedX11({ windowTitle }: { parentHandle: Buffer; windowTitle: string }): Promise<EmbedResult> {
  if (!spawnSync('which', ['xdotool']).status) {
    const parent = process.env.MC_PARENT_XID
    const search = spawnSync('xdotool', ['search', '--name', windowTitle], { encoding: 'utf8' })
    const ids = (search.stdout ?? '').trim().split('\n').filter(Boolean)
    if (!ids.length) return { ok: false, message: `jendela "${windowTitle}" tidak ditemukan` }
    if (!parent) return { ok: false, message: 'MC_PARENT_XID tidak di-set — preview tetap terpisah' }
    const win = ids[ids.length - 1]
    spawnSync('xdotool', ['windowreparent', win, parent])
    embedded = { hwnd: 0n, oldParent: 0n, x11Id: win }
    return { ok: true, message: 'preview tertanam (X11)', hwnd: win }
  }
  return { ok: false, message: 'xdotool tidak terpasang' }
}
