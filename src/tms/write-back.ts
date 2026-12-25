import type { Db, Queryable } from "../db/db.js";
import { TmsRejectedError, TmsUnavailableError, type TmsClient } from "./client.js";
import type { Shipment, TmsWrite } from "./types.js";

export type WriteStatus = "pending" | "confirmed" | "rejected" | "mismatch" | "superseded";

export interface WriteResult {
  status: WriteStatus;
  /** Set when rejected, e.g. SUNDAY or OPTED_OUT. */
  errorCode: string | null;
}

interface WriteRow {
  id: string;
  awb: string;
  payload: TmsWrite;
  status: WriteStatus;
  error_code: string | null;
}

/** A newer decision replaces an unsent older one about the same thing. */
const REPLACES: Record<TmsWrite["kind"], TmsWrite["kind"][]> = {
  reattempt: ["reattempt", "rto"],
  rto: ["rto", "reattempt"],
  address: ["address"],
  prepaid: ["prepaid"],
  opt_out: ["opt_out"],
};

/**
 * Gets each customer decision into the TMS exactly once.
 *
 * The caller creates a decision id when it asks the customer to confirm, and passes the same
 * id however many times "yes" arrives. That id is the idempotency key. If the customer changes
 * their mind, that is a new decision with a new id, even when the slot is one they chose before.
 */
