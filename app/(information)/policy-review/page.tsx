import PolicyReview from "@/components/PolicyReview";
import { requireAdmin } from "@/lib/auth/require-admin";

export const metadata = { title: "معاينة السياسات | Policy preview | YOUR WAY ACADEMY" };

export default async function Page() {
  await requireAdmin();
  return <PolicyReview />;
}
