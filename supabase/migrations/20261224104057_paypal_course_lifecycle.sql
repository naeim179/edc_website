create table public.paypal_course_plans (
  course_id uuid not null references public.courses(id) on delete cascade,
  mode text not null check (mode in ('sandbox','live')),
  price_cents integer not null check (price_cents between 1 and 9999999),
  plan_id text not null check (plan_id ~ '^P-[A-Z0-9]{1,64}$'),
  primary key (course_id, mode, price_cents),
  unique (mode, plan_id)
);
alter table public.paypal_course_plans enable row level security;
revoke all on public.paypal_course_plans from public, anon, authenticated;
grant select, insert on public.paypal_course_plans to service_role;

create table public.paypal_sandbox_registrations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  provider_id text unique check (provider_id ~ '^I-[A-Z0-9]{1,64}$'),
  plan_id text not null check (plan_id ~ '^P-[A-Z0-9]{1,64}$'),
  price_cents integer not null check (price_cents between 1 and 9999999),
  status text not null default 'APPROVAL_PENDING'
    check (status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED','CANCELLED','EXPIRED')),
  paid_at timestamptz,
  paid_until timestamptz,
  created_at timestamptz not null default now()
);
alter table public.paypal_sandbox_registrations enable row level security;
revoke all on public.paypal_sandbox_registrations from public, anon, authenticated;
grant select, insert, update on public.paypal_sandbox_registrations to service_role;
create index paypal_sandbox_registrations_student_course_idx
  on public.paypal_sandbox_registrations(student_id, course_id, created_at desc);

-- A late callback or duplicate webhook cannot extend a paid period twice.
create function public.sync_paypal_sandbox_registration(
  p_id uuid, p_provider_id text, p_status text, p_paid_at timestamptz default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.paypal_sandbox_registrations r set
    provider_id = p_provider_id,
    status = case when r.status in ('CANCELLED','EXPIRED') then r.status else p_status end,
    paid_at = greatest(r.paid_at, p_paid_at),
    paid_until = case when p_paid_at is not null and (r.paid_at is null or p_paid_at > r.paid_at)
      then public.add_calendar_months_clamped(p_paid_at, 1)
      else r.paid_until end
  where r.id = p_id and (r.provider_id is null or r.provider_id = p_provider_id)
    and (p_paid_at is null or p_paid_at between r.created_at - interval '5 minutes' and now() + interval '5 minutes');
  return found;
end;
$$;
revoke all on function public.sync_paypal_sandbox_registration(uuid,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.sync_paypal_sandbox_registration(uuid,text,text,timestamptz) to service_role;

create unique index paypal_sandbox_one_open_registration_idx
  on public.paypal_sandbox_registrations(student_id, course_id)
  where status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED');

-- A configured test price without a manually entered plan selects automatic plan creation.
alter table public.courses drop constraint courses_paypal_sandbox_configuration_check;
alter table public.courses add constraint courses_paypal_sandbox_configuration_check check (
  (paypal_sandbox_plan_id is null and paypal_sandbox_price_cents is null)
  or (paypal_sandbox_price_cents is not null and paypal_sandbox_price_cents between 1 and 9999999
    and (paypal_sandbox_plan_id is null or paypal_sandbox_plan_id ~ '^P-[A-Z0-9]{1,64}$') and not is_free)
);
