// A note's properties as Obsidian reads them off its text, and the two rules every write of a note
// is held to. A note is written only while Obsidian's reader, Obsidian's property writer and this
// parser read it the same way (`disagreements`), and what a write leaves is never read as properties
// a property write did not put there (`bodyWritten`). A board's note is a note with properties, and
// they name the folder that board reads.

import { bodyCr } from "./lineEndings";
import { FrontmatterSchema, decode } from "./schemas";

// Where Obsidian's metadata reader, and so the properties Folia shows, says the frontmatter ends:
// at the first line after the opening `---` that starts with `---`, the very next line included
// (an empty block). A line ends in `\n`, `\r\n` or a lone `\r`: the reader takes all three for a
// line break. Up to two byte-order marks may come first, since reading a file drops one and the
// reader one more, while `vault.process` hands the text over with both still on. See
// docs/decisions.md, "The model splits frontmatter itself".
const FRONTMATTER_RE =
  /^\uFEFF{0,2}---(?:\r\n|\r|\n)((?:[\s\S]*?(?:\r\n|\r|\n))??)---(?:\r\n|\r|\n)?/;
// Where `processFrontMatter` takes the block to end, which is where it splits what it rewrites
// from what it keeps. It is stricter than the reader: the block opens on the note's very first
// byte, a line ends in `\n` or `\r\n`, and only a line that is exactly `---` closes it.
const WRITER_FRONTMATTER_RE = /^---\r?\n(?:[\s\S]*?\n)??---(?:\r?\n|$)/;
// The line that opens properties when it is a note's first: `---` and nothing after it. Whether a
// later line closes it is not asked, since a line added below would.
const OPENING_RE = /^\uFEFF{0,2}---(?:\r\n|\r|\n|$)/;
const LONE_CR_RE = /\r(?!\n)/;

export function splitFrontmatter(text: string): { fmText: string; body: string } {
  const fmText = FRONTMATTER_RE.exec(text)?.[0] ?? "";
  return { fmText, body: text.slice(fmText.length) };
}

/**
 * The YAML text between a note's `---` fences, with its line breaks as `\n`, the way Obsidian's
 * reader hands it to the YAML parser, or `null` when the note has no frontmatter.
 */
export function frontmatterYaml(text: string): string | null {
  return FRONTMATTER_RE.exec(text)?.[1]?.replace(/\r\n?/g, "\n") ?? null;
}

/** The block the reader shows as the note's properties, up to its closing line, or `null` for none. */
function shownBlock(text: string): string | null {
  return FRONTMATTER_RE.exec(text)?.[0].replace(/(?:\r\n|\r|\n)$/, "") ?? null;
}

/** The block `processFrontMatter` rewrites, up to its closing `---`, or `null` for none. */
function writerBlock(text: string): string | null {
  return WRITER_FRONTMATTER_RE.exec(text)?.[0].replace(/\r?\n$/, "") ?? null;
}

/**
 * One way the readings of a note part. `mark`: a byte-order mark comes first, which a read drops
 * and Obsidian's property writer does not, so the writer finds no properties where the reader
 * shows them. `line-endings`: a carriage return stands alone, which the reader takes for a line
 * break and neither the writer nor this parser's body does. `closing-line`: the line that closes
 * the properties has something after its `---`, which closes them for the reader and not for the
 * writer.
 */
export type Disagreement = "mark" | "line-endings" | "closing-line";

/**
 * Every way Obsidian's reader, Obsidian's property writer and this parser disagree on `text`, the
 * note as a write is handed it (`vault.process`, not a read, which has already dropped a mark).
 * A note with any is one Folia does not write: a property write would put a second block above the
 * properties the note shows, or take text for properties, and a body write would be made on lines
 * that are not the note's.
 */
export function disagreements(text: string): Disagreement[] {
  const found: Disagreement[] = [];
  if (text.startsWith("\uFEFF")) found.push("mark");
  if (LONE_CR_RE.test(text)) found.push("line-endings");
  // Asked of the note without the two above, so each cause is named on its own.
  const plain = text.replace(/^\uFEFF+/, "").replace(/\r(?!\n)/g, "\n");
  if (shownBlock(plain) !== writerBlock(plain)) found.push("closing-line");
  return found;
}

const HOW_TO_MEND: Record<Disagreement, string> = {
  "closing-line":
    "The line that closes its properties has something after the `---`, often spaces. Open the note, switch it to Source mode (in its More options menu) and make that line exactly `---`.",
  // Obsidian saves a note only when its text differs from what it last read, so a space deleted
  // before the save a couple of seconds later saves nothing (measured on 1.15.1). A save takes one
  // mark away, and the open note keeps a second one until it is read from the file again.
  mark: "The file starts with an invisible text-encoding mark (a byte-order mark). Open the note, type a space at the end of its text and wait a few seconds: Obsidian then saves the note without the mark, and the space can be deleted again. If this same warning comes back afterwards, close the note, open it again and repeat.",
  "line-endings":
    "It uses old-style line endings (a carriage return on its own), which no view shows. Open the note, type a space at the end of its text and wait a few seconds: Obsidian then saves the note with ordinary line endings, and the space can be deleted again.",
};

/** Why the note at `path` was not written, and what a person does to the note so that it can be. */
export function unwritableMessage(path: string, found: readonly Disagreement[]): string {
  const mend = found.map((d) => HOW_TO_MEND[d]).join(" ");
  return `${path} was left as it was, because Obsidian does not read this note and save it the same way, and a change made from here could hide its properties or lose text. ${mend} Then try again.`;
}

/**
 * `body` set under `fmText`, the frontmatter `splitFrontmatter` took off a note, in the form that
 * stays body whatever becomes of that frontmatter and of the lines below. A body that opens with
 * the line that opens properties starts one blank line down, closed or not: on a note with no
 * properties it would be read as properties at once, or as soon as a `---` line is added under it,
 * and under properties it would be the moment the last of them is removed, since Obsidian then
 * takes the block away and leaves the body exactly as it was. A note's properties are what make it
 * a board and name the folder that board reads, and a body is what anybody may write, agent access
 * included. What is judged is what follows the block once the two are joined: a block that ends
 * without a line break takes the first one given for its own, so it is given a second.
 */
export function joinBody(fmText: string, body: string): string {
  const eol = `${bodyCr(body, fmText + body)}\n`;
  const afterBlock = (note: string) =>
    fmText === "" ? note : note.slice(splitFrontmatter(note).fmText.length);
  let lead = "";
  while (OPENING_RE.test(afterBlock(fmText + lead + body))) lead += eol;
  return fmText + lead + body;
}

/**
 * The text a write to the body of `before` leaves, given the text it made of it, or `null` when
 * that would change the note's properties or leave a note the readings disagree on. The properties
 * stay as they were and the body is set in the form `joinBody` gives it. This is the rule every
 * body write is held to, whatever made the text.
 */
export function bodyWritten(before: string, after: string): string | null {
  const { fmText } = splitFrontmatter(before);
  if (!after.startsWith(fmText)) return null;
  const written = joinBody(fmText, after.slice(fmText.length));
  if (disagreements(written).length > 0) return null;
  return shownBlock(written) === shownBlock(before) ? written : null;
}

/** What a frontmatter block parsed to, checked: nothing is "no fields", and anything else must be a mapping. */
export function frontmatterRecord(data: unknown): Record<string, unknown> {
  // An empty frontmatter block (`---` straight after `---`) is legitimately "no fields".
  if (data == null) return {};
  // Anything present must be a mapping; a list or scalar in the `---` block is corruption.
  return decode(FrontmatterSchema, data, "card frontmatter");
}
