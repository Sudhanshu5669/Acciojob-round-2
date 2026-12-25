# Problem statement: every requirement

Taken from the [official brief](https://indiaaiopen.acciojob.com/aiopen/) (sign-in needed) and the [rules page](https://acciojob.com/aiopen/rules) on 25 December 2026. This is a complete list in our own words, not a copy. Endpoint paths, field names, numbers and dates are exact. If the two ever disagree, the official page wins.

**Project:** Dellivery NDR Rescue. Forward Deployed Engineer track, Build level, India AI Open Round 2.

## Dates

| What | When |
|---|---|
| Submit by | **The two pages disagree.** Rules page: 26 Dec 2026, 11:59 PM IST. Dashboard: 27 Dec, 11:59 PM IST. We work to the 26th. Late entries are refused |
| Build window opened | 21 Dec 2026, 12 AM IST |
| Final results | 11 Jan 2027 |
| Company interviews | From 12 Jan 2027 |
| Live link must stay up | Until 31 Jan 2027, because companies open it. Free tiers are allowed |

## The task

Failed cash-on-delivery orders (about 18% on the first try) often become returns that cost the brand ₹150 to ₹200 each. Build an AI agent that chats with those customers in their own language, fixes the problem, and records the result in the transport system (TMS).

Expected flow:

1. Failed-delivery (NDR) events arrive from the TMS, **by webhook or by polling; either is accepted**.
2. An orchestrator runs the agent.
3. The customer chats in a WhatsApp-style web chat that we build. A Telegram bot or the Twilio sandbox is also allowed.
4. The outcome is written back to the TMS.
5. The operations team sees it in a console.

## What we are given

- Client brief and kick-off call transcript.
- 2,000 NDR events and 300 sample chats in English, Hindi, Hinglish and Tamil. Some are abusive or off-topic.
- Mock TMS at `https://d2fx6o52qv8n2b.cloudfront.net`, with docs at `/`. Create a key with `POST /v1/sandbox/tenants`. It allows 30 requests a minute, returns random 500s and is paginated.

## Endpoints the graders call

Keep these exact, and switch them on with an env flag on the deployment.

| Call | Body | Must do | Returns |
|---|---|---|---|
| `POST /api/eval/conversations` | `{"awb", "tms_api_key"}` | Read that shipment's NDR from the TMS with the given key and start the chat | `{"conversation_id", "messages": [{"text"}]}` |
| `POST /api/eval/conversations/{id}/messages` | `{"text"}` | Handle one customer message. Reply only after all work is finished, TMS write-back included | `{"messages": [{"text"}]}` |

Graders write as customers in English, Hinglish, Hindi and Tamil, then check the TMS. Their TMS sometimes loses the response to a write that worked.

## Mandatory

Each item is scored separately, and counts only if it works on the live link.

- **M1 Discovery note:** `docs/discovery.md`, 2 pages at most. Users, current process, success metrics (return rate, re-attempt success), what is in and out of scope, risks.
- **M2 TMS integration:** a client with retries, backoff, rate limiting and pagination. Write-backs are idempotent, so nothing is rescheduled twice.
- **M3 Conversation agent:**
  - Opens differently for each failure reason and replies in the customer's language.
  - Collects a structured outcome: new slot, corrected address with a pincode check, landmark, or a switch to prepaid.
  - Repeats the outcome back to the customer to confirm it.
  - Sends one reminder when there is no reply.
  - Ends politely on refusal or abuse.
- **M4 Write-back and timeline:** the TMS gets the re-attempt, the new address or the confirmed return. Each shipment has a timeline showing every event.
- **M5 Ops console:** live list with filters, conversation view, human takeover. Metrics: contacted, resolved, rescued %, time to resolve.
- **M6 Safety:** personal data masked in AI prompts and in logs. No promises of refunds or discounts. "STOP" opts the customer out.

## Good to have

- **G1:** an evaluation harness that measures outcome accuracy on the 300 sample chats, plus the cost in ₹ per rescued shipment.
- **G2:** settings per brand: tone, allowed actions, languages.

## Bonus

- An outbound voice call to customers who don't reply.
- A pincode serviceability check.
- Replies in Tamil or Hindi script.

## Points

| Area | Points | Looked at |
|---|---|---|
| Discovery and scoping | 10 | Realistic scope, measurable metrics |
| TMS integration | 15 | Retries, limits, pagination, idempotency under failure |
| Conversation agent | 20 | Right outcome, languages, edge cases, in hidden chats |
| Write-back | 15 | Correct, idempotent, full timeline |
| Ops console | 15 | Usable, takeover, metrics |
| Safety | 10 | Masking, no false promises, opt-out |
| Engineering | 15 | Deployment, docs, tests |
| Bonus | up to 30 | Any bonus feature working live. The total is capped at 100 |

The project is half of the final score. The other half is a 20-minute AI walkthrough of the code. Its topics:

- A role-play: explaining a wrong reschedule to Dellivery's operations head.
- Our scoping trade-offs.
- What we would measure in week 1 of a real rollout.
- How the code is structured, what broke and how it was fixed.
- Where AI helped, where its work was checked, and where it wasn't used.

The walkthrough allows one attempt, with camera and mic on. The commit history is read too.

## Submission

- [ ] Public GitHub repo, created after 21 Dec 2026, 12 AM
- [ ] No secrets in the repo or its history
- [ ] Live link that works in an incognito window, without us running anything
- [ ] `README.md`: setup, `.env.example`, test logins, feature status, AI usage log
- [ ] `ARCHITECTURE.md`: diagram, data model, trade-offs
- [ ] Grader endpoints kept exact
- [ ] What we built, in 3 lines and at most 600 characters. The AI interview starts from this
- [ ] Links lock on submission, so check them first
