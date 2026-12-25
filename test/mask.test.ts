import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { maskMessage } from "../src/agent/mask.js";

const known = ["Kavya Sharma", "Kavya", "9167021521", "108, Civil Lines"];
const mask = (text: string, expectingAddress = false) => maskMessage(text, { known, expectingAddress });

test("an address keeps its shape but none of its content", () => {
  const { text, reveal } = mask("The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038");
  expect(text).toBe("The address is wrong. It is [A1], [A2], [A3], near [A4], pincode [PIN1]");
  expect(reveal(["[A1]", "[A2]", "[A3]"])).toBe("Flat 302, Shanti Apartments, Sector 21");
  expect(reveal(["[A4]"])).toBe("SBI ATM");
  expect(reveal(["[PIN1]"])).toBe("560038");
});

test("words between two hidden parts of a house number survive", () => {
  const { text, reveal } = mask("House no 14, Rosewood Heights, 400021");
  expect(text).not.toMatch(/14|Rosewood|Heights|400021/);
  const labels = text.match(/\[A\d\]/g)!;
  expect(reveal(labels)).toBe("House no 14, Rosewood Heights");
});

test.each([
  ["call me on 98765 43210", /98765|43210/],
  ["mera number +91-9876543210 hai", /9876543210/],
  ["I am Kavya, saved address 108, Civil Lines is right", /kavya|civil/i],
  ["my name is Rahul Verma", /rahul|verma/i],
  ["mail me at a.b@example.com", /example/],
  ["aadhaar 1234 5678 9012", /5678/],
  ["मेरा पिनकोड ४०००२१ है", /[४०]|400021/],
])("hides personal data in %j", (message, secret) => {
  expect(mask(message).text).not.toMatch(secret);
});

test.each(["kal shaam ko bhej do", "Give me 20% discount and I will accept it", "I will pay Rs 15000 later", "இன்று மேட்ச் யார் ஜெயித்தார்?"])(
  "leaves an ordinary message alone: %s",
  (message) => expect(mask(message).text).toBe(message),
);

test("a bare reply to our question is hidden too", () => {
  expect(mask("Hanuman temple", true).text).toBe("[A1]");
  expect(mask("41102", true).text).toBe("[PIN1]");
});

describe("every address in the 300 sample chats", () => {
  const samples = readFileSync("sample_conversations.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const addresses = samples.filter((sample) => sample.gold.action === "address_update");

  test("none of it reaches the AI", () => {
    expect(addresses.length).toBeGreaterThan(50);
    for (const { customer_turns, gold } of addresses) {
      const { text } = mask(customer_turns[0]);
      for (const part of [...gold.line1.split(", "), gold.landmark, gold.pincode]) expect(text).not.toContain(part);
    }
  });
});
