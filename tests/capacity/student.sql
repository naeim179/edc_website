\set learner random(1, :students)
\set mode random(1, 10)
begin;
select set_config('request.jwt.claim.sub',md5('pupil'||:learner)::uuid::text,true);
\if :mode <= 2
  select public.write_assignment_submission(md5('homework0')::uuid,md5('pupil'||:learner)::uuid,
    jsonb_build_object('text','Save a draft','files','[]'::jsonb,'links','[]'::jsonb,'audio','[]'::jsonb),false);
\else
  set local role authenticated;
  select expires_at from subscriptions where student_id=auth.uid() and course_id=md5('group')::uuid;
  select id,status from orders where user_id=auth.uid() order by created_at desc limit 5;
  select id,status,score from assignment_submissions where student_id=auth.uid() order by submitted_at desc limit 10;
  select id,content from messages where conversation_id=md5('chat'||:learner)::uuid order by created_at desc limit 20;
\endif
commit;
