-- Run only against the disposable database created by run-db-tests.sh.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('d0000000-0000-4000-8000-000000000001','payment-regression@example.test');
insert into public.courses(id,title,is_published,is_free,price,course_type)
 values('d1000000-0000-4000-8000-000000000001','Payment regression',true,false,25,'group');

-- Orders are created with the server's role. The owner can still read them.
do $$ begin
  if has_any_column_privilege('anon', 'public.orders', 'insert')
    or has_any_column_privilege('authenticated', 'public.orders', 'insert')
    or not has_table_privilege('service_role', 'public.orders', 'insert') then
    raise exception 'Order creation grants are incorrect';
  end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000001', true);
do $$ begin
  begin
    insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
    values(auth.uid(),'d1000000-0000-4000-8000-000000000001',25,'USD','pending',1,'cliq','manual');
    raise exception 'Direct student order creation was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
set local role service_role;
insert into public.orders(id,user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
values('d2000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001',
  'd1000000-0000-4000-8000-000000000001',25,'USD','pending',1,'cliq','manual');
set local role authenticated;
do $$ begin
  if not exists (select 1 from public.orders where id = 'd2000000-0000-4000-8000-000000000001') then
    raise exception 'Student cannot read the server-created order';
  end if;
end $$;
reset role;
delete from public.orders where id = 'd2000000-0000-4000-8000-000000000001';

do $$
declare
 student constant uuid := 'd0000000-0000-4000-8000-000000000001';
 course constant uuid := 'd1000000-0000-4000-8000-000000000001';
 oid uuid; aid uuid; oid2 uuid; aid2 uuid; expiry timestamptz; result record; n integer;
begin
 -- Only trusted server code can finalize money or read stored payment tokens.
 if has_function_privilege('authenticated','public.fulfill_verified_paytabs_order(uuid,uuid,text,numeric,text,text)','execute')
 or has_function_privilege('anon','public.fulfill_verified_cliq_order(uuid,text,text,numeric,text,uuid)','execute')
 or has_function_privilege('authenticated','public.fulfill_verified_cliq_order(uuid,text,text,numeric,text,uuid)','execute')
 or has_table_privilege('authenticated','public.subscription_payment_tokens','select') then
   raise exception 'Payment boundary exposed';
 end if;
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,auto_renew_requested)
 values(student,course,25,'USD','pending',1,'paytabs','manual',true) returning id into oid;
 aid := begin_paytabs_checkout_attempt(oid,student,25,'USD',1,null,null,true);
 begin
   perform begin_paytabs_checkout_attempt(oid,student,25,'USD',1,null,null,true);
   raise exception 'Duplicate checkout allowed';
 exception when others then if sqlerrm <> 'PAYTABS_CHECKOUT_ALREADY_STARTED' then raise; end if; end;
 begin update orders set amount=1 where id=oid; raise exception 'Snapshot mutable';
 exception when others then if sqlerrm <> 'PAYTABS_ORDER_SNAPSHOT_LOCKED' then raise; end if; end;
 if close_expired_unpaid_paytabs_order(oid,aid) then raise exception 'Live checkout prematurely closed'; end if;
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-AMOUNT',24,'USD',null);
 if result.result_state <> 'review' or exists(select 1 from enrollments where student_id=student) then raise exception 'Amount mismatch enrolled'; end if;
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-CURRENCY',25,'JOD',null);
 if result.result_state <> 'review' then raise exception 'Currency mismatch accepted'; end if;
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-APPROVED',25,'USD','test-token');
 if result.result_state <> 'paid' or not result.subscription_auto_renew then raise exception 'Valid payment failed'; end if;
 expiry := result.subscription_expires_at;
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-APPROVED',25,'USD','test-token');
 if result.subscription_expires_at <> expiry then raise exception 'Duplicate callback extended twice'; end if;
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-SECOND-TRANSACTION',25,'USD',null);
 if result.result_state <> 'review' or (select expires_at from subscriptions where student_id=student and course_id=course) <> expiry then raise exception 'Additional transaction extended twice'; end if;
 if (select count(*) from enrollments where student_id=student and course_id=course) <> 1 then raise exception 'Enrollment duplication'; end if;
 -- A new legitimate purchase extends from current expiry by calendar months.
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,auto_renew_requested)
 values(student,course,75,'USD','pending',3,'paytabs','manual',false) returning id into oid2;
 aid2 := begin_paytabs_checkout_attempt(oid2,student,75,'USD',3,null,null,false);
 select * into result from fulfill_verified_paytabs_order(oid2,aid2,'REG-RENEW',75,'USD',null);
 if result.result_state <> 'paid' or result.subscription_expires_at <> add_calendar_months_clamped(expiry,3) or result.subscription_auto_renew then raise exception 'Manual renewal incorrect'; end if;
 -- Expiry recovery closes only an eligible, old, unpaid attempt.
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,created_at)
 values(student,course,25,'USD','pending',1,'paytabs','manual',now()-interval '30 minutes') returning id into oid;
 aid := begin_paytabs_checkout_attempt(oid,student,25,'USD',1,null,null,false);
 update paytabs_payment_attempts set created_at=now()-interval '30 minutes' where id=aid;
 if not close_expired_unpaid_paytabs_order(oid,aid) then raise exception 'Expired unpaid checkout not closed'; end if;
 if close_expired_unpaid_paytabs_order(oid,aid) then raise exception 'Repeated expiry closure succeeded'; end if;
 if (select status from orders where id=oid)<>'failed' then raise exception 'Expired status incorrect'; end if;
 -- A local error can fail the order before its provider attempt is reconciled.
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,created_at)
 values(student,course,25,'USD','pending',1,'paytabs','manual',now()-interval '30 minutes') returning id into oid;
 aid := begin_paytabs_checkout_attempt(oid,student,25,'USD',1,null,null,false);
 update paytabs_payment_attempts set created_at=now()-interval '30 minutes', status='uncertain' where id=aid;
 update orders set status='failed' where id=oid;
 if close_expired_unpaid_paytabs_order(oid,null) then raise exception 'Failed order closed without attempt'; end if;
 if not close_expired_unpaid_paytabs_order(oid,aid) then raise exception 'Verified unpaid failed attempt was left unresolved'; end if;
 if (select status from paytabs_payment_attempts where id=aid) <> 'closed_cancelled'
   or (select paytabs_closed_cancelled_at from orders where id=oid) is null then
   raise exception 'Failed attempt closure did not preserve the late-approval guard';
 end if;
 -- CliQ approvals are idempotent and cannot approve a failed order.
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,payment_proof)
 values(student,course,25,'USD','pending',1,'cliq','manual',student||'/proof.png') returning id into oid;
 select * into result from private.fulfill_verified_cliq_order(oid);
 expiry := result.subscription_expires_at;
 select * into result from private.fulfill_verified_cliq_order(oid);
 if result.subscription_expires_at <> expiry then raise exception 'CliQ extended twice'; end if;
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
 values(student,course,25,'USD','failed',1,'cliq','manual') returning id into oid;
 begin perform private.fulfill_verified_cliq_order(oid); raise exception 'Failed CliQ approved';
 exception when others then if sqlerrm <> 'CLIQ_ORDER_NOT_PENDING' then raise; end if; end;
 -- A pending payment blocks automatic renewal. Repeated claims do not charge again.
 insert into subscription_payment_tokens(subscription_id,token,token_tran_ref) select id,'test-renewal-token','REG-RENEW' from subscriptions where student_id=student and course_id=course on conflict(subscription_id) do update set token=excluded.token,token_tran_ref=excluded.token_tran_ref;
 update subscriptions set auto_renew=true,expires_at=now()+interval '1 hour',renewal_attempted_at=null where student_id=student and course_id=course;
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
 values(student,course,25,'USD','pending',1,'paytabs','auto_renew') returning id into oid;
 select count(*) into n from claim_due_subscription_renewals(50);
 if n<>0 then raise exception 'Pending renewal claimed twice'; end if;
 update orders set status='failed' where id=oid;
 select count(*) into n from claim_due_subscription_renewals(50);
 if n<>1 then raise exception 'Eligible renewal not claimed'; end if;
 select count(*) into n from claim_due_subscription_renewals(50);
 if n<>0 then raise exception 'Repeated renewal claim accepted'; end if;
 -- A discount reserves capacity once and becomes redeemed only on approval.
 insert into course_coupons(code,course_id,coupon_type,discount_type,discount_value,subscription_months,max_uses)
 values('REG-DISCOUNT',course,'discount','percentage',20,null,1);
 insert into orders(user_id,course_id,amount,original_amount,currency,status,subscription_months,payment_method,source)
 values(student,course,25,25,'USD','pending',1,'paytabs','manual') returning id into oid;
 perform reserve_discount_coupon_for_order('REG-DISCOUNT',student,course,oid,25,90);
 if (select amount from orders where id=oid)<>20 then raise exception 'Discount price incorrect'; end if;
 aid := begin_paytabs_checkout_attempt(oid,student,20,'USD',1,(select coupon_id from orders where id=oid),null,false);
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-COUPON',20,'USD',null);
 if result.result_state<>'paid' or (select used_count from course_coupons where code='REG-DISCOUNT')<>1 then raise exception 'Coupon fulfillment failed'; end if;
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-COUPON',20,'USD',null);
 if (select used_count from course_coupons where code='REG-DISCOUNT')<>1 then raise exception 'Coupon redeemed twice'; end if;
 insert into course_coupons(code,course_id,coupon_type,subscription_months,max_uses)
 values('REG-FREE',course,'free_subscription',1,1);
 select * into result from redeem_free_course_coupon('REG-FREE',student,course,null);
 if result.granted_months<>1 or (select used_count from course_coupons where code='REG-FREE')<>1 then raise exception 'Free coupon failed'; end if;
 begin perform redeem_free_course_coupon('REG-FREE',student,course,null); raise exception 'Free coupon used twice';
 exception when others then if sqlerrm <> 'COUPON_ALREADY_USED' then raise; end if; end;
 -- Private payment commits enrollment and both reserved appointments together.
 insert into courses(title,is_published,is_free,price,course_type) values('Private payment regression',true,false,25,'private') returning id into oid2;
 insert into private_course_bookings(course_id,student_id,hold_expires_at) values(oid2,student,now()+interval '1 hour') returning id into aid2;
 insert into private_booking_slots(booking_id,day_of_week,start_time,end_time) values(aid2,1,'10:00','11:00'),(aid2,3,'10:00','11:00');
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,private_booking_id)
 values(student,oid2,25,'USD','pending',1,'paytabs','manual',aid2) returning id into oid;
 aid := begin_paytabs_checkout_attempt(oid,student,25,'USD',1,null,aid2,false);
 select * into result from fulfill_verified_paytabs_order(oid,aid,'REG-PRIVATE',25,'USD',null);
 if result.result_state<>'paid' or (select status from private_course_bookings where id=aid2)<>'confirmed' or not exists(select 1 from enrollments where student_id=student and course_id=oid2) then raise exception 'Private atomic fulfillment failed'; end if;
 raise notice 'Payment regression: approval, amount/currency, snapshots, idempotency, expiry, CliQ and renewal passed';
