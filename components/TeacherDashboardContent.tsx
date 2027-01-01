"use client";
import Link from "next/link";
import { CalendarDays, ClipboardCheck, BookOpen } from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";
import type { Session } from "@/lib/lesson-schedule";
import type { AssignmentItem } from "@/components/assignments/TeacherAssignmentReviewsContent";

export default function TeacherDashboardContent({
  date,
  sessions,
  pending,
}: {
  date: string;
  sessions: Session[] | null;
  pending: AssignmentItem[] | null;
}) {
  const { language, t } = useLanguage();
  const ar = language === "ar";
  const label = (a: string, b: string) => (ar ? a : b);
  const card = "min-w-0 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5";
  const row =
    "flex flex-wrap items-center justify-between gap-3 border-t border-[var(--brand-border)] py-4 hover:underline";
  return (
    <div className="mx-auto max-w-6xl space-y-5" dir={ar ? "rtl" : "ltr"}>
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-br from-[#123d39] to-[#246957] p-6 text-white">
        <div>
          <h1 className="text-2xl font-bold">{label("لوحة المدرّس", "Teacher dashboard")}</h1>
          <p className="mt-2">
            {date} · {label("بتوقيت عمّان", "Amman time")}
          </p>
        </div>
        <Link
          href="/teacher/courses"
          className="flex items-center gap-2 rounded-xl border border-white/60 px-4 py-3 font-bold"
        >
          <BookOpen size={18} />
          {t.teacher.myCourses}
        </Link>
      </header>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className={card}>
          <h2 className="mb-4 flex items-center gap-2 text-xl font-bold">
            <CalendarDays size={22} />
            {label("حصص اليوم", "Today’s sessions")} · {sessions?.length ?? "—"}
          </h2>
          {sessions?.length === 0 && (
            <p>{label("ما عندك حصص مجدولة اليوم.", "No sessions scheduled today.")}</p>
          )}
          {sessions?.map((s, i) => (
            <Link
              key={i}
              className={row}
              href={`/teacher/courses/${s.courseId}/attendance?date=${date}`}
            >
              <div className="min-w-0 break-words">
                <strong>{s.title}</strong>
                <p className="mt-1 text-sm">
                  {s.student ?? label("مجموعة", "Group")} ·{" "}
                  <bdi dir="ltr">
                    {s.start}–{s.end}
                  </bdi>
                </p>
              </div>
              <span className="text-sm font-bold">{label("سجّل الحضور", "Take attendance")}</span>
            </Link>
          ))}
        </section>
        <section className={card}>
          <h2 className="mb-4 flex items-center gap-2 text-xl font-bold">
            <ClipboardCheck size={22} />
            {label("بانتظار التصحيح", "Awaiting grading")} ·{" "}
            {pending?.reduce((n, a) => n + a.waitingReview, 0) ?? "—"}
          </h2>
          {pending?.length === 0 && <p>{label("صحّحت كل التسليمات.", "All submissions are graded.")}</p>}
          {pending?.slice(0, 5).map((a) => (
            <Link key={a.id} className={row} href={`/teacher/assignment-submissions/${a.id}?pending=1`}>
              <div className="min-w-0 break-words">
                <strong>{a.title}</strong>
                <p className="mt-1 text-sm">{a.courseTitle}</p>
              </div>
              <b>{a.waitingReview}</b>
            </Link>
          ))}
          <Link href="/teacher/assignment-submissions" className="mt-3 inline-block font-bold underline">
            {label("كل التسليمات", "All submissions")}
          </Link>
        </section>
      </div>
    </div>
  );
}
