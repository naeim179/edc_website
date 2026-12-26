"use client";

import {
  assignCourseToTeacher
} from "@/app/actions/teachers";

import { useId, useState, useTransition } from "react";
import { useLanguage } from "@/components/LanguageProvider";


type Teacher = {
  id: string;
  full_name: string | null;
};


export default function AssignTeacherForm({
  courseId,
  teachers,
}: {
  courseId: string;
  teachers: Teacher[];
}) {


  const [pending, startTransition] =
    useTransition();

  const { t, language } = useLanguage();
  const [error, setError] = useState(false);
  const teacherSelectId = useId();



  function submit(formData: FormData) {

    const teacherId =
      String(
        formData.get("teacherId")
      );


    setError(false);
    startTransition(async () => {
      const assignment = new FormData();
      assignment.set("courseId", courseId);
      try {
        await assignCourseToTeacher(teacherId, assignment);
      } catch {
        setError(true);
      }
    });

  }



  return (

    <form
      action={submit}
      className="bg-white border rounded-xl p-6 space-y-4"
    >


      <h2 className="font-bold mb-4">
        {t.admin.assignTeacher}
      </h2>



      <label htmlFor={teacherSelectId} className="block text-sm font-semibold">
        {t.admin.teacher}
      </label>
      <select
        id={teacherSelectId}
        name="teacherId"
        required
        className="w-full border rounded-lg p-3"
      >

        <option value="">
          {t.admin.chooseTeacher}
        </option>


        {teachers.map((teacher)=>(

          <option
            key={teacher.id}
            value={teacher.id}
          >
            {teacher.full_name ?? t.admin.noName}
          </option>

        ))}


      </select>



      {error && (
        <p role="alert" className="text-sm font-semibold text-[var(--brand-danger)]">
          {language === "ar"
            ? "تعذّر تعيين المدرّس. حدّث الصفحة للتأكد من التعيين الحالي ثم أعد المحاولة."
            : "Could not assign the teacher. Refresh to check the current assignment before retrying."}
        </p>
      )}
      <button
        disabled={pending}
        className="bg-[#087a54] text-white px-6 py-3 rounded-lg font-bold"
      >

        {pending
          ? t.admin.saving
          : t.admin.assign}

      </button>


    </form>

  );
}
