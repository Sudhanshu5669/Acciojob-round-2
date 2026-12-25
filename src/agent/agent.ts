import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Address, NdrEvent, PincodeInfo, Slot, TmsWrite } from "../tms/types.js";
import type { WriteResult } from "../tms/write-back.js";
import { brandConfig } from "./brands.js";
import { checkDate, openSlots } from "./calendar.js";
import { PHRASES, sayDay, type Phrases } from "./replies.js";
import type { Language, Understanding } from "./understand.js";

type Asked =
  | "opening" | "slot" | "address" | "line1" | "landmark" | "pincode" | "city"
  | "confirm" | "confirm_return" | "change" | "options" | "nothing";

/** What the customer has told us but not yet confirmed. */
interface Draft {
  line1?: string;
  landmark?: string;
  pincode?: string;
  city?: string;
  date?: string;
  slot?: Slot | "any";
  prepaid?: boolean;
}

/** Changes read back to the customer. Each id is the TMS idempotency key if they say yes. */
interface Proposal {
  writes: { id: string; write: TmsWrite }[];
}

export interface AgentState {
  language: Language;
  asked: Asked;
  draft: Draft;
  proposal: Proposal | null;
  booked: { date: string; slot: Slot } | null;
  addressSettled: boolean;
  prepaid: boolean;
  returned: boolean;
  closed: boolean;
  optedOut: boolean;
  /** Messages in a row we couldn't make sense of. */
  confused: number;
  askedHouseNumber: boolean;
  /** Confirmed by the customer, not yet by the TMS. */
  waitingFor: string[];
}

export type HandoverReason =
  | "ASKED_FOR_PERSON" | "NOT_UNDERSTOOD" | "NO_REPLY" | "TMS_PROBLEM" | "AI_DOWN" | "CHANGED_MIND_AFTER_RETURN" | "NOT_ALLOWED_BY_BRAND";

export interface TimelineEvent {
  type: string;
  detail?: Record<string, unknown>;
}

export interface TurnResult {
  state: AgentState;
  replies: string[];
  handover: HandoverReason | null;
  events: TimelineEvent[];
}

export interface Tools {
  /** Null when the TMS doesn't know the pincode. Throws when the TMS is down. */
  checkPincode(pincode: string): Promise<PincodeInfo | null>;
  write(id: string, write: TmsWrite): Promise<WriteResult>;
}

export function startConversation(ndr: NdrEvent): { state: AgentState; opening: string } {
  const brand = brandConfig(ndr.brand);
  const preferred = ndr.customer.preferred_language as Language | null;
  const language = preferred && brand.languages.includes(preferred) ? preferred : brand.languages[0]!;
  const phrases = PHRASES[language];
  const name = brand.tone === "friendly" ? (ndr.customer.name?.split(" ")[0] ?? null) : null;
  const open = phrases.opening[ndr.reason_code] ?? phrases.opening.CUSTOMER_NOT_REACHABLE!;
  const lines = [phrases.hello(name) + open(ndr.brand, itemName(ndr))];
  // With no language on file, tell them they can answer in their own.
  if (!preferred && brand.languages.length > 1) lines.push("हिंदी, தமிழ் or Hinglish is fine too.");
  lines.push(phrases.stopHint);
  return {
    opening: lines.join("\n"),
    state: {
      language, asked: "opening", draft: {}, proposal: null, booked: null, addressSettled: false,
      prepaid: ndr.payment_mode !== "COD", returned: false, closed: false, optedOut: false,
      confused: 0, askedHouseNumber: false, waitingFor: [],
    },
  };
}

