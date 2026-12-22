"use client";

import { useFormStatus } from "react-dom";

export default function SandboxSubmit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending}
      className="rounded-lg bg-[#003087] px-4 py-2 text-white disabled:opacity-60">
      {label}
    </button>
  );
}
