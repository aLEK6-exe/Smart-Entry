// 3.6 Part 2: tests of RPT-09's red banner (src/app/[locale]/dashboard/[orgSlug]/events/
// [eventId]/alert-banner.tsx) — the event dashboard's over-admission word. Rendered to a
// string the way ui.test.ts does; the page owns the sentence and the arithmetic.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AlertBanner } from "./alert-banner";

function markup(element: ReturnType<typeof createElement>): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the screen the way a human does.
  return renderToStaticMarkup(element).replaceAll("<!-- -->", "");
}

const REPORT_URL = "/es/dashboard/hand-org/events/00000000-0000-0000-0000-000000a52001/report";

describe("AlertBanner (RPT-09's red banner)", () => {
  it("carries the sentence with the count and the excess, in the red the alerts own", () => {
    const text = markup(
      createElement(AlertBanner, {
        sentence: "2 open over-admission alerts · 3 entries over the allowance",
        href: REPORT_URL,
      }),
    );
    expect(text).toContain("2 open over-admission alerts · 3 entries over the allowance");
    expect(text).toContain(`href="${REPORT_URL}"`);
    // The danger color, never the freshness banner's warning: the two colors never swap.
    expect(text).toContain("border-danger");
    expect(text).toContain("bg-danger-soft");
    expect(text).toContain("text-danger");
    expect(text).toContain('role="alert"');
    expect(text).not.toContain("warning");
  });

  it("the banner is the link: one tap takes the organizer to where the presses live", () => {
    const text = markup(
      createElement(AlertBanner, { sentence: "1 alert", href: REPORT_URL }),
    );
    expect(text).toMatch(/^<a /);
    expect(text).toContain("</a>");
  });
});
