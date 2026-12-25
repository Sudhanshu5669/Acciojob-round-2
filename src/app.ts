import { fileURLToPath } from "node:url";
import cookies from "@fastify/cookie";
import files from "@fastify/static";
import Fastify, { LogController, type FastifyError, type FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { TmsAccount, TmsAccounts } from "./conversations/accounts.js";
import type { Intake } from "./conversations/intake.js";
import { NotAllowedError, type ConversationService } from "./conversations/service.js";
import type { Db } from "./db/db.js";
import { chatRoutes } from "./http/chat-routes.js";
import { consoleRoutes } from "./http/console-routes.js";
import { evalRoutes } from "./http/eval-routes.js";
import { sameText, type Secrets } from "./secrets.js";
import { TmsRejectedError, TmsUnavailableError } from "./tms/client.js";

export interface AppParts {
  config: Config;
  db: Db;
  secrets: Secrets;
  accounts: TmsAccounts;
  service: ConversationService;
  /** Dellivery's own TMS account, as opposed to a grader's. */
  account: TmsAccount;
  intake: Intake;
}

/** The TMS docs don't show the body, so we look for the shipment number in the likely places. */
type WebhookBody = { awb?: unknown; data?: { awb?: unknown }; ndr?: { awb?: unknown } };

/** The webhook has no signature, so its address carries a secret. */
export const webhookPath = (secrets: Secrets) => `/api/tms/webhook/${secrets.hash("webhook", "path")}`;

export async function buildApp(parts: AppParts, { logs = true } = {}): Promise<FastifyInstance> {
  const { config, secrets, intake } = parts;
  // Bodies and links hold customer details, so requests are never logged.
  const app: FastifyInstance = Fastify({
    logger: logs && { level: "info" },
    logController: new LogController({ disableRequestLogging: true }),
    // Believe only the nearest proxy (the host's own) about who the visitor is.
    trustProxy: (_address: string, hop: number) => hop === 0,
    bodyLimit: 64 * 1024,
    // Live pages keep a connection open, which would otherwise hold up a restart.
    forceCloseConnections: true,
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    if (error.validation) return reply.code(400).send({ error: error.message });
    if (error instanceof NotAllowedError) return reply.code(409).send({ error: error.message });
    if (error instanceof TmsRejectedError) return reply.code(error.status === 401 ? 401 : 502).send({ error: `The TMS said no: ${error.code}` });
    if (error instanceof TmsUnavailableError) return reply.code(503).send({ error: "The TMS is not responding. Try again shortly." });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.message });
    // Database errors can quote the row they failed on, so we log where it broke but not the message.
    app.log.error({ error: error.name, stack: error.stack?.split("\n").filter((line) => line.startsWith("    at ")).slice(0, 5) }, "Request failed");
    return reply.code(500).send({ error: "Something went wrong on our side." });
  });
  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-content-type-options", "nosniff").header("referrer-policy", "no-referrer").header("x-frame-options", "DENY");
    reply.header("content-security-policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'");
  });

  await app.register(cookies);
  await app.register(files, { root: fileURLToPath(new URL("../public", import.meta.url)), prefix: "/assets/" });
  app.get("/", (_request, reply) => reply.sendFile("index.html"));
  app.get("/chat/:token", (_request, reply) => reply.sendFile("chat.html"));
  app.get("/console", (_request, reply) => reply.sendFile("console.html"));

  // Doesn't touch the database: the host checks this constantly, which would keep it from sleeping.
  app.get("/healthz", async () => ({ ok: true }));

  app.post<{ Params: { secret: string }; Body: WebhookBody | null }>("/api/tms/webhook/:secret", async ({ params, body }, reply) => {
    if (!sameText(params.secret, secrets.hash("webhook", "path"))) return reply.code(404).send({ error: "Not found" });
    const awb = body?.awb ?? body?.data?.awb ?? body?.ndr?.awb;
    if (typeof awb === "string") {
      // Answer at once and do the work after. A short wait lets the "try it" page claim its own delivery.
      setTimeout(() => intake.hint(awb).catch(() => app.log.warn("Webhook hint failed. Polling will find it")), 5_000).unref();
    }
    return { ok: true };
  });

  chatRoutes(app, parts);
  consoleRoutes(app, parts);
  if (config.evalEndpoints) evalRoutes(app, parts);
  return app;
}
