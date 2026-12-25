import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { TmsClient, TmsUnavailableError } from "../src/tms/client.js";
import { NOTHING, openAiReader, readPlainReply, type Understand } from "../src/agent/understand.js";
import { buildApp, webhookPath } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { TmsAccounts, type TmsAccount } from "../src/conversations/accounts.js";
import { Intake } from "../src/conversations/intake.js";
import { ConversationService } from "../src/conversations/service.js";
import { openDb, type Db } from "../src/db/db.js";
import { Secrets } from "../src/secrets.js";
import { FakeTms } from "./fake-tms.js";

let db: Db;
let app: FastifyInstance;
let tms: FakeTms;
let service: ConversationService;
let account: TmsAccount;
let intake: Intake;
const secrets = new Secrets("a-test-secret-of-enough-length");
const env = { TMS_API_KEY: "ours", OPENAI_API_KEY: "x", CONSOLE_USERS: "fatima:pw-one,ritu:pw-two", ENABLE_EVAL_ENDPOINTS: "true" };

const understand: Understand = async (message, { awaitingYes }) => ({
  meaning: readPlainReply(message, awaitingYes) ?? { ...NOTHING, ...(message === "tomorrow" ? { date: tomorrow(), slot: "evening" as const } : {}) },
  usage: { inputTokens: 10, outputTokens: 1 },
});
/** The next day that isn't a Sunday, since these tests use the real clock. */
function tomorrow(): string {
  const day = new Date(Date.now() + 5.5 * 3_600_000 + 86_400_000);
  if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

async function newApp(overrides: Record<string, string> = {}): Promise<FastifyInstance> {
  const accounts = new TmsAccounts(db, "http://tms.test", secrets, tms.fetch);
  account = await accounts.forKey("ours");
  service = new ConversationService({ db, accounts, understand, secrets });
  intake = new Intake(db, service, account);
  return buildApp({ config: loadConfig({ ...env, ...overrides }), db, secrets, accounts, service, account, intake }, { logs: false });
}

const post = (url: string, payload: object, cookie = "") => app.inject({ method: "POST", url, payload, headers: { cookie } });
const get = (url: string, cookie = "") => app.inject({ url, headers: { cookie } });
async function signIn(name = "fatima", password = "pw-one"): Promise<string> {
  const response = await post("/api/console/login", { name, password });
  return String(response.headers["set-cookie"]).split(";")[0]!;
}

beforeAll(async () => void (db = await openDb(undefined)));
afterAll(() => db.close());
beforeEach(async () => {
  await db.query(`truncate messages, conversations, tms_writes, shipment_events, opted_out_phones, tms_accounts`);
  tms = new FakeTms();
  app = await newApp();
});

describe("grader endpoints", () => {
  test.each([false, true])("waits for confirmation after client retry exhaustion (prolonged outage: %s)", async (prolonged) => {
    tms.addShipment("A1", { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const start = await post("/api/eval/conversations", { awb: "A1", tms_api_key: "graders-key" });
    const url = `/api/eval/conversations/${start.json().conversation_id}/messages`;
    await post(url, { text: "tomorrow" });
    const unavailable = new TmsUnavailableError(6, "timeout");
    const write = vi.spyOn(TmsClient.prototype, "write").mockRejectedValueOnce(unavailable);
    try {
      if (prolonged) write.mockRejectedValueOnce(unavailable);
      const result = await post(url, { text: "yes" });
      expect(write).toHaveBeenCalledTimes(2);
      expect(write.mock.calls[0]![2]).toBe(write.mock.calls[1]![2]);
      if (prolonged) {
        expect(result.statusCode).toBe(503);
        expect(result.json()).not.toHaveProperty("messages");
        expect(tms.saved).toHaveLength(0);
        await service.retryPendingWrites();
      } else {
        expect(result.statusCode).toBe(200);
        expect(result.json().messages[0].text).toContain("Done");
      }
      expect(tms.saved).toHaveLength(1);
    } finally {
      write.mockRestore();
    }
  });

  test("start a chat, answer it, and have the TMS written by the time we reply", async () => {
    tms.addShipment("A1", { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const start = await post("/api/eval/conversations", { awb: "A1", tms_api_key: "graders-key" });
    expect(start.statusCode).toBe(200);
    expect(start.json()).toEqual({ conversation_id: expect.any(String), messages: [{ text: expect.stringContaining("Dellivery") }] });

    const url = `/api/eval/conversations/${start.json().conversation_id}/messages`;
    expect((await post(url, { text: "tomorrow" })).json()).toEqual({ messages: [{ text: expect.stringContaining("Is this correct") }] });
    tms.failNext("POST", "lost"); // The graders' TMS saves the write and drops the reply.
    expect((await post(url, { text: "yes" })).json()).toEqual({ messages: [{ text: expect.stringContaining("Done") }] });
    expect(tms.saved).toEqual([{ awb: "A1", action: "reattempt", detail: `${tomorrow()} evening` }]);
  });

  test("the same shipment can be tested twice", async () => {
    tms.addShipment("A1");
    const ids = [];
    for (let i = 0; i < 2; i++) ids.push((await post("/api/eval/conversations", { awb: "A1", tms_api_key: "k" })).json().conversation_id);
    expect(new Set(ids).size).toBe(2);
  });

  test("bad requests get a clear answer", async () => {
    expect((await post("/api/eval/conversations", { awb: "NOPE", tms_api_key: "k" })).statusCode).toBe(404);
    expect((await post("/api/eval/conversations", { awb: "A1" })).statusCode).toBe(400);
    expect((await post("/api/eval/conversations/not-an-id/messages", { text: "hi" })).statusCode).toBe(400);
    expect((await post("/api/eval/conversations/7b0e5c0a-0000-4000-8000-000000000000/messages", { text: "hi" })).statusCode).toBe(404);
  });

  test("don't exist unless the flag is on", async () => {
    app = await newApp({ ENABLE_EVAL_ENDPOINTS: "" });
    expect((await post("/api/eval/conversations", { awb: "A1", tms_api_key: "k" })).statusCode).toBe(404);
  });
});

describe("console", () => {
  test("shows nothing without a valid sign-in", async () => {
    for (const path of ["me", "chats", "metrics", "brands", "live", "chats/x"]) expect((await get(`/api/console/${path}`)).statusCode).toBe(401);
    expect((await post("/api/console/chats/x/take-over", {})).statusCode).toBe(401);
    expect((await post("/api/console/login", { name: "fatima", password: "wrong" })).statusCode).toBe(401);
    const forged = (await signIn()).replace("fatima", "ritu");
    expect((await get("/api/console/me", forged)).statusCode).toBe(401);
  });

  test("lists, filters, opens and takes over a chat", async () => {
    const cookie = await signIn();
    const first = await service.start(account, tms.addShipment("A1", { brand: "Plum" }), "feed");
    await service.start(account, tms.addShipment("A2"), "feed");

    expect((await get("/api/console/chats", cookie)).json().chats).toHaveLength(2);
    const { chats, counts } = (await get("/api/console/chats?brand=Plum&search=a1", cookie)).json();
    expect(chats.map((chat: { awb: string }) => chat.awb)).toEqual(["A1"]);
    expect(counts).toMatchObject({ all: 1, active: 1 });

    await post(`/api/console/chats/${first!.id}/take-over`, {}, cookie);
    expect((await post(`/api/console/chats/${first!.id}/take-over`, {}, await signIn("ritu", "pw-two"))).statusCode).toBe(409);
    await post(`/api/console/chats/${first!.id}/messages`, { text: "Fatima here" }, cookie);
    const chat = (await get(`/api/console/chats/${first!.id}`, cookie)).json();
    expect(chat).toMatchObject({ status: "human", takenOverBy: "fatima", phone: "••••••0000" });
    expect(chat.messages.at(-1)).toMatchObject({ sender: "desk", text: "Fatima here" });
  });

  test("metrics count only what the TMS confirmed, and leave out graders' chats", async () => {
    const cookie = await signIn();
    const { id } = (await service.start(account, tms.addShipment("A1", { reason_code: "CUSTOMER_NOT_REACHABLE" }), "feed"))!;
    await service.start(account, tms.addShipment("A2"), "feed");
    await service.start(account, tms.addShipment("A3"), "eval");
    await service.receive(id, "tomorrow");
    expect((await get("/api/console/metrics", cookie)).json()).toMatchObject({ failed: 2, contacted: 2, replied: 1, resolved: 0, rescued: 0 });
    await service.receive(id, "yes");
    expect((await get("/api/console/metrics", cookie)).json()).toMatchObject({ resolved: 1, rescued: 1, rescued_after_reply: 1, returned: 0 });

    // A slot the desk books for a silent customer is a rescue, but not one that came from a reply.
    const silent = (await service.start(account, tms.addShipment("A4"), "feed"))!;
    await service.takeOver(silent.id, "fatima");
    await service.deskWrite(silent.id, "fatima", { kind: "reattempt", date: tomorrow(), slot: "evening" });
    expect((await get("/api/console/metrics", cookie)).json()).toMatchObject({ rescued: 2, rescued_after_reply: 1 });
  });
});

describe("finding failed deliveries", () => {
  test("polling reads every page and starts each chat once", async () => {
    for (let i = 0; i < 120; i++) tms.addShipment(`F${i}`);
    expect(await intake.poll()).toBe(120);
    expect(await intake.poll()).toBe(0);
  }, 20_000);

  test("a poll that breaks halfway is finished by the next one", async () => {
    for (let i = 0; i < 60; i++) tms.addShipment(`F${i}`);
    const read = tms.fetch;
    let calls = 0;
    const flaky = new TmsAccounts(db, "http://tms.test", secrets, (async (...args: Parameters<typeof fetch>) => {
      if (++calls === 2) return new Response(`{"error":{"code":"GONE","message":""}}`, { status: 410 });
      return read(...args);
    }) as typeof fetch);
    const broken = new Intake(db, service, await flaky.forKey("ours"));
    expect(await broken.poll()).toBe(50);
    expect(await broken.poll()).toBe(10);
  }, 20_000);

  test("the webhook needs its secret address", async () => {
    expect((await post("/api/tms/webhook/guess", { awb: "A1" })).statusCode).toBe(404);
    expect((await post(webhookPath(secrets), { awb: "A1" })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: webhookPath(secrets) })).statusCode).toBe(200);
  });
});

test("a customer link opens only that customer's chat", async () => {
  const started = (await service.start(account, tms.addShipment("A1"), "feed"))!;
  expect((await get(`/api/chat/${started.linkToken}`)).json().messages).toHaveLength(1);
  expect((await get(`/api/chat/${started.id}`)).statusCode).toBe(404);
  expect((await post(`/api/chat/${started.linkToken}/messages`, { text: "  " })).statusCode).toBe(400);
});

test("OpenAI never receives the customer's name, phone or address", async () => {
  let sent = "";
  const read = openAiReader({
    apiKey: "x", model: "m",
    fetch: (async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return new Response("{}", { status: 400 });
    }) as unknown as typeof fetch,
    maxAttempts: 1,
  });
  await read("Hi, Kavya Sharma here, 9167021521. Flat 302, Rosewood Heights, near Hanuman temple, 560038. Come tomorrow evening", {
    now: new Date(), lastAsked: "We asked for the address.", expectingAddress: true, awaitingYes: false, known: ["Kavya Sharma", "Kavya", "Sharma", "9167021521"],
  }).catch(() => {});
  expect(sent).toContain("tomorrow evening");
  expect(sent).not.toMatch(/kavya|sharma|91670|302|rosewood|hanuman|560038/i);
  expect(JSON.parse(sent).store).toBe(false);
});
