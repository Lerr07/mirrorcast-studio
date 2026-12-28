/**
 * Minimal fMP4 (ISO BMFF) inspection for MediaSource.
 *
 * Chromium needs an exact `codecs=` string before it will open a SourceBuffer,
 * and the string is not knowable up front: scrcpy asks the *phone* for H.264, so
 * the profile/level bytes differ per device. Parsing `avcC` out of the init
 * segment is the only reliable way — hardcoding `avc1.42E01E` breaks playback on
 * every phone that ships High profile.
 */

export interface Box { type: string; size: number; offset: number; headerSize: number }

/** Walk sibling boxes starting at `start`, stopping at `end`. */
export function readBoxes(buf: Buffer, start = 0, end = buf.length): Box[] {
  const out: Box[] = []
  let p = start
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p)
    const type = buf.toString('latin1', p + 4, p + 8)
    let headerSize = 8
    if (size === 1) {
      if (p + 16 > end) break
      // 64-bit size; JS safe up to 2^53 which is far beyond any init segment.
      size = Number(buf.readBigUInt64BE(p + 8))
      headerSize = 16
    } else if (size === 0) {
      size = end - p // extends to end of file
    }
    if (size < headerSize || p + size > end) break
    out.push({ type, size, offset: p, headerSize })
    p += size
  }
  return out
}

/** Depth-first find of a box path, e.g. ['moov','trak','mdia']. */
export function findBoxPath(buf: Buffer, path: string[], start = 0, end = buf.length): Box | null {
  let scope: Box[] = readBoxes(buf, start, end)
  let hit: Box | null = null
  for (let i = 0; i < path.length; i++) {
    const want = path[i]
    const next = scope.find(b => b.type === want)
    if (!next) return null
    hit = next
    scope = readBoxes(buf, next.offset + next.headerSize, next.offset + next.size)
  }
  return hit
}

function children(buf: Buffer, b: Box): Box[] {
  return readBoxes(buf, b.offset + b.headerSize, b.offset + b.size)
}

export interface InitInfo {
  /** Ready-to-use MediaSource mime, or null when nothing playable was found. */
  mime: string | null
  videoCodec: string | null
  audioCodec: string | null
  width?: number
  height?: number
}

const AVC_PROFILES = new Set([66, 77, 88, 100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134])

/** avc1.PPCCLL from the avcC record (profile_idc, compat flags, level_idc). */
function avcCodecString(avcC: Buffer): string | null {
  if (avcC.length < 4) return null
  const profile = avcC[1]
  if (!AVC_PROFILES.has(profile)) return null
  const compat = avcC[2]
  const level = avcC[3]
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0')
  return `avc1.${hex(profile)}${hex(compat)}${hex(level)}`
}

/** hvc1/hev1 from the hvcC record's general profile/level triple. */
function hevcCodecString(hvcC: Buffer, sampleEntry: string): string | null {
  if (hvcC.length < 13) return null
  const b = hvcC[1]
  const profileSpace = b >> 6
  const tierFlag = (b >> 5) & 1
  const profileIdc = b & 0x1f
  const compat = hvcC.readUInt32BE(2)
  const level = hvcC[12]
  const space = ['', 'A', 'B', 'C'][profileSpace] ?? ''
  const rev = (compat >>> 0).toString(16).toUpperCase().padStart(8, '0')
  return `${sampleEntry}.${space}${profileIdc}.${rev}.${tierFlag ? 'H' : 'L'}${level}`
}

/** AAC-LC is mp4a.40.2; esds parsing is not worth it for scrcpy's fixed output. */
function aacCodecString(): string { return 'mp4a.40.2' }

/**
 * Read the init segment produced by `ffmpeg -movflags +empty_moov+frag_keyframe`
 * and derive what MediaSource will accept.
 */
export function parseInitSegment(buf: Buffer): InitInfo {
  const moov = findBoxPath(buf, ['moov'])
  if (!moov) return { mime: null, videoCodec: null, audioCodec: null }

  let videoCodec: string | null = null
  let audioCodec: string | null = null
  let width: number | undefined
  let height: number | undefined

  for (const trak of children(buf, moov).filter(b => b.type === 'trak')) {
    const hdlr = findBoxPath(buf, ['mdia', 'hdlr'], trak.offset + trak.headerSize, trak.offset + trak.size)
    const handlerType = hdlr ? buf.toString('latin1', hdlr.offset + hdlr.headerSize + 8, hdlr.offset + hdlr.headerSize + 12) : ''
    const stsd = findBoxPath(buf, ['mdia', 'minf', 'stbl', 'stsd'], trak.offset + trak.headerSize, trak.offset + trak.size)
    if (!stsd) continue
    // stsd: version/flags (4) + entry_count (4), then sample entries.
    const entryStart = stsd.offset + stsd.headerSize + 8
    const entries = readBoxes(buf, entryStart, stsd.offset + stsd.size)
    const entry = entries[0]
    if (!entry) continue

    if (handlerType === 'vide') {
      // VisualSampleEntry: 6 reserved + 2 data_ref_index + 16 pre_defined/reserved
      // + width(2) + height(2) = 28 bytes before child boxes.
      const wOff = entry.offset + entry.headerSize + 24
      if (wOff + 4 <= buf.length) {
        width = buf.readUInt16BE(wOff)
        height = buf.readUInt16BE(wOff + 2)
      }
      const kids = readBoxes(buf, entry.offset + entry.headerSize + 78, entry.offset + entry.size)
      const avcC = kids.find(b => b.type === 'avcC')
      const hvcC = kids.find(b => b.type === 'hvcC')
      if (avcC) videoCodec = avcCodecString(buf.subarray(avcC.offset + avcC.headerSize, avcC.offset + avcC.size))
      else if (hvcC) videoCodec = hevcCodecString(buf.subarray(hvcC.offset + hvcC.headerSize, hvcC.offset + hvcC.size), entry.type)
    } else if (handlerType === 'soun') {
      audioCodec = entry.type === 'mp4a' ? aacCodecString() : null
    }
  }

  if (!videoCodec) return { mime: null, videoCodec: null, audioCodec, width, height }
  const codecs = audioCodec ? `${videoCodec}, ${audioCodec}` : videoCodec
  return { mime: `video/mp4; codecs="${codecs}"`, videoCodec, audioCodec, width, height }
}

/**
 * True when `buf` already holds a complete `moov`. Fragmented mp4 from
 * `empty_moov` puts ftyp+moov first, so this is the boundary between "keep
 * buffering" and "hand it to MediaSource".
 */
export function hasMoov(buf: Buffer): boolean {
  const boxes = readBoxes(buf)
  return boxes.some(b => b.type === 'moov')
}
