# Discovery note: NDR rescue pilot for Dellivery

23 December 2026. Sources: client brief, kick-off call, 2,000 NDR events, 300 sample conversations, and live tests of the TMS sandbox ([details](tms-notes.md)).

## Problem

About 18% of cash-on-delivery shipments fail on the first attempt (an NDR, or non-delivery report). Each one that turns into a return (RTO) costs the brand ₹150 to ₹200, and brands are leaving over it. The desk reaches about 35% of these customers, usually after the courier has already marked the parcel for return. **The main problem is speed and reach, so the pilot has to contact customers early and fix the simple cases without a person.**

## Users

| User | What they need |
|---|---|
| Customer | A short chat in their own language, a quick fix, and a way to make it stop |
| NDR desk (Fatima, 40 people) | See every chat, take over any of them, and get only the cases that need a person |
| Ops head (Ritu) | Shipments rescued, and the cost of each one |
| TMS engineer (Karan) | No double bookings, and traffic within the rate limit |
| Brands and legal | No promises of money off, no personal data in AI logs, STOP respected |

## Today's process

1. The courier marks a failed attempt in the TMS with a reason.
2. The desk works through a spreadsheet and phones customers one by one.
3. If they reach someone, they agree a fix and update the TMS by hand. If not, the parcel usually goes back.

What fails, from the 2,000 events: customer not reachable 38%, address issue 23%, later delivery requested 13.5%, refused 13%, cash not ready 12%. Half (51%) are already on their second attempt. 31% have no preferred language on file, so the agent must work it out from the reply.

## Success metrics

| Metric | Today | Target | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% in 4 weeks | TMS final status |
| Re-attempt success | not given | above 70% | Delivered ÷ re-attempts booked |
| Time to first message | hours (estimate) | within 30 minutes | Failed attempt to first message |
| Median time to resolve | not given | under 2 hours | Failed attempt to confirmed TMS update |
| Cost per rescued shipment | not given | under ₹10 | AI and message cost ÷ rescued |
| Double bookings, messages after STOP | one known double booking | zero | Daily check of the TMS against our log |

**The sandbox never reports a delivery**, so the first two can't be proven in this build. The console counts a shipment as *rescued* when the customer confirmed and the re-attempt is visible in the TMS. In a real rollout, count only delivered parcels.

**Week 1 of a real rollout:** keep about 20% of NDRs on the current phone process for comparison. Track share contacted within 30 minutes, reply rate by language, opt-out rate, and wrong updates found by reading 50 chats a day.

## Scope

**In:**
- NDR intake by polling, with the webhook as a faster extra because it drops events.
- Chat in English, Hindi, Hinglish and Tamil on a WhatsApp-style web page.
- Four fixes: new slot, corrected address, switch to prepaid, confirmed return.
- One reminder, then handover to the desk.
- Ops console with filters, takeover, a timeline per shipment, and metrics.

**Out:**
- Real WhatsApp numbers, which need business approval.
- Taking payments: the TMS sends the link.
- Refunds, complaints, general support, and changes to the courier app.
- Outbound voice calls, unless everything above is finished.

**Main trade-off:** the AI only interprets what the customer wrote. Our code decides the action, and replies use pre-written text. The chat is less free-flowing, but it cannot invent a discount or book a slot nobody agreed to.

## Risks

| Risk | What we do |
|---|---|
| A TMS write succeeds but the response is lost, and a retry books the courier twice | One key per customer decision, saved before sending and reused on every retry, then read back to confirm |
| Customer changes their mind and back again. In our test, a reused key returned "success" while the TMS kept the wrong slot | Every new decision gets a new key, even if the slot is the same as before |
| 30 requests a minute. Loading 2,000 events takes at least 40 | Customer updates go first, background polling uses what is left |
| Corrected addresses must be collected but cannot go to outside AI | Our code extracts and masks phone, name and address before any AI call |
| "Stop wasting my time" is anger, "stop bhejna band karo" is an opt-out | Judge the meaning, not the keyword. If unclear, stop messaging and pass to the desk |
| Customer gives an unserved pincode, or a Sunday | Check the pincode before writing, and offer the nearest valid date |
| Only 130 of the 300 sample chats have distinct customer messages | Write our own harder test chats as well |

## Questions for Dellivery

1. **Ritu:** is 31% a share of failed deliveries or of all COD orders? It is higher than the 18% that fail, so we assume failed deliveries.
2. **Ritu:** updating an address or switching to prepaid does not book a re-attempt. We assume the agent should also ask for a slot.
3. **Ritu:** how long before the reminder? We assume 1 hour, then the desk gets it an hour later.
4. **Karan:** after a return is confirmed, the TMS still shows the old booked slot. Will the courier still see it?
5. **Legal:** the TMS opts out one shipment. We assume STOP covers every shipment for that phone number.
