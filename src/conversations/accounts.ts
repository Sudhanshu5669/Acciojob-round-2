import type { Db } from "../db/db.js";
import type { Secrets } from "../secrets.js";
import { TmsClient } from "../tms/client.js";
import { WriteBack } from "../tms/write-back.js";

export interface TmsAccount {
  /** Identifies the key without revealing it. */
  tenant: string;
  client: TmsClient;
  writeBack: WriteBack;
}

/**
 * One client per TMS key, because the TMS counts its rate limit per key. We keep the key,
 * encrypted, so a grader's conversation can continue after a restart.
 */
export class TmsAccounts {
  private readonly open = new Map<string, TmsAccount>();

  constructor(
    private readonly db: Db,
    private readonly baseUrl: string,
    private readonly secrets: Secrets,
    private readonly fetch: typeof globalThis.fetch = globalThis.fetch,
  ) {}

  async forKey(apiKey: string): Promise<TmsAccount> {
    const tenant = this.secrets.hash("tms-key", apiKey);
    if (!this.open.has(tenant)) {
      await this.db.query(
        `insert into tms_accounts (tenant, encrypted_key) values ($1, $2) on conflict (tenant) do nothing`,
        [tenant, this.secrets.encrypt(apiKey)],
      );
    }
    return this.connect(tenant, apiKey);
  }

  async forTenant(tenant: string): Promise<TmsAccount> {
    const known = this.open.get(tenant);
    if (known) return known;
    const [row] = await this.db.query<{ encrypted_key: string }>(
      `select encrypted_key from tms_accounts where tenant = $1`, [tenant],
    );
    if (!row) throw new Error("Unknown TMS account");
    return this.connect(tenant, this.secrets.decrypt(row.encrypted_key));
  }

  private connect(tenant: string, apiKey: string): TmsAccount {
    let account = this.open.get(tenant);
    if (!account) {
      const client = new TmsClient({ baseUrl: this.baseUrl, apiKey, fetch: this.fetch });
      account = { tenant, client, writeBack: new WriteBack(this.db, client, tenant) };
      this.open.set(tenant, account);
    }
    return account;
  }
}