end $$;

do $$
declare
  student constant uuid := 'd0000000-0000-4000-8000-000000000001';
  course uuid;
  booking uuid;
  oid uuid;
  expiry timestamptz;
  result record;
begin
  insert into public.courses(title,is_published,is_free,price,course_type)
  values('Private CliQ regression',true,false,25,'private') returning id into course;
  insert into public.private_course_bookings(course_id,student_id,hold_expires_at)
  values(course,student,now()+interval '1 hour') returning id into booking;
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
  values(student,course,25,'USD','pending',1,'cliq','manual') returning id into oid;

  begin
    perform private.fulfill_verified_cliq_order(oid);
    raise exception 'Unlinked first purchase was fulfilled';
  exception when others then
    if sqlerrm <> 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW' then raise; end if;
  end;
  update public.orders set private_booking_id = booking where id = oid;
  insert into public.private_booking_slots(booking_id,day_of_week,start_time,end_time)
  values(booking,1,'10:00','11:00');
  begin
    perform private.fulfill_verified_cliq_order(oid);
    raise exception 'A single-slot hold was fulfilled';
  exception when others then
    if sqlerrm <> 'CLIQ_PRIVATE_TWO_SLOTS_REQUIRED' then raise; end if;
  end;
  insert into public.private_booking_slots(booking_id,day_of_week,start_time,end_time)
  values(booking,3,'10:00','11:00');
  update public.private_course_bookings set hold_expires_at = now()-interval '1 second' where id = booking;
  begin
    perform private.fulfill_verified_cliq_order(oid);
    raise exception 'An expired hold was fulfilled';
  exception when others then
    if sqlerrm <> 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW' then raise; end if;
  end;
  if (select status from public.orders where id = oid) <> 'pending'
    or exists (select 1 from public.enrollments where student_id = student and course_id = course)
    or exists (select 1 from public.subscriptions where student_id = student and course_id = course) then
    raise exception 'A rejected Private purchase changed payment or access state';
  end if;

  update public.private_course_bookings set hold_expires_at = now()+interval '1 hour' where id = booking;
  select * into result from private.fulfill_verified_cliq_order(oid);
  if result.fulfilled_course_id is distinct from course
    or (select status from public.orders where id = oid) <> 'paid'
    or (select status from public.private_course_bookings where id = booking) <> 'confirmed' then
    raise exception 'Valid legacy Private checkout was not fulfilled';
  end if;
  expiry := result.subscription_expires_at;

  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
  values(student,course,25,'USD','pending',1,'cliq','manual') returning id into oid;
  select * into result from private.fulfill_verified_cliq_order(oid);
  if result.subscription_expires_at is distinct from public.add_calendar_months_clamped(expiry,1) then
    raise exception 'Private renewal with an existing confirmed booking was not fulfilled';
  end if;
  expiry := result.subscription_expires_at;
  select * into result from private.fulfill_verified_cliq_order(oid);
  if result.subscription_expires_at is distinct from expiry then raise exception 'Private renewal was applied twice'; end if;

  update public.private_course_bookings
  set status = 'cancelled', cancelled_at = now() where id = booking;
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
  values(student,course,25,'USD','pending',1,'cliq','manual') returning id into oid;
  begin
    perform private.fulfill_verified_cliq_order(oid);
    raise exception 'Private renewal without a confirmed booking was fulfilled';
  exception when others then
    if sqlerrm <> 'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW' then raise; end if;
  end;
  if (select expires_at from public.subscriptions where student_id = student and course_id = course)
    is distinct from expiry then raise exception 'A rejected Private renewal extended access'; end if;
