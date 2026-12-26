import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AiUnavailableError, NOTHING, readPlainReply, type Understand, type Understanding } from "../src/agent/understand.js";
import { TmsAccounts, type TmsAccount } from "../src/conversations/accounts.js";
import { ConversationService, NotAllowedError, type Source } from "../src/conversations/service.js";
import { openDb, type Db } from "../src/db/db.js";
import { Secrets } from "../src/secrets.js";
import type { NdrEvent } from "../src/tms/types.js";
import { FakeTms } from "./fake-tms.js";

let db: Db;
let tms: FakeTms;
let service: ConversationService;
let account: TmsAccount;
let clock: Date;
let script: Record<string, Partial<Understanding>>;
let aiCalls: number;

const HOUR = 60 * 60_000;
const secrets = new Secrets("a-test-secret-of-enough-length");

const understand: Understand = async (message, context) => {
  aiCalls++;
  if (message === "ai is down") throw new AiUnavailableError("timeout");
  const meaning = readPlainReply(message, context.awaitingYes) ?? { ...NOTHING, ...script[message] };
  return { meaning, usage: { inputTokens: 1000, outputTokens: 100 } };
};

const newService = () => new ConversationService({ db, accounts: new TmsAccounts(db, "http://tms.test", secrets, tms.fetch), understand, secrets, now: () => clock });
const row = async (id: string) => (await db.query<Record<string, any>>(`select * from conversations where id = $1`, [id]))[0]!;
const sentMessages = async (id: string) =>
  (await db.query<{ text: string }>(`select text from messages where conversation_id = $1 and sender = 'agent' order by id`, [id])).map(({ text }) => text);
const timeline = async (awb: string) =>
  (await db.query<{ type: string }>(`select type from shipment_events where awb = $1 order by id`, [awb])).map(({ type }) => type);

async function begin(awb: string, source: Source = "feed", ndr: Partial<NdrEvent> = {}): Promise<string> {
  const started = await service.start(account, tms.addShipment(awb, { reason_code: "CUSTOMER_NOT_REACHABLE", ...ndr }), source);
  return started!.id;
}

beforeAll(async () => void (db = await openDb(undefined)));
afterAll(() => db.close());
beforeEach(async () => {
  await db.query(`truncate messages, conversations, tms_writes, shipment_events, opted_out_phones, tms_accounts`);
  tms = new FakeTms();
  clock = new Date("2026-12-25T05:30:00Z");
  script = { "tomorrow evening": { date: "2026-12-26", slot: "evening" }, "you idiots": { abusive: true } };
  aiCalls = 0;
  service = newService();
  account = await new TmsAccounts(db, "http://tms.test", secrets, tms.fetch).forKey("key-1");
});

test("a full rescue, with the timeline to show for it", async () => {
  const id = await begin("A1");
  await service.receive(id, "tomorrow evening");
  clock = new Date(clock.getTime() + 5 * 60_000);
  await service.receive(id, "yes");

  expect(tms.shipments.get("A1")?.next_attempt).toEqual({ date: "2026-12-26", slot: "evening" });
  expect(await row(id)).toMatchObject({ status: "resolved", outcome: "reattempt", resolved_at: clock, input_tokens: 2000 });
  expect(await timeline("A1")).toEqual([
    "DELIVERY_FAILED", "FIRST_MESSAGE_SENT", "CUSTOMER_REPLIED", "ASKED_TO_CONFIRM",
    "CUSTOMER_REPLIED", "WRITE_REQUESTED", "WRITE_CONFIRMED", "CUSTOMER_CONFIRMED",
  ]);
});

test("only OpenAI tokens contribute to the estimated cost", async () => {
  service = new ConversationService({
    db, accounts: new TmsAccounts(db, "http://tms.test", secrets, tms.fetch), secrets, now: () => clock,
    understand: async (message, context) => {
      const result = await understand(message, context);
      result.usage.provider = message === "yes" ? "openai" : "openrouter";
      return result;
    },
  });
  const id = await begin("A1");
  await service.receive(id, "tomorrow evening");
  expect(await row(id)).toMatchObject({ input_tokens: 0, output_tokens: 0 });
  await service.receive(id, "yes");
  expect(await row(id)).toMatchObject({ outcome: "reattempt", input_tokens: 1000, output_tokens: 100 });
});

test("a yes that repeats the saved day and time books it", async () => {
  script["yes, tomorrow evening"] = { answer: "yes", date: "2026-12-26", slot: "evening" };
  const id = await begin("A1");
  await service.receive(id, "tomorrow evening");
  await service.receive(id, "yes, tomorrow evening");
  expect(tms.saved.map(({ action }) => action)).toEqual(["reattempt"]);
});

