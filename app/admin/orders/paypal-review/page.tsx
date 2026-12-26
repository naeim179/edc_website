import Link from "next/link";
import AppShell from "@/components/AppShell";
import { requirePermission } from "@/lib/auth/admin-access";
import { getServerLanguage } from "@/lib/i18n/server";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function PayPalReviewPage() {
  await requirePermission("view_orders");
  const language = await getServerLanguage();
  const ar = language === "ar";
  const { data, error } = await createAdminClient().from("paypal_live_sales")
    .select("provider_sale_id,amount_cents,paid_at,review_reason,paypal_live_agreements(course_id,student_id,provider_id,status,courses(title))")
    .not("review_reason", "is", null).order("paid_at", { ascending: false }).limit(50);
  if (error) throw new Error("Unable to load PayPal payment reviews");

  return (
    <AppShell>
      <main className="mx-auto max-w-4xl space-y-4 px-6 py-8">
        <Link href="/admin/orders" className="underline">{ar ? "رجوع للطلبات" : "Back to orders"}</Link>
        <h1 className="text-2xl font-bold">{ar ? "دفعات PayPal للمراجعة" : "PayPal payments for review"}</h1>
        {data.length === 0 && <p>{ar ? "ما في دفعات تحتاج مراجعة." : "No payments need review."}</p>}
        {data.map(row => {
          const agreement = Array.isArray(row.paypal_live_agreements) ? row.paypal_live_agreements[0] : row.paypal_live_agreements;
          const course = Array.isArray(agreement?.courses) ? agreement.courses[0] : agreement?.courses;
          return (
            <article key={row.provider_sale_id} className="space-y-2 rounded-xl border border-[var(--brand-border)] p-4">
              <h2 className="font-bold">{course?.title ?? "PayPal"} · USD {(row.amount_cents / 100).toFixed(2)}</h2>
              <p><time dateTime={row.paid_at}>{new Date(row.paid_at).toLocaleString(ar ? "ar-JO" : "en-GB", { timeZone: "Asia/Amman" })}</time></p>
              <p>{ar ? "معرّف الدفعة" : "Sale ID"} <bdi>{row.provider_sale_id}</bdi></p>
              <p>{ar ? "معرّف الاشتراك" : "Subscription ID"} <bdi>{agreement?.provider_id ?? "—"}</bdi></p>
              <p>{ar ? "سبب المراجعة" : "Review reason"} <bdi>{row.review_reason}</bdi></p>
            </article>
          );
        })}
      </main>
    </AppShell>
  );
}
