"use client";
import { useLanguage } from "@/components/LanguageProvider";

export default function LoadFailure() {
  const ar = useLanguage().language === "ar";
  return (
    <div
      role="alert"
      className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-6"
    >
      <p>
        {ar
          ? "تعذّر تحميل البيانات الآن. تأكد من اتصالك وأعد المحاولة."
          : "Could not load data. Check your connection and try again."}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-3 font-bold underline"
      >
        {ar ? "إعادة المحاولة" : "Retry"}
      </button>
    </div>
  );
}
