import { createAdminClient } from "@/lib/supabase/admin";
import { getCompletedPayPalTransaction, openPayPal, paypalConfig, verifyPayPalWebhook } from "@/lib/paypal-billing";
import { sandboxRegistrationFields, syncSandboxRegistration, type SandboxRegistration } from "@/lib/paypal-sandbox-registration";
import { readPayTabsBody } from "@/lib/paytabs-request-body";

const lifecycleEvents = new Set([
  "BILLING.SUBSCRIPTION.ACTIVATED", "BILLING.SUBSCRIPTION.CANCELLED",
  "BILLING.SUBSCRIPTION.SUSPENDED", "BILLING.SUBSCRIPTION.EXPIRED",
  "BILLING.SUBSCRIPTION.PAYMENT.FAILED",
]);

export async function POST(request: Request) {
  if (!paypalConfig("sandbox")?.webhookId) return new Response(null, { status: 404 });
  if (!["paypal-transmission-id", "paypal-transmission-time", "paypal-transmission-sig",
    "paypal-cert-url", "paypal-auth-algo"].every(header => request.headers.has(header))) {
    return new Response(null, { status: 401 });
  }
  const bytes = await readPayTabsBody(request);
  if (!bytes) return new Response(null, { status: 413 });
  let event;
  try { event = JSON.parse(new TextDecoder().decode(bytes)); } catch { return new Response(null, { status: 400 }); }
  if (!event || typeof event !== "object" || Array.isArray(event)) return new Response(null, { status: 400 });

  try {
    const client = await openPayPal("sandbox");
    if (!(await verifyPayPalWebhook(client, request.headers, event))) return new Response(null, { status: 401 });
    const payment = event.event_type === "PAYMENT.SALE.COMPLETED";
    if (!payment && !lifecycleEvents.has(event.event_type)) return new Response(null, { status: 204 });
    const providerId = payment ? event.resource?.billing_agreement_id : event.resource?.id;
    if (typeof providerId !== "string" || !/^I-[A-Z0-9]{1,64}$/.test(providerId)) return new Response(null, { status: 204 });

    const admin = createAdminClient();
    const { data, error } = await admin.from("paypal_sandbox_registrations")
      .select(sandboxRegistrationFields).eq("provider_id", providerId).maybeSingle();
    if (error) throw error;
    if (!data) {
      // A webhook can reach us before checkout receives PayPal's create response.
      const sub = await client.request<{custom_id?: string}>(`/v1/billing/subscriptions/${providerId}`);
      if (sub.custom_id && /^[a-f0-9-]{36}$/.test(sub.custom_id)) return new Response(null, { status: 503 });
      return new Response(null, { status: 204 });
    }
    const row = data as SandboxRegistration;
    let verifiedPaidAt: string | undefined;
    if (payment) {
      const transaction = await getCompletedPayPalTransaction(client, providerId, event.resource?.id, event.resource?.create_time ?? event.create_time);
      if (!transaction) return new Response(null, { status: 503 });
      if (transaction.cents !== row.price_cents) return new Response(null, { status: 422 });
      verifiedPaidAt = transaction.paidAt;
    }
    const synced = await syncSandboxRegistration(client, row, providerId, verifiedPaidAt);
    return new Response(null, { status: synced ? 204 : 422 });
  } catch {
    console.warn("PayPal Sandbox webhook could not be processed.");
    return new Response(null, { status: 503 });
  }
}
