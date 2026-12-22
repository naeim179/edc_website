alter table public.assignments
  add column is_multiple_choice boolean not null default false;

create table private.assignment_quizzes (
  assignment_id uuid primary key references public.assignments(id) on delete cascade,
  reveal_mode text not null check (reveal_mode in ('after_submit', 'after_close')),
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 30)
);

alter table private.assignment_quizzes enable row level security;
revoke all on private.assignment_quizzes from public, anon, authenticated, service_role;

create function public.create_multiple_choice_assignment(
  p_course_id uuid, p_teacher_id uuid, p_target_student_id uuid, p_title text, p_instructions text,
  p_due_at timestamptz, p_max_score numeric, p_reveal_mode text, p_questions jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  assignment_id uuid;
begin
  if p_reveal_mode = 'after_close' and (p_due_at is null or p_due_at <= statement_timestamp()) then
    raise exception 'QUIZ_DEADLINE_REQUIRED';
  end if;
  insert into public.assignments (
    course_id, created_by, target_student_id, title, instructions, due_at, max_score,
    max_attempts, allow_late, is_multiple_choice, is_published
  ) values (
    p_course_id, p_teacher_id, p_target_student_id, p_title, p_instructions, p_due_at, p_max_score,
    1, false, true, true
  ) returning id into assignment_id;
  insert into private.assignment_quizzes values (assignment_id, p_reveal_mode, p_questions);
  return assignment_id;
end;
$$;
revoke all on function public.create_multiple_choice_assignment(uuid,uuid,uuid,text,text,timestamptz,numeric,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.create_multiple_choice_assignment(uuid,uuid,uuid,text,text,timestamptz,numeric,text,jsonb)
  to service_role;

-- Block legacy draft, submission and manual-grading writers for quizzes.
create function private.guard_quiz_submission()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.assignments a where a.id = new.assignment_id and a.is_multiple_choice) then
    if tg_op = 'UPDATE' or new.status <> 'graded' or new.attempt_number <> 1 or new.score is null then
      raise exception 'QUIZ_SUBMISSION_LOCKED';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_quiz_submission before insert or update on public.assignment_submissions
for each row execute function private.guard_quiz_submission();

create function public.submit_assignment_quiz(p_assignment_id uuid, p_choices integer[])
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_student_id uuid := auth.uid();
  assignment public.assignments%rowtype;
  questions jsonb;
  question_count integer;
  correct_count integer;
  checked_at timestamptz;
begin
  if v_student_id is null then return 'unavailable'; end if;

  select * into assignment from public.assignments a where a.id = p_assignment_id for share;
  if not found or not assignment.is_multiple_choice or not assignment.is_published or
     (assignment.target_student_id is not null and assignment.target_student_id <> v_student_id) then
    return 'unavailable';
  end if;

  perform 1 from public.subscriptions s where s.student_id = v_student_id and s.course_id = assignment.course_id for share;
  perform 1 from public.enrollments e where e.student_id = v_student_id and e.course_id = assignment.course_id for share;
  checked_at := clock_timestamp();
  if not private.student_can_work_on_course(v_student_id, assignment.course_id, checked_at) then
    return 'unavailable';
  end if;
  if exists (select 1 from public.assignment_submissions s where s.assignment_id = p_assignment_id and s.student_id = v_student_id) then
    return 'already_submitted';
  end if;
  if assignment.due_at is not null and checked_at >= assignment.due_at then
    return 'closed';
  end if;

  select q.questions into questions from private.assignment_quizzes q where q.assignment_id = p_assignment_id;
  question_count := jsonb_array_length(questions);
  if question_count is null or cardinality(p_choices) is distinct from question_count or
     coalesce(array_ndims(p_choices), 0) <> 1 or array_lower(p_choices, 1) <> 1 or
     exists (select 1 from unnest(p_choices) choice where choice is null or choice not between 0 and 3) then
    return 'invalid';
  end if;
  select count(*) into correct_count
  from jsonb_array_elements(questions) with ordinality as q(item, n)
  where (q.item->>'correct')::integer = p_choices[q.n::integer];

  insert into public.assignment_submissions (
    assignment_id, student_id, content_json, status, attempt_number, score, submitted_at, graded_at, revision
  ) values (
    p_assignment_id, v_student_id, jsonb_build_object('quiz_choices', p_choices), 'graded', 1,
    round(assignment.max_score * correct_count / question_count, 2), checked_at, checked_at, 1
  ) on conflict on constraint assignment_submissions_assignment_id_student_id_key do nothing;
  return case when found then 'submitted' else 'already_submitted' end;
end;
$$;

create function public.read_assignment_quiz(p_assignment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  assignment public.assignments%rowtype;
  submission public.assignment_submissions%rowtype;
  quiz private.assignment_quizzes%rowtype;
  caller uuid := auth.uid();
  can_manage boolean;
  reveal boolean;
begin
  if caller is null then return null; end if;
  select * into assignment from public.assignments where id = p_assignment_id;
  if not found or not assignment.is_multiple_choice then return null; end if;
  can_manage := public.assignment_can_manage_course_text(assignment.course_id::text);
  if not can_manage and not public.assignment_can_view_assignment_text(p_assignment_id::text) then return null; end if;
  select * into quiz from private.assignment_quizzes where assignment_id = p_assignment_id;
  if not found then return null; end if;
  select * into submission from public.assignment_submissions
    where assignment_id = p_assignment_id and student_id = caller;
  reveal := can_manage or (
    submission.submitted_at is not null
    and (quiz.reveal_mode = 'after_submit' or statement_timestamp() >= assignment.due_at)
  );
  return jsonb_build_object(
    'reveal_mode', quiz.reveal_mode,
    'closed', assignment.due_at is not null and statement_timestamp() >= assignment.due_at,
    'questions', case when reveal then quiz.questions else (
      select jsonb_agg(q.item - 'correct' order by q.n)
      from jsonb_array_elements(quiz.questions) with ordinality as q(item, n)
    ) end
  );
end;
$$;

revoke all on function public.read_assignment_quiz(uuid), public.submit_assignment_quiz(uuid,integer[])
  from public, anon;
grant execute on function public.read_assignment_quiz(uuid), public.submit_assignment_quiz(uuid,integer[])
  to authenticated;
