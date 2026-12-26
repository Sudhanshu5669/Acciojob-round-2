# Architecture

One Node.js process and one Postgres database. The browser pages are plain HTML, CSS and JavaScript.

```mermaid
flowchart LR
  TMS[Dellivery TMS] -- "poll every 10 min<br/>webhook as a hint" --> Intake
  Intake --> Service[Conversation service]
  Chat[Customer chat page] <--> Service
  Graders[Grader endpoints] <--> Service
  Console[Ops console] <--> Service
  Service --> Mask[Mask personal data] --> AI[OpenAI<br/>OpenRouter fallback if configured]
  AI --> Agent[Agent rules<br/>decide the next step]
  Agent --> Replies[Pre-written replies<br/>in 4 languages]
  Agent -- "only after the customer says yes" --> WriteBack[Write-back]
  WriteBack -- "one key per decision" --> TMS
  Service <--> DB[(Postgres)]
  WriteBack <--> DB
```

## One customer message, step by step

1. **Save** the message. Each chat handles one message at a time.
2. **Mask** it. "Flat 302, near SBI ATM, 560038" becomes "[A1], near [A2], [PIN1]" (`src/agent/mask.ts`).
3. **Read** it. The AI fills in a form: date, slot, says yes, refuses, wants to stop, and so on (`src/agent/understand.ts`). STOP and a plain "yes" skip the AI, so they work even when it is down.
4. **Decide** in ordinary code: ask for what is missing, correct a Sunday, read it back, or act (`src/agent/agent.ts`).
5. **Write** to the TMS, but only if the customer said yes to exactly what we read back (`src/tms/write-back.ts`).
6. **Reply** with a pre-written sentence in the customer's language (`src/agent/replies.ts`).

## Model availability and cost

With an OpenRouter key, the reader tries OpenAI once with an 8-second timeout. On an error, timeout or invalid form, it calls OpenRouter with the masked message and uses OpenRouter for the next 30 seconds before trying OpenAI again. The free endpoint has a 12-second timeout. Both providers use the same JSON schema. If the reader cannot interpret the message, the desk takes over. The console prices only OpenAI tokens.

## Never booking twice

The TMS can save a write and then lose its response. A retry must not book the courier again.

- Each thing we read back to a customer gets its own id. That id is the TMS idempotency key.
- It is saved **before** anything is sent, and every retry reuses it, even after a restart.
- After a retry we read the shipment again, because the TMS answers a repeated key from memory and may have changed since. If that read fails, the decision stays pending.
- Confirmation rechecks the slot before any part of a proposal is sent. An expired slot requires a fresh confirmation, including for any payment or address change in the same proposal.
- The desk ignores repeats of the current booking. If the app restarted between the write and saving the conversation, the desk recovers the key from the latest matching shipment decision.
- If the TMS stays down, the customer hears "noted, we will update it shortly", never "done". A background job sends it later with the same key.
- Grader requests retry a pending decision inline with the same key. If confirmation is still pending the endpoint returns HTTP 503 with `Retry-After`. The background worker continues recovery.
- A change of mind is a new decision with a new key. Keys built from the content fail here: going from evening to morning and back to evening would reuse the first key, and the TMS would silently keep morning.

## Data model

| Table | One row for each | Worth knowing |
|---|---|---|
| `conversations` | Chat | Status, outcome, the agent's state, when it is next due, AI tokens used |
| `messages` | Message | Sender is the customer, the agent or the desk |
| `tms_writes` | Customer decision | Its id is the idempotency key. `pending` until the TMS confirms |
| `shipment_events` | Timeline line | No personal data |
| `tms_accounts` | TMS key we were given | Encrypted with AES-256-GCM |
| `opted_out_phones` | Phone that said STOP | Stored as a keyed hash |

A chat is `active` (the agent has it), `desk` (waiting for a person), `human` (a person took over), `resolved`, `closed` or `opted_out`.

## Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| The AI reads, code decides, replies are pre-written | It can't promise a refund, invent a slot or be talked into anything. Every decision can be tested without the AI | Replies are less free-flowing, and a new kind of request needs new code |
| Mask by allowlist: in an address, hide every word we don't know to be ordinary | An unusual street name stays private without us having to recognise it | The AI sometimes sees less than it could use |
| One always-on process, not serverless | Reminders, retries and the shared limit of 30 calls a minute need one place to live | To run several copies, the rate limit and the per-chat locks must move into Postgres |
| Polling first, webhook second | Dellivery says the webhook drops events | A full poll takes about 2 minutes, because it leaves 10 of the 30 calls a minute for customers |
| Timers kept in memory and restored at start-up | Checking the clock doesn't touch the database, so a free one can sleep | A crash can delay a reminder until the restart |
| Read back only after a retry | It halves our TMS calls. A first answer is already the truth | None that we have found |

## Known limits

- **The sandbox never reports a delivery.** "Rescued" means the customer agreed and the TMS has the booking. In a real rollout, count delivered parcels.
- **Masking is strong, not perfect.** A name or place can slip through in a message that has no other sign of an address.
- **STOP covers every shipment with that phone number** for real feed deliveries. Plain STOP runs before the message limit and human takeover checks. During takeover the desk loses sending access and the bot stays silent. Trial and grader chats are matched by shipment only, because the sandbox gives every test delivery the same number.
- **Slot start times** (9 am, 12 noon, 4 pm) are our assumption. Dellivery should confirm them.
- **The agent can't undo a return.** If a customer changes their mind after confirming one, it goes to the desk.
- **A crash between a TMS confirmation and our reply** leaves the booking correct, but the customer sees no "done" until they write again.
