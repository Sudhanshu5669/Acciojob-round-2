import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TmsClient, TmsRejectedError, TmsUnavailableError } from "../src/tms/client.js";
import { FakeTms } from "./fake-tms.js";

let tms: FakeTms;
let client: TmsClient;
beforeEach(() => {
  tms = new FakeTms();
  tms.addShipment("A1");
  client = new TmsClient({ baseUrl: "http://tms.test", apiKey: "k", fetch: tms.fetch, baseBackoffMs: 1 });
});
afterEach(() => void vi.useRealTimers());

test("reads every page of the feed", async () => {
  for (let i = 0; i < 120; i++) tms.addShipment(`B${i}`);
  const awbs = new Set<string>();
  for await (const ndr of client.listNdrs()) awbs.add(ndr.awb);
  expect(awbs.size).toBe(121);
  expect(tms.calls).toHaveLength(3);
});

test("retries a 500", async () => {
  tms.failNext("GET", "error500", "error500");
  expect((await client.getShipment("A1"))?.awb).toBe("A1");
  expect(tms.calls).toHaveLength(3);
});

test("gives up after 6 attempts", async () => {
  tms.failNext("GET", ...Array(6).fill("error500"));
  await expect(client.getShipment("A1")).rejects.toThrow(TmsUnavailableError);
  expect(tms.calls).toHaveLength(6);
});

test("does not retry a rejection", async () => {
  const sunday = { kind: "reattempt", date: "2026-12-27", slot: "morning" } as const;
  const error = await client.write("A1", sunday, "key-1").catch((e) => e);
  expect(error).toBeInstanceOf(TmsRejectedError);
  expect(error.code).toBe("SUNDAY");
  expect(tms.calls).toHaveLength(1);
});

test("returns null for an unknown shipment", async () => {
  expect(await client.getShipment("NOPE")).toBeNull();
});

test("waits for Retry-After on a 429, then succeeds", async () => {
  vi.useFakeTimers();
  tms.rateLimitNext(7);
  const request = client.getShipment("A1");
  await vi.advanceTimersByTimeAsync(6_900);
  expect(tms.calls).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(500);
  expect((await request)?.awb).toBe("A1");
});

test("refuses to write without an idempotency key", async () => {
  await expect(client.write("A1", { kind: "prepaid" }, "")).rejects.toThrow("idempotency key");
  expect(tms.calls).toHaveLength(0);
});
