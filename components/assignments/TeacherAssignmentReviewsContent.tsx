"use client";

import Link from "next/link";
import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";

export type AssignmentItem = {
  id: string;
  title: string;
  courseId: string;
  courseTitle: string;
  dueAt: string | null;
  maxScore: number;
  totalSubmissions: number;
  waitingReview: number;
  graded: number;
};

export default function TeacherAssignmentReviewsContent({ assignments }: { assignments: AssignmentItem[] }) {
  const { language, t } = useLanguage();
  const copy = t.assignmentGrading;
  const ar = language === "ar";
  const [course, setCourse] = useState("");
  const [pending, setPending] = useState(true);
  const courses = Array.from(new Map(assignments.map(a => [a.courseId, a.courseTitle])))
    .sort((a, b) => a[1].localeCompare(b[1], language));
  const selected = assignments.filter(a => !course || course === a.courseId);
  const waiting = selected.filter(a => a.waitingReview > 0);
  const total = waiting.reduce((sum, a) => sum + a.waitingReview, 0);
  const dueTime = (a: AssignmentItem) => a.dueAt ? Date.parse(a.dueAt) : Infinity;
  const visible = pending ? waiting.sort((a, b) =>
    dueTime(a) - dueTime(b) || a.courseTitle.localeCompare(b.courseTitle, language)
    || a.title.localeCompare(b.title, language) || a.id.localeCompare(b.id)
  ) : selected;
  const date = new Intl.DateTimeFormat(ar ? "ar-JO" : "en-GB", {
    timeZone: "Asia/Amman", dateStyle: "medium", timeStyle: "short",
  });

  return (
    <div dir={ar ? "rtl" : "ltr"} className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6 text-[var(--brand-text)] sm:px-6">
      <header>
        <h1 className="text-3xl font-bold">{copy.pageTitle}</h1>
        <p className="mt-2 text-[var(--brand-text-muted)]">{copy.pageDescription}</p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex max-w-full flex-wrap gap-1 rounded-2xl bg-[var(--brand-ink-soft)] p-1">
          {[true, false].map(mode => (
            <button key={String(mode)} type="button" aria-pressed={pending === mode}
              onClick={() => setPending(mode)}
              className="min-h-11 rounded-xl px-4 font-bold text-[var(--brand-ink)] aria-pressed:bg-[var(--brand-ink)] aria-pressed:text-[var(--brand-on-ink)]">
              {mode ? (ar ? "بانتظار التصحيح" : "Needs grading") : (ar ? "كل الواجبات" : "All assignments")}
              {" "}({mode ? waiting.length : selected.length})
            </button>
          ))}
        </div>
        <select value={course} onChange={event => setCourse(event.target.value)}
          aria-label={ar ? "تصفية حسب الدورة" : "Filter by course"}
          className="min-h-11 w-full max-w-full rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] px-3 sm:w-64">
          <option value="">{ar ? "كل الدورات" : "All courses"}</option>
          {courses.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </div>

      <p role="status" className="text-sm text-[var(--brand-text-muted)]">
        {visible.length === 0
          ? (!assignments.length ? copy.noAssignments : ar ? "لا توجد تسليمات بانتظار التصحيح." : "No submissions waiting for grading.")
          : pending
            ? (ar ? `عدد التسليمات بانتظار التصحيح: ${total} · حسب موعد التسليم، الأقدم أولًا`
              : `Submissions to grade: ${total} · Earliest deadline first`)
            : copy.pageTitle + " · " + visible.length}
      </p>

      <div className="space-y-4">
        {visible.map(item => (
          <article key={item.id} className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 shadow-sm">
            <div className="min-w-0 flex-1 basis-60 break-words">
              <p className="text-sm font-bold text-[var(--brand-ink)]"><bdi>{item.courseTitle}</bdi></p>
              <h2 className="mt-1 text-xl font-bold"><bdi>{item.title}</bdi></h2>
              <p className="mt-2 text-sm text-[var(--brand-text-muted)]">
                {item.dueAt ? (
                  <>
                    {ar ? "موعد التسليم" : "Due"}{" "}
                    <time dateTime={item.dueAt}>{date.format(new Date(item.dueAt))}</time>
                    {ar ? " بتوقيت عمّان" : " Amman time"}
                  </>
                ) : (ar ? "بدون موعد تسليم" : "No deadline")}
              </p>
              <p className="mt-1 text-sm text-[var(--brand-text-muted)]">{copy.maxScore} · {item.maxScore}</p>
            </div>
            <div className="w-full space-y-3 sm:w-auto">
              <dl className="grid grid-cols-3 gap-2 text-center">
                {[[copy.waitingReview, item.waitingReview], [copy.graded, item.graded], [copy.submissions, item.totalSubmissions]].map(([label, count], index) => (
                  <div key={label} className={`rounded-xl px-2 py-2 ${index === 0 && count ? "bg-[var(--brand-warning-bg)] text-[var(--brand-warning)]" : "bg-[var(--brand-bg)]"}`}>
                    <dt className="text-xs">{label}</dt>
                    <dd className="text-lg font-bold">{count}</dd>
                  </div>
                ))}
              </dl>
              <Link href={`/teacher/assignment-submissions/${item.id}${pending ? "?pending=1" : ""}`}
                className="block rounded-xl bg-[var(--brand-ink)] px-4 py-3 text-center font-bold text-[var(--brand-on-ink)] hover:bg-[var(--brand-ink-hover)]">
                {pending ? (ar ? "بدء التصحيح" : "Start grading") : copy.reviewSubmissions}
                <span className="sr-only"> · {item.title}</span>
              </Link>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