export class WriteBack {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly db: Db,
    private readonly client: TmsClient,
    /** Which TMS account this is for. Never the API key itself. */
    private readonly tenant: string,
  ) {}

  async submit(decisionId: string, awb: string, write: TmsWrite): Promise<WriteResult> {
    await this.save(decisionId, awb, write);
    await this.sendPending(awb);
    const row = await this.load(decisionId);
    return { status: row.status, errorCode: row.error_code };
  }

  async statusOf(ids: string[]): Promise<WriteStatus[]> {
    const rows = await this.db.query<{ status: WriteStatus }>(`select status from tms_writes where id = any($1)`, [ids]);
    return rows.map((row) => row.status);
  }

  /** Recover the key if the desk write reached the TMS before the chat was saved.
   * Only the latest decision counts, since the customer can move from A to B and back to A. */
  async currentDecision(awb: string, write: Extract<TmsWrite, { kind: "reattempt" | "rto" }>): Promise<string | undefined> {
    const [latest] = await this.db.query<{ id: string; matches: boolean }>(
      `select id, payload = $3::jsonb as matches from tms_writes
       where tenant = $1 and awb = $2 and kind in ('reattempt', 'rto') and status in ('confirmed', 'pending')
       order by seq desc limit 1`,
      [this.tenant, awb, JSON.stringify(write)],
    );
    return latest?.matches ? latest.id : undefined;
  }

  /** Picks up writes left over from a TMS outage or a restart, using their original keys. */
  async resumePending(): Promise<void> {
    const rows = await this.db.query<{ awb: string }>(
      `select awb from tms_writes where tenant = $1 and status = 'pending' group by awb order by min(seq)`,
      [this.tenant],
    );
    for (const { awb } of rows) await this.sendPending(awb);
  }

  private async save(id: string, awb: string, write: TmsWrite): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inserted = await tx.query(
        `insert into tms_writes (id, tenant, awb, kind, payload) values ($1, $2, $3, $4, $5)
         on conflict (id) do nothing returning id`,
        [id, this.tenant, awb, write.kind, JSON.stringify(write)],
      );
      if (inserted.length === 0) {
        // Same decision again (a double "yes"). It must really be the same one.
        const [same] = await tx.query(
          `select 1 from tms_writes where id = $1 and tenant = $2 and awb = $3 and payload = $4::jsonb`,
          [id, this.tenant, awb, JSON.stringify(write)],
        );
        if (!same) throw new Error(`Decision ${id} was already used for a different change`);
        return;
      }
      await tx.query(
        `update tms_writes set status = 'superseded', settled_at = now()
         where tenant = $1 and awb = $2 and status = 'pending' and id <> $3 and kind = any($4)`,
        [this.tenant, awb, id, REPLACES[write.kind]],
      );
      await addEvent(tx, this.tenant, awb, "WRITE_REQUESTED", { decision: id, kind: write.kind });
    });
  }

  /** One shipment at a time and oldest first, so an old retry can't overwrite a newer choice. */
  private sendPending(awb: string): Promise<void> {
    return this.withLock(awb, async () => {
      let lastSeq = "0";
      while (true) {
        // Read one at a time: a newer decision may replace the next one while we're sending.
        const [row] = await this.db.query<WriteRow & { seq: string }>(
          `select id, awb, payload, status, error_code, seq::text as seq from tms_writes
           where tenant = $1 and awb = $2 and status = 'pending' and tms_writes.seq > $3::bigint
           order by tms_writes.seq limit 1`,
          [this.tenant, awb, lastSeq],
        );
        if (!row) return;
        await this.send(row);
        lastSeq = row.seq;
      }
    });
  }

  private async send(row: WriteRow): Promise<void> {
    let replayed: boolean;
    try {
      const response = await this.client.write(row.awb, row.payload, row.id);
      if (!isApplied(row, response.shipment)) return await this.settle(row, "mismatch");
      replayed = response.replayed;
    } catch (error) {
      if (error instanceof TmsRejectedError) return await this.settle(row, "rejected", error.code);
      if (error instanceof TmsUnavailableError) {
        // Unknown outcome. It stays pending and is resent later with the same key.
        return await addEvent(this.db, this.tenant, row.awb, "WRITE_DELAYED", { decision: row.id, reason: error.lastFailure });
      }
      throw error;
    }

    // A first answer is the truth. A replayed one is a memory, and the TMS may have changed
    // since, so then only a fresh read proves what the courier will see. Reading back every
    // time would double our calls, and the TMS allows only 30 a minute.
    if (!replayed) return await this.settle(row, "confirmed", null, { verified: true });
    try {
      const shipment = await this.client.getShipment(row.awb);
      if (!shipment || !isApplied(row, shipment)) return await this.settle(row, "mismatch");
    } catch (error) {
      if (!(error instanceof TmsUnavailableError)) throw error;
      return await addEvent(this.db, this.tenant, row.awb, "WRITE_DELAYED", { decision: row.id, reason: "read-back unavailable" });
    }
    await this.settle(row, "confirmed", null, { verified: true });
  }

  private async settle(row: WriteRow, status: WriteStatus, errorCode: string | null = null, extra = {}): Promise<void> {
    await this.db.transaction(async (tx) => {
      const settled = await tx.query(
        `update tms_writes set status = $2, error_code = $3, settled_at = now()
         where id = $1 and status = 'pending' returning id`,
        [row.id, status, errorCode],
      );
      if (settled.length === 0) return; // Superseded while it was being sent.
      await addEvent(tx, this.tenant, row.awb, `WRITE_${status.toUpperCase()}`, {
        decision: row.id,
        kind: row.payload.kind,
        ...(errorCode ? { errorCode } : {}),
        ...extra,
      });
    });
  }

  private async load(id: string): Promise<WriteRow> {
    const [row] = await this.db.query<WriteRow>(
      `select id, awb, payload, status, error_code from tms_writes where id = $1`,
      [id],
    );
    if (!row) throw new Error(`Decision ${id} was not saved`);
    return row;
  }

  private withLock<T>(awb: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(awb) ?? Promise.resolve();
    const current = previous.then(work, work);
    this.locks.set(awb, current);
    const cleanUp = () => {
      if (this.locks.get(awb) === current) this.locks.delete(awb);
    };
    current.then(cleanUp, cleanUp);
    return current;
  }
}

function isApplied({ awb, payload }: WriteRow, shipment: Shipment): boolean {
  if (shipment.awb !== awb) return false;
  switch (payload.kind) {
    case "reattempt":
      return shipment.next_attempt?.date === payload.date && shipment.next_attempt.slot === payload.slot;
    case "address":
      return (["line1", "landmark", "city", "pincode"] as const).every(
        (field) => shipment.address[field]?.trim() === payload[field].trim(),
      );
    case "prepaid":
      return shipment.payment_mode.startsWith("PREPAID");
    case "rto":
      return shipment.status.startsWith("RTO");
    case "opt_out":
      return shipment.opted_out;
  }
}

/** Adds one line to a shipment's timeline. Never put personal data in the detail. */
export async function addEvent(db: Queryable, tenant: string, awb: string, type: string, detail: object = {}): Promise<void> {
  await db.query(`insert into shipment_events (tenant, awb, type, detail) values ($1, $2, $3, $4)`, [
    tenant,
    awb,
    type,
    JSON.stringify(detail),
  ]);
}
