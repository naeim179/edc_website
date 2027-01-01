import test from "node:test";
import assert from "node:assert/strict";
import { lessonPercent, nextActiveCourse } from "../lib/learning-progress.ts";
import { allPages } from "../lib/all-pages.ts";
import { getAdminDashboardStats } from "../lib/admin-dashboard.ts";

test("Learning progress is complete only after the last lesson and resume prioritizes accessible work", () => {
  assert.equal(lessonPercent(199, 200), 99);
  assert.equal(lessonPercent(200, 200), 100);
  assert.equal(lessonPercent(0, 0), 0);
  const expired = { accessActive: false, totalLessons: 20, progress: 25 };
  const active = { accessActive: true, totalLessons: 10, progress: 10 };
  assert.equal(nextActiveCourse([expired, { ...active, progress: 0 }, active]), active);
  assert.equal(nextActiveCourse([expired, { ...active, progress: 100 }]), null);
});

test("All 1,250 submissions from a course are included and partial results never look like missing work", async () => {
  const rows = Array.from({ length: 1250 }, (_, i) => [Math.floor(i / 250), i % 250]);
  const all = await allPages(async (a, b) => ({ data: rows.slice(a, b + 1), error: null }));
  assert.deepEqual(all, rows);
  await assert.rejects(
    allPages(async (a, b) =>
      a === 0
        ? { data: rows.slice(a, b + 1), error: null }
        : { data: null, error: { message: "offline" } },
    ),
  );
});
test("Distinguish zero totals from unavailable ones, and never query hidden counts", async () => {
  const counter = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    count: 0,
    error: null,
  };
  const seen = [];
  const stats = await getAdminDashboardStats(
    {
      from(table) {
        seen.push(table);
        return table === "courses" ? { ...counter, error: {} } : counter;
      },
    },
    { courses: true, students: true, enrollments: true, orders: false },
  );
  assert.equal(stats.courses, null);
  assert.equal(stats.students, 0);
  assert.equal(stats.pending, null);
  assert.ok(!seen.includes("orders"));
});

import {
  academyDate,
  validLessonDate,
  sessionsForDate,
  attendanceRows,
} from "../lib/lesson-schedule.ts";
test("Academy midnight, group days, individual slots and archived attendance", () => {
  const date = academyDate(new Date("2026-12-31T21:05:00Z"));
  assert.equal(date, "2027-01-01");
  assert.ok(validLessonDate(date));
  assert.ok(!validLessonDate("2027-02-29"));
  const group = {
    id: "g",
    title: "Group",
    course_type: "group",
    group_day_of_week: 5,
    group_start_time: "11:00:00",
    group_end_time: "12:00:00",
  };
  const individual = { id: "p", title: "Private", course_type: "private" };
  const student = {
    name: "Student",
    studentId: "s",
    courseId: "p",
    enrolledAt: "2026-12-01T00:00:00Z",
    slots: [
      { day: 5, start: "10:00", end: "11:00" },
      { day: 5, start: "14:00", end: "15:00" },
      { day: 0, start: "09:00", end: "10:00" },
    ],
  };
  const roster = [student, { ...student, courseId: "g" }];
  const sessions = sessionsForDate([individual, group], roster, date);
  assert.deepEqual(
    sessions.map((s) => s.start),
    ["10:00", "11:00", "14:00"],
  );
  const rows = attendanceRows(individual, roster, date, [
    { student_id: "s", start_time: "10:00:00", present: false },
    { student_id: "s", start_time: "09:00:00", present: true },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.present, r.archived]),
    [
      [true, true],
      [false, false],
      [null, false],
    ],
  );
  assert.equal(attendanceRows(group, roster, date, []).length, 1);
});
