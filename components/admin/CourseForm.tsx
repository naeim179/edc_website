"use client";

import ImageUploader from "@/components/ui/ImageUploader";
import CourseSchedulingFields from "@/components/admin/CourseSchedulingFields";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { saveCourse, type CourseValidationKey } from "@/app/actions/admin-courses";

type Course = {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  image_url?: string | null;
  price?: number | null;
  payment_mode?: string;
  paypal_sandbox_plan_id?: string | null;
  paypal_sandbox_price_cents?: number | null;
  currency?: string | null;
  is_free?: boolean;
  is_published: boolean;
  course_type?: string;
  delivery_type?: "recorded" | "live";
  discount_type?: "percentage" | "fixed" | null;
  discount_value?: number | null;

  registration_open?: boolean;
  max_students?: number | null;
  group_day_of_week?: number | null;
  group_start_time?: string | null;
  group_end_time?: string | null;

  private_slots?: {
    id?: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
  }[];
};

export default function CourseForm({
  course,
}: {
  course?: Course;
}) {
  const { language, t } = useLanguage();
  const copy = t.courseForm;
  const isEditing = Boolean(course);
  const submitting = useRef(false);
  const [isPending, startTransition] = useTransition();
  const [validationError, setValidationError] = useState<CourseValidationKey | null>(null);

  const [isFree, setIsFree] = useState(
    course?.is_free ?? false
  );

  const [paypalSandbox, setPaypalSandbox] = useState(Boolean(course?.paypal_sandbox_price_cents));
  const [paymentMode, setPaymentMode] = useState(course?.payment_mode ?? "both");
  const [courseType, setCourseType] = useState<"group" | "private">(
    course?.course_type === "private" ? "private" : "group"
  );

  const [deliveryType, setDeliveryType] = useState<"recorded" | "live">(
    course?.delivery_type === "live" ? "live" : "recorded"
  );

  const [discountType, setDiscountType] = useState<
    "percentage" | "fixed"
  >(course?.discount_type ?? "percentage");

  const [discountValue, setDiscountValue] = useState(
    course?.discount_value ?? 0
  );

  const [imageUrl, setImageUrl] = useState(course?.image_url ?? "");
  const [priceInput, setPriceInput] = useState(String(course?.price ?? 0));
  const price = Number(priceInput);

  const calculatedFinalPrice =
    discountType === "percentage"
      ? Math.max(
          0,
          price - price * (Number(discountValue) / 100)
        )
      : Math.max(
          0,
          price - Number(discountValue)
        );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const formData = new FormData(event.currentTarget);
    submitting.current = true;
    setValidationError(null);

    // A manual submission keeps uncontrolled fields intact after validation fails.
    startTransition(async () => {
      try {
        const result = await saveCourse(course?.id ?? null, formData);
        if (result?.error) setValidationError(result.error);
      } finally {
        submitting.current = false;
      }
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6"
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <div>
        <label htmlFor="course-title" className="block mb-2 font-bold text-[var(--brand-text)]">
          {copy.title}
        </label>

        <input
          id="course-title"
          name="title"
          required
          defaultValue={course?.title ?? ""}
          placeholder={copy.titleExample}
          className="w-full rounded-xl border px-4 py-3"
        />
      </div>

      <div>
        <label htmlFor="course-description" className="block mb-2 font-bold text-[var(--brand-text)]">
          {copy.description}
        </label>

        <textarea
          id="course-description"
          name="description"
          rows={4}
          defaultValue={course?.description ?? ""}
          className="w-full rounded-xl border px-4 py-3"
        />
      </div>

      <div>
        <label htmlFor="course-category" className="block mb-2 font-bold text-[var(--brand-text)]">
          {copy.category}
        </label>

        <input
          id="course-category"
          name="category"
          defaultValue={course?.category ?? ""}
          placeholder={copy.categoryExample}
          className="w-full rounded-xl border px-4 py-3"
        />
      </div>

      <div>
        <p className="mb-2 block font-bold text-[var(--brand-text)]">{copy.cover}</p>

        <ImageUploader
          value={imageUrl || null}
          onChange={setImageUrl}
          folder="courses"
          label={copy.uploadImage}
          uploadingLabel={copy.uploadingImage}
        />

        <input type="hidden" name="image_url" value={imageUrl} />
      </div>

      {!isEditing && (
        <div className="bg-[var(--brand-surface)] border rounded-xl p-5 space-y-5">
          <h2 className="font-bold text-lg">
            {copy.type}
          </h2>

          <div className="border rounded-xl p-4 space-y-4">
            <label className="flex items-center gap-3 font-bold">
              <input
                type="radio"
                name="course_type"
                value="group"
                checked={courseType === "group"}
                onChange={() => setCourseType("group")}
              />

              {t.scheduling.groupTitle}
            </label>

            <label className="flex items-center gap-3 font-bold">
              <input
                type="radio"
                name="course_type"
                value="private"
                checked={courseType === "private"}
                onChange={() => setCourseType("private")}
              />

              {copy.privateCourse}
            </label>
          </div>
        </div>
      )}

      <CourseSchedulingFields
        courseType={courseType}
        initialRegistrationOpen={
          course?.registration_open ?? true
        }
        initialGroupDay={
          course?.group_day_of_week ?? null
        }
        initialGroupTime={
          course?.group_start_time ?? null
        }
        initialGroupEndTime={
          course?.group_end_time ?? null
        }
        initialMaxStudents={
          course?.max_students ?? 30
        }
        initialPrivateSlots={
          course?.private_slots ?? []
        }
      />

      <div className="bg-[var(--brand-surface)] border rounded-xl p-5 space-y-5">
        <h2 className="font-bold text-lg">
          {copy.delivery}
        </h2>

        <label className="flex items-center gap-3 font-bold">
          <input
            type="radio"
            name="delivery_type"
            value="recorded"
            checked={deliveryType === "recorded"}
            onChange={() => setDeliveryType("recorded")}
          />

          {copy.recorded}
        </label>

        <label className="flex items-center gap-3 font-bold">
          <input
            type="radio"
            name="delivery_type"
            value="live"
            checked={deliveryType === "live"}
            onChange={() => setDeliveryType("live")}
          />

          {copy.live}
        </label>
      </div>

      <div className="bg-[var(--brand-surface)] border rounded-xl p-5 space-y-5">
        <h2 className="font-bold text-lg">
          {copy.pricing}
        </h2>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label
            className={`border rounded-xl p-4 cursor-pointer transition ${
              isFree
                ? "border-emerald-500 bg-[var(--brand-success-bg)]"
                : "border-slate-200"
            }`}
          >
            <input
              type="radio"
              name="is_free"
              value="on"
              checked={isFree}
              onChange={() => setIsFree(true)}
              className="me-2"
            />
            <span className="font-bold">
              {copy.free}
            </span>
          </label>

          <label
            className={`border rounded-xl p-4 cursor-pointer transition ${
              !isFree
                ? "border-blue-500 bg-[var(--brand-ink-soft)]"
                : "border-slate-200"
            }`}
          >
            <input
              type="radio"
              name="is_free"
              value="off"
              checked={!isFree}
              onChange={() => setIsFree(false)}
              className="me-2"
            />
            <span className="font-bold">
              {copy.paid}
            </span>
          </label>
        </div>

        {isFree ? (
          <div className="bg-[var(--brand-success-bg)] border border-emerald-100 rounded-xl p-4">
            <p className="font-bold text-[var(--brand-success)]">
              {copy.freeNotice}
            </p>
            <p className="text-sm text-[var(--brand-success)] mt-1">
              {copy.freeDescription}
            </p>
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="course-course-price" className="block mb-2 font-bold text-[var(--brand-text)]">
                {copy.basePrice}
              </label>

              <input
                id="course-course-price"
                name="course_price"
                type="number"
                min="0"
                step="0.01"
                required
                value={priceInput}
                onChange={(event) => setPriceInput(event.target.value)}
                placeholder="68"
                className="w-full rounded-xl border px-4 py-3"
              />
            </div>

            <label className="block font-bold text-[var(--brand-text)]">
              {language === "ar" ? "طرق الدفع" : "Payment methods"}
              <select
                name="payment_mode"
                className="mt-2 w-full rounded-xl border px-4 py-3"
                value={courseType === "private" && paymentMode === "cliq" ? "both" : paymentMode}
                onChange={(event) => setPaymentMode(event.target.value)}
              >
                <option value="both">PayTabs + CliQ</option>
                <option value="paytabs">PayTabs</option>
                {courseType !== "private" && <option value="cliq">CliQ</option>}
              </select>
              {courseType === "private" && (
                <span className="mt-2 block text-sm font-normal">
                  {language === "ar" ? "CliQ متاح للتجديد فقط في الدورات الخاصة." : "CliQ is available only for renewals of private courses."}
                </span>
              )}
            </label>

            <fieldset className="space-y-3 rounded-xl border p-4">
              <legend className="px-1 font-bold">PayPal Sandbox</legend>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="paypal_sandbox_enabled" checked={paypalSandbox}
                  onChange={(event) => setPaypalSandbox(event.target.checked)} />
                {language === "ar" ? "إظهار PayPal التجريبي في صفحة الدفع" : "Show PayPal Sandbox at checkout"}
              </label>
              {paypalSandbox && (
                <>
                  <label className="block">
                    {language === "ar" ? "معرّف خطة Sandbox (اختياري)" : "Sandbox plan ID (optional)"}
                    <input name="paypal_sandbox_plan_id" defaultValue={course?.paypal_sandbox_plan_id ?? ""}
                      placeholder={language === "ar" ? "اتركه فارغًا لإنشاء الخطة تلقائيًا" : "Leave empty to create a plan automatically"} className="mt-1 w-full rounded-xl border px-4 py-3" />
                  </label>
                  <label className="block">
                    {language === "ar" ? "السعر الشهري للتجربة (USD)" : "Sandbox monthly price (USD)"}
                    <input type="number" name="paypal_sandbox_price" min="0.01" max="99999.99" step="0.01" required
                      defaultValue={course?.paypal_sandbox_price_cents ? course.paypal_sandbox_price_cents / 100 : ""}
                      className="mt-1 w-full rounded-xl border px-4 py-3" />
                  </label>
                </>
              )}
            </fieldset>

            <div className="border-t pt-5 space-y-4">
              <h3 className="font-bold">
                {copy.discount}
              </h3>

              <div>
                <label htmlFor="course-discount-type" className="block mb-2 font-bold text-[var(--brand-text)]">
                  {copy.discountType}
                </label>

                <select
                  id="course-discount-type"
                  name="discount_type"
                  value={discountType}
                  onChange={(e) =>
                    setDiscountType(
                      e.target.value as "percentage" | "fixed"
                    )
                  }
                  className="w-full rounded-xl border px-4 py-3"
                >
                  <option value="percentage">
                    {copy.percentage}
                  </option>

                  <option value="fixed">
                    {copy.fixed}
                  </option>
                </select>
              </div>

              <div>
                <label htmlFor="course-discount-value" className="block mb-2 font-bold text-[var(--brand-text)]">
                  {copy.discountValue}
                </label>

                <input
                  id="course-discount-value"
                  name="discount_value"
                  type="number"
                  min="0"
                  max={
                    discountType === "percentage"
                      ? 100
                      : undefined
                  }
                  step="0.01"
                  value={discountValue}
                  onChange={(e) =>
                    setDiscountValue(
                      Number(e.target.value)
                    )
                  }
                  className="w-full rounded-xl border px-4 py-3"
                />
              </div>

              <div className="bg-[var(--brand-success-bg)] border border-emerald-100 rounded-xl p-4">
                <p className="text-sm text-[var(--brand-text-muted)]">
                  {copy.finalPrice}
                </p>

                <p className="text-2xl font-bold text-[var(--brand-success)] mt-1">
                  {calculatedFinalPrice.toFixed(2)} USD
                </p>

                {discountValue > 0 && (
                  <p className="text-sm text-[var(--brand-text-muted)] mt-1 line-through">
                    {price.toFixed(2)} USD
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="border rounded-xl p-4">
        <label className="flex items-center gap-3 font-bold">
          <input
            name="is_published"
            type="checkbox"
            defaultChecked={
              course?.is_published ?? false
            }
          />

          {copy.publish}
        </label>
      </div>

      {validationError && (
        <p role="alert" className="rounded-xl bg-[var(--brand-danger-bg)] px-4 py-3 text-sm font-semibold text-[var(--brand-danger)]">
          {copy.errors[validationError]}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="bg-[#087a54] text-white px-6 py-3 rounded-xl font-bold disabled:opacity-60"
      >
        {isPending ? copy.saving : isEditing ? t.admin.saveChanges : copy.create}
      </button>
    </form>
  );
}
