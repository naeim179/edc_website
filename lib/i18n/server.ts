import { cookies } from "next/headers";
import type { Language } from "@/lib/i18n";

export async function getServerLanguage(): Promise<Language> {
  return (await cookies()).get("app-language")?.value === "en" ? "en" : "ar";
}
