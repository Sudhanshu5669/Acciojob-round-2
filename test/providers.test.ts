import { expect, test, vi } from "vitest";
import { AiUnavailableError, configuredReader } from "../src/agent/understand.js";
import { loadConfig } from "../src/config.js";

const config = loadConfig({ TMS_API_KEY: "test", OPENAI_API_KEY: "paid", OPENROUTER_API_KEY: "free" });
const context = {
  now: new Date("2026-12-28T05:30:00Z"), lastAsked: "When should we deliver?",
  known: ["Kavya Sharma", "9167021521"], expectingAddress: false, awaitingYes: false,
};
const message = "Kavya Sharma, 9167021521. Come tomorrow evening";
const form = {
  language: "en", answer: null, date: "2026-12-29", slot: "evening",
  address_line1: [], address_landmark: [], address_pincode: null, address_city: null,
  saved_address_is_right: false, pays_online: false, refuses: false, never_ordered: false,
  opt_out: false, abusive: false, asks_money_off: false, off_topic: false, wants_human: false, question: null,
};
function completion(data: unknown = form, reason = "stop") {
  return Response.json({
    choices: [{ finish_reason: reason, message: { content: JSON.stringify(data) } }],
    usage: { prompt_tokens: 100, completion_tokens: 50 },
  });
}

test("local answers skip both APIs and a successful OpenAI call skips OpenRouter", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(completion());
  const read = configuredReader(config, fetch);
  expect((await read("STOP", context)).meaning.optOut).toBe(true);
  expect((await read("हाँ", { ...context, awaitingYes: true })).meaning.answer).toBe("yes");
  expect((await read(message, context)).usage.provider).toBe("openai");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toBe("https://api.openai.com/v1/chat/completions");
});

test.each(["429", "402", "timeout", "bad schema", "truncated"])("fallback on %s keeps prompts masked and credentials separate", async (failure) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementationOnce(async () => {
    if (failure === "timeout") throw new Error("timeout");
    if (failure === "429") return new Response(null, { status: 429 });
    if (failure === "402") return new Response(null, { status: 402 });
    return failure === "bad schema" ? completion({ ...form, refuses: "false" }) : completion(form, "length");
  }).mockImplementation(async () => completion());
  const read = configuredReader(config, fetch);
  expect(await read(message, context)).toMatchObject({ usage: { provider: "openrouter" }, meaning: { slot: "evening" } });
  await read(message, context);
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).host)).toEqual(["api.openai.com", "openrouter.ai", "openrouter.ai"]);
  for (const [index, [, init]] of fetch.mock.calls.entries()) {
    expect(new Headers(init?.headers).get("authorization")).toBe(index ? "Bearer free" : "Bearer paid");
    expect(String(init?.body)).not.toMatch(/kavya|sharma|9167021521/i);
    const payload = JSON.parse(String(init?.body));
    if (index) expect(payload.model).toMatch(/:free$/);
    else expect(payload.store).toBe(false);
  }
});

test("OpenAI becomes the default again after the cooldown", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockImplementation(async () => completion());
    const read = configuredReader(config, fetch);
    expect((await read(message, context)).usage.provider).toBe("openrouter");
    clock.mockReturnValue(30_999);
    expect((await read(message, context)).usage.provider).toBe("openrouter");
    clock.mockReturnValue(31_000);
    expect((await read(message, context)).usage.provider).toBe("openai");
  } finally {
    clock.mockRestore();
  }
});

test("no router key preserves OpenAI and a paid router model is rejected", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(completion());
  const result = await configuredReader({ ...config, openRouterKey: undefined }, fetch)(message, context);
  expect(result.usage.provider).toBe("openai");
  expect(() => configuredReader({ ...config, openRouterModel: "paid" })).toThrow(/:free/);
});

test("both providers failing signals desk handover", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(null, { status: 401 }));
  await expect(configuredReader(config, fetch)(message, context)).rejects.toThrow(AiUnavailableError);
  expect(fetch).toHaveBeenCalledTimes(2);
});
