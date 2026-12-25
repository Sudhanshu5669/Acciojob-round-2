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
  `alter table shipment_events add column if not exists tenant text not null default ''`,
  `drop index if exists shipment_events_awb`,
  `create index if not exists shipment_events_shipment on shipment_events (tenant, awb, id)`,
  // One row per TMS key we have been given. The key itself is stored encrypted.
  `create table if not exists tms_accounts (
     tenant         text primary key,
     encrypted_key  text not null
   )`,
  `create table if not exists conversations (
     id             uuid primary key,
     tenant         text not null,
     awb            text not null,
     source         text not null check (source in ('feed', 'demo', 'eval')),
     link_token     text not null unique,
     brand          text not null,
     reason_code    text not null,
     language       text not null,
     status         text not null check (status in ('active', 'desk', 'human', 'resolved', 'closed', 'opted_out')),
     outcome        text check (outcome in ('reattempt', 'return')),
     handover       text,
     taken_over_by  text,
     ndr            jsonb not null,
     state          jsonb not null,
     phone_hash     text not null,
     attempted_at   timestamptz not null,
     contacted_at   timestamptz,
     last_message   text,
     last_at        timestamptz not null default now(),
     replied        boolean not null default false,
     due_at         timestamptz,
     reminded_at    timestamptz,
     resolved_at    timestamptz,
     input_tokens   int not null default 0,
     output_tokens  int not null default 0,
     created_at     timestamptz not null default now()
   )`,
  // Polling and the webhook can both report the same failed delivery. Graders may start one twice.
  `create unique index if not exists conversations_shipment on conversations (tenant, awb) where source <> 'eval'`,
  `create index if not exists conversations_recent on conversations (last_at desc)`,
  `create table if not exists messages (
     id               bigint generated always as identity primary key,
     conversation_id  uuid not null references conversations (id),
     sender           text not null check (sender in ('customer', 'agent', 'desk')),
     text             text not null,
     at               timestamptz not null default now()
   )`,
  `create index if not exists messages_conversation on messages (conversation_id, id)`,
  // STOP covers every shipment for a phone number, not just the one they replied about.
  `create table if not exists opted_out_phones (
     phone_hash  text primary key,
     at          timestamptz not null default now()
   )`,
];
