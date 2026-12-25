/** Counts attempts in a time window, in memory. Enough for one server. */
export class AttemptLimit {
  private readonly attempts = new Map<string, number[]>();

  constructor(private readonly max: number, private readonly windowMs: number) {}

  allow(key: string, now = Date.now()): boolean {
    if (this.attempts.size > 10_000) this.attempts.clear();
    const recent = (this.attempts.get(key) ?? []).filter((at) => at > now - this.windowMs);
    const allowed = recent.length < this.max;
    if (allowed) recent.push(now);
    this.attempts.set(key, recent);
    return allowed;
  }
}
