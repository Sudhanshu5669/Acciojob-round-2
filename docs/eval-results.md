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

AI cost was ₹5.16 for 300 chats, excluding WhatsApp fees. This historical run counted address and payment changes as rescues without checking for a booking. The updated harness reports cost per confirmed reattempt on the next run.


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

AI cost was ₹0.87 for 36 chats, excluding WhatsApp fees. The same historical limitation applies here.


Average AI response: 2.0 s over 324 calls.
