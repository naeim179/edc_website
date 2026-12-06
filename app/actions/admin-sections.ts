"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canManageCourse } from "@/lib/auth/can-manage-course";

export async function createSection(
  courseId: string,
  formData: FormData
): Promise<{
  success: boolean;
  message: "titleRequired" | "createFailed" | "added";
}> {
  const allowed = await canManageCourse(courseId);

  if (!allowed) {
    throw new Error("Unauthorized");
  }

  const supabase = await createClient();

  const title = String(
    formData.get("title") ?? ""
  ).trim();

  if (!title) {
    return {
      success: false,
      message: "titleRequired",
    };
  }

  const { error } = await supabase.rpc(
    "admin_create_section",
    {
      p_course_id: courseId,
      p_title: title,
    }
  );

  if (error) {
    console.error("Could not create section", error);
    return {
      success: false,
      message: "createFailed",
    };
  }

  revalidatePath(
    `/admin/courses/${courseId}/sections`
  );

  return {
    success: true,
    message: "added",
  };
}


export async function updateSection(
  sectionId: string,
  courseId: string,
  formData: FormData
) {
  const allowed = await canManageCourse(courseId);

  if (!allowed) {
    throw new Error("Unauthorized");
  }

  const supabase = await createClient();

  const title = String(
    formData.get("title") ?? ""
  ).trim();

  const orderIndex = Number(
    formData.get("order_index")
  );

  if (!title) {
    throw new Error("Section title is required");
  }

  if (
    !Number.isInteger(orderIndex) ||
    orderIndex < 1
  ) {
    throw new Error(
      "Section order must be 1 or greater"
    );
  }

  const { error } = await supabase.rpc(
    "admin_update_section",
    {
      p_section_id: sectionId,
      p_course_id: courseId,
      p_title: title,
      p_order_index: orderIndex,
    }
  );

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(
    `/admin/courses/${courseId}/sections`
  );
}


export async function deleteSection(
  sectionId: string,
  courseId: string
) {
  const allowed = await canManageCourse(courseId);

  if (!allowed) {
    throw new Error("Unauthorized");
  }

  const supabase = await createClient();

  const { error } = await supabase.rpc(
    "admin_delete_section",
    {
      p_section_id: sectionId,
      p_course_id: courseId,
    }
  );

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(
    `/admin/courses/${courseId}/sections`
  );
}
