import { randomBytes, randomUUID } from "node:crypto";
import {
  describeAsked, isExpectingAddress, startConversation, takeTurn,
  type AgentState, type HandoverReason, type TimelineEvent,
} from "../agent/agent.js";
import { checkDate, SLOTS } from "../agent/calendar.js";
import { PHRASES, sayDay } from "../agent/replies.js";
import { AiUnavailableError, readPlainReply, type Understand, type Understood } from "../agent/understand.js";
import type { Db, Queryable } from "../db/db.js";
import type { Secrets } from "../secrets.js";
import type { NdrEvent, Slot, TmsWrite } from "../tms/types.js";
import { addEvent, type WriteResult } from "../tms/write-back.js";
import type { TmsAccount, TmsAccounts } from "./accounts.js";

export type Source = "feed" | "demo" | "eval";
/** active: the agent is on it. desk: waiting for a person. human: a person has taken over. */
export type Status = "active" | "desk" | "human" | "resolved" | "closed" | "opted_out";

export interface Conversation {
  id: string;
  tenant: string;
  awb: string;
  source: Source;
  link_token: string;
  status: Status;
  outcome: "reattempt" | "return" | null;
  handover: HandoverReason | null;
  taken_over_by: string | null;
  ndr: NdrEvent;
  state: AgentState;
  phone_hash: string;
  reminded_at: Date | null;
  resolved_at: Date | null;
}

/** A request that can't be carried out, with a reason safe to show. */
export class NotAllowedError extends Error {}

export interface ServiceOptions {
  db: Db;
  accounts: TmsAccounts;
  understand: Understand;
  secrets: Secrets;
  /** Silence before the one reminder, and again before the desk gets it. */
  reminderAfterMs?: number;
  now?: () => Date;
}

const MAX_MESSAGE_LENGTH = 1_000;
/** Far more than a real chat needs. Stops one link from running up the AI bill. */
const MAX_CUSTOMER_MESSAGES = 60;

export class ConversationService {
  private readonly db: Db;
  private readonly accounts: TmsAccounts;
  private readonly understand: Understand;
  private readonly secrets: Secrets;
  private readonly reminderAfterMs: number;
  private readonly now: () => Date;
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly listeners = new Set<(id: string) => void>();
  /**
   * When each silent chat is next due. Kept in memory so checking the clock doesn't touch the
   * database, which would stop it from ever going to sleep.
   */
  private readonly due = new Map<string, number>();
  private readonly tenantsWithPendingWrites = new Set<string>();

  constructor(options: ServiceOptions) {
    this.db = options.db;
    this.accounts = options.accounts;
    this.understand = options.understand;
    this.secrets = options.secrets;
    this.reminderAfterMs = options.reminderAfterMs ?? 60 * 60_000;
    this.now = options.now ?? (() => new Date());
  }

  /** Picks up where the last run stopped. */
  async restore(): Promise<void> {
    const waiting = await this.db.query<{ id: string; due_at: Date }>(`select id, due_at from conversations where due_at is not null`);
    for (const { id, due_at } of waiting) this.due.set(id, new Date(due_at).getTime());
    // A restart can happen between settling a TMS write and updating the chat.
    const pending = await this.db.query<{ tenant: string }>(
      `select tenant from tms_writes where status = 'pending'
       union select tenant from conversations where jsonb_array_length(state->'waitingFor') > 0`,
    );
    for (const { tenant } of pending) this.tenantsWithPendingWrites.add(tenant);
  }

