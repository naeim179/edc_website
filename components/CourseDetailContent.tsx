"use client";

import Image from "next/image";

import Link from "next/link";
import EnrollButton from "@/components/EnrollButton";
import SubscriptionRenewalControls from "@/components/SubscriptionRenewalControls";
import { useLanguage } from "@/components/LanguageProvider";

import Button from "@/components/ui/Button";
import ContactTeacherButton from "@/components/chat/ContactTeacherButton";
import ProgressBar from "@/components/ui/ProgressBar";
import CourseAvailabilityCard from "@/components/CourseAvailabilityCard";
import CancelPrivateHoldButton from "@/components/booking/CancelPrivateHoldButton";

type Lesson = {
  id: string;
  title: string;
  content_url?: string | null;
  order_index?: number;
  is_free_preview?: boolean | null;
};

type Section = {
  id: string;
  title: string;
  order_index?: number;
  lessons?: Lesson[] | null;
};

type TeacherProfile = {
  image_url: string | null;
  bio: string | null;
  specialization: string | null;
  experience_years: number | null;
};

type Teacher = {
  id: string;
  full_name: string | null;
  teacher_profiles?: TeacherProfile | TeacherProfile[] | null;
};

type Course = {
  id: string;
  title: string;
  category: string | null;
  description: string | null;
  image_url: string | null;
  is_free: boolean | null;
  price: number | null;
  currency: string | null;
  discount_type: "percentage" | "fixed" | null;
  discount_value: number | null;
  course_type: "group" | "private";
  registration_open: boolean;
  group_day_of_week: number | null;
  group_start_time: string | null;
  group_end_time: string | null;

  sections?: Section[];

  course_instructors?:
    | {
        teacher?: Teacher | Teacher[] | null;
      }
    | {
        teacher?: Teacher | Teacher[] | null;
      }[]
    | null;
};

type SubscriptionInfo = {
  expiresAt: string | null;
  autoRenew: boolean;
  durationMonths: number;
  active: boolean;
  daysRemaining: number | null;
};

type Props = {
  course: Course;
  sections: Section[];
  enrollmentId: string | null;
  hasCourseAccess: boolean;
  subscription: SubscriptionInfo | null;
  paypalRenewal?: { status: string; failure: boolean } | null;
  completedLessonIds: string[];
  totalLessons: number;
  completedLessons: number;
  progressPercent: number;
  registrationState: string;
  hasOwnPrivateHold: boolean;
  hasOwnConfirmedPrivateBooking: boolean;
  ownPrivateBookingId: string | null;
};

/* ---------- helpers ---------- */

function arabicCount(
  n: number,
  forms: { one: string; two: string; few: string; many: string }
) {
  if (n === 0) return `0 ${forms.few}`;
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  if (n >= 3 && n <= 10) return `${n} ${forms.few}`;
  return `${n} ${forms.many}`;
}

function formatCount(
  n: number,
  isArabic: boolean,
  kind: "section" | "lesson"
) {
  if (isArabic) {
    return kind === "section"
      ? arabicCount(n, {
          one: "قسم واحد",
          two: "قسمان",
          few: "أقسام",
          many: "قسمًا",
        })
      : arabicCount(n, {
          one: "درس واحد",
          two: "درسان",
          few: "دروس",
          many: "درسًا",
        });
  }

  const word = kind === "section" ? "Section" : "Lesson";
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function formatYears(n: number, isArabic: boolean) {
  if (!isArabic) return `${n} ${n === 1 ? "year" : "years"} of experience`;
  if (n === 1) return "سنة خبرة";
  if (n === 2) return "سنتان خبرة";
  if (n >= 3 && n <= 10) return `${n} سنوات خبرة`;
  return `${n} سنة خبرة`;
}

/* ---------- small icons ---------- */

function PlayIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </svg>
  );
}

/* ---------- component ---------- */

