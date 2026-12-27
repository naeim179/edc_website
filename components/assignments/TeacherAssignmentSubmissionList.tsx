"use client";

import type { AssignmentQuiz } from "@/lib/assignment-quiz";
import Link from "next/link";

import {
  useLanguage,
} from "@/components/LanguageProvider";

import AssignmentSubmissionReviewCard from "@/components/assignments/AssignmentSubmissionReviewCard";


type FileItem = {
  path: string;
  name: string;
  size: number;
  type: string;
  url: string | null;
};

type AudioItem =
  FileItem & {
    duration?:
      number;
  };


type Submission = {
  id: string;
  quizChoices?: number[];
  studentName: string;
  status: string;
  attemptNumber: number;
  submittedAt:
    string | null;
  text: string;
  links:
    string[];
  files:
    FileItem[];
  audio:
    AudioItem[];
  score:
    number | null;
  feedback:
    string | null;
};


export default function TeacherAssignmentSubmissionList({
  assignment,
  submissions,
  quiz,
  pendingOnly,
}: {
  pendingOnly: boolean;
  assignment: {
    id: string;
    title: string;
    courseTitle: string;
    maxScore: number;
  };

  submissions:
    Submission[];
  quiz?: AssignmentQuiz;
}) {
  const {
    language,
    t,
  } =
    useLanguage();

  const copy =
    t.assignmentGrading;

  return (
    <div
      dir={
        language ===
        "ar"
          ? "rtl"
          : "ltr"
      }
      className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8"
    >
      <Link
        href="/teacher/assignment-submissions"
        className="inline-flex text-sm font-bold text-[var(--brand-text-muted)] hover:text-[var(--brand-ink)]"
      >
        ←{" "}
        {
          copy.back
        }
      </Link>

      <div className="yw-page-banner yw-banner-clay rounded-[28px] bg-gradient-to-l from-[#123F39] via-[#1B4B43] to-[#28665B] p-6 text-white sm:p-8">
        <p className="text-sm font-bold text-white/75">
          {
            assignment.courseTitle
          }
        </p>

        <h1 className="mt-2 text-3xl font-bold">
          {
            assignment.title
          }
        </h1>

        <p className="mt-3 text-white/80">
          {
            copy.maxScore
          }
          :{" "}
          {
            assignment.maxScore
          }
        </p>
      </div>

      {pendingOnly && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">{copy.waitingReview} ({submissions.length})</h2>
          <Link href={`/teacher/assignment-submissions/${assignment.id}`}
            className="text-[var(--brand-ink)] underline underline-offset-4">
            {language === "ar" ? "عرض كل التسليمات" : "View all submissions"}
          </Link>
        </div>
      )}

      {submissions.length ===
      0 ? (
        <div className="rounded-[24px] border border-dashed border-[var(--brand-border)] bg-[var(--brand-surface)] p-10 text-center text-[var(--brand-text-muted)]">
          {
            pendingOnly
              ? (language === "ar" ? "لا توجد تسليمات أخرى بانتظار التصحيح." : "No more submissions to grade.")
              : copy.noSubmissions
          }
        </div>
      ) : (
        <div className="space-y-6">
          {submissions.map(
            (
              submission
            ) => quiz ? (
              <article key={submission.id} className="space-y-3 rounded-xl border border-[var(--brand-border)] p-4">
                <h2 className="font-bold">{submission.studentName} · {submission.score} / {assignment.maxScore}</h2>
                <p>{language === "ar" ? "تصحيح تلقائي" : "Automatically graded"}</p>
                <ol className="list-inside list-decimal space-y-2">
                  {quiz.questions.map((question, index) => (
                    <li key={index}>
                      {question.prompt}
                      <p>{language === "ar" ? "إجابة الطالب" : "Student answer"} · {question.options[submission.quizChoices?.[index] ?? -1] ?? "—"}</p>
                      <p>{language === "ar" ? "الإجابة الصحيحة" : "Correct answer"} · {question.options[question.correct ?? -1] ?? "—"}</p>
                    </li>
                  ))}
                </ol>
              </article>
            ) : (
              <AssignmentSubmissionReviewCard
                key={
                  submission.id
                }
                assignmentId={
                  assignment.id
                }
                maxScore={
                  assignment.maxScore
                }
                submission={
                  submission
                }
              />
            )
          )}
        </div>
      )}
    </div>
  );
}
