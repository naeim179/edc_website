import { redirect } from "next/navigation";
import { requireVerifiedSuperAdmin } from "@/lib/auth/admin-access";

import { createSandboxApproval, getSandboxAccessToken, paypalSandboxConfigured, readOwnedSandboxSubscription } from "@/lib/paypal-sandbox";

const planId = "P-98M404179U728992RNMVK7KY";
const courseId = "dd2ee319-d31e-49cd-bba8-4b4affb68847";
const testPath = "/admin/courses/paypal-sandbox";

async function startTest() {
  "use server";
  const admin = await requireVerifiedSuperAdmin();
  const site = process.env.SITE_URL ?? "https://educational-platform.naeemmohmd8.workers.dev";
  redirect(await createSandboxApproval(planId, 500, `${courseId}:${admin.userId}`, new URL(testPath, site)));
}

export default async function PayPalSandboxPage({ searchParams }: {
  searchParams: Promise<{ subscription_id?: string }>;
}) {
  const admin = await requireVerifiedSuperAdmin();
  const { subscription_id: id } = await searchParams;
  const configured = paypalSandboxConfigured();
  let status: string | undefined;
  if (configured && typeof id === "string" && /^I-[A-Z0-9]+$/.test(id)) {
    try {
      const subscription = await readOwnedSandboxSubscription(await getSandboxAccessToken(), id, planId, `${courseId}:${admin.userId}`);
      if (subscription) {
        const payment = subscription.billing_info?.last_payment?.amount;
        status = subscription.status === "ACTIVE" && payment?.currency_code === "USD" && Number(payment?.value) === 5
          ? "Verified active subscription and a 5 USD Sandbox payment."
          : "Sandbox payment is pending or the subscription is inactive.";
      }
    } catch {
      status = "Could not verify the Sandbox subscription. Try refreshing.";
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-4 px-6 py-10">
      <h1 className="text-2xl font-bold">PayPal Sandbox · cys</h1>
      <p>5 USD per month. This test uses Sandbox accounts and does not change course access.</p>
      {status && <p role="status">{status}</p>}
      {configured ? (
        <form action={startTest}>
          <button className="rounded-lg bg-[#003087] px-4 py-2 text-white">Start Sandbox subscription</button>
        </form>
      ) : <p>Configure the PayPal Sandbox client ID and secret in the server environment.</p>}
    </main>
  );
}
