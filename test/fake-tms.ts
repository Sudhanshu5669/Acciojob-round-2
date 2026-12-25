import type { NdrEvent, Shipment } from "../src/tms/types.js";

/**
 * How one call goes wrong.
 * - error500: fails before anything is saved
 * - lost: saved, but the connection drops before the reply
 * - lost500: saved, but the reply says 500
 * - hang: saved, but the reply never comes
 */
export type Fault = "error500" | "lost" | "lost500" | "hang";

/** An in-memory TMS that behaves like the sandbox (docs/tms-notes.md) and fails on demand. */
export class FakeTms {
  readonly shipments = new Map<string, Shipment>();
  readonly ndrs: NdrEvent[] = [];
  /** Every call received, including the ones that failed. */
  readonly calls: { method: string; path: string; key: string | null }[] = [];
  /** Every change that was really saved. Two bookings here means a double booking. */
  readonly saved: { awb: string; action: string; detail: string }[] = [];
  private readonly replies = new Map<string, { status: number; body: unknown }>();
  private readonly faults: { on: "GET" | "POST"; fault: Fault }[] = [];
  private rateLimited: number[] = [];

  addShipment(awb: string, ndr: Partial<NdrEvent> = {}): NdrEvent {
    const address = { line1: "108, Civil Lines", city: "Mumbai", pincode: "400013" };
    this.shipments.set(awb, {
      awb, status: "NDR", next_attempt: null, address, payment_mode: "COD", payment_link: null, opted_out: false,
    });
    this.ndrs.push({
      ndr_id: `NDR-${awb}`, awb, brand: "Wakefit", reason_code: "ADDRESS_ISSUE", courier_remark: "", attempt_no: 1,
      attempted_at: "2026-12-24T10:00:00.000Z", payment_mode: "COD", cod_amount: 399, address, items: [], status: "open",
      customer: { name: "Test Person", phone: "9000000000", preferred_language: null },
      ...ndr,
    });
    return this.ndrs.at(-1)!;
  }

  /** The next calls of this method fail this way, in order. */
  failNext(on: "GET" | "POST", ...faults: Fault[]): void {
    this.faults.push(...faults.map((fault) => ({ on, fault })));
  }

  rateLimitNext(retryAfterSeconds: number): void {
    this.rateLimited.push(retryAfterSeconds);
  }

  readonly fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const key = new Headers(init.headers).get("idempotency-key");
    this.calls.push({ method, path: url.pathname + url.search, key });

    const retryAfter = this.rateLimited.shift();
    if (retryAfter !== undefined) {
      return reply(429, errorBody("RATE_LIMITED"), { "retry-after": String(retryAfter) });
    }

    const index = this.faults.findIndex(({ on }) => on === method);
    const fault = index >= 0 ? this.faults.splice(index, 1)[0]!.fault : undefined;
    if (fault === "error500") return reply(500, errorBody("INTERNAL"));

    const result = method === "POST" ? this.post(url.pathname, String(init.body), key) : this.get(url);
    if (fault === "lost") throw new TypeError("fetch failed");
    if (fault === "lost500") return reply(500, errorBody("INTERNAL"));
    if (fault === "hang") {
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    }
    return reply(result.status, result.body, result.replayed ? { "idempotent-replay": "true" } : {});
  }) as typeof fetch;

  private get(url: URL): Result {
    const [, , resource, id] = url.pathname.split("/");
    if (resource === "shipments") {
      const shipment = this.shipments.get(id!);
      return shipment ? { status: 200, body: shipment } : { status: 404, body: errorBody("NOT_FOUND") };
    }
    if (resource === "pincodes") {
      const serviceable = !["110001", "999999"].includes(id!);
      return { status: 200, body: { pincode: id, valid: /^[1-9]\d{5}$/.test(id!), serviceable } };
    }
    const awb = url.searchParams.get("awb");
    if (awb) {
      const data = this.ndrs.filter((ndr) => ndr.awb === awb);
      return { status: 200, body: { data, page: 1, total: data.length, next_page: null } };
    }
    const page = Number(url.searchParams.get("page") ?? 1);
    const size = Math.min(50, Number(url.searchParams.get("per_page") ?? 50));
    const more = this.ndrs.length > page * size;
    return {
      status: 200,
      body: {
        data: this.ndrs.slice((page - 1) * size, page * size),
        page, total: this.ndrs.length, next_page: more ? page + 1 : null,
      },
    };
  }

  private post(path: string, rawBody: string, key: string | null): Result {
    // Like the real one: a known key returns the first reply, even if this request differs.
    const replay = key ? this.replies.get(key) : undefined;
    if (replay) return { ...replay, replayed: true };
    const [, , , awb, action] = path.split("/");
    const result = this.apply(awb!, action!, JSON.parse(rawBody));
    if (key && result.status === 200) this.replies.set(key, structuredClone(result));
    return structuredClone(result);
  }

  private apply(awb: string, action: string, body: Record<string, string>): { status: number; body: unknown } {
    const shipment = this.shipments.get(awb);
    if (!shipment) return { status: 404, body: errorBody("NOT_FOUND") };
    if (shipment.opted_out && action !== "opt-out") return { status: 409, body: errorBody("OPTED_OUT") };

    if (action === "reattempt") {
      if (new Date(`${body.date}T00:00:00Z`).getUTCDay() === 0) return { status: 422, body: errorBody("SUNDAY") };
      shipment.next_attempt = { date: body.date!, slot: body.slot as "morning" };
      shipment.status = "REATTEMPT_SCHEDULED";
    } else if (action === "address") {
      shipment.address = { line1: body.line1!, landmark: body.landmark!, city: body.city!, pincode: body.pincode! };
    } else if (action === "payment-mode") {
      shipment.payment_mode = "PREPAID_PENDING";
    } else if (action === "rto") {
      shipment.status = "RTO_CONFIRMED";
    } else if (action === "opt-out") {
      shipment.opted_out = true;
    }
    this.saved.push({ awb, action, detail: Object.values(body).join(" ") });
    return { status: 200, body: shipment };
  }
}

interface Result {
  status: number;
  body: unknown;
  replayed?: boolean;
}

const errorBody = (code: string) => ({ error: { code, message: code } });

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
