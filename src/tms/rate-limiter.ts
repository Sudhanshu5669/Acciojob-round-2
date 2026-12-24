export type Priority = "customer" | "background";

export interface RateLimiterOptions {
  /** Most requests allowed in any window. The TMS allows 30 a minute per key. */
  limit?: number;
  /** Slightly over a minute, so network delay can't squeeze 31 calls into one TMS minute. */
  windowMs?: number;
  /** Requests that background polling must leave free for customers. */
  reservedForCustomers?: number;
}

/**
 * Sliding-window limiter for one TMS key. The TMS counts per clock minute, and any
 * clock minute fits inside our window, so staying under here means staying under there.
 */
export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly backgroundLimit: number;
  private sent: number[] = [];
  private waiting: Record<Priority, (() => void)[]> = { customer: [], background: [] };
  private pausedUntil = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor({ limit = 30, windowMs = 61_000, reservedForCustomers = 10 }: RateLimiterOptions = {}) {
    if (reservedForCustomers >= limit) throw new Error("reservedForCustomers must be below limit");
    this.limit = limit;
    this.windowMs = windowMs;
    this.backgroundLimit = limit - reservedForCustomers;
  }

  /** Resolves when the caller may send one request. */
  acquire(priority: Priority): Promise<void> {
    return new Promise((resolve) => {
      this.waiting[priority].push(resolve);
      this.pump();
    });
  }

  /** Called on a 429: something else is using this key, so everyone waits. */
  pauseFor(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
    this.pump();
  }

  private pump(): void {
    clearTimeout(this.timer);
    const now = Date.now();
    this.sent = this.sent.filter((at) => at > now - this.windowMs);

    if (now >= this.pausedUntil) {
      this.release("customer", this.limit, now);
      this.release("background", this.backgroundLimit, now);
    }

    const next = this.nextWakeUp(now);
    if (next !== undefined) this.timer = setTimeout(() => this.pump(), Math.max(1, next - now));
  }

  private release(priority: Priority, limit: number, now: number): void {
    const queue = this.waiting[priority];
    while (queue.length > 0 && this.sent.length < limit) {
      this.sent.push(now);
      queue.shift()!();
    }
  }

  private nextWakeUp(now: number): number | undefined {
    const limit = this.waiting.customer.length > 0 ? this.limit : this.backgroundLimit;
    if (this.waiting.customer.length + this.waiting.background.length === 0) return undefined;
    if (now < this.pausedUntil) return this.pausedUntil;
    // The request that has to age out of the window before one more fits.
    const blocking = this.sent[this.sent.length - limit];
    return blocking === undefined ? now : blocking + this.windowMs;
  }
}
