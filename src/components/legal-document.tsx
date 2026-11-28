import type { Block, Inline, ListBlock } from "@/lib/legal-markdown";

// Draws the body of a legal text (the terms, the privacy policy) from the tree
// src/lib/legal-markdown.ts reads out of docs/legal/*.md. Reading text, so one column, the
// body face, and room between sections; tables keep their two columns down to a phone's width
// because their cells wrap.
//
// A SERVER component with no words of its own. Everything it shows comes from the file; nothing
// from the file is ever treated as HTML.

function InlineText({ parts }: { parts: readonly Inline[] }) {
  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === "strong") {
          return (
            <strong key={index} className="font-semibold text-fg">
              {part.text}
            </strong>
          );
        }
        if (part.kind === "em") return <em key={index}>{part.text}</em>;
        if (part.kind === "code") {
          return (
            <code key={index} className="rounded-ui-sm bg-surface-2 px-1 font-mono text-[0.9em]">
              {part.text}
            </code>
          );
        }
        return <span key={index}>{part.text}</span>;
      })}
    </>
  );
}

function List({ list, nested = false }: { list: ListBlock; nested?: boolean }) {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag
      className={[
        "flex flex-col gap-2 pl-5",
        list.ordered ? "list-decimal" : "list-disc",
        nested ? "mt-2" : "",
      ].join(" ")}
    >
      {list.items.map((item, index) => (
        <li key={index} className="pl-1 marker:text-fg-muted">
          <InlineText parts={item.text} />
          {item.children.map((child, childIndex) => (
            <List key={childIndex} list={child} nested />
          ))}
        </li>
      ))}
    </Tag>
  );
}

export function LegalDocumentBody({ blocks }: { blocks: readonly Block[] }) {
  return (
    <div className="flex flex-col gap-4 font-body text-base leading-relaxed text-fg-muted">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading":
            // The file's "#" is the page's h1, drawn by the page; sections are h2, and a
            // heading inside a section is h3.
            return block.level === 3 ? (
              <h3 key={index} className="mt-2 font-display text-lg font-semibold text-fg">
                <InlineText parts={block.text} />
              </h3>
            ) : (
              <h2 key={index} className="mt-6 font-display text-xl font-bold text-balance text-fg">
                <InlineText parts={block.text} />
              </h2>
            );
          case "paragraph":
            return (
              <p key={index}>
                <InlineText parts={block.text} />
              </p>
            );
          case "list":
            return <List key={index} list={block} />;
          case "note":
            return (
              <p key={index} className="border-l-2 border-line-strong pl-4">
                <InlineText parts={block.text} />
              </p>
            );
          case "rule":
            return <hr key={index} className="my-2 border-line" />;
          case "table":
            return (
              <div key={index} className="overflow-x-auto rounded-ui-md border border-line">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-surface-2 text-fg">
                    <tr>
                      {block.head.map((cell, cellIndex) => (
                        <th key={cellIndex} scope="col" className="px-3 py-2 align-top font-semibold">
                          <InlineText parts={cell} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="border-t border-line">
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} className="px-3 py-2 align-top break-words">
                            <InlineText parts={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
