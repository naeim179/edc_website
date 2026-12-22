import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import { getServerLanguage } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import {
  createSandboxApproval,
  getSandboxAccessToken,
  paypalSandboxConfigured,
  paypalSandboxRequest,
  readOwnedSandboxSubscription,
} from "@/lib/paypal-sandbox";
import SandboxSubmit from "./SandboxSubmit";

function checkoutPath(courseId: string) {
  return `/checkout/${courseId}/paypal-sandbox`;
}

async function requireSandboxCheckout(courseId: string) {
  if (!/^[a-f\d-]{36}$/i.test(courseId) || !paypalSandboxConfigured()) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: course, error } = await supabase.from("courses")
    .select("id,title,paypal_sandbox_plan_id,paypal_sandbox_price_cents")
    .eq("id", courseId).eq("is_published", true).eq("is_free", false)
    .maybeSingle();
  if (error || !course?.paypal_sandbox_plan_id || !course.paypal_sandbox_price_cents) notFound();

  return {
    course,
    planId: course.paypal_sandbox_plan_id as string,
    cents: course.paypal_sandbox_price_cents as number,
    owner: `checkout:${course.id}:${user.id}`,
  };
}

async function startSubscription(courseId: string) {
  "use server";
  const { planId, cents, owner } = await requireSandboxCheckout(courseId);
  const path = checkoutPath(courseId);
  let approval: string;
  try {
    const site = process.env.SITE_URL ?? "https://educational-platform.naeemmohmd8.workers.dev";
    approval = await createSandboxApproval(planId, cents, owner, new URL(path, site));
  } catch (error) {
    console.warn("Sandbox checkout could not start", error instanceof Error ? error.message : "Unknown error");
    redirect(`${path}?error=start`);
  }
  redirect(approval);
}

async function cancelSubscription(courseId: string, id: string) {
  "use server";
  const { planId, owner } = await requireSandboxCheckout(courseId);
  const path = checkoutPath(courseId);
  try {
    const token = await getSandboxAccessToken();
    const subscription = await readOwnedSandboxSubscription(token, id, planId, owner);
    if (!subscription || !["ACTIVE", "SUSPENDED", "APPROVED"].includes(subscription.status)) {
      throw new Error("Sandbox subscription cannot be cancelled.");
    }
    await paypalSandboxRequest(token, `/v1/billing/subscriptions/${id}/cancel`, {
      reason: "Sandbox checkout test completed",
    });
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
  const { course, planId, cents, owner } = await requireSandboxCheckout(courseId);
  const query = await searchParams;
  const isArabic = (await getServerLanguage()) === "ar";
  const text = (ar: string, en: string) => isArabic ? ar : en;
  const id = typeof query.subscription_id === "string" ? query.subscription_id : "";
  let result: string | undefined;
  let canCancel = false;
  if (id) {
    try {
      const subscription = await readOwnedSandboxSubscription(await getSandboxAccessToken(), id, planId, owner);
      if (!subscription) {
        result = text("ما قدرنا نطابق الاشتراك مع حسابك ودورتك.", "The subscription does not match your account and course.");
      } else {
        const payment = subscription.billing_info?.last_payment?.amount;
        canCancel = ["ACTIVE", "SUSPENDED", "APPROVED"].includes(subscription.status);
        if (subscription.status === "CANCELLED") {
          result = text("تأكدنا من إلغاء الاشتراك التجريبي.", "Sandbox cancellation verified.");
        } else if (subscription.status === "ACTIVE" && payment?.currency_code === "USD" &&
          Math.round(Number(payment?.value) * 100) === cents) {
          result = text("تأكدنا من تفعيل الاشتراك وأول دفعة تجريبية.", "Sandbox subscription and first payment verified.");
        } else {
          result = text("الدفعة التجريبية لسه قيد التحقق. حدّث الصفحة بعد قليل.", "Test payment is not confirmed yet. Refresh shortly.");
        }
      }
    } catch {
      result = text("تعذّر التحقق من PayPal. حدّث الصفحة بعد قليل.", "Could not verify with PayPal. Refresh shortly.");
    }
  }

  return (
    <AppShell>
      <main className="mx-auto max-w-xl space-y-4 px-6 py-10">
        <h1 className="text-2xl font-bold">PayPal Sandbox · {course.title}</h1>
        <p>{text(`${(cents / 100).toFixed(2)} USD كل شهر`, `${(cents / 100).toFixed(2)} USD every month`)}</p>
        <p>{text(
          "دفع تجريبي بحساب PayPal تجريبي. هذه العملية لا تخصم مبلغًا حقيقيًا ولا تفتح محتوى الدورة.",
          "Use a PayPal Sandbox account. This test does not charge real money or unlock course content."
        )}</p>
        {result && <p role="status">{result}</p>}
        {query.cancelled === "1" && <p role="status">{text("تم الرجوع قبل إكمال الدفع.", "You returned before completing checkout.")}</p>}
        {query.error === "start" && <p role="alert">{text(
          "تعذّر بدء الاختبار. اطلب من الإدارة مراجعة بيانات تطبيق Sandbox والخطة والسعر.",
          "Could not start the test. Ask your administrator to check the Sandbox app credentials, plan, and price."
        )}</p>}
        {query.error === "cancel" && <p role="alert">{text("تعذّر إلغاء الاشتراك التجريبي.", "Could not cancel the test subscription.")}</p>}
        {canCancel ? (
          <form action={cancelSubscription.bind(null, courseId, id)}>
            <SandboxSubmit label={text("إلغاء الاشتراك التجريبي", "Cancel test subscription")} />
          </form>
        ) : !id && (
          <form action={startSubscription.bind(null, courseId)}>
            <SandboxSubmit label={text("ابدأ الاشتراك التجريبي", "Start test subscription")} />
          </form>
        )}
        <Link className="block underline" href={`/courses/${courseId}`}>{text("العودة للدورة", "Back to course")}</Link>
      </main>
    </AppShell>
  );
}