end $$;

-- Authenticated cancellation: owns the order, no proof, still pending.
do $$ declare c uuid; o uuid; cp uuid; result uuid;
begin
 insert into courses(title,is_published,is_free,price,course_type) values('CliQ cancellation test',true,false,25,'group') returning id into c;
 insert into course_coupons(code,course_id,coupon_type,discount_type,discount_value,subscription_months) values('CANCEL-COUPON',c,'discount','fixed',5,null) returning id into cp;
 insert into orders(user_id,course_id,amount,original_amount,currency,status,subscription_months,payment_method,source)
 values('d0000000-0000-4000-8000-000000000001',c,25,25,'USD','pending',1,'cliq','manual') returning id into o;
 perform reserve_discount_coupon_for_order('CANCEL-COUPON','d0000000-0000-4000-8000-000000000001',c,o,25,90);
 perform set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000099',true);
 begin perform cancel_unsubmitted_cliq_order(o); raise exception 'Foreign cancellation accepted'; exception when others then if sqlerrm<>'CLIQ_ORDER_UNAVAILABLE' then raise; end if; end;
 perform set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000001',true);
 result := cancel_unsubmitted_cliq_order(o);
 if result<>c or (select status from orders where id=o)<>'failed' or (select cliq_cancelled_at from orders where id=o) is null then raise exception 'Cancellation failed'; end if;
 if exists(select 1 from coupon_redemptions where order_id=o and status='reserved') then raise exception 'Coupon not released'; end if;
 if cancel_unsubmitted_cliq_order(o)<>c then raise exception 'Cancellation retry failed'; end if;
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,payment_proof)
 values('d0000000-0000-4000-8000-000000000001',c,25,'USD','pending',1,'cliq','manual','proof.jpg') returning id into o;
 begin perform cancel_unsubmitted_cliq_order(o); raise exception 'Submitted proof cancelled'; exception when others then if sqlerrm<>'CLIQ_ORDER_NOT_CANCELLABLE' then raise; end if; end;
 update orders set status='failed' where id=o;
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
 values('d0000000-0000-4000-8000-000000000001',c,25,'USD','paid',1,'cliq','manual') returning id into o;
 begin perform cancel_unsubmitted_cliq_order(o); raise exception 'Paid cancelled'; exception when others then if sqlerrm<>'CLIQ_ORDER_NOT_CANCELLABLE' then raise; end if; end;
 insert into orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source)
 values('d0000000-0000-4000-8000-000000000001',c,25,'USD','pending',1,'paytabs','manual') returning id into o;
 begin perform cancel_unsubmitted_cliq_order(o); raise exception 'PayTabs cancelled'; exception when others then if sqlerrm<>'CLIQ_ORDER_UNAVAILABLE' then raise; end if; end;
 if has_function_privilege('anon','public.cancel_unsubmitted_cliq_order(uuid)','execute') then raise exception 'Anonymous cancellation grant'; end if;
