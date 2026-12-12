drop policy if exists "Users can create own orders" on public.orders;
revoke insert on table public.orders from public, anon, authenticated;

create or replace function public.fulfill_verified_cliq_order(p_order_id uuid)
returns table (
  fulfilled_course_id uuid,
  subscription_expires_at timestamptz,
  subscription_auto_renew boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_booking public.private_course_bookings%rowtype;
  v_subscription public.subscriptions%rowtype;
  v_result record;
  v_course_type text;
  v_enrolled boolean;
begin
  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found or v_order.payment_method is distinct from 'cliq'
     or v_order.source is distinct from 'manual' then
    raise exception 'CLIQ_ORDER_NOT_ELIGIBLE';
  end if;

  -- An already fulfilled order never extends a subscription twice.
  if v_order.status = 'paid' and v_order.fulfilled_at is not null then
    if v_order.private_booking_id is not null and not exists (
      select 1 from public.private_course_bookings b
      where b.id = v_order.private_booking_id
        and b.course_id = v_order.course_id
        and b.student_id = v_order.user_id
        and b.status = 'confirmed'
    ) then
      raise exception 'CLIQ_PAID_PRIVATE_BOOKING_REQUIRES_REVIEW';
    end if;

    select * into v_subscription
    from public.subscriptions
    where student_id = v_order.user_id and course_id = v_order.course_id;

    return query select v_order.course_id,
      v_subscription.expires_at,
      v_subscription.auto_renew;
    return;
  end if;

  if v_order.status is distinct from 'pending' or v_order.fulfilled_at is not null then
    raise exception 'CLIQ_ORDER_NOT_PENDING';
  end if;

  select c.course_type::text into v_course_type
  from public.courses c where c.id = v_order.course_id;

  if v_course_type = 'private' then
    -- Match enrollment removal's lock order: enrollment before booking.
    perform 1 from public.enrollments e
    where e.student_id = v_order.user_id and e.course_id = v_order.course_id
    for key share;
    v_enrolled := found;

    select b.* into v_booking
    from public.private_course_bookings b
    where b.course_id = v_order.course_id
      and b.student_id = v_order.user_id
      and (
        b.id = v_order.private_booking_id
        or (v_order.private_booking_id is null and b.status = 'confirmed')
      )
    for update;

    if not found then
      raise exception 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW';
    end if;

    -- Reservation takes the course lock before the booking. Retry on contention
    -- so fulfillment cannot deadlock with it while holding the booking lock.
    perform 1 from public.courses where id = v_order.course_id for update nowait;

    if v_booking.status = 'pending_payment' then
      -- Preserve valid legacy orders with a hold. Slot edits also lock this booking.
      if v_booking.hold_expires_at is null or v_booking.hold_expires_at <= clock_timestamp() then
        raise exception 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW';
      end if;
      if (select count(*) from public.private_booking_slots where booking_id = v_booking.id) <> 2 then
        raise exception 'CLIQ_PRIVATE_TWO_SLOTS_REQUIRED';
      end if;
    elsif v_booking.status is distinct from 'confirmed' or not v_enrolled then
      raise exception 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW';
    end if;
  elsif v_order.private_booking_id is not null then
    raise exception 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW';
  end if;

  if v_order.coupon_id is not null and not exists (
    select 1 from public.coupon_redemptions r
    where r.order_id = v_order.id
      and r.coupon_id = v_order.coupon_id
      and r.status = 'reserved'
      and r.reservation_expires_at > now()
  ) then
    raise exception 'CLIQ_COUPON_RESERVATION_REQUIRES_REVIEW';
  end if;

  select * into v_result
  from public.fulfill_subscription_order(
    v_order.id,
    'MANUAL-CLIQ-' || v_order.id::text,
    null
  );

  -- Enrollment fulfillment holds the course lock. If the type changed
  -- while this transaction waited, roll back and validate again on retry.
  if (select c.course_type::text from public.courses c where c.id = v_order.course_id)
    is distinct from v_course_type then
    raise exception 'CLIQ_COURSE_TYPE_CHANGED';
  end if;

  if v_booking.status = 'pending_payment' then
    update public.private_course_bookings
    set status = 'confirmed', confirmed_at = clock_timestamp(), hold_expires_at = null
    where id = v_booking.id and status = 'pending_payment'
      and hold_expires_at > clock_timestamp();

    if not found then
      raise exception 'CLIQ_PRIVATE_CONFIRM_FAILED';
    end if;
  end if;

  return query select v_result.fulfilled_course_id::uuid,
    v_result.subscription_expires_at::timestamptz,
    v_result.subscription_auto_renew::boolean;
end;
$$;

revoke all on function public.fulfill_verified_cliq_order(uuid)
  from public, anon, authenticated;
grant execute on function public.fulfill_verified_cliq_order(uuid)
  to service_role;
