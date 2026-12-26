import Link from "next/link";
import { getServerLanguage } from "@/lib/i18n/server";
import AppShell from "@/components/AppShell";
import AdminOrdersContent from "@/components/AdminOrdersContent";
import { getAdminOrdersPage } from "@/app/actions/admin-orders";
import { listFilters, type SearchValues } from "@/lib/list-pages";

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<SearchValues>;
}) {
  const filters = listFilters(await searchParams);
  const data = await getAdminOrdersPage(filters);
  const language = await getServerLanguage();
  return (
    <AppShell>
      <Link href="/admin/orders/paypal-review" className="mb-4 inline-block underline">
        {language === "ar" ? "دفعات PayPal للمراجعة" : "PayPal payments for review"}
      </Link>
      <AdminOrdersContent
        orders={data.items}
        pageInfo={data}
        filters={filters}
        canReview={data.canReview}
      />
    </AppShell>
  );
}
