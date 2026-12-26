import { createAdminClient } from "@/lib/supabase/admin";
import { openPayPal, paypalConfig, verifyPayPalWebhook } from "@/lib/paypal-billing";
import { liveAgreementFields, settleLiveSale, suspendPayPalForReview, verifyAndSyncLiveAgreement, type LiveAgreement } from "@/lib/paypal-live";
import { readPayTabsBody } from "@/lib/paytabs-request-body";

const lifecycle = new Set([
  "BILLING.SUBSCRIPTION.ACTIVATED", "BILLING.SUBSCRIPTION.CANCELLED", "BILLING.SUBSCRIPTION.SUSPENDED",
  "BILLING.SUBSCRIPTION.EXPIRED", "BILLING.SUBSCRIPTION.PAYMENT.FAILED",
]);

export async function POST(request: Request) {
  if (!paypalConfig("live")?.webhookId) return new Response(null, { status: 404 });
  if (!["paypal-transmission-id", "paypal-transmission-time", "paypal-transmission-sig",
    "paypal-cert-url", "paypal-auth-algo"].every(header => request.headers.has(header))) {
    return new Response(null, { status: 401 });
  }
  const raw = await readPayTabsBody(request);
  if (!raw) return new Response(null, { status: 413 });
  let event;
  try { event = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response(null, { status: 400 }); }
  if (!event || typeof event !== "object" || Array.isArray(event)) return new Response(null, { status: 400 });

  try {
    const client = await openPayPal("live");
    if (!(await verifyPayPalWebhook(client, request.headers, event))) return new Response(null, { status: 401 });
    const payment = event.event_type === "PAYMENT.SALE.COMPLETED";
    if (!payment && !lifecycle.has(event.event_type)) return new Response(null, { status: 204 });
    const id = payment ? event.resource?.billing_agreement_id : event.resource?.id;
    if (typeof id !== "string" || !/^I-[A-Z0-9]{1,64}$/.test(id)) return new Response(null, { status: 204 });

    const db = createAdminClient();
    const existing = await db.from("paypal_live_agreements").select(liveAgreementFields).eq("provider_id", id).maybeSingle();
    if (existing.error) throw existing.error;
    let agreement = existing.data as LiveAgreement | null;
    if (!agreement) {
      const subscription = await client.request<{ custom_id?: string }>(`/v1/billing/subscriptions/${id}`);
      if (!subscription.custom_id || !/^[0-9a-f-]{36}$/.test(subscription.custom_id)) return new Response(null, { status: 204 });
      const recovery = await db.from("paypal_live_agreements").select(liveAgreementFields)
        .eq("id", subscription.custom_id).maybeSingle();
      if (recovery.error) throw recovery.error;
      agreement = recovery.data as LiveAgreement | null;
    }
    if (!agreement) return new Response(null, { status: 204 });
    const failedAt = event.event_type === "BILLING.SUBSCRIPTION.PAYMENT.FAILED" ? event.create_time : undefined;
    const verified = await verifyAndSyncLiveAgreement(client, agreement, id, failedAt);
    if (!verified) return new Response(null, { status: 422 });
    if (payment) {
      const saleId = event.resource?.id;
      if (typeof saleId !== "string" || !saleId) return new Response(null, { status: 422 });
      const outcome = await settleLiveSale(client, agreement, id, saleId, event.resource?.create_time ?? event.create_time);
      if (outcome === "pending") return new Response(null, { status: 503 });
      if (outcome === "review") await suspendPayPalForReview(client, agreement, id);
    }
    return new Response(null, { status: 204 });
  } catch {
    console.warn("PayPal Live webhook could not be processed.");
    return new Response(null, { status: 503 });
  }
}
