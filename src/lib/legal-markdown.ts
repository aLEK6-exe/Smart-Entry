// A small reader for the legal texts (docs/legal/*.md), so the /terms and /privacy pages show
// the same files the owner edits, with no second copy and no new package.
//
// It reads only the Markdown those files use: headings (#, ##, ###), paragraphs, bullet and
// numbered lists (nested by two spaces), tables, block quotes, a rule (---), and inside a line
// **bold**, *emphasis* and `code`. Anything else is kept as plain text: nothing is ever
// interpreted as HTML, so a stray "<" in a file is shown, not run.
//
// Pure: text in, a tree out. The page turns the tree into elements (legal-document.tsx).

export type Inline = { kind: "text" | "strong" | "em" | "code"; text: string };

export type ListItem = { text: Inline[]; children: ListBlock[] };
export type ListBlock = { kind: "list"; ordered: boolean; items: ListItem[] };

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: Inline[] }
  | { kind: "paragraph"; text: Inline[] }
  | ListBlock
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  /** A block quote: in these files, a note to the editor at the top. */
  | { kind: "note"; text: Inline[] }
  | { kind: "rule" };

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/;

/** Splits one line into plain text, **bold**, *emphasis* and `code`. */
export function parseInline(line: string): Inline[] {
  const parts: Inline[] = [];
  for (const piece of line.split(INLINE)) {
    if (piece === "") continue;
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
      parts.push({ kind: "strong", text: piece.slice(2, -2) });
    } else if (piece.startsWith("`") && piece.endsWith("`") && piece.length > 2) {
      parts.push({ kind: "code", text: piece.slice(1, -1) });
    } else if (piece.startsWith("*") && piece.endsWith("*") && piece.length > 2) {
      parts.push({ kind: "em", text: piece.slice(1, -1) });
    } else {
      parts.push({ kind: "text", text: piece });
    }
  }
  return parts;
}

/** The words of a line with the marks removed: for a page title or a test. */
export function plainText(inline: readonly Inline[]): string {
  return inline.map((part) => part.text).join("");
}

const HEADING = /^(#{1,3})\s+(.+)$/;
const LIST_ITEM = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/;
const ORDERED_ITEM = /^\s*\d+\.\s/;
const TABLE_ROW = /^\|.*\|$/;
const TABLE_DIVIDER = /^\|[\s:|-]+\|$/;

const cells = (row: string): Inline[][] =>
  row
    .slice(1, -1)
    .split("|")
    .map((cell) => parseInline(cell.trim()));

/** Reads a whole file into blocks, in order. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  /** The line at `at`, or an empty one past the end. */
  const lineAt = (at: number): string => lines[at] ?? "";
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const endParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", text: parseInline(paragraph.join(" ")) });
    paragraph = [];
  };

  let index = 0;
  while (index < lines.length) {
    const line = lineAt(index).trimEnd();

    if (line.trim() === "") {
      endParagraph();
      index += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      endParagraph();
      blocks.push({
        kind: "heading",
        level: (heading[1] ?? "#").length as 1 | 2 | 3,
        text: parseInline((heading[2] ?? "").trim()),
      });
      index += 1;
      continue;
    }

    if (/^-{3,}$/.test(line)) {
      endParagraph();
      blocks.push({ kind: "rule" });
      index += 1;
      continue;
    }

    if (line.startsWith(">")) {
      endParagraph();
      const quoted: string[] = [];
      while (index < lines.length && lineAt(index).startsWith(">")) {
        quoted.push(lineAt(index).replace(/^>\s?/, "").trim());
        index += 1;
      }
      blocks.push({ kind: "note", text: parseInline(quoted.join(" ")) });
      continue;
    }

    if (TABLE_ROW.test(line) && TABLE_DIVIDER.test(lineAt(index + 1).trim())) {
      endParagraph();
      const head = cells(line);
      const rows: Inline[][][] = [];
      index += 2;
      while (index < lines.length && TABLE_ROW.test(lineAt(index).trim())) {
        rows.push(cells(lineAt(index).trim()));
        index += 1;
      }
      blocks.push({ kind: "table", head, rows });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      endParagraph();
      const start = index;
      while (index < lines.length && LIST_ITEM.test(lineAt(index))) index += 1;
      blocks.push(readList(lines.slice(start, index), 0, 0).list);
      continue;
    }

    paragraph.push(line.trim());
    index += 1;
  }
  endParagraph();
  return blocks;
}

/**
 * Reads the list that starts at `from`, whose items sit at `indent` spaces. A line indented
 * further opens a list inside the item before it; a line indented less ends this list.
 */
function readList(lines: readonly string[], from: number, indent: number): { list: ListBlock; next: number } {
  const list: ListBlock = { kind: "list", ordered: ORDERED_ITEM.test(lines[from] ?? ""), items: [] };
  let index = from;
  while (index < lines.length) {
    const match = LIST_ITEM.exec(lines[index] ?? "");
    if (!match) break;
    const depth = (match[1] ?? "").length;
    if (depth < indent) break;
    if (depth > indent) {
      const inner = readList(lines, index, depth);
      const parent = list.items[list.items.length - 1];
      if (parent) parent.children.push(inner.list);
      else list.items.push({ text: [], children: [inner.list] });
      index = inner.next;
      continue;
    }
    list.items.push({ text: parseInline((match[2] ?? "").trim()), children: [] });
    index += 1;
  }
  return { list, next: index };
}

export type LegalDocument = {
  /** The file's first heading, as plain words. */
  title: string;
  /** Block quotes before the first section: notes to the editor, which a page does not show. */
  notes: Block[];
  /** Everything after the title and the notes. */
  body: Block[];
};

/** Splits a parsed file into its title, its opening notes and its body. Null with no title. */
export function splitDocument(blocks: readonly Block[]): LegalDocument | null {
  const first = blocks[0];
  if (!first || first.kind !== "heading" || first.level !== 1) return null;
  let cut = 1;
  while (blocks[cut]?.kind === "note") cut += 1;
  return {
    title: plainText(first.text),
    notes: blocks.slice(1, cut),
    body: blocks.slice(cut),
  };
}
