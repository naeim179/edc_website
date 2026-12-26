import Link from "next/link";
import { requirePermission } from "@/lib/auth/admin-access";
import AppShell from "@/components/AppShell";
import { createClient } from "@/lib/supabase/server";
import AssignTeacherForm from "./AssignTeacherForm";
import { translations } from "@/lib/i18n";
import { getServerLanguage } from "@/lib/i18n/server";


export default async function CourseTeachersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {

  await requirePermission("manage_teachers");
  const { id } = await params;
  const language = await getServerLanguage();
  const t = translations[language];

  const supabase = await createClient();


  const { data: teachers } =
    await supabase
      .from("profiles")
      .select("id, full_name")
      .eq("role", "teacher")
      .order("created_at", {
        ascending: false,
      });



  const { data: assignedTeachers, error: assignmentError } =
    await supabase
      .from("course_instructors")
      .select(`
        id,
        teacher:profiles (
          full_name
        )
      `)
      .eq("course_id", id)
      .overrideTypes<
        { id: string; teacher: { full_name: string | null } | null }[],
        { merge: false }
      >();



  if (assignmentError) throw new Error("Could not load teacher assignments");
  const hasAssignedTeacher = Boolean(assignedTeachers?.length);

  return (
    <AppShell>

      <div
        className="mx-auto max-w-4xl p-0 sm:p-6"
        dir={language === "ar" ? "rtl" : "ltr"}
      >

        <h1 className="text-2xl font-bold mb-6">
          {t.admin.manageTeachers}
        </h1>


        {hasAssignedTeacher ? (
          <p className="rounded-xl border p-4">
            {language === "ar"
              ? "للتغيير، أزل التعيين الحالي من صفحة المدرّسين أولًا."
              : "To change teachers, remove the current assignment from the teachers page first."}{" "}
            <Link href="/admin/teachers" className="font-bold underline">{t.admin.manageTeachers}</Link>
          </p>
        ) : (
          <AssignTeacherForm courseId={id} teachers={teachers ?? []} />
        )}



        <div className="mt-8 bg-white border rounded-xl p-6">


          <h2 className="font-bold mb-4">
            {t.admin.currentTeachers}
          </h2>



          {assignedTeachers?.map((item)=>(

            <div
              key={item.id}
              className="border rounded-lg p-3 mb-2"
            >

              👨‍🏫{" "}
              {item.teacher?.full_name ?? t.admin.noName}

            </div>

          ))}



          {(!assignedTeachers ||
            assignedTeachers.length === 0) && (

            <p className="text-slate-500">
              {t.admin.noAssignedTeachers}
            </p>

          )}


        </div>


      </div>

    </AppShell>
  );
}
