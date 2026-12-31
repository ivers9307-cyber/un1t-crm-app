-- 946 MIACARD.1 — the overdue payments Mia is watching for a member who said
-- "I've updated my card".
--
-- watch_my_payment (src/lib/agent/payment-watch.js) writes one row per
-- conversation. The payment-watch arm of the */15 agent-followups cron
-- (payment-watch-runner.js) settles it: 'paid' once Glofox marks every invoice
-- PAID and the member was told, 'handed_off' when it fails, is still unpaid at
-- deadline_at or cannot be judged, 'closed' when staff already have the thread.
-- 'settling' is a claim: one tick owns the send.
--
-- location_id is the Glofox studio the payment belongs to, which can differ
-- from the conversation's own studio.
--
-- Service-role only: no client privilege and no policy (RLS on). Additive;
-- apply BEFORE the code deploys.

create table if not exists public.mia_payment_watches (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  glofox_member_id text not null,
  invoice_ids text[] not null check (cardinality(invoice_ids) > 0),
  status text not null default 'watching' check (status in ('watching', 'settling', 'paid', 'handed_off', 'closed')),
  outcome text,
  created_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  claimed_at timestamptz,
  settled_at timestamptz
);

create unique index if not exists uq_mia_payment_watches_live
  on public.mia_payment_watches (conversation_id) where status in ('watching', 'settling');
create index if not exists idx_mia_payment_watches_live_created
  on public.mia_payment_watches (created_at) where status in ('watching', 'settling');
create index if not exists idx_mia_payment_watches_contact on public.mia_payment_watches (contact_id);
create index if not exists idx_mia_payment_watches_location on public.mia_payment_watches (location_id);

alter table public.mia_payment_watches enable row level security;
revoke all on public.mia_payment_watches from anon, authenticated;

comment on table public.mia_payment_watches is 'MIACARD.1: overdue Glofox payments Mia is watching after a member said they updated their card. Service role only; written by src/lib/agent/payment-watch.js, settled by payment-watch-runner.js.';
