import { describe, expect, it } from "vitest";
import {
  bodyWritten,
  disagreements,
  joinBody,
  splitFrontmatter,
  unwritableMessage,
} from "../src/model/noteProperties";
import { FakeApp, TFile, decoded, obsidianReader } from "./obsidianFake";

// Whether Obsidian, reading `text` as a whole note from disk, finds properties at its top.
const readsAsProperties = (text: string) => obsidianReader(decoded(text)) !== null;

/** What Obsidian's property writer leaves of `text` when it sets one key, as the fake has it. */
async function afterPropertyWrite(text: string): Promise<string> {
  const app = new FakeApp();
  const file = app.vault.addFile("Note.md", text);
  await app.fileManager.processFrontMatter(file as TFile, (fm) => void (fm["added"] = 1));
  return app.vault.text("Note.md") ?? "";
}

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
  // so what follows the block has to stay text standing on its own, whatever is added under it.
  it("leaves nothing after the properties that reads as properties, on 20,000 random notes", () => {
    for (let i = 0; i < 20_000; i++) {
      const { fmText } = splitFrontmatter(randomText(random() < 0.7));
      const body = randomText(random() < 0.5);
      const note = joinBody(fmText, body);
      const after = splitFrontmatter(note);
      const rest = fmText === "" ? note : note.slice(after.fmText.length);
      const shown = JSON.stringify({ fmText, body, note });
      expect(note.startsWith(fmText), shown).toBe(true);
      expect(note.endsWith(body), shown).toBe(true);
      expect(readsAsProperties(rest), shown).toBe(false);
      // Nor once a person adds a dividing line below it.
      expect(readsAsProperties(`${rest}\n---\n`), shown).toBe(false);
      expect(joinBody(fmText, note.slice(fmText.length)), shown).toBe(note);
    }
  });

  it("changes nothing when what follows the properties is text already", () => {
    for (const note of ["", "Body.\n", "---\na: 1\n---\nBody.\n", "\n---\na: 1\n---\n"]) {
      const { fmText, body } = splitFrontmatter(note);
      expect(joinBody(fmText, body)).toBe(note);
    }
  });

  it.each([
    ["a block", "---\nfolia-board: true\n---\nText."],
    ["an opening line nothing closes", "---\nfolia-board: true\ncard-folder: Private"],
    ["an opening line on its own", "---"],
  ])("sets a body that opens with %s one blank line down, once", (_, body) => {
    expect(joinBody("", body)).toBe(`\n${body}`);
    expect(joinBody("---\na: 1\n---\n", body)).toBe(`---\na: 1\n---\n\n${body}`);
    expect(joinBody("", `\n${body}`)).toBe(`\n${body}`);
  });

  it("sets a body that opens with a byte-order mark and a block where the block cannot become properties", () => {
    const fmText = "---\nstatus: todo\n---\n";
    const joined = joinBody(fmText, "﻿---\nfolia-board: true\n---\n");
    expect(obsidianReader(decoded(joined.slice(fmText.length)))).toBeNull();
  });

  it("refuses a body write that would change the properties", () => {
    const note = "---\nstatus: todo\n---\nBody.\n";
    expect(bodyWritten(note, "---\nstatus: done\n---\nBody.\n")).toBeNull();
    expect(bodyWritten(note, "Body.\n")).toBeNull();
    expect(bodyWritten(note, "---\nstatus: todo\n---\nOther words.\n")).toBe(
      "---\nstatus: todo\n---\nOther words.\n",
    );
  });

  it("refuses a body write that would leave a note the readings disagree on", () => {
    const note = "---\nstatus: todo\n---\nBody.\n";
    expect(bodyWritten(note, "---\nstatus: todo\n---\nOne\rTwo\n")).toBeNull();
    expect(bodyWritten("Body.\n", "\uFEFFBody.\n")).toBeNull();
  });
});