test("two messages at once are handled one after the other", async () => {
  const id = await begin("A1");
  await Promise.all([service.receive(id, "tomorrow evening"), service.receive(id, "yes"), service.receive(id, "yes")]);
  expect(tms.saved).toHaveLength(1);
});

test("the same shipment never gets two chats, however it is reported", async () => {
  const ndr = tms.addShipment("A1");
  const results = await Promise.all([service.start(account, ndr, "feed"), service.start(account, ndr, "feed"), service.start(account, ndr, "demo")]);
  expect(results.filter(Boolean)).toHaveLength(1);
});

describe("silence", () => {
  test("one reminder, then the desk, and no more messages", async () => {
    const id = await begin("A1");
    for (let hour = 0; hour < 5; hour++) {
      clock = new Date(clock.getTime() + HOUR);
      await service.remindSilentCustomers();
    }
    expect(await sentMessages(id)).toHaveLength(2);
    expect(await row(id)).toMatchObject({ status: "desk", handover: "NO_REPLY" });
  });

  test("a restart doesn't lose the reminder or send it twice", async () => {
    const id = await begin("A1");
    clock = new Date(clock.getTime() + HOUR);
    for (let i = 0; i < 2; i++) {
      service = newService();
      await service.restore();
      await service.remindSilentCustomers();
    }
    expect(await sentMessages(id)).toHaveLength(2);
  });

  test("replying in time means no reminder", async () => {
    const id = await begin("A1");
    clock = new Date(clock.getTime() + HOUR - 1000);
    await service.receive(id, "tomorrow evening");
    clock = new Date(clock.getTime() + 2000);
    await service.remindSilentCustomers();
    expect((await row(id)).reminded_at).toBeNull();
  });
});

describe("STOP", () => {
  test("during takeover blocks desk replies, handback and future contact without calling AI", async () => {
    const id = await begin("A1");
    await service.takeOver(id, "fatima");
    expect(await service.receive(id, "STOP")).toEqual([]);
    expect(aiCalls).toBe(0);
    expect(await row(id)).toMatchObject({ status: "opted_out", taken_over_by: null, due_at: null });
    expect(tms.shipments.get("A1")?.opted_out).toBe(true);
    await expect(service.deskReply(id, "fatima", "Hello")).rejects.toThrow(NotAllowedError);
    await expect(service.handBack(id, "fatima")).rejects.toThrow(NotAllowedError);
    expect(await sentMessages(await begin("A2"))).toEqual([]);
  });

  test("still works after the customer message limit", async () => {
    const id = await begin("A1");
    await db.query(`insert into messages (conversation_id, sender, text, at)
      select $1, 'customer', 'hello', now() from generate_series(1, 60)`, [id]);
    await service.receive(id, "please stop!");
    expect(tms.shipments.get("A1")?.opted_out).toBe(true);
  });

  test("covers the customer's other shipments, and future ones", async () => {
    const [first, second] = [await begin("A1"), await begin("A2")];
    expect(await service.receive(first, "STOP")).toHaveLength(1);
    expect(await service.receive(second, "tomorrow evening")).toEqual([]);
    const third = await begin("A3");
    expect(await sentMessages(third)).toEqual([]);

    clock = new Date(clock.getTime() + 3 * HOUR);
    await service.remindSilentCustomers();
    expect(await sentMessages(second)).toHaveLength(1);
    await expect(service.takeOver(first, "fatima")).rejects.toThrow(NotAllowedError);
  });

  test("in one tester's chat doesn't silence another's, as the sandbox reuses one phone number", async () => {
    const [mine, theirs] = [await begin("A1", "demo"), await begin("A2", "demo")];
    await service.receive(mine, "STOP");
    expect(await service.receive(theirs, "tomorrow evening")).toHaveLength(1);
  });
});

describe("when the TMS is down", () => {
  test("the booking goes through later, once, and only then counts as resolved", async () => {
    const id = await begin("A1");
    await service.receive(id, "tomorrow evening");
    // Our account object retries 6 times, so this outlasts it.
    tms.failNext("POST", ...Array<"error500">(6).fill("error500"));
    const [reply] = await service.receive(id, "yes");
    expect(reply).toContain("will update it shortly");
    expect(await row(id)).toMatchObject({ status: "active", outcome: null, resolved_at: null, due_at: null });

    await service.retryPendingWrites();
    expect(await row(id)).toMatchObject({ status: "resolved", outcome: "reattempt" });
    expect(tms.saved).toHaveLength(1);
  }, 20_000);
});

