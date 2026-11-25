import { getTranslations } from "next-intl/server";
import { buttonClasses } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

export const PAGE_SIZE = 24;

export function pageNumber(raw: string | string[] | undefined): number {
  return typeof raw === "string" && /^[1-9]\d{0,6}$/.test(raw) ? Number(raw) : 1;
}

export async function Pagination({ path, page, hasNext }: {
  path: string;
  page: number;
  hasNext: boolean;
}) {
  if (page === 1 && !hasNext) return null;
  const t = await getTranslations("PlatformAdmin");
  return (
    <nav aria-label={t("pagination")} className="flex flex-wrap gap-2">
      {page > 1 && (
        <Link href={page === 2 ? path : `${path}?page=${page - 1}`} className={buttonClasses("secondary")}>
          {t("previous")}
        </Link>
      )}
      {hasNext && (
        <Link href={`${path}?page=${page + 1}`} className={buttonClasses("secondary")}>{t("next")}</Link>
      )}
    </nav>
  );
}
