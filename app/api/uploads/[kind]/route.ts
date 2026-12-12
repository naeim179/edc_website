import { hasAdminPermission } from "@/lib/auth/admin-access";
import { getImageObjectPath } from "@/lib/storage-images";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { supportSameOrigin, UUID } from "@/lib/support/validation";
import { imageUploadType, matchesUploadType, readUploadBytes } from "@/lib/upload-bytes";

export async function POST(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  if (!supportSameOrigin(request)) return new Response(null, { status: 403 });

  const { kind } = await params;
  if (kind !== "profiles" && kind !== "teachers" && kind !== "courses" && kind !== "payment-proof") {
    return new Response(null, { status: 404 });
  }

  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return new Response(null, { status: 401 });

  if (kind === "courses" && !await hasAdminPermission("manage_courses")) {
    return new Response(null, { status: 403 });
  }
  if (kind === "teachers") {
    const { data: profile, error } = await db.rpc("read_own_profile").select("role").maybeSingle();
    if (error || (profile?.role !== "teacher" && !await hasAdminPermission("manage_teachers"))) {
      return new Response(null, { status: 403 });
    }
  }

  const admin = createAdminClient();
  const proofOrder = new URL(request.url).searchParams.get("order") ?? "";
  const studentId = user.id;
  function eligibleOrder(path?: string) {
    const orders = admin.from("orders");
    const query = path ? orders.update({ payment_proof: path }).select("id") : orders.select("id");
    return query.eq("id", proofOrder).eq("user_id", studentId)
      .eq("payment_method", "cliq").eq("source", "manual").eq("status", "pending").is("payment_proof", null);
  }

  if (kind === "payment-proof") {
    if (!UUID.test(proofOrder)) return new Response(null, { status: 400 });
    // Scope the read and the eventual write identically, including the pending state.
    const { data, error } = await eligibleOrder().maybeSingle();
    if (error) return new Response(null, { status: 500 });
    if (!data) return new Response(null, { status: 409 });
  }

  const bytes = await readUploadBytes(request);
  if (!bytes) return new Response(null, { status: 413 });

  const image = imageUploadType(bytes);
  if (!image || !matchesUploadType(request, image.mime) || (kind === "payment-proof" && image.ext === "webp")) {
    return new Response(null, { status: 415 });
  }

  const name = `${crypto.randomUUID()}.${image.ext}`;
  const path = kind === "payment-proof" ? `${user.id}/${name}` : `${kind}/${user.id}/${name}`;
  const bucket = admin.storage.from(kind === "payment-proof" ? "payment-proofs" : "images");
  const { error: uploadError } = await bucket.upload(path, bytes, { contentType: image.mime, upsert: false });
  if (uploadError) return new Response(null, { status: 500 });

  if (kind === "payment-proof") {
    const { data, error } = await eligibleOrder(path).maybeSingle();
    // An ambiguous DB failure could have committed, so keep that proof for reconciliation.
    if (error) return new Response(null, { status: 500 });
    if (!data) {
      await bucket.remove([path]);
      return new Response(null, { status: 409 });
    }
    return Response.json({ ok: true });
  }

  const oldImage = new URL(request.url).searchParams.get("replace");
  if (oldImage && kind !== "courses") {
    const oldPath = getImageObjectPath(oldImage, process.env.NEXT_PUBLIC_SUPABASE_URL!);
    if (oldPath?.startsWith(`${kind}/${user.id}/`)) await bucket.remove([oldPath]);
    else if (oldPath) await db.storage.from("images").remove([oldPath]);
  }

  return Response.json({ url: bucket.getPublicUrl(path).data.publicUrl });
}
