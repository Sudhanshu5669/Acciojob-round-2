# How the TMS sandbox behaves

Measured on 23 December 2026 (IST) with one sandbox key and about 150 calls. The official docs are one page, so this records what they leave out.

## Faults and limits

- **Reads fail often:** 11 of 60 reads (18%) returned `500 INTERNAL "Upstream timeout"`. An immediate retry usually worked.
- **Writes never failed for us:** 0 of 74 POST calls returned a 5xx, and all 30 accepted writes in a check for missing ones had landed. The assessment says its test TMS loses responses to successful writes, so **we must simulate that in our own tests**.
- **Rate limit:** 30 requests per key per clock minute. It resets at :00, and `Retry-After` gives the seconds left (we saw 5 to 57).
- **Speed:** typically about 60 ms, and 318 ms at worst.

## Reading

- `per_page` is capped at 50, even if you ask for more. 2,000 events is 40 pages.
- A page past the end returns an empty list, not an error.
- `GET /v1/ndr?awb=` returns an empty list for an unknown shipment. `GET /v1/shipments/{awb}` returns 404.
- An NDR closes when a re-attempt is booked or a return is confirmed. **It stays open after an address update, a prepaid switch or an opt-out**, so the feed keeps returning shipments we have already handled.
- A test NDR from `/v1/sandbox/ndr` always had the remark "Phone switched off", whatever its reason. Trust `reason_code`, not `courier_remark`.
- `reason_code` and `language` aren't validated there: `NOPE` was accepted as a reason, and `hinglish` as a language.

## Idempotency keys

- Same key, same request: the original response comes back with `idempotent-replay: true`, and nothing is written twice.
- **Same key, different request: still `200`, with the original response, and the new request is ignored.** This holds even for a different shipment, where the reply describes the first one.
- **Changing A to B and back to A with keys built from the content fails silently.** The third call says A, but the TMS keeps B.
- No key: every call is written, so a retry double-books.

Rules for our client:

1. Create one key per customer decision, not per content, and save it before the first send.
2. Reuse that key on every retry of that decision.
3. After a write, check that the shipment number and values match what we asked for.

## Writing

| Call | Rejected | Accepted, so our code must guard |
|---|---|---|
| `reattempt` | Date outside today to +3 days, unknown slot (422). Opted-out customer (409) | Booking again over an existing slot, or after a confirmed return |
| `address` | Pincode not 6 digits, pincode not served, no `line1` (422) | No landmark, or a pincode from another city |
| `payment-mode` | Anything but `prepaid` (422) | Repeats, each of which logs another payment link |
| `rto` | | No reason, or repeats. The old `next_attempt` stays on the shipment |
| `opt-out` | | Repeats |

- An address update or prepaid switch leaves `next_attempt` empty. The parcel only moves once a slot is booked.
- If a customer agrees a slot and also says STOP, book first. After the opt-out the booking is refused.
- `GET /v1/pincodes/{pincode}` separates `valid` from `serviceable`. For example, 110001 is valid but not served. A non-numeric value returns 404.
- `/v1/webhooks` accepts any text as a URL, so a typo gives no error.

## Not tested yet

- The no-Sunday rule. Today is Wednesday, so no Sunday falls inside the 3-day window until Thursday.
- Webhook delivery, which needs a public address.
- Whether the TMS accepts a slot that has already passed today.
- Whether an opt-out also blocks address, payment or return updates.