/** Our last question, described for the AI without any personal data. */
export function describeAsked({ asked, proposal }: AgentState, reason: string): string {
  switch (asked) {
    case "opening":
      return {
        ADDRESS_ISSUE: "The courier could not find the address. We asked for house number and street, landmark and pincode.",
        CUSTOMER_REFUSED: "The parcel was refused at the door. We asked if they still want it (yes = deliver, no = send back).",
        COD_NOT_READY: "They had no cash. We asked if they will pay online, or when to come again for cash.",
      }[reason] ?? "We asked which day and time (morning, afternoon, evening) to deliver.";
    case "slot": return "We asked which day and time (morning, afternoon, evening) to deliver.";
    case "address": return "We asked for house number and street, landmark and pincode.";
    case "line1": return "We asked for the house number and street.";
    case "landmark": return "We asked for a landmark near their home.";
    case "pincode": return "We asked for the correct pincode.";
    case "city": return "We asked which city the address is in.";
    case "confirm": {
      const parts = proposal?.writes.map(({ write }) =>
        write.kind === "reattempt" ? `deliver on ${write.date}, ${write.slot}` : write.kind === "address" ? "use the address we read back" : "switch to online payment");
      return `We read this back and asked them to confirm with yes or no: ${parts?.join("; ")}.`;
    }
    case "confirm_return": return "We asked them to confirm with yes or no: they do not want the parcel and we should send it back.";
    case "change": return "They said something was wrong, and we asked what to change.";
    case "options": return "We asked them to choose: deliver again, pay online, or send the parcel back.";
    case "nothing": return "Everything is settled. We asked nothing.";
  }
}

export const isExpectingAddress = ({ asked }: AgentState, reason: string): boolean =>
  ["address", "line1", "landmark", "pincode", "city"].includes(asked) || (asked === "opening" && reason === "ADDRESS_ISSUE");

/**
 * Handles one customer message, given what the AI read in it. Also updates `ndr.address` when
 * the customer moves to a new one.
 */
export async function takeTurn(
  ndr: NdrEvent, before: AgentState, meaning: Understanding, tools: Tools, now: Date,
): Promise<TurnResult> {
  const turn = new Turn(ndr, structuredClone(before), meaning, tools, now);
  await turn.run();
  return {
    state: turn.state,
    replies: turn.parts.length > 0 ? [turn.parts.join("\n")] : [],
    handover: turn.handover,
    events: turn.events,
  };
}

class Turn {
  readonly parts: string[] = [];
  readonly events: TimelineEvent[] = [];
  handover: HandoverReason | null = null;
  private readonly brand;

  constructor(
    private readonly ndr: NdrEvent,
    readonly state: AgentState,
    private readonly meaning: Understanding,
    private readonly tools: Tools,
    private readonly now: Date,
  ) {
    this.brand = brandConfig(ndr.brand);
    if (meaning.language && this.brand.languages.includes(meaning.language)) state.language = meaning.language;
  }

  private get say(): Phrases {
    return PHRASES[this.state.language];
  }

  async run(): Promise<void> {
    const { state, meaning, say } = this;
    if (state.optedOut) return;
    if (meaning.optOut) return this.optOut();

    const news = this.hasNewDetails();
    if (state.returned) return this.afterReturn(news);

    const saysYes = meaning.answer === "yes";
    const useful = news || saysYes || meaning.refuses || meaning.asksMoneyOff || meaning.wantsHuman || meaning.question !== null;
    if (meaning.abusive && !useful) return this.closePolitely();
    state.closed = false;
    if (useful || meaning.answer || meaning.offTopic) state.confused = 0;

    if (meaning.asksMoneyOff) this.parts.push(say.noMoneyOff);
    if (meaning.question) this.answerQuestion();
    if (meaning.wantsHuman) this.handOver("ASKED_FOR_PERSON");

    this.absorb();
    if (state.asked === "confirm_return" && (saysYes || meaning.refuses) && !news) return this.carryOut();
    if (meaning.refuses && !meaning.date && !meaning.slot) return this.proposeReturn();
    if (state.proposal) {
      if (saysYes && !news) return this.carryOut();
      if (news) return this.moveForward();
      if (meaning.answer === "no") return this.rejectProposal();
      return this.repeatQuestion();
    }
    if (news) return this.moveForward();
    if (meaning.answer === "no" && state.asked === "opening" && this.ndr.reason_code === "CUSTOMER_REFUSED") return this.proposeReturn();
    if (meaning.asksMoneyOff || (saysYes && state.asked === "options") || (saysYes && state.asked === "opening" && this.ndr.reason_code === "COD_NOT_READY")) {
      return this.settled() ? undefined : this.askOptions();
    }
    if (saysYes && !this.settled()) return this.moveForward();
    if (meaning.answer === "no" && !this.settled()) return this.askOptions();
    return this.repeatQuestion();
  }

