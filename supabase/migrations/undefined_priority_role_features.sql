-- One mark per enrolled learner and scheduled session, in academy time.
create table public.lesson_attendance (
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  session_date date not null,
  start_time time not null,
  present boolean not null,
  teacher_id uuid not null,
  marked_at timestamptz not null default now(),
  primary key(course_id, session_date, student_id, start_time)
);
create index lesson_attendance_student_idx on public.lesson_attendance(student_id);
alter table public.lesson_attendance enable row level security;
revoke all on public.lesson_attendance from public, anon, authenticated;
grant select, insert, update on public.lesson_attendance to service_role;

-- Service caller binds p_teacher to the verified session. Recheck teacher,
-- student, enrollment, date and exact recurring slot inside the same write.
create function public.mark_course_attendance(
  p_teacher uuid, p_course uuid, p_student uuid, p_date date, p_start time, p_present boolean
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.lesson_attendance(course_id,student_id,session_date,start_time,present,teacher_id)
  select c.id, e.student_id, p_date, p_start, p_present, ci.teacher_id
  from public.courses c
  join public.course_instructors ci on ci.course_id=c.id and ci.teacher_id=p_teacher
  join public.profiles t on t.id=ci.teacher_id and t.role='teacher'
  join public.enrollments e on e.course_id=c.id and e.student_id=p_student
  join public.profiles s on s.id=e.student_id and s.role='student'
  where c.id=p_course and p_present is not null
    and p_date between (e.enrolled_at at time zone 'Asia/Amman')::date
                   and (now() at time zone 'Asia/Amman')::date
    and ((c.course_type='group' and c.group_day_of_week=extract(dow from p_date)
          and c.group_start_time=p_start and c.group_end_time is not null)
      or (c.course_type='private' and exists (
        select 1 from public.private_course_bookings b
        join public.private_booking_slots bs on bs.booking_id=b.id
        where b.course_id=c.id and b.student_id=p_student and b.status='confirmed'
          and bs.day_of_week=extract(dow from p_date) and bs.start_time=p_start
      )))
  on conflict (course_id,session_date,student_id,start_time) do update
  set present=excluded.present, teacher_id=excluded.teacher_id, marked_at=now();
  return found;
end;
$$;
revoke all on function public.mark_course_attendance(uuid,uuid,uuid,date,time,boolean) from public, anon, authenticated;
grant execute on function public.mark_course_attendance(uuid,uuid,uuid,date,time,boolean) to service_role;

-- Metadata only. Neither field values, storage paths nor request bodies are retained.
create table public.admin_activity (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null,
  actor_label text not null,
  entity text not null,
  target_id uuid not null,
  operation text not null check (operation in ('create','edit','delete','cancel','block','unblock','reset','grant','revoke','approve','reject')),
  changed_fields text[] not null default '{}'
);
create index admin_activity_time_idx on public.admin_activity(occurred_at desc, id desc);
alter table public.admin_activity enable row level security;
revoke all on public.admin_activity from public,anon,authenticated,service_role;
grant select,insert on public.admin_activity to service_role;

create function private.record_admin_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  label text;
  item uuid;
  action text;
  previous jsonb;
  current_row jsonb;
  fields text[] := '{}';
begin
  -- Unprivileged requests can supply arbitrary HTTP headers. Ignore them.
  if auth.role()='service_role' then
    actor := (nullif(current_setting('request.headers',true),'')::jsonb->>'x-academy-admin')::uuid;
  else
    actor := auth.uid();
  end if;
  if actor is null then return null; end if;
  select coalesce(nullif(p.full_name,''),nullif(p.username,''),p.id::text)
    into label from public.profiles p where p.id=actor and p.role='admin';
  if not found then return null; end if;

  if tg_table_name='lesson_progress' then
    insert into public.admin_activity(actor_id,actor_label,entity,target_id,operation)
      select distinct actor,label,'lesson_progress',e.enrollment_id,'reset' from cleared_progress e;
    return null;
  end if;
  if tg_op='DELETE' then
    item:=old.id;
    action:='delete';
  elsif tg_op='INSERT' then
    item:=new.id;
    action:='create';
  else
    item:=new.id;
    previous:=to_jsonb(old);
    current_row:=to_jsonb(new);
    fields:=array(select key from jsonb_object_keys(current_row) k(key)
      where key not in ('updated_at','version') and previous->key is distinct from current_row->key order by key);
    if cardinality(fields)=0 then return null; end if;
    action:=case
      when tg_table_name='profiles' and 'role'=any(fields) and current_row->>'role'='admin' then 'grant'
      when tg_table_name='profiles' and 'role'=any(fields) and previous->>'role'='admin' then 'revoke'
      when ('status'=any(fields) and lower(current_row->>'status') in ('cancelled','canceled'))
        or ('auto_renew'=any(fields) and current_row->>'auto_renew'='false')
        or 'cliq_cancelled_at'=any(fields) then 'cancel'
      when tg_table_name='orders' and 'status'=any(fields) and current_row->>'status'='paid' then 'approve'
      when tg_table_name='orders' and 'status'=any(fields) and current_row->>'status'='failed' then 'reject'
      else 'edit' end;
  end if;
  insert into public.admin_activity(actor_id,actor_label,entity,target_id,operation,changed_fields)
    values(actor,label,tg_table_name,item,action,fields);
  return null;
end;
$$;
revoke all on function private.record_admin_activity() from public,anon,authenticated;

do $$
declare entity text;
begin
  foreach entity in array array['courses','sections','lessons','course_instructors','profiles',
    'enrollments','orders','subscriptions','course_coupons','assignments','announcements',
    'private_course_bookings','support_tickets','paypal_live_agreements'] loop
    execute format('create trigger record_admin_change after insert or update or delete on public.%I
      for each row execute function private.record_admin_activity()',entity);
  end loop;
end;
$$;
create trigger record_admin_progress_reset after delete on public.lesson_progress
  referencing old table as cleared_progress for each statement execute function private.record_admin_activity();

-- Serialize with the existing submission writer. A stale browser may never
-- replace a newer draft or detach an uploaded file with a background save.
create function public.autosave_assignment_text(
  p_assignment uuid, p_student uuid, p_revision bigint, p_text text, p_links jsonb, p_receipt uuid
) returns bigint language plpgsql security invoker set search_path='' as $$
declare
  prior public.assignment_submissions%rowtype;
begin
  perform 1 from public.assignments where id=p_assignment and not is_multiple_choice
    and (allow_late or due_at is null or due_at >= clock_timestamp()) for update;
  if not found then return null; end if;
  select * into prior from public.assignment_submissions
    where assignment_id=p_assignment and student_id=p_student;
  if coalesce(prior.revision,0) is distinct from p_revision or prior.status in ('submitted','late','graded') then
    return null;
  end if;
  perform public.write_assignment_submission(p_assignment,p_student,
    jsonb_build_object('text',p_text,'links',p_links,'receipt',p_receipt,
      'files',coalesce(prior.content_json->'files','[]'::jsonb),
      'audio',coalesce(prior.content_json->'audio','[]'::jsonb)),false);
  return p_revision+1;
end;
$$;
revoke all on function public.autosave_assignment_text(uuid,uuid,bigint,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.autosave_assignment_text(uuid,uuid,bigint,text,jsonb,uuid) to service_role;
