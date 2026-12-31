import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// Only pass a verified server-side actor, never an incoming header or form field.
export function createAdminClient(actorId?: string) {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      global: actorId ? { headers: { "x-academy-admin": actorId } } : undefined,
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
}

// Auth admin requests commit outside Postgres. Record successful operations
// separately, without logging account details or implying a safe retry.
export async function recordAccountChange(
  db: ReturnType<typeof createAdminClient>, actorId:string, targetId:string,
  operation:"block" | "unblock" | "delete",
) {
  const {data} = await db.from("profiles").select("full_name, username").eq("id",actorId).single();
  const {error} = await db.from("admin_activity").insert({
    actor_id:actorId, actor_label:data?.full_name || data?.username || actorId,
    target_id:targetId, entity:"profiles", operation,
  });
  if (error) throw new Error("تم تحديث الحساب وتعذّر تسجيل العملية. راجع الحساب قبل إعادة المحاولة.");
}
