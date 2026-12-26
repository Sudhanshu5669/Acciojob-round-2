# Dellivery NDR rescue

A chat agent that contacts customers after a failed delivery, agrees a fix with them, and writes it back to Dellivery's transport system (TMS) exactly once.

India AI Open, Round 2, FDE Build. See [how it works](ARCHITECTURE.md), the [discovery note](docs/discovery.md) and [how the TMS behaves](docs/tms-notes.md).

## Try it

**Live app:** https://acciojob-round-2-production.up.railway.app

- **Be the customer:** open the [home page](https://acciojob-round-2-production.up.railway.app), describe a failed delivery, and answer the agent in English, Hindi, Hinglish or Tamil.
- **Be the desk:** open [`/console`](https://acciojob-round-2-production.up.railway.app/console) and sign in.

| Test login | Password | Role |
|---|---|---|
| `fatima` | `ndr-desk-demo` | NDR desk |
| `ritu` | `ops-head-demo` | Ops head |

All customer data comes from the TMS sandbox and is made up.

## Status

| | Feature | State |
|---|---|---|
| M1 | [Discovery note](docs/discovery.md) | Done |
| M2 | TMS client: retries, backoff, rate limit, pagination, idempotent writes | Done |
| M3 | Agent: opens by failure reason, 4 languages, slot, address with pincode check and landmark, prepaid, return, confirms back, one reminder, polite close | Done |
| M4 | Write-back, and a timeline for each shipment | Done |
| M5 | Ops console: live list, filters, chat view, takeover, metrics | Done |
| M6 | Personal data masked before the AI and kept out of logs, no money promises, STOP | Done |
| G1 | [Evaluation](docs/eval-results.md) on the 300 sample chats, and AI cost per rescue | Done |
| G2 | Settings per brand: tone, allowed actions, languages (`src/agent/brands.ts`) | Done, changed in code, no screen |
| Bonus | Pincode serviceability check. Replies in Hindi and Tamil script | Done |
| Bonus | Outbound voice call | Not built |

## Setup

Needs Node 22 or newer.

```bash
npm install
cp .env.example .env   # add your TMS key and OpenAI key
npm run dev            # http://localhost:3000
```

With no `DATABASE_URL`, the app uses an embedded Postgres stored in `.data/`. On first start it opens a chat for every open failed delivery in your sandbox. Set `POLL_MINUTES=0` to skip that.

The app and evaluation use OpenAI by default. Set `OPENROUTER_API_KEY` to fall back to NVIDIA Nemotron 3.5 Super VL free if OpenAI fails. Only model IDs ending in `:free` are accepted for OpenRouter. Free providers may retain masked requests under their data policies.

| Command | What it does |
|---|---|
| `npm test` | All tests. Needs no keys or network |
| `node --import tsx scripts/check-router.ts` | Try four synthetic delivery requests against OpenRouter with OpenAI simulated as unavailable |
| `npm run eval` | Plays 336 labelled chats through the real AI and a fake TMS. Takes about a minute and costs about ₹6 |
| `npm run eval -- edge` | Runs the separate [50 edge cases](eval/edge_cases.jsonl) with the configured AI and a fake TMS. Prints results without changing the baseline report |
| `npm run smoke -- https://your-app` | Plays the grader against a running app, then checks the real TMS |

### Edge cases

**First run: 48 of 50**, before anything was changed in response to these chats, so this is our fairest estimate for new customers. After fixing what they exposed, three runs gave 50, 50 and 49. The one miss was the model overlooking "this" in "this afternoon", after which the agent asked for the day.

Use `npm run eval -- edge verbose` to see the replies for failed cases. Both edge commands use the configured AI key and incur API costs. The offline test suite checks dataset integrity without calling the model.

Each JSONL line is a synthetic conversation. The clock starts on Monday 28 December 2026 at 11:00 IST. Each entry in `minutes_before_turn` advances the clock before that message, without running reminder jobs. Booking offsets count from the original Monday. Only `no_reply` cases explicitly run the reminder worker after the last message.

Each list in `gold.writes_by_turn` specifies the exact TMS actions allowed on that turn, in order. An empty list forbids writes. This catches early bookings, duplicates and unwanted payment changes even if the final slot is correct. The harness also checks final shipment details, pending confirmations, handover reasons and silence after opt-out where specified.

## Deploying

Any host that keeps one Node process running will do. Build with `npm run build`, start with `npm start`, and use `/healthz` as the health check. Set the variables in `.env.example`; `NODE_ENV=production` makes the important ones compulsory. Run **one** instance only (see [trade-offs](ARCHITECTURE.md#trade-offs)).

## Files from the client

- `client_brief.md` and `kickoff_transcript.md`: what Dellivery wants.
- `ndr_events.jsonl`: 2,000 failed deliveries, as the sandbox seeds them.
- `sample_conversations.jsonl`: 300 customer chats with the correct outcome for each.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 23 Dec | Claude Code | Testing the TMS sandbox, drafting the discovery and TMS notes |
| 24 Dec | Claude Code | Planning; writing the TMS client, write-back, fake TMS and tests |
| 25 Dec | Claude Code | Writing the agent, masking, conversation service, web pages, tests, evaluation and docs |
| 26 Dec | Claude Code | Running the 50 edge cases and fixing what they exposed |
| 26 Dec | Codex | Integrated the optional OpenRouter fallback and tested provider switching locally |
| In the product | OpenAI `gpt-6-luna`, OpenRouter (optional fallback) | Interpret masked customer messages. Application code selects actions and replies |

Checked by running it: 300 sample chats and 36 harder ones against the real model, and live chats against the TMS sandbox. That turned up problems reading the code had not, such as an address without a pincode reaching the AI unmasked, and "don't bother me" being treated as an opt-out. The edge cases added two more: masking hid requests for a person in Hindi and Tamil, and "yes, tomorrow evening" was asked again instead of booked.