end $$;
-- A bank receipt can settle one order, and settlement rolls back with fulfillment.
select set_config('request.jwt.claim.sub', '', true);
insert into auth.users(id,email) values
 ('d0000000-0000-4000-8000-000000000002','payment-reviewer@example.test'),
 ('d0000000-0000-4000-8000-000000000003','payment-second-student@example.test');
update public.profiles set role='admin', is_super_admin=true
where id='d0000000-0000-4000-8000-000000000002';
do $$
declare
  student constant uuid := 'd0000000-0000-4000-8000-000000000001';
  reviewer constant uuid := 'd0000000-0000-4000-8000-000000000002';
  second_student constant uuid := 'd0000000-0000-4000-8000-000000000003';
  course uuid;
  private_course uuid;
  first_order uuid;
  second_order uuid;
  private_order uuid;
  expiry timestamptz;
  result record;
begin
  if has_table_privilege('authenticated','private.cliq_settlements','select,insert')
    or has_table_privilege('anon','private.payment_reversals','select,insert')
    or has_function_privilege('authenticated','public.record_verified_paytabs_reversal(text,text,uuid,text,numeric,text)','execute')
    or has_function_privilege('service_role','private.fulfill_verified_cliq_order(uuid)','execute') then
    raise exception 'Payment ledger is exposed outside the trusted RPCs';
  end if;

  insert into public.courses(title,is_published,is_free,price,course_type)
  values('Bank transfer regression',true,false,25,'group') returning id into course;
  insert into public.courses(title,is_published,is_free,price,course_type)
  values('Bank transfer rollback',true,false,25,'private') returning id into private_course;
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,payment_proof)
  values(student,course,25,'USD','pending',1,'cliq','manual','first.jpg') returning id into first_order;
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,payment_proof)
  values(second_student,course,25,'USD','pending',1,'cliq','manual','second.jpg') returning id into second_order;
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,payment_proof)
  values(student,private_course,25,'USD','pending',1,'cliq','manual','private.jpg') returning id into private_order;

  begin
    perform public.fulfill_verified_cliq_order(first_order,'receiver','REF-1',25,'JOD',reviewer);
    raise exception 'Wrong bank currency approved';
  exception when others then if sqlerrm<>'CLIQ_SETTLEMENT_MISMATCH' then raise; end if; end;

  select * into result from public.fulfill_verified_cliq_order(first_order,'receiver','Ref - 1',25,'USD',reviewer);
  expiry := result.subscription_expires_at;
  select * into result from public.fulfill_verified_cliq_order(first_order,'RECEIVER','REF-1',25,'usd',reviewer);
  if result.subscription_expires_at is distinct from expiry
    or not exists (select 1 from private.cliq_settlements where order_id=first_order and reviewed_by=reviewer
      and receiver_id='RECEIVER' and bank_reference='REF-1' and amount=25 and currency='USD') then
    raise exception 'Transfer evidence or approval retry was incorrect';
  end if;

  begin
    perform public.fulfill_verified_cliq_order(second_order,'receiver','ref-1',25,'USD',reviewer);
    raise exception 'Duplicate bank transfer approved';
  exception when others then if sqlerrm<>'CLIQ_BANK_REFERENCE_ALREADY_USED' then raise; end if; end;
  begin
    perform public.fulfill_verified_cliq_order(private_order,'receiver','ref-2',25,'USD',reviewer);
    raise exception 'Unbooked private course approved';
  exception when others then if sqlerrm<>'CLIQ_PRIVATE_BOOKING_REQUIRES_REVIEW' then raise; end if; end;
  if exists (select 1 from private.cliq_settlements where order_id in (second_order,private_order))
    or exists (select 1 from public.orders where id in (second_order,private_order) and status <> 'pending') then
    raise exception 'Rejected transfer changed order or settlement state';
  end if;
  -- Bank references are scoped to a stable receiving account.
  perform public.fulfill_verified_cliq_order(second_order,'another-receiver','ref-1',25,'USD',reviewer);