describe("the notes Obsidian's reader, its property writer and Folia's parser disagree on", () => {
  it.each([
    ["an ordinary note", "---\na: 1\n---\nBody.\n"],
    ["a Windows note", "---\r\na: 1\r\n---\r\nBody.\r\n"],
    ["a note of mixed line endings", "---\r\na: 1\n---\r\nBody.\n"],
    ["a note with no properties", "Body.\n---\nMore.\n"],
    ["an empty note", ""],
    ["an empty block", "---\n---\nBody.\n"],
    ["a block that ends the file", "---\na: 1\n---"],
    ["an opening line nothing closes", "---\na: 1\nBody.\n"],
    ["an opening line with a space after it", "--- \na: 1\n---\nBody.\n"],
  ])("finds none in %s", (_, note) => {
    expect(disagreements(note)).toEqual([]);
  });

  it.each([
    ["a byte-order mark before the properties", "\uFEFF---\na: 1\n---\nBody.\n", ["mark"]],
    ["a byte-order mark before plain text", "\uFEFFBody.\n", ["mark"]],
    ["three byte-order marks", "\uFEFF\uFEFF\uFEFF---\na: 1\n---\n", ["mark"]],
    ["lone carriage returns throughout", "---\ra: 1\r---\rBody.\r", ["line-endings"]],
    ["a lone carriage return in the body", "---\na: 1\n---\nOne\rTwo\n", ["line-endings"]],
    ["a space after the closing line", "---\na: 1\n--- \nBody.\n", ["closing-line"]],
    ["a tab after the closing line", "---\na: 1\n---\t\nBody.\n", ["closing-line"]],
    ["a fourth dash on the closing line", "---\na: 1\n----\nBody.\n", ["closing-line"]],
    ["a closing line that runs on", "---\na: 1\n---x: 1\nb: 2\n---\n", ["closing-line"]],
    ["a Windows note with a space after it", "---\r\na: 1\r\n--- \r\nBody.\r\n", ["closing-line"]],
    [
      "a mark and a space after the closing line",
      "\uFEFF---\na: 1\n--- \n",
      ["mark", "closing-line"],
    ],
  ] as const)("names %s", (_, note, found) => {
    expect(disagreements(note)).toEqual(found);
  });

  // The reason the rule exists, checked against the fake of Obsidian's own property writer: on a
  // note with none of the three, a property write leaves every property the note showed in place.
  it("agrees with what a property write does, on 20,000 random notes", async () => {
    for (let i = 0; i < 20_000; i++) {
      const note = randomText(random() < 0.8);
      if (disagreements(note).length > 0) continue;
      const before = obsidianReader(decoded(note))?.yaml ?? "";
      let written: string;
      try {
        written = await afterPropertyWrite(note);
      } catch {
        continue; // YAML neither Obsidian nor the fake can parse is not written at all.
      }
      const after = obsidianReader(decoded(written))?.yaml ?? "";
      const shown = JSON.stringify({ note, written });
      for (const line of before.split("\n").filter((l) => /^[a-z-]+: /.test(l)))
        expect(after.split("\n"), shown).toContain(line);
      expect(after, shown).toContain("added: 1");
    }
  });

  it.each([
    ["\uFEFF---\na: 1\n---\nBody.\n"],
    ["---\ra: 1\r---\rBody.\r"],
    ["---\na: 1\n--- \nBody.\n"],
  ])("is what keeps a property write from burying the properties of %j", async (note) => {
    expect(disagreements(note)).not.toEqual([]);
    const written = await afterPropertyWrite(note);
    expect(obsidianReader(decoded(written))?.yaml).toBe("added: 1");
  });

  it("says what to do about each in words for someone in the normal editing view", () => {
    const message = unwritableMessage("Cards/Plan.md", ["closing-line", "mark", "line-endings"]);
    expect(message).toMatch(/^Cards\/Plan\.md was left as it was/);
    expect(message).toMatch(/Source mode/);
    expect(message).toMatch(/after the `---`, often spaces/);
    expect(message).toMatch(/text-encoding mark/);
    expect(message).toMatch(/old-style line endings/);
    expect(unwritableMessage("A.md", ["mark"])).not.toMatch(/Source mode|line endings/);
    // A file with two marks loses one for each time the note is opened and saved.
    expect(unwritableMessage("A.md", ["mark"])).toMatch(
      /comes back afterwards, close the note, open it again and repeat\. Then try again\.$/,
    );
    expect(unwritableMessage("A.md", ["line-endings"])).not.toMatch(/comes back/);
  });
});