test("when the AI is down, a person gets the chat, and STOP still works", async () => {
  const id = await begin("A1");
  expect(await service.receive(id, "ai is down")).toEqual([expect.stringContaining("our team")]);
  expect(await row(id)).toMatchObject({ status: "desk", handover: "AI_DOWN" });
  await service.receive(id, "stop");
  expect(tms.shipments.get("A1")?.opted_out).toBe(true);
});

test.each([5, 24])("a confirmation %i hours later needs fresh consent for a replacement slot", async (hours) => {
  const id = await begin("A1");
  script.today = { date: "2026-12-25", slot: "evening", paysOnline: true };
  await service.receive(id, "today");
  clock = new Date(clock.getTime() + hours * HOUR);
  const [reply] = await service.receive(id, "yes");
  expect(tms.saved).toEqual([]);
  expect(reply).toContain("26 December");
  expect(reply).toContain("Is this correct");
  await service.receive(id, "yes");
  expect(tms.saved.map(({ action }) => action)).toEqual(["payment-mode", "reattempt"]);
  expect(tms.shipments.get("A1")?.next_attempt?.date).toBe("2026-12-26");
});

describe("takeover", () => {
  test("recovers a desk booking saved in the write journal just before a crash", async () => {
    const id = await begin("A1");
    await service.takeOver(id, "fatima");
    const booking = { kind: "reattempt", date: "2026-12-26", slot: "morning" } as const;
    await account.writeBack.submit(randomUUID(), "A1", booking);
    const restarted = newService();
    await restarted.restore();
    await restarted.deskWrite(id, "fatima", booking);
    expect(tms.saved).toHaveLength(1);
    expect(await row(id)).toMatchObject({ outcome: "reattempt" });
  });

  test("repeated desk clicks book once, while a change and reversal both go through", async () => {
    const id = await begin("A1");
    await service.takeOver(id, "fatima");
    const booking = { kind: "reattempt", date: "2026-12-26", slot: "morning" } as const;
    const book = () => service.deskWrite(id, "fatima", booking);
    await Promise.all([book(), book()]);
    service = newService();
    await book();
    expect(tms.saved).toHaveLength(1);
    expect(await sentMessages(id)).toHaveLength(2);
    await service.deskWrite(id, "fatima", { ...booking, slot: "evening" });
    await book();
    expect(tms.saved.map(({ detail }) => detail)).toEqual(["2026-12-26 morning", "2026-12-26 evening", "2026-12-26 morning"]);
  });

  test("silences the agent until the chat is handed back", async () => {
    const id = await begin("A1");
    await service.takeOver(id, "fatima");
    expect(await service.receive(id, "tomorrow evening")).toEqual([]);
    expect(aiCalls).toBe(0);
    await service.deskReply(id, "fatima", "Hello, Fatima here.");
    await expect(service.takeOver(id, "ritu")).rejects.toThrow("already handling");

    await service.handBack(id, "fatima");
    expect(await service.receive(id, "tomorrow evening")).toHaveLength(1);
  });

  test("the desk can book a slot, but not on a Sunday", async () => {
    const id = await begin("A1");
    await expect(service.deskWrite(id, "fatima", { kind: "reattempt", date: "2026-12-26", slot: "morning" })).rejects.toThrow("Take over");
    await service.takeOver(id, "fatima");
    await expect(service.deskWrite(id, "fatima", { kind: "reattempt", date: "2026-12-27", slot: "morning" })).rejects.toThrow("can't be booked");
    await service.deskWrite(id, "fatima", { kind: "reattempt", date: "2026-12-26", slot: "morning" });
    expect(tms.shipments.get("A1")?.next_attempt?.slot).toBe("morning");
    expect(await row(id)).toMatchObject({ status: "human", outcome: "reattempt" });
    await service.handBack(id, "fatima");
    expect(await row(id)).toMatchObject({ status: "resolved" });
  });
});

test("the TMS key is stored encrypted, and works after a restart", async () => {
  const [stored] = await db.query<{ encrypted_key: string }>(`select encrypted_key from tms_accounts`);
  expect(stored!.encrypted_key).not.toContain("key-1");
  expect(secrets.decrypt(stored!.encrypted_key)).toBe("key-1");
  await expect(newService().receive(randomUUID(), "hi")).rejects.toThrow("No conversation");
});
