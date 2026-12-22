alter table public.courses
  add column paypal_sandbox_plan_id text,
  add column paypal_sandbox_price_cents integer,
  add constraint courses_paypal_sandbox_configuration_check check (
    (paypal_sandbox_plan_id is null and paypal_sandbox_price_cents is null)
    or (
      paypal_sandbox_plan_id is not null and paypal_sandbox_price_cents is not null
      and paypal_sandbox_plan_id ~ '^P-[A-Z0-9]{1,64}$'
      and paypal_sandbox_price_cents between 1 and 9999999
      and not is_free
    )
  );
