"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requirePermission } from "@/lib/auth/admin-access";
import type { en } from "@/lib/i18n/en";
import { createAdminClient } from "@/lib/supabase/admin";

export type CourseValidationKey = keyof typeof en.courseForm.errors;

class CourseValidationError extends Error {
  constructor(readonly key: CourseValidationKey) {
    super(key);
  }
}

type CourseType =
  | "group"
  | "private";

type PrivateSlotInput = {
  day_of_week: number;
  start_time: string;
  end_time: string;
};

function getMaxStudents(
  formData: FormData,
  courseType: CourseType
) {
  if (courseType === "private") {
    return null;
  }

  const value = Number(
    formData.get("max_students") ?? 30
  );

  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > 500
  ) {
    throw new CourseValidationError("studentLimit");
  }

  return value;
}

function getDiscount(
  formData: FormData
) {
  const discountTypeRaw = String(
    formData.get("discount_type") ??
      "percentage"
  );

  const discountType =
    discountTypeRaw === "fixed"
      ? "fixed"
      : "percentage";

  const discountValue = Number(
    formData.get("discount_value") ?? 0
  );

  if (
    !Number.isFinite(discountValue) ||
    discountValue < 0
  ) {
    throw new CourseValidationError("discountValue");
  }

  if (
    discountType === "percentage" &&
    discountValue > 100
  ) {
    throw new CourseValidationError("discountPercentage");
  }

  return {
    discountType,
    discountValue,
  };
}

function validTime(
  value: string
) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(
    value
  );
}

function parsePrivateSlots(
  formData: FormData
): PrivateSlotInput[] {
  const raw = String(
    formData.get(
      "private_slots_json"
    ) ?? "[]"
  );

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CourseValidationError("privateSlots");
  }

  if (!Array.isArray(parsed)) {
    throw new CourseValidationError("privateSlots");
  }

  const unique =
    new Map<
      string,
      PrivateSlotInput
    >();

  for (const value of parsed) {
    if (
      !value ||
      typeof value !== "object"
    ) {
      throw new CourseValidationError("privateSlots");
    }

    const item =
      value as Record<
        string,
        unknown
      >;

    const day =
      Number(item.day_of_week);

    const startTime =
      String(
        item.start_time ?? ""
      ).slice(0, 5);

    const endTime =
      String(
        item.end_time ?? ""
      ).slice(0, 5);

    if (
      !Number.isInteger(day) ||
      day < 0 ||
      day > 6 ||
      !validTime(startTime) ||
      !validTime(endTime) ||
      endTime <= startTime
    ) {
      throw new CourseValidationError("privateSlots");
    }

    unique.set(
      `${day}-${startTime}-${endTime}`,
      {
        day_of_week: day,
        start_time: startTime,
        end_time: endTime,
      }
    );
  }

  if (unique.size > 100) {
    throw new CourseValidationError("privateSlotLimit");
  }

  return Array.from(
    unique.values()
  );
}

function getSchedule(
  formData: FormData,
  courseType: CourseType,
  isPublished: boolean
) {
  const registrationOpen =
    formData.get(
      "registration_open"
    ) === "on";

  if (courseType === "group") {
    const dayRaw = String(
      formData.get(
        "group_day_of_week"
      ) ?? ""
    );

    const startTime = String(
      formData.get(
        "group_start_time"
      ) ?? ""
    ).slice(0, 5);

    const endTime = String(
      formData.get(
        "group_end_time"
      ) ?? ""
    ).slice(0, 5);

    const day =
      dayRaw === ""
        ? null
        : Number(dayRaw);

    const validDay =
      day !== null &&
      Number.isInteger(day) &&
      day >= 0 &&
      day <= 6;

    const validGroupTime =
      validTime(startTime) &&
      validTime(endTime) &&
      endTime > startTime;

    if (
      registrationOpen &&
      isPublished &&
      (
        !validDay ||
        !validGroupTime
      )
    ) {
      throw new CourseValidationError("groupSchedule");
    }

    return {
      registrationOpen,
      groupDay:
        validDay
          ? day
          : null,
      groupTime:
        validGroupTime
          ? startTime
          : null,
      groupEndTime:
        validGroupTime
          ? endTime
          : null,
      privateSlots:
        [] as PrivateSlotInput[],
    };
  }

  const privateSlots =
    parsePrivateSlots(
      formData
    );

  if (
    registrationOpen &&
    isPublished &&
    privateSlots.length === 0
  ) {
    throw new CourseValidationError("privateSchedule");
  }

  return {
    registrationOpen,
    groupDay: null,
    groupTime: null,
    groupEndTime: null,
    privateSlots,
  };
}