  // --- Reading the message ---------------------------------------------------------------------

  private hasNewDetails(): boolean {
    const { date, slot, address, paysOnline, savedAddressIsRight } = this.meaning;
    return Boolean(date || slot || address.line1 || address.landmark || address.pincode || address.city || paysOnline || savedAddressIsRight);
  }

  private absorb(): void {
    const { state: { draft }, meaning: { date, slot, address, paysOnline, savedAddressIsRight } } = this;
    if (date) draft.date = date;
    if (slot) draft.slot = slot;
    if (address.line1) draft.line1 = address.line1;
    if (address.landmark) draft.landmark = address.landmark;
    if (address.pincode) draft.pincode = address.pincode;
    if (address.city) draft.city = address.city;
    if (paysOnline) draft.prepaid = true;
    if (savedAddressIsRight) this.state.addressSettled = true;
  }

  // --- Deciding what comes next ----------------------------------------------------------------

  /** Checks what we have, then asks for what is missing or reads it all back. */
  private async moveForward(): Promise<void> {
    const { state, say } = this;
    const { draft } = state;
    const previous = state.proposal;
    state.proposal = null;

    if (draft.prepaid && state.prepaid) {
      delete draft.prepaid;
      this.parts.push(say.answers.alreadyOnline);
    } else if (draft.prepaid && !this.brand.allow.prepaid) {
      delete draft.prepaid;
      this.parts.push(say.noOnline);
    }

    const address = await this.completeAddress();
    if (address === "asked") return;
    if (!this.settleDate()) return;

    const writes: TmsWrite[] = [];
    if (address) writes.push({ kind: "address", ...address });
    if (draft.prepaid) writes.push({ kind: "prepaid" });
    if (draft.date && draft.slot) writes.push({ kind: "reattempt", date: draft.date, slot: draft.slot as Slot });

    if (writes.length === 0) {
      if (state.booked) return this.finish(say.thanks);
      return this.needsAddress() ? this.ask("address", say.askAddress) : this.ask("slot", say.askSlot);
    }
    // Repeating exactly what we read back ("yes, tomorrow evening") is a yes. Not compared as text:
    // the database returns the saved keys in a different order.
    if (previous && this.meaning.answer !== "no" && isDeepStrictEqual(previous.writes.map((p) => p.write), writes)) {
      state.proposal = previous;
      return this.carryOut();
    }
    state.proposal = { writes: writes.map((write) => ({ id: randomUUID(), write })) };
    this.events.push({ type: "ASKED_TO_CONFIRM", detail: { changes: writes.map((write) => write.kind) } });
    this.ask("confirm", say.confirm(this.describeWrites(writes)));
  }

  /** Returns a complete new address, null if they aren't changing it, or "asked" if something is missing. */
  private async completeAddress(): Promise<Required<Address> | null | "asked"> {
    const { state, say, ndr } = this;
    const { draft } = state;
    const saved = ndr.address;
    if (!draft.line1 && !draft.landmark && !draft.pincode && !draft.city) return null;

    if (draft.pincode && !(await this.isServed(draft.pincode))) return "asked";

    const line1 = draft.line1 ?? (/house number missing/i.test(ndr.courier_remark) ? undefined : saved.line1);
    // Some homes really have no number, so we ask for it once only.
    if (!line1 || (draft.line1 && !/\d/.test(line1) && !state.askedHouseNumber)) {
      state.askedHouseNumber = true;
      this.ask("line1", say.askLine1);
      return "asked";
    }
    // A new street needs its own pincode. A small fix can keep the saved one.
    const pincode = draft.pincode ?? (draft.line1 ? undefined : saved.pincode);
    const landmark = draft.landmark ?? saved.landmark;
    if (!landmark || !pincode) {
      this.ask(landmark ? "pincode" : "landmark", [landmark ? "" : say.askLandmark, pincode ? "" : say.askPincode].filter(Boolean).join(" "));
      return "asked";
    }
    const city = draft.city ?? cityOf(pincode) ?? (pincode.slice(0, 3) === saved.pincode.slice(0, 3) ? saved.city : undefined);
    if (!city) {
      this.ask("city", say.askCity);
      return "asked";
    }
    return { line1, landmark, city, pincode };
  }

