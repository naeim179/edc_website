import AppShell from "@/components/AppShell";
import TeacherAssignmentReviewsContent, {
  type AssignmentItem,
} from "@/components/assignments/TeacherAssignmentReviewsContent";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireTeacher } from "@/lib/auth/require-teacher";

export default async function TeacherAssignmentReviewsPage() {
  const user = await requireTeacher();
  const admin = createAdminClient();
  const items: AssignmentItem[] = [];
  const batchSize = 250;

  // Both inner joins are required: filter the parent assignments by this instructor.
  // Count each status in Postgres so a row limit on student submissions cannot
  // silently drop work from the queue. No answers are needed for this view.
  for (let start = 0; ; start += batchSize) {
    const { data, error } = await admin
      .from("assignments")
      .select(`
        id, course_id, title, due_at, max_score, is_multiple_choice,
        course:courses!inner(title, course_instructors!inner(teacher_id)),
        submitted:assignment_submissions(count),
        waiting:assignment_submissions(count),
        graded:assignment_submissions(count)
      `)
      .eq("course.course_instructors.teacher_id", user.id)
      .neq("submitted.status", "draft")
      .in("waiting.status", ["submitted", "late"])
      .eq("graded.status", "graded")
      .order("created_at", { ascending: false })
      .order("id")
      .range(start, start + batchSize - 1);

    if (error) throw new Error("Unable to load the grading queue", { cause: error });
    for (const row of data) {
      const course = Array.isArray(row.course) ? row.course[0] : row.course;
      items.push({
        id: row.id,
        title: row.title,
        courseId: row.course_id,
        courseTitle: course.title,
        dueAt: row.due_at,
        maxScore: Number(row.max_score),
        totalSubmissions: row.submitted[0]?.count ?? 0,
        waitingReview: row.is_multiple_choice ? 0 : row.waiting[0]?.count ?? 0,
        graded: row.graded[0]?.count ?? 0,
      });
    }
    if (data.length < batchSize) break;
  }

  return (
    <AppShell>
      <TeacherAssignmentReviewsContent assignments={items} />
    </AppShell>
  );
}
