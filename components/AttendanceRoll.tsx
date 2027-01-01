"use client";
import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { recordAttendance } from "@/app/actions/attendance";
import type { attendanceRows } from "@/lib/lesson-schedule";

export default function AttendanceRoll({
  courseId,
  date,
  rows,
}: {
  courseId: string;
  date: string;
  rows: ReturnType<typeof attendanceRows>;
}) {
  const ar = useLanguage().language === "ar";
  const [marks, setMarks] = useState(rows);
  const [status, setStatus] = useState<Record<number, "saving" | "error" | "done">>({});
  const count = (value: boolean | null) => marks.filter((m) => m.present === value).length;
  async function mark(i: number, present: boolean) {
    if (status[i] === "saving") return;
    setStatus((s) => ({ ...s, [i]: "saving" }));
    try {
      const { studentId, start } = rows[i];
      if (!(await recordAttendance(courseId, studentId, date, start, present))) throw new Error();
      setMarks((old) => old.map((row, j) => (i === j ? { ...row, present } : row)));
      setStatus((s) => ({ ...s, [i]: "done" }));
    } catch {
      setStatus((s) => ({ ...s, [i]: "error" }));
    }
  }
  if (!marks.length)
    return (
      <p>
        {ar
          ? "لا يوجد طلاب بحصص مجدولة أو مسجّلة في هذا التاريخ."
          : "No scheduled or recorded attendance for this date."}
      </p>
    );
  return (
    <section className="space-y-3">
      <p className="font-bold">
        {date} · {ar ? "حاضر" : "Present"} {count(true)} · {ar ? "غائب" : "Absent"} {count(false)} ·{" "}
        {ar ? "لم يُسجّل" : "Unmarked"} {count(null)}
      </p>
      {marks.map((row, i) => (
        <article
          key={row.studentId + row.start}
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-4"
        >
          <h2 className="min-w-0 break-words font-bold">
            {row.name} · <bdi>{row.start}</bdi>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <span aria-live="polite" className="text-sm">
              {status[i] === "saving"
                ? ar
                  ? "جارٍ الحفظ…"
                  : "Saving…"
                : status[i] === "error"
                  ? ar
                    ? "تعذّر تأكيد الحفظ. حدّث الصفحة وتحقّق."
                    : "Save unconfirmed. Reload to check."
                  : row.archived
                    ? ar
                      ? "سجل سابق"
                      : "Archived"
                    : status[i] === "done"
                      ? ar
                        ? "تم الحفظ"
                        : "Saved"
                      : row.present === null
                        ? ar
                          ? "لم يُسجّل"
                          : "Unmarked"
                        : ""}
            </span>
            {[true, false].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={row.present === value}
                disabled={row.archived || status[i] === "saving"}
                onClick={() => mark(i, value)}
                className={`rounded-xl border px-4 py-3 font-bold ${row.present === value ? (value ? "bg-emerald-800 text-white" : "bg-rose-800 text-white") : "border-[var(--brand-border)]"}`}
              >
                {row.present === value && <span aria-hidden="true">✓ </span>}
                {value ? (ar ? "حاضر" : "Present") : ar ? "غائب" : "Absent"}
              </button>
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
