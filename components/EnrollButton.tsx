"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { useRouter } from "next/navigation";
import {
  enrollInCourse,
  checkEnrollmentStatus,
} from "@/app/actions/enrollment";

export default function EnrollButton({
  courseId,
}: {
  courseId: string;
}) {
  const router = useRouter();
  const { t } = useLanguage();
  const copy = t.studentCourseActions;
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [enrolled, setEnrolled] = useState(false);
  const [message, setMessage] = useState<"alreadyEnrolled" | "enrolledSuccessfully" | "checkFailed" | "enrollFailed" | null>(null);

  useEffect(() => {
    async function checkStatus() {
      try {
        const status = await checkEnrollmentStatus(courseId);
        setEnrolled(status);
      } catch {
        setMessage("checkFailed");
      } finally {
        setChecking(false);
      }
    }

    checkStatus();
  }, [courseId]);

  async function handleEnroll() {
    try {
      setLoading(true);
      setMessage(null);

      const result = await enrollInCourse(
        courseId
      );

      setEnrolled(true);
      router.refresh();

      if (result.alreadyEnrolled) {
        setMessage("alreadyEnrolled");
      } else {
        setMessage("enrolledSuccessfully");
      }
    } catch {
      setMessage("enrollFailed");
    } finally {
      setLoading(false);
    }
  }

  if (checking) {
    return (
      <p className="mt-4 text-sm text-slate-500">
        {copy.checking}
      </p>
    );
  }

  return (
    <div className="mt-4 space-y-2">
      <button
        onClick={handleEnroll}
        disabled={loading || enrolled}
        className="px-6 py-3 bg-[#087a54] hover:bg-[#066b49] disabled:opacity-50 text-white font-bold rounded-xl transition-all"
      >
        {loading ? copy.enrolling : enrolled ? copy.enrolled : copy.enroll}
      </button>

      {message && (
        <p role="status" className="text-sm text-slate-600">
          {copy[message]}
        </p>
      )}
    </div>
  );
}
