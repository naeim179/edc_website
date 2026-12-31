import LoadFailure from "@/components/LoadFailure";
import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import MyCoursesContent from "@/components/MyCoursesContent";
import { getStudentCoursesSafe } from "@/lib/student-courses";
import { getUserRole } from "@/lib/auth/get-user-role";
import { createClient } from "@/lib/supabase/server";

export default async function MyCoursesPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <AppShell>
        <MyCoursesContent courses={[]} isAuthenticated={false} />
      </AppShell>
    );
  }

  const role = await getUserRole();

  if (role !== "student") {
    redirect("/");
  }

  const courses = await getStudentCoursesSafe(supabase, user.id);

  if (!courses) return <AppShell><LoadFailure /></AppShell>;
  return (
    <AppShell>
      <MyCoursesContent courses={courses} isAuthenticated={true} />
    </AppShell>
  );
}
