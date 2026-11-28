import { Bricolage_Grotesque, Inter } from "next/font/google";

// Fonts of the look (UX-02, NFR-14). next/font/google downloads the files at build time and
// serves them from our own origin, so nothing is fetched from Google by the visitor. Both are
// variable fonts, latin subset only (it holds the Spanish accents, "ñ", "¿" and "¡").
//
// They are declared once, here, for the two documents that wear them: the locale layout and the
// global 404 page, which skips every layout and so must set them on its own <html>. /scan
// imports neither and keeps its system font.
export const displayFont = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bricolage",
});

export const bodyFont = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});
