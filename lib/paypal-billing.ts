import "server-only";

type PayPalMode = "sandbox" | "live";

export function paypalConfig(mode: PayPalMode) {
  const live = mode === "live";
  const clientId = live ? process.env.PAYPAL_LIVE_CLIENT_ID : process.env.PAYPAL_SANDBOX_CLIENT_ID;
  const secret = live ? process.env.PAYPAL_LIVE_CLIENT_SECRET : process.env.PAYPAL_SANDBOX_CLIENT_SECRET;
  const webhookId = live ? process.env.PAYPAL_LIVE_WEBHOOK_ID : process.env.PAYPAL_SANDBOX_WEBHOOK_ID;
  if (!clientId || !secret) return null;
  return {
    clientId, secret, webhookId,
    api: live ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com",
    approvalOrigin: live ? "https://www.paypal.com" : "https://www.sandbox.paypal.com",
  };
}

export async function openPayPal(mode: PayPalMode) {
  const config = paypalConfig(mode);
  if (!config) throw new Error("PayPal credentials are missing");
  const response = await fetch(`${config.api}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`PayPal authentication failed (${response.status})`);
  const { access_token } = await response.json();
  if (typeof access_token !== "string" || !access_token) throw new Error("PayPal access token missing");

  return {
    approvalOrigin: config.approvalOrigin,
    webhookId: config.webhookId,
    async request<T>(path: string, body?: object, requestId?: string): Promise<T> {
      const response = await fetch(`${config.api}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${access_token}`,
          "Content-Type": "application/json",
          ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`PayPal request failed (${response.status})`);
      if (response.status === 204) return undefined as T;
      return response.json() as Promise<T>;
    },
  };
}

export type PayPalClient = Awaited<ReturnType<typeof openPayPal>>;

export type PayPalSubscription = {
  id: string;
  plan_id: string;
  custom_id?: string;
  status: string;
  links?: { rel: string; href: string }[];
};

export function usdCents(value: string | undefined): number | null {
  if (typeof value !== "string" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

export async function verifyPayPalWebhook(
  client: PayPalClient,
  headers: Headers,
  event: object,
) {
  const transmission_id = headers.get("paypal-transmission-id");
  const transmission_time = headers.get("paypal-transmission-time");
  const transmission_sig = headers.get("paypal-transmission-sig");
  const cert_url = headers.get("paypal-cert-url");
  const auth_algo = headers.get("paypal-auth-algo");
  if (!client.webhookId || !transmission_id || !transmission_time || !transmission_sig || !cert_url || !auth_algo) {
    return false;
  }
  const result = await client.request<{ verification_status: string }>("/v1/notifications/verify-webhook-signature", {
    transmission_id, transmission_time, transmission_sig, cert_url, auth_algo,
    webhook_id: client.webhookId,
    webhook_event: event,
  });
  return result.verification_status === "SUCCESS";
}

export async function getCompletedPayPalTransaction(
  client: PayPalClient,
  subscriptionId: string,
  transactionId: string | null,
  occurredAt: string,
) {
  if (!/^I-[A-Z0-9]{1,64}$/.test(subscriptionId) || (transactionId !== null && !/^[A-Z0-9-]{1,128}$/.test(transactionId))) return null;
  const occurrence = Date.parse(occurredAt);
  if (!Number.isFinite(occurrence) || occurrence > Date.now() + 300_000) return null;
  // PayPal's transaction-history API accepts a bounded date range.
  const start = new Date(occurrence - 86_400_000).toISOString();
  const end = new Date(Math.min(occurrence + 86_400_000, Date.now() + 1000)).toISOString();
  const query = new URLSearchParams({ start_time: start, end_time: end });
  const result = await client.request<{
    transactions?: {
      id: string; status: string; time: string;
      amount_with_breakdown?: { gross_amount?: { currency_code: string; value: string } };
    }[];
  }>(`/v1/billing/subscriptions/${subscriptionId}/transactions?${query}`);
  const matches = (result.transactions ?? []).filter(row => row.status === "COMPLETED" &&
    /^[A-Z0-9-]{1,128}$/.test(row.id) &&
    (transactionId ? row.id === transactionId : Date.parse(row.time) === occurrence));
  const txn = matches.length === 1 ? matches[0] : null;
  const amount = txn?.amount_with_breakdown?.gross_amount;
  const cents = amount?.currency_code === "USD" ? usdCents(amount.value) : null;
  return txn && cents && Number.isFinite(Date.parse(txn.time)) ? { id: txn.id, cents, paidAt: txn.time } : null;
}
