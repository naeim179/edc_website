import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import CheckoutPolicyLinks from "@/components/CheckoutPolicyLinks";
import AppShell from "@/components/AppShell";
import { getServerLanguage } from "@/lib/i18n/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { calculateFinalPrice } from "@/lib/free-enrollment";
import { openPayPal, paypalConfig, type PayPalSubscription } from "@/lib/paypal-billing";
import { getOrCreatePayPalCoursePlan, verifyPayPalMonthlyPlan } from "@/lib/paypal-course-plan";
import {
  liveAgreementFields, livePayPalCheckoutEnabled, openPayPalStatuses, readLiveAgreement,
  settleLiveSale, suspendPayPalForReview, verifyAndSyncLiveAgreement, type LiveAgreement,
} from "@/lib/paypal-live";
import SandboxSubmit from "../paypal-sandbox/SandboxSubmit";

const cancellable = ["APPROVED", "ACTIVE", "SUSPENDED"];

function pagePath(courseId: string) {
  return `/checkout/${courseId}/paypal`;
}

async function getContext(courseId: string) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(courseId) || !paypalConfig("live")) notFound();
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "student") notFound();
  const agreement = await readLiveAgreement(user.id, courseId);
  if (!agreement && !livePayPalCheckoutEnabled()) notFound();
  const { data: course } = await db.from("courses")
    .select("id,title,price,currency,discount_type,discount_value,course_type,is_free,is_published,registration_open")
    .eq("id", courseId).maybeSingle();
  if (!course) notFound();
  const cents = Math.round(calculateFinalPrice(Number(course.price), course.discount_type, Number(course.discount_value ?? 0)) * 100);
  return { db, course, studentId: user.id, agreement, cents };
}

async function start(courseId: string, bookingId: string | null, form: FormData) {
  "use server";
  const { course, studentId, cents, agreement } = await getContext(courseId);
  const path = pagePath(courseId);
  const bookingQuery = bookingId ? `&booking=${encodeURIComponent(bookingId)}` : "";
  const resuming = !!agreement && openPayPalStatuses.includes(agreement.status);
  if (!livePayPalCheckoutEnabled() || (!resuming && form.get("consent") !== "on") ||
      !course.is_published || course.is_free || course.currency !== "USD" || cents < 1) {
    redirect(`${path}?error=start${bookingQuery}`);
  }
  let destination: string;
  try {
    const client = await openPayPal("live");
    const admin = createAdminClient();
    let row = agreement;
    if (!resuming) {
      const plan = await getOrCreatePayPalCoursePlan(client, "live", course, cents);
      if (!(await verifyPayPalMonthlyPlan(client, plan, cents))) throw new Error("PAYPAL_PLAN_MISMATCH");
      const created = await admin.rpc("begin_paypal_live_agreement", {
        p_student: studentId, p_course: courseId, p_plan: plan, p_cents: cents, p_booking: bookingId,
      });
      if (created.error) throw new Error(created.error.message);
      const stored = await admin.from("paypal_live_agreements").select(liveAgreementFields)
        .eq("id", created.data).eq("student_id", studentId).eq("course_id", courseId).single();
      if (stored.error) throw new Error("PayPal agreement missing");
      row = stored.data as LiveAgreement;
    }
    if (!row) throw new Error("PayPal agreement missing");
    const siteUrl = process.env.SITE_URL;
    if (!siteUrl || new URL(siteUrl).protocol !== "https:") throw new Error("PayPal HTTPS callback missing");
    const callback = new URL(path, siteUrl);
    const exit = new URL(callback);
    exit.searchParams.set("cancelled", "1");
    const sub = row.provider_id
      ? await client.request<PayPalSubscription>(`/v1/billing/subscriptions/${row.provider_id}`)
      : await client.request<PayPalSubscription>("/v1/billing/subscriptions", {
        plan_id: row.plan_id, custom_id: row.id,
        application_context: {
          return_url: callback.href, cancel_url: exit.href,
          user_action: "SUBSCRIBE_NOW", shipping_preference: "NO_SHIPPING",
        },
      }, row.id);
    const checked = await verifyAndSyncLiveAgreement(client, row, sub.id);
    if (!checked) throw new Error("PayPal agreement mismatch");
    const link = sub.links?.find(item => item.rel === "approve")?.href;
    destination = checked.status === "APPROVAL_PENDING" && link && new URL(link).origin === client.approvalOrigin
      ? link
      : `${path}?subscription_id=${encodeURIComponent(sub.id)}`;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const reason = message === "PAYPAL_OTHER_PAYMENT_PENDING" ? "other_payment"
      : message === "PAYPAL_EXISTING_PAID_PERIOD" ? "already_paid"
        : message === "PAYPAL_PRIVATE_BOOKING_REQUIRED" ? "booking" : "start";
    redirect(`${path}?error=${reason}${bookingQuery}`);
  }
  redirect(destination);
}

