create table private.cliq_settlements (
  order_id uuid primary key references public.orders(id) on delete cascade,
  receiver_id text not null check (length(receiver_id) between 1 and 128),
  bank_reference text not null check (length(bank_reference) between 1 and 128),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  reviewed_by uuid not null,
  reviewed_at timestamptz not null default now(),
  unique (receiver_id, bank_reference)
);

create table private.payment_reversals (
  provider text not null check (provider in ('paytabs', 'cliq')),
  provider_event_id text not null check (length(provider_event_id) between 1 and 256),
  order_id uuid not null references public.orders(id) on delete cascade,
  original_transaction_ref text not null,
  event_kind text not null check (event_kind in ('refund', 'dispute')),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  verified_at timestamptz not null default now(),
  primary key (provider, provider_event_id)
);
create index payment_reversals_order_idx on private.payment_reversals(order_id);

alter table private.cliq_settlements enable row level security;
alter table private.payment_reversals enable row level security;
revoke all on table private.cliq_settlements, private.payment_reversals
  from public, anon, authenticated, service_role;

-- Reuse H1's locked booking/coupon checks from the settlement transaction.
-- The earlier one-argument RPC can no longer be called from the API.
alter function public.fulfill_verified_cliq_order(uuid) set schema private;
revoke all on function private.fulfill_verified_cliq_order(uuid)
  from public, anon, authenticated, service_role;

