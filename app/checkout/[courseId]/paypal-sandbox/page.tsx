import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import { getServerLanguage } from "@/lib/i18n/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { openPayPal, paypalConfig, type PayPalSubscription } from "@/lib/paypal-billing";
import { getOrCreatePayPalCoursePlan, verifyPayPalMonthlyPlan } from "@/lib/paypal-course-plan";
import {
  sandboxRegistrationFields,
  syncSandboxRegistration,
  type SandboxRegistration,
} from "@/lib/paypal-sandbox-registration";
import SandboxSubmit from "./SandboxSubmit";

const openStates = ["APPROVAL_PENDING", "APPROVED", "ACTIVE", "SUSPENDED"];
const cancellable = ["ACTIVE", "SUSPENDED", "APPROVED"];

function checkoutPath(courseId: string) {
  return `/checkout/${courseId}/paypal-sandbox`;
}

async function requireSandboxCheckout(courseId: string) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(courseId) || !paypalConfig("sandbox")) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: course, error } = await supabase.from("courses")
    .select("id,title,paypal_sandbox_plan_id,paypal_sandbox_price_cents")
    .eq("id", courseId).eq("is_published", true).eq("is_free", false).maybeSingle();
  if (error || !course?.paypal_sandbox_price_cents) notFound();

  return {
    course,
    planId: course.paypal_sandbox_plan_id as string | null,
    cents: course.paypal_sandbox_price_cents as number,
    studentId: user.id,
  };
}

