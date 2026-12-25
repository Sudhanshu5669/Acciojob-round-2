import type { FastifyInstance } from "fastify";
import type { TmsAccounts } from "../conversations/accounts.js";
import type { ConversationService } from "../conversations/service.js";
import type { Db } from "../db/db.js";

const text = { type: "string", minLength: 1 } as const;

/** The two endpoints the graders' tests call. The paths and field names are fixed by the brief. */
export function evalRoutes(app: FastifyInstance, { db, service, accounts }: { db: Db; service: ConversationService; accounts: TmsAccounts }): void {
  app.post<{ Body: { awb: string; tms_api_key: string } }>(
    "/api/eval/conversations",
    { schema: { body: { type: "object", required: ["awb", "tms_api_key"], properties: { awb: text, tms_api_key: text } } } },
    async ({ body }, reply) => {
      const account = await accounts.forKey(body.tms_api_key);
      const ndr = await account.client.getNdr(body.awb);
      if (!ndr) return reply.code(404).send({ error: "No failed delivery found for this awb" });
      const started = (await service.start(account, ndr, "eval"))!;
      return { conversation_id: started.id, messages: started.messages.map((message) => ({ text: message })) };
    },
  );

  app.post<{ Params: { id: string }; Body: { text: string } }>(
    "/api/eval/conversations/:id/messages",
    {
      schema: {
        params: { type: "object", properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["text"], properties: { text } },
      },
    },
    async ({ params, body }, reply) => {
      const found = await db.query(`select 1 from conversations where id = $1 and source = 'eval'`, [params.id]);
      if (found.length === 0) return reply.code(404).send({ error: "Unknown conversation_id" });
      const replies = await service.receive(params.id, body.text);
      // The customer chat can acknowledge a queued change. A grader needs a
      // settled shipment, including when it retries a turn during an outage.
      const waiting = await db.query(
        `select 1 from conversations where id = $1 and jsonb_array_length(state->'waitingFor') > 0`, [params.id],
      );
      if (waiting.length) {
        return reply.code(503).header("retry-after", "60").send({ error: "TMS confirmation pending" });
      }
      return { messages: replies.map((message) => ({ text: message })) };
    },
  );
}
