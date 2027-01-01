import type { SupabaseClient } from "@supabase/supabase-js";
import { allPages } from "@/lib/all-pages";

async function batches<T>(ids: string[], read: (batch: string[]) => Promise<T[]>) {
  const result: T[] = [];
  for (let i = 0; i < ids.length; i += 80) result.push(...(await read(ids.slice(i, i + 80))));
  return result;
}

export async function getCourseStudentRoster(db: SupabaseClient, courseIds: string[]) {
  const [enrollments, bookings] = await Promise.all([
    batches(courseIds, (batch) =>
      allPages((from, to) =>
        db
          .from("enrollments")
          .select("course_id,student_id,enrolled_at")
          .in("course_id", batch)
          .order("course_id")
          .order("student_id")
          .range(from, to),
      ),
    ),
    batches(courseIds, (batch) =>
      allPages((from, to) =>
        db
          .from("private_course_bookings")
          .select("id,course_id,student_id")
          .in("course_id", batch)
          .eq("status", "confirmed")
          .order("id")
          .range(from, to),
      ),
    ),
  ]);
  const [people, slots] = await Promise.all([
    batches([...new Set(enrollments.map((e) => String(e.student_id)))], (batch) =>
      allPages((from, to) =>
        db.from("profiles").select("id,full_name,username").in("id", batch).order("id").range(from, to),
      ),
    ),
    batches(
      bookings.map((b) => String(b.id)),
      (batch) =>
        allPages((from, to) =>
          db
            .from("private_booking_slots")
            .select("booking_id,day_of_week,start_time,end_time")
            .in("booking_id", batch)
            .order("booking_id")
            .order("day_of_week")
            .order("start_time")
            .range(from, to),
        ),
    ),
  ]);
  const names = new Map(people.map((p) => [p.id, String(p.full_name || p.username || "طالب")]));
  const owners = new Map(bookings.map((b) => [b.id, b.course_id + "/" + b.student_id]));
  const times = new Map<string, { day: number; start: string; end: string }[]>();
  for (const s of slots) {
    const key = owners.get(s.booking_id);
    if (!key) continue;
    const rows = times.get(key) ?? [];
    rows.push({
      day: Number(s.day_of_week),
      start: String(s.start_time).slice(0, 5),
      end: String(s.end_time).slice(0, 5),
    });
    times.set(key, rows);
  }
  return enrollments.map((e) => ({
    courseId: String(e.course_id),
    studentId: String(e.student_id),
    enrolledAt: String(e.enrolled_at),
    name: names.get(e.student_id) ?? "طالب",
    slots: times.get(e.course_id + "/" + e.student_id) ?? [],
  }));
}
