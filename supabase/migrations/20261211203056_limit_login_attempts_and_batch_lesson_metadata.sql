create table private.login_attempt_budgets (
  scope text not null check (scope in ('ip', 'account')),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0),
  primary key (scope, digest)
);

create index login_attempt_budgets_window_idx on private.login_attempt_budgets(window_start);
alter table private.login_attempt_budgets enable row level security;
revoke all on table private.login_attempt_budgets from public, anon, authenticated, service_role;

create function public.consume_login_attempt(p_ip_digest text, p_account_digest text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window timestamptz := date_bin(interval '15 minutes', v_now, timestamptz '2000-01-01 00:00:00 UTC');
  v_allowed boolean;
begin
  if p_ip_digest is null or p_account_digest is null
    or p_ip_digest !~ '^[a-f0-9]{64}$' or p_account_digest !~ '^[a-f0-9]{64}$' then
    return false;
  end if;

  -- Small batches remove stale digests without making requests wait on cleanup.
  if pg_try_advisory_xact_lock(hashtextextended('login-attempt-cleanup', 0)) then
    delete from private.login_attempt_budgets b
    using (
      select scope, digest from private.login_attempt_budgets
      where window_start < v_now - interval '1 day'
      order by window_start limit 100 for update skip locked
    ) old
    where (b.scope, b.digest) = (old.scope, old.digest);
  end if;

  insert into private.login_attempt_budgets as b(scope, digest, window_start, attempts)
  values ('ip', p_ip_digest, v_window, 1)
  on conflict (scope, digest) do update
  set window_start = greatest(b.window_start, excluded.window_start),
      attempts = case when b.window_start < excluded.window_start then 1 else b.attempts + 1 end
  where b.window_start < excluded.window_start or b.attempts < 50;
  if not found then return false; end if;

  insert into private.login_attempt_budgets as b(scope, digest, window_start, attempts)
  values ('account', p_account_digest, v_window, 1)
  on conflict (scope, digest) do update
  set window_start = greatest(b.window_start, excluded.window_start),
      attempts = case when b.window_start < excluded.window_start then 1 else b.attempts + 1 end
  where b.window_start < excluded.window_start or b.attempts < 8;
  v_allowed := found;
  return v_allowed;
end;
$$;
revoke all on function public.consume_login_attempt(text,text) from public, anon, authenticated;
grant execute on function public.consume_login_attempt(text,text) to service_role;

create function public.my_course_lesson_metadata(p_course_ids uuid[])
returns table(course_id uuid, total_lessons bigint, completed_lessons bigint, next_lesson_id uuid)
language sql stable security definer set search_path = '' as $$
  select c.id, count(l.id), count(lp.lesson_id),
    (array_agg(l.id order by coalesce(s.order_index, 0), coalesce(l.order_index, 0), l.id)
      filter (where l.id is not null and lp.lesson_id is null))[1]
  from public.enrollments e
  join public.courses c on c.id = e.course_id and c.is_published
  left join public.sections s on s.course_id = c.id
  left join public.lessons l on l.section_id = s.id
  left join public.lesson_progress lp on lp.enrollment_id = e.id and lp.lesson_id = l.id and lp.is_completed
  where e.student_id = (select auth.uid())
    and e.course_id = any(p_course_ids[1:100])
  group by c.id;
$$;
revoke all on function public.my_course_lesson_metadata(uuid[]) from public, anon;
grant execute on function public.my_course_lesson_metadata(uuid[]) to authenticated;

create or replace function public.get_course_lesson_counts(p_course_ids uuid[])
returns table(course_id uuid, lesson_count bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(l.id)
  from public.courses c
  left join public.sections s on s.course_id = c.id
  left join public.lessons l on l.section_id = s.id
  where c.id = any(p_course_ids[1:100]) and c.is_published
  group by c.id;
$$;
