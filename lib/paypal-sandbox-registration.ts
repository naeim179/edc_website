import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { type PayPalClient, type PayPalSubscription, usdCents } from "@/lib/paypal-billing";

export const sandboxRegistrationFields = "id,student_id,course_id,provider_id,plan_id,price_cents,status,paid_at,paid_until";

export type SandboxRegistration = {
  id: string;
  student_id: string;
  course_id: string;
  provider_id: string | null;
  plan_id: string;
  price_cents: number;
  status: string;
  paid_at: string | null;
  paid_until: string | null;
};

const statuses = ["APPROVAL_PENDING", "APPROVED", "ACTIVE", "SUSPENDED", "CANCELLED", "EXPIRED"];

export async function syncSandboxRegistration(
  client: PayPalClient, row: SandboxRegistration, providerId: string, verifiedPaidAt?: string
) {
  if (!/^I-[A-Z0-9]{1,64}$/.test(providerId)) return null;
  const subscription = await client.request<PayPalSubscription & {
    billing_info?: { last_payment?: { time?: string; amount?: { currency_code?: string; value?: string } } };
  }>(`/v1/billing/subscriptions/${providerId}`);
  if (subscription.id !== providerId || subscription.custom_id !== row.id ||
      subscription.plan_id !== row.plan_id || !statuses.includes(subscription.status) ||
      (row.provider_id && row.provider_id !== providerId)) return null;
  const lastPayment = subscription.billing_info?.last_payment;
  const paymentVerified = lastPayment?.amount?.currency_code === "USD" &&
      usdCents(lastPayment.amount.value) === row.price_cents &&
      lastPayment.time && Number.isFinite(Date.parse(lastPayment.time));
  const paidAt = verifiedPaidAt ?? (paymentVerified ? lastPayment.time : null);

  const { data, error } = await createAdminClient().rpc("sync_paypal_sandbox_registration", {
    p_id: row.id, p_provider_id: providerId, p_status: subscription.status, p_paid_at: paidAt,
  });
  if (error || !data) throw new Error("PayPal Sandbox registration could not be synchronized");
  return subscription;
}