async function getRegistration(studentId: string, courseId: string, providerId?: string) {
  const query = createAdminClient().from("paypal_sandbox_registrations").select(sandboxRegistrationFields)
    .eq("student_id", studentId).eq("course_id", courseId);
  if (providerId) query.eq("provider_id", providerId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("Could not load the Sandbox registration.");
  return data as SandboxRegistration | null;
}

async function startSubscription(courseId: string) {
  "use server";
  const { course, planId, cents, studentId } = await requireSandboxCheckout(courseId);
  const path = checkoutPath(courseId);
  let approval: string;
  try {
    const client = await openPayPal("sandbox");
    const db = createAdminClient();
    let record = await getRegistration(studentId, courseId);
    if (record?.provider_id && record.status !== "APPROVAL_PENDING" && openStates.includes(record.status)) {
      approval = `${path}?subscription_id=${encodeURIComponent(record.provider_id)}`;
    } else {
      if (!record || !openStates.includes(record.status)) {
        const plan = planId ?? await getOrCreatePayPalCoursePlan(client, "sandbox", course, cents);
        if (!(await verifyPayPalMonthlyPlan(client, plan, cents))) throw new Error("The configured monthly Sandbox plan does not match the price");
        const inserted = await db.from("paypal_sandbox_registrations")
          .insert({ student_id: studentId, course_id: courseId, plan_id: plan, price_cents: cents })
          .select(sandboxRegistrationFields).single();
        if (inserted.error?.code === "23505") record = await getRegistration(studentId, courseId);
        else if (inserted.error) throw inserted.error;
        else record = inserted.data as SandboxRegistration;
      }
      if (!record) throw new Error("Sandbox registration missing");
      const callback = new URL(path, process.env.SITE_URL ?? "https://educational-platform.naeemmohmd8.workers.dev");
      const cancel = new URL(callback);
      cancel.searchParams.set("cancelled", "1");
      const sub = record.provider_id
        ? await client.request<PayPalSubscription>(`/v1/billing/subscriptions/${record.provider_id}`)
        : await client.request<PayPalSubscription>("/v1/billing/subscriptions", {
          plan_id: record.plan_id,
          custom_id: record.id,
          application_context: {
            return_url: callback.href, cancel_url: cancel.href,
            user_action: "SUBSCRIBE_NOW", shipping_preference: "NO_SHIPPING",
          },
        }, record.id);
      if (!/^I-[A-Z0-9]{1,64}$/.test(sub.id)) throw new Error("PayPal subscription ID was invalid");
      if (!record.provider_id) {
        const bound = await db.rpc("sync_paypal_sandbox_registration", {
          p_id: record.id, p_provider_id: sub.id, p_status: "APPROVAL_PENDING",
        });
        if (bound.error || !bound.data) throw new Error("PayPal subscription could not be recorded");
      }
      const link = sub.links?.find(item => item.rel === "approve")?.href;
      if (link && new URL(link).origin === client.approvalOrigin) approval = link;
      else approval = `${path}?subscription_id=${encodeURIComponent(sub.id)}`;
    }
  } catch (error) {
    console.warn("Sandbox checkout could not start", error instanceof Error ? error.message : "Unknown error");
    redirect(`${path}?error=start`);
  }
  redirect(approval);
}

async function cancelSubscription(courseId: string, id: string) {
  "use server";
  const { studentId } = await requireSandboxCheckout(courseId);
  const path = checkoutPath(courseId);
  try {
    const record = await getRegistration(studentId, courseId, id);
    if (!record || record.provider_id !== id) throw new Error("Sandbox subscription not found");
    const client = await openPayPal("sandbox");
    const sub = await syncSandboxRegistration(client, record, id);
    if (!sub || !cancellable.includes(sub.status)) throw new Error("Sandbox subscription cannot be cancelled");
    await client.request(`/v1/billing/subscriptions/${id}/cancel`, { reason: "Sandbox checkout test completed" });
    await syncSandboxRegistration(client, record, id);
  } catch {
    redirect(`${path}?error=cancel&subscription_id=${encodeURIComponent(id)}`);
  }
  redirect(`${path}?subscription_id=${encodeURIComponent(id)}`);
}

export default async function PayPalSandboxCheckout({ params, searchParams }: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ subscription_id?: string; cancelled?: string; error?: string }>;
}) {
  const { courseId } = await params;
  const { course, cents, studentId } = await requireSandboxCheckout(courseId);
  const query = await searchParams;
  const language = await getServerLanguage();
  const text = (ar: string, en: string) => language === "ar" ? ar : en;
  const queryId = typeof query.subscription_id === "string" ? query.subscription_id : "";
  let result: string | undefined;
  let record = await getRegistration(studentId, courseId, queryId || undefined);
  if (queryId && !record) {
    result = text("ما قدرنا نطابق الاشتراك مع حسابك ودورتك.", "The subscription does not match your account and course.");
  }
  if (record?.provider_id && !["CANCELLED", "EXPIRED"].includes(record.status)) {
    try {
      await syncSandboxRegistration(await openPayPal("sandbox"), record, record.provider_id);
      record = await getRegistration(studentId, courseId, record.provider_id);
    } catch {
      result = text("تعذّر التحقق من PayPal. حدّث الصفحة بعد قليل.", "Could not verify with PayPal. Refresh shortly.");
    }
  }
  const canCancel = !!record?.provider_id && cancellable.includes(record.status);
  const canStart = !record || !openStates.includes(record.status) || record.status === "APPROVAL_PENDING";
  const validUntil = record?.paid_until ? new Date(record.paid_until) : null;
  const price = ((record && openStates.includes(record.status) ? record.price_cents : cents) / 100).toFixed(2);

  return (
    <AppShell>
      <main className="mx-auto max-w-xl space-y-4 px-6 py-10">
        <h1 className="text-2xl font-bold">PayPal Sandbox · {course.title}</h1>
        <p>{text(`${price} USD كل شهر`, `${price} USD every month`)}</p>
        <p>{text(
          "الدفعة التجريبية تُسجَّل ضمن اختبار Sandbox وتظلّ سجلات الدورات الفعلية منفصلة.",
          "Test payments are tracked in Sandbox. They do not change course access."
        )}</p>
        {result && <p role="status">{result}</p>}
        {record?.status === "CANCELLED" && <p role="status">{text("تأكدنا من إلغاء التجديد التجريبي.", "Sandbox renewal cancellation verified.")}</p>}
        {validUntil && (
          <p role="status">
            {text("تم التحقق من الدفعة والتسجيل التجريبي. نهاية الفترة المدفوعة", "Sandbox payment and registration verified. Paid through")}{" "}
            {validUntil.toLocaleDateString(language === "ar" ? "ar-JO" : "en-GB", { timeZone: "Asia/Amman" })}
          </p>
        )}
        {query.cancelled === "1" && <p role="status">{text("تم الرجوع قبل إكمال الدفع.", "You returned before completing checkout.")}</p>}
        {query.error === "start" && <p role="alert">{text(
          "تعذّر بدء الاختبار. اطلب من الإدارة مراجعة بيانات تطبيق Sandbox والخطة والسعر.",
          "Could not start the test. Ask your administrator to check the Sandbox app credentials, plan, and price."
        )}</p>}
        {query.error === "cancel" && <p role="alert">{text("تعذّر إلغاء الاشتراك التجريبي.", "Could not cancel the test subscription.")}</p>}
        {canCancel && (
          <form action={cancelSubscription.bind(null, courseId, record!.provider_id!)}>
            <SandboxSubmit label={text("إيقاف التجديد التجريبي", "Cancel test renewal")} />
          </form>
        )}
        {canStart && (
          <form action={startSubscription.bind(null, courseId)}>
            <SandboxSubmit label={record?.status === "APPROVAL_PENDING"
              ? text("كمّل الاشتراك التجريبي", "Continue test subscription")
              : text("ابدأ الاشتراك التجريبي", "Start test subscription")} />
          </form>
        )}
        <Link className="block underline" href={`/courses/${courseId}`}>{text("العودة للدورة", "Back to course")}</Link>
      </main>
    </AppShell>
  );
}
