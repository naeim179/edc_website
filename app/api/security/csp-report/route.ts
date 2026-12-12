import { readUploadBytes } from "@/lib/upload-bytes";

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/csp-report")
    return new Response(null, { status: 415 });
  const origin = new URL(request.url).origin;
  const source = request.headers.get("origin");
  if (source && source !== origin) return new Response(null, { status: 403 });
  const bytes = await readUploadBytes(request, 8192);
  if (!bytes) return new Response(null, { status: 413 });

  try {
    const report = JSON.parse(new TextDecoder().decode(bytes))["csp-report"];
    const page = new URL(report["document-uri"]);
    if (page.origin === origin && report.disposition === "report" &&
        /^script-src(?:-attr|-elem)?$/.test(report["effective-directive"])) {
      // Never log a raw URL, query string, source sample, or the reported nonce.
      const blocked = report["blocked-uri"] === "inline" ? "inline" : "other";
      console.info("CSP script report", blocked);
    }
  } catch {
    return new Response(null, { status: 400 });
  }
  return new Response(null, { status: 204 });
}
