-- Stablecoin checkout integration for the website (Supabase Postgres).
--
-- Apply in the Supabase SQL editor or with:
--   psql "$SUPABASE_DB_URL" -f supabase/migrations/0001_checkout.sql
-- The migration is written to be safe to run more than once.
--
-- Access model: row level security is enabled with NO policies, so the anon and
-- authenticated API keys cannot read or write these tables. Only the service role
-- key (used by Vercel Functions server-side) can access them.

create table if not exists public.checkout_orders (
  id uuid primary key,
  user_id uuid not null,
  plan text not null check (plan in ('monthly', 'quarterly')),
  price_units bigint not null check (price_units > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  checkout_url text,
  amount_units bigint,
  amount text,
  network text,
  token text,
  tx_hash text,
  last_error text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists checkout_orders_user_created_idx
  on public.checkout_orders (user_id, created_at desc);

create table if not exists public.checkout_webhook_events (
  event_id text primary key,
  event_type text not null,
  status text not null default 'received' check (status in ('received', 'processed', 'failed')),
  attempts integer not null default 1,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists public.checkout_entitlements (
  user_id uuid primary key,
  plan text not null,
  active_until timestamptz not null,
  last_order_id uuid not null references public.checkout_orders (id),
  updated_at timestamptz not null default now()
);

alter table public.checkout_orders enable row level security;
alter table public.checkout_webhook_events enable row level security;
alter table public.checkout_entitlements enable row level security;

-- Atomically releases a paid order and grants subscription time.
--
--   * Only a 'pending' order whose stored price matches p_price_units is released.
--   * Replaying the same event for an already-paid order returns ok=true with
--     released=false and does not grant time again.
--   * Subscription time stacks: the new period starts from max(active_until, now()).
create or replace function public.release_checkout_order(
  p_order_id uuid,
  p_price_units bigint,
  p_amount_units bigint,
  p_amount text,
  p_network text,
  p_token text,
  p_tx_hash text,
  p_paid_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.checkout_orders%rowtype;
  v_days integer;
  v_until timestamptz;
begin
  select * into v_order from public.checkout_orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_order');
  end if;
  if v_order.status = 'paid' then
    return jsonb_build_object('ok', true, 'released', false, 'reason', 'already_paid');
  end if;
  if v_order.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'order_not_pending', 'status', v_order.status);
  end if;
  if v_order.price_units <> p_price_units then
    return jsonb_build_object('ok', false, 'reason', 'price_mismatch');
  end if;

  v_days := case v_order.plan when 'monthly' then 30 when 'quarterly' then 90 else null end;
  if v_days is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown_plan');
  end if;

  update public.checkout_orders
     set status = 'paid',
         paid_at = coalesce(p_paid_at, now()),
         amount_units = p_amount_units,
         amount = p_amount,
         network = p_network,
         token = p_token,
         tx_hash = p_tx_hash,
         last_error = null,
         updated_at = now()
   where id = p_order_id;

  insert into public.checkout_entitlements (user_id, plan, active_until, last_order_id, updated_at)
  values (v_order.user_id, v_order.plan, now() + make_interval(days => v_days), p_order_id, now())
  on conflict (user_id) do update
    set active_until = greatest(public.checkout_entitlements.active_until, now()) + make_interval(days => v_days),
        plan = excluded.plan,
        last_order_id = excluded.last_order_id,
        updated_at = now()
  returning active_until into v_until;

  return jsonb_build_object('ok', true, 'released', true, 'active_until', v_until);
end;
$$;

revoke all on function public.release_checkout_order(uuid, bigint, bigint, text, text, text, text, timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.release_checkout_order(uuid, bigint, bigint, text, text, text, text, timestamptz) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.release_checkout_order(uuid, bigint, bigint, text, text, text, text, timestamptz) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.release_checkout_order(uuid, bigint, bigint, text, text, text, text, timestamptz) to service_role';
  end if;
end
$$;
