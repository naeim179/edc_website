-- A new, disposable local database only. The harness creates it without a network.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'sizing' or exists(select 1 from auth.users) then
    raise exception 'Expected empty sizing fixture';
  end if;
end $$;
select pg_database_size(current_database()) as baseline_bytes \gset
\echo baseline_bytes :baseline_bytes
-- Student IDs are reproducible so pgbench can pick existing profiles.
insert into auth.users(id,email,raw_user_meta_data)
select md5('pupil'||n)::uuid, 'student'||n||'@example.test',
  jsonb_build_object('username','student'||n,'full_name','Learner '||n)
from generate_series(0,:students) n;
update public.profiles set role='teacher' where id=md5('pupil0')::uuid;
insert into courses(id,title,course_type,price,currency,is_published,is_free,max_students)
values(md5('group')::uuid,'Test course','group',25,'USD',true,false,500);
insert into course_instructors(course_id,teacher_id) values(md5('group')::uuid,md5('pupil0')::uuid);
insert into enrollments(id,course_id,student_id) select md5('enroll'||n)::uuid,md5('group')::uuid,md5('pupil'||n)::uuid from generate_series(1,:students)n;
insert into subscriptions(student_id,course_id,duration_months,status,amount,currency,expires_at)
select student_id,course_id,1,'active',25,'USD',now()+interval '30 days' from enrollments;
insert into conversations(id,student_id,teacher_id,course_id) select md5('chat'||n)::uuid,md5('pupil'||n)::uuid,md5('pupil0')::uuid,md5('group')::uuid from generate_series(1,:students)n;
insert into sections(id,course_id,title,order_index) values(md5('section')::uuid,md5('group')::uuid,'Course lessons',1);
insert into lessons(id,section_id,title,order_index) select md5('lesson'||n)::uuid,md5('section')::uuid,'Lesson '||n,n from generate_series(1,8*:months)n;
insert into lesson_progress(enrollment_id,lesson_id,is_completed,completed_at) select e.id,l.id,true,now() from enrollments e cross join lessons l;
insert into orders(user_id,course_id,amount,currency,status,payment_method,subscription_months,created_at)
select student_id,course_id,25,'USD','paid','cliq',1,now()-m*interval '1 month' from enrollments cross join generate_series(1,:months)m;
insert into assignments(id,course_id,title,instructions,is_published)
select md5('homework'||a)::uuid,md5('group')::uuid,'Practice '||a,'Write a paragraph',true from generate_series(0,:months*4)a;
insert into assignment_submissions(assignment_id,student_id,status,attempt_number,content_json,feedback,score,submitted_at)
select md5('homework'||a)::uuid,student_id,'graded',1,
 jsonb_build_object('text',repeat(md5(student_id::text||a),12),'files',jsonb_build_array(
 jsonb_build_object('name','exercise.pdf','path','submissions/'||course_id||'/'||md5('homework'||a)||'/'||student_id||'/'||gen_random_uuid()||'.pdf','size',350000,'type','application/pdf'))),
 'Instructor feedback on the submitted exercise',84,now()-a*interval '7 days'
 from enrollments cross join generate_series(1,:months*4)a;
-- Bulk-load historic chat without replaying historical notification and
-- rate-limit triggers. Re-enable before measurement or any benchmark.
alter table messages disable trigger user;
insert into messages(conversation_id,sender_id,content,created_at)
 select id,student_id,repeat(md5(id::text||m),5),now()-m*interval '1 day'
 from conversations cross join generate_series(1,:months*:messages)m;
alter table messages enable trigger user;
insert into storage.buckets(id,name,public) values('assignment-files','assignment-files',false) on conflict do nothing;
-- Objects are metadata only. File bytes belong to the separate storage quota.
insert into storage.objects(id,bucket_id,name,owner_id,metadata) select gen_random_uuid(),'assignment-files',
 'submissions/'||course_id||'/'||md5('homework'||a)||'/'||student_id||'/'||gen_random_uuid()||'.pdf',student_id::text,
 jsonb_build_object('size',350000,'mimetype','application/pdf','eTag',md5(student_id::text||a))
 from enrollments cross join generate_series(1,:months*:attachments)a;
commit;
analyze;
select 'growth_bytes',pg_database_size(current_database()) - :baseline_bytes;
select 'relation_bytes',schemaname,relname,pg_total_relation_size(relid) from pg_stat_user_tables order by 4 desc limit 10;
