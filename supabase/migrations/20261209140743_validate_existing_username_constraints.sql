-- Existing names already pass the write-time checks. Mark both constraints
-- validated after PostgreSQL has checked the existing rows as well.
set local lock_timeout = '5s';

alter table public.profiles
  validate constraint profiles_username_format_check,
  validate constraint profiles_username_reserved_check;
