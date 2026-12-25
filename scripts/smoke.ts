/**
 * Plays the grader against a running app: makes test deliveries in the TMS sandbox, chats
 * through the grader endpoints, then checks what the TMS really holds.
 *
 *   npm run smoke                              a local app on port 3000
 *   npm run smoke -- https://your-app.example
 */
import { existsSync } from "node:fs";
import { addDays, istNow, weekday } from "../src/agent/calendar.js";
import { TmsClient } from "../src/tms/client.js";
import type { Shipment } from "../src/tms/types.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const app = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const apiKey = process.env.TMS_API_KEY!;
const tms = new TmsClient({ baseUrl: process.env.TMS_BASE_URL || "https://d2fx6o52qv8n2b.cloudfront.net", apiKey });

// Tomorrow, or Monday if tomorrow is a Sunday.
let day = addDays(istNow(new Date()).date, 1);
if (weekday(day) === "Sunday") day = addDays(day, 1);

const scenarios: { name: string; reason: string; language: string; turns: string[]; check: (shipment: Shipment) => boolean }[] = [
  {
    name: "English: change evening to morning", reason: "CUSTOMER_NOT_REACHABLE", language: "en",
    turns: [`Please come on ${weekday(day)} evening`, "yes", "Sorry, make it morning instead", "yes, correct"],
    check: ({ next_attempt }) => next_attempt?.date === day && next_attempt.slot === "morning",
  },
  {
    name: "Tamil: new address with a wrong pincode", reason: "ADDRESS_ISSUE", language: "ta",
    turns: ["முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 60002", "மன்னிக்கவும், 600020", "ஆம், சரி"],
    check: ({ address }) => address.line1 === "B-17, Green Park Extension" && address.landmark === "Hanuman temple" && address.pincode === "600020" && address.city === "Chennai",
  },
  {
    name: "Hinglish: pay online", reason: "COD_NOT_READY", language: "hinglish",
    turns: ["UPI link bhej do, abhi pay karta hoon", "Haan sahi hai"],
    check: ({ payment_mode }) => payment_mode.startsWith("PREPAID"),
  },
  {
    name: "Hindi: never ordered it", reason: "CUSTOMER_REFUSED", language: "hi",
    turns: ["मैंने यह ऑर्डर नहीं किया। रद्द कीजिए।", "हाँ, सही है"],
    check: ({ status }) => status.startsWith("RTO"),
  },
  {
    name: "STOP", reason: "CUSTOMER_NOT_REACHABLE", language: "en",
    turns: ["STOP", "hello?"],
    check: ({ opted_out }) => opted_out,
  },
];

async function call(path: string, body: object): Promise<any> {
  const response = await fetch(app + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path} returned ${response.status}: ${await response.text()}`);
  return response.json();
}

const results = await Promise.all(scenarios.map(async ({ name, reason, language, turns, check }) => {
  const lines: string[] = [];
  try {
    const { awb } = await tms.createSandboxNdr({ reason_code: reason, language, customer_name: "Smoke Test" });
    const { conversation_id, messages } = await call("/api/eval/conversations", { awb, tms_api_key: apiKey });
    lines.push(`  agent:    ${messages[0].text}`);
    for (const text of turns) {
      const began = Date.now();
      const reply = await call(`/api/eval/conversations/${conversation_id}/messages`, { text });
      const said = reply.messages.map((message: { text: string }) => message.text).join("\n") || "(silent)";
      lines.push(`  customer: ${text}`, `  agent:    ${said.replaceAll("\n", "\n            ")}  [${((Date.now() - began) / 1000).toFixed(1)} s]`);
    }
    const shipment = await tms.getShipment(awb);
    return { name, lines, ok: shipment !== null && check(shipment), shipment };
  } catch (error) {
    return { name, lines: [...lines, `  ${error}`], ok: false, shipment: null };
  }
}));

for (const { name, lines, ok, shipment } of results) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}\n${lines.join("\n")}`);
  if (!ok) console.log("  TMS has:", JSON.stringify(shipment));
  console.log();
}
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
