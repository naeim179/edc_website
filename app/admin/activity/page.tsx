import Link from "next/link";
import AppShell from "@/components/AppShell";
import LoadFailure from "@/components/LoadFailure";
import { requireVerifiedSuperAdmin } from "@/lib/auth/admin-access";
import { getServerLanguage } from "@/lib/i18n/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/format-date";

const names: Record<string, [string, string]> = {
  courses: ["الدورة", "Course"],
  profiles: ["الحساب", "Account"],
  enrollments: ["التسجيل", "Enrollment"],
  subscriptions: ["الاشتراك", "Subscription"],
  orders: ["الطلب", "Order"],
  assignments: ["الواجب", "Assignment"],
  sections: ["القسم", "Section"],
  lessons: ["الدرس", "Lesson"],
  lesson_progress: ["تقدّم الطالب", "Lesson progress"],
  course_instructors: ["تعيين المدرّس", "Instructor assignment"],
  course_coupons: ["الكوبون", "Coupon"],
  private_course_bookings: ["الحجز الفردي", "Private booking"],
  announcements: ["الإعلان", "Announcement"],
  support_tickets: ["تذكرة الدعم", "Support ticket"],
  paypal_live_agreements: ["اشتراك PayPal", "PayPal subscription"],
  create: ["إنشاء", "Created"],
  edit: ["تعديل", "Edited"],
  delete: ["حذف", "Deleted"],
  cancel: ["إلغاء", "Cancelled"],
  block: ["حظر", "Blocked"],
  unblock: ["رفع الحظر", "Unblocked"],
  reset: ["تصفير", "Reset"],
  grant: ["منح صلاحية الإدارة", "Granted admin access"],
  revoke: ["سحب صلاحية الإدارة", "Revoked admin access"],
  approve: ["اعتماد", "Approved"],
  reject: ["رفض", "Rejected"],
  permissions: ["الصلاحيات", "Permissions"],
  role: ["الدور", "Role"],
  status: ["الحالة", "Status"],
  price: ["السعر", "Price"],
  title: ["العنوان", "Title"],
  is_published: ["النشر", "Published"],
  auto_renew: ["التجديد التلقائي", "Auto-renewal"],
  expires_at: ["تاريخ الانتهاء", "Expiry"],
  full_name: ["الاسم", "Name"],
  registration_open: ["فتح التسجيل", "Registration"],
};

export default async function Activity({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireVerifiedSuperAdmin();
  const ar = (await getServerLanguage()) === "ar";
  const display = (value: string) => names[value]?.[ar ? 0 : 1] ?? value;
  const requested = Number((await searchParams).page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 100000 ? requested : 1;
  const size = 30;
  const { data, error } = await createAdminClient()
    .from("admin_activity")
    .select("id,occurred_at,actor_label,actor_id,entity,target_id,operation,changed_fields")
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * size, page * size);
  return (
    <AppShell>
      <div className="mx-auto max-w-5xl space-y-4" dir={ar ? "rtl" : "ltr"}>
        <Link href="/admin" className="underline">
          {ar ? "لوحة الإدارة" : "Dashboard"}
        </Link>
        <h1 className="text-2xl font-bold">{ar ? "سجل الإدارة" : "Admin activity"}</h1>
        <p className="text-sm">
          {ar
            ? "الوقت بتوقيت عمّان. يعرض السجل أسماء الحقول دون قيمها."
            : "Times are in Amman. Only field names are shown."}
        </p>
        {error || !data ? (
          <LoadFailure />
        ) : (
          <>
            {!data.length && <p>{ar ? "لا توجد عمليات في هذه الصفحة." : "No activity on this page."}</p>}
            {data.slice(0, size).map((row) => (
              <article
                key={row.id}
                className="space-y-2 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <h2 className="font-bold">
                    {display(row.operation)} · {display(row.entity)}
                  </h2>
                  <time className="text-sm" dateTime={row.occurred_at}>
                    {formatDateTime(row.occurred_at, ar)}
                  </time>
                </div>
                <p className="break-words">
                  {ar ? "بواسطة" : "By"} <bdi>{row.actor_label}</bdi> ·{" "}
                  <bdi className="break-all text-xs">{row.actor_id}</bdi>
                </p>
                <p className="text-sm">
                  {ar ? "معرّف السجل" : "Record ID"} · <bdi className="break-all">{row.target_id}</bdi>
                </p>
                {row.changed_fields.length > 0 && (
                  <p className="break-words text-sm">
                    {row.changed_fields.map(display).join(ar ? "، " : ", ")}
                  </p>
                )}
              </article>
            ))}
            <nav className="flex justify-between gap-3 font-bold underline">
              {page > 1 && <Link href={`?page=${page - 1}`}>{ar ? "الأحدث" : "Newer"}</Link>}
              {data.length > size && <Link href={`?page=${page + 1}`}>{ar ? "الأقدم" : "Older"}</Link>}
            </nav>
          </>
        )}
      </div>
    </AppShell>
  );
}
