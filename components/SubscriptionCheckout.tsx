"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  validateCoupon,
} from "@/app/actions/coupons";

import CheckoutPolicyLinks from "@/components/CheckoutPolicyLinks";
import BuyCourseButton from "@/components/BuyCourseButton";
import { useLanguage } from "@/components/LanguageProvider";

type BookingSlot = {
  day_of_week: number;
  start_time: string;
  end_time: string;
};

type Props = {
  paymentMode?: string;
  paypalLiveHref?: string;
  paypalSandboxCents?: number | null;
  initialPaymentMethod?: "paytabs" | "cliq";
  courseId: string;
  title: string;
  monthlyPriceUsd: number;

  courseType:
    | "group"
    | "private";

  isRenewal: boolean;
  registrationOpen: boolean;

  groupDayOfWeek?:
    | number
    | null;

  groupStartTime?:
    | string
    | null;

  groupEndTime?:
    | string
    | null;

  privateBookingId?:
    | string
    | null;

  privateHoldExpiresAt?:
    | string
    | null;

  bookingSlots?: BookingSlot[];
};

const DAYS_AR = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];

const DAYS_EN = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const paymentCardClass = "flex w-full items-center gap-3 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-3 text-start text-[var(--brand-text)] transition-colors hover:border-[var(--brand-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-ink)] aria-pressed:border-[var(--brand-ink)] aria-pressed:bg-[var(--brand-ink-soft)]";

