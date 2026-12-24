import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RateLimiter } from "../src/tms/rate-limiter.js";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

/** Queues n requests and returns the list of times at which they were let through. */
function queue(limiter: RateLimiter, n: number, priority: "customer" | "background"): number[] {
  const times: number[] = [];
  for (let i = 0; i < n; i++) void limiter.acquire(priority).then(() => times.push(Date.now()));
  return times;
}

test("never lets more than 30 through in any 60 seconds", async () => {
  const times = queue(new RateLimiter(), 100, "customer");
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(times).toHaveLength(100);
  for (const start of times) {
    expect(times.filter((t) => t >= start && t < start + 60_000).length).toBeLessThanOrEqual(30);
  }
});

test("background polling leaves room for a customer", async () => {
  const limiter = new RateLimiter();
  const polling = queue(limiter, 40, "background");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(polling).toHaveLength(20);
  const customer = queue(limiter, 1, "customer");
  await vi.advanceTimersByTimeAsync(0);
  expect(customer).toEqual([1_000]);
});

test("background polling still finishes", async () => {
  const polling = queue(new RateLimiter(), 40, "background");
  await vi.advanceTimersByTimeAsync(61_000);
  expect(polling).toHaveLength(40);
});

test("a 429 pauses everyone until Retry-After has passed", async () => {
  const limiter = new RateLimiter();
  limiter.pauseFor(20_000);
  const customer = queue(limiter, 1, "customer");
  await vi.advanceTimersByTimeAsync(19_999);
  expect(customer).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(customer).toEqual([20_000]);
});
