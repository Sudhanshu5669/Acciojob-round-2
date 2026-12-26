import { configuredReader } from "../src/agent/understand.js";
import { loadConfig } from "../src/config.js";

process.loadEnvFile(".env");
const config = loadConfig();
if (!config.openRouterKey) throw new Error("Missing OPENROUTER_API_KEY");
const candidates = process.argv.slice(2);
const cases = [
  ["en", "Please deliver tomorrow evening"],
  ["hinglish", "Kal shaam ko bhejo"],
  ["hi", "कल शाम को भेजना"],
  ["ta", "நாளை மாலை அனுப்புங்கள்"],
] as const;
for (const openRouterModel of candidates.length ? candidates : [config.openRouterModel]) {
  for (const [language, text] of cases) {
    const start = Date.now();
    let status = "timeout/network";
    const read = configuredReader({ ...config, openRouterModel, openAiKey: "disabled" }, async (url, init) => {
      if (url !== "https://openrouter.ai/api/v1/chat/completions") return new Response(null, { status: 401 });
      const response = await fetch(url, init);
      status = String(response.status);
      if (!response.ok) {
        const error = (await response.clone().json()).error;
        const detail = error?.metadata?.raw ?? error?.message ?? "";
        console.log(String(detail).replace(/sk-[\w-]+/g, "[hidden]").slice(0, 180));
      }
      return response;
    });
    const result = await read(text, {
      now: new Date("2026-12-28T05:30:00Z"), lastAsked: "When should we deliver?",
      expectingAddress: false, awaitingYes: false, known: [],
    }).catch(() => null);
    const m = result?.meaning;
    const ok = m?.language === language && m.date === "2026-12-29" && m.slot === "evening"
      && !m.refuses && !m.optOut && !m.paysOnline && !m.wantsHuman;
    console.log(openRouterModel, language, status, Date.now() - start, ok ? "pass" : "FAIL");
    if (!ok) { process.exitCode = 1; console.log(m?.language, m?.date, m?.slot); }
    if (status === "429" || status === "404" || status === "401") break;
  }
}
