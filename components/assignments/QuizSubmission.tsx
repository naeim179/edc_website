"use client";

import { useEffect, useSyncExternalStore, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import { submitAssignmentQuiz } from "@/app/actions/assignment-submissions";
import { formatAssignmentDate } from "@/lib/format-assignment-date";
import type { AssignmentQuiz } from "@/lib/assignment-quiz";

const subscribe = () => () => {};

export default function QuizSubmission({
  version,
  studentId,
  assignment,
  quiz,
  submission,
  closed,
}: {
  version: string;
  studentId: string;
  assignment: {
    id: string;
    title: string;
    instructions: string;
    maxScore: number;
    dueAt: string | null;
  };
  quiz: AssignmentQuiz;
  submission: { choices: number[]; score: number | null } | null;
  closed: boolean;
}) {
  const { language } = useLanguage();
  const router = useRouter();
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, startTransition] = useTransition();
  const text = (ar: string, en: string) => (language === "ar" ? ar : en);

  const key = `quiz-draft:${studentId}:${assignment.id}`;
  const [edited, setDraft] = useState<Record<string, number> | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  let draft: Record<string, number> = edited ?? {};
  if (!edited && raw && !closed && !submission) {
    try {
      const saved = JSON.parse(raw);
      if (saved?.version === version && saved.choices) draft = saved.choices;
    } catch {
      /* Ignore invalid local drafts. */
    }
  }
  useEffect(() => {
    if (closed || submission || submitted) {
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* Storage is optional. */
      }
    }
  }, [key, closed, submission, submitted]);

  function choose(index: number, option: number) {
    const choices = { ...draft, [index]: option };
    setDraft(choices);
    try {
      sessionStorage.setItem(key, JSON.stringify({ version, choices }));
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData();
    const values = new FormData(event.currentTarget);
    for (const [index] of quiz.questions.entries()) {
      form.append("quiz_choice", String(values.get(`quiz-${index}`) ?? ""));
    }
    setError("");
    startTransition(async () => {
      try {
        const result = await submitAssignmentQuiz(assignment.id, form);
        if (result === "submitted" || result === "already_submitted") {
          try {
            sessionStorage.removeItem(key);
          } catch {
            /* Storage is optional. */
          }
          setSubmitted(true);
          router.refresh();
        } else {
          if (result === "closed") router.refresh();
          setError(
            result === "invalid"
              ? text("اختَر إجابة لكل سؤال.", "Choose one answer for every question.")
              : result === "closed"
                ? text("انتهى وقت التسليم.", "The deadline has passed.")
                : text(
                    "تعذّر التسليم. تحقّق من وصولك للدورة.",
                    "Could not submit. Check your course access.",
                  ),
          );
        }
      } catch {
        setError(
          text(
            "تعذّر تأكيد التسليم. حدّث الصفحة وتحقّق من النتيجة.",
            "Submission could not be confirmed. Refresh to check your result.",
          ),
        );
      }
    });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">{assignment.title}</h1>
      {assignment.instructions && <p className="whitespace-pre-wrap">{assignment.instructions}</p>}
      {assignment.dueAt && (
        <p>
          {text("موعد الإغلاق", "Deadline")} · {formatAssignmentDate(assignment.dueAt, language)}
        </p>
      )}
      {submission ? (
        <div className="rounded-xl border border-[var(--brand-border)] p-4" role="status">
          <p className="font-bold">
            {text("علامتك", "Your score")} {submission.score} / {assignment.maxScore}
          </p>
          {quiz.reveal_mode === "after_close" &&
            quiz.questions.every((question) => question.correct === undefined) && (
              <>
                <p>
                  {text(
                    "تظهر الإجابات الصحيحة بعد إغلاق الواجب.",
                    "Correct answers appear after the deadline.",
                  )}
                </p>
                <button type="button" onClick={() => router.refresh()} className="mt-2 underline">
                  {text("تحديث النتيجة", "Refresh result")}
                </button>
              </>
            )}
        </div>
      ) : (
        <p>
          {closed
            ? text("انتهى وقت التسليم.", "The deadline has passed.")
            : text(
                "اختَر إجابة واحدة لكل سؤال. عندك محاولة واحدة.",
                "Choose one answer for each question. You have one attempt.",
              )}
        </p>
      )}
      {!closed && !submission && (
        <p className="text-sm" role="status">
          {unavailable
            ? text("تعذّر حفظ الاختيارات في هذا المتصفح.", "Browser draft storage unavailable.")
            : text(
                "تُحفظ اختياراتك في هذا التبويب حتى تغلقه. تُحسب المحاولة عند التسليم فقط.",
                "Selections survive reloads in this tab until you close it. Only submitting counts as an attempt.",
              )}
        </p>
      )}
      <form onSubmit={submit} className="space-y-4">
        {quiz.questions.map((question, index) => (
          <fieldset
            key={`${index}:${submission ? "submitted" : "open"}`}
            disabled={closed || Boolean(submission) || pending || submitted}
            className="space-y-2 rounded-xl border border-[var(--brand-border)] p-4"
          >
            <legend className="px-2 font-bold">
              {index + 1}. {question.prompt}
            </legend>
            {question.options.map((option, optionIndex) => (
              <label
                key={optionIndex}
                className="flex items-start gap-3 rounded-lg border border-[var(--brand-border)] px-3 py-2"
              >
                <input
                  type="radio"
                  name={`quiz-${index}`}
                  value={optionIndex}
                  required={!closed && !submission}
                  checked={(submission ? submission.choices[index] : draft[index]) === optionIndex}
                  onChange={() => choose(index, optionIndex)}
                  className="mt-1"
                />
                <span>
                  {option}
                  {submission?.choices[index] === optionIndex && (
                    <span className="ms-2 text-sm">{text("إجابتك", "Your answer")}</span>
                  )}
                  {question.correct === optionIndex && (
                    <strong className="ms-2 text-sm">{text("الإجابة الصحيحة", "Correct answer")}</strong>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        ))}
        {error && <p role="alert">{error}</p>}
        {!closed && !submission && (
          <button
            disabled={pending || submitted}
            type="submit"
            className="rounded-xl bg-[var(--brand-ink)] px-5 py-3 font-bold text-[var(--brand-on-ink)] disabled:opacity-50"
          >
            {pending || submitted
              ? text("جارٍ التحقق من التسليم…", "Confirming submission…")
              : text("سلّم الواجب", "Submit assignment")}
          </button>
        )}
      </form>
    </div>
  );
}
