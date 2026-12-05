// A note's properties as Obsidian reads them off its text, and the rule every write of a note's
// text is held to: what a body write leaves is never read as properties a property write did not
// put there. A board's note is a note with properties, and they name the folder that board reads.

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
// byte, a line ends in `\n` or `\r\n`, and only a line that is exactly `---` closes it. A note the
// two read differently is one a property write can change in ways the reader never showed.
const WRITER_FRONTMATTER_RE = /^---\r?\n(?:[\s\S]*?\n)??---(?:\r?\n|$)/;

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

/** Whether Obsidian reads `text`, standing as a whole note, as opening with properties. */
function readsAsProperties(text: string): boolean {
  return FRONTMATTER_RE.test(text);
}

/**
 * `body` set under `fmText`, the frontmatter `splitFrontmatter` took off a note, in the form that
 * stays body whatever becomes of that frontmatter. A body that would read as properties on its own
 * starts one blank line down: on a note with none it would be read as properties at once, and
 * under properties it would be the moment the last of them is removed, since Obsidian then takes
 * the block away and leaves the body exactly as it was. A note's properties are what make it a
 * board and name the folder that board reads, and a body is what anybody may write, agent access
 * included. What is judged is what follows the block once the two are joined: a block that ends
 * without a line break takes the first one given for its own, so it is given a second.
 */
export function joinBody(fmText: string, body: string): string {
  const eol = `${bodyCr(body, fmText + body)}\n`;
  const afterBlock = (note: string) =>
    fmText === "" ? note : note.slice(splitFrontmatter(note).fmText.length);
  let lead = "";
  while (readsAsProperties(afterBlock(fmText + lead + body))) lead += eol;
  return fmText + lead + body;
}

/** The block `processFrontMatter` rewrites, up to its closing `---`, or `null` for none. */
function writerBlock(text: string): string | null {
  return WRITER_FRONTMATTER_RE.exec(text)?.[0].replace(/\r?\n$/, "") ?? null;
}

/**
 * The text a write to the body of `before` leaves, given the text it made of it, or `null` when
 * that would change the note's properties. Obsidian shows a note's properties from one reading of
 * its text and rewrites them from another (see `WRITER_FRONTMATTER_RE`); both stay as they were,
 * and the body is set in the form `joinBody` gives it. This is the rule every body write is held
 * to, whatever made the text.
 */
export function bodyWritten(before: string, after: string): string | null {
  const { fmText } = splitFrontmatter(before);
  if (!after.startsWith(fmText)) return null;
  const written = joinBody(fmText, after.slice(fmText.length));
  return writerBlock(written) === writerBlock(before) ? written : null;
}

/**
 * Whether a property write would rewrite more of the note than Obsidian shows as its properties:
 * the reader ends the block on a line that only starts with `---`, and `processFrontMatter` on a
 * later line that is exactly `---`, so the lines between, which the note shows as text, would come
 * back as properties.
 */
export function propertyWriteReachesBody(text: string): boolean {
  const written = writerBlock(text);
  if (written === null) return false;
  const shown = splitFrontmatter(text).fmText.replace(/(?:\r\n|\r|\n)$/, "");
  return written.length > shown.length;
}

/** What a frontmatter block parsed to, checked: nothing is "no fields", and anything else must be a mapping. */
export function frontmatterRecord(data: unknown): Record<string, unknown> {
  // An empty frontmatter block (`---` straight after `---`) is legitimately "no fields".
  if (data == null) return {};
  // Anything present must be a mapping; a list or scalar in the `---` block is corruption.
  return decode(FrontmatterSchema, data, "card frontmatter");
}