async function stop(courseId: string, id: string) {
  "use server";
  const { studentId } = await getContext(courseId);
  const path = pagePath(courseId);
  try {
    const row = await readLiveAgreement(studentId, courseId, id);
    if (!row || row.provider_id !== id) throw new Error("PayPal agreement missing");
    const client = await openPayPal("live");
    const sub = await verifyAndSyncLiveAgreement(client, row, id);
    if (!sub || !cancellable.includes(sub.status)) throw new Error("PayPal agreement is not cancellable");
    await client.request(`/v1/billing/subscriptions/${id}/cancel`, { reason: "Student requested to stop future renewal" });
    await verifyAndSyncLiveAgreement(client, row, id);
    revalidatePath(`/courses/${courseId}`);
  } catch {
    redirect(`${path}?subscription_id=${encodeURIComponent(id)}&error=cancel`);
  }
  redirect(`${path}?subscription_id=${encodeURIComponent(id)}`);
}

export default async function PayPalPage({ params, searchParams }: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ subscription_id?: string; booking?: string; cancelled?: string; error?: string }>;
}) {
  const { courseId } = await params;
  const { course, cents, agreement, db, studentId } = await getContext(courseId);
  const query = await searchParams;
  const isArabic = (await getServerLanguage()) === "ar";
  const text = (ar: string, en: string) => isArabic ? ar : en;
  let row = agreement;
  let result = "";
  let reviewed = false;
  const returnId = typeof query.subscription_id === "string" ? query.subscription_id : "";
  const booking = typeof query.booking === "string" && /^[a-f\d-]{36}$/i.test(query.booking) ? query.booking : null;
  if (returnId && row?.provider_id !== returnId) {
    const rebound = await readLiveAgreement(studentId, courseId, returnId);
    if (rebound) row = rebound;
    else if (!row || row.provider_id) notFound();
  }
  const id = row?.provider_id ?? returnId;
  if (row && id) {
    try {
      const client = await openPayPal("live");
      const sub = await verifyAndSyncLiveAgreement(client, row, id);
      if (!sub) notFound();
      row = await readLiveAgreement(studentId, courseId, id) ?? row;
      const payment = sub.billing_info?.last_payment?.time;
      if (payment) {
        const outcome = await settleLiveSale(client, row, id, null, payment);
        reviewed = outcome === "review";
        if (reviewed) await suspendPayPalForReview(client, row, id);
      }
      row = await readLiveAgreement(studentId, courseId, id) ?? row;
    } catch (error) {
      if (error instanceof Error && "digest" in error) throw error;
      result = text("تعذّر التحقق من PayPal الآن. حدّث الصفحة بعد قليل.", "Could not verify with PayPal. Refresh shortly.");
    }
  }

  const { data: subscription } = await db.from("subscriptions").select("status,expires_at")
    .eq("student_id", studentId).eq("course_id", courseId).maybeSingle();
  const paidUntil = typeof subscription?.expires_at === "string" ? subscription.expires_at : null;
  const checkoutEnabled = livePayPalCheckoutEnabled();
  const canStart = checkoutEnabled && (!row || !openPayPalStatuses.includes(row.status) || row.status === "APPROVAL_PENDING");
  const canCancel = !!row?.provider_id && cancellable.includes(row.status);
  const failure = row?.failed_at && (!row.last_paid_at || Date.parse(row.failed_at) > Date.parse(row.last_paid_at));
  const price = ((row && openPayPalStatuses.includes(row.status) ? row.price_cents : cents) / 100).toFixed(2);
  const errorMessages: Record<string, string> = {
    start: text("تعذّر بدء PayPal. حاول مجددًا أو راجع الدعم.", "Could not start PayPal. Try again or contact support."),
    other_payment: text("عندك دفعة ثانية قيد التحقق لنفس الدورة.", "Another payment for this course is being verified."),
    already_paid: text("عندك فترة مدفوعة حاليًا. تقدر تختار PayPal بعد انتهائها.", "You already have a paid term. You can switch to PayPal when it ends."),
    booking: text("اختر مواعيد الدورة مجددًا قبل الدفع.", "Select your lesson slots again before payment."),
    cancel: text("تعذّر إيقاف التجديد. حدّث الصفحة للتأكد من الحالة.", "Could not confirm cancellation. Refresh to check the status."),
  };

  return (
    <AppShell>
      <main className="mx-auto max-w-xl space-y-4 px-6 py-10">
        <h1 className="text-2xl font-bold">PayPal · {course.title}</h1>
        <p>{text(`${price} USD كل شهر`, `${price} USD every month`)}</p>
        {result && <p role="status">{result}</p>}
        {reviewed && <p role="alert">{text("تم رصد دفعة تحتاج مراجعة. لا تدفع مرة ثانية وتواصل مع الدعم.", "A payment requires review. Do not pay again. Contact support.")}</p>}
        {row?.last_paid_at && paidUntil && (
          <p role="status">{text("الدفعة مؤكدة. نهاية فترتك المدفوعة", "Payment verified. Paid through")}{" "}
            {new Intl.DateTimeFormat(isArabic ? "ar-JO" : "en-GB", { timeZone: "Asia/Amman", dateStyle: "medium" }).format(new Date(paidUntil))}
          </p>
        )}
        {failure && <p role="alert">{text(
          "ما تم خصم التجديد. حدّث وسيلة الدفع من PayPal؛ الوصول ينتهي عند نهاية الفترة المدفوعة.",
          "Renewal was not paid. Update your payment method in PayPal. Access ends when the paid period expires."
        )}</p>}
        {failure && <a className="block underline" href="https://www.paypal.com/myaccount/autopay/" target="_blank" rel="noopener noreferrer">
          {text("إدارة الدفع التلقائي على PayPal", "Manage automatic payments on PayPal")}
        </a>}
        {row && !row.last_paid_at && !reviewed && row.status !== "APPROVAL_PENDING" && (
          <p role="status">{text("بنتحقق من أول دفعة. حدّث الصفحة بعد قليل.", "The first payment is being verified. Refresh shortly.")}</p>
        )}
        {row && ["CANCELLED", "EXPIRED"].includes(row.status) && (
          <p>{text("التجديد التلقائي متوقّف. تبقى الفترة المدفوعة متاحة لحد تاريخ انتهائها.", "Automatic renewal has stopped. Your paid term remains available through expiry.")}</p>
        )}
        {query.cancelled === "1" && <p>{text("رجعت قبل إكمال الاشتراك.", "You returned before completing the subscription.")}</p>}
        {query.error && errorMessages[query.error] && <p role="alert">{errorMessages[query.error]}</p>}
        {canCancel && (
          <form action={stop.bind(null, courseId, row!.provider_id!)}>
            <SandboxSubmit label={text("إيقاف التجديد التلقائي", "Stop automatic renewal")} />
          </form>
        )}
        {canStart && !reviewed && (
          <form className="space-y-3" action={start.bind(null, courseId, booking)}>
            {!row || row.status !== "APPROVAL_PENDING" ? (
              <label className="flex items-start gap-2">
                <input type="checkbox" name="consent" required className="mt-1" />
                {text(`أوافق على خصم ${price} دولار كل شهر حتى أوقف التجديد.`, `I agree to a monthly charge of USD ${price} until I stop renewal.`)}
              </label>
            ) : null}
            <CheckoutPolicyLinks />
            <SandboxSubmit label={text("تابع إلى PayPal", "Continue to PayPal")} />
          </form>
        )}
        <Link className="block underline" href={`/courses/${courseId}`}>
          {row?.last_paid_at && subscription?.status === "active"
            ? text("افتح الدورة", "Open the course")
            : text("العودة للدورة", "Back to course")}
        </Link>
      </main>
    </AppShell>
  );
}
