import "server-only";

const api = "https://api-m.sandbox.paypal.com";

export function paypalSandboxConfigured() {
  return Boolean(process.env.PAYPAL_SANDBOX_CLIENT_ID && process.env.PAYPAL_SANDBOX_CLIENT_SECRET);
}

export async function getSandboxAccessToken() {
  if (!paypalSandboxConfigured()) throw new Error("PayPal Sandbox credentials are missing.");
  const credentials = Buffer.from(
    `${process.env.PAYPAL_SANDBOX_CLIENT_ID}:${process.env.PAYPAL_SANDBOX_CLIENT_SECRET}`
  ).toString("base64");
  const response = await fetch(`${api}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${credentials}` },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("PayPal Sandbox authentication failed.");
  const { access_token } = await response.json();
  if (typeof access_token !== "string" || !access_token) throw new Error("PayPal access token missing.");
  return access_token;
}

export async function paypalSandboxRequest(token: string, path: string, body?: object) {
  const response = await fetch(`${api}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`PayPal Sandbox request failed (${response.status}).`);
  if (response.status === 204) return null;
  return response.json();
}

export async function createSandboxApproval(planId: string, cents: number, owner: string, callback: URL) {
  const token = await getSandboxAccessToken();
  const plan = await paypalSandboxRequest(token, `/v1/billing/plans/${planId}`);
  const [cycle] = plan.billing_cycles ?? [];
  if (
    plan.status !== "ACTIVE" || plan.billing_cycles?.length !== 1 ||
    cycle?.tenure_type !== "REGULAR" || cycle.total_cycles !== 0 ||
    cycle.frequency?.interval_unit !== "MONTH" || cycle.frequency?.interval_count !== 1 ||
    cycle.pricing_scheme?.fixed_price?.currency_code !== "USD" ||
    cycle.pricing_scheme?.fixed_price?.value === undefined ||
    Math.round(Number(cycle.pricing_scheme.fixed_price.value) * 100) !== cents ||
    Number(plan.payment_preferences?.setup_fee?.value ?? 0) !== 0 ||
    Number(plan.taxes?.percentage ?? 0) !== 0
  ) throw new Error("PayPal Sandbox plan does not match the configured monthly price.");

  const cancel = new URL(callback);
  cancel.searchParams.set("cancelled", "1");
  const subscription = await paypalSandboxRequest(token, "/v1/billing/subscriptions", {
    plan_id: planId,
    custom_id: owner,
    application_context: { return_url: callback.href, cancel_url: cancel.href, user_action: "SUBSCRIBE_NOW" },
  });
  const approval = subscription.links?.find((link: { rel: string }) => link.rel === "approve")?.href;
  if (typeof approval !== "string" || new URL(approval).origin !== "https://www.sandbox.paypal.com") {
    throw new Error("PayPal Sandbox did not return an approval link.");
  }
  return approval;
}

export async function readOwnedSandboxSubscription(token: string, id: string, planId: string, owner: string) {
  if (!/^I-[A-Z0-9]{1,64}$/.test(id)) return null;
  const subscription = await paypalSandboxRequest(token, `/v1/billing/subscriptions/${id}`);
  return subscription.plan_id === planId && subscription.custom_id === owner ? subscription : null;
}
