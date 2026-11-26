import { APP_NAME } from "@/lib/constants";
import { AA_TEXT, contrastRatio, parseHex, toHex, WHITE } from "@/lib/design-tokens";
import { charLength, cleanOneLine } from "@/lib/org-settings";

type AgendaBrand = {
  name: string;
  logo: string | null;
  primary: string | null;
  secondary: string | null;
};

const DEFAULT_BRAND: AgendaBrand = { name: APP_NAME, logo: null, primary: null, secondary: null };
const UNDER_ACCESS: AgendaBrand = {
  name: "Under Access",
  logo: "/agenda/under-access.png",
  primary: "#5b39b6",
  secondary: "#a83e83",
};

const LOCAL_LOGO = /^\/(?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*\.(?:avif|gif|jpe?g|png|svg|webp)$/i;

function readableAccent(value: string | undefined): string | null {
  const color = value ? parseHex(value) : null;
  return color && contrastRatio(WHITE, color) >= AA_TEXT ? toHex(color) : null;
}

export function readAgendaBrand(settings: Readonly<Record<string, string | undefined>>): AgendaBrand {
  const preset = settings.AGENDA_BRAND?.trim() === "under-access" ? UNDER_ACCESS : DEFAULT_BRAND;
  const name = cleanOneLine(settings.AGENDA_BRAND_NAME);
  const logo = settings.AGENDA_BRAND_LOGO?.trim() ?? "";

  return {
    name: name && charLength(name) <= 60 ? name : preset.name,
    logo: LOCAL_LOGO.test(logo) ? logo : preset.logo,
    primary: readableAccent(settings.AGENDA_BRAND_PRIMARY) ?? preset.primary,
    secondary: readableAccent(settings.AGENDA_BRAND_SECONDARY) ?? preset.secondary,
  };
}
