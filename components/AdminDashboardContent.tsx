"use client";

import Link from "next/link";
import {
  ArrowUpLeft,
  ArrowUpRight,
  BookOpen,
  Users,
  GraduationCap,
  CreditCard,
  LockKeyhole,
} from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";
import type { DashboardAccess, DashboardStats } from "@/lib/admin-dashboard";

export default function AdminDashboardContent({
  show,
  stats,
  superAdmin,
}: {
  show: DashboardAccess;
  stats: DashboardStats;
  superAdmin: boolean;
}) {
  const { language, t } = useLanguage();
  const ar = language === "ar";
  const Arrow = ar ? ArrowUpLeft : ArrowUpRight;
  const text = (a: string, b: string) => (ar ? a : b);
  const settled = stats.paid === null || stats.failed === null ? null : stats.paid + stats.failed;
  const cards = [
    {
      visible: show.courses,
      icon: BookOpen,
      label: t.admin.courses,
      value: stats.courses,
      href: "/admin/courses",
      hint: t.admin.totalCourses,
    },
    {
      visible: show.students,
      icon: Users,
      label: t.admin.students,
      value: stats.students,
      href: "/admin/students",
      hint: t.admin.registeredStudents,
    },
    {
      visible: show.enrollments,
      icon: GraduationCap,
      label: t.admin.enrollments,
      value: stats.enrollments,
      href: "/admin/students",
      hint: t.admin.courseEnrollments,
    },
    {
      visible: show.orders,
      icon: CreditCard,
      label: text("عمليات الدفع المحسومة", "Settled attempts"),
      value: settled,
      href: "/admin/orders",
      hint: `${stats.paid ?? "—"} ${t.admin.successful} · ${stats.failed ?? "—"} ${t.admin.failed}`,
    },
  ].filter((c) => c.visible);
  const shortcuts = [
    {
      visible: show.courses,
      label: t.admin.manageCourses,
      hint: t.admin.manageCoursesDescription,
      href: "/admin/courses",
    },
    {
      visible: show.students,
      label: t.admin.students,
      hint: t.admin.manageStudentsDescription,
      href: "/admin/students",
    },
    {
      visible: show.orders,
      label: t.admin.payments,
      hint: text("عرض الطلبات المعلّقة ونتائج الدفع", "View pending orders and payment results"),
      href: "/admin/orders",
    },
  ].filter((c) => c.visible);
  const incomplete =
    cards.some((c) => c.value === null) ||
    (show.orders && (stats.pending === null || stats.proofs === null));
  return (
    <div dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-6xl space-y-6">
      <header className="rounded-[26px] bg-gradient-to-br from-[#123d39] to-[#246957] p-6 text-white sm:p-8">
        <h1 className="text-3xl font-bold">{t.admin.dashboard}</h1>
        <p className="mt-2 text-white/85">{t.admin.dashboardDescription}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          {superAdmin && (
            <Link
              href="/admin/activity"
              className="rounded-xl border border-white/50 px-4 py-2 text-sm font-bold"
            >
              {text("سجل الإدارة", "Admin activity")}
            </Link>
          )}
          <Link
            href="/admin-security"
            className="flex items-center gap-2 rounded-xl border border-white/50 px-4 py-2 text-sm font-bold"
          >
            <LockKeyhole size={16} />
            {t.admin.twoFactorAuth}
          </Link>
        </div>
      </header>
      {incomplete && (
        <div role="alert" className="rounded-xl border border-amber-500 p-4">
          {text(
            "تعذّر تحميل بعض الأرقام. تشير الشرطة إلى قيمة غير متاحة.",
            "Some totals could not be loaded. A dash means unavailable.",
          )}
          <button onClick={() => window.location.reload()} className="ms-3 font-bold underline">
            {text("إعادة المحاولة", "Retry")}
          </button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ icon: Icon, label, href, value, hint }) => (
          <Link
            key={label}
            href={href}
            className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 hover:border-[var(--brand-ink)]"
          >
            <span className="flex items-center gap-2">
              <Icon size={19} />
              {label}
            </span>
            <strong className="my-2 block text-3xl tabular-nums">{value ?? "—"}</strong>
            <span className="text-sm text-[var(--brand-text-muted)]">{hint}</span>
          </Link>
        ))}
      </div>
      {show.orders && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5">
          <div>
            <h2 className="text-xl font-bold">
              {text("طلبات قيد الانتظار", "Pending orders")} · {stats.pending ?? "—"}
            </h2>
            <p className="mt-2 text-sm">
              {text("منها إيصالات CliQ بانتظار المراجعة", "Including CliQ receipts to review")} ·{" "}
              {stats.proofs ?? "—"}
            </p>
          </div>
          <Link
            href="/admin/orders?status=pending"
            className="rounded-xl bg-[var(--brand-ink)] px-5 py-3 font-bold text-[var(--brand-on-ink)]"
          >
            {text("عرض الطلبات المعلّقة", "View pending orders")}
          </Link>
        </section>
      )}
      {shortcuts.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">{t.admin.quickManagement}</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {shortcuts.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 hover:border-[var(--brand-ink)]"
              >
                <span className="flex items-center justify-between font-bold">
                  {item.label}
                  <Arrow size={19} />
                </span>
                <span className="mt-2 block text-sm text-[var(--brand-text-muted)]">{item.hint}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