async function savePrivateSlots(
  db: ReturnType<typeof createAdminClient>,
  courseId: string,
  slots: PrivateSlotInput[]
) {


  const {
    error: deleteError,
  } = await db
    .from(
      "private_course_availability"
    )
    .delete()
    .eq(
      "course_id",
      courseId
    );

  if (deleteError) {
    throw new Error(
      deleteError.message
    );
  }

  if (slots.length === 0) {
    return;
  }

  const {
    error: insertError,
  } = await db
    .from(
      "private_course_availability"
    )
    .insert(
      slots.map((slot) => ({
        course_id:
          courseId,
        day_of_week:
          slot.day_of_week,
        start_time:
          slot.start_time,
        end_time:
          slot.end_time,
        is_active: true,
      }))
    );

  if (insertError) {
    throw new Error(
      insertError.message
    );
  }
}

export async function saveCourse(courseId: string | null, formData: FormData) {
  try {
    if (courseId === null) {
      await createCourse(formData);
    } else {
      await updateCourse(courseId, formData);
    }
  } catch (error) {
    if (error instanceof CourseValidationError) {
      return { error: error.key };
    }
    throw error;
  }
}

async function createCourse(
  formData: FormData
) {
  const access = await requirePermission(
    "manage_courses"
  );

  const db =
    createAdminClient(access.userId);

  const title = String(
    formData.get("title") ?? ""
  ).trim();

  const description = String(
    formData.get(
      "description"
    ) ?? ""
  );

  const category = String(
    formData.get(
      "category"
    ) ?? ""
  );

  const imageUrl = String(
    formData.get(
      "image_url"
    ) ?? ""
  ).trim();

  const courseTypeRaw = String(
    formData.get(
      "course_type"
    ) ?? ""
  );

  if (
    courseTypeRaw !== "group" &&
    courseTypeRaw !== "private"
  ) {
    throw new CourseValidationError("courseType");
  }

  const courseType:
    CourseType =
      courseTypeRaw;

  const deliveryType = String(
    formData.get(
      "delivery_type"
    ) ?? "recorded"
  );

  const isFree =
    formData.get(
      "is_free"
    ) === "on";

  const sandboxEnabled = !isFree && formData.get("paypal_sandbox_enabled") === "on";
  const paypalPlanId = sandboxEnabled ? String(formData.get("paypal_sandbox_plan_id") ?? "").trim() || null : null;
  const paypalPrice = sandboxEnabled ? String(formData.get("paypal_sandbox_price") ?? "").trim() : "";
  const paypalPriceCents = sandboxEnabled ? Math.round(Number(paypalPrice) * 100) : null;
  if (sandboxEnabled && (
    (paypalPlanId !== null && !/^P-[A-Z0-9]{1,64}$/.test(paypalPlanId)) ||
    !/^\d{1,5}(?:\.\d{1,2})?$/.test(paypalPrice) || !paypalPriceCents
  )) throw new CourseValidationError("paypalSandbox");

  const paymentMode = formData.get("payment_mode") ?? "both";
  if (paymentMode !== "both" && paymentMode !== "paytabs" &&
      (paymentMode !== "cliq" || courseType === "private")) {
    throw new CourseValidationError("paymentMode");
  }

  const coursePrice =
    isFree
      ? 0
      : Number(
          formData.get(
            "course_price"
          ) ?? 0
        );

  const isPublished =
    formData.get(
      "is_published"
    ) === "on";

  if (!title) {
    throw new CourseValidationError("title");
  }

  if (
    ![
      "recorded",
      "live",
    ].includes(
      deliveryType
    )
  ) {
    throw new CourseValidationError("deliveryType");
  }

  if (
    !Number.isFinite(
      coursePrice
    ) ||
    coursePrice < 0
  ) {
    throw new CourseValidationError("price");
  }

  const {
    discountType,
    discountValue,
  } = getDiscount(
    formData
  );

  if (
    discountType ===
      "fixed" &&
    discountValue >
      coursePrice
  ) {
    throw new CourseValidationError("discountExceedsPrice");
  }

  const schedule =
    getSchedule(
      formData,
      courseType,
      isPublished
    );

  const maxStudents =
    getMaxStudents(
      formData,
      courseType
    );

  const {
    data: createdCourse,
    error,
  } = await db
    .from("courses")
    .insert({
      title,
      description,
      category,
      image_url:
        imageUrl || null,
      course_type:
        courseType,
      delivery_type:
        deliveryType,
      payment_mode: paymentMode,
      paypal_sandbox_plan_id: paypalPlanId,
      paypal_sandbox_price_cents: paypalPriceCents,
      price:
        coursePrice,
      currency:
        "USD",
      is_free:
        isFree,
      discount_type:
        discountType,
      discount_value:
        discountValue,
      is_published:
        isPublished,

      registration_open:
        schedule.registrationOpen,

      max_students:
        maxStudents,

      group_day_of_week:
        schedule.groupDay,

      group_start_time:
        schedule.groupTime,

      group_end_time:
        schedule.groupEndTime,
    })
    .select("id")
    .single();

  if (
    error ||
    !createdCourse
  ) {
    throw new Error(
      error?.message ??
        "تعذر إنشاء الدورة"
    );
  }

  try {
    if (
      courseType ===
      "private"
    ) {
      await savePrivateSlots(
        db,
        createdCourse.id,
        schedule.privateSlots
      );
    }
  } catch (scheduleError) {
    await db
      .from("courses")
      .delete()
      .eq(
        "id",
        createdCourse.id
      );

    throw scheduleError;
  }

  revalidatePath(
    "/admin/courses"
  );
  revalidatePath(
    "/courses"
  );

  redirect(
    "/admin/courses"
  );
}

