"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

const intervals = [3000, 5000, 8000, 13000, 21000];

export default function CheckoutStatusRefresh({ label }: { label: string }) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [refreshing, startTransition] = useTransition();

  useEffect(() => {
    if (refreshing || attempt >= intervals.length) return;
    const timeout = window.setTimeout(() => {
      setAttempt(attempt + 1);
      startTransition(() => router.refresh());
    }, intervals[attempt]);
    return () => window.clearTimeout(timeout);
  }, [attempt, refreshing, router]);

  return (
    <button type="button" disabled={refreshing} onClick={() => startTransition(() => router.refresh())}
      className="rounded-xl border border-[var(--brand-border)] px-5 py-3 font-bold text-[var(--brand-ink)] disabled:opacity-50">
      {label}
    </button>
  );
}
