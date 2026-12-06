import { translations } from "@/lib/i18n";
import { getServerLanguage } from "@/lib/i18n/server";
import AppShell from "@/components/AppShell";
import CourseForm from "@/components/admin/CourseForm";

export default async function NewCoursePage() {
  const language = await getServerLanguage();
  return (
    <AppShell>
      <div className="max-w-4xl mx-auto w-full space-y-6">
        <h1 className="text-2xl font-bold text-start">
          {translations[language].courseForm.newHeading}
        </h1>

        <CourseForm />
      </div>
    </AppShell>
  );
}
