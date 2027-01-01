import AppShell from "@/components/AppShell";
import TeacherAssignmentReviewsContent from "@/components/assignments/TeacherAssignmentReviewsContent";
import { gradingQueue } from "@/lib/grading-queue";
import { requireTeacher } from "@/lib/auth/require-teacher";

export default async function TeacherAssignmentReviewsPage() {
  const user = await requireTeacher();
  const items = await gradingQueue(user.id);
  return (
    <AppShell>
      <TeacherAssignmentReviewsContent assignments={items} />
    </AppShell>
  );
}
