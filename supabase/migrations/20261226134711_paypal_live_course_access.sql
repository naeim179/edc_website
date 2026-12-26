create table public.paypal_live_agreements (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete restrict,
  course_id uuid not null references public.courses(id) on delete restrict,
  booking_id uuid references public.private_course_bookings(id) on delete restrict,
  plan_id text not null check (plan_id ~ '^P-[A-Z0-9]{1,64}$'),
  price_cents integer not null check (price_cents between 1 and 9999999),
  provider_id text unique check (provider_id ~ '^I-[A-Z0-9]{1,64}$'),
  status text not null default 'APPROVAL_PENDING'
    check (status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED','CANCELLED','EXPIRED')),
  last_paid_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index paypal_live_one_open_agreement_idx on public.paypal_live_agreements(student_id,course_id)
where status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED');

create table public.paypal_live_sales (
  provider_sale_id text primary key check (provider_sale_id ~ '^[A-Z0-9-]{1,128}$'),
  agreement_id uuid not null references public.paypal_live_agreements(id) on delete restrict,
  amount_cents integer not null check (amount_cents > 0),
  paid_at timestamptz not null,
  order_id uuid unique references public.orders(id) on delete restrict,
  review_reason text
);
alter table public.paypal_live_agreements enable row level security;
alter table public.paypal_live_sales enable row level security;
revoke all on public.paypal_live_agreements, public.paypal_live_sales from public, anon, authenticated, service_role;
grant select on public.paypal_live_agreements, public.paypal_live_sales to service_role;

create function private.paypal_course_payment_lock(p_student uuid,p_course uuid)
returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(p_student::text || ':' || p_course::text, 60372));
$$;
revoke all on function private.paypal_course_payment_lock(uuid,uuid) from public,anon,authenticated;

create function private.guard_other_orders_during_paypal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_method <> 'paypal' and new.status = 'pending' then
    perform private.paypal_course_payment_lock(new.user_id,new.course_id);
    if exists (select 1 from public.paypal_live_agreements a where a.student_id=new.user_id and a.course_id=new.course_id
      and a.status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED')) then
      raise exception 'PAYPAL_SUBSCRIPTION_ALREADY_OPEN';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_other_orders_during_paypal before insert on public.orders
for each row execute function private.guard_other_orders_during_paypal();

create function private.guard_enrollment_removal_during_paypal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.paypal_course_payment_lock(old.student_id,old.course_id);
  if exists (select 1 from public.paypal_live_agreements a where a.student_id=old.student_id and a.course_id=old.course_id
    and a.status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED')) then
    raise exception 'PAYPAL_CANCEL_RENEWAL_BEFORE_REMOVAL';
  end if;
  return old;
end;
$$;
create trigger guard_enrollment_removal_during_paypal before delete on public.enrollments
for each row execute function private.guard_enrollment_removal_during_paypal();

create function public.begin_paypal_live_agreement(
  p_student uuid,p_course uuid,p_plan text,p_cents integer,p_booking uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_course public.courses%rowtype;
begin
  perform private.paypal_course_payment_lock(p_student,p_course);
  select id into v_id from public.paypal_live_agreements where student_id=p_student and course_id=p_course
    and status in ('APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED');
  if found then return v_id; end if;

  select * into v_course from public.courses where id=p_course;
  if not found or not v_course.is_published or v_course.is_free or v_course.currency <> 'USD'
    or not exists(select 1 from public.profiles where id=p_student and role='student') then
    raise exception 'PAYPAL_COURSE_NOT_ELIGIBLE';
  end if;
  if not exists(select 1 from public.enrollments where student_id=p_student and course_id=p_course) then
    if not v_course.registration_open then raise exception 'PAYPAL_REGISTRATION_CLOSED'; end if;
    if v_course.course_type='private' and not exists (
      select 1 from public.private_course_bookings b where b.id=p_booking and b.student_id=p_student and b.course_id=p_course
        and b.status='pending_payment' and b.hold_expires_at>now()
        and 2=(select count(*) from public.private_booking_slots where booking_id=b.id)
    ) then raise exception 'PAYPAL_PRIVATE_BOOKING_REQUIRED'; end if;
  elsif v_course.course_type='private' and not exists (
    select 1 from public.private_course_bookings where student_id=p_student and course_id=p_course and status='confirmed'
  ) and p_booking is null then
    raise exception 'PAYPAL_PRIVATE_BOOKING_REQUIRED';
  end if;
  if v_course.course_type='group' and p_booking is not null then raise exception 'PAYPAL_BOOKING_NOT_EXPECTED'; end if;
  if exists(select 1 from public.orders where user_id=p_student and course_id=p_course and status='pending')
    or exists(select 1 from public.orders o join public.paytabs_payment_attempts a on a.order_id=o.id
      where o.user_id=p_student and o.course_id=p_course and a.status in ('created','initiated','uncertain','requires_review')) then
    raise exception 'PAYPAL_OTHER_PAYMENT_PENDING';
  end if;
  if exists(select 1 from public.subscriptions where student_id=p_student and course_id=p_course and status='active'
    and (auto_renew or expires_at is null or expires_at>now())) then
    raise exception 'PAYPAL_EXISTING_PAID_PERIOD';
  end if;
  if not exists(select 1 from public.paypal_course_plans
    where course_id=p_course and mode='live' and price_cents=p_cents and plan_id=p_plan) then
    raise exception 'PAYPAL_PLAN_NOT_CONFIGURED';
  end if;
  insert into public.paypal_live_agreements(student_id,course_id,booking_id,plan_id,price_cents)
  values(p_student,p_course,p_booking,p_plan,p_cents) returning id into v_id;
  return v_id;
end;
$$;

create function public.sync_paypal_live_agreement(p_id uuid,p_provider_id text,p_status text,p_failed_at timestamptz default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.paypal_live_agreements a set provider_id=p_provider_id,
    status=case when a.status in ('CANCELLED','EXPIRED') then a.status else p_status end,
    failed_at=greatest(a.failed_at,p_failed_at)
  where a.id=p_id and (a.provider_id is null or a.provider_id=p_provider_id)
    and (p_failed_at is null or p_failed_at between a.created_at - interval '5 minutes' and now() + interval '5 minutes');
  return found;
end;
$$;

create function public.settle_verified_paypal_live_sale(
  p_agreement uuid,p_provider_id text,p_sale_id text,p_cents integer,p_paid_at timestamptz
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  a public.paypal_live_agreements%rowtype;
  c public.courses%rowtype;
  s public.paypal_live_sales%rowtype;
  v_order uuid;
  v_expiry timestamptz;
begin
  select * into a from public.paypal_live_agreements where id=p_agreement;
  if not found then raise exception 'PAYPAL_AGREEMENT_NOT_FOUND'; end if;
  perform private.paypal_course_payment_lock(a.student_id,a.course_id);
  select * into a from public.paypal_live_agreements where id=p_agreement for update;
  if a.provider_id is distinct from p_provider_id or p_cents is null or p_cents<=0 or
      p_paid_at is null or p_paid_at not between a.created_at - interval '5 minutes' and now() + interval '5 minutes' then
    raise exception 'PAYPAL_SALE_MISMATCH';
  end if;
  insert into public.paypal_live_sales(provider_sale_id,agreement_id,amount_cents,paid_at)
  values(p_sale_id,a.id,p_cents,p_paid_at) on conflict do nothing;
  if not found then
    select * into s from public.paypal_live_sales where provider_sale_id=p_sale_id;
    if (s.agreement_id,s.amount_cents,s.paid_at) is distinct from (a.id,p_cents,p_paid_at) then
      raise exception 'PAYPAL_SALE_CONFLICT';
    end if;
    return case when s.order_id is not null then 'paid' else 'review' end;
  end if;
  if p_cents <> a.price_cents then
    update public.paypal_live_sales set review_reason='amount_mismatch' where provider_sale_id=p_sale_id;
    return 'review';
  end if;

  v_expiry:=public.add_calendar_months_clamped(p_paid_at,1);
  begin
    select * into c from public.courses where id=a.course_id for update;
    if not found or c.is_free or not c.is_published then raise exception 'PAYPAL_COURSE_UNAVAILABLE'; end if;
    if a.last_paid_at is not null and not exists(select 1 from public.enrollments
      where student_id=a.student_id and course_id=a.course_id) then
      raise exception 'PAYPAL_ENROLLMENT_WAS_REMOVED';
    end if;
    if c.course_type='private' and not exists (
      select 1 from public.private_course_bookings b where b.course_id=a.course_id and b.student_id=a.student_id and b.status='confirmed'
    ) then
      update public.private_course_bookings b set status='confirmed',confirmed_at=now(),hold_expires_at=null
      where b.id=a.booking_id and b.student_id=a.student_id and b.course_id=a.course_id
        and b.status='pending_payment' and b.hold_expires_at>now()
        and 2=(select count(*) from public.private_booking_slots where booking_id=b.id);
      if not found then raise exception 'PAYPAL_BOOKING_NO_LONGER_VALID'; end if;
    end if;
    -- Keep the same enrollment rows and paid-access policies used by the other payment providers.
    insert into public.enrollments(student_id,course_id) values(a.student_id,a.course_id) on conflict do nothing;
    insert into public.subscriptions(student_id,course_id,duration_months,amount,currency,status,starts_at,expires_at,auto_renew,last_payment_at,last_payment_tran_ref)
    values(a.student_id,a.course_id,1,p_cents/100.0,'USD','active',p_paid_at,v_expiry,false,p_paid_at,p_sale_id)
    on conflict(student_id,course_id) do update set
      status='active',
      starts_at=case when public.subscriptions.status='active' and public.subscriptions.expires_at>p_paid_at
        then public.subscriptions.starts_at else p_paid_at end,
      expires_at=greatest(public.subscriptions.expires_at,excluded.expires_at),
      duration_months=1,amount=excluded.amount,currency='USD',auto_renew=false,
      last_payment_at=greatest(public.subscriptions.last_payment_at,p_paid_at),
      last_payment_tran_ref=case when public.subscriptions.last_payment_at>p_paid_at
        then public.subscriptions.last_payment_tran_ref else p_sale_id end,updated_at=now();
    insert into public.orders(user_id,course_id,amount,currency,status,source,payment_method,payment_reference,
      subscription_months,auto_renew_requested,fulfilled_at)
    values(a.student_id,a.course_id,p_cents/100.0,'USD','paid','manual','paypal',p_sale_id,1,false,p_paid_at)
    returning id into v_order;
    update public.paypal_live_sales set order_id=v_order where provider_sale_id=p_sale_id;
    update public.paypal_live_agreements set last_paid_at=greatest(last_paid_at,p_paid_at) where id=a.id;
    return 'paid';
  exception when check_violation or raise_exception then
    update public.paypal_live_sales set review_reason=left(sqlerrm,160) where provider_sale_id=p_sale_id;
    return 'review';
  end;
end;
$$;

revoke all on function public.begin_paypal_live_agreement(uuid,uuid,text,integer,uuid),
  public.sync_paypal_live_agreement(uuid,text,text,timestamptz),
  public.settle_verified_paypal_live_sale(uuid,text,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.begin_paypal_live_agreement(uuid,uuid,text,integer,uuid),
  public.sync_paypal_live_agreement(uuid,text,text,timestamptz),
  public.settle_verified_paypal_live_sale(uuid,text,text,integer,timestamptz) to service_role;

create function public.student_chat_has_current_course(p_teacher uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.course_instructors i
    join public.enrollments e on e.course_id=i.course_id and e.student_id=(select auth.uid())
    where i.teacher_id=p_teacher
      and private.student_can_work_on_course(e.student_id,e.course_id,statement_timestamp())
  );
$$;
revoke all on function public.student_chat_has_current_course(uuid) from public,anon;
grant execute on function public.student_chat_has_current_course(uuid) to authenticated;

-- A conversation can span multiple courses with the same teacher.
-- Hide it from the student only when none of those courses is accessible.
create policy chat_student_course_access on public.conversations as restrictive
for select to authenticated
using (student_id <> (select auth.uid()) or public.student_chat_has_current_course(teacher_id));

create or replace function public.start_conversation_for_student(
  p_student_id uuid,p_course_id uuid,p_teacher_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not private.student_can_work_on_course(p_student_id,p_course_id,clock_timestamp()) then
    raise insufficient_privilege using message='CHAT_ACTIVE_COURSE_REQUIRED';
  end if;
  if not exists (
    select 1 from public.course_instructors i join public.profiles p on p.id=i.teacher_id
    where i.teacher_id=p_teacher_id and i.course_id=p_course_id and p.role='teacher'
  ) then raise insufficient_privilege using message='COURSE_TEACHER_REQUIRED'; end if;
  insert into public.conversations(student_id,teacher_id) values(p_student_id,p_teacher_id)
  on conflict(student_id,teacher_id) do update set student_id=excluded.student_id returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.mark_conversation_read(
  p_conversation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  -- Validate membership and role BEFORE modifying any messages.
  if v_uid is null or not exists (
    select 1
    from public.conversations c
    join public.profiles p
      on p.id = v_uid
    where c.id = p_conversation_id
      and (
        (c.student_id = v_uid and public.student_chat_has_current_course(c.teacher_id))
        or c.teacher_id = v_uid
      )
      and p.role in ('student', 'teacher')
  ) then
    raise exception 'NOT_CONVERSATION_PARTICIPANT'
      using errcode = '42501';
  end if;

  update public.messages m
  set read_at = now()
  where m.conversation_id = p_conversation_id
    and m.sender_id <> v_uid
    and m.read_at is null;

  update public.conversations c
  set
    student_unread_count =
      case
        when c.student_id = v_uid then 0
        else c.student_unread_count
      end,
    teacher_unread_count =
      case
        when c.teacher_id = v_uid then 0
        else c.teacher_unread_count
      end
  where c.id = p_conversation_id;
end;
$$;
