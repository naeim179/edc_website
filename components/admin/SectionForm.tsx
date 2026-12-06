"use client";

import {
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { useRouter } from "next/navigation";
import { createSection } from "@/app/actions/admin-sections";

export default function SectionForm({
  courseId,
}: {
  courseId: string;
}) {
  const router = useRouter();
  const { t } = useLanguage();
  const copy = t.sectionForm;

  const formRef =
    useRef<HTMLFormElement>(null);

  const [isPending, startTransition] =
    useTransition();

  const [message, setMessage] =
    useState<"titleRequired" | "createFailed" | "added" | null>(null);

  const [success, setSuccess] =
    useState(false);

  function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    const formData =
      new FormData(event.currentTarget);

    setMessage(null);

    startTransition(async () => {
      try {
        const result = await createSection(
          courseId,
          formData
        );

        setSuccess(result.success);
        setMessage(result.message);

        if (result.success) {
          formRef.current?.reset();

          router.refresh();
        }
      } catch {
        setSuccess(false);
        setMessage("createFailed");
      }
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="bg-[var(--brand-surface)] rounded-xl border p-5 space-y-4 text-start"
    >
      <div>
        <label
          htmlFor="section-title"
          className="block mb-2 font-bold text-[var(--brand-text)]"
        >
          {t.admin.sectionName}
        </label>

        <input
          id="section-title"
          name="title"
          placeholder={copy.example}
          className="w-full border rounded-lg p-3"
          required
          disabled={isPending}
        />
      </div>

      <p className="text-sm text-[var(--brand-text-muted)]">
        {copy.automaticOrder}
      </p>

      {message && (
        <div
          role={success ? "status" : "alert"}
          className={`rounded-xl px-4 py-3 text-sm font-bold ${
            success
              ? "bg-[var(--brand-success-bg)] text-[var(--brand-success)]"
              : "bg-[var(--brand-danger-bg)] text-[var(--brand-danger)]"
          }`}
        >
          {copy[message]}
        </div>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="bg-[#087a54] text-white px-5 py-3 rounded-lg font-bold disabled:opacity-50"
      >
        {isPending ? copy.adding : copy.add}
      </button>
    </form>
  );
}
