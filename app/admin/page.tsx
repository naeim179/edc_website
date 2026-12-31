import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import AdminDashboardContent from "@/components/AdminDashboardContent";
import { getAdminAccess } from "@/lib/auth/admin-access";
import { createClient } from "@/lib/supabase/server";
import { getAdminDashboardStats } from "@/lib/admin-dashboard";

export default async function AdminDashboardPage() {
  const access = await getAdminAccess();

  if (!access) {
    redirect("/");
  }

  const can = (permission: string) =>
    access.isSuper || access.permissions.includes(permission);

  const show = {
    courses: can("manage_courses"),
    students: can("manage_students"),
    enrollments: can("manage_students"),
    orders: can("view_orders"),
  };

  const supabase = await createClient();
  const stats = await getAdminDashboardStats(supabase, show);

  return (
    <AppShell>
      <AdminDashboardContent show={show} stats={stats} superAdmin={access.isSuper} />
    </AppShell>
  );
}
