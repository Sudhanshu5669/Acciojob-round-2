import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { openDb, type Db } from "../src/db/db.js";
import { TmsClient } from "../src/tms/client.js";
import type { Slot, TmsWrite } from "../src/tms/types.js";
import { WriteBack } from "../src/tms/write-back.js";
import { FakeTms, type Fault } from "./fake-tms.js";

let db: Db;
let tms: FakeTms;
let writeBack: WriteBack;

const newWriteBack = () =>
  new WriteBack(
    db,
    new TmsClient({ baseUrl: "http://tms.test", apiKey: "k", fetch: tms.fetch, baseBackoffMs: 1, timeoutMs: 30 }),
    "test",
  );
const book = (date: string, slot: Slot): TmsWrite => ({ kind: "reattempt", date, slot });
const events = async (awb: string) =>
  (await db.query<{ type: string }>(`select type from shipment_events where awb = $1 order by id`, [awb])).map(
    (e) => e.type,
  );

beforeAll(async () => void (db = await openDb(undefined)));
afterAll(() => db.close());
beforeEach(async () => {
  await db.query(`truncate tms_writes, shipment_events`);
  tms = new FakeTms();
  tms.addShipment("A1");
  writeBack = newWriteBack();
});

describe("a lost response still means exactly one booking", () => {
  const cases: Fault[][] = [["lost"], ["lost500"], ["hang"], ["error500", "lost", "lost500", "hang"]];
  test.each(cases.map((faults) => [faults.join(" + "), faults] as const))("%s", async (_, faults) => {
    tms.failNext("POST", ...faults);
    const result = await writeBack.submit(randomUUID(), "A1", book("2026-12-28", "evening"));

    expect(result.status).toBe("confirmed");
    expect(tms.saved).toEqual([{ awb: "A1", action: "reattempt", detail: "2026-12-28 evening" }]);
    const writes = tms.calls.filter((call) => call.method === "POST");
    expect(writes).toHaveLength(faults.length + 1);
    expect(new Set(writes.map((call) => call.key)).size).toBe(1);
  });
});

test("the fake really does double-book when the key changes between retries", async () => {
  // Proves the tests above would catch the bug, rather than passing on a harmless fake.
  const client = new TmsClient({ baseUrl: "http://tms.test", apiKey: "k", fetch: tms.fetch, maxAttempts: 1 });
  tms.failNext("POST", "lost");
  await client.write("A1", book("2026-12-28", "evening"), "first").catch(() => {});
  await client.write("A1", book("2026-12-28", "evening"), "second");
  expect(tms.saved).toHaveLength(2);
});

test("saying yes twice books once", async () => {
  const decision = randomUUID();
  const slot = book("2026-12-28", "evening");
  await Promise.all([writeBack.submit(decision, "A1", slot), writeBack.submit(decision, "A1", slot)]);
  expect((await writeBack.submit(decision, "A1", slot)).status).toBe("confirmed");
  expect(tms.saved).toHaveLength(1);
});

test("changing A to B and back to A ends on A", async () => {
  const [a, b] = [book("2026-12-28", "morning"), book("2026-12-28", "evening")];
  for (const slot of [a, b, a]) await writeBack.submit(randomUUID(), "A1", slot);
  expect(tms.shipments.get("A1")?.next_attempt?.slot).toBe("morning");
});

test("a decision id can't be reused for something else", async () => {
  const decision = randomUUID();
  await writeBack.submit(decision, "A1", book("2026-12-28", "morning"));
  await expect(writeBack.submit(decision, "A1", book("2026-12-28", "evening"))).rejects.toThrow("already used");
});

test("a restart during an outage finishes the write with the same key", async () => {
  const decision = randomUUID();
  tms.failNext("POST", "lost", ...Array(5).fill("error500"));
  expect((await writeBack.submit(decision, "A1", book("2026-12-28", "evening"))).status).toBe("pending");

  await newWriteBack().resumePending();

  expect(tms.saved).toHaveLength(1);
  expect(tms.calls.filter((c) => c.method === "POST").every((c) => c.key === decision)).toBe(true);
  expect(await events("A1")).toEqual(["WRITE_REQUESTED", "WRITE_DELAYED", "WRITE_CONFIRMED"]);
});

