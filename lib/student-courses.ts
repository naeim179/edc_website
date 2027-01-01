import { lessonPercent } from "@/lib/learning-progress";
import { getDaysRemaining, isSubscriptionActive } from "@/lib/subscriptions";
import type { createClient } from "@/lib/supabase/server";

type SupabaseServerClient =
  Awaited<
    ReturnType<typeof createClient>
  >;

export type StudentCourse = {
  id: string;
  title: string;
  category: string | null;
  image: string | null;

  totalLessons: number;
  completedLessons: number;
  progress: number;
  nextLessonId: string | null;

  isFree: boolean;
  accessActive: boolean;

  expiresAt: string | null;
  daysRemaining: number | null;
  autoRenew: boolean;
};

type RawCourse = {
  id: string;
  title: string;
  category: string | null;
  image_url: string | null;
  is_free: boolean | null;
};

type RawEnrollment = { course: RawCourse | RawCourse[] | null };
type RawSubscription = {
  course_id: string;
  status: string;
  expires_at: string | null;
  auto_renew: boolean;
};
type LessonMetadata = {
  course_id: string;
  total_lessons: number;
  completed_lessons: number;
  next_lesson_id: string | null;
};

const LESSON_BATCH_SIZE = 100;

export async function getStudentCourses(
  supabase: SupabaseServerClient,
  userId: string
): Promise<StudentCourse[]> {
  const [enrollments, subscriptions] = await Promise.all([
    supabase.from("enrollments").select("course:courses(id,title,category,image_url,is_free)")
      .eq("student_id", userId).order("enrolled_at", { ascending: false }),
    supabase.from("subscriptions").select("course_id,status,expires_at,auto_renew").eq("student_id", userId),
  ]);

  if (enrollments.error) throw new Error(`Failed to load enrolled courses: ${enrollments.error.message}`);
  if (subscriptions.error) throw new Error(`Failed to load subscriptions: ${subscriptions.error.message}`);

  const courses = ((enrollments.data ?? []) as unknown as RawEnrollment[])
    .map(({ course }) => Array.isArray(course) ? course[0] : course)
    .filter((course): course is RawCourse => Boolean(course));
  const byCourse = new Map(((subscriptions.data ?? []) as RawSubscription[]).map(row => [row.course_id, row]));
  const metadata = new Map<string, LessonMetadata>();

  for (let start = 0; start < courses.length; start += LESSON_BATCH_SIZE) {
    const ids = courses.slice(start, start + LESSON_BATCH_SIZE).map(course => course.id);
    const { data, error } = await supabase.rpc("my_course_lesson_metadata", { p_course_ids: ids });
    if (error) throw new Error(`Failed to load course progress: ${error.message}`);
    for (const row of (data ?? []) as LessonMetadata[]) metadata.set(row.course_id, row);
  }

  return courses.map(course => {
    const lessons = metadata.get(course.id);
    const subscription = byCourse.get(course.id);
    const totalLessons = Number(lessons?.total_lessons ?? 0);
    const completedLessons = Number(lessons?.completed_lessons ?? 0);
    const expiresAt = subscription?.expires_at ?? null;

    return {
      id: course.id,
      title: course.title,
      category: course.category,
      image: course.image_url,
      totalLessons,
      completedLessons,
      progress: lessonPercent(completedLessons, totalLessons),
      nextLessonId: lessons?.next_lesson_id ?? null,
      isFree: Boolean(course.is_free),
      accessActive: Boolean(course.is_free) || isSubscriptionActive(subscription),
      expiresAt,
      daysRemaining: getDaysRemaining(expiresAt),
      autoRenew: Boolean(subscription?.auto_renew),
    };
  });
}

export async function getStudentCoursesSafe(
  supabase: SupabaseServerClient,
  userId: string
): Promise<StudentCourse[] | null> {
  try {
    return await getStudentCourses(
      supabase,
      userId
    );
  } catch (error) {
    console.error(error);
    return null;
  }
}
