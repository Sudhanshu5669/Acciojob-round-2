import { buildApp, webhookPath } from "./app.js";
import { openAiReader } from "./agent/understand.js";
import { loadConfig } from "./config.js";
import { TmsAccounts } from "./conversations/accounts.js";
import { Intake } from "./conversations/intake.js";
import { ConversationService } from "./conversations/service.js";
import { openDb } from "./db/db.js";
import { Secrets } from "./secrets.js";

const config = loadConfig();
const db = await openDb(config.databaseUrl, ".data");
const secrets = new Secrets(config.appSecret);
const accounts = new TmsAccounts(db, config.tmsBaseUrl, secrets);
const account = await accounts.forKey(config.tmsApiKey);
const service = new ConversationService({
  db, accounts, secrets,
  understand: openAiReader({ apiKey: config.openAiKey, model: config.aiModel }),
  reminderAfterMs: config.reminderMinutes * 60_000,
});
const intake = new Intake(db, service, account, (message, detail) => app.log.info(detail, message));
const app = await buildApp({ config, db, secrets, accounts, service, account, intake });

await service.restore();
await intake.restore();
await app.listen({ port: config.port, host: "0.0.0.0" });

/** Runs a job over and over, never two at once, and survives a failure. */
function repeat(name: string, everyMs: number, job: () => Promise<unknown>): NodeJS.Timeout {
  let running = false;
  return setInterval(async () => {
    if (running) return;
    running = true;
    await job().catch((error) => app.log.error({ job: name, error: error?.name }, "Background job failed. It will run again"));
    running = false;
  }, everyMs);
}

const jobs = [
  repeat("reminders", 15_000, () => service.remindSilentCustomers()),
  repeat("pending writes", 60_000, () => service.retryPendingWrites()),
];
if (config.pollMinutes > 0) {
  void intake.poll();
  jobs.push(repeat("poll", config.pollMinutes * 60_000, () => intake.poll()));
}
if (config.publicUrl) {
  account.client.registerWebhook(config.publicUrl + webhookPath(secrets)).then(
    () => app.log.info("Webhook registered"),
    () => app.log.warn("Could not register the webhook. Polling still works"),
  );
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    jobs.forEach(clearInterval);
    await app.close();
    await db.close();
    process.exit(0);
  });
}
