// The scanner install guide (SCN-17, and SCN-18's in-a-tab hint), one source for the two
// places that show it: the invite page (`/[locale]/invite/[token]`, which picks the language
// from its locale) and the scanner's Setup tab (`/scan`, outside `[locale]`, which carries its
// own two-word switch).
//
// WHY THIS FILE AND NOT THE MESSAGE FILES: the scanner has no next-intl (it is its own root
// layout, no locale in the URL, staff pick a language later), so copy kept in messages could
// not reach it; a second copy written into the scanner would drift from the first, and this
// house pins drift instead of tolerating it. The words are Appendix A of requirements.md,
// VERBATIM (Spanish in voseo, English as its translation) — the only added strings are the
// disclosure title and the tab warning, which Appendix A does not cover.
//
// "**" pairs mark the UI labels the copy wants the reader to look for («Ver más»,
// «Instalar app», the Prepare button); the renderers turn them into <strong>.

export type GuideLang = "es" | "en";

/** One line under a section heading. May carry `**bold**` runs. */
export type GuideItem = string;

export type GuideSection = {
  heading: string;
  items: readonly GuideItem[];
};

export type ScanGuide = {
  /** The closed disclosure's summary, and the panel's own title. */
  title: string;
  /** SCN-18: shown above "Prepare for offline" when the scanner runs in a tab. */
  tabWarning: { title: string; body: string };
  sections: readonly GuideSection[];
};

const ES: ScanGuide = {
  title: "Instalá el escáner",
  tabWarning: {
    title: "Estás en una pestaña del navegador",
    body: "Para que el escáner funcione sin señal, agregalo a la pantalla de inicio con los pasos de abajo.",
  },
  sections: [
    {
      heading: "Instalá el escáner (una sola vez, con internet)",
      items: [
        "**iPhone:** abrí el enlace en Safari → Compartir → «Ver más» → «Añadir a pantalla de inicio».",
        "**Android:** el navegador te ofrece «Instalar app» de una. Tocá «Instalar app».",
        "Abrí el escáner desde el ícono nuevo, iniciá sesión y tocá **«Preparar para uso sin conexión»**. Hacelo antes del evento, con Wi-Fi o datos.",
      ],
    },
    {
      heading: "Si te quedás sin señal, igual sigue funcionando",
      items: [
        "El escáner sigue validando y guarda cada lectura en el teléfono. Cuando vuelve la conexión, se sincroniza solo: solo tenés que tener el escáner abierto (si lo cerraste, abrilo y listo).",
        "Podés trabajar toda la noche sin internet. Los números completos los ves cuando todos los teléfonos del equipo se hayan sincronizado.",
      ],
    },
    {
      heading: "Para que no falle",
      items: [
        "No abras el escáner por primera vez sin señal.",
        "No borres los datos del navegador ni cierres sesión si hay lecturas pendientes (el escáner te avisa).",
        "Un teléfono por puerta, y con batería.",
      ],
    },
    {
      heading: "Entradas grupales",
      items: [
        "Si el QR es un **pase grupal**, el escáner muestra cuántas entradas quedan. Elegí cuántas personas entran, o tocá **«Entran todos (N)»**.",
        "Podés dejar el resto para más tarde: el pase sigue valiendo hasta usar todas las entradas.",
        "Si entran todos juntos, entregale al comprador las pulseras o sellos de todo el grupo.",
      ],
    },
    {
      heading: "Al comprar varias entradas (para el comprador)",
      items: [
        "**Una entrada por persona:** un QR y un nombre para cada una.",
        "**Un solo QR para todo el grupo:** un QR que vale para todos, entran juntos o por separado.",
      ],
    },
  ],
};

const EN: ScanGuide = {
  title: "Install the scanner",
  tabWarning: {
    title: "You're in a browser tab",
    body: "For the scanner to work without signal, add it to the home screen with the steps below.",
  },
  sections: [
    {
      heading: "Install the scanner (once, while online)",
      items: [
        '**iPhone:** open the link in Safari → Share → "More" → "Add to Home Screen".',
        '**Android:** your browser offers "Install app" right away. Tap it.',
        'Open the scanner from the new icon, sign in, and tap **"Prepare for offline use"**. Do this before the event, on Wi-Fi or mobile data.',
      ],
    },
    {
      heading: "If you lose signal, it keeps working",
      items: [
        "The scanner keeps validating and saves every scan on the phone. When the connection returns it syncs by itself, as long as the scanner is open (if you closed it, just open it again).",
        "You can work all night without internet. Full totals appear once every team phone has synced.",
      ],
    },
    {
      heading: "To avoid problems",
      items: [
        "Don't open the scanner for the first time without signal.",
        "Don't clear browser data or log out while scans are pending (the scanner warns you).",
        "One phone per gate, with battery.",
      ],
    },
    {
      heading: "Group passes",
      items: [
        'If the QR is a **group pass**, the scanner shows how many entries are left. Choose how many people come in, or tap **"Admit all (N)"**.',
        "You can leave the rest for later: the pass stays valid until every entry is used.",
        "If everyone comes in together, hand the buyer the wristbands or stamps for the whole group.",
      ],
    },
    {
      heading: "Buying several tickets (for the buyer)",
      items: [
        "**One ticket per person:** one QR and one name for each.",
        "**One QR for the whole group:** a single QR that works for everyone, together or separately.",
      ],
    },
  ],
};

export const SCAN_GUIDE: Record<GuideLang, ScanGuide> = { es: ES, en: EN };

/**
 * The install section's lines (the iPhone/Android/Prepare steps). It is the guide's first
 * section, as Appendix A writes it; SCN-18's in-a-tab panel shows exactly these.
 */
export function installSteps(lang: GuideLang): readonly string[] {
  return SCAN_GUIDE[lang].sections[0]?.items ?? [];
}

/** The app's locales are "es" and "en"; anything that starts with "en" reads English. */
export function guideLang(locale: string): GuideLang {
  return locale.toLowerCase().startsWith("en") ? "en" : "es";
}

export type GuideRun = { text: string; bold: boolean };

/**
 * Splits a guide line on its `**` pairs. An unclosed `**` stays literal (the copy is pinned
 * verbatim; a broken marker must read as typed, never swallow the rest of the line).
 */
export function splitBold(text: string): GuideRun[] {
  const runs: GuideRun[] = [];
  let last = 0;
  for (const match of text.matchAll(/\*\*([\s\S]+?)\*\*/g)) {
    const index = match.index ?? 0;
    if (index > last) runs.push({ text: text.slice(last, index), bold: false });
    runs.push({ text: match[1] ?? "", bold: true });
    last = index + match[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), bold: false });
  return runs;
}
