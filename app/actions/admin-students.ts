"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePermission } from "@/lib/auth/admin-access";
import { markChecked, reconcileOrder, type RunState } from "@/lib/paytabs-reconciliation";

export async function resetStudentProgress(
  studentId: string,
  enrollmentId: string
) {
  await requirePermission("manage_students");

  if (!studentId || !enrollmentId) {
    throw new Error("بيانات غير صالحة");
  }

  const supabase = await createClient();

  const { error } = await supabase
    .from("lesson_progress")
    .delete()
    .eq("enrollment_id", enrollmentId);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/admin/students");
  revalidatePath(`/admin/students/${studentId}`);
  revalidatePath("/my-courses");
}

export async function removeStudentEnrollment(
  studentId: string,
  enrollmentId: string
): Promise<
  | { ok: true }
  | { ok: false; reason: "pending_payment" | "unresolved_paytabs" | "active_paypal" | "not_found" | "failed" }
> {
  const actor = await requirePermission("manage_students");

  if (!studentId || !enrollmentId) {
    return { ok: false, reason: "not_found" };
  }

  const admin = createAdminClient(actor.userId);
  const remove = () => admin.rpc("admin_remove_student_enrollment", {
    p_student_id: studentId,
    p_enrollment_id: enrollmentId,
  });
  let { error } = await remove();

  if (error?.message === "ADMIN_REMOVE_BLOCKED_UNRESOLVED_PAYTABS") {
    const canRetry = await reconcileFailedEnrollmentPayments(admin, studentId, enrollmentId);
    if (canRetry) ({ error } = await remove());
  }

  if (error) {
    switch (error.message) {
      case "ADMIN_REMOVE_BLOCKED_PENDING_ORDER":
        return { ok: false, reason: "pending_payment" };
      case "ADMIN_REMOVE_BLOCKED_UNRESOLVED_PAYTABS":
        return { ok: false, reason: "unresolved_paytabs" };
      case "PAYPAL_CANCEL_RENEWAL_BEFORE_REMOVAL":
        return { ok: false, reason: "active_paypal" };
      case "Enrollment not found":
        return { ok: false, reason: "not_found" };
      default:
        console.error("Could not remove student enrollment", { code: error.code });
        return { ok: false, reason: "failed" };
    }
  }

  revalidatePath("/admin/students");
  revalidatePath(`/admin/students/${studentId}`);
  revalidatePath("/my-courses");
  return { ok: true };
}

// Recheck the failed payments for this enrollment only. Retry removal only
// if PayTabs confirmed every selected attempt can be closed unpaid.
async function reconcileFailedEnrollmentPayments(
  admin: ReturnType<typeof createAdminClient>,
  studentId: string,
  enrollmentId: string
): Promise<boolean> {
  const profileId = Number(process.env.PAYTABS_PROFILE_ID);
  const serverKey = process.env.PAYTABS_SERVER_KEY;
  if (!Number.isInteger(profileId) || profileId <= 0 || !serverKey) return false;

  try {
    const { data: enrollment, error: enrollmentError } = await admin.from("enrollments")
      .select("course_id").eq("id", enrollmentId).eq("student_id", studentId).maybeSingle();
    if (enrollmentError || !enrollment) return false;

    const { data: orders, error } = await admin.from("orders")
      .select("id,created_at,paytabs_payment_attempts!inner(id)")
      .eq("user_id", studentId).eq("course_id", enrollment.course_id)
      .eq("status", "failed").eq("source", "manual").eq("payment_method", "paytabs")
      .is("fulfilled_at", null).is("paytabs_tran_ref", null).is("paytabs_closed_cancelled_at", null)
      .is("paytabs_payment_attempts.tran_ref", null)
      .in("paytabs_payment_attempts.status", ["created", "initiated", "uncertain"])
      .order("paytabs_last_reconciled_at", { ascending: true, nullsFirst: true })
      .limit(5);
    if (error || !orders?.length) return false;

    const config = {
      base: (process.env.PAYTABS_BASE_URL || "https://secure-jordan.paytabs.com").replace(/\/+$/, ""),
      profileId,
      serverKey,
    };
    const state: RunState = { expiryClosures: 0, canary: { checked: false, ok: false } };

    let closedAll = true;
    for (const order of orders) {
      const result = await reconcileOrder(admin, config, order, state);
      await markChecked(admin, order.id);
      if (result !== "closed" && result !== "expired") closedAll = false;
    }
    return closedAll;
  } catch {
    console.warn("PayTabs could not verify payments for enrollment removal.");
    return false;
  }
}

export async function extendStudentSubscription(
  formData: FormData
) {
  await requirePermission("manage_students");

  const studentId = String(
    formData.get("studentId") ?? ""
  );

  const courseId = String(
    formData.get("courseId") ?? ""
  );

  const days = Number(
    formData.get("days")
  );

  if (!studentId || !courseId) {
    throw new Error("بيانات غير صالحة");
  }

  if (
    !Number.isInteger(days) ||
    days <= 0 ||
    days > 3650
  ) {
    throw new Error("عدد الأيام غير صالح");
  }

  const supabase = await createClient();

  const { error: updateError } =
    await supabase.rpc(
      "admin_extend_student_subscription",
      {
        p_student_id: studentId,
        p_course_id: courseId,
        p_days: days,
      }
    );

  if (updateError) {
    if (updateError.message.includes("SUBSCRIPTION_NOT_FOUND")) {
      throw new Error("لا يوجد اشتراك لهذه الدورة");
    }
    if (updateError.message.includes("GROUP_CAPACITY_REACHED")) {
      throw new Error("اكتمل عدد طلاب هذا القروب");
    }
    throw new Error(
      updateError.message
    );
  }

  revalidatePath("/admin/students");
  revalidatePath(
    `/admin/students/${studentId}`
  );
  revalidatePath("/my-courses");
}
