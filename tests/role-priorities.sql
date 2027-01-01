\set ON_ERROR_STOP on
begin;
do $$
declare
  task uuid:=gen_random_uuid();
  teacher uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid();
  student uuid:=gen_random_uuid(); course uuid:=gen_random_uuid(); enrollment uuid:=gen_random_uuid();
  today date:=(now() at time zone 'Asia/Amman')::date;
begin
  insert into auth.users(id,email) values (teacher,'attendance@example.test'),(outsider,'other@example.test'),
    (student,'student@example.test'),(admin_id,'admin@example.test');
  update public.profiles set role='teacher' where id in (teacher,outsider);
  update public.profiles set role='admin' where id=admin_id;
  insert into public.courses(id,title,price,course_type,is_published,group_day_of_week,group_start_time,group_end_time)
    values(course,'Group',0,'group',true,extract(dow from today),'11:00','12:00');
  insert into public.course_instructors(course_id,teacher_id) values(course,teacher);
  insert into public.enrollments(id,course_id,student_id) values(enrollment,course,student);
  if not public.mark_course_attendance(teacher,course,student,today,'11:00',true)
    or not public.mark_course_attendance(teacher,course,student,today,'11:00',false)
    or public.mark_course_attendance(outsider,course,student,today,'11:00',true)
    or public.mark_course_attendance(teacher,course,student,today,'10:00',true)
    or public.mark_course_attendance(teacher,course,student,today+7,'11:00',true)
    or public.mark_course_attendance(teacher,course,outsider,today,'11:00',true)
    or public.mark_course_attendance(teacher,course,student,today-7,'11:00',true)
    then raise exception 'Invalid attendance authorization or timing'; end if;
  if (select count(*) from public.lesson_attendance where course_id=course)<>1
    or (select present from public.lesson_attendance where course_id=course)
    then raise exception 'Attendance correction failed'; end if;
  if has_table_privilege('authenticated','public.lesson_attendance','select')
    or has_table_privilege('anon','public.lesson_attendance','insert')
    or has_table_privilege('authenticated','public.admin_activity','select')
    or has_table_privilege('authenticated','public.admin_activity','insert')
    or has_table_privilege('service_role','public.admin_activity','delete')
    or has_function_privilege('authenticated','public.mark_course_attendance(uuid,uuid,uuid,date,time,boolean)','execute')
    then raise exception 'Excess role permissions'; end if;
  update public.courses set is_free=true where id=course;
  insert into public.assignments(id,course_id,title,is_published) values(task,course,'Exercise',true);
  perform public.write_assignment_submission(task,student,'{"text":"original","files":[{"name":"attachment.txt"}]}',false);
  if public.autosave_assignment_text(task,student,1,'fresh','[]',gen_random_uuid()) is distinct from 2 then raise exception 'First save failed'; end if;
  if public.autosave_assignment_text(task,student,1,'stale','[]',gen_random_uuid()) is not null then
    raise exception 'Draft revision was ignored';
  end if;
  if not exists (select 1 from public.assignment_submissions where assignment_id=task and attempt_number=0
      and content_json->>'text'='fresh' and content_json#>>'{files,0,name}'='attachment.txt')
    then raise exception 'Lost attachment or consumed attempt'; end if;
  perform public.write_assignment_submission(task,student,'{"text":"final"}',true);
  if public.autosave_assignment_text(task,student,3,'overwrite','[]',gen_random_uuid()) is not null
    then raise exception 'Autosave replaced submission'; end if;
  perform set_config('request.headers',jsonb_build_object('x-academy-admin',admin_id)::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.sub',student::text,true);
  update public.courses set title='Ignore this change' where id=course;
  if exists(select 1 from public.admin_activity where target_id=course) then raise exception 'Trusted an end-user header'; end if;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform set_config('request.jwt.claim.sub','',true);
  update public.courses set title='Never log this title' where id=course;
  if not exists(select 1 from public.admin_activity a where actor_id=admin_id and target_id=course
    and operation='edit' and 'title'=any(changed_fields) and to_jsonb(a)::text not like '%Never log%')
    then raise exception 'Missing or unsafe edit history'; end if;
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  insert into public.subscriptions(course_id,student_id,duration_months,amount,currency,status,expires_at,auto_renew)
    values(course,student,1,20,'USD','active',now()+interval '1 month',true);
  update public.subscriptions set auto_renew=false where course_id=course;
  delete from public.courses where id=course;
  if not exists(select 1 from public.admin_activity where actor_id=admin_id and target_id=course and operation='delete')
    or not exists(select 1 from public.admin_activity where actor_id=admin_id and entity='subscriptions' and operation='cancel')
    then raise exception 'Missing delete/cancellation history'; end if;
end;
$$;
rollback;
