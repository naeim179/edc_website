"use client";

import { useState } from "react";

const inputClass = "w-full rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] px-3 py-2 text-[var(--brand-text)]";

export default function QuizAuthorFields({ isArabic, onRevealChange }: {
  isArabic: boolean;
  onRevealChange: (afterClose: boolean) => void;
}) {
  const [questionIds, setQuestionIds] = useState([0]);
  const [nextId, setNextId] = useState(1);
  const text = (ar: string, en: string) => isArabic ? ar : en;

  return (
    <section className="space-y-4">
      <label className="block space-y-2 font-bold">
        {text("إظهار الإجابات الصحيحة", "Show correct answers")}
        <select name="quiz_reveal" defaultValue="after_submit" className={inputClass}
          onChange={(event) => onRevealChange(event.target.value === "after_close")}>
          <option value="after_submit">{text("بعد التسليم مباشرة", "Immediately after submission")}</option>
          <option value="after_close">{text("بعد إغلاق الواجب", "After the deadline")}</option>
        </select>
      </label>
      <p className="text-sm text-[var(--brand-text-muted)]">
        {text("محاولة واحدة وتصحيح تلقائي. إذا حدّدت موعد إغلاق، يتوقف التسليم عنده.", "One attempt, automatically graded. If a deadline is set, submissions close at that time.")}
      </p>
      {questionIds.map((id, index) => (
        <fieldset key={id} className="space-y-3 rounded-xl border border-[var(--brand-border)] p-4">
          <legend className="px-1 font-bold">{text("سؤال", "Question")} {index + 1}</legend>
          <label className="block space-y-1">
            {text("نص السؤال", "Question text")}
            <textarea name="quiz_prompt" rows={2} required maxLength={1000} className={inputClass} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((option) => (
              <label key={option} className="block space-y-1">
                {text("الخيار", "Option")} {option + 1}
                <input name="quiz_option" required maxLength={400} className={inputClass} />
              </label>
            ))}
          </div>
          <label className="block space-y-1">
            {text("الإجابة الصحيحة", "Correct option")}
            <select name="quiz_correct" className={inputClass} defaultValue="" required>
              <option value="" disabled>{text("اختَر الإجابة", "Choose the answer")}</option>
              {[0, 1, 2, 3].map((option) => (
                <option key={option} value={option}>{text("الخيار", "Option")} {option + 1}</option>
              ))}
            </select>
          </label>
          {questionIds.length > 1 && (
            <button type="button" className="underline" onClick={() => setQuestionIds(ids => ids.filter(value => value !== id))}>
              {text("حذف السؤال", "Remove question")}
            </button>
          )}
        </fieldset>
      ))}
      <button type="button" className="rounded-xl border border-[var(--brand-border)] px-4 py-2 font-bold disabled:opacity-50"
        disabled={questionIds.length >= 30} onClick={() => {
          setQuestionIds(ids => [...ids, nextId]);
          setNextId(id => id + 1);
        }}>
        {text("إضافة سؤال", "Add question")}
      </button>
    </section>
  );
}
