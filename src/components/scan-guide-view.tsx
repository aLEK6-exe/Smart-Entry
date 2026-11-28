import { splitBold, type ScanGuide } from "@/lib/scan-guide";

// The guide's markup, shared by its two places (the invite page's disclosure and the scanner's
// Setup tab). No "use client": both a server page and a client component may import it, and the
// component itself needs no browser. The words come from `src/lib/scan-guide.ts` — the one
// source — never from here.

/** One line, with its `**` pairs rendered as <strong> (the copy's UI labels). */
export function GuideText({ text }: { text: string }) {
  return (
    <>
      {splitBold(text).map((run, index) =>
        run.bold ? <strong key={index}>{run.text}</strong> : <span key={index}>{run.text}</span>,
      )}
    </>
  );
}

export function GuideSections({ guide }: { guide: ScanGuide }) {
  return (
    <div className="flex flex-col gap-4 text-sm">
      {guide.sections.map((section) => (
        <section key={section.heading} className="flex flex-col gap-1.5">
          <h2 className="font-semibold">{section.heading}</h2>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-fg-muted">
            {section.items.map((item) => (
              <li key={item}>
                <GuideText text={item} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
