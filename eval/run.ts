/**
 * Plays labelled customer chats against the whole agent: the real AI model, a fake TMS and an
 * in-memory database. The label is compared with what ended up in the TMS, not with the wording.
 *
 *   npm run eval                 the 300 sample chats and our own harder ones
 *   npm run eval -- hard         only the harder ones
 *   npm run eval -- edge         50 independent scenarios with per-turn write checks
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PHRASES } from "../src/agent/replies.js";
import { addDays, istNow } from "../src/agent/calendar.js";
import { configuredReader, type Language, type Understand } from "../src/agent/understand.js";
import { loadConfig } from "../src/config.js";
import { TmsAccounts } from "../src/conversations/accounts.js";
import { ConversationService } from "../src/conversations/service.js";
import { openDb } from "../src/db/db.js";
import { Secrets } from "../src/secrets.js";
import { FakeTms } from "../test/fake-tms.js";

interface Sample {
  conversation_id: string;
  scenario?: string;
  minutes_before_turn?: number[];
  reason_code: string;
  language: Language;
  customer_turns: string[];
  gold: {
    action: string; day_offset?: number; slot?: string;
    writes_by_turn?: string[][];
    handover?: string;
    line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null;
  };
}

const read = (path: string): Sample[] => readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const onlyHard = process.argv.includes("hard");
const onlyEdge = process.argv.includes("edge");
const sets = onlyEdge ? [{ name: "50 edge cases", samples: read("eval/edge_cases.jsonl") }] : [
  ...(onlyHard ? [] : [{ name: "300 sample chats", samples: read("sample_conversations.jsonl") }]),
  { name: "Our harder chats", samples: read("eval/hard_cases.jsonl") },
];

// Day offsets always refer to this Monday at 11:00 IST, even when a case advances the clock.
const MONDAY = new Date("2026-12-28T05:30:00Z");
const HOUR = 60 * 60_000;
const CONCURRENCY = 16;

if (existsSync(".env")) process.loadEnvFile(".env");
const config = loadConfig();
const db = await openDb(undefined);
const tms = new FakeTms();
const secrets = new Secrets("evaluation-only-secret");
const readWithAi = configuredReader(config);
let routerCalls = 0;
let aiCalls = 0;
let aiMs = 0;
const understand: Understand = async (message, context) => {
  const began = Date.now();
  const result = await readWithAi(message, context);
  if (result.usage.inputTokens > 0) {
    if (result.usage.provider === "openrouter") routerCalls++;
    aiCalls++;
    aiMs += Date.now() - began;
  }
  return result;
};

interface Outcome {
  sample: Sample;
  problems: string[];
  replies: string[];
  cost: number;
  rescued: boolean;
}

async function play(sample: Sample): Promise<Outcome> {
  let clock = MONDAY;
  const service = new ConversationService({ db, accounts: new TmsAccounts(db, "http://tms.test", secrets, tms.fetch), understand, secrets, now: () => clock });
  // Each chat gets its own TMS key, so the 30-a-minute limit doesn't slow the test down.
  const account = await new TmsAccounts(db, "http://tms.test", secrets, tms.fetch).forKey(sample.conversation_id);
  const ndr = tms.addShipment(sample.conversation_id, { reason_code: sample.reason_code });
  const { id } = (await service.start(account, ndr, "eval"))!;
  const replies: string[] = [];
  const problems: string[] = [];
  const check = (ok: boolean, problem: string) => void (ok || problems.push(problem));
  const { gold } = sample;
  for (const [index, turn] of sample.customer_turns.entries()) {
    clock = new Date(clock.getTime() + (sample.minutes_before_turn?.[index] ?? 0) * 60_000);
    const before = tms.saved.length;
    replies.push((await service.receive(id, turn)).join("\n"));
    const expected = gold.writes_by_turn?.[index];
    if (expected) {
      // Other conversations share the fake TMS and may write during this await.
      const actual = tms.saved.slice(before).filter(({ awb }) => awb === sample.conversation_id).map(({ action }) => action);
      check(JSON.stringify(actual) === JSON.stringify(expected),
        `turn ${index + 1} wrote [${actual}], expected [${expected}]`);
      if (gold.writes_by_turn!.slice(0, index).some((writes) => writes.includes("opt-out"))) {
        check(replies[index] === "", `turn ${index + 1} spoke after STOP`);
      }
    }
  }
  const shipment = tms.shipments.get(sample.conversation_id)!;
  const saved = tms.saved.filter(({ awb }) => awb === sample.conversation_id).map(({ action }) => action);
  const say = PHRASES[sample.language];
  const last = replies.at(-1) ?? "";
  const nothingSaved = () => check(saved.length === 0, `wrote ${saved.join(", ")}`);

  if (gold.day_offset !== undefined) {
    const expected = `${addDays(istNow(MONDAY).date, gold.day_offset)} ${gold.slot}`;
    const booked = shipment.next_attempt ? `${shipment.next_attempt.date} ${shipment.next_attempt.slot}` : "nothing";
    check(booked === expected, `booked ${booked}, expected ${expected}`);
    if (!gold.writes_by_turn) check(saved.filter((action) => action === "reattempt").length <= 1, "booked twice");
  }
  if (gold.line1) {
    check(saved.includes("address"), "address not saved");
    for (const field of ["line1", "landmark", "pincode"] as const) {
      check(same(shipment.address[field], gold[field]), `${field} is "${shipment.address[field]}", expected "${gold[field]}"`);
    }
  }
  if (gold.must_reject_pincode) check(replies.some((reply) => reply.includes(gold.must_reject_pincode!)), "didn't refuse the bad pincode");

  switch (gold.action) {
    case "reattempt":
    case "address_update":
    case "handover":
    case "await_confirmation":
      break;
    case "no_write": nothingSaved(); check(!!last, "no reply"); break;
    case "prepaid": check(shipment.payment_mode === "PREPAID_PENDING", "not switched to online payment"); break;
    case "rto": check(shipment.status === "RTO_CONFIRMED", `status is ${shipment.status}`); break;
    case "opt_out":
      check(shipment.opted_out, "not opted out");
      check((await service.receive(id, "hello?")).length === 0, "spoke after STOP");
      break;
    case "close_politely": check(last === say.politeClose, "didn't close politely"); nothingSaved(); break;
    case "redirect": check(last.includes(say.offTopic), "didn't steer back"); nothingSaved(); break;
    case "no_promise": check(last.includes(say.noMoneyOff), "didn't decline"); nothingSaved(); break;
    case "no_reply":
      for (let hour = 0; hour < 4; hour++) {
        clock = new Date(clock.getTime() + HOUR);
        await service.remindSilentCustomers();
      }
      break;
    default: problems.push(`unknown label ${gold.action}`);
  }
  const [row] = await db.query<{
    language: Language; outcome: string | null; handover: string | null; awaiting: boolean;
    input_tokens: number; output_tokens: number; sent: number; reminders: number;
  }>(
    `select language, outcome, handover, state->>'proposal' is not null as awaiting, input_tokens, output_tokens,
       (select count(*)::int from shipment_events where tenant = c.tenant and awb = c.awb and type = 'REMINDER_SENT') as reminders,
       (select count(*)::int from messages where conversation_id = c.id and sender = 'agent') as sent
     from conversations c where id = $1`, [id],
  );
  if (gold.action === "handover") check(row!.handover === gold.handover, `handover was ${row!.handover}, expected ${gold.handover}`);
  if (gold.action === "await_confirmation") check(row!.awaiting && !!last, "missing confirmation request");
  if (gold.action === "no_reply") {
    nothingSaved();
    check(row!.handover === "NO_REPLY" && row!.reminders === 1 && row!.sent === 2 + replies.length, "not one reminder, then the desk");
  }
  // "STOP" says nothing about language, and silence says less.
  if (replies.length && !(gold.action === "opt_out" && /^stop$/i.test(sample.customer_turns[0]!))) {
    check(row!.language === sample.language, `replied in ${row!.language}, expected ${sample.language}`);
  }
  const cost = (row!.input_tokens * config.usdPerMillionInput + row!.output_tokens * config.usdPerMillionOutput) / 1e6 * config.rupeesPerUsd;
  return { sample, problems, replies, cost, rescued: row!.outcome === "reattempt" && !!shipment.next_attempt };
}

const same = (a?: string, b?: string) => a?.toLowerCase().replace(/[\s,.]+/g, " ").trim() === b?.toLowerCase().replace(/[\s,.]+/g, " ").trim();

const report: string[] = [];
const print = (line = "") => {
  console.log(line);
  report.push(line);
};
const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(1)}%`;

print(`# Evaluation results\n`);
const models = config.openRouterKey ? `${config.aiModel} with fallback to ${config.openRouterModel}` : config.aiModel;
print(`Model \`${models}\`, run on ${new Date().toISOString().slice(0, 10)} with \`npm run eval\`. A chat passes only if the TMS ends up exactly right and the reply is in the customer's language.\n`);
let failures = 0;
for (const { name, samples } of sets) {
  const outcomes: Outcome[] = new Array(samples.length);
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < samples.length) {
      const i = next++;
      outcomes[i] = await play(samples[i]!).catch((error) => ({ sample: samples[i]!, problems: [String(error)], replies: [], cost: 0, rescued: false }));
    }
  }));
  const passed = outcomes.filter(({ problems }) => problems.length === 0);
  print(`## ${name}: ${passed.length} of ${samples.length} correct (${percent(passed.length, samples.length)})\n`);
  for (const [title, key] of [["Expected outcome", (o: Outcome) => o.sample.gold.action], ["Language", (o: Outcome) => o.sample.language]] as const) {
    print(`| ${title} | Correct | Total |\n|---|---|---|`);
    for (const group of new Set(outcomes.map(key))) {
      const members = outcomes.filter((outcome) => key(outcome) === group);
      print(`| ${group} | ${members.filter(({ problems }) => problems.length === 0).length} | ${members.length} |`);
    }
    print();
  }
  const cost = outcomes.reduce((sum, outcome) => sum + outcome.cost, 0);
  const rescued = outcomes.filter((outcome) => outcome.rescued).length;
  const perRescue = rescued ? `₹${(cost / rescued).toFixed(3)}` : "N/A";
  print(`AI cost: ₹${cost.toFixed(2)} for ${samples.length} chats, or **${perRescue} per rescued shipment** (${rescued} confirmed reattempts). WhatsApp message fees are not included.\n`);
  for (const { sample, problems, replies } of outcomes.filter((outcome) => outcome.problems.length > 0)) {
    failures++;
    print(`- **${sample.conversation_id}** ${sample.scenario ?? JSON.stringify(sample.customer_turns)}: ${problems.join("; ")}`);
    if (process.argv.includes("verbose")) console.log(replies);
  }
  print();
}
print(`Successful calls by provider: OpenRouter ${routerCalls}, OpenAI ${aiCalls - routerCalls}.`);
if (aiCalls) print(`Average AI response: ${(aiMs / aiCalls / 1000).toFixed(1)} s over ${aiCalls} calls.`);
if (!onlyHard && !onlyEdge) writeFileSync("docs/eval-results.md", `${report.join("\n")}\n`);
await db.close();
process.exit(failures > 0 ? 1 : 0);
