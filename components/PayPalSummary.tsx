import Image from "next/image";
import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";

type Props = {
  title: string;
  price: string;
  arabic: boolean;
  sandbox?: boolean;
  children: ReactNode;
};

export default function PayPalSummary({ title, price, arabic, sandbox, children }: Props) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8 sm:py-14">
      <section className="overflow-hidden rounded-3xl border border-[var(--brand-border)] bg-[var(--brand-surface)] text-[var(--brand-text)] shadow-lg">
        <header className="flex items-center justify-between gap-3 bg-[#f4f8ff] px-5 py-5 sm:px-8">
          <Image src="/payment-brands/paypal.png" alt="PayPal" width={100} height={26} unoptimized />
          {sandbox ? (
            <span className="rounded-full bg-[#ffebbd] px-3 py-1 text-xs font-bold text-[#724500]">
              {arabic ? "تجريبي · Sandbox" : "Sandbox"}
            </span>
          ) : (
            <span className="flex items-center gap-2 text-sm font-bold text-[#003087]">
              <LockKeyhole size={16} aria-hidden />{arabic ? "دفع آمن" : "Secure checkout"}
            </span>
          )}
        </header>
        <div className="p-5 sm:p-8">
          <p className="text-sm text-[var(--brand-text-muted)]">{arabic ? "اشتراك شهري" : "Monthly subscription"}</p>
          <h1 className="mt-1 text-2xl font-bold wrap-anywhere"><bdi>{title}</bdi></h1>
          <div className="my-5 flex flex-wrap items-baseline justify-between gap-2 rounded-2xl bg-[var(--brand-ink-soft)] p-4">
            <span>{arabic ? "المبلغ الشهري" : "Monthly total"}</span>
            <bdi dir="ltr" className="text-2xl font-extrabold tabular-nums">{price} USD</bdi>
          </div>
          {sandbox && (
            <p className="mb-5 text-sm leading-7 text-[var(--brand-text-muted)]">
              {arabic ? "استخدم حساب PayPal Sandbox الشخصي. الدفع تجريبي، بدون خصم حقيقي أو فتح محتوى الدورة." : "Use a personal PayPal Sandbox account. Test payments do not charge real money or unlock the course."}
            </p>
          )}
          <div className="space-y-4 text-sm leading-7 [&>[role]]:rounded-xl [&>[role]]:border [&>[role]]:border-[var(--brand-border)] [&>[role]]:p-3 [&>[role=alert]]:border-red-400 [&>a]:text-center [&>a]:font-bold [&>a]:underline-offset-4">
            {children}
          </div>
        </div>
      </section>
    </main>
  );
}
