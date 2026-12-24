/** Run in order at every start, so each statement must be safe to repeat. */
export const schema = [
  // One row per customer decision. The id is also the TMS idempotency key, and the row
  // is saved before anything is sent, so a crash can't lose the key.
  `create table if not exists tms_writes (
     id          uuid primary key,
     seq         bigint generated always as identity,
     tenant      text not null,
     awb         text not null,
     kind        text not null,
     payload     jsonb not null,
     status      text not null default 'pending'
                 check (status in ('pending', 'confirmed', 'rejected', 'mismatch', 'superseded')),
     error_code  text,
     created_at  timestamptz not null default now(),
     settled_at  timestamptz
   )`,
  `create index if not exists tms_writes_pending on tms_writes (tenant, awb, seq) where status = 'pending'`,
  // The per-shipment timeline shown in the ops console.
  `create table if not exists shipment_events (
     id      bigint generated always as identity primary key,
     awb     text not null,
     type    text not null,
     detail  jsonb not null default '{}',
     at      timestamptz not null default now()
   )`,
  `create index if not exists shipment_events_awb on shipment_events (awb, id)`,
];
