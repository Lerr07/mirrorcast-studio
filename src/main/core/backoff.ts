/** Exponential backoff with a cap; pure so it can be unit tested. */
export class Backoff {
  private attempt = 0
  constructor(private baseMs = 1000, private maxMs = 30000, private maxAttempts = 8) {}

  next(): number {
    const delay = Math.min(this.baseMs * 2 ** this.attempt, this.maxMs)
    this.attempt++
    return delay
  }

  /** True once every allowed attempt has been burned. */
  exhausted(): boolean { return this.attempt >= this.maxAttempts }

  reset(): void { this.attempt = 0 }
  get attempts(): number { return this.attempt }
  get limit(): number { return this.maxAttempts }
}

/**
 * Failures that retrying cannot fix. A bad stream key, a rejected publish or a
 * malformed URL has to stop the loop and say so — reconnecting forever only
 * buries the real error behind a spinner.
 *
 * Network-level failures (Connection refused / reset, Broken pipe, timeout) are
 * deliberately NOT here: those are exactly what the reconnect loop is for.
 * "error opening output" is also NOT here — ffmpeg prefixes a plain
 * "Connection refused" with it, and treating that as terminal is what turned a
 * 5-second server blip into a permanently dead stream.
 */
const TERMINAL: RegExp[] = [
  /invalid stream key/i,
  /authentication failed/i,
  /authentication required/i,
  /unauthorized/i,
  /\bhttp error 40[13]\b/i,
  /\b403 forbidden\b/i,
  /\b401 unauthorized\b/i,
  /server error: invalid argument/i,
  /unknown encoder/i,
  /protocol not found/i,
  /could not find codec parameters/i,
  /invalid data found when processing input/i,
  /no such file or directory/i,
  /permission denied/i
]

/** Only the tail matters — ffmpeg's banner is 3 KB of noise before the error. */
export function isTerminalFailure(output: string): boolean {
  const s = (output ?? '').slice(-8000)
  // A reconnectable network error short-circuits any terminal pattern above:
  // "Error opening output rtmp://...: Connection refused" contains both shapes.
  if (/connection refused|connection reset|broken pipe|timed out|network is unreachable|no route to host/i.test(s)) {
    return false
  }
  return TERMINAL.some(re => re.test(s))
}

/**
 * Plain-language hint for the permanent failures users actually hit, so the UI
 * says something actionable instead of echoing ffmpeg stderr.
 */
export function terminalHint(output: string): string {
  const s = output ?? ''
  if (/invalid stream key|authentication failed|unauthorized|\b40[13]\b/i.test(s)) {
    return 'Server menolak stream key. Salin ulang key dari YouTube Studio → Go Live → Stream key, lalu simpan lagi.'
  }
  if (/protocol not found/i.test(s)) return 'URL RTMP tidak valid — harus mulai dengan rtmp:// atau rtmps://.'
  if (/unknown encoder/i.test(s)) return 'Encoder video tidak tersedia di ffmpeg ini. Pilih libx264 di tab Output.'
  return 'ffmpeg menolak stream ini. Buka panel Logs untuk baris error lengkapnya.'
}