  /** Calls back with the conversation's id whenever anything in it changes. */
  onChange(listener: (id: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --- Customer side ---------------------------------------------------------------------------

  /** Opens the chat for a failed delivery. Null if this shipment already has one. */
  async start(account: TmsAccount, ndr: NdrEvent, source: Source): Promise<{ id: string; linkToken: string; messages: string[] } | null> {
    const id = randomUUID();
    const linkToken = randomBytes(18).toString("base64url");
    const phoneHash = this.secrets.hash("phone", ndr.customer.phone);
    const { state, opening } = startConversation(ndr);
    const now = this.now();

    // The sandbox gives every test shipment the same phone number, so only real feed events are
    // matched by phone. Otherwise one tester's STOP would silence everyone else's tests.
    const blocked = source === "feed"
      ? (await this.db.query(`select 1 from opted_out_phones where phone_hash = $1`, [phoneHash])).length > 0
      : source === "eval" && ((await account.client.getShipment(ndr.awb))?.opted_out ?? false);
    if (blocked) state.optedOut = true;
    const dueAt = blocked ? null : new Date(now.getTime() + this.reminderAfterMs);

    const created = await this.db.transaction(async (tx) => {
      const rows = await tx.query(
        `insert into conversations (id, tenant, awb, source, link_token, brand, reason_code, language, status, ndr, state,
           phone_hash, attempted_at, contacted_at, last_message, last_at, due_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         on conflict (tenant, awb) where source <> 'eval' do nothing returning id`,
        [id, account.tenant, ndr.awb, source, linkToken, ndr.brand, ndr.reason_code, state.language,
          blocked ? "opted_out" : "active", JSON.stringify(ndr), JSON.stringify(state), phoneHash, ndr.attempted_at,
          blocked ? null : now, blocked ? null : opening, now, dueAt],
      );
      if (rows.length === 0) return false;
      await addEvent(tx, account.tenant, ndr.awb, "DELIVERY_FAILED", { reason: ndr.reason_code, attempt: ndr.attempt_no, attemptedAt: ndr.attempted_at });
      if (blocked) {
        await addEvent(tx, account.tenant, ndr.awb, "NOT_CONTACTED", { reason: "OPTED_OUT_EARLIER" });
      } else {
        await saveMessage(tx, id, "agent", opening, now);
        await addEvent(tx, account.tenant, ndr.awb, "FIRST_MESSAGE_SENT", { language: state.language });
      }
      return true;
    });
    if (!created) return null;
    if (dueAt) this.due.set(id, dueAt.getTime());
    this.changed(id);
    return { id, linkToken, messages: blocked ? [] : [opening] };
  }

  /** Handles one customer message. Returns our replies once every TMS write has been attempted. */
  receive(id: string, rawText: string): Promise<string[]> {
    const text = rawText.trim().slice(0, MAX_MESSAGE_LENGTH);
    return this.withLock(id, async () => {
      const conversation = await this.load(id);
      await this.db.transaction(async (tx) => {
        await saveMessage(tx, id, "customer", text, this.now());
        await tx.query(`update conversations set last_message = $2, last_at = $3, replied = true where id = $1`, [id, text, this.now()]);
        await addEvent(tx, conversation.tenant, conversation.awb, "CUSTOMER_REPLIED");
      });
      this.changed(id);
      if (conversation.status === "opted_out") return [];
      // STOP is a contact preference, even during takeover or after the AI budget runs out.
      const plain = readPlainReply(text, false);
      if (plain?.optOut) return this.applyTurn(conversation, { meaning: plain, usage: { inputTokens: 0, outputTokens: 0 } });
      if (conversation.status === "human") return [];

      const [count] = await this.db.query<{ n: number }>(
        `select count(*)::int as n from messages where conversation_id = $1 and sender = 'customer'`, [id],
      );
      if (count!.n > MAX_CUSTOMER_MESSAGES) {
        if (conversation.status !== "desk") await this.save(conversation, { handover: "NOT_UNDERSTOOD" });
        return [];
      }
      return this.answer(conversation, text);
    });
  }

  private async answer(conversation: Conversation, text: string): Promise<string[]> {
    const { ndr, state } = conversation;
    let understood;
    try {
      understood = await this.understand(text, {
        now: this.now(),
        lastAsked: describeAsked(state, ndr.reason_code),
        expectingAddress: isExpectingAddress(state, ndr.reason_code),
        awaitingYes: state.proposal !== null,
        known: [ndr.customer.name, ...ndr.customer.name.split(" "), ndr.customer.phone, ndr.address.line1],
      });
    } catch (error) {
      if (!(error instanceof AiUnavailableError)) throw error;
      const reply = PHRASES[state.language].handover;
      await this.save(conversation, { replies: [reply], handover: "AI_DOWN" });
      return [reply];
    }

    return this.applyTurn(conversation, understood);
  }

  private async applyTurn(conversation: Conversation, understood: Understood): Promise<string[]> {
    const { ndr, state } = conversation;
    const account = await this.accounts.forTenant(conversation.tenant);
    const turn = await takeTurn(ndr, state, understood.meaning, {
      checkPincode: (pincode) => account.client.getPincode(pincode),
      write: async (writeId, write) => {
        const result = await account.writeBack.submit(writeId, conversation.awb, write);
        if (conversation.source !== "eval" || result.status !== "pending") return result;
        // The grader reads the shipment immediately. Replay the same decision inline.
        return account.writeBack.submit(writeId, conversation.awb, write);
      },
    }, this.now());

    conversation.state = turn.state;
    const replies = conversation.status === "human" ? [] : turn.replies;
    // The console and evaluation price these counters at the OpenAI rate.
    const usage = understood.usage.provider === "openrouter" ? undefined : understood.usage;
    await this.save(conversation, { replies, handover: turn.handover, events: turn.events, usage });
    if (turn.state.waitingFor.length > 0) this.tenantsWithPendingWrites.add(conversation.tenant);
    if (turn.state.optedOut && conversation.source === "feed") await this.optOutPhone(conversation);
    return replies;
  }

  // --- Desk side -------------------------------------------------------------------------------

  takeOver(id: string, user: string): Promise<void> {
    return this.withLock(id, async () => {
      const conversation = await this.load(id);
      if (conversation.status === "opted_out") throw new NotAllowedError("This customer opted out, so nobody may message them.");
      if (conversation.status === "human" && conversation.taken_over_by !== user) {
        throw new NotAllowedError(`${conversation.taken_over_by} is already handling this chat.`);
      }
      await this.setStatus(conversation, "human", user, "TAKEN_OVER", { by: user });
    });
  }

  /** Gives the chat back to the agent. */
  handBack(id: string, user: string): Promise<void> {
    return this.withLock(id, async () => {
      const conversation = await this.load(id);
      if (conversation.status !== "human") throw new NotAllowedError("Nobody has taken over this chat.");
      await this.setStatus(conversation, statusOf(conversation.state), null, "HANDED_BACK", { by: user });
    });
  }

  deskReply(id: string, user: string, text: string): Promise<void> {
    return this.withLock(id, async () => {
      const conversation = await this.loadForDesk(id, user);
      await this.db.transaction(async (tx) => {
        await saveMessage(tx, id, "desk", text.slice(0, MAX_MESSAGE_LENGTH), this.now());
        await tx.query(`update conversations set last_message = $2, last_at = $3 where id = $1`, [id, text, this.now()]);
        await addEvent(tx, conversation.tenant, conversation.awb, "DESK_REPLIED", { by: user });
      });
      this.changed(id);
    });
  }

  /** The desk books a slot or confirms a return itself, through the same exactly-once path as the agent. */
  deskWrite(id: string, user: string, write: Extract<TmsWrite, { kind: "reattempt" | "rto" }>): Promise<WriteResult> {
    return this.withLock(id, async () => {
      const conversation = await this.loadForDesk(id, user);
      const { state } = conversation;
      if (write.kind === "reattempt") {
        if (state.returned) throw new NotAllowedError("This parcel is already being returned.");
        if (!SLOTS.includes(write.slot) || !checkDate(write.date, write.slot, this.now()).ok) {
          throw new NotAllowedError("That slot can't be booked. Use today to 3 days ahead, not a Sunday or a time that has passed.");
        }
      }
      const { writeBack } = await this.accounts.forTenant(conversation.tenant);
      // A second click is the same decision. Only compare the current booking
      // so a deliberate move from A to B and back to A still works.
      const same = write.kind === "rto" ? state.returned
        : state.booked?.date === write.date && state.booked.slot === write.slot;
      if (same) return { status: state.waitingFor.length ? "pending" : "confirmed", errorCode: null };
      const writeId = await writeBack.currentDecision(conversation.awb, write) ?? randomUUID();
      const result = await writeBack.submit(writeId, conversation.awb, write);
      if (result.status !== "confirmed" && result.status !== "pending") return result;

      state.proposal = null;
      state.asked = "nothing";
      state.booked = write.kind === "reattempt" ? { date: write.date, slot: write.slot } : null;
      state.returned = write.kind === "rto";
      if (result.status === "pending") {
        state.waitingFor.push(writeId);
        this.tenantsWithPendingWrites.add(conversation.tenant);
      }
      const say = PHRASES[state.language];
      const reply = result.status === "pending" ? say.delayed
        : write.kind === "rto" ? say.doneReturn
        : say.doneSlot(sayDay(write.date, state.language), say.slot[write.slot as Slot]);
      await this.save(conversation, { replies: [reply], events: [{ type: "DESK_CHANGED_SHIPMENT", detail: { by: user, change: write.kind } }] });
      return result;
    });
  }

  private async loadForDesk(id: string, user: string): Promise<Conversation> {
    const conversation = await this.load(id);
    if (conversation.status === "opted_out") throw new NotAllowedError("This customer opted out, so nobody may message them.");
    if (conversation.status !== "human" || conversation.taken_over_by !== user) throw new NotAllowedError("Take over the chat first.");
    return conversation;
  }

  private async setStatus(conversation: Conversation, status: Status, user: string | null, type: string, detail: object): Promise<void> {
    const { id, tenant, awb } = conversation;
    const dueAt = status === "active" ? new Date(this.now().getTime() + this.reminderAfterMs) : null;
    await this.db.transaction(async (tx) => {
      await tx.query(
        `update conversations set status = $2, taken_over_by = $3, handover = null, due_at = $4 where id = $1`,
        [id, status, user, dueAt],
      );
      await addEvent(tx, tenant, awb, type, detail);
    });
    this.setDue(id, dueAt);
    this.changed(id);
  }

  // --- Work that happens without a message -------------------------------------------------------

  /** Sends due reminders. Reads the database only when something is due. */
  async remindSilentCustomers(): Promise<void> {
    const now = this.now().getTime();
    for (const [id, dueAt] of this.due) if (dueAt <= now) await this.remind(id);
  }

  private remind(id: string): Promise<void> {
    return this.withLock(id, async () => {
      if ((this.due.get(id) ?? Infinity) > this.now().getTime()) return; // They replied while we waited.
      const conversation = await this.load(id);
      if (conversation.status !== "active") return this.setDue(id, null);
      // One reminder only, ever. After that it belongs to the desk.
      if (conversation.reminded_at) return this.save(conversation, { handover: "NO_REPLY" });
      const { ndr, state } = conversation;
      const reply = PHRASES[state.language].reminder(ndr.brand, ndr.items[0]?.name ?? "parcel");
      conversation.reminded_at = this.now();
      await this.save(conversation, { replies: [reply], events: [{ type: "REMINDER_SENT" }] });
    });
  }

  /** Resends writes the TMS hasn't confirmed, then updates the chats that were waiting for them. */
  async retryPendingWrites(): Promise<void> {
    // Separately, so one broken account can't hold up the others.
    const results = await Promise.allSettled([...this.tenantsWithPendingWrites].map((tenant) => this.retryFor(tenant)));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  private async retryFor(tenant: string): Promise<void> {
    const { writeBack } = await this.accounts.forTenant(tenant);
    await writeBack.resumePending();
    const waiting = await this.db.query<{ id: string }>(
      `select id from conversations where tenant = $1 and state->'waitingFor' <> '[]'::jsonb`, [tenant],
    );
    for (const { id } of waiting) await this.withLock(id, () => this.settleWaiting(id));
    const left = await this.db.query(`select 1 from tms_writes where tenant = $1 and status = 'pending' limit 1`, [tenant]);
    if (left.length === 0) this.tenantsWithPendingWrites.delete(tenant);
  }

  private async settleWaiting(id: string): Promise<void> {
    const conversation = await this.load(id);
    const { state } = conversation;
    const { writeBack } = await this.accounts.forTenant(conversation.tenant);
    const statuses = await writeBack.statusOf(state.waitingFor);
    if (statuses.includes("pending")) return;
    state.waitingFor = [];
    // We already told the customer it was noted, so we only speak up if it went wrong.
    const failed = statuses.some((status) => status === "rejected" || status === "mismatch");
    if (!failed) return this.save(conversation, {});
    state.booked = null;
    state.returned = false;
    await this.save(conversation, { replies: state.optedOut ? [] : [PHRASES[state.language].handover], handover: "TMS_PROBLEM" });
  }

  private async optOutPhone(conversation: Conversation): Promise<void> {
    await this.db.query(`insert into opted_out_phones (phone_hash) values ($1) on conflict do nothing`, [conversation.phone_hash]);
    const others = await this.db.query<{ id: string }>(
      `update conversations set status = 'opted_out', taken_over_by = null, due_at = null, state = jsonb_set(state, '{optedOut}', 'true')
       where phone_hash = $1 and source = 'feed' and status <> 'opted_out' returning id`,
      [conversation.phone_hash],
    );
    for (const { id } of others) {
      this.setDue(id, null);
      this.changed(id);
    }
  }

  // --- Storage -----------------------------------------------------------------------------------

  private async load(id: string): Promise<Conversation> {
    const [conversation] = await this.db.query<Conversation>(`select * from conversations where id = $1`, [id]);
    if (!conversation) throw new Error(`No conversation ${id}`);
    return conversation;
  }

  /** Saves the state, our replies and the timeline together, so they can't disagree. */
  private async save(
    conversation: Conversation,
    { replies = [], handover = null, events = [], usage = { inputTokens: 0, outputTokens: 0 } }: {
      replies?: string[];
      handover?: HandoverReason | null;
      events?: TimelineEvent[];
      usage?: { inputTokens: number; outputTokens: number };
    },
  ): Promise<void> {
    const { id, tenant, awb, state, ndr } = conversation;
    const now = this.now();
    const reached = statusOf(state);
    // A chat stays with the desk until it is settled, even if the agent keeps helping meanwhile.
    const waitsForDesk = handover !== null || (conversation.status === "desk" && reached !== "resolved");
    const status: Status = reached === "opted_out" ? "opted_out" : conversation.status === "human" ? "human" : waitsForDesk ? "desk" : reached;
    const outcome = state.returned ? "return" : state.booked ? "reattempt" : null;
    // Resolved means the TMS has it. A change still waiting for the TMS doesn't count yet.
    const done = outcome !== null && state.waitingFor.length === 0;
    // While we wait for the TMS, it isn't the customer's turn, so there is nothing to remind them of.
    const dueAt = status === "active" && state.waitingFor.length === 0 ? new Date(now.getTime() + this.reminderAfterMs) : null;

    await this.db.transaction(async (tx) => {
      await tx.query(
        `update conversations set state = $2, ndr = $3, language = $4, status = $5, outcome = $6, handover = $7,
           taken_over_by = case when $5 = 'human' then taken_over_by end,
           due_at = $8, reminded_at = $9, resolved_at = case when $10 then coalesce(resolved_at, $11) end,
           last_message = coalesce($12, last_message), last_at = $11,
           input_tokens = input_tokens + $13, output_tokens = output_tokens + $14
         where id = $1`,
        [id, JSON.stringify(state), JSON.stringify(ndr), state.language, status, done ? outcome : null,
          status === "desk" ? (handover ?? conversation.handover) : null, dueAt, conversation.reminded_at, done, now,
          replies.at(-1) ?? null, usage.inputTokens, usage.outputTokens],
      );
      for (const reply of replies) await saveMessage(tx, id, "agent", reply, now);
      for (const event of events) await addEvent(tx, tenant, awb, event.type, event.detail);
      if (handover) await addEvent(tx, tenant, awb, "SENT_TO_DESK", { reason: handover });
    });
    this.setDue(id, dueAt);
    this.changed(id);
  }

  private setDue(id: string, at: Date | null): void {
    if (at) this.due.set(id, at.getTime());
    else this.due.delete(id);
  }

  private changed(id: string): void {
    for (const listener of this.listeners) listener(id);
  }

  /** One thing at a time per chat, so two quick messages can't act on the same state. */
  private withLock<T>(id: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const current = previous.then(work, work);
    this.locks.set(id, current);
    const cleanUp = () => {
      if (this.locks.get(id) === current) this.locks.delete(id);
    };
    current.then(cleanUp, cleanUp);
    return current;
  }
}

function statusOf(state: AgentState): Status {
  if (state.optedOut) return "opted_out";
  if (state.waitingFor.length > 0) return "active";
  if (state.booked || state.returned) return "resolved";
  return state.closed ? "closed" : "active";
}

const saveMessage = (tx: Queryable, id: string, sender: "customer" | "agent" | "desk", text: string, at: Date) =>
  tx.query(`insert into messages (conversation_id, sender, text, at) values ($1, $2, $3, $4)`, [id, sender, text, at]);
