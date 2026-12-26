import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  getCompletedPayPalTransaction,
  paypalConfig,
  type PayPalClient,
  type PayPalSubscription,
} from "@/lib/paypal-billing";

export const liveAgreementFields = "id,student_id,course_id,booking_id,plan_id,price_cents,provider_id,status,last_paid_at,failed_at";

export type LiveAgreement = {
  id: string; student_id: string; course_id: string; booking_id: string | null;
  plan_id: string; price_cents: number; provider_id: string | null; status: string;
  last_paid_at: string | null; failed_at: string | null;
};

export const openPayPalStatuses = ["APPROVAL_PENDING", "APPROVED", "ACTIVE", "SUSPENDED"];
const options = [...openPayPalStatuses, "CANCELLED", "EXPIRED"];

export function livePayPalCheckoutEnabled() {
  return process.env.PAYPAL_LIVE_CHECKOUT_ENABLED === "true" && Boolean(paypalConfig("live")?.webhookId);
}

export async function readLiveAgreement(studentId: string, courseId: string, providerId?: string) {
  const db = createAdminClient();
  const query = db.from("paypal_live_agreements").select(liveAgreementFields)
    .eq("student_id", studentId).eq("course_id", courseId);
  if (providerId) query.eq("provider_id", providerId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("PayPal agreement could not be loaded");
  return data as LiveAgreement | null;
}

export type LivePayPalSubscription = PayPalSubscription & {
  billing_info?: { last_payment?: { time?: string } };
};

export async function verifyAndSyncLiveAgreement(
  client: PayPalClient, agreement: LiveAgreement, providerId: string, failedAt?: string,
) {
  if (!/^I-[A-Z0-9]{1,64}$/.test(providerId) ||
      (agreement.provider_id && agreement.provider_id !== providerId)) return null;
  const sub = await client.request<LivePayPalSubscription>(`/v1/billing/subscriptions/${providerId}`);
  if (sub.id !== providerId || sub.custom_id !== agreement.id ||
      sub.plan_id !== agreement.plan_id || !options.includes(sub.status)) return null;
  const { data, error } = await createAdminClient().rpc("sync_paypal_live_agreement", {
    p_id: agreement.id, p_provider_id: providerId, p_status: sub.status, p_failed_at: failedAt ?? null,
  });
  if (error || !data) throw new Error("PayPal agreement could not be synchronized");
  return sub;
}

export async function settleLiveSale(
  client: PayPalClient, agreement: LiveAgreement, providerId: string, saleId: string | null, occurredAt: string,
) {
  const sale = await getCompletedPayPalTransaction(client, providerId, saleId, occurredAt);
  if (!sale) return "pending";
  const { data, error } = await createAdminClient().rpc("settle_verified_paypal_live_sale", {
    p_agreement: agreement.id, p_provider_id: providerId, p_sale_id: sale.id,
    p_cents: sale.cents, p_paid_at: sale.paidAt,
  });
  if (error) throw new Error("Verified PayPal sale could not be recorded");
  return data === "paid" ? "paid" : "review";
}

export async function suspendPayPalForReview(client: PayPalClient, agreement: LiveAgreement, providerId: string) {
  const checked = await verifyAndSyncLiveAgreement(client, agreement, providerId);
  if (checked?.status !== "ACTIVE") return;
  await client.request(`/v1/billing/subscriptions/${providerId}/suspend`, {
    reason: "Payment received and course access requires merchant review",
  });
  await verifyAndSyncLiveAgreement(client, agreement, providerId);
}
