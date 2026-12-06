import Link from "next/link";
import { translations } from "@/lib/i18n";
import { getServerLanguage } from "@/lib/i18n/server";
import AppShell from "@/components/AppShell";
import SectionForm from "@/components/admin/SectionForm";
import {
  deleteSection,
  updateSection,
} from "@/app/actions/admin-sections";
import { canManageCourse } from "@/lib/auth/can-manage-course";
import { createClient } from "@/lib/supabase/server";

export default async function SectionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const language = await getServerLanguage();
  const copy = translations[language].admin;

  const allowed = await canManageCourse(id);

  if (!allowed) {
    return null;
  }

  const supabase = await createClient();

  const { data: course, error: courseError } =
    await supabase
      .from("courses")
      .select("id, title")
      .eq("id", id)
      .maybeSingle();

  if (courseError) {
    throw new Error(courseError.message);
  }

  if (!course) {
    return null;
  }


  const { data: sections, error } =
    await supabase
      .from("sections")
      .select(`
        id,
        title,
        order_index
      `)
      .eq("course_id", id)
      .order("order_index", {
        ascending: true,
      });


  if (error) {
    throw new Error(error.message);
  }


  return (
    <AppShell>

      <div
        className="max-w-6xl mx-auto w-full space-y-6"
        dir={language === "ar" ? "rtl" : "ltr"}
      >


        <section className="yw-page-banner rounded-[28px] bg-[var(--brand-surface)] p-8 text-[var(--brand-text)]">

          <Link
            href={`/admin/courses/${id}/edit`}
            className="text-sm font-bold text-[var(--brand-ink)] underline underline-offset-4"
          >
            {copy.backToCourse}
          </Link>


          <h1 className="text-3xl font-bold mt-5">
            {copy.courseContent}
          </h1>


          <p className="mt-2 text-[var(--brand-text-muted)]">
            {course.title}
          </p>


        </section>



        <SectionForm
          courseId={id}
        />



        {sections && sections.length > 0 ? (

          <div className="grid md:grid-cols-2 gap-5">

            {sections.map((section) => {

              const updateAction =
                updateSection.bind(
                  null,
                  section.id,
                  id
                );


              const deleteAction =
                deleteSection.bind(
                  null,
                  section.id,
                  id
                );


              return (

                <div
                  key={section.id}
                  className="bg-white rounded-[26px] border border-slate-100 shadow-sm p-5 space-y-5"
                >


                  <div className="flex justify-between items-start">

                    <span className="px-3 py-1 rounded-full bg-[var(--brand-ink-soft)] text-[var(--brand-ink)] text-xs font-bold">
                      {copy.section} {section.order_index}
                    </span>


                    <h2 className="font-bold text-lg text-slate-800 text-start">
                      {section.title}
                    </h2>

                  </div>



                  <form
                    action={updateAction}
                    className="space-y-4"
                  >

                    <div>

                      <label htmlFor={`section-name-${section.id}`} className="block text-sm font-bold text-slate-600 mb-2">
                        {copy.sectionName}
                      </label>


                      <input
                        id={`section-name-${section.id}`}
                        name="title"
                        defaultValue={section.title}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-start"
                        required
                      />

                    </div>



                    <div>

                      <label htmlFor={`section-order-${section.id}`} className="block text-sm font-bold text-slate-600 mb-2">
                        {copy.sectionOrder}
                      </label>


                      <input
                        id={`section-order-${section.id}`}
                        name="order_index"
                        type="number"
                        min="1"
                        defaultValue={section.order_index}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3"
                        required
                      />

                    </div>



                    <button
                      type="submit"
                      className="w-full bg-[#124b8a] hover:bg-[#0d3b6e] text-white py-3 rounded-xl font-bold transition"
                    >
                      {copy.saveChanges}
                    </button>


                  </form>



                  <div className="flex gap-3">

                    <Link
                      href={`/admin/courses/${id}/sections/${section.id}/lessons`}
                      className="flex-1 text-center bg-[var(--brand-success-bg)] text-[var(--brand-success)] hover:underline py-3 rounded-xl font-bold"
                    >
                      {copy.manageLessons}
                    </Link>


                    <form action={deleteAction}>
                      <button
                        type="submit"
                        className="px-5 bg-[var(--brand-danger-bg)] text-[var(--brand-danger)] hover:underline rounded-xl font-bold"
                      >
                        {copy.delete}
                      </button>
                    </form>


                  </div>


                </div>

              );

            })}

          </div>

        ) : (

          <div className="bg-white rounded-2xl border p-10 text-center text-slate-500">
            {copy.noSections}
          </div>

        )}


      </div>

    </AppShell>
  );
}
