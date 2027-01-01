import LoadFailure from "@/components/LoadFailure";
import { nextActiveCourse } from "@/lib/learning-progress";
import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import HomeContent from "@/components/HomeContent";
import { fetchCatalogCourses } from "@/lib/course-catalog";
import {
  getStudentCoursesSafe,
  type StudentCourse,
} from "@/lib/student-courses";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let displayName = "";
  let studentCourses: StudentCourse[] = [];

  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, role")
      .eq("id", user.id)
      .maybeSingle();

    const role = profile?.role ?? null;

    if (role === "admin") {
      redirect("/admin");
    }

    if (role === "teacher") {
      redirect("/teacher");
    }

    displayName =
      profile?.full_name?.trim() ||
      user.email?.split("@")[0] ||
      "";

    const mine = await getStudentCoursesSafe(supabase, user.id);
    if (!mine) return <AppShell><LoadFailure /></AppShell>;
    studentCourses = mine;
  }

  const courses = await fetchCatalogCourses(
    supabase,
    studentCourses,
    { limit: 6 }
  );

  const continueCourse = nextActiveCourse(studentCourses);

  const stats = {
    enrolled: studentCourses.length,
    completedLessons: studentCourses.reduce(
      (total, course) => total + course.completedLessons,
      0
    ),
    completedCourses: studentCourses.filter(
      (course) => course.totalLessons > 0 && course.progress >= 100
    ).length,
  };

  return (
    <AppShell>
      <HomeContent
        isAuthenticated={Boolean(user)}
        displayName={displayName}
        stats={stats}
        continueCourse={continueCourse}
        studentCourses={studentCourses}
        courses={courses}
      />
    </AppShell>
  );
}
