import type { Db } from "../db/db.js";
import type { TmsAccount } from "./accounts.js";
import type { ConversationService } from "./service.js";

/**
 * Finds new failed deliveries. Polling is the source of truth. The webhook only makes us
 * faster, because Dellivery says it drops events.
 */
export class Intake {
  /** Shipments we already have, kept in memory so a poll that finds nothing new skips the database. */
  private readonly known = new Set<string>();
  private polling = false;

  constructor(
    private readonly db: Db,
    private readonly service: ConversationService,
    private readonly account: TmsAccount,
    private readonly log: (message: string, detail: object) => void = () => {},
  ) {}

  async restore(): Promise<void> {
    const rows = await this.db.query<{ awb: string }>(
      `select awb from conversations where tenant = $1 and source <> 'eval'`, [this.account.tenant],
    );
    for (const { awb } of rows) this.known.add(awb);
  }

  /** For chats started another way, so polling doesn't pick them up as well. */
  markKnown(awb: string): void {
    this.known.add(awb);
  }

  async poll(): Promise<number> {
    if (this.polling) return 0; // The last one is still going.
    this.polling = true;
    let started = 0;
    try {
      for await (const ndr of this.account.client.listNdrs("open")) {
        if (this.known.has(ndr.awb)) continue;
        this.known.add(ndr.awb);
        try {
          if (await this.service.start(this.account, ndr, "feed")) started++;
        } catch (error) {
          this.known.delete(ndr.awb); // Try again on the next poll.
          throw error;
        }
      }
    } catch (error) {
      this.log("Poll stopped early. The next one starts over", { reason: error instanceof Error ? error.name : "unknown" });
    } finally {
      this.polling = false;
    }
    if (started > 0) this.log("Started new chats", { started });
    return started;
  }

  /**
   * Anyone could call our webhook address, so we use it only as a hint and read the
   * delivery itself from the TMS.
   */
  async hint(awb: string): Promise<void> {
    if (this.known.has(awb)) return;
    const ndr = await this.account.client.getNdr(awb);
    if (!ndr || this.known.has(awb)) return;
    this.known.add(awb);
    await this.service.start(this.account, ndr, "feed");
  }
}
