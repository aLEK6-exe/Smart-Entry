import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, plainText, splitDocument } from "./legal-markdown";

describe("parseInline", () => {
  it("splits bold, emphasis and code from plain text", () => {
    expect(parseInline("Pay **the exact amount** to *one* account, see `README.md`.")).toEqual([
      { kind: "text", text: "Pay " },
      { kind: "strong", text: "the exact amount" },
      { kind: "text", text: " to " },
      { kind: "em", text: "one" },
      { kind: "text", text: " account, see " },
      { kind: "code", text: "README.md" },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves a lone asterisk and unclosed marks as text", () => {
    expect(parseInline("5 * 3 and **open")).toEqual([{ kind: "text", text: "5 * 3 and **open" }]);
  });

  it("never treats angle brackets as anything but text", () => {
    expect(parseInline("<script>alert(1)</script>")).toEqual([
      { kind: "text", text: "<script>alert(1)</script>" },
    ]);
  });

  it("plainText drops the marks", () => {
    expect(plainText(parseInline("**Smart Entry** terms"))).toBe("Smart Entry terms");
  });
});

describe("parseMarkdown", () => {
  it("reads headings, paragraphs joined across lines, and a rule", () => {
    expect(parseMarkdown("# Title\n\n## 1. Who\n\nFirst line\nsecond line.\n\n---\n\nLast.")).toEqual([
      { kind: "heading", level: 1, text: [{ kind: "text", text: "Title" }] },
      { kind: "heading", level: 2, text: [{ kind: "text", text: "1. Who" }] },
      { kind: "paragraph", text: [{ kind: "text", text: "First line second line." }] },
      { kind: "rule" },
      { kind: "paragraph", text: [{ kind: "text", text: "Last." }] },
    ]);
  });

  it("reads a numbered list and a bullet list as different lists", () => {
    const blocks = parseMarkdown("1. One\n2. Two\n\n- A\n- B");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: "list", ordered: true });
    expect(blocks[1]).toMatchObject({ kind: "list", ordered: false });
    const first = blocks[0];
    expect(first?.kind === "list" ? first.items.map((item) => plainText(item.text)) : null).toEqual([
      "One",
      "Two",
    ]);
  });

  it("nests a list indented under an item, and comes back out", () => {
    const [list] = parseMarkdown("- Providers:\n  - Supabase\n  - Resend\n- Authorities");
    expect(list).toEqual({
      kind: "list",
      ordered: false,
      items: [
        {
          text: [{ kind: "text", text: "Providers:" }],
          children: [
            {
              kind: "list",
              ordered: false,
              items: [
                { text: [{ kind: "text", text: "Supabase" }], children: [] },
                { text: [{ kind: "text", text: "Resend" }], children: [] },
              ],
            },
          ],
        },
        { text: [{ kind: "text", text: "Authorities" }], children: [] },
      ],
    });
  });

  it("reads a table: the head, then the rows", () => {
    const [table] = parseMarkdown("| Data | What for |\n|---|---|\n| Name | **Your** order |\n| IP | Abuse |");
    expect(table).toEqual({
      kind: "table",
      head: [[{ kind: "text", text: "Data" }], [{ kind: "text", text: "What for" }]],
      rows: [
        [[{ kind: "text", text: "Name" }], [{ kind: "strong", text: "Your" }, { kind: "text", text: " order" }]],
        [[{ kind: "text", text: "IP" }], [{ kind: "text", text: "Abuse" }]],
      ],
    });
  });

  it("a line of pipes with no divider under it is a paragraph, not a table", () => {
    expect(parseMarkdown("| not | a table |")).toEqual([
      { kind: "paragraph", text: [{ kind: "text", text: "| not | a table |" }] },
    ]);
  });

  it("joins the lines of a block quote into one note", () => {
    expect(parseMarkdown("> **Draft.** Not published.\n> Second line.")).toEqual([
      {
        kind: "note",
        text: [
          { kind: "strong", text: "Draft." },
          { kind: "text", text: " Not published. Second line." },
        ],
      },
    ]);
  });

  it("reads Windows line endings the same way", () => {
    expect(parseMarkdown("# A\r\n\r\nText.\r\n")).toEqual(parseMarkdown("# A\n\nText.\n"));
  });
});

describe("splitDocument", () => {
  it("separates the title, the opening notes and the body", () => {
    const document = splitDocument(
      parseMarkdown("# Terms\n\n> Draft.\n> A translation.\n\n## 1. Who\n\nText.\n\n> A quote further down stays."),
    );
    expect(document?.title).toBe("Terms");
    expect(document?.notes).toHaveLength(1);
    expect(document?.body.map((block) => block.kind)).toEqual(["heading", "paragraph", "note"]);
  });

  it("answers null for a file with no title", () => {
    expect(splitDocument(parseMarkdown("Text only."))).toBeNull();
    expect(splitDocument(parseMarkdown("## Section first"))).toBeNull();
    expect(splitDocument([])).toBeNull();
  });
});