end $$;

-- Multiple verified refunds of the same order remove only its term once.
do $$
declare
  student constant uuid := 'd0000000-0000-4000-8000-000000000003';
  course uuid;
  original uuid;
  renewal uuid;
  start_date timestamptz := now() - interval '3 days';
  renewal_date timestamptz := now() - interval '2 days';
  independent_expiry timestamptz := start_date + interval '7 days';
  total_expiry timestamptz;
begin
  insert into public.courses(title,is_published,is_free,price,course_type)
  values('Payment reversal regression',true,false,25,'group') returning id into course;
  insert into public.enrollments(student_id,course_id) values(student,course);
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,fulfilled_at,paytabs_tran_ref)
  values(student,course,25,'USD','paid',1,'paytabs','manual',start_date,'SALE-ORIGINAL') returning id into original;
  insert into public.orders(user_id,course_id,amount,currency,status,subscription_months,payment_method,source,fulfilled_at,paytabs_tran_ref)
  values(student,course,25,'USD','paid',1,'paytabs','manual',renewal_date,'SALE-RENEWAL') returning id into renewal;
  total_expiry := public.add_calendar_months_clamped(public.add_calendar_months_clamped(start_date,1),1);
  -- Include an independent seven-day staff extension.
  insert into public.subscriptions(student_id,course_id,duration_months,amount,currency,status,starts_at,expires_at,auto_renew)
  values(student,course,1,25,'USD','active',start_date,total_expiry+interval '7 days',true);
  insert into public.subscription_payment_tokens(subscription_id,token,token_tran_ref)
  select id,'fixture-token','SALE-RENEWAL' from public.subscriptions where student_id=student and course_id=course;
  perform public.record_verified_paytabs_reversal('REFUND-1','SALE-ORIGINAL',original,'refund',10,'USD');
  if (select expires_at from public.subscriptions where student_id=student and course_id=course)
       is distinct from total_expiry+interval '7 days' then raise exception 'A partial refund shortened access'; end if;
  if public.record_verified_paytabs_reversal('REFUND-1','SALE-ORIGINAL',original,'refund',10,'USD')
    then raise exception 'Duplicate provider event was applied'; end if;
  begin
    perform public.record_verified_paytabs_reversal('REFUND-OVER','SALE-ORIGINAL',original,'refund',16,'USD');
    raise exception 'Excess refund accepted';
  exception when others then if sqlerrm<>'PAYTABS_REVERSAL_AMOUNT_MISMATCH' then raise; end if; end;
  begin
    perform public.record_verified_paytabs_reversal('WRONG-ORDER','SALE-RENEWAL',original,'refund',25,'USD');
    raise exception 'Mismatched original reference/cart accepted';
  exception when others then if sqlerrm<>'PAYTABS_REVERSAL_ORIGINAL_UNAVAILABLE' then raise; end if; end;
  perform public.record_verified_paytabs_reversal('REFUND-2','SALE-ORIGINAL',original,'refund',15,'USD');
  if (select expires_at from public.subscriptions where student_id=student and course_id=course)
       is distinct from public.add_calendar_months_clamped(renewal_date,1)+interval '7 days' then
    raise exception 'Verified reversal removed the valid renewal or the staff extension';
  end if;
  perform public.record_verified_paytabs_reversal('DISPUTE-1','SALE-RENEWAL',renewal,'dispute',25,'USD');
  if not exists (
    select 1 from public.subscriptions where student_id=student and course_id=course
      and status='active' and expires_at=independent_expiry and not auto_renew
  ) or exists (
    select 1 from public.subscription_payment_tokens t join public.subscriptions s on s.id=t.subscription_id
    where s.student_id=student and s.course_id=course
  ) then raise exception 'Dispute removed independent access or retained renewal'; end if;