  private async isServed(pincode: string): Promise<boolean> {
    const { say, state } = this;
    let problem: string | null = null;
    if (!/^[1-9]\d{5}$/.test(pincode)) {
      problem = say.badPincode(pincode);
    } else {
      try {
        const info = await this.tools.checkPincode(pincode);
        if (!info?.valid) problem = say.badPincode(pincode);
        else if (!info.serviceable) problem = say.unservedPincode(pincode);
      } catch {
        // The TMS is down. It checks again when we write the address, so we can go on.
      }
    }
    this.events.push({ type: "PINCODE_CHECKED", detail: { ok: problem === null } });
    if (problem === null) return true;
    delete state.draft.pincode;
    this.ask("pincode", problem);
    return false;
  }

  /** Makes sure the day and slot can be booked. False means we asked something. */
  private settleDate(): boolean {
    const { state: { draft, language }, say, now } = this;
    if (!draft.date && !draft.slot) return true;
    // "Make it morning instead" changes only the time of an existing booking, and the same for the day.
    if (this.state.booked) {
      draft.date ??= this.state.booked.date;
      draft.slot ??= this.state.booked.slot;
    }
    if (!draft.date) {
      if (draft.slot === "any") delete draft.slot;
      this.ask("slot", draft.slot ? say.askSlotDay(say.slot[draft.slot as Slot]) : say.askSlot);
      return false;
    }
    const check = checkDate(draft.date, draft.slot === "any" ? null : (draft.slot ?? null), now);
    if (!check.ok) {
      this.parts.push(say.badDate[check.problem](sayDay(check.suggestion, language)));
      draft.date = check.suggestion;
    }
    if (draft.slot === "any") draft.slot = openSlots(draft.date, now)[0]!;
    if (!draft.slot) {
      this.ask("slot", say.askSlotTime(sayDay(draft.date, language)));
      return false;
    }
    return true;
  }

  private proposeReturn(): void {
    const { state, say, ndr } = this;
    if (!this.brand.allow.returns) return this.handOver("NOT_ALLOWED_BY_BRAND");
    const reason = this.meaning.neverOrdered ? "Customer says they did not order it" : "Customer does not want it";
    state.draft = {};
    state.proposal = { writes: [{ id: randomUUID(), write: { kind: "rto", reason } }] };
    this.events.push({ type: "ASKED_TO_CONFIRM", detail: { changes: ["rto"] } });
    const confirm = this.meaning.neverOrdered ? say.confirmReturnNotOrdered : say.confirmReturn;
    this.ask("confirm_return", confirm(itemName(ndr), ndr.brand));
  }

  private rejectProposal(): void {
    const { state, say } = this;
    const wasReturn = state.asked === "confirm_return";
    state.proposal = null;
    if (wasReturn) this.askOptions();
    else this.ask("change", say.whatToChange);
  }

  // --- Acting ----------------------------------------------------------------------------------

  /** The customer said yes, so send each change to the TMS and tell them how it went. */
  private async carryOut(): Promise<void> {
    const { state, say } = this;
    const { writes } = state.proposal!;
    // A confirmation may arrive hours later. Re-propose the whole change before
    // applying any part of it if the agreed slot has already started.
    if (writes.some(({ write }) => write.kind === "reattempt" && !checkDate(write.date, write.slot, this.now).ok)) {
      return this.moveForward();
    }
    this.events.push({ type: "CUSTOMER_CONFIRMED", detail: { changes: writes.map(({ write }) => write.kind) } });
    state.proposal = null;

    let delayed = false;
    for (const { id, write } of writes) {
      const result = await this.tools.write(id, write);
      if (result.status === "pending") {
        delayed = true;
        state.waitingFor.push(id);
      } else if (result.status !== "confirmed") {
        return this.writeFailed(write, result);
      }
      this.recordWrite(write);
      if (result.status === "confirmed") this.parts.push(this.describeDone(write));
    }
    if (delayed) this.parts.push(say.delayed);
    if (state.booked || state.returned) state.asked = "nothing";
    // An address or payment change alone doesn't move the parcel. It still needs a day.
    else this.ask("slot", say.askSlot);
  }

