import { describe, expect, it } from "vitest";
import {
  bodyWritten,
  joinBody,
  propertyWriteReachesBody,
  splitFrontmatter,
} from "../src/model/noteProperties";
import { decoded, obsidianReader } from "./obsidianFake";

// Whether Obsidian, reading `text` as a whole note from disk, finds properties at its top.
const readsAsProperties = (text: string) => obsidianReader(decoded(text)) !== null;

let seed = 2026;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;

const pieces = ["---", "\n", "\r\n", "\r", "\uFEFF", "a: 1", "folia-board: true", "x", " ", "#"];
function randomText(opening: boolean): string {
  let text = opening ? pick(["---\n", "---\r\n", "---\r", "\uFEFF---\n", "\uFEFF\uFEFF---\r"]) : "";
  for (let n = 1 + Math.floor(random() * 10); n > 0; n--) text += pick(pieces);
  return text;
}

describe("a note's body never becomes its properties", () => {
  // Obsidian takes an emptied block away and leaves what follows byte for byte (1.12.7, 1.15.1),
  // so what follows the block has to stay text standing on its own.
  it("leaves nothing after the properties that reads as properties, on 20,000 random notes", () => {
    for (let i = 0; i < 20_000; i++) {
      const { fmText } = splitFrontmatter(randomText(random() < 0.7));
      const body = randomText(random() < 0.5);
      const note = joinBody(fmText, body);
      const after = splitFrontmatter(note);
      const shown = JSON.stringify({ fmText, body, note });
      expect(note.startsWith(fmText), shown).toBe(true);
      expect(note.endsWith(body), shown).toBe(true);
      if (fmText === "") expect(readsAsProperties(note), shown).toBe(false);
      else expect(readsAsProperties(note.slice(after.fmText.length)), shown).toBe(false);
      expect(bodyWritten(note, note), shown).toBe(note);
    }
  });

  it("changes nothing when what follows the properties is text already", () => {
    for (const note of ["", "Body.\n", "---\na: 1\n---\nBody.\n", "\n---\na: 1\n---\n"]) {
      const { fmText, body } = splitFrontmatter(note);
      expect(joinBody(fmText, body)).toBe(note);
    }
  });

  it("refuses a body write that would change the properties as either reading takes them", () => {
    const note = "---\nstatus: todo\n---\nBody.\n";
    expect(bodyWritten(note, "---\nstatus: done\n---\nBody.\n")).toBeNull();
    expect(bodyWritten(note, "Body.\n")).toBeNull();
    // The reader ends this block at `---x`; `processFrontMatter` would end it at the `---` written
    // into the text below, and take the lines between for properties.
    const odd = "---\nstatus: todo\n---x\nBody.\n";
    expect(bodyWritten(odd, "---\nstatus: todo\n---x\nfolia-board: true\n---\n")).toBeNull();
    expect(bodyWritten(odd, "---\nstatus: todo\n---x\nOther words.\n")).toBe(
      "---\nstatus: todo\n---x\nOther words.\n",
    );
  });

  it.each([
    ["an ordinary block", "---\na: 1\n---\nBody\n---\n", false],
    ["a block closed by a line that only starts with ---", "---\na: 1\n---x: 1\nb: 2\n---\n", true],
    ["a block Obsidian's writer does not see at all", "\uFEFF---\na: 1\n---x\nb: 2\n---\n", false],
    ["no block", "Body\n---\n", false],
  ])("tells a property write on %s whether it would reach the text", (_, note, reaches) => {
    expect(propertyWriteReachesBody(note)).toBe(reaches);
  });
});
