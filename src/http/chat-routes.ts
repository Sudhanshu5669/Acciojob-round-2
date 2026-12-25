import type { FastifyInstance } from "fastify";
import { LANGUAGES } from "../agent/understand.js";
import type { TmsAccount } from "../conversations/accounts.js";
import type { Intake } from "../conversations/intake.js";
import type { ConversationService } from "../conversations/service.js";
import type { Db } from "../db/db.js";
import { AttemptLimit } from "./limits.js";
import { openLiveStream } from "./live.js";

export const REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"];

interface Deps {
  db: Db;
  service: ConversationService;
  account: TmsAccount;
  intake: Intake;
}

/** The customer's side: a chat opened by a private link, and a page to try it out. */
export function chatRoutes(app: FastifyInstance, { db, service, account, intake }: Deps): void {
  const MINUTE = 60_000;
  const messagesPerChat = new AttemptLimit(20, MINUTE);
  const trialsPerVisitor = new AttemptLimit(10, 10 * MINUTE);
  const trialsInAll = new AttemptLimit(300, 24 * 60 * MINUTE);

  const find = async (token: string) => {
    const [chat] = await db.query<{ id: string; brand: string; status: string; taken_over_by: string | null }>(
      `select id, brand, status, taken_over_by from conversations where link_token = $1`, [token],
    );
    return chat;
  };

  app.get<{ Params: { token: string } }>("/api/chat/:token", async ({ params }, reply) => {
    const chat = await find(params.token);
    if (!chat) return reply.code(404).send({ error: "This chat link is not valid." });
    const messages = await db.query(`select id, sender, text, at from messages where conversation_id = $1 order by id`, [chat.id]);
    return { brand: chat.brand, withPerson: chat.status === "human", messages };
  });

  app.post<{ Params: { token: string }; Body: { text: string } }>(
    "/api/chat/:token/messages",
    { schema: { body: { type: "object", required: ["text"], properties: { text: { type: "string", minLength: 1, maxLength: 1000, pattern: "\\S" } } } } },
    async ({ params, body }, reply) => {
      const chat = await find(params.token);
      if (!chat) return reply.code(404).send({ error: "This chat link is not valid." });
      if (!messagesPerChat.allow(chat.id)) return reply.code(429).send({ error: "Too many messages. Wait a minute and try again." });
      await service.receive(chat.id, body.text);
      return { ok: true };
    },
  );

  app.get<{ Params: { token: string } }>("/api/chat/:token/live", async (request, reply) => {
    const chat = await find(request.params.token);
    if (!chat) return reply.code(404).send({ error: "This chat link is not valid." });
    openLiveStream(request, reply, (send) => service.onChange((id) => void (id === chat.id && send("changed"))));
  });

  app.post<{ Body: { reason: string; language: string; name: string } }>(
    "/api/try",
    {
      schema: {
        body: {
          type: "object",
          required: ["reason", "language", "name"],
          properties: {
            reason: { enum: REASONS },
            language: { enum: [...LANGUAGES, "unknown"] },
            name: { type: "string", minLength: 1, maxLength: 40, pattern: "^[\\p{L}\\p{M}][\\p{L}\\p{M} .'-]*$" },
          },
        },
      },
    },
    async (request, reply) => {
      if (!trialsPerVisitor.allow(request.ip) || !trialsInAll.allow("all")) {
        return reply.code(429).send({ error: "Too many test deliveries. Try again in a few minutes." });
      }
      const { reason, language, name } = request.body;
      const ndr = await account.client.createSandboxNdr({
        reason_code: reason, customer_name: name.trim(), ...(language === "unknown" ? {} : { language }),
      });
      intake.markKnown(ndr.awb);
      const started = await service.start(account, ndr, "demo");
      if (!started) return reply.code(409).send({ error: "This delivery already has a chat. Try again." });
      return { link: `/chat/${started.linkToken}` };
    },
  );
}
