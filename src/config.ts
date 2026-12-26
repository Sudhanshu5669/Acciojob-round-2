export interface Config {
  port: number;
  databaseUrl: string | undefined;
  tmsBaseUrl: string;
  tmsApiKey: string;
  openAiKey: string;
  openRouterKey?: string;
  openRouterModel: string;
  aiModel: string;
  usdPerMillionInput: number;
  usdPerMillionOutput: number;
  rupeesPerUsd: number;
  appSecret: string;
  consoleUsers: { name: string; password: string }[];
  evalEndpoints: boolean;
  /** Our public address. Set it to get the TMS webhook as well as polling. */
  publicUrl: string | undefined;
  /** 0 turns polling off. */
  pollMinutes: number;
  reminderMinutes: number;
}

const DEV_SECRET = "local-development-only-secret";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const required = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set. See .env.example`);
    return value;
  };
  const number = (name: string, fallback: number): number => {
    const value = env[name] ? Number(env[name]) : fallback;
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
    return value;
  };
  return {
    port: number("PORT", 3000),
    databaseUrl: env.DATABASE_URL || undefined,
    tmsBaseUrl: env.TMS_BASE_URL || "https://d2fx6o52qv8n2b.cloudfront.net",
    tmsApiKey: required("TMS_API_KEY"),
    openAiKey: required("OPENAI_API_KEY"),
    openRouterKey: env.OPENROUTER_API_KEY?.trim() || undefined,
    openRouterModel: env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl:free",
    aiModel: env.AI_MODEL || "gpt-6-luna",
    usdPerMillionInput: number("AI_USD_PER_MILLION_INPUT", 0.1),
    usdPerMillionOutput: number("AI_USD_PER_MILLION_OUTPUT", 0.5),
    rupeesPerUsd: number("RUPEES_PER_USD", 90),
    appSecret: production ? required("APP_SECRET") : env.APP_SECRET || DEV_SECRET,
    consoleUsers: parseUsers(production ? required("CONSOLE_USERS") : env.CONSOLE_USERS || "fatima:ndr-desk-demo,ritu:ops-head-demo"),
    evalEndpoints: env.ENABLE_EVAL_ENDPOINTS === "true",
    publicUrl: env.PUBLIC_URL?.replace(/\/$/, "") || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : undefined),
    pollMinutes: number("POLL_MINUTES", 10),
    reminderMinutes: number("REMINDER_MINUTES", 60),
  };
}

/** "fatima:password,ritu:password" */
function parseUsers(list: string): Config["consoleUsers"] {
  return list.split(",").map((entry) => {
    const colon = entry.indexOf(":");
    const [name, password] = [entry.slice(0, colon).trim(), entry.slice(colon + 1).trim()];
    if (colon < 1 || !password) throw new Error("CONSOLE_USERS must look like name:password,name:password");
    return { name, password };
  });
}
