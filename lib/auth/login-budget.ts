import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

export async function consumeLoginAttempt(identifier: string) {
  const secret = process.env.LOGIN_RATE_LIMIT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return false;

  // Cloudflare sets this header at the Worker ingress. Never take a value
  // from a client-controlled X-Forwarded-For chain.
  const edgeIp = (await headers()).get("cf-connecting-ip")?.trim() ?? "";
  const ip = isIP(edgeIp) ? new URL(isIP(edgeIp) === 6 ? `http://[${edgeIp}]` : `http://${edgeIp}`).hostname : "unknown";

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  async function digest(value: string) {
    const hash = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  }
  const [ipDigest, accountDigest] = await Promise.all([
    digest(`ip:${ip}`),
    digest(`account:${identifier.trim().toLowerCase()}`),
  ]);
  const { data, error } = await createAdminClient().rpc("consume_login_attempt", {
    p_ip_digest: ipDigest,
    p_account_digest: accountDigest,
  });
  return !error && data === true;
}