end $$;
-- Sandbox registration retries and late events cannot extend real access.
do $$
declare
  student constant uuid := 'd0000000-0000-4000-8000-000000000001';
  course constant uuid := 'd1000000-0000-4000-8000-000000000001';
  registration uuid;
  first_payment timestamptz := now() - interval '1 hour';
  original_expiry timestamptz;
  sandbox_expiry timestamptz;
begin
  if has_table_privilege('authenticated','public.paypal_sandbox_registrations','update')
    or has_function_privilege('authenticated','public.sync_paypal_sandbox_registration(uuid,text,text,timestamptz)','execute') then
    raise exception 'Sandbox registration write boundary exposed';
  end if;
  select expires_at into original_expiry from public.subscriptions where student_id=student and course_id=course;
  insert into public.paypal_sandbox_registrations(student_id,course_id,plan_id,price_cents,created_at)
  values(student,course,'P-TEST',500,first_payment) returning id into registration;
  if not public.sync_paypal_sandbox_registration(registration,'I-TEST','ACTIVE',first_payment)
    then raise exception 'Sandbox payment was not recorded'; end if;
  select paid_until into sandbox_expiry from public.paypal_sandbox_registrations where id=registration;
  if sandbox_expiry is distinct from public.add_calendar_months_clamped(first_payment,1) then
    raise exception 'Sandbox paid period incorrect';
  end if;
  perform public.sync_paypal_sandbox_registration(registration,'I-TEST','CANCELLED',null);
  perform public.sync_paypal_sandbox_registration(registration,'I-TEST','ACTIVE',first_payment);
  if public.sync_paypal_sandbox_registration(registration,'I-OTHER','ACTIVE',first_payment)
    or exists(select 1 from public.paypal_sandbox_registrations where id=registration and
      (status <> 'CANCELLED' or paid_until is distinct from sandbox_expiry)) then
    raise exception 'Stale event updated the wrong registration or reactivated renewal';
  end if;
  if (select expires_at from public.subscriptions where student_id=student and course_id=course) is distinct from original_expiry then
    raise exception 'Sandbox payment changed paid course access';
  end if;
