"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { useFormStatus } from "react-dom";

export default function SandboxSubmit({ label, cancel }: { label: string; cancel?: boolean }) {
  const { pending } = useFormStatus();
  const { language } = useLanguage();
  const waiting = cancel
    ? (language === "ar" ? "جارٍ إيقاف التجديد…" : "Stopping renewal…")
    : (language === "ar" ? "جارٍ الاتصال بـ PayPal…" : "Connecting to PayPal…");
  return (
    <button type="submit" disabled={pending} aria-busy={pending}
      className={`w-full rounded-xl px-4 py-3 font-bold transition-colors disabled:opacity-60 ${
        cancel
          ? "border border-red-400 hover:bg-red-400/10"
          : "bg-[#ffc439] text-[#00256b] hover:bg-[#ffb922]"
      }`}>
      <span role="status">{pending ? waiting : label}</span>
    </button>
  );
}
