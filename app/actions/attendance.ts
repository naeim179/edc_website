"use server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { createAdminClient } from "@/lib/supabase/admin";
import { academyDate, validLessonDate } from "@/lib/lesson-schedule";

export async function recordAttendance(
  courseId: string,
  studentId: string,
  date: string,
  start: string,
  present: boolean,
) {
  const teacher = await requireTeacher();
  if (
    typeof present !== "boolean" ||
    !validLessonDate(date) ||
    date > academyDate() ||
    !/^\d\d:\d\d$/.test(start)
  )
    return false;
  const { data, error } = await createAdminClient().rpc("mark_course_attendance", {
    p_teacher: teacher.id,
    p_course: courseId,
    p_student: studentId,
    p_date: date,
    p_start: start,
    p_present: present,
  });
  return !error && data === true;
}
