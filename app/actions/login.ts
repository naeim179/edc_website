"use server";

import { createClient } from "@/lib/supabase/server";
import { resolveLoginIdentifier } from "@/lib/resolve-login-identifier";

const COURSE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function loginWithIdentifier(
  identifier: string,
  password: string,
  bookingCourse?: string | null
): Promise<{ error?: string; role?: string; bookingPath?: string }> {
  if (!identifier?.trim() || !password) return { error: "invalid" };

  const email = await resolveLoginIdentifier(identifier);
  if (!email) return { error: "invalid" };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { error: "invalid" };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profile) {
    const { data: mfa } = await supabase.rpc("current_admin_mfa_status");
    if (mfa) return { role: "admin" };
  }

  const role = (profile?.role as string | undefined) ?? undefined;
  if (role !== "admin" && typeof bookingCourse === "string" && COURSE_ID.test(bookingCourse)) {
    return { role, bookingPath: `/courses/${bookingCourse}/schedule` };
  }

  return { role };
}
