import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { use } from "react";
import { Link } from "@/i18n/navigation";
import { APP_NAME } from "@/lib/constants";

export default function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations("Home");

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-3xl font-bold tracking-tight">{APP_NAME}</h1>
      <p className="max-w-sm text-balance opacity-80">{t("tagline")}</p>
      <Link href="/agenda" className="inline-flex min-h-11 items-center underline underline-offset-4">
        {t("agenda")}
      </Link>
    </main>
  );
}
