import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import type { ConversationService } from "../conversations/service.js";
import type { Db } from "../db/db.js";
import { sameText, type Secrets } from "../secrets.js";
import { maskPhone } from "../agent/mask.js";
import type { Slot } from "../tms/types.js";
import { AttemptLimit } from "./limits.js";
import { openLiveStream } from "./live.js";

const SESSION_HOURS = 12;
const PAGE_SIZE = 50;

/** Each tab of the console's list. "Needs a person" leaves out silence, which would bury the rest. */
const VIEWS: Record<string, string> = {
  all: "true",
  needs_person: "status = 'desk' and handover <> 'NO_REPLY'",
  no_reply: "status = 'desk' and handover = 'NO_REPLY'",
  with_desk: "status = 'human'",
  active: "status = 'active'",
  resolved: "status = 'resolved'",
  closed: "status in ('closed', 'opted_out')",
};

interface Filters {
  view?: string;
  brand?: string;
  reason?: string;
  language?: string;
  source?: string;
  search?: string;
  page?: number;
}

interface Deps {
  db: Db;
  service: ConversationService;
  secrets: Secrets;
  config: Config;
}

export function consoleRoutes(app: FastifyInstance, { db, service, secrets, config }: Deps): void {
  const logins = new AttemptLimit(10, 60_000);

  const userOf = (request: FastifyRequest): string | null => {
    const session = secrets.verify(request.cookies.session ?? "");
    const [name, expires] = session?.split("|") ?? [];
    const valid = name && Number(expires) > Date.now() && config.consoleUsers.some((user) => user.name === name);
    return valid ? name : null;
  };

  app.post<{ Body: { name: string; password: string } }>(
    "/api/console/login",
    { schema: { body: { type: "object", required: ["name", "password"], properties: { name: { type: "string" }, password: { type: "string" } } } } },
    async (request, reply) => {
      if (!logins.allow(request.ip)) return reply.code(429).send({ error: "Too many tries. Wait a minute." });
      const { name, password } = request.body;
      const user = config.consoleUsers.find((entry) => entry.name === name.trim().toLowerCase());
      if (!sameText(password, user?.password ?? "") || !user) return reply.code(401).send({ error: "Wrong name or password." });
      const expires = new Date(Date.now() + SESSION_HOURS * 3_600_000);
      reply.setCookie("session", secrets.sign(`${user.name}|${expires.getTime()}`), {
        path: "/", httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", expires,
      });
      return { name: user.name };
    },
  );

  app.post("/api/console/logout", async (_request, reply) => {
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
  });

  // Everything below needs a signed-in user.
  app.register(async (desk) => {
    desk.addHook("preHandler", async (request, reply) => {
      if (!userOf(request)) return reply.code(401).send({ error: "Sign in to continue." });
    });

    desk.get("/api/console/me", async (request) => ({ name: userOf(request) }));

    desk.get<{ Querystring: Filters }>("/api/console/chats", async ({ query }) => {
      const { where, params } = toSql(query);
      const view = VIEWS[query.view ?? "all"] ?? VIEWS.all!;
      const page = Math.max(0, Math.floor(Number(query.page) || 0));
      // Chats with a customer who replied come first, or a batch of first messages would bury them.
      const [chats, counts] = await Promise.all([
        db.query(
          `select id, awb, brand, reason_code, language, status, handover, outcome, source, taken_over_by, last_message, last_at,
             ndr->'customer'->>'name' as customer
           from conversations where ${where} and ${view} order by replied desc, last_at desc, id limit ${PAGE_SIZE + 1} offset ${page * PAGE_SIZE}`,
          params,
        ),
        db.query(
          `select ${Object.entries(VIEWS).map(([name, sql]) => `count(*) filter (where ${sql})::int as ${name}`).join(", ")}
           from conversations where ${where}`,
          params,
        ),
      ]);
      return { chats: chats.slice(0, PAGE_SIZE), more: chats.length > PAGE_SIZE, counts: counts[0] };
    });

    desk.get<{ Querystring: Filters }>("/api/console/metrics", async ({ query }) => {
      const { where, params } = toSql(query);
      const [row] = await db.query<Record<string, number | null>>(
        `select count(*)::int as failed,
           count(contacted_at)::int as contacted,
           count(*) filter (where replied)::int as replied,
           count(resolved_at)::int as resolved,
           count(*) filter (where outcome = 'reattempt')::int as rescued,
           count(*) filter (where outcome = 'reattempt' and replied)::int as rescued_after_reply,
           count(*) filter (where outcome = 'return')::int as returned,
           (percentile_cont(0.5) within group (order by extract(epoch from resolved_at - attempted_at)) filter (where resolved_at is not null))::float8 as seconds_from_failure,
           (percentile_cont(0.5) within group (order by extract(epoch from resolved_at - contacted_at)) filter (where resolved_at is not null))::float8 as seconds_from_first_message,
           coalesce(sum(input_tokens), 0)::int as input_tokens,
           coalesce(sum(output_tokens), 0)::int as output_tokens
         from conversations where ${where}`,
        params,
      );
      const { input_tokens, output_tokens, ...counts } = row!;
      const dollars = (input_tokens! * config.usdPerMillionInput + output_tokens! * config.usdPerMillionOutput) / 1e6;
      return { ...counts, aiCostRupees: dollars * config.rupeesPerUsd };
    });

    desk.get("/api/console/brands", async () =>
      (await db.query<{ brand: string }>(`select distinct brand from conversations order by brand`)).map(({ brand }) => brand),
    );

    desk.get<{ Params: { id: string } }>("/api/console/chats/:id", async ({ params }, reply) => {
      const [chat] = await db.query<Record<string, any>>(`select * from conversations where id::text = $1`, [params.id]);
      if (!chat) return reply.code(404).send({ error: "Chat not found." });
      const [messages, timeline] = await Promise.all([
        db.query(`select id, sender, text, at from messages where conversation_id = $1 order by id`, [chat.id]),
        db.query(`select id, type, detail, at from shipment_events where tenant = $1 and awb = $2 order by id`, [chat.tenant, chat.awb]),
      ]);
      const { ndr, state } = chat;
      return {
        id: chat.id, awb: chat.awb, brand: chat.brand, reason: chat.reason_code, language: chat.language, status: chat.status,
        handover: chat.handover, outcome: chat.outcome, source: chat.source, takenOverBy: chat.taken_over_by,
        customer: ndr.customer.name, phone: maskPhone(ndr.customer.phone), address: ndr.address, item: ndr.items[0]?.name ?? null,
        amount: ndr.cod_amount, prepaid: state.prepaid, attempt: ndr.attempt_no, attemptedAt: chat.attempted_at,
        booked: state.booked, returned: state.returned, waitingForTms: state.waitingFor.length > 0, messages, timeline,
      };
    });

    desk.post<{ Params: { id: string } }>("/api/console/chats/:id/take-over", async (request) => {
      await service.takeOver(request.params.id, userOf(request)!);
      return { ok: true };
    });

    desk.post<{ Params: { id: string } }>("/api/console/chats/:id/hand-back", async (request) => {
      await service.handBack(request.params.id, userOf(request)!);
      return { ok: true };
    });

    desk.post<{ Params: { id: string }; Body: { text: string } }>(
      "/api/console/chats/:id/messages",
      { schema: { body: { type: "object", required: ["text"], properties: { text: { type: "string", minLength: 1, maxLength: 1000, pattern: "\\S" } } } } },
      async (request) => {
        await service.deskReply(request.params.id, userOf(request)!, request.body.text.trim());
        return { ok: true };
      },
    );

    desk.post<{ Params: { id: string }; Body: { date: string; slot: Slot } }>(
      "/api/console/chats/:id/book",
      { schema: { body: { type: "object", required: ["date", "slot"], properties: { date: { type: "string", format: "date" }, slot: { type: "string" } } } } },
      async (request) => {
        const { date, slot } = request.body;
        return service.deskWrite(request.params.id, userOf(request)!, { kind: "reattempt", date, slot });
      },
    );

    desk.post<{ Params: { id: string } }>("/api/console/chats/:id/return", async (request) =>
      service.deskWrite(request.params.id, userOf(request)!, { kind: "rto", reason: "Confirmed by the NDR desk" }),
    );

    desk.get("/api/console/live", (request, reply) => {
      openLiveStream(request, reply, (send) => service.onChange(send));
    });
  });
}

function toSql({ brand, reason, language, source, search }: Filters): { where: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: string) => {
    params.push(value);
    conditions.push(sql.replaceAll("?", `$${params.length}`));
  };
  if (brand) add("brand = ?", brand);
  if (reason) add("reason_code = ?", reason);
  if (language) add("language = ?", language);
  // Graders' chats are kept out of the numbers unless someone asks to see them.
  if (source) add("source = ?", source);
  else conditions.push("source <> 'eval'");
  if (search) add("(awb ilike '%' || ? || '%' or ndr->'customer'->>'name' ilike '%' || ? || '%')", search.trim());
  return { where: conditions.join(" and "), params };
}

