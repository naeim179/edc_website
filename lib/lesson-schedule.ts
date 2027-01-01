const academyCalendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Amman",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function academyDate(now = new Date()) {
  return academyCalendar.format(now);
}

export function validLessonDate(date: string) {
  const time = Date.parse(date + "T00:00:00Z");
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === date
  );
}

type Course = {
  id: string;
  title: string;
  course_type: string;
  group_day_of_week: number | null;
  group_start_time: string | null;
  group_end_time: string | null;
};
type Student = {
  courseId: string;
  studentId: string;
  name: string;
  enrolledAt: string;
  slots: { day: number; start: string; end: string }[];
};
export type Session = { courseId: string; title: string; start: string; end: string; student?: string };

export function sessionsForDate(courses: Course[], roster: Student[], date: string) {
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  const sessions: Session[] = [];
  for (const c of courses) {
    if (
      c.course_type === "group" &&
      c.group_day_of_week === day &&
      c.group_start_time &&
      c.group_end_time
    ) {
      sessions.push({
        courseId: c.id,
        title: c.title,
        start: c.group_start_time.slice(0, 5),
        end: c.group_end_time.slice(0, 5),
      });
    }
    if (c.course_type !== "private") continue;
    for (const student of roster) {
      if (student.courseId !== c.id || academyDate(new Date(student.enrolledAt)) > date) continue;
      for (const slot of student.slots) {
        if (slot.day === day)
          sessions.push({
            courseId: c.id,
            title: c.title,
            student: student.name,
            start: slot.start,
            end: slot.end,
          });
      }
    }
  }
  return sessions.sort((a, b) => a.start.localeCompare(b.start));
}

export function attendanceRows(
  course: Course,
  roster: Student[],
  date: string,
  history: { student_id: string; start_time: string; present: boolean }[],
) {
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  const group = sessionsForDate([course], [], date);
  const names = new Map(roster.map((s) => [s.studentId, s.name]));
  const rows = new Map<
    string,
    { studentId: string; name: string; start: string; present: boolean | null; archived: boolean }
  >();
  for (const s of roster) {
    if (s.courseId !== course.id || academyDate(new Date(s.enrolledAt)) > date) continue;
    const slots = course.course_type === "private" ? s.slots.filter((slot) => slot.day === day) : group;
    for (const slot of slots)
      rows.set(s.studentId + slot.start, {
        studentId: s.studentId,
        name: s.name,
        start: slot.start,
        present: null,
        archived: false,
      });
  }
  for (const mark of history) {
    const start = mark.start_time.slice(0, 5);
    const key = mark.student_id + start;
    rows.set(key, {
      studentId: mark.student_id,
      name: names.get(mark.student_id) ?? mark.student_id,
      start,
      present: mark.present,
      archived: !rows.has(key),
    });
  }
  return Array.from(rows.values()).sort(
    (a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name),
  );
}