test("an old write stuck in an outage never overwrites a newer choice", async () => {
  tms.failNext("POST", ...Array(6).fill("error500"));
  await writeBack.submit(randomUUID(), "A1", book("2026-12-28", "morning"));
  await writeBack.submit(randomUUID(), "A1", book("2026-12-28", "evening"));
  await writeBack.resumePending();
  expect(tms.saved.map((s) => s.detail)).toEqual(["2026-12-28 evening"]);
});

test("two quick choices are sent in order", async () => {
  tms.failNext("POST", "error500", "lost");
  await Promise.all([
    writeBack.submit(randomUUID(), "A1", book("2026-12-28", "morning")),
    writeBack.submit(randomUUID(), "A1", book("2026-12-28", "evening")),
  ]);
  expect(tms.shipments.get("A1")?.next_attempt?.slot).toBe("evening");
});

test("reports why the TMS refused", async () => {
  const result = await writeBack.submit(randomUUID(), "A1", book("2026-12-27", "morning"));
  expect(result).toEqual({ status: "rejected", errorCode: "SUNDAY" });
});

test("flags a write that the TMS accepted but doesn't show", async () => {
  const decision = randomUUID();
  // The key was somehow used before, so the TMS replays an old reply and ignores this request.
  await tms.fetch("http://tms.test/v1/shipments/A1/reattempt", {
    method: "POST",
    headers: { "idempotency-key": decision },
    body: JSON.stringify({ date: "2026-12-28", slot: "morning" }),
  });
  expect((await writeBack.submit(decision, "A1", book("2026-12-28", "evening"))).status).toBe("mismatch");
});

test.each<TmsWrite>([
  { kind: "address", line1: "Flat 1", landmark: "SBI ATM", city: "Bengaluru", pincode: "560038" },
  { kind: "prepaid" },
  { kind: "rto", reason: "NOT_ORDERED" },
  { kind: "opt_out" },
])("confirms $kind after a lost response", async (write) => {
  tms.failNext("POST", "lost");
  expect((await writeBack.submit(randomUUID(), "A1", write)).status).toBe("confirmed");
  expect(tms.saved).toHaveLength(1);
});

describe("reading back", () => {
  test("a replay remains pending until the live shipment can be checked", async () => {
    const id = randomUUID();
    tms.failNext("POST", "lost");
    tms.failNext("GET", ...Array<"error500">(6).fill("error500"));
    expect((await writeBack.submit(id, "A1", book("2026-12-28", "evening"))).status).toBe("pending");
    await writeBack.resumePending();
    expect(await writeBack.statusOf([id])).toEqual(["confirmed"]);
    expect(tms.saved).toHaveLength(1);
  });

  const reads = () => tms.calls.filter(({ method }) => method === "GET").length;

  test("is skipped when the TMS answers the first time, to save calls for customers", async () => {
    await writeBack.submit(randomUUID(), "A1", book("2026-12-28", "evening"));
    expect(reads()).toBe(0);
  });

  test("happens after a retry, and catches a shipment that changed in between", async () => {
    const real = tms.fetch;
    let posts = 0;
    const client = new TmsClient({
      baseUrl: "http://tms.test", apiKey: "k", baseBackoffMs: 1,
      fetch: (async (url: string, init: RequestInit) => {
        // Between our first try and the retry, someone else moves the delivery.
        if (init.method === "POST" && ++posts === 2) tms.shipments.get("A1")!.next_attempt = { date: "2026-12-29", slot: "morning" };
        return real(url, init);
      }) as typeof fetch,
    });
    tms.failNext("POST", "lost");
    const result = await new WriteBack(db, client, "test").submit(randomUUID(), "A1", book("2026-12-28", "evening"));
    expect(reads()).toBe(1);
    expect(result.status).toBe("mismatch");
  });
});

test("a pincode is looked up once", async () => {
  const client = new TmsClient({ baseUrl: "http://tms.test", apiKey: "k", fetch: tms.fetch });
  await client.getPincode("560038");
  await client.getPincode("560038");
  expect(tms.calls).toHaveLength(1);
});
