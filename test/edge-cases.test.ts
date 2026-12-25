import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { addDays, openSlots } from "../src/agent/calendar.js";
import { LANGUAGES } from "../src/agent/understand.js";

const read = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const cases = read("eval/edge_cases.jsonl");
const existing = [...read("sample_conversations.jsonl"), ...read("eval/hard_cases.jsonl")];

test("50 distinct edge conversations are independent of the baseline", () => {
  expect(cases).toHaveLength(50);
  const ids = new Set(existing.map((sample) => sample.conversation_id));
  const normalize = (turns: string[]) => turns.join(" ").normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
  const chats = new Set(existing.map((sample) => normalize(sample.customer_turns)));
  expect(new Set(cases.map((sample) => sample.scenario)).size).toBe(50);
  for (const sample of cases) {
    const chat = normalize(sample.customer_turns);
    expect(chat).not.toBe("");
    expect(chats.has(chat), sample.conversation_id).toBe(false);
    expect(ids.has(sample.conversation_id)).toBe(false);
    chats.add(chat);
    ids.add(sample.conversation_id);
  }
});

test("every edge case has consistent turn labels and feasible booking dates", () => {
  const actions = ["reattempt", "address", "payment-mode", "rto", "opt-out"];
  for (const { conversation_id, language, customer_turns, minutes_before_turn, gold } of cases) {
    expect(LANGUAGES).toContain(language);
    const writes: string[][] = gold.writes_by_turn;
    expect(writes, conversation_id).toHaveLength(customer_turns.length);
    if (minutes_before_turn) expect(minutes_before_turn).toHaveLength(customer_turns.length);
    let clock = new Date("2026-12-28T05:30:00Z");
    let lastBooking: Date | undefined;
    for (const [i, turn] of writes.entries()) {
      const minutes = minutes_before_turn?.[i] ?? 0;
      expect(Number.isInteger(minutes) && minutes >= 0).toBe(true);
      clock = new Date(clock.getTime() + minutes * 60_000);
      for (const action of turn) expect(actions).toContain(action);
      if (turn.includes("reattempt")) lastBooking = clock;
    }
    if (gold.action === "reattempt" || gold.day_offset !== undefined) {
      expect(lastBooking, conversation_id).toBeDefined();
      expect(openSlots(addDays("2026-12-28", gold.day_offset), lastBooking!), conversation_id).toContain(gold.slot);
    }
    if (gold.action === "address_update") expect(writes.flat()).toContain("address");
    if (gold.action === "opt_out") expect(writes.flat().at(-1)).toBe("opt-out");
    if (gold.action === "handover") expect(gold.handover).toBeTruthy();
  }
});
