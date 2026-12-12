import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authCookieOptions } from "@/lib/supabase/cookie-options";

export async function proxy(request: NextRequest) {
  // Pilot nonce reporting on dynamic auth and payment pages before enforcing it.
  const trial = process.env.NODE_ENV === "production" && request.method === "GET" &&
    request.headers.get("accept")?.includes("text/html") &&
    /^\/(?:login|register|forgot-password|reset-password|admin-security|checkout\/success)\/?$/.test(request.nextUrl.pathname);
  const policy = trial ? `script-src 'self' 'nonce-${crypto.randomUUID().replaceAll("-", "")}' https://challenges.cloudflare.com; report-uri /api/security/csp-report` : null;

  function next(forwardCookies = false) {
    const headers = new Headers(request.headers);
    // Client-supplied CSP headers must never select the renderer's nonce.
    const supplied = headers.has("content-security-policy") || headers.has("content-security-policy-report-only");
    headers.delete("content-security-policy");
    headers.delete("content-security-policy-report-only");
    if (policy) headers.set("content-security-policy-report-only", policy);
    const response = NextResponse.next(supplied || policy || forwardCookies ? { request: { headers } } : undefined);
    if (policy) {
      response.headers.set("Content-Security-Policy-Report-Only", policy);
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }

  if (!request.cookies.getAll().some(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name))) {
    return next();
  }

  const responseCookies = new Map<string, { value: string; options: CookieOptions }>();
  const cacheHeaders = new Headers();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: authCookieOptions,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(updated, headers) {
          for (const { name, value, options } of updated) {
            request.cookies.set(name, value);
            responseCookies.set(name, { value, options });
          }
          for (const [name, value] of Object.entries(headers ?? {})) cacheHeaders.set(name, value);
        },
      },
    },
  );

  // Authorization stays with the pages and APIs, which use getUser().
  await supabase.auth.getClaims();
  const response = next(responseCookies.size > 0);
  for (const [name, { value, options }] of responseCookies) response.cookies.set(name, value, options);
  for (const [name, value] of cacheHeaders) response.headers.set(name, value);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpe?g|gif|webp|ico|woff2?)$).*)"],
};
