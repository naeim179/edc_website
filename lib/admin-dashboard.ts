import type { SupabaseClient } from "@supabase/supabase-js";

export type DashboardAccess = {
  courses: boolean;
  students: boolean;
  enrollments: boolean;
  orders: boolean;
};
type Counter = PromiseLike<{ count: number | null; error: unknown }>;
async function count(allowed: boolean, read: () => Counter) {
  if (!allowed) return null;
  try {
    const result = await read();
    return result.error ? null : result.count;
  } catch {
    return null;
  }
}

export async function getAdminDashboardStats(db: SupabaseClient, show: DashboardAccess) {
  const options = { count: "exact", head: true } as const;
  const order = (status: string) =>
    count(show.orders, () => db.from("orders").select("id", options).eq("status", status));
  const [courses, students, enrollments, paid, failed, pending, proofs] = await Promise.all([
    count(show.courses, () => db.from("courses").select("id", options)),
    count(show.students, () => db.from("profiles").select("id", options).eq("role", "student")),
    count(show.enrollments, () => db.from("enrollments").select("id", options)),
    order("paid"),
    order("failed"),
    order("pending"),
    count(show.orders, () =>
      db
        .from("orders")
        .select("id", options)
        .eq("status", "pending")
        .eq("payment_method", "cliq")
        .not("payment_proof", "is", null),
    ),
  ]);
  return { courses, students, enrollments, paid, failed, pending, proofs };
}
export type DashboardStats = Awaited<ReturnType<typeof getAdminDashboardStats>>;