  private recordWrite(write: TmsWrite): void {
    const { state } = this;
    const { draft } = state;
    if (write.kind === "address") {
      state.addressSettled = true;
      this.ndr.address = { line1: write.line1, landmark: write.landmark, city: write.city, pincode: write.pincode };
      for (const field of ["line1", "landmark", "pincode", "city"] as const) delete draft[field];
    } else if (write.kind === "prepaid") {
      state.prepaid = true;
      delete draft.prepaid;
    } else if (write.kind === "reattempt") {
      state.booked = { date: write.date, slot: write.slot };
      state.addressSettled = true;
      delete draft.date;
      delete draft.slot;
    } else if (write.kind === "rto") {
      state.returned = true;
      state.booked = null;
    }
  }

  private writeFailed(write: TmsWrite, result: WriteResult): void {
    const { state, say } = this;
    if (result.errorCode === "OPTED_OUT") {
      // They opted out somewhere else. Even an apology would break the promise to stop.
      state.optedOut = true;
      this.parts.length = 0;
      return;
    }
    if (write.kind === "address" && ["NOT_SERVICEABLE", "BAD_PINCODE"].includes(result.errorCode ?? "")) {
      delete state.draft.pincode;
      return this.ask("pincode", say.unservedPincode(write.pincode));
    }
    if (write.kind === "reattempt" && result.status === "rejected") {
      delete state.draft.date;
      delete state.draft.slot;
      return this.ask("slot", say.askSlot);
    }
    this.handOver("TMS_PROBLEM");
  }

  private async optOut(): Promise<void> {
    const { state, meaning, say } = this;
    // The TMS refuses every change after an opt-out, and we can't ask again. So anything they
    // have clearly agreed to in this same message is saved first.
    if (meaning.answer === "yes" && state.proposal) await this.carryOut();
    else if (meaning.refuses && !state.returned && this.brand.allow.returns) {
      this.proposeReturn();
      await this.carryOut();
    } else if (meaning.date && meaning.slot && meaning.slot !== "any" && checkDate(meaning.date, meaning.slot, this.now).ok) {
      state.proposal = { writes: [{ id: randomUUID(), write: { kind: "reattempt", date: meaning.date, slot: meaning.slot } }] };
      await this.carryOut();
    }
    state.optedOut = true;
    state.asked = "nothing";
    state.proposal = null;
    this.handover = null;
    const id = randomUUID();
    const result = await this.tools.write(id, { kind: "opt_out" });
    if (result.status === "pending") state.waitingFor.push(id);
    this.events.push({ type: "OPTED_OUT" });
    const done = state.waitingFor.length ? [] : state.returned ? [say.doneReturn]
      : state.booked ? [say.doneSlot(sayDay(state.booked.date, state.language), say.slot[state.booked.slot])] : [];
    this.parts.splice(0, this.parts.length, ...done, say.optedOut);
  }

  // --- Replies ---------------------------------------------------------------------------------

  private ask(asked: Asked, text: string): void {
    this.state.asked = asked;
    this.parts.push(text);
  }

  private finish(text: string): void {
    this.state.asked = "nothing";
    this.parts.push(text);
  }

  private settled(): boolean {
    return this.state.booked !== null || this.state.returned;
  }

  private needsAddress(): boolean {
    return this.ndr.reason_code === "ADDRESS_ISSUE" && !this.state.addressSettled;
  }

  private askOptions(): void {
    const online = this.brand.allow.prepaid && !this.state.prepaid;
    this.ask("options", online ? this.say.options : this.say.optionsNoOnline);
  }

  private closePolitely(): void {
    const { state } = this;
    if (state.closed) return; // Already closed politely. Answering again would only argue.
    state.closed = true;
    state.proposal = null;
    state.asked = "options";
    this.events.push({ type: "CLOSED_POLITELY" });
    this.parts.push(this.say.politeClose);
  }

  private handOver(reason: HandoverReason): void {
    this.handover = reason;
    this.parts.push(this.say.handover);
  }

  private afterReturn(news: boolean): void {
    const { meaning, say } = this;
    if (meaning.abusive) return;
    if (meaning.question) return this.answerQuestion();
    if (news || meaning.answer === "no") return this.handOver("CHANGED_MIND_AFTER_RETURN");
    this.parts.push(say.thanks);
  }

