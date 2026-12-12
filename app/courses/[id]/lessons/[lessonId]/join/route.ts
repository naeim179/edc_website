import { parseMeetingUrl } from "@/lib/meeting-url";
import { createClient } from "@/lib/supabase/server";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, context: { params: Promise<{ id: string; lessonId: string }> }) {
  const { id, lessonId } = await context.params;
  if (!uuid.test(id) || !uuid.test(lessonId)) return new Response(null, { status: 404, headers });

  // Reading through the current user's RLS also checks previews and staff access.
  const db = await createClient();
  const { data, error } = await db.from("lessons")
    .select("content_url,sections!inner(course_id)")
    .eq("id", lessonId)
    .eq("lesson_type", "live")
    .eq("sections.course_id", id)
    .maybeSingle();
  if (error) return new Response(null, { status: 503, headers });
  const destination = parseMeetingUrl(data?.content_url ?? "");

  // Return to the lesson for its normal localized login/enrollment flow.
  return new Response(null, { status: 303, headers: {
    ...headers, Location: destination ?? `/courses/${id}/lessons/${lessonId}`,
  } });
}
