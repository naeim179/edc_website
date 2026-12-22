import { redirect } from "next/navigation";
import { requireVerifiedSuperAdmin } from "@/lib/auth/admin-access";

const api = "https://api-m.sandbox.paypal.com";
const planId = "P-98M404179U728992RNMVK7KY";
const courseId = "f2be059a-2e9c-44eb-b1d4-08ed19fe1f87";
const testPath = "/admin/courses/paypal-sandbox";

function credentialsConfigured() {
  return Boolean(process.env.PAYPAL_SANDBOX_CLIENT_ID && process.env.PAYPAL_SANDBOX_CLIENT_SECRET);
}

async function getToken() {
  if (!credentialsConfigured()) throw new Error("PayPal Sandbox credentials are missing.");
  const credentials = Buffer.from(
    `${process.env.PAYPAL_SANDBOX_CLIENT_ID}:${process.env.PAYPAL_SANDBOX_CLIENT_SECRET}`
  ).toString("base64");
  const response = await fetch(`${api}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${credentials}` },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("PayPal Sandbox authentication failed.");
  return (await response.json()).access_token as string;
}

async function paypalRequest(token: string, path: string, body?: object) {
  const response = await fetch(`${api}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!response.ok) throw new Error("PayPal Sandbox could not complete the request.");
  return response.json();
}

async function startTest() {
  "use server";
  const admin = await requireVerifiedSuperAdmin();
  const token = await getToken();
  const plan = await paypalRequest(token, `/v1/billing/plans/${planId}`);
  const [cycle] = plan.billing_cycles ?? [];
  if (
    plan.status !== "ACTIVE" || plan.billing_cycles?.length !== 1 ||
    cycle?.tenure_type !== "REGULAR" || cycle.total_cycles !== 0 ||
    cycle.frequency?.interval_unit !== "MONTH" || cycle.frequency?.interval_count !== 1 ||
    cycle.pricing_scheme?.fixed_price?.currency_code !== "USD" ||
    Number(cycle.pricing_scheme?.fixed_price?.value) !== 5 ||
    Number(plan.payment_preferences?.setup_fee?.value ?? 0) !== 0 ||
    Number(plan.taxes?.percentage ?? 0) !== 0
  ) throw new Error("The Sandbox plan must bill exactly 5 USD per month without setup fees or tax.");

  const site = new URL(process.env.SITE_URL ?? "https://educational-platform.naeemmohmd8.workers.dev");
  const callback = new URL(testPath, site).href;
  const subscription = await paypalRequest(token, "/v1/billing/subscriptions", {
    plan_id: planId,
    custom_id: `${courseId}:${admin.userId}`,
    application_context: { return_url: callback, cancel_url: callback, user_action: "SUBSCRIBE_NOW" },
  });
  const approval = subscription.links?.find((link: { rel: string }) => link.rel === "approve")?.href;
  if (typeof approval !== "string" || new URL(approval).origin !== "https://www.sandbox.paypal.com") {
    throw new Error("PayPal Sandbox did not return an approval link.");
  }
  redirect(approval);
}

export default async function PayPalSandboxPage({ searchParams }: {
  searchParams: Promise<{ subscription_id?: string }>;
}) {
  const admin = await requireVerifiedSuperAdmin();
  const { subscription_id: id } = await searchParams;
  const configured = credentialsConfigured();
  let status: string | undefined;
  if (configured && typeof id === "string" && /^I-[A-Z0-9]+$/.test(id)) {
    try {
      const subscription = await paypalRequest(await getToken(), `/v1/billing/subscriptions/${id}`);
      if (subscription.plan_id === planId && subscription.custom_id === `${courseId}:${admin.userId}`) {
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
      <h1 className="text-2xl font-bold">PayPal Sandbox · qudurat</h1>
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
