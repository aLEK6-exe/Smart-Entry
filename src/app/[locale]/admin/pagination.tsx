import { getTranslations } from "next-intl/server";
import { buttonClasses } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

export const MODERATION_PAGE_SIZE = 25;

export function moderationPage(raw: string | string[] | undefined): number {
  return typeof raw === "string" && /^[1-9][0-9]{0,6}$/.test(raw) ? Number(raw) : 1;
}

export async function ModerationPagination({
  path,
  page,
  hasNext,
}: {
  path: string;
  page: number;
  hasNext: boolean;
}) {
  if (page === 1 && !hasNext) return null;
  const t = await getTranslations("Moderation");
  return (
    <nav aria-label={t("pagination")} className="flex flex-wrap items-center gap-3">
      {page > 1 && (
        <Link className={buttonClasses("secondary")} href={page === 2 ? path : `${path}?page=${page - 1}`}>
          {t("previous")}
        </Link>
      )}
      {hasNext && (
        <Link className={buttonClasses("secondary", "ml-auto")} href={`${path}?page=${page + 1}`}>
          {t("next")}
        </Link>
      )}
    </nav>
  );
}