export default function CourseDetailContent({
  course,
  sections,
  enrollmentId,
  hasCourseAccess,
  subscription,
  paypalRenewal,
  completedLessonIds,
  totalLessons,
  completedLessons,
  progressPercent,
  registrationState,
  hasOwnPrivateHold,
  hasOwnConfirmedPrivateBooking,
  ownPrivateBookingId,
}: Props) {
  const { language, t } = useLanguage();
  const isArabic = language === "ar";

  /* ----- price ----- */

  const originalPrice = course.price ?? 0;
  const discountValue = course.discount_value ?? 0;

  let finalPrice = originalPrice;

  if (course.discount_type === "percentage") {
    finalPrice = originalPrice - originalPrice * (discountValue / 100);
  }

  if (course.discount_type === "fixed") {
    finalPrice = originalPrice - discountValue;
  }

  finalPrice = Math.max(0, finalPrice);

  const hasDiscount =
    !course.is_free &&
    originalPrice > 0 &&
    discountValue > 0 &&
    finalPrice < originalPrice;

  const discountLabel =
    course.discount_type === "percentage"
      ? isArabic
        ? `خصم ${discountValue}%`
        : `${discountValue}% off`
      : isArabic
      ? `خصم ${discountValue} USD`
      : `${discountValue} USD off`;

  /* ----- teacher ----- */

  const instructorData =
    course.course_instructors ??
    null;

  const instructor =
    Array.isArray(instructorData)
      ? instructorData[0] ?? null
      : instructorData;

  const teacherData =
    instructor?.teacher ??
    null;

  const teacher =
    Array.isArray(teacherData)
      ? teacherData[0] ?? null
      : teacherData;

  const teacherProfileData =
    teacher?.teacher_profiles ??
    null;

  const teacherProfile = Array.isArray(teacherProfileData)
    ? teacherProfileData[0] ?? null
    : teacherProfileData;

  /* ----- lessons order + continue learning ----- */

  const orderedSections = sections.map((section) => ({
    ...section,
    lessons: [...(section.lessons ?? [])].sort(
      (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
    ),
  }));

  const allLessons = orderedSections.flatMap((section) => section.lessons);

  const nextLesson =
    allLessons.find((lesson) => !completedLessonIds.includes(lesson.id)) ??
    null;

  const firstLesson = allLessons[0] ?? null;

  const isCompleted = totalLessons > 0 && completedLessons >= totalLessons;

  const isStarted = completedLessons > 0;

  const subscriptionExpired =
    Boolean(enrollmentId) && !course.is_free && !hasCourseAccess;

  const statusLabel = subscriptionExpired
    ? isArabic
      ? "انتهى الاشتراك"
      : "Subscription expired"
    : isCompleted
    ? isArabic
      ? "مكتملة"
      : "Completed"
    : isStarted
    ? isArabic
      ? "قيد التعلم"
      : "In progress"
    : isArabic
    ? "مسجل بالدورة"
    : "Enrolled";

  const statusColor = subscriptionExpired
    ? "text-red-600"
    : isCompleted
    ? "text-emerald-700"
    : "text-[#1B4B43]";

  const ctaLesson = isCompleted ? firstLesson : nextLesson;

  const ctaLabel = isCompleted
    ? isArabic
      ? "راجع الدورة"
      : "Review course"
    : isStarted
    ? isArabic
      ? "تابع التعلم"
      : "Continue learning"
    : isArabic
    ? "ابدأ الدورة"
    : "Start course";

  return (
    <div
      className="mx-auto w-full max-w-5xl"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <div className="overflow-hidden rounded-3xl border border-[#E8E1D4] bg-white">
        {/* HERO — البانر، النقطة البصرية الوحيدة القوية بالصفحة */}

        {course.image_url ? (
          <div className="relative h-64 overflow-hidden md:h-[300px]">
            <Image
              src={course.image_url}
              alt={course.title}
              fill
              sizes="(max-width: 768px) 100vw, 900px"
              className="object-cover"
            />

            <div className="absolute inset-0 bg-gradient-to-t from-[#0F332D]/85 via-[#0F332D]/25 to-transparent" />

            <div className="absolute inset-x-0 bottom-0 p-6 text-white md:p-10">
              {course.category && (
                <span className="mb-4 inline-flex rounded-full bg-[var(--brand-surface)] px-4 py-2 text-xs font-bold text-[var(--brand-text)]">
                  {course.category}
                </span>
              )}

              <h1 className="text-3xl font-bold md:text-4xl">
                {course.title}
              </h1>
            </div>
          </div>
        ) : (
          <div className="relative overflow-hidden bg-gradient-to-br from-[#1B4B43] to-[#0F332D] p-6 text-white md:p-10">
            <div
              aria-hidden="true"
              className="absolute -end-16 -bottom-16 h-56 w-56 rotate-45 bg-white/[0.05]"
            />

            <div
              aria-hidden="true"
              className="absolute -start-10 -top-16 h-40 w-40 rotate-45 bg-white/[0.04]"
            />

            {course.category && (
              <span className="relative mb-4 inline-flex rounded-full bg-[var(--brand-surface)] px-4 py-2 text-xs font-bold text-[var(--brand-text)]">
                {course.category}
              </span>
            )}

            <h1 className="relative text-3xl font-bold md:text-4xl">
              {course.title}
            </h1>
          </div>
        )}

        {/* المحتوى كله يتدفق ببعض بدون صناديق فرعية */}

        <div className="p-6 md:p-10">
          {course.description && (
            <p className="text-base leading-8 text-[#6B6155] md:text-lg">
              {course.description}
            </p>
          )}

          {/* STATS — صف بسيط بفاصل عمودي بدل صناديق */}

          <div className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-4 border-y border-[#F0EBE1] py-6">
            <div>
              <p className="text-xs text-[#A69C8C]">
                {t.courses.lessonsCount}
              </p>

              <p className="mt-1 text-2xl font-bold text-[#2A2420]">
                {totalLessons}
              </p>
            </div>

            <div className="hidden h-10 w-px bg-[#E8E1D4] sm:block" />

            <div>
              {enrollmentId ? (
                <>
                  <p className="text-xs text-[#A69C8C]">
                    {t.courses.status}
                  </p>

                  <p className={`mt-1 text-2xl font-bold ${statusColor}`}>
                    {statusLabel}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs text-[#A69C8C]">
                    {t.courses.price}
                  </p>

                  {course.is_free ? (
                    <p className="mt-1 text-2xl font-bold text-emerald-700">
                      {t.courses.free}
                    </p>
                  ) : hasDiscount ? (
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <p className="text-2xl font-bold text-emerald-700">
                        {(finalPrice * 3.75).toFixed(2)} SAR
                      </p>

                      <span className="text-sm text-[#A69C8C] line-through">
                        {(originalPrice * 3.75).toFixed(2)} SAR
                      </span>

                      <span className="rounded-full bg-[var(--brand-danger-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--brand-danger)]">
                        {discountLabel}
                      </span>
                    </div>
                  ) : (
                    <p className="mt-1 text-2xl font-bold text-[#2A2420]">
                      {(finalPrice * 3.75).toFixed(2)} SAR
                    </p>
                  )}
                  {!course.is_free && (
                    <>
                      <p className="mt-2 text-sm font-semibold text-[#2A2420]">
                        {isArabic ? "المبلغ الفعلي للدفع" : "Actual payment amount"}:{" "}
                        <span dir="ltr" className="inline-block">
                          {finalPrice.toFixed(2)} USD
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-[#A69C8C]">
                        {isArabic
                          ? "سعر الريال تقريبي، وقد تختلف رسوم وسعر صرف البنك."
                          : "SAR is approximate; bank rates and fees may vary."}
                      </p>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {course.course_type === "private" &&
          hasOwnConfirmedPrivateBooking ? (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-[26px] border border-emerald-200 bg-[#F8FBF9] p-6">
              <div>
                <p className="text-xs font-bold text-emerald-700">{t.booking.privateLabel}</p>
                <h2 className="mt-2 text-xl font-bold text-[#1B4B43]">
                  {isArabic ? "محجوزة لك" : "Reserved for you"}
                </h2>
                <p className="mt-1 text-sm text-[#6B6155]">
                  {isArabic
                    ? "تم تأكيد حجزك لهذه الدورة."
                    : "Your booking for this course is confirmed."}
                </p>
              </div>
              <span className="rounded-full bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-800">
                {isArabic ? "محجوزة لك" : "Reserved for you"}
              </span>
            </div>
          ) : (
            <CourseAvailabilityCard
              courseType={course.course_type}
              registrationOpen={course.registration_open}
              registrationState={registrationState}
              hasOwnPrivateHold={hasOwnPrivateHold}
              groupDayOfWeek={course.group_day_of_week}
              groupStartTime={course.group_start_time}
              groupEndTime={course.group_end_time}
            />
          )}

          {/* PROGRESS */}

          {enrollmentId && (
            <div className="mt-6">
              <div className="mb-2 flex justify-between text-sm">
                <span className="font-bold text-[#1B4B43]">
                  {progressPercent}%
                </span>

                <span className="text-[#A69C8C]">
                  {completedLessons} / {totalLessons}
                </span>
              </div>

              <ProgressBar value={progressPercent} />
            </div>
          )}

          {/* SUBSCRIPTION */}

          {paypalRenewal && (
            <section className="mt-5 space-y-2 rounded-xl border border-[var(--brand-border)] p-4">
              <p className="font-bold">{isArabic ? "اشتراك PayPal" : "PayPal subscription"}</p>
              {paypalRenewal.failure && (
                <p>{isArabic ? "ما تم دفع التجديد. حدّث وسيلة الدفع من PayPal." : "Renewal was not paid. Update your payment method in PayPal."}</p>
              )}
              {!hasCourseAccess && (
                <p>{isArabic ? "انتهت الفترة المدفوعة. جدّد الاشتراك لاستعادة الوصول." : "Your paid term has ended. Renew to restore access."}</p>
              )}
              {hasCourseAccess && subscription?.daysRemaining != null && subscription.daysRemaining <= 3 && (
                <p>{isArabic ? "فترتك المدفوعة تنتهي قريبًا. راجع حالة التجديد." : "Your paid term ends soon. Check your renewal status."}</p>
              )}
              <Link href={`/checkout/${course.id}/paypal`} className="underline">
                {isArabic ? "إدارة اشتراك PayPal" : "Manage PayPal subscription"}
              </Link>
            </section>
          )}

          {enrollmentId && !course.is_free && subscription && (!paypalRenewal || ["CANCELLED", "EXPIRED"].includes(paypalRenewal.status)) && (
            <SubscriptionRenewalControls
              courseId={course.id}
              expiresAt={subscription.expiresAt}
              autoRenew={subscription.autoRenew}
              accessActive={hasCourseAccess}
              daysRemaining={subscription.daysRemaining}
            />
          )}

          {/* ACTION */}

          <div className="mt-6 flex justify-end">
            {enrollmentId && !hasCourseAccess && !course.is_free ? (
              <Button
                href={`/checkout/${course.id}`}
                variant="warning"
              >
                {t.courses.renewSubscription}
              </Button>
            ) : hasCourseAccess ? (
              ctaLesson ? (
                <Button
                  href={`/courses/${course.id}/lessons/${ctaLesson.id}`}
                >
                  <PlayIcon />
                  {ctaLabel}
                </Button>
              ) : null
            ) : course.course_type === "private" ? (
              registrationState === "available" ||
              (
                registrationState === "held" &&
                hasOwnPrivateHold
              ) ? (
                <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                  <Link
                    href={`/courses/${course.id}/schedule`}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#C9704A] px-6 py-3.5 font-bold text-white shadow-[0_10px_25px_rgba(201,112,74,0.18)] transition hover:bg-[#B15F3B] sm:w-auto"
                  >
                    {hasOwnPrivateHold
                      ? isArabic
                        ? "إكمال الحجز"
                        : "Continue booking"
                      : isArabic
                        ? "اختيار المواعيد والحجز"
                        : "Choose schedule"}
                  </Link>

                  {hasOwnPrivateHold &&
                    ownPrivateBookingId && (
                      <CancelPrivateHoldButton
                        bookingId={
                          ownPrivateBookingId
                        }
                        courseId={
                          course.id
                        }
                      />
                    )}
                </div>
              ) : (
                <span className="inline-flex w-full cursor-not-allowed items-center justify-center rounded-2xl bg-[#EEEAE4] px-6 py-3.5 font-bold text-[#948B80] sm:w-auto">
                  {registrationState === "booked"
                    ? hasOwnConfirmedPrivateBooking
                      ? isArabic
                        ? "محجوزة لك"
                        : "Reserved for you"
                      : t.booking.privateBooked
                    : registrationState === "held"
                      ? t.booking.temporarilyHeld
                      : t.booking.registrationClosed}
                </span>
              )
            ) : !course.registration_open || registrationState === "full" ? (
              <span className="inline-flex w-full cursor-not-allowed items-center justify-center rounded-2xl bg-[#EEEAE4] px-6 py-3.5 font-bold text-[#948B80] sm:w-auto">
                {registrationState === "full"
                  ? isArabic
                    ? "اكتمل عدد طلاب القروب"
                    : "This group is full"
                  : t.booking.registrationClosed}
              </span>
            ) : course.is_free ? (
              <EnrollButton courseId={course.id} />
            ) : (
              <Link
                href={`/checkout/${course.id}`}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#C9704A] px-6 py-3.5 font-bold text-white transition hover:bg-[#B15F3B] sm:w-auto"
              >
                {t.courses.chooseSubscription}
              </Link>
            )}
          </div>

          {/* INSTRUCTOR — بدون صندوق، مفصول بخط علوي بس */}

          {teacher && (
            <div className="mt-10 border-t border-[#F0EBE1] pt-8">
              <h2 className="mb-5 text-lg font-bold text-[#2A2420]">
                {t.courses.courseInstructor}
              </h2>

              <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
                <span className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#F7F3EC] text-2xl font-bold text-[#1B4B43]">
                  {teacherProfile?.image_url ? (
                    <Image
                      src={teacherProfile.image_url}
                      alt={teacher.full_name ?? "Teacher"}
                      fill
                      sizes="64px"
                      className="object-cover"
                    />
                  ) : (
                    (teacher.full_name ?? "T").charAt(0).toUpperCase()
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <h3 className="text-xl font-bold text-[#2A2420]">
                    {teacher.full_name ??
                      (isArabic ? "مدرب الدورة" : "Course Instructor")}
                  </h3>

                  <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-[var(--brand-text)]">
                    {teacherProfile?.specialization && (
                      <span>{teacherProfile.specialization}</span>
                    )}

                    {teacherProfile?.experience_years != null &&
                      teacherProfile.experience_years > 0 && (
                        <span className="text-[#6B6155]">
                          {formatYears(
                            teacherProfile.experience_years,
                            isArabic
                          )}
                        </span>
                      )}
                  </p>

                  {teacherProfile?.bio && (
                    <p className="mt-3 text-sm leading-7 text-[#6B6155]">
                      {teacherProfile.bio}
                    </p>
                  )}
                </div>

                <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap">
                  {enrollmentId && hasCourseAccess && (
                    <ContactTeacherButton
                      courseId={course.id}
                    />
                  )}

                  <Link
                    href={`/instructors/${teacher.id}`}
                    className="inline-flex w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-[#1B4B43] px-5 py-2.5 text-sm font-bold text-[#1B4B43] transition hover:bg-[#F7F3EC] sm:w-auto"
                  >
                    {t.courses.instructorProfile}
                  </Link>
                </div>
              </div>
            </div>
          )}

          {/* COURSE CONTENT — بدون صناديق، قائمة مفصولة بخطوط */}

          <div className="mt-10 border-t border-[#F0EBE1] pt-8">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-2xl font-bold text-[#2A2420] md:text-3xl">
                {t.courses.courseContent}
              </h2>

              <span className="text-sm text-[#A69C8C]">
                {formatCount(orderedSections.length, isArabic, "section")}
              </span>
            </div>

            <div className="space-y-8">
              {orderedSections.map((section) => (
                <div key={section.id}>
                  <div className="mb-3 flex items-center justify-between border-b border-[#F0EBE1] pb-3">
                    <h3 className="text-lg font-bold text-[#2A2420]">
                      {section.title}
                    </h3>

                    <span className="text-sm text-[#A69C8C]">
                      {formatCount(section.lessons.length, isArabic, "lesson")}
                    </span>
                  </div>

                  <div>
                    {section.lessons.map((lesson) => {
                      const completed = completedLessonIds.includes(
                        lesson.id
                      );

                      const canOpen =
                        hasCourseAccess || Boolean(lesson.is_free_preview);

                      const iconStyle = completed
                        ? "bg-emerald-100 text-emerald-700"
                        : canOpen
                        ? "bg-[#F7F3EC] text-[#1B4B43]"
                        : "bg-[var(--brand-ink-soft)] text-[var(--brand-text-muted)]";

                      const statusText = completed ? (
                        <span className="font-bold text-emerald-700">
                          {t.courses.completedStatus}
                        </span>
                      ) : canOpen ? (
                        <span className="text-[#1B4B43]">
                          {t.courses.notCompletedStatus}
                        </span>
                      ) : (
                        <span className="text-[var(--brand-text-muted)]">
                          {t.courses.lockedStatus}
                        </span>
                      );

                      const lessonContent = (
                        <>
                          <span className="flex min-w-0 items-center gap-3">
                            <span
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${iconStyle}`}
                            >
                              {completed ? (
                                <CheckIcon />
                              ) : canOpen ? (
                                <PlayIcon />
                              ) : (
                                <LockIcon />
                              )}
                            </span>

                            <span className="min-w-0 break-words font-medium text-[#2A2420]">
                              {lesson.title}
                            </span>
                          </span>

                          <span className="shrink-0 text-sm">
                            {statusText}
                          </span>
                        </>
                      );

                      return canOpen ? (
                        <Link
                          key={lesson.id}
                          href={`/courses/${course.id}/lessons/${lesson.id}`}
                          className="flex items-center justify-between gap-4 border-b border-[#F0EBE1] px-1 py-4 transition last:border-b-0 hover:bg-[#F7F3EC]/60"
                        >
                          {lessonContent}
                        </Link>
                      ) : (
                        <div
                          key={lesson.id}
                          className="flex items-center justify-between gap-4 border-b border-[#F0EBE1] px-1 py-4 last:border-b-0"
                        >
                          {lessonContent}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
