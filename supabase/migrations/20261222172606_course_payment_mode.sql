alter table public.courses
  add column payment_mode text not null default 'both',
  add constraint courses_payment_mode_check check (
    payment_mode in ('both', 'paytabs', 'cliq')
    and (payment_mode <> 'cliq' or course_type <> 'private')
  );
