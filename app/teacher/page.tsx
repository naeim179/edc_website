import AppShell from "@/components/AppShell";
import TeacherDashboardContent from "@/components/TeacherDashboardContent";
import LoadFailure from "@/components/LoadFailure";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { allPages } from "@/lib/all-pages";
import { gradingQueue } from "@/lib/grading-queue";
import { getCourseStudentRoster } from "@/lib/course-student-roster";
import { academyDate, sessionsForDate } from "@/lib/lesson-schedule";

async function loadSchedule(teacherId: string, date: string) {
  const db = createAdminClient();
  const courses = await allPages((from, to) =>
    db
      .from("courses")
      .select(
        "id,title,course_type,group_day_of_week,group_start_time,group_end_time,course_instructors!inner(teacher_id)",
      )
      .eq("course_instructors.teacher_id", teacherId)
      .eq("is_published", true)
      .order("id")
      .range(from, to),
  );
  const roster = await getCourseStudentRoster(
    db,
    courses.filter((c) => c.course_type === "private").map((c) => c.id),
  );
  return sessionsForDate(courses, roster, date);
}

export default async function TeacherPage() {
  const user = await requireTeacher();
  const date = academyDate();
  const [sessions, queue] = await Promise.allSettled([
    loadSchedule(user.id, date),
    gradingQueue(user.id),
  ]);
  const pending =
    queue.status === "fulfilled"
      ? queue.value
          .filter((item) => item.waitingReview > 0)
          .sort((a, b) => (a.dueAt ?? "~").localeCompare(b.dueAt ?? "~"))
      : null;
  return (
    <AppShell>
      {(queue.status === "rejected" || sessions.status === "rejected") && <LoadFailure />}
      <TeacherDashboardContent
        date={date}
        sessions={sessions.status === "fulfilled" ? sessions.value : null}
        pending={pending}
      />
    </AppShell>
  );
}
