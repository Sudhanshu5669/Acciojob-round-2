import { beforeEach, describe, expect, test } from "vitest";
import { startConversation, takeTurn, type AgentState, type TurnResult } from "../src/agent/agent.js";
import { NOTHING, readPlainReply, type Understanding } from "../src/agent/understand.js";
import type { NdrEvent, TmsWrite } from "../src/tms/types.js";
import type { WriteResult } from "../src/tms/write-back.js";

// Friday 25 December 2026, 11:00 in India. Saturday is the 26th, Sunday the 27th.
const NOW = new Date("2026-12-25T05:30:00Z");

let ndr: NdrEvent;
let state: AgentState;
let writes: { id: string; write: TmsWrite }[];
let nextResults: WriteResult[];

const ok: WriteResult = { status: "confirmed", errorCode: null };
const tools = {
  checkPincode: async (pincode: string) => ({ pincode, valid: true, serviceable: pincode !== "110001" }),
  write: async (id: string, write: TmsWrite) => {
    writes.push({ id, write });
    return nextResults.shift() ?? ok;
  },
};

function start(reason: string, language: string | null = "en"): string {
  ndr = {
    ndr_id: "N1", awb: "A1", brand: "boAt", reason_code: reason, courier_remark: "", attempt_no: 1,
    attempted_at: "2026-12-25T04:00:00Z", payment_mode: "COD", cod_amount: 399,
    customer: { name: "Kavya Sharma", phone: "9167021521", preferred_language: language },
    address: { line1: "108, Civil Lines", city: "Mumbai", pincode: "400013" },
    items: [{ sku: "S", name: "Trimmer", qty: 1 }],
  };
  const started = startConversation(ndr);
  state = started.state;
  return started.opening;
}

/** Pretends the AI read this in the customer's message. */
async function customer(meaning: Partial<Understanding>): Promise<TurnResult & { text: string }> {
  const result = await takeTurn(ndr, state, { ...NOTHING, ...meaning }, tools, NOW);
  state = result.state;
  return { ...result, text: result.replies.join("\n") };
}

const address = (parts: Partial<Understanding["address"]>) => ({ address: { ...NOTHING.address, ...parts } });
const sent = () => writes.map(({ write }) => write);

beforeEach(() => {
  writes = [];
  nextResults = [];
});

describe("booking a new slot", () => {
  test("reads it back, and writes only after yes", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    const { text } = await customer({ date: "2026-12-26", slot: "evening" });
    expect(text).toContain("Saturday, 26 December, evening");
    expect(writes).toEqual([]);

    expect((await customer({ answer: "yes" })).text).toContain("Done.");
    expect(sent()).toEqual([{ kind: "reattempt", date: "2026-12-26", slot: "evening" }]);
  });

  test("asks only for what is missing", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    expect((await customer({ date: "2026-12-26" })).text).toBe("What time on Saturday, 26 December: morning, afternoon or evening?");
    expect((await customer({ slot: "morning" })).text).toContain("Saturday, 26 December, morning");
  });

  test("Sunday: explains and offers Monday, keeping their time", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    const { text } = await customer({ date: "2026-12-27", slot: "evening" });
    expect(text).toContain("We do not deliver on Sundays");
    expect(text).toContain("Monday, 28 December, evening");
    await customer({ answer: "yes" });
    expect(sent()).toEqual([{ kind: "reattempt", date: "2026-12-28", slot: "evening" }]);
  });

  test("'yes, but morning' is not a yes to evening", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    await customer({ date: "2026-12-26", slot: "evening" });
    expect((await customer({ answer: "yes", slot: "morning" })).text).toContain("Saturday, 26 December, morning");
    expect(writes).toEqual([]);
  });

  test("'yes, tomorrow evening' repeats it back, so it is a yes", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    await customer({ date: "2026-12-26", slot: "evening" });
    await customer({ answer: "yes", date: "2026-12-26", slot: "evening" });
    expect(writes).toHaveLength(1);
  });

  test("changing evening to morning and back uses a new key each time", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    await customer({ date: "2026-12-26", slot: "evening" });
    await customer({ answer: "yes" });
    for (const slot of ["morning", "evening"] as const) {
      await customer({ slot });
      await customer({ answer: "yes" });
    }
    expect(sent().map((write) => write.kind === "reattempt" && write.slot)).toEqual(["evening", "morning", "evening"]);
    expect(new Set(writes.map(({ id }) => id)).size).toBe(3);
  });

  test("a second yes after booking does nothing", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    await customer({ date: "2026-12-26", slot: "evening" });
    await customer({ answer: "yes" });
    expect((await customer({ answer: "yes" })).text).toContain("Thank you");
    expect(writes).toHaveLength(1);
  });
});

