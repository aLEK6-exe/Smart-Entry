import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  // Base messages (Home, Metadata, ...) plus the app namespaces added in Phase 1
  // (Auth, Dashboard, ...), kept in messages/<locale>.app.json.
  const [base, app] = await Promise.all([
    import(`../../messages/${locale}.json`),
    import(`../../messages/${locale}.app.json`),
  ]);

  return {
    locale,
    messages: { ...base.default, ...app.default },
  };
});
