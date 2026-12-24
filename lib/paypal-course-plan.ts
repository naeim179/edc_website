import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { type PayPalClient, usdCents } from "@/lib/paypal-billing";

export async function getOrCreatePayPalCoursePlan(
  client: PayPalClient,
  mode: "sandbox" | "live",
  course: { id: string; title: string },
  cents: number,
) {
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 9999999) {
    throw new Error("Invalid PayPal course price");
  }
  const admin = createAdminClient();
  const saved = await admin.from("paypal_course_plans").select("plan_id")
    .eq("course_id", course.id).eq("mode", mode).eq("price_cents", cents).maybeSingle();
  if (saved.error) throw new Error("PayPal plan lookup failed");
  if (saved.data) return String(saved.data.plan_id);

  // PayPal idempotency keys have a maximum length of 38 characters.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${mode}:${course.id}:${cents}`));
  const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 36);
  const name = course.title.trim().slice(0, 100) || "Online course";
  const product = await client.request<{ id: string }>("/v1/catalogs/products", {
    name,
    type: "SERVICE",
  }, `a-${key}`);
  if (!/^[A-Z0-9-]{1,128}$/.test(product.id)) throw new Error("Invalid PayPal product ID");
  const plan = await client.request<{ id: string }>("/v1/billing/plans", {
    product_id: product.id,
    name: name.slice(0, 100),
    status: "ACTIVE",
    billing_cycles: [{
      frequency: { interval_unit: "MONTH", interval_count: 1 },
      tenure_type: "REGULAR",
      sequence: 1,
      total_cycles: 0,
      pricing_scheme: { fixed_price: { value: (cents / 100).toFixed(2), currency_code: "USD" } },
    }],
    payment_preferences: {
      auto_bill_outstanding: false,
      setup_fee_failure_action: "CANCEL",
      payment_failure_threshold: 1,
    },
  }, `b-${key}`);
  if (!/^P-[A-Z0-9]{1,64}$/.test(plan.id)) throw new Error("Invalid PayPal plan ID");

  const persisted = await admin.from("paypal_course_plans").upsert({
    course_id: course.id, mode, price_cents: cents, plan_id: plan.id,
  }, { onConflict: "course_id,mode,price_cents", ignoreDuplicates: true });
  if (persisted.error) throw new Error("PayPal plan could not be saved");
  const current = await admin.from("paypal_course_plans").select("plan_id")
    .eq("course_id", course.id).eq("mode", mode).eq("price_cents", cents).single();
  if (current.error || !current.data) throw new Error("PayPal plan could not be loaded");
  return String(current.data.plan_id);
}

export async function verifyPayPalMonthlyPlan(client: PayPalClient, id: string, cents: number) {
  if (!/^P-[A-Z0-9]{1,64}$/.test(id)) return false;
  const plan = await client.request<{
    status: string;
    billing_cycles?: {
      tenure_type: string; total_cycles: number;
      frequency?: { interval_unit: string; interval_count: number };
      pricing_scheme?: { fixed_price?: { currency_code: string; value: string } };
    }[];
    payment_preferences?: { setup_fee?: { value: string } };
    taxes?: { percentage: string };
  }>(`/v1/billing/plans/${id}`);
  const [cycle] = plan.billing_cycles ?? [];
  const price = cycle?.pricing_scheme?.fixed_price;
  return plan.status === "ACTIVE" && plan.billing_cycles?.length === 1 &&
    cycle.tenure_type === "REGULAR" && cycle.total_cycles === 0 &&
    cycle.frequency?.interval_unit === "MONTH" && cycle.frequency.interval_count === 1 &&
    price?.currency_code === "USD" && usdCents(price.value) === cents &&
    Number(plan.payment_preferences?.setup_fee?.value ?? 0) === 0 &&
    Number(plan.taxes?.percentage ?? 0) === 0;
}
