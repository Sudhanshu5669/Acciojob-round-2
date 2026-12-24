import Fastify, { type FastifyInstance } from "fastify";
import type { Db } from "./db/db.js";

export function buildApp(db: Db): FastifyInstance {
  // Request bodies and URLs can hold customer details, so per-request logging is off.
  const app = Fastify({ logger: { level: "info" }, disableRequestLogging: true });

  app.get("/", async (_request, reply) =>
    reply.type("text/html").send("<!doctype html><title>Dellivery NDR rescue</title><h1>Dellivery NDR rescue</h1>"),
  );

  app.get("/healthz", async () => {
    await db.query("select 1");
    return { ok: true };
  });

  return app;
}