create function public.fulfill_verified_cliq_order(
  p_order_id uuid, p_receiver_id text, p_bank_reference text,
  p_amount numeric, p_currency text, p_reviewed_by uuid
)
returns table (
  fulfilled_course_id uuid,
  subscription_expires_at timestamptz,
  subscription_auto_renew boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_receiver text := upper(regexp_replace(btrim(p_receiver_id), '[[:space:]]+', '', 'g'));
  v_reference text := upper(regexp_replace(btrim(p_bank_reference), '[[:space:]]+', '', 'g'));
  v_currency text := upper(btrim(p_currency));
begin
  if v_receiver is null or length(v_receiver) not between 1 and 128
    or v_receiver ~ '[[:cntrl:]]'
    or v_reference is null or length(v_reference) not between 1 and 128
    or v_reference ~ '[[:cntrl:]]'
    or p_amount is null or p_amount not between 0.01 and 9999999999.99
    or p_amount <> round(p_amount, 2) or v_currency is null or v_currency !~ '^[A-Z]{3}$' then
    raise exception 'CLIQ_INVALID_SETTLEMENT';
  end if;

  if not exists (select 1 from public.profiles
    where id = p_reviewed_by and role = 'admin' and is_super_admin) then
    raise insufficient_privilege;
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.payment_method is distinct from 'cliq'
    or v_order.source is distinct from 'manual'
    or nullif(v_order.payment_proof, '') is null then
    raise exception 'CLIQ_ORDER_NOT_ELIGIBLE';
  end if;
  if v_order.amount is distinct from p_amount or upper(v_order.currency) is distinct from v_currency then
    raise exception 'CLIQ_SETTLEMENT_MISMATCH';
  end if;

  if v_order.status = 'paid' then
    if not exists (select 1 from private.cliq_settlements s
      where s.order_id = v_order.id and s.receiver_id = v_receiver and s.bank_reference = v_reference
        and s.amount = p_amount and s.currency = v_currency) then
      raise exception 'CLIQ_SETTLEMENT_CONFLICT';
    end if;
  else
    insert into private.cliq_settlements(order_id, receiver_id, bank_reference, amount, currency, reviewed_by)
    values(v_order.id, v_receiver, v_reference, p_amount, v_currency, p_reviewed_by)
    on conflict (receiver_id, bank_reference) do nothing;
    if not found then raise exception 'CLIQ_BANK_REFERENCE_ALREADY_USED'; end if;
  end if;

  return query select * from private.fulfill_verified_cliq_order(v_order.id);
end;
$$;
revoke all on function public.fulfill_verified_cliq_order(uuid,text,text,numeric,text,uuid)
  from public, anon, authenticated;
grant execute on function public.fulfill_verified_cliq_order(uuid,text,text,numeric,text,uuid) to service_role;

-- Replay the paid portion of the current subscription period, keeping independent
-- grants (such as staff extensions) in the difference from the stored expiry.
create function private.remaining_paid_expiry(p_student uuid, p_course uuid, p_start timestamptz)
returns timestamptz language plpgsql stable set search_path = '' as $$
declare
  v_expiry timestamptz;
  v_payment record;
begin
  for v_payment in
    select o.fulfilled_at, o.subscription_months
    from public.orders o
    where o.user_id = p_student and o.course_id = p_course and o.status = 'paid'
      and o.fulfilled_at >= p_start and o.subscription_months in (1, 3)
      and not exists (
        select 1 from private.payment_reversals r
        where r.order_id = o.id
        group by r.order_id
        having bool_or(r.event_kind = 'dispute')
          or sum(r.amount) filter (where r.event_kind = 'refund') >= o.amount
      )
    order by o.fulfilled_at, o.id
  loop
    v_expiry := public.add_calendar_months_clamped(
      greatest(v_expiry, v_payment.fulfilled_at), v_payment.subscription_months
    );
  end loop;
  return v_expiry;
end;
$$;
revoke all on function private.remaining_paid_expiry(uuid,uuid,timestamptz)
  from public, anon, authenticated, service_role;

create function public.record_verified_paytabs_reversal(
  p_event_id text, p_original_ref text, p_cart_id uuid, p_kind text, p_amount numeric, p_currency text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_event private.payment_reversals%rowtype;
  v_subscription public.subscriptions%rowtype;
  v_currency text := upper(btrim(p_currency));
  v_previous_expiry timestamptz;
  v_remaining_expiry timestamptz;
  v_expiry timestamptz;
begin
  if p_event_id is null or length(btrim(p_event_id)) not between 1 and 256
    or p_original_ref is null or length(btrim(p_original_ref)) not between 1 and 256
    or p_event_id = p_original_ref or p_kind is null or p_kind not in ('refund','dispute')
    or p_amount is null or p_amount not between 0.01 and 9999999999.99
    or p_amount <> round(p_amount, 2)
    or v_currency is null or v_currency !~ '^[A-Z]{3}$' then
    raise exception 'PAYTABS_REVERSAL_INVALID';
  end if;

  select o.* into v_order
  from public.orders o
  left join public.paytabs_payment_attempts a on a.id = p_cart_id and a.order_id = o.id
  where o.paytabs_tran_ref = p_original_ref and o.payment_method = 'paytabs'
    and (a.id is not null or o.id = p_cart_id)
    and o.status = 'paid' and o.fulfilled_at is not null
  for update of o;
  if not found then raise exception 'PAYTABS_REVERSAL_ORIGINAL_UNAVAILABLE'; end if;

  -- Match the course → subscription lock order of purchase fulfillment and staff extensions.
  perform 1 from public.courses where id = v_order.course_id for update;
  select * into v_subscription from public.subscriptions
  where student_id = v_order.user_id and course_id = v_order.course_id for update;

  select * into v_event from private.payment_reversals
  where provider = 'paytabs' and provider_event_id = p_event_id;
  if found then
    if (v_event.order_id, v_event.original_transaction_ref, v_event.event_kind, v_event.amount, v_event.currency)
      is distinct from (v_order.id, p_original_ref, p_kind, p_amount, v_currency) then
      raise exception 'PAYTABS_REVERSAL_EVENT_CONFLICT';
    end if;
    return false;
  end if;

  if v_currency is distinct from upper(v_order.currency) or p_amount > v_order.amount
    or (p_kind = 'refund' and p_amount + coalesce((
      select sum(r.amount) from private.payment_reversals r
      where r.order_id = v_order.id and r.event_kind = 'refund'
    ), 0) > v_order.amount) then
    raise exception 'PAYTABS_REVERSAL_AMOUNT_MISMATCH';
  end if;

  if v_subscription.status = 'active' and v_subscription.expires_at is not null
    and v_order.fulfilled_at >= v_subscription.starts_at then
    v_previous_expiry := private.remaining_paid_expiry(v_order.user_id, v_order.course_id, v_subscription.starts_at);
  end if;

  insert into private.payment_reversals(provider, provider_event_id, order_id, original_transaction_ref, event_kind, amount, currency)
  values('paytabs', p_event_id, v_order.id, p_original_ref, p_kind, p_amount, v_currency);

  -- Preserve historical entitlements and unlimited/free access. Partial refunds
  -- leave the paid term intact until the refunded total reaches the order amount.
  if v_previous_expiry is not null then
    v_remaining_expiry := private.remaining_paid_expiry(v_order.user_id, v_order.course_id, v_subscription.starts_at);
    v_expiry := v_subscription.expires_at - greatest(interval '0', v_previous_expiry - coalesce(v_remaining_expiry, v_subscription.starts_at));
  else
    v_expiry := v_subscription.expires_at;
  end if;

  if v_subscription.id is not null
    and (v_order.fulfilled_at >= v_subscription.starts_at or exists (
      select 1 from public.subscription_payment_tokens
      where subscription_id = v_subscription.id and token_tran_ref = p_original_ref
    )) then
    update public.subscriptions
    set expires_at = v_expiry,
        status = case when status = 'active' and v_expiry <= now() then 'expired' else status end,
        auto_renew = false,
        renewal_claim_id = null,
        renewal_cancel_version = renewal_cancel_version + 1,
        updated_at = now()
    where id = v_subscription.id;
    delete from public.subscription_payment_tokens where subscription_id = v_subscription.id;
  end if;

  return true;
end;
$$;
revoke all on function public.record_verified_paytabs_reversal(text,text,uuid,text,numeric,text)
  from public, anon, authenticated;
grant execute on function public.record_verified_paytabs_reversal(text,text,uuid,text,numeric,text) to service_role;
