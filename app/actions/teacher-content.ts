"use server";

import { parseMeetingUrl } from "@/lib/meeting-url";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageCourse } from "@/lib/auth/can-manage-course";
import { readLessonVideoForm } from "@/lib/lesson-video";

async function requireCourseAccess(courseId: string) {
  const allowed = await canManageCourse(courseId);

  if (!allowed) {
    throw new Error("Unauthorized");
  }
}

async function requireSectionInCourse(
  sectionId: string,
  courseId: string
) {
  const admin = createAdminClient();

  const { data: section, error } = await admin
    .from("sections")
    .select("id")
    .eq("id", sectionId)
    .eq("course_id", courseId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  if (!section) {
    throw new Error("Section not found");
  }
}

export async function teacherCreateSection(
  courseId: string,
  formData: FormData
) {
  await requireCourseAccess(courseId);

  const title = String(formData.get("title") ?? "").trim();

  if (!title) {
    throw new Error("اسم القسم مطلوب");
  }

  const admin = createAdminClient();

  const { data: lastSection } = await admin
    .from("sections")
    .select("order_index")
    .eq("course_id", courseId)
    .order("order_index", { ascending: false })
    .limit(1)
    .maybeSingle();

  const orderIndex = (lastSection?.order_index ?? 0) + 1;

  const { error } = await admin
    .from("sections")
    .insert({
      course_id: courseId,
      title,
      order_index: orderIndex,
    });

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(`/teacher/courses/${courseId}`);
  revalidatePath(`/teacher/courses/${courseId}/sections`);
}

export async function teacherUpdateSection(
  sectionId: string,
  courseId: string,
  formData: FormData
) {
  await requireCourseAccess(courseId);
  await requireSectionInCourse(sectionId, courseId);

  const title = String(formData.get("title") ?? "").trim();
  const orderIndex = Number(formData.get("order_index"));

  if (!title) {
    throw new Error("اسم القسم مطلوب");
  }

  if (!Number.isInteger(orderIndex) || orderIndex < 1) {
    throw new Error("ترتيب القسم غير صحيح");
  }

  const admin = createAdminClient();

  const { error } = await admin
    .from("sections")
    .update({
      title,
      order_index: orderIndex,
    })
    .eq("id", sectionId)
    .eq("course_id", courseId);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(`/teacher/courses/${courseId}`);
  revalidatePath(`/teacher/courses/${courseId}/sections`);
}

export async function teacherDeleteSection(
  sectionId: string,
  courseId: string
) {
  await requireCourseAccess(courseId);
  await requireSectionInCourse(sectionId, courseId);

  const admin = createAdminClient();

  const { error } = await admin
    .from("sections")
    .delete()
    .eq("id", sectionId)
    .eq("course_id", courseId);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(`/teacher/courses/${courseId}`);
  revalidatePath(`/teacher/courses/${courseId}/sections`);
}

export async function teacherCreateLesson(
  sectionId: string,
  courseId: string,
  formData: FormData
) {
  await requireCourseAccess(courseId);
  await requireSectionInCourse(sectionId, courseId);

  const title = String(formData.get("title") ?? "").trim();
  const orderIndex = Number(formData.get("order_index") ?? 0);
  const isFreePreview =
    formData.get("is_free_preview") === "on";

  const lessonType =
    String(formData.get("lesson_type") ?? "recorded");

  const livePlatform =
    String(formData.get("live_platform") ?? "");

  const liveSchedule =
    String(formData.get("live_schedule") ?? "");

  if (!title) {
    throw new Error("عنوان الدرس مطلوب");
  }

  if (
    lessonType !== "recorded" &&
    lessonType !== "live"
  ) {
    throw new Error("نوع الدرس غير صحيح");
  }

  const liveUrl = lessonType === "live"
    ? parseMeetingUrl(String(formData.get("content_url") ?? ""))
    : null;

  if (
    lessonType === "live" &&
    !liveUrl
  ) {
    throw new Error(
      "أدخل رابط HTTPS صالحًا لاجتماع Zoom أو Google Meet أو Microsoft Teams."
    );
  }

  const video =
    lessonType === "live"
      ? {
          content_url: liveUrl,
          video_provider: null,
          youtube_video_id: null,
          mux_asset_id: null,
          mux_playback_id: null,
          bunny_library_id: null,
          bunny_video_id: null,
        }
      : readLessonVideoForm(formData);

  const admin = createAdminClient();

  const { error } = await admin
    .from("lessons")
    .insert({
      section_id: sectionId,
      title,
      ...video,
      order_index: orderIndex,
      is_free_preview: isFreePreview,
      lesson_type: lessonType,
      live_platform:
        lessonType === "live"
          ? livePlatform
          : null,
      live_schedule:
        lessonType === "live"
          ? liveSchedule
          : null,
    });

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(
    `/teacher/courses/${courseId}/sections/${sectionId}/lessons`
  );

  revalidatePath(
    `/teacher/courses/${courseId}/sections`
  );
}

export async function teacherUpdateLesson(
  lessonId: string,
  courseId: string,
  sectionId: string,
  formData: FormData
) {
  await requireCourseAccess(courseId);
  await requireSectionInCourse(sectionId, courseId);

  const title =
    String(
      formData.get("title") ?? ""
    ).trim();

  const orderIndex =
    Number(
      formData.get("order_index") ?? 0
    );

  const isFreePreview =
    formData.get("is_free_preview") === "on";

  const lessonType =
    String(
      formData.get("lesson_type") ?? "recorded"
    );

  const livePlatform =
    String(
      formData.get("live_platform") ?? ""
    );

  const liveSchedule =
    String(
      formData.get("live_schedule") ?? ""
    );

  const liveUrl = lessonType === "live"
    ? parseMeetingUrl(String(formData.get("content_url") ?? ""))
    : null;

  if (!title) {
    throw new Error("عنوان الدرس مطلوب");
  }

  if (
    lessonType !== "recorded" &&
    lessonType !== "live"
  ) {
    throw new Error("نوع الدرس غير صحيح");
  }

  if (
    lessonType === "live" &&
    !liveUrl
  ) {
    throw new Error(
      "أدخل رابط HTTPS صالحًا لاجتماع Zoom أو Google Meet أو Microsoft Teams."
    );
  }

  const video =
    lessonType === "live"
      ? {
          content_url: liveUrl,
          video_provider: null,
          youtube_video_id: null,
          mux_asset_id: null,
          mux_playback_id: null,
          bunny_library_id: null,
          bunny_video_id: null,
        }
      : readLessonVideoForm(formData);

  const admin = createAdminClient();

  const { data: lesson } = await admin
    .from("lessons")
    .select("id")
    .eq("id", lessonId)
    .eq("section_id", sectionId)
    .maybeSingle();

  if (!lesson) {
    throw new Error("Lesson not found");
  }

  const { error } = await admin
    .from("lessons")
    .update({
      title,
      ...video,
      order_index: orderIndex,
      is_free_preview: isFreePreview,
      lesson_type: lessonType,
      live_platform:
        lessonType === "live"
          ? livePlatform
          : null,
      live_schedule:
        lessonType === "live"
          ? liveSchedule
          : null,
    })
    .eq("id", lessonId);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(
    `/teacher/courses/${courseId}/sections/${sectionId}/lessons`
  );

  revalidatePath(
    `/teacher/courses/${courseId}/sections`
  );
}

export async function teacherDeleteLesson(
  lessonId: string,
  courseId: string,
  sectionId: string
) {
  await requireCourseAccess(courseId);
  await requireSectionInCourse(sectionId, courseId);

  const admin = createAdminClient();

  const { error } = await admin
    .from("lessons")
    .delete()
    .eq("id", lessonId)
    .eq("section_id", sectionId);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(
    `/teacher/courses/${courseId}/sections/${sectionId}/lessons`
  );

  revalidatePath(
    `/teacher/courses/${courseId}/sections`
  );
}


// Backward compatibility aliases

export const createTeacherLesson =
  teacherCreateLesson;


export const createTeacherSection =
  teacherCreateSection;
