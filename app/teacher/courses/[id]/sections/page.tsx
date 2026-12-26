import AppShell from "@/components/AppShell";
import TeacherSectionsContent from "@/components/TeacherSectionsContent";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { notFound } from "next/navigation";


export default async function TeacherSectionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {

  const user = await requireTeacher();

  const { id } = await params;

  const supabase = await createClient();


  const { data: assignment, error: assignmentError } =
    await supabase
      .from("course_instructors")
      .select("course_id")
      .eq("course_id", id)
      .eq("teacher_id", user.id)
      .maybeSingle();


  if (assignmentError) throw new Error("Could not verify course assignment");
  if (!assignment) {
    return notFound();
  }


  const { data: sections, error: sectionsError } =
    await createAdminClient()
      .from("sections")
      .select(`
        id,
        title,
        lessons(
          id,
          title
        )
      `)
      .eq("course_id", id)
      .order("order_index");


  if (sectionsError) throw new Error("Could not load course sections");

  return (
    <AppShell>
      <TeacherSectionsContent
        courseId={id}
        sections={sections ?? []}
      />
    </AppShell>
  );
}