end $$;

-- Live PayPal payment, duplicate delivery, failed renewal, and recovery.
reset role;
insert into auth.users(id,email) values
 ('e6000000-0000-4000-8000-000000000002','paypal-student@example.test'),
 ('e6000000-0000-4000-8000-000000000003','paypal-teacher@example.test');
update public.profiles set role='teacher' where id='e6000000-0000-4000-8000-000000000003';
insert into public.courses(id,title,is_published,is_free,price,currency,course_type)
values('e6100000-0000-4000-8000-000000000002','PayPal renewal',true,false,5,'USD','group');
insert into public.course_instructors(course_id,teacher_id)
values('e6100000-0000-4000-8000-000000000002','e6000000-0000-4000-8000-000000000003');
insert into public.paypal_course_plans(course_id,mode,price_cents,plan_id)
values('e6100000-0000-4000-8000-000000000002','live',500,'P-LIVETEST');
insert into public.assignments(id,course_id,title) values
 ('e6300000-0000-4000-8000-000000000001','e6100000-0000-4000-8000-000000000002','PayPal assignment');
insert into public.sections(id,course_id,title,order_index)
values ('e6400000-0000-4000-8000-000000000001','e6100000-0000-4000-8000-000000000002','PayPal section',1);
insert into public.lessons(id,section_id,title,order_index,is_free_preview)
values ('e6500000-0000-4000-8000-000000000001','e6400000-0000-4000-8000-000000000001','PayPal paid lesson',1,false);

do $$
declare
  student constant uuid := 'e6000000-0000-4000-8000-000000000002';
  teacher constant uuid := 'e6000000-0000-4000-8000-000000000003';
  course constant uuid := 'e6100000-0000-4000-8000-000000000002';
  agreement uuid;
  first_payment timestamptz := now() - interval '1 minute';
  expires timestamptz;
begin
  if has_function_privilege('authenticated','public.settle_verified_paypal_live_sale(uuid,text,text,integer,timestamptz)','execute') then
    raise exception 'Students can issue PayPal settlement';
  end if;
  agreement := public.begin_paypal_live_agreement(student,course,'P-LIVETEST',500,null);
  if public.begin_paypal_live_agreement(student,course,'P-LIVETEST',500,null) is distinct from agreement then
    raise exception 'Duplicate live agreement created';
  end if;
  if not public.sync_paypal_live_agreement(agreement,'I-LIVETEST','ACTIVE',null) then
    raise exception 'Could not sync agreement';
  end if;
  if private.student_can_work_on_course(student,course,now()) then raise exception 'Activation alone granted access'; end if;
  if public.settle_verified_paypal_live_sale(agreement,'I-LIVETEST','SALE-UNDERPAY',499,first_payment) <> 'review' then
    raise exception 'Wrong amount was accepted';
  end if;
  if private.student_can_work_on_course(student,course,now()) then raise exception 'Wrong amount granted access'; end if;

  if public.settle_verified_paypal_live_sale(agreement,'I-LIVETEST','SALE-FIRST',500,first_payment) <> 'paid' then
    raise exception 'First PayPal payment failed';
  end if;
  if not private.student_can_work_on_course(student,course,now()) then raise exception 'Verified sale did not grant access'; end if;
  begin
    insert into public.orders(user_id,course_id,amount,currency,status,payment_method,source)
    values(student,course,5,'USD','pending','cliq','manual');
    raise exception 'Second billing provider accepted during PayPal renewal';
  exception when raise_exception then
    if sqlerrm <> 'PAYPAL_SUBSCRIPTION_ALREADY_OPEN' then raise; end if;
  end;
  expires := (select expires_at from public.subscriptions where student_id=student and course_id=course);
  if public.settle_verified_paypal_live_sale(agreement,'I-LIVETEST','SALE-FIRST',500,first_payment) <> 'paid' or
     (select expires_at from public.subscriptions where student_id=student and course_id=course) is distinct from expires then
    raise exception 'Duplicate delivery altered access';
  end if;
  if (select count(*) from public.orders where payment_method='paypal' and user_id=student and course_id=course) <> 1 then
    raise exception 'Incorrect PayPal order history';
  end if;
  perform public.start_conversation_for_student(student,course,teacher);
  perform public.sync_paypal_live_agreement(agreement,'I-LIVETEST','SUSPENDED',now());
  if (select expires_at from public.subscriptions where student_id=student and course_id=course) is distinct from expires then
    raise exception 'Failed renewal removed the already paid term';
  end if;
  update public.subscriptions set expires_at=now()-interval '1 second' where student_id=student and course_id=course;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','e6000000-0000-4000-8000-000000000002',true);