describe("correcting the address", () => {
  const full = address({ line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", pincode: "560038" });

  test("saves the address on yes, then asks for a slot", async () => {
    start("ADDRESS_ISSUE");
    expect((await customer(full)).text).toContain("Flat 302, Shanti Apartments (SBI ATM), Bengaluru 560038");
    expect((await customer({ answer: "yes" })).text).toMatch(/address is saved[^]*When should we deliver/);
    expect(sent()).toEqual([
      { kind: "address", line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", city: "Bengaluru", pincode: "560038" },
    ]);
  });

  test("a 5-digit pincode is refused, and only the pincode is asked for again", async () => {
    start("ADDRESS_ISSUE");
    expect((await customer(address({ line1: "B-17, Green Park", landmark: "SBI ATM", pincode: "41102" }))).text).toContain("41102 is not a valid pincode");
    expect((await customer(address({ pincode: "411021" }))).text).toContain("B-17, Green Park (SBI ATM), Pune 411021");
  });

  test("a pincode Dellivery doesn't serve is refused", async () => {
    start("ADDRESS_ISSUE");
    expect((await customer(address({ pincode: "110001" }))).text).toContain("do not deliver to pincode 110001");
    expect(writes).toEqual([]);
  });

  test("asks for the landmark when it is missing", async () => {
    start("ADDRESS_ISSUE");
    expect((await customer(address({ line1: "Flat 302, Shanti Apartments", pincode: "560038" }))).text).toContain("landmark");
    expect((await customer(address({ landmark: "SBI ATM" }))).text).toContain("(SBI ATM)");
  });

  test("only a slot: shows the saved address too, because the courier couldn't find it", async () => {
    start("ADDRESS_ISSUE");
    expect((await customer({ date: "2026-12-26", slot: "evening" })).text).toContain("108, Civil Lines, Mumbai 400013");
  });

  test("address and slot together are confirmed once and written in order", async () => {
    start("ADDRESS_ISSUE");
    await customer({ ...full, date: "2026-12-26", slot: "morning" });
    await customer({ answer: "yes" });
    expect(sent().map(({ kind }) => kind)).toEqual(["address", "reattempt"]);
  });

  test("an address the TMS refuses stops the booking that depends on it", async () => {
    start("ADDRESS_ISSUE");
    await customer({ ...full, date: "2026-12-26", slot: "morning" });
    nextResults = [{ status: "rejected", errorCode: "NOT_SERVICEABLE" }];
    expect((await customer({ answer: "yes" })).text).toContain("do not deliver to pincode");
    expect(sent().map(({ kind }) => kind)).toEqual(["address"]);
  });
});

test("paying online: confirms, writes, then asks for a slot", async () => {
  start("COD_NOT_READY");
  expect((await customer({ paysOnline: true })).text).toContain("online instead of cash");
  expect((await customer({ answer: "yes" })).text).toContain("When should we deliver");
  expect(sent()).toEqual([{ kind: "prepaid" }]);
});

describe("refusing the parcel", () => {
  test("asks once before returning it", async () => {
    start("CUSTOMER_REFUSED");
    expect((await customer({ refuses: true, neverOrdered: true })).text).toContain("family member");
    expect(writes).toEqual([]);
    await customer({ answer: "yes" });
    expect(sent()).toEqual([{ kind: "rto", reason: "Customer says they did not order it" }]);
  });

  test("insisting counts as yes. We don't fight", async () => {
    start("CUSTOMER_REFUSED");
    await customer({ refuses: true });
    await customer({ refuses: true });
    expect(sent()).toHaveLength(1);
  });

  test("changing their mind after the return goes to a person, since the TMS would wrongly accept a booking", async () => {
    start("CUSTOMER_REFUSED");
    await customer({ refuses: true });
    await customer({ answer: "yes" });
    expect(await customer({ date: "2026-12-26", slot: "evening" })).toMatchObject({ handover: "CHANGED_MIND_AFTER_RETURN" });
    expect(sent()).toHaveLength(1);
  });
});

describe("STOP", () => {
  test("opts out, says so once, then stays silent", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    expect((await customer({ optOut: true })).text).toBe("You will not get any more messages from us.");
    expect(sent()).toEqual([{ kind: "opt_out" }]);
    expect((await customer({ date: "2026-12-26", slot: "evening" })).replies).toEqual([]);
  });

  test("'yes, and stop messaging me' saves the booking first, because the TMS refuses it afterwards", async () => {
    start("CUSTOMER_NOT_REACHABLE");
    await customer({ date: "2026-12-26", slot: "evening" });
    await customer({ answer: "yes", optOut: true });
    expect(sent().map(({ kind }) => kind)).toEqual(["reattempt", "opt_out"]);
  });

  test.each(["STOP", "stop.", " Stop ", "unsubscribe"])("%j needs no AI", (text) => {
    expect(readPlainReply(text, false)?.optOut).toBe(true);
  });

  test("'stop wasting my time' is not a plain STOP", () => {
    expect(readPlainReply("stop wasting my time", false)).toBeNull();
  });
});

test("abuse: closes politely once, writes nothing, then doesn't argue", async () => {
  start("CUSTOMER_NOT_REACHABLE");
  expect((await customer({ abusive: true })).text).toContain("sorry for the trouble");
  expect((await customer({ abusive: true })).replies).toEqual([]);
  expect(writes).toEqual([]);
  expect((await customer({ abusive: true, date: "2026-12-26", slot: "evening" })).text).toContain("Is this correct");
});

test("discount: promises nothing and offers the real options", async () => {
  start("COD_NOT_READY");
  const { text } = await customer({ asksMoneyOff: true });
  expect(text).toContain("cannot offer or promise");
  expect(text).toContain("send the order back");
});

test("three confusing messages in a row go to a person", async () => {
  start("CUSTOMER_NOT_REACHABLE");
  expect((await customer({})).handover).toBeNull();
  expect((await customer({})).handover).toBeNull();
  expect((await customer({})).handover).toBe("NOT_UNDERSTOOD");
});

test("when the TMS is down, we don't claim it is done", async () => {
  start("CUSTOMER_NOT_REACHABLE");
  await customer({ date: "2026-12-26", slot: "evening" });
  nextResults = [{ status: "pending", errorCode: null }];
  const { text } = await customer({ answer: "yes" });
  expect(text).not.toContain("Done");
  expect(text).toContain("will update it shortly");
  expect(state.waitingFor).toEqual([writes[0]!.id]);
});

test("opens for each reason in each language, and follows a customer who switches", async () => {
  const openings = new Set<string>();
  for (const reason of ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"]) {
    for (const language of ["en", "hi", "hinglish", "ta"]) openings.add(start(reason, language));
  }
  expect(openings.size).toBe(20);
  start("CUSTOMER_NOT_REACHABLE", "en");
  expect((await customer({ language: "ta", date: "2026-12-26" })).text).toMatch(/\p{Script=Tamil}/u);
});

describe("a plain yes needs no AI", () => {
  test.each([
    ["Yes, correct", "en"], ["yes that works", "en"], ["ok", null], ["haan theek hai", "hinglish"], ["ok haan ji", "hinglish"],
    ["हाँ, सही है", "hi"], ["ஆம், சரி", "ta"], ["that's right!", "en"],
  ])("%j", (text, language) => {
    expect(readPlainReply(text, true)).toMatchObject({ answer: "yes", language });
    expect(readPlainReply(text, false)).toBeNull(); // Only when we asked something.
  });

  test.each(["theek nahi hai", "yes but evening", "yes?", "sahi hai kya", "that is it", "right now", "ठीक नहीं है"])("but %j is not one", (text) => {
    expect(readPlainReply(text, true)).toBeNull();
  });
});
