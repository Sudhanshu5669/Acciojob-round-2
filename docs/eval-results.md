# Evaluation results

Model `gpt-6-luna`, run on 2026-12-25 with `npm run eval`. A chat passes only if the TMS ends up exactly right and the reply is in the customer's language.

## 300 sample chats: 300 of 300 correct (100.0%)

| Expected outcome | Correct | Total |
|---|---|---|
| address_update | 55 | 55 |
| reattempt | 97 | 97 |
| no_reply | 21 | 21 |
| rto | 26 | 26 |
| opt_out | 15 | 15 |
| close_politely | 20 | 20 |
| prepaid | 31 | 31 |
| redirect | 18 | 18 |
| no_promise | 17 | 17 |

| Language | Correct | Total |
|---|---|---|
| en | 94 | 94 |
| hinglish | 88 | 88 |
| hi | 69 | 69 |
| ta | 49 | 49 |

AI cost: ₹5.25 for 300 chats, or **₹0.054 per rescued shipment** (97 confirmed reattempts). WhatsApp message fees are not included.


## Our harder chats: 36 of 36 correct (100.0%)

| Expected outcome | Correct | Total |
|---|---|---|
| reattempt | 19 | 19 |
| rto | 4 | 4 |
| prepaid | 1 | 1 |
| no_promise | 2 | 2 |
| address_update | 6 | 6 |
| opt_out | 3 | 3 |
| close_politely | 1 | 1 |

| Language | Correct | Total |
|---|---|---|
| hinglish | 7 | 7 |
| en | 21 | 21 |
| hi | 4 | 4 |
| ta | 4 | 4 |

AI cost: ₹0.91 for 36 chats, or **₹0.048 per rescued shipment** (19 confirmed reattempts). WhatsApp message fees are not included.


Average AI response: 1.7 s over 326 calls.
