const HEX_COLOR = /^#[\da-f]{6}$/i;

function readColor(value: string | undefined, fallback: string): string {
  const color = value?.trim();
  return color && HEX_COLOR.test(color) ? color : fallback;
}

function readLogo(value: string | undefined): string | null {
  const path = value?.trim();
  // Serve directory logos from public/ so the page and social preview share the same asset.
  return path && /^\/(?:[\w-]+\/)*[\w-]+\.(?:svg|png|jpe?g|webp)$/i.test(path) ? path : null;
}

export function agendaBrand(env: Record<string, string | undefined> = process.env) {
  return {
    name: env.AGENDA_NAME?.trim().slice(0, 80) || "Under Access",
    logo: readLogo(env.AGENDA_LOGO),
    primary: readColor(env.AGENDA_PRIMARY_COLOR, "#7c3aed"),
    secondary: readColor(env.AGENDA_SECONDARY_COLOR, "#db2777"),
  };
}
