/** Exponential backoff with a cap; pure so it can be unit tested. */
export class Backoff {
  private attempt = 0
  constructor(private baseMs = 1000, private maxMs = 30000) {}

  next(): number {
    const delay = Math.min(this.baseMs * 2 ** this.attempt, this.maxMs)
    this.attempt++
    return delay
  }

  reset(): void { this.attempt = 0 }
  get attempts(): number { return this.attempt }
}

export function isTerminalFailure(output: string): boolean {
  const s = output.toLowerCase()
  return /invalid stream key|authentication failed|unauthorized|403|404|no such file|permission denied/.test(s)
}