export async function deleteCourse(
  courseId: string
) {
  const access = await requirePermission(
    "manage_courses"
  );

  const db =
    createAdminClient(access.userId);

  const { error } =
    await db
      .from("courses")
      .delete()
      .eq(
        "id",
        courseId
      );

  if (error) {
    throw new Error(
      error.message
    );
  }

  revalidatePath(
    "/admin/courses"
  );
  revalidatePath(
    "/courses"
  );
}

async function updateCourse(
  courseId: string,
  formData: FormData
) {
  const access = await requirePermission(
    "manage_courses"
  );

  const db =
    createAdminClient(access.userId);

  const {
    data: existing,
    error:
      existingError,
  } = await db
    .from("courses")
    .select(
      "id, course_type"
    )
    .eq(
      "id",
      courseId
    )
    .maybeSingle();

  if (
    existingError ||
    !existing
  ) {
    throw new Error(
      existingError?.message ??
        "الدورة غير موجودة"
    );
  }

  const courseType =
    existing.course_type as
      CourseType;

  const title = String(
    formData.get(
      "title"
    ) ?? ""
  ).trim();

  const description =
    String(
      formData.get(
        "description"
      ) ?? ""
    );

  const category = String(
    formData.get(
      "category"
    ) ?? ""
  );

  const imageUrl = String(
    formData.get(
      "image_url"
    ) ?? ""
  ).trim();

  const deliveryType =
    String(
      formData.get(
        "delivery_type"
      ) ?? "recorded"
    );

  const isFree =
    formData.get(
      "is_free"
    ) === "on";

  const sandboxEnabled = !isFree && formData.get("paypal_sandbox_enabled") === "on";
  const paypalPlanId = sandboxEnabled ? String(formData.get("paypal_sandbox_plan_id") ?? "").trim() || null : null;
  const paypalPrice = sandboxEnabled ? String(formData.get("paypal_sandbox_price") ?? "").trim() : "";
  const paypalPriceCents = sandboxEnabled ? Math.round(Number(paypalPrice) * 100) : null;
  if (sandboxEnabled && (
    (paypalPlanId !== null && !/^P-[A-Z0-9]{1,64}$/.test(paypalPlanId)) ||
    !/^\d{1,5}(?:\.\d{1,2})?$/.test(paypalPrice) || !paypalPriceCents
  )) throw new CourseValidationError("paypalSandbox");

  const paymentMode = formData.get("payment_mode") ?? "both";
  if (paymentMode !== "both" && paymentMode !== "paytabs" &&
      (paymentMode !== "cliq" || courseType === "private")) {
    throw new CourseValidationError("paymentMode");
  }

  const coursePrice =
    isFree
      ? 0
      : Number(
          formData.get(
            "course_price"
          ) ?? 0
        );

  const isPublished =
    formData.get(
      "is_published"
    ) === "on";

  if (!title) {
    throw new CourseValidationError("title");
  }

  if (
    ![
      "recorded",
      "live",
    ].includes(
      deliveryType
    )
  ) {
    throw new CourseValidationError("deliveryType");
  }

  if (
    !Number.isFinite(
      coursePrice
    ) ||
    coursePrice < 0
  ) {
    throw new CourseValidationError("price");
  }

  const {
    discountType,
    discountValue,
  } = getDiscount(
    formData
  );

  if (
    discountType ===
      "fixed" &&
    discountValue >
      coursePrice
  ) {
    throw new CourseValidationError("discountExceedsPrice");
  }

  const schedule =
    getSchedule(
      formData,
      courseType,
      isPublished
    );

  const maxStudents =
    getMaxStudents(
      formData,
      courseType
    );

  const {
    error:
      updateError,
  } = await db
    .from("courses")
    .update({
      title,
      description,
      category,
      image_url:
        imageUrl || null,
      delivery_type:
        deliveryType,
      payment_mode: paymentMode,
      paypal_sandbox_plan_id: paypalPlanId,
      paypal_sandbox_price_cents: paypalPriceCents,
      price:
        coursePrice,
      currency:
        "USD",
      is_free:
        isFree,
      discount_type:
        discountType,
      discount_value:
        discountValue,
      is_published:
        isPublished,

      registration_open:
        schedule.registrationOpen,

      max_students:
        maxStudents,

      group_day_of_week:
        schedule.groupDay,

      group_start_time:
        schedule.groupTime,

      group_end_time:
        schedule.groupEndTime,
    })
    .eq(
      "id",
      courseId
    );

  if (updateError) {
    throw new Error(
      updateError.message
    );
  }

  if (
    courseType ===
    "private"
  ) {
    await savePrivateSlots(
      db,
      courseId,
      schedule.privateSlots
    );
  } else {
    await savePrivateSlots(
      db,
      courseId,
      []
    );
  }

  revalidatePath(
    "/admin/courses"
  );
  revalidatePath(
    `/admin/courses/${courseId}/edit`
  );
  revalidatePath(
    `/courses/${courseId}`
  );
  revalidatePath(
    "/courses"
  );

  redirect(
    "/admin/courses"
  );
}
