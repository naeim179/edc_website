import Link from "next/link";
import { notFound } from "next/navigation";
import AppShell from "@/components/AppShell";
import AttendanceRoll from "@/components/AttendanceRoll";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { createAdminClient } from "@/lib/supabase/admin";
import { allPages } from "@/lib/all-pages";
import { getCourseStudentRoster } from "@/lib/course-student-roster";
import { academyDate, attendanceRows, validLessonDate } from "@/lib/lesson-schedule";
import { getServerLanguage } from "@/lib/i18n/server";

export default async function AttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const user = await requireTeacher();
  const { id } = await params;
  const { date = academyDate() } = await searchParams;
  if (typeof date !== "string" || !validLessonDate(date) || date > academyDate()) notFound();
  const db = createAdminClient();
  const { data: course, error } = await db
    .from("courses")
    .select(
      "id,title,course_type,group_day_of_week,group_start_time,group_end_time,course_instructors!inner(teacher_id)",
    )
    .eq("id", id)
    .eq("course_instructors.teacher_id", user.id)
    .maybeSingle();
  if (error) throw new Error("Unable to load attendance");
  if (!course) notFound();
  const [roster, history, language] = await Promise.all([
    getCourseStudentRoster(db, [id]),
    allPages((from, to) =>
      db
        .from("lesson_attendance")
        .select("student_id,start_time,present")
        .eq("course_id", id)
        .eq("session_date", date)
        .order("student_id")
        .order("start_time")
        .range(from, to),
    ),
    getServerLanguage(),
  ]);
  const ar = language === "ar";
  return (
    <AppShell>
      <div dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-4xl space-y-5">
        <Link href={`/teacher/courses/${id}`} className="underline">
          {ar ? "العودة للدورة" : "Back to course"}
        </Link>
        <h1 className="text-2xl font-bold">
          {ar ? "سجل الحضور" : "Attendance"} · {course.title}
        </h1>
        <form key={date} method="get" className="flex flex-wrap items-end gap-3">
          <label className="space-y-2">
            <span className="block">{ar ? "تاريخ الحصة بتوقيت عمّان" : "Session date in Amman"}</span>
            <input
              name="date"
              type="date"
              required
              defaultValue={date}
              max={academyDate()}
              className="rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] px-4 py-3"
            />
          </label>
          <button className="rounded-xl border border-[var(--brand-border)] px-5 py-3 font-bold">
            {ar ? "عرض السجل" : "View register"}
          </button>
        </form>
        <AttendanceRoll
          key={id + date}
          courseId={id}
          date={date}
          rows={attendanceRows(course, roster, date, history)}
        />
      </div>
    </AppShell>
  );
}
