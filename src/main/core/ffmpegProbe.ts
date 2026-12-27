import { run } from './proc'
import { pickEncoder } from './ffmpegArgs'

export interface EncoderInfo { video: string; note: string; available: string[] }

export async function probeEncoders(ffmpegPath: string): Promise<EncoderInfo> {
  const res = await run(ffmpegPath, ['-hide_banner', '-encoders'], 10000)
  const names = [...res.stdout.matchAll(/^\s*V\S*\s+(\S+)/gm)].map(m => m[1])
  const pick = pickEncoder(names)
  return { video: pick.video, note: pick.note, available: names }
}

export async function hasFfmpeg(ffmpegPath: string): Promise<boolean> {
  const res = await run(ffmpegPath, ['-version'], 6000)
  return res.code === 0 && /ffmpeg version/i.test(res.stdout)
}