function PaymentBrand({
  name,
  description,
  badge,
}: {
  name: "PayTabs" | "CliQ" | "PayPal";
  description: string;
  badge?: string;
}) {
  return (
    <>
      <span aria-hidden="true" className={`flex h-12 w-16 shrink-0 items-center justify-center rounded-xl border ${
        name === "PayTabs" ? "border-[#476bb3] bg-[#213e79]" : "border-[#dce7ef] bg-[#f8fbff]"
      }`}>
        {name === "PayTabs" && (
          <Image src="/payment-brands/paytabs.png" alt="" width={174} height={201} unoptimized className="h-7 w-auto" />
        )}
        {name === "PayPal" && (
          <Image src="/payment-brands/paypal.png" alt="" width={100} height={26} unoptimized className="h-auto w-12" />
        )}
        {name === "CliQ" && (
          <span dir="ltr" className="text-lg font-extrabold text-[#443280]">CliQ</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <bdi className="text-base font-extrabold" dir="ltr">{name}</bdi>
          {badge && (
            <span className="rounded-md bg-[#fff0ca] px-1.5 py-0.5 text-xs font-bold text-[#674100]">
              {badge}
            </span>
          )}
        </span>
        <span className="mt-1 block text-xs leading-relaxed text-[var(--brand-text-muted)]">
          {description}
        </span>
      </span>
    </>
  );
}

function PaymentSelection({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-5 shrink-0 place-items-center rounded-full border text-xs font-bold ${
        selected
          ? "border-[var(--brand-ink)] bg-[var(--brand-ink)] text-[var(--brand-on-ink)]"
          : "border-[var(--brand-text-muted)]"
      }`}
    >
      {selected ? "✓" : null}
    </span>
  );
}

function formatTime(
  value:
    | string
    | null
    | undefined
,
  isArabic: boolean
) {
  if (!value) {
    return "—";
  }

  const [
    hourText,
    minute = "00",
  ] = value
    .slice(0, 5)
    .split(":");

  const hour =
    Number(hourText);

  const suffix =
    hour >= 12
      ? isArabic
        ? "م"
        : "PM"
      : isArabic
        ? "ص"
        : "AM";

  return `${
    hour % 12 || 12
  }:${minute} ${suffix}`;
}

function ArrowBackIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 12h14M5 12l6-6M5 12l6 6" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect
        x="4.5"
        y="10.5"
        width="15"
        height="10"
        rx="2.5"
      />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </svg>
  );
}

export default function SubscriptionCheckout({
  courseId,
  title,
  monthlyPriceUsd,
  courseType,
  isRenewal,
  paymentMode,
  paypalLiveHref,
  paypalSandboxCents,
  initialPaymentMethod,
  groupDayOfWeek,
  groupStartTime,
  groupEndTime,
  privateBookingId = null,
  privateHoldExpiresAt = null,
  bookingSlots = [],
}: Props) {
  const {
    language,
  } =
    useLanguage();

  const isArabic =
    language === "ar";

  const [returnVersion, setReturnVersion] = useState(0);
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setReturnVersion(version => version + 1);
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  const days =
    isArabic
      ? DAYS_AR
      : DAYS_EN;

  const [
    months,
    setMonths,
  ] =
    useState<1 | 3>(1);

  const [
    autoRenew,
    setAutoRenew,
  ] =
    useState(false);

  const [
    couponCode,
    setCouponCode,
  ] =
    useState("");

  const [
    couponValid,
    setCouponValid,
  ] =
    useState(false);

  const [
    couponMessage,
    setCouponMessage,
  ] =
    useState("");

  const [
    couponType,
    setCouponType,
  ] =
    useState<
      | "free_subscription"
      | "discount"
      | null
    >(null);

  const [
    couponFinalAmount,
    setCouponFinalAmount,
  ] =
    useState<
      number | null
    >(null);

  const [
    couponMonths,
    setCouponMonths,
  ] =
    useState<
      number | null
    >(null);

  const [
    checkingCoupon,
    setCheckingCoupon,
  ] =
    useState(false);

  const [
    paymentMethod,
    setPaymentMethod,
  ] =
    useState<
      "paytabs" |
      "cliq" | null
    >(
      (initialPaymentMethod === "paytabs" && paymentMode === "cliq") ||
      (initialPaymentMethod === "cliq" && (paymentMode === "paytabs" || (courseType === "private" && !isRenewal)))
        ? null
        : initialPaymentMethod ?? null
    );

  const [
    secondsLeft,
    setSecondsLeft,
  ] =
    useState<number | null>(
      null
    );

  useEffect(() => {
    if (
      !privateHoldExpiresAt ||
      isRenewal
    ) {
      return;
    }

    function update() {
      const remaining =
        Math.max(
          0,
          Math.floor(
            (
              new Date(
                privateHoldExpiresAt!
              ).getTime() -
              Date.now()
            ) /
              1000
          )
        );

      setSecondsLeft(
        remaining
      );
    }

    update();

    const timer =
      window.setInterval(
        update,
        1000
      );

    return () =>
      window.clearInterval(
        timer
      );
  }, [
    privateHoldExpiresAt,
    isRenewal,
  ]);

  const totalUsd =
    Number(
      (
        monthlyPriceUsd *
        months
      ).toFixed(2)
    );

  const isFreeCoupon =
    couponValid &&
    couponType ===
      "free_subscription";

  const isDiscountCoupon =
    couponValid &&
    couponType ===
      "discount";

  const payableTotalUsd =
    isDiscountCoupon &&
    couponFinalAmount !==
      null
      ? couponFinalAmount
      : totalUsd;

  const privateNewBooking =
    courseType ===
      "private" &&
    !isRenewal;

  const holdExpired =
    privateNewBooking &&
    secondsLeft !== null &&
    secondsLeft <= 0;

  const countdown =
    useMemo(() => {
      if (
        secondsLeft ===
        null
      ) {
        return null;
      }

      const minutes =
        Math.floor(
          secondsLeft / 60
        );

      const seconds =
        secondsLeft % 60;

      return `${String(
        minutes
      ).padStart(
        2,
        "0"
      )}:${String(
        seconds
      ).padStart(
        2,
        "0"
      )}`;
    }, [
      secondsLeft,
    ]);

  const plans: {
    value: 1 | 3;
    label: string;
    totalLabel: string;
  }[] = [
    {
      value: 1,
      label: (isArabic ? "شهر واحد" : "1 Month"),
      totalLabel:
        `${monthlyPriceUsd.toFixed(
          2
        )} USD`,
    },
    {
      value: 3,
      label: (isArabic ? "3 أشهر" : "3 Months"),
      totalLabel:
        `${(
          monthlyPriceUsd *
          3
        ).toFixed(
          2
        )} USD`,
    },
  ];

  return (
    <div
      dir={isArabic ? "rtl" : "ltr"}
      className="mx-auto w-full max-w-5xl"
    >
      <Link
        href={`/courses/${courseId}`}
        className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-[#6B6155] transition hover:text-[#1B4B43]"
      >
        <ArrowBackIcon />
        {isArabic ? "العودة إلى الدورة" : "Back to Course"}
      </Link>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_350px] lg:items-start">
        <section className="min-w-0 rounded-[26px] border border-[#E8E1D4] bg-white p-5 sm:p-7">
          <div className="border-b border-[#F0EBE1] pb-6">
            <p className="text-xs font-bold text-[var(--brand-warning)]">
              {courseType === "private"
                ? (isArabic ? "دورة خاصة" : "Private 1-to-1 course")
                : (isArabic ? "دورة جماعية" : "Group course")}
            </p>

            <h1 className="mt-2 text-2xl font-bold text-[#2A2420] md:text-3xl">
              {isRenewal
                ? (isArabic ? "تجديد الاشتراك" : "Renew Subscription")
                : (isArabic ? "إكمال التسجيل والدفع" : "Complete Registration and Payment")}
            </h1>

            <p className="mt-2 text-sm text-[#A69C8C]">
              {title}
            </p>
          </div>

          {courseType ===
            "group" &&
            groupDayOfWeek !=
              null && (
              <div className="mt-6 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-ink-soft)] p-5">
                <p className="text-xs font-bold text-[var(--brand-text)]">
                  {isArabic ? "موعد الدورة" : "Course Schedule"}
                </p>

                <p className="mt-2 text-lg font-bold text-[var(--brand-text)]">
                  {
                    days[
                      groupDayOfWeek
                    ]
                  }
                </p>

                <p className="mt-1 text-sm text-[var(--brand-text)]">
                  {formatTime(groupStartTime, isArabic)}{" "}
                  →{" "}
                  {formatTime(groupEndTime, isArabic)}
                </p>
              </div>
            )}

          {privateNewBooking && (
            <div className="mt-6 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-ink-soft)] p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-[var(--brand-text)]">
                    {isArabic ? "المواعيد المختارة" : "Selected Appointments"}
                  </p>

                  <h2 className="mt-1 font-bold text-[var(--brand-text)]">
                    {isArabic ? "حجز المواعيد الخاصة" : "Private 1-to-1 booking"}
                  </h2>
                </div>

                {countdown && (
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      holdExpired
                        ? "bg-red-50 text-red-600"
                        : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    {holdExpired
                      ? (isArabic ? "انتهى الحجز" : "Booking Expired")
                      : countdown}
                  </span>
                )}
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {bookingSlots.map(
                  (
                    slot,
                    index
                  ) => (
                    <div
                      key={`${slot.day_of_week}-${slot.start_time}-${slot.end_time}`}
                      className="rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-4"
                    >
                      <p className="text-xs font-bold text-[var(--brand-text-muted)]">
                        {isArabic ? "الموعد" : "Appointment"}{" "}
                        {index +
                          1}
                      </p>

                      <p className="mt-1 font-bold text-[var(--brand-text)]">
                        {
                          days[
                            slot
                              .day_of_week
                          ]
                        }
                      </p>

                      <p className="mt-1 text-sm text-[var(--brand-text-muted)]">
                        {formatTime(slot.start_time, isArabic)}{" "}
                        →{" "}
                        {formatTime(slot.end_time, isArabic)}
                      </p>
                    </div>
                  )
                )}
              </div>

              {holdExpired && (
                <Link
                  href={`/courses/${courseId}/schedule`}
                  className="mt-4 inline-flex rounded-xl bg-[#1B4B43] px-4 py-2.5 text-sm font-bold text-white"
                >
                  {isArabic ? "اختيار المواعيد من جديد" : "Choose Appointments Again"}
                </Link>
              )}
            </div>
          )}

          <div className="mt-7">
            <h2 className="mb-3 font-bold text-[#2A2420]">
              {isArabic ? "مدة الاشتراك" : "Subscription Duration"}
            </h2>

            <div className="grid gap-3 sm:grid-cols-2">
              {plans.map(
                (plan) => {
                  const active =
                    months ===
                    plan.value;

                  return (
                    <button
                      key={
                        plan.value
                      }
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setMonths(
                          plan.value
                        );

                        setCouponValid(
                          false
                        );

                        setCouponType(
                          null
                        );

                        setCouponFinalAmount(
                          null
                        );

                        setCouponMonths(
                          null
                        );

                        setCouponMessage(
                          ""
                        );
                      }}
                      className={`rounded-2xl border p-5 text-start transition ${
                        active
                          ? "border-[var(--brand-ink)] bg-[var(--brand-ink-soft)]"
                          : "border-[var(--brand-border)] hover:border-[var(--brand-ink)]"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[var(--brand-text)]">
                          {
                            plan.label
                          }
                        </span>

                        <span
                          aria-hidden="true"
                          className={`h-5 w-5 rounded-full border-2 border-[var(--brand-ink)] ${
                            active
                              ? "bg-[var(--brand-ink)]"
                              : ""
                          }`}
                        />
                      </div>

                      <p className="mt-2 text-sm font-semibold text-[var(--brand-text)]">
                        {
                          plan.totalLabel
                        }
                      </p>
                    </button>
                  );
                }
              )}
            </div>
          </div>

          <div className="mt-6 rounded-2xl border border-[#E8E1D4] bg-white p-4">
            <label className="mb-2 block font-bold text-[#2A2420]">
              {isArabic
                ? "كوبون خصم أو اشتراك مجاني"
                : "Discount or Free Subscription Coupon"}
            </label>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={
                  couponCode
                }
                onChange={(
                  event
                ) => {
                  setCouponCode(
                    event.target
                      .value
                  );

                  setCouponValid(
                    false
                  );

                  setCouponType(
                    null
                  );

                  setCouponFinalAmount(
                    null
                  );

                  setCouponMonths(
                    null
                  );

                  setCouponMessage(
                    ""
                  );
                }}
                placeholder="YW-XXXXXX"
                className="min-w-0 flex-1 rounded-xl border px-4 py-3"
              />

              <button
                type="button"
                disabled={
                  checkingCoupon ||
                  holdExpired
                }
                onClick={
                  async () => {
                    setCheckingCoupon(
                      true
                    );

                    try {
                      const result =
                        await validateCoupon(
                          courseId,
                          couponCode,
                          months
                        );

                      setCouponValid(
                        result.valid
                      );

                      setCouponType(
                        result.couponType
                      );

                      setCouponFinalAmount(
                        result.finalAmount
                      );

                      setCouponMonths(
                        result.subscriptionMonths
                      );

                      setCouponMessage(
                        isArabic
                          ? result.messageAr
                          : result.messageEn
                      );

                      if (
                        result.valid
                      ) {
                        setAutoRenew(
                          false
                        );
                      }
                    } catch {
                      setCouponValid(
                        false
                      );

                      setCouponType(
                        null
                      );

                      setCouponFinalAmount(
                        null
                      );

                      setCouponMonths(
                        null
                      );

                      setCouponMessage(
                        isArabic
                          ? "تعذر التحقق من الكوبون."
                          : "Could not validate the coupon."
                      );
                    } finally {
                      setCheckingCoupon(
                        false
                      );
                    }
                  }
                }
                className="rounded-xl bg-[#1B4B43] px-5 py-3 font-bold text-white disabled:opacity-50"
              >
                {checkingCoupon
                  ? "..."
                  : isArabic
                    ? "تحقق"
                    : "Apply"}
              </button>
            </div>

            {couponMessage && (
              <p
                className={`mt-2 text-sm font-bold ${
                  couponValid
                    ? "text-emerald-600"
                    : "text-red-600"
                }`}
              >
                {
                  couponMessage
                }
              </p>
            )}
          </div>

          {!isFreeCoupon &&
            totalUsd > 0 && (
              <div className="mt-6">
                <h2 className="mb-3 font-bold text-[#2A2420]">
                  {isArabic ? "طريقة الدفع" : "Payment Method"}
                </h2>

                <div className="grid gap-3 sm:grid-cols-2">
                  {paymentMode !== "cliq" && (
                    <button
                      type="button"
                      aria-pressed={paymentMethod === "paytabs"}
                      onClick={() => setPaymentMethod("paytabs")}
                      className={paymentCardClass}
                    >
                      <PaymentBrand name="PayTabs" description={isArabic ? "دفع إلكتروني مباشر" : "Direct online payment"} />
                      <PaymentSelection selected={paymentMethod === "paytabs"} />
                    </button>
                  )}

                  {!privateNewBooking && paymentMode !== "paytabs" && (
                    <button
                      type="button"
                      aria-pressed={paymentMethod === "cliq"}
                      onClick={() => {
                        setAutoRenew(false);
                        setPaymentMethod("cliq");
                      }}
                      className={paymentCardClass}
                    >
                      <PaymentBrand name="CliQ" description={isArabic ? "تحويل يدوي" : "Manual transfer"} />
                      <PaymentSelection selected={paymentMethod === "cliq"} />
                    </button>
                  )}
                </div>

                {privateNewBooking && (
                  <p className="mt-3 text-xs leading-6 text-[var(--brand-text-muted)]">
                    {isArabic ? "حجز الـPrivate يستخدم الدفع الإلكتروني المباشر لضمان عدم حجز نفس الدورة لأكثر من طالب." : "Private bookings use direct online payment to prevent the same course from being booked by more than one student."}
                  </p>
                )}
              </div>
            )}

          {paypalLiveHref && !couponValid && months === 1 && (
            <Link href={paypalLiveHref} className={`mt-3 ${paymentCardClass}`}>
              <PaymentBrand
                name="PayPal"
                description={isArabic
                  ? `${monthlyPriceUsd.toFixed(2)} USD شهريًا · تجديد تلقائي`
                  : `${monthlyPriceUsd.toFixed(2)} USD/month · Automatic renewal`}
              />
              <span aria-hidden="true" className="shrink-0 font-bold text-[var(--brand-ink)] rtl:rotate-180">→</span>
            </Link>
          )}

          {paypalSandboxCents && !couponValid && months === 1 && totalUsd > 0 ? (
            <Link href={`/checkout/${courseId}/paypal-sandbox`} className={`mt-3 ${paymentCardClass}`}>
              <PaymentBrand
                name="PayPal"
                badge={isArabic ? "تجريبي" : "Sandbox"}
                description={isArabic
                  ? `${(paypalSandboxCents / 100).toFixed(2)} USD شهريًا · اشتراك تجريبي`
                  : `${(paypalSandboxCents / 100).toFixed(2)} USD/month · Test subscription`}
              />
              <span aria-hidden="true" className="shrink-0 font-bold text-[var(--brand-ink)] rtl:rotate-180">→</span>
            </Link>
          ) : null}

          {paymentMethod === "paytabs" && !isFreeCoupon && totalUsd > 0 && (
          <label className="mt-6 flex cursor-pointer items-start justify-between gap-4 rounded-2xl bg-[#F7F3EC] p-4">
            <span>
              <span className="block font-bold text-[#2A2420]">
                {isArabic ? "تفعيل التجديد التلقائي" : "Enable Auto-Renewal"}
              </span>

              <span className="mt-1 block text-sm text-[#6B6155]">
                {isArabic ? "يمكنك إيقافه لاحقاً من صفحة الدورة." : "You can disable it later from the course page."}
              </span>
            </span>

            <input
              type="checkbox"
              checked={
                autoRenew
              }
              disabled={
                couponValid ||
                totalUsd === 0
              }
              onChange={(
                event
              ) =>
                setAutoRenew(
                  event.target
                    .checked
                )
              }
              className="mt-1 h-5 w-5"
            />
          </label>
          )}
        </section>

        <aside className="min-w-0 rounded-[26px] border border-[#E8E1D4] bg-white p-5 sm:p-6 lg:sticky lg:top-4">
          <h2 className="text-lg font-bold text-[#2A2420]">
            {isArabic ? "ملخص الطلب" : "Order Summary"}
          </h2>

          <div className="mt-5 space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-[#A69C8C]">
                {isArabic ? "الدورة" : "Course"}
              </span>

              <span className="max-w-[11rem] text-left font-semibold text-[#2A2420]">
                {title}
              </span>
            </div>

            <div className="flex justify-between gap-4">
              <span className="text-[#A69C8C]">
                {isArabic ? "النوع" : "Type"}
              </span>

              <span className="font-semibold text-[#2A2420]">
                {courseType ===
                "private"
                  ? (isArabic ? "دورة خاصة فردية" : "Private 1-to-1")
                  : (isArabic ? "Group" : "Group")}
              </span>
            </div>

            <div className="flex justify-between gap-4">
              <span className="text-[#A69C8C]">
                {isArabic ? "المدة" : "Duration"}
              </span>

              <span className="font-semibold text-[#2A2420]">
                {months === 1
                  ? (isArabic ? "شهر واحد" : "1 Month")
                  : (isArabic ? "3 أشهر" : "3 Months")}
              </span>
            </div>
          </div>

          <div className="mt-5 border-t border-[#F0EBE1] pt-5">
            <p className="text-sm text-[#A69C8C]">
              {isFreeCoupon || totalUsd === 0
                ? (isArabic ? "الإجمالي المستحق" : "Total Due")
                : (isArabic ? "السعر التقريبي بالريال" : "Approximate price in SAR")}
            </p>

            <p className="mt-1 text-3xl font-bold text-[#2A2420]">
              {isFreeCoupon || totalUsd === 0
                ? "FREE"
                : `${(payableTotalUsd * 3.75).toFixed(2)} SAR`}
            </p>
            {!isFreeCoupon && totalUsd !== 0 && (
              <>
                <p className="mt-2 text-sm font-semibold text-[#2A2420]">
                  {isArabic ? "المبلغ الفعلي للدفع" : "Actual amount to pay"}:{" "}
                  <span dir="ltr" className="inline-block">
                    {payableTotalUsd.toFixed(2)} USD
                  </span>
                </p>
                <p className="mt-1 text-xs leading-5 text-[#A69C8C]">
                  {isArabic
                    ? "السعر بالريال تقريبي على أساس 3.75 ريال لكل دولار. الدفع بالدولار، وقد تختلف قيمة التحويل ورسوم البنك."
                    : "SAR is estimated at 3.75 per USD. Payment is in USD; bank exchange rates and fees may vary."}
                </p>
              </>
            )}
          </div>

          <CheckoutPolicyLinks />
          <div className="mt-6">
            <BuyCourseButton
              key={JSON.stringify([returnVersion, courseId, months, autoRenew, paymentMethod, couponValid ? couponCode : "", privateBookingId, payableTotalUsd])}
              courseId={
                courseId
              }
              subscriptionMonths={
                months
              }
              autoRenew={
                paymentMethod === "paytabs" && autoRenew
              }
              paymentMethod={
                paymentMethod ?? "paytabs"
              }
              privateBookingId={
                privateBookingId
              }
              disabled={
                holdExpired || (!paymentMethod && !isFreeCoupon && totalUsd > 0)
              }
              couponCode={
                couponValid
                  ? couponCode
                  : ""
              }
              label={
                holdExpired
                  ? isArabic
                    ? "انتهت مدة الحجز"
                    : "Booking hold expired"
                  : isFreeCoupon ||
                      totalUsd ===
                        0
                    ? privateNewBooking
                      ? isArabic
                        ? "تأكيد الحجز"
                        : "Confirm Booking"
                      : isArabic
                        ? `تفعيل الاشتراك المجاني${couponMonths ? ` (${couponMonths} شهر)` : ""}`
                        : `Activate Free Subscription${couponMonths ? ` (${couponMonths} month${couponMonths === 1 ? "" : "s"})` : ""}`
                    : !paymentMethod
                      ? (isArabic ? "اختر طريقة الدفع أولًا" : "Choose a payment method first")
                      : paymentMethod === "cliq"
                        ? (isArabic ? "متابعة التحويل عبر CliQ" : "Continue with CliQ")
                        : (isArabic ? `دفع ${payableTotalUsd.toFixed(2)} USD عبر PayTabs` : `Pay ${payableTotalUsd.toFixed(2)} USD with PayTabs`)
              }
            />
          </div>

          <div className="mt-4 flex items-center justify-center gap-2 text-xs text-[#A69C8C]">
            <LockIcon />
            {isFreeCoupon
              ? isArabic
                ? "سيتم تفعيل الاشتراك مباشرة بدون دفع"
                : "The subscription will be activated immediately without payment"
              : isDiscountCoupon
                ? isArabic
                  ? "تم تطبيق الخصم — أكمل الدفع بالسعر الجديد"
                  : "Discount applied — complete payment with the new total"
                : isArabic
                  ? "عملية آمنة ومحمية"
                  : "Secure checkout"}
          </div>
        </aside>
      </div>
    </div>
  );
}
