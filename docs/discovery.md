# Dellivery NDR rescue pilot

Updated 26 December 2026 · [Client brief](../client_brief.md) · [Kick-off call](../kickoff_transcript.md) · [TMS tests](tms-notes.md)

## Why customers miss a second chance

About 18% of cash-on-delivery orders fail on the first attempt. The courier records a non-delivery report (NDR) in the transport management system (TMS). Fatima’s 40-person desk calls customers from a spreadsheet and enters agreed changes by hand. They reach just 35%, often after the courier has marked the parcel for return. Each return to origin (RTO) costs the brand ₹150–₹200.

Of 2,000 NDRs, 38% involved unreachable customers and 23% involved address issues. **Contact customers early and let them fix routine problems in chat.** Since 31% lack a preferred language, adapt to the customer’s reply.

## What each user needs

- **Customers** need a clear explanation, a choice of fixes in their language and an easy way to stop messages.
- **Fatima’s desk** needs a filterable queue, a shipment timeline and the ability to take over any chat.
- **Ritu, head of operations,** needs to know how many parcels arrive and what each rescue costs.
- **Karan’s TMS team** needs predictable traffic and protection against duplicate bookings.

## Four-week pilot

| Measure | Target | Calculation |
|---|---|---|
| RTO rate | From 31% to below 24% | Returns ÷ pilot NDR shipments |
| Re-attempt success | Above 70% | Delivered ÷ re-attempts booked |
| First contact | Within 30 minutes | Failure to first message |
| Median resolution time | Under 2 hours | Failure to confirmed booking or return |
| Cost per rescue | Under ₹10 | AI and messaging spend ÷ rescues |

Confirm with Ritu whether the 31% baseline uses failed shipments or all cash-on-delivery orders. Use the same denominator for both groups.

**The sandbox has no final delivery status.** The console counts a confirmed re-attempt as a rescue once pending writes settle. The evaluation reports AI cost per booking. Use actual deliveries and include messaging fees when assessing the pilot.

In week one, keep 20% of cases on the phone process for comparison. Track timely contact, replies by language and opt-outs. Review 50 chats daily for wrong updates. Check all records for duplicate bookings and messages after STOP. Both must stay at zero.

## What the pilot covers

Polling picks up failed deliveries even when a webhook is missed. The web chat supports English, Hindi, Hinglish and Tamil. The agent explains the failure, reads back the proposed change and asks for confirmation before updating the TMS.

Customers can book a slot, correct an address, switch to prepaid or confirm a return. An address or payment change alone leaves the slot open, so the agent asks for one. The TMS sends payment links. By default, one hour of silence triggers a single reminder. Another hour of silence sends the case to the desk.

The pilot excludes outbound voice calls, production WhatsApp messaging, payment collection, refunds, general support and courier app changes.

## Risks and safeguards

- **Lost responses.** Save one idempotency key per decision and reuse it on retries. Check the shipment in the first successful response. If the TMS replays a saved response, fetch the current shipment to verify it. Give each new decision a fresh key.
- **Traffic spikes.** Prioritize customer updates over polling within the 30-request-per-minute limit.
- **Invalid changes.** Collect the house number, landmark and pincode. Check serviceability before saving. Allow remaining slots today through three days ahead, excluding Sundays.
- **Privacy and promises.** Mask personal details before AI calls and keep them out of logs. The model interprets messages. Code selects actions and scripted replies, so brands control what the agent offers.
- **Anger and consent.** Handle a delivery request even if the customer is angry. Close politely when abuse is the only message. An opt-out stops further messages and triggers a TMS update. For live feed shipments, it also suppresses other chats for that phone number.

Before rollout, confirm the reminder timing with Ritu and ask Karan whether couriers still see an old slot after a confirmed return.
