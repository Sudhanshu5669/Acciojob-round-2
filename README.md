# Dellivery NDR rescue

A chat agent that contacts customers after a failed delivery, agrees a fix with them, and writes it back to Dellivery's transport system (TMS) exactly once.

India AI Open, Round 2, FDE Build. See the [discovery note](docs/discovery.md) and [how the TMS behaves](docs/tms-notes.md).

## Status

| Feature | State |
|---|---|
| TMS client: retries, backoff, rate limit, pagination | Working, tested against the live sandbox |
| Write-back: one booking even when the TMS loses its response | Working, tested against the live sandbox |
| Shipment timeline | Write events are stored; no screen yet |
| Conversation agent, grader endpoints, ops console | Not started |

## Setup

Needs Node 22 or newer.

```bash
npm install
cp .env.example .env   # then add your TMS key
npm run dev            # http://localhost:3000
npm test
```

With no `DATABASE_URL`, the app uses an embedded Postgres stored in `.data/`.

## Files from the client

- `client_brief.md` and `kickoff_transcript.md`: what Dellivery wants.
- `ndr_events.jsonl`: 2,000 failed deliveries, as the sandbox seeds them.
- `sample_conversations.jsonl`: 300 customer chats with the correct outcome for each.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 23 Dec | Claude Code | Testing the TMS sandbox, drafting the discovery and TMS notes |
| 24 Dec | Claude Code | Planning; writing the TMS client, write-back, fake TMS and tests |
