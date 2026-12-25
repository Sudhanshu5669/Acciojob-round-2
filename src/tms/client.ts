import { RateLimiter, type Priority } from "./rate-limiter.js";
import type { NdrEvent, NdrPage, PincodeInfo, Shipment, TmsWrite } from "./types.js";

/** The TMS understood the request and said no. Retrying won't help. */
export class TmsRejectedError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(`TMS rejected the request: ${status} ${code} (${message})`);
    this.name = "TmsRejectedError";
  }
}

/** We ran out of retries. For a write, it may or may not have been saved. */
export class TmsUnavailableError extends Error {
  constructor(readonly attempts: number, readonly lastFailure: string) {
    super(`TMS unavailable after ${attempts} attempts: ${lastFailure}`);
    this.name = "TmsUnavailableError";
  }
}

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  limiter?: RateLimiter;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
}

export interface WriteResponse {
  shipment: Shipment;
  /**
   * True when this may be the TMS repeating its first reply to this idempotency key, so the
   * shipment may have changed since. It says so in a header, but we also assume it after a retry.
   */
  replayed: boolean;
}

interface RequestOptions {
  body?: unknown;
  onSuccess?: (response: Response, failedAttempts: number) => void;
  idempotencyKey?: string;
  priority?: Priority;
}

const PINCODE_CACHE_MS = 60 * 60_000;
const MAX_BACKOFF_MS = 5_000;
const MAX_RATE_LIMIT_WAITS = 5;

export class TmsClient {
  private readonly opts: Required<TmsClientOptions>;
  /** Coverage rarely changes, and every call saved is one more for customers. */
  private readonly pincodes = new Map<string, { info: PincodeInfo | null; until: number }>();

  constructor(options: TmsClientOptions) {
    this.opts = {
      limiter: new RateLimiter(),
      fetch: globalThis.fetch,
      timeoutMs: 8_000,
      maxAttempts: 6,
      baseBackoffMs: 250,
      ...options,
    };
  }

  /** Walks every page of the NDR feed. */
  async *listNdrs(status: "open" | "closed" = "open"): AsyncGenerator<NdrEvent> {
    let page: number | null = 1;
    while (page !== null) {
      const result: NdrPage = await this.request("GET", `/v1/ndr?status=${status}&page=${page}&per_page=50`, {
        priority: "background",
      });
      yield* result.data;
      page = result.next_page;
    }
  }

  async getNdr(awb: string): Promise<NdrEvent | null> {
    const page: NdrPage = await this.request("GET", `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return page.data[0] ?? null;
  }

  getShipment(awb: string): Promise<Shipment | null> {
    return this.orNullIfMissing(this.request<Shipment>("GET", `/v1/shipments/${encodeURIComponent(awb)}`));
  }

  /** Null means the TMS doesn't recognise it as a pincode at all. */
  async getPincode(pincode: string): Promise<PincodeInfo | null> {
    const cached = this.pincodes.get(pincode);
    if (cached && cached.until > Date.now()) return cached.info;
    const info = await this.orNullIfMissing(this.request<PincodeInfo>("GET", `/v1/pincodes/${encodeURIComponent(pincode)}`));
    this.pincodes.set(pincode, { info, until: Date.now() + PINCODE_CACHE_MS });
    return info;
  }

  /** Asks the TMS to call us about new failed deliveries. It drops some, so we poll as well. */
  async registerWebhook(url: string): Promise<void> {
    await this.request("POST", "/v1/webhooks", { body: { url }, priority: "background" });
  }

  /** Creates a test delivery. Sandbox only. */
  createSandboxNdr(details: { reason_code: string; language?: string; customer_name: string }): Promise<NdrEvent> {
    return this.request("POST", "/v1/sandbox/ndr", { body: details });
  }

  /**
   * Sends one change. The idempotency key is a required argument on purpose: without it
   * the TMS saves every retry, and the courier gets the same parcel twice.
   */
  async write(awb: string, write: TmsWrite, idempotencyKey: string): Promise<WriteResponse> {
    if (!idempotencyKey) throw new Error("A TMS write needs an idempotency key");
    const { path, body } = toRequest(write);
    let replayed = false;
    const shipment = await this.request<Shipment>("POST", `/v1/shipments/${encodeURIComponent(awb)}/${path}`, {
      body,
      idempotencyKey,
      onSuccess: ({ headers }, failedAttempts) => (replayed = failedAttempts > 0 || headers.get("idempotent-replay") === "true"),
    });
    return { shipment, replayed };
  }

  private async request<T>(method: "GET" | "POST", path: string, options: RequestOptions = {}): Promise<T> {
    const { limiter, maxAttempts } = this.opts;
    let attempts = 0;
    let rateLimitWaits = 0;

    while (true) {
      await limiter.acquire(options.priority ?? "customer");
      let failure: string;

      try {
        const response = await this.send(method, path, options);
        const text = await response.text();

        if (response.status === 429) {
          // Not processed, so it doesn't use up a retry.
          if (++rateLimitWaits > MAX_RATE_LIMIT_WAITS) throw new TmsUnavailableError(attempts, "still rate limited");
          limiter.pauseFor(retryAfterMs(response));
          continue;
        }
        if (response.ok) {
          options.onSuccess?.(response, attempts);
          return JSON.parse(text) as T;
        }
        if (response.status < 500) throw rejection(response.status, text);
        failure = `HTTP ${response.status}`;
      } catch (error) {
        if (error instanceof TmsRejectedError || error instanceof TmsUnavailableError) throw error;
        // Timeout, dropped connection or cut-off body. The write may have been saved,
        // so we resend with the same idempotency key.
        failure = error instanceof Error ? error.name : "network error";
      }

      attempts += 1;
      if (attempts >= maxAttempts) throw new TmsUnavailableError(attempts, failure);
      await sleep(this.backoffMs(attempts));
    }
  }

  private send(method: string, path: string, { body, idempotencyKey }: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.opts.apiKey}` };
    if (method === "POST") headers["content-type"] = "application/json";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    return this.opts.fetch(this.opts.baseUrl + path, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
  }

  /** Doubles each time, with randomness so parallel chats don't all retry together. */
  private backoffMs(attempt: number): number {
    const ceiling = Math.min(MAX_BACKOFF_MS, this.opts.baseBackoffMs * 2 ** (attempt - 1));
    return ceiling / 2 + Math.random() * (ceiling / 2);
  }

  private async orNullIfMissing<T>(request: Promise<T>): Promise<T | null> {
    try {
      return await request;
    } catch (error) {
      if (error instanceof TmsRejectedError && error.status === 404) return null;
      throw error;
    }
  }
}

function toRequest(write: TmsWrite): { path: string; body: unknown } {
  switch (write.kind) {
    case "reattempt":
      return { path: "reattempt", body: { date: write.date, slot: write.slot } };
    case "address":
      return {
        path: "address",
        body: { line1: write.line1, landmark: write.landmark, city: write.city, pincode: write.pincode },
      };
    case "prepaid":
      return { path: "payment-mode", body: { mode: "prepaid" } };
    case "rto":
      return { path: "rto", body: { reason: write.reason } };
    case "opt_out":
      return { path: "opt-out", body: {} };
  }
}

function rejection(status: number, text: string): TmsRejectedError {
  try {
    const { error } = JSON.parse(text) as { error: { code: string; message: string } };
    return new TmsRejectedError(status, error.code, error.message);
  } catch {
    return new TmsRejectedError(status, "UNKNOWN", "unreadable error body");
  }
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000 + 250;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