do $$ begin
  if exists(select 1 from public.conversations where student_id=auth.uid()) then raise exception 'Expired PayPal student saw chat'; end if;
  if exists(select 1 from public.lessons where id='e6500000-0000-4000-8000-000000000001') then
    raise exception 'Expired PayPal student saw a paid lesson';
  end if;
  if exists(select 1 from public.assignments where id='e6300000-0000-4000-8000-000000000001') then
    raise exception 'Expired PayPal student saw assignment';
  end if;
end $$;
reset role;
do $$
declare
  a public.paypal_live_agreements%rowtype;
  renewed_at timestamptz := now();
  outcome text;
begin
  select * into a from public.paypal_live_agreements where provider_id='I-LIVETEST';
  perform public.sync_paypal_live_agreement(a.id,'I-LIVETEST','ACTIVE',null);
  outcome := public.settle_verified_paypal_live_sale(a.id,'I-LIVETEST','SALE-RENEWAL',500,renewed_at);
  if outcome <> 'paid' then
    raise exception 'Renewal settlement failed: %', (select review_reason from public.paypal_live_sales where provider_sale_id='SALE-RENEWAL');
  end if;
  if not private.student_can_work_on_course(a.student_id,a.course_id,now()) then
    raise exception 'Verified renewal did not restore access';
  end if;
  perform public.sync_paypal_live_agreement(a.id,'I-LIVETEST','CANCELLED',null);
  if not private.student_can_work_on_course(a.student_id,a.course_id,now()) then
    raise exception 'Cancellation revoked the paid term';
  end if;
end $$;
set local role authenticated;
do $$ begin
  if not exists(select 1 from public.conversations where student_id=auth.uid()) then raise exception 'Renewed student did not regain chat'; end if;
  if not exists(select 1 from public.lessons where id='e6500000-0000-4000-8000-000000000001') then
    raise exception 'Renewed student did not regain paid lesson access';
  end if;
  if not exists(select 1 from public.assignments where id='e6300000-0000-4000-8000-000000000001') then
    raise exception 'Renewed student did not regain assignment';
  end if;
end $$;

-- A private first payment must confirm two slots or be held for review.
reset role;
do $$
declare
  student constant uuid := 'e6000000-0000-4000-8000-000000000002';
  course uuid;
  booking uuid;
  agreement uuid;
  result text;
begin
  for i in 1..2 loop
    insert into public.courses(title,is_published,is_free,price,currency,course_type)
    values('PayPal private '||i,true,false,9,'USD','private') returning id into course;
    insert into public.private_course_bookings(course_id,student_id,hold_expires_at)
    values(course,student,now()+interval '1 hour') returning id into booking;
    insert into public.private_booking_slots(booking_id,day_of_week,start_time,end_time)
    values(booking,1,'10:00','11:00'),(booking,3,'10:00','11:00');
    insert into public.paypal_course_plans(course_id,mode,price_cents,plan_id)
    values(course,'live',900,'P-PRIV'||i);
    agreement := public.begin_paypal_live_agreement(student,course,'P-PRIV'||i,900,booking);
    perform public.sync_paypal_live_agreement(agreement,'I-PRIV'||i,'ACTIVE',null);
    if i=2 then
      update public.private_course_bookings set hold_expires_at=now()-interval '1 second' where id=booking;
    end if;
    result := public.settle_verified_paypal_live_sale(agreement,'I-PRIV'||i,'SALE-PRIV'||i,900,now());
    if i=1 and (result <> 'paid' or (select status from public.private_course_bookings where id=booking) <> 'confirmed'
      or not private.student_can_work_on_course(student,course,now())) then raise exception 'Private paid access not granted'; end if;
    if i=2 and (result <> 'review' or exists(select 1 from public.enrollments where student_id=student and course_id=course))
      then raise exception 'Expired private hold granted access'; end if;
  end loop;
end $$;

rollback;
