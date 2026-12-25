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

test.each([
  ["House no 14, Rosewood Heights, 400021", "[A1], [A2], [PIN1]"],
  ["House no is missing. It is Flat 9, near City Mall", "House no is missing. It is [A1], near [A2]"],
  ["mera ghar shiv mandir ke peeche hai", "mera ghar [A1] ke peeche hai"],
  ["ghar no 14, gali no 3, Laxmi Nagar", "[A1], [A2], [A3]"],
  ["வீட்டு எண் 7, காந்தி தெரு, முருகன் கோவில் அருகில்", "[A1], [A2], [A3] அருகில்"],
  ["ghar pe koi nahi hai, 400021", "ghar pe koi nahi hai, [PIN1]"],
])("hides only the address in %j", (message, masked) => {
  const { text, reveal } = mask(message);
  expect(text).toBe(masked);
  expect(message).toContain(reveal(["[A1]"]) ?? "");
});

test.each([
  ["call me on 98765 43210", /98765|43210/],
  ["call 987.654.3210 tomorrow", /987|654|3210/],
  ["call 98765/43210", /98765|43210/],
  ["call +91 (987) 654–3210", /987|654|3210/],
  ["फ़ोन ९८७.६५४.३२१०", /[०-९]|987|654|3210/],
  ["mera number +91-9876543210 hai", /9876543210/],
  ["I am Kavya, saved address 108, Civil Lines is right", /kavya|civil/i],
  ["my name is Rahul Verma", /rahul|verma/i],
  ["mail me at a.b@example.com", /example/],
  ["aadhaar 1234 5678 9012", /5678/],
  ["मेरा पिनकोड ४०००२१ है", /[४०]|400021/],
  // No pincode or street word to give these away.
  ["B-17, Reliance Fresh के पास", /B-17|Reliance/],
  ["leave it near Rosewood", /Rosewood/],
  ["முருகன் கோவில் அருகில் வாருங்கள்", /முருகன்/],
])("hides personal data in %j", (message, secret) => {
  expect(mask(message).text).not.toMatch(secret);
});

test.each(["kal shaam ko bhej do", "Give me 20% discount and I will accept it", "I will pay Rs 15000 later", "28/12 ko shaam 5 baje", "come on 28 after 4pm", "இன்று மேட்ச் யார் ஜெயித்தார்?"])(
  "leaves an ordinary message alone: %s",
  (message) => expect(mask(message).text).toBe(message),
);

test.each([
  "I want to talk to a real person",
  "kisi insaan se baat karwao",
  "मुझे किसी इंसान से बात करनी है",
  "अपने कर्मचारी से बात कराइए",
  "யாராவது ஒருவரிடம் பேச வேண்டும்",
  "புதிய முகவரியை உங்கள் ஊழியரிடம் நேரடியாகச் சொல்ல விரும்புகிறேன். ஒருவரை இணைக்கவும்.",
])("asking for a person stays readable while we wait for an address: %j", (message) => {
  expect(mask(message, true).text).toBe(message);
});

test.each([
  ["किसी इंसान से बात कराइए, मकान 14, चंदन मार्ग", "किसी इंसान से बात कराइए, [A1], [A2]"],
  ["ஊழியரிடம் பேச வேண்டும், எண் 23, குறிஞ்சி தெரு", "ஊழியரிடம் பேச வேண்டும், எண் [A1], [A2]"],
])("an address sent along with that request is still hidden: %j", (message, masked) => {
  expect(mask(message, true).text).toBe(masked);
});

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

test.each([
  ["Flat 9, Lotus Towers, near City Mall, 400021", "City Mall"],
  ["Flat 9, landmark: SBI ATM", "SBI ATM"],
  ["Flat 9, Sector 21, Hanuman temple ke paas, pincode 40002", "Hanuman temple"],
  ["B-17, Reliance Fresh के पास", "Reliance Fresh"],
  ["B-17, காந்தி தெரு, முருகன் கோவில் அருகில்", "முருகன் கோவில்"],
  ["Flat 9, Lotus Towers", null],
])("finds the landmark in %j without the AI", (message, expected) => {
  const { landmark, reveal } = mask(message);
  expect(landmark && reveal([landmark])).toBe(expected);
});