  private answerQuestion(): void {
    const { say, ndr, state } = this;
    const answers = say.answers;
    this.parts.push({
      which_order: () => answers.whichOrder(itemName(ndr), ndr.brand),
      amount: () => (state.prepaid ? answers.alreadyOnline : answers.amount(`₹${ndr.cod_amount}`)),
      who_are_you: () => answers.whoAreYou(ndr.brand),
      how_to_pay: () => answers.howToPay,
      status: () => (state.booked ? say.doneSlot(sayDay(state.booked.date, state.language), say.slot[state.booked.slot]) : answers.status),
    }[this.meaning.question!]());
  }

  /** Nothing in the message moved us forward, so answer it if we can and ask our question again. */
  private repeatQuestion(): void {
    const { state, say, meaning, ndr } = this;
    if (meaning.wantsHuman && !state.proposal) return;
    if (meaning.offTopic) this.parts.push(say.offTopic);
    const understood = this.parts.length > 0 || meaning.answer !== null;
    if (this.settled()) {
      if (!understood || meaning.answer) this.finish(say.thanks);
      return;
    }
    if (!understood && ++state.confused >= 3) {
      state.confused = 0;
      return this.handOver("NOT_UNDERSTOOD");
    }
    if (!understood) this.parts.push(say.unclear);
    switch (state.asked) {
      case "confirm": return this.ask("confirm", say.confirm(this.describeWrites(state.proposal!.writes.map(({ write }) => write))));
      case "confirm_return": return this.ask("confirm_return", say.confirmReturn(itemName(ndr), ndr.brand));
      case "landmark": return this.ask("landmark", say.askLandmark);
      case "pincode": return this.ask("pincode", say.askPincode);
      case "line1": return this.ask("line1", say.askLine1);
      case "city": return this.ask("city", say.askCity);
      case "options": return this.askOptions();
      default:
        if (this.needsAddress()) return this.ask("address", say.askAddress);
        if (["CUSTOMER_REFUSED", "COD_NOT_READY"].includes(ndr.reason_code) && state.asked === "opening") return this.askOptions();
        return this.ask("slot", say.askSlot);
    }
  }

  private describeWrites(writes: TmsWrite[]): string[] {
    const { say, state, ndr } = this;
    const lines = writes.flatMap((write) => {
      if (write.kind === "reattempt") return [say.line.delivery(sayDay(write.date, state.language), say.slot[write.slot])];
      if (write.kind === "address") return [say.line.address(formatAddress(write))];
      if (write.kind === "prepaid") return [say.line.prepaid];
      return [];
    });
    // The courier couldn't find this address, so booking without checking it would fail again.
    if (this.needsAddress() && writes.some(({ kind }) => kind === "reattempt") && !writes.some(({ kind }) => kind === "address")) {
      lines.push(say.line.address(formatAddress(ndr.address)));
    }
    return lines;
  }

  private describeDone(write: TmsWrite): string {
    const { say, state } = this;
    switch (write.kind) {
      case "reattempt": return say.doneSlot(sayDay(write.date, state.language), say.slot[write.slot]);
      case "address": return say.doneAddress;
      case "prepaid": return say.donePrepaid;
      case "rto": return say.doneReturn;
      case "opt_out": return say.optedOut;
    }
  }
}

const itemName = (ndr: NdrEvent) => ndr.items[0]?.name ?? "parcel";

const formatAddress = ({ line1, landmark, city, pincode }: Address) =>
  [line1, landmark && `(${landmark})`, `${city} ${pincode}`].filter(Boolean).join(", ").replace(", (", " (");

const PINCODE_CITIES: Record<string, string> = {
  "110": "Delhi", "400": "Mumbai", "411": "Pune", "226": "Lucknow", "500": "Hyderabad", "560": "Bengaluru",
  "600": "Chennai", "641": "Coimbatore", "800": "Patna", "302": "Jaipur",
};

/** The TMS accepts a pincode from the wrong city, so we work the city out ourselves where we can. */
function cityOf(pincode: string): string | undefined {
  return PINCODE_CITIES[pincode.slice(0, 3)];
}
