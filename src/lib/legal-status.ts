// Whether the terms of use and the privacy policy are in force, and the two facts their pages
// still wait for. Decided here and nowhere else.
//
// Apart from legal-documents.ts on purpose: that file reads files (node:fs) and can only run on
// the server, and the checkout form, a client component, needs to know one thing from here:
// whether to say that buying means accepting the texts.
//
//   * LEGAL_EFFECTIVE_DATE: the day the texts take force, as YYYY-MM-DD. While it is null:
//       - /terms and /privacy say they are a draft and ask search engines not to list them;
//       - checkout does NOT say "by confirming you accept the terms" (the owner's decision,
//         2026-11-28: nobody is asked to accept a text that is still a draft).
//     Setting the date turns both around at the next build.
//   * HOSTING_PROVIDER: the company the application is hosted with. While it is null the
//     privacy policy says "our hosting provider" instead of a name.

export const LEGAL_EFFECTIVE_DATE: string | null = null;
export const HOSTING_PROVIDER: string | null = null;

/** True once the texts have an effective date: a real calendar day, written YYYY-MM-DD. */
export function legalTextsInForce(effectiveDate: string | null = LEGAL_EFFECTIVE_DATE): boolean {
  if (effectiveDate === null || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return false;
  const day = new Date(`${effectiveDate}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(effectiveDate);
}
