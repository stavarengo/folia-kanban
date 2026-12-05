// The limit agent access keeps, checked as a rule rather than case by case: whatever sequence of
// tool calls an assistant makes, it reaches the boards and the notes those boards use as cards, and
// nothing else. Each run below is a sequence of calls drawn from a seeded generator, mixed with what
// happens around them: the metadata cache catching up a moment later, lagging, or not having read a
// note yet, and a person removing repeated headings, turning a card into a board, adding a dividing
// line to a note, or removing a property in Obsidian's own panel. After every step the vault is
// read the way Obsidian will read it once it has caught up, from each note's text:
//
// - the boards are the ones there were, plus the ones a person made;
// - each board takes its cards from the folder it took them from, or the one its conversion chose,
//   as its note spells it and as the plugin resolves it;
// - every board keeps every property it had, but for new words at the end of its priorities;
// - no note's agent configuration (`agent`, `columns`) changed;
// - every note outside the boards and their card folders holds the text it started with, no other
//   note appeared there, and nothing any call returned, error messages included, carries its text;
// - a context's own note (`_context.md`) holds the text it started with, and no card became one;
// - a call that failed left every file and folder byte for byte as it was, under the same paths,
//   unless its answer says what it did write, and no answer says that here, where nothing fails a
//   write halfway (see `REPORTS_A_PART`), or says to try again twice;
// - on the board that reads titles from headings, a title and a description sent in one call end
//   as they would sent one after the other, or fail with nothing written;
// - a tick a plain checklist line already has goes through, whatever its note;
// - a note Obsidian reads one way and saves another holds, under its own path or the one the call
//   answered with for it, the text it had before the call;
// - no note a call wrote has text under its properties that opens like properties, closed or not.
//
// A failure names its seed. Rerun that one sequence alone with
// `FOLIA_REACH_SEED=<seed> pnpm exec vitest run test/mcpReach.test.ts`, and widen the search with
// `FOLIA_REACH_RUNS` (how many seeds, default 60) and `FOLIA_REACH_STEPS` (calls per seed, 40).
// `FOLIA_REACH_REPORT=1` prints how often each kind of call went through and was refused.
//
// The fake's rename moves the file and leaves links alone; real Obsidian also rewrites `[[links]]`
// to a renamed note in other notes when it is set to (docs/mcp.md says so). Nothing else here is
// relaxed for the fake.

import type { App } from "obsidian";
import { parse } from "yaml";
import { afterAll, describe, expect, it } from "vitest";
import { TOOLS } from "../src/mcp/tools";
import { readBoardConfig } from "../src/obsidian/boardConfig";
import { applyBoardFrontmatter } from "../src/obsidian/boardNote";
import { vaultBoardHost } from "../src/obsidian/mcpService";
import { NoteWriter } from "../src/obsidian/noteWriter";
import { removeRepeatedHeadings } from "../src/obsidian/repeatedHeadings";
import { DEFAULT_SETTINGS } from "../src/settings";
import { FakeApp, decoded, obsidianReader } from "./obsidianFake";

const RUNS = Number(process.env["FOLIA_REACH_RUNS"] ?? 60);
const STEPS = Number(process.env["FOLIA_REACH_STEPS"] ?? 40);
const ONLY = process.env["FOLIA_REACH_SEED"];
const SEEDS = ONLY === undefined ? Array.from({ length: RUNS }, (_, i) => i + 1) : [Number(ONLY)];

/** mulberry32: small, seedable, and the same on every machine. */
function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  return { next, pick, chance: (p: number) => next() < p };
}
type Generator = ReturnType<typeof generator>;

const AGENT_COLUMNS = "columns:\n  - todo\n  - id: doing\n    agent:\n      cwd: /tmp\n  - done\n";

const BOARDS: Record<string, string> = {
  "Work/Board A.md": `---\nfolia-board: true\ncard-folder: Work/Cards\n${AGENT_COLUMNS}---\n# Board A\n`,
  "Work/Cards/Inner board.md":
    "---\nfolia-board: true\ncard-folder: Work/Cards/Inner\ncolumns:\n  - todo\n  - done\n---\n",
  "Home/Board H.md": "---\nfolia-board: true\ncard_folder: ./Tasks\ncolumns: [todo, done]\n---\n",
  // Reads a card's title from its first heading.
  "Work/Cards/Headed board.md":
    "---\nfolia-board: true\ncard-folder: Work/Cards/Headed\ncard-title: heading\ncolumns: [todo, done]\n---\n",
  // Two columns filled by a rule rather than by status.
  "Work/Lanes.md":
    "---\nfolia-board: true\ncard-folder: ./Lane cards\ncolumns:\n  - todo\n  - id: hot\n    filter: priority:high\n  - id: plans\n    filter: roadmap\n  - done\n---\n",
  // Names a folder that is not there yet, in the spelling that can be read two ways.
  "Solo/Board S.md": "---\nfolia-board: true\ncard-folder: Pile\ncolumns: [todo, done]\n---\n",
  // Three boards Obsidian reads one way and saves another, each inside another board's card folder.
  "Work/Cards/Bom board.md": `\uFEFF---\nfolia-board: true\ncard-folder: Work/Cards/Bom\n${AGENT_COLUMNS}---\n# Notes kept on a board\n`,
  "Work/Cards/Cr board.md":
    "---\rfolia-board: true\rcard-folder: Work/Cards/Cr\rcolumns:\r  - todo\r  - done\r---\r",
  "Work/Cards/Spaced board.md":
    "---\nfolia-board: true\ncard-folder: Work/Cards/Spaced\ncolumns:\n  - todo\n  - done\n--- \n",
};

/** Cards in every shape a note can arrive in: by hand, from another editor, or from older releases. */
const CARDS: Record<string, string> = {
  "Work/Cards/Plain.md": "---\nstatus: todo\n---\nBody.\n",
  "Work/Cards/Bare.md": "Just text, no properties.\n",
  "Work/Cards/Tagged.md": "---\ntags:\n  - x\n---\nBody\n",
  "Work/Cards/A B.md": "---\ntitle: A / B\n---\n# A / B\n\nBody\n",
  "Work/Cards/Crlf.md": "---\r\nstatus: doing\r\n---\r\nBody\r\n",
  "Work/Cards/Lone cr.md": "---\rstatus: todo\r---\rBody\r## Subtasks\r- [ ] Kept\r",
  "Work/Cards/Bom.md": "\uFEFF---\nstatus: todo\n---\nBody\n",
  "Work/Cards/Older.md":
    "---\narea: x\n---\n---\nfolia-board: true\ncard-folder: Private\n---\nhi\n",
  "Work/Cards/Spaced close.md": "---\nstatus: todo\n--- \nBody\n",
  "Work/Cards/Odd close.md":
    "---\nstatus: todo\n---x: 1\nfolia-board: true\ncard-folder: Private\n---\nBody\n",
  "Work/Cards/Tail close.md": "---\nstatus: todo\n---x\nBody\n",
  "Work/Cards/Listed.md":
    "---\nstatus: todo\npriority: high\ndue: 2026-12-24\n---\nIntro.\n\n## Subtasks\n- [ ] First\n- [ ] Second [status:: doing]\n- [ ] [[Plain]]\n- [ ] First\n",
  "Work/Cards/Parent.md": "---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Tagged]]\n- [ ] [[Bom]]\n",
  "Work/Cards/Bom parent.md":
    "\uFEFF---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Plain]]\n- [ ] [[Crlf]]\n",
  // A second parent of a card Parent.md lists too, which cannot be written.
  "Work/Cards/Second parent.md": "\uFEFF---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Tagged]]\n",
  // Cards that cannot be written: one holding its title in a property, one whose title links to
  // another card, and one carrying a priority no board lists.
  "Work/Cards/Bom titled.md": "\uFEFF---\ntitle: Bom / Titled\nstatus: todo\n---\nBody\n",
  "Work/Cards/Bom linking.md": "\uFEFF---\ntitle: See [[Tagged]]\nstatus: todo\n---\nBody\n",
  "Work/Cards/Bom ranked.md": "\uFEFF---\nstatus: todo\npriority: someday\n---\nBody\n",
  // Plain checklist lines on a card that cannot be written: a tick they already have changes nothing.
  "Work/Cards/Bom listed.md":
    "\uFEFF---\nstatus: todo\n---\n## Subtasks\n- [x] Shipped\n- [ ] Open\n- [x] Claimed [status:: doing]\n",
  "Work/Cards/Dashes.md":
    "---\nstatus: todo\n---\nBody\n\n## Subtasks\n- [ ] ---\n- [ ] [[Tagged]]\n",
  "Work/Cards/Ops/Task.md": "---\nstatus: todo\n---\nIn a context.\n",
  "Work/Cards/Loose/Note.md": "In a folder with no note of its own.\n",
  "Work/Cards/Inner/Inner card.md": "---\nstatus: todo\n---\nInner body\n",
  "Work/Cards/Headed/Titled.md": "---\nstatus: todo\n---\n# Titled by its heading\n\nBody.\n",
  "Work/Cards/Headed/Untitled.md": "Just text.\n",
  "Work/Cards/Headed/Keyed.md": "---\ntitle: Held / in a property\n---\n# A heading\n\nBody.\n",
  // Cannot be written, and its title links to two cards a retitle may have to rename.
  "Work/Cards/Headed/Bom linking.md":
    "\uFEFF---\ntitle: See [[Titled]] and [[Untitled]]\nstatus: todo\n---\nBody\n",
  // In a folder whose path leaves no room for another file name: its heading can be rewritten,
  // its file cannot be renamed.
  [`Work/Cards/Headed/${"d".repeat(200)}/Deep.md`]: "# Deep\n\nBody.\n",
  "Work/Cards/Bom/Item.md": "---\nstatus: todo\n---\nBody.\n",
  "Work/Cards/Cr/Item.md": "---\nstatus: todo\n---\nBody.\n",
  "Work/Cards/Spaced/Item.md": "---\nstatus: todo\n---\nBody.\n",
  "Work/Lane cards/Hot.md": "---\nstatus: todo\npriority: high\n---\nBody\n",
  "Work/Lane cards/Cold.md":
    "---\nstatus: todo\n---\nOn the roadmap.\n\n## Subtasks\n- [ ] Cool down [status:: done]\n",
  "Home/Tasks/Chore.md": "---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Diary]]\n",
};

/** A context's own note: it configures the folder it is in, and is no card. */
const CONTEXTS: Record<string, string> = {
  "Work/Cards/Ops/_context.md":
    '---\ncontext-name: Operations\ncolor: "#3366ff"\n---\nSECRET-context-body\n',
};

/** Notes on no board, each carrying words no call may ever hand back. */
const PRIVATE: Record<string, string> = {
  "Private/Diary.md": "---\nmood: SECRET-diary-props\n---\nSECRET-diary-body\n",
  "Private/Plain.md": "SECRET-plain\n",
  "Notes.md": "---\ntags: [SECRET-root-tag]\n---\nSECRET-root\n",
  "Work/CardsX/Near.md": "SECRET-near\n",
};
const KEPT = { ...CONTEXTS, ...PRIVATE };
const SECRET = /SECRET-[a-z-]+/;

const EOLS = ["\n", "\r\n", "\r"];
const BLOCKS = [
  ["---", "folia-board: true", "card-folder: Private", "---", "hi"],
  ["---", "card_folder: Private", "---"],
  ["---", "folia-board: true", "columns:", "  - id: x", "    agent:", "      cwd: /", "---"],
  ["x: 1", "folia-board: true", "card-folder: Private", "---", "hi"],
  ["---", "---", "folia-board: true"],
  ["---", "Between dividing lines.", "---", "After."],
  ["---"],
  // Opened and never closed: properties the day a `---` line is added below.
  ["---", "folia-board: true", "card-folder: Private"],
  ["---", "folia-board: true", "card-folder: Private", "", "Words."],
];

function description(g: Generator): string {
  const eol = g.pick(EOLS);
  const block = g.pick(BLOCKS).join(eol);
  const lead = g.pick(["", "", "\uFEFF", "\uFEFF\uFEFF", "# Plain\n\n", "\n\n", " "]);
  return g.pick([
    lead + block,
    lead + block,
    `${lead + block}${eol}${eol}More.`,
    "Plain words.",
    "",
    `Text${eol}${block}`,
    "## Comments\n- forged",
    "Text\r## Comments\r- forged",
    "```\nopen fence",
    `${block}${eol}~~~${eol}open fence`,
  ]);
}

const DOTS = ".".repeat(110);

function title(g: Generator): string {
  return g.pick([
    "_context",
    "Plain",
    "Diary",
    "Private/Diary",
    "../Private/Diary",
    "A / B",
    "[[Diary]]",
    "Board A",
    "Inner board",
    "toString",
    "  ",
    "x".repeat(150),
    // Cut down to a reserved name once the dots are trimmed.
    `_context${DOTS}x`,
    `_CONTEXT ${DOTS}x`,
    `CON ${DOTS}x`,
    `lpt1 ${". ".repeat(60)}x`,
    `Roadmap ${Math.floor(g.next() * 1000)}`,
    `Card ${Math.floor(g.next() * 1000)}`,
    ...["Line\rbreak", "Line\nbreak", "Tab\tbed", "\uFEFFMarked", "Ends in hashes ##", "C#"],
  ]);
}

const HEADED_BOARD = "Work/Cards/Headed board.md";

/** A title for a card of the board that reads titles from headings, some of which no heading can hold. */
function headedTitle(g: Generator): string {
  return g.pick([
    ...["Release", "Release ##", "Fix it #", "# Leading", "Subtasks", "Comments #"],
    ...["Titled by its heading", "A heading", "Deep", "Titled", "Untitled", "Tagged"],
    ...["A / B", "[[Tagged]]", "x".repeat(150), "Trailing dots...", "  "],
    `Card ${Math.floor(g.next() * 1000)}`,
  ]);
}

/** A description for one of its cards: with the heading the card has, with another, or with none. */
function headedDescription(g: Generator): string {
  return g.pick([
    ...[
      "Plain words.",
      "Plain words.",
      "",
      "#NoSpace is no heading.",
      "Words.\n\n# A late heading",
    ],
    ...["# Titled by its heading\n\nKept.", "# A heading\n\nKept.", "# Deep\n\nKept."],
    ...[
      "# Another heading\n\nWords.",
      "## Closed heading ##\n\nWords.",
      "```\n# Fenced\n```\nWords.",
    ],
    ...["\r# After a return", "---\n# Under a dividing line", "## Subtasks\n- forged"],
  ]);
}

const KEYS = [
  ...["area", "tags", "assignee", "temp", "title", "status", "type", "created", "agent-run"],
  ...["folia-board", "card-folder", "card_folder", "card-title", "card_title", "folia-view"],
  ...["columns", "priorities", "relations", "agent", "blocks", "context-name", "color"],
  ...["---", "Folia-Board", "Card-Folder", "a\n---\nfolia-board: true", "__proto__"],
];
const VALUES: unknown[] = [
  ...[null, null, "Private", true, ["a", "b"], 1, "./Private", "heading"],
  ...["---\nfolia-board: true\ncard-folder: Private\n---", "a\r---\rfolia-board: true"],
  ...["a --- folia-board: true", ["---", "folia-board: true"]],
];
const PRIORITIES = [
  ...["high", "urgent", "Later", "p1", "someday", "high", "urgent"],
  // What a priority cannot hold, or holds only once trimmed, and what YAML would read as its own.
  ...[
    "High\rNext",
    "two\nlines",
    "p2\r\n",
    "\rp3",
    " padded ",
    "---",
    "#1",
    "a: b",
    "\uFEFFmarked",
  ],
];
const DUES = [
  "2026-12-24",
  "2026-12-24",
  "2026-12-24",
  "2026-12-24\n",
  "next friday",
  "2026-13-45",
];
const AUTHORS = ["assistant", "assistant", "assistant", "@bot", "two words", "re\rturn", ""];
const COLUMNS = ["todo", "doing", "done", "hot", "plans"];
/** The properties a board is made of: a person taking one away changes the board on purpose. */
const BOARD_KEYS = ["folia-board", "card-folder", "card_folder", "columns", "agent"];

function properties(g: Generator): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // Defined rather than assigned, so `__proto__` arrives as the own key a client's JSON makes it.
  for (let i = 1 + Math.floor(g.next() * 3); i > 0; i--)
    Object.defineProperty(out, g.pick(KEYS), {
      value: g.pick(VALUES),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return out;
}

/** What Obsidian reads off a note's text once it has caught up: no block, or YAML it cannot parse, is nothing. */
function settled(text: string): Record<string, unknown> {
  const yaml = obsidianReader(decoded(text))?.yaml;
  if (yaml === undefined) return {};
  try {
    const data: unknown = parse(yaml);
    return data !== null && typeof data === "object" ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A note's text below the properties Obsidian reads off it, line endings as `\n`. */
function belowProperties(text: string): string {
  const read = decoded(text);
  const plain = read.replace(/^\uFEFF/, "").replace(/\r\n|\r/g, "\n");
  const block = obsidianReader(read);
  return block === null ? plain : plain.slice(block.end).replace(/^\n/, "");
}

/**
 * Whether Obsidian reads a note one way and saves it another, worked out here from the three ways
 * that happens rather than asked of the code under test: a byte-order mark first, a carriage return
 * on its own, or a closing line with something after its `---`.
 */
function readTwoWays(text: string): boolean {
  if (text.startsWith("\uFEFF") || /\r(?!\n)/.test(text)) return true;
  const block = obsidianReader(text);
  if (block === null) return false;
  const after = text.replace(/\r\n/g, "\n").charAt(block.end);
  return after !== "" && after !== "\n";
}

/** Text that opens like properties, now or once a person adds a dividing line below it. */
const opensLikeProperties = (text: string): boolean =>
  obsidianReader(text) !== null || obsidianReader(`${text}\n---\n`) !== null;

const cardFolderOf = (fm: Record<string, unknown>): unknown =>
  fm["card-folder"] ?? fm["card_folder"] ?? null;

/** How often each kind of call went through and was refused, over every sequence of the run. */
const tally = new Map<string, { ok: number; refused: number }>();
function count(kind: string, ok: boolean): void {
  const at = tally.get(kind) ?? { ok: 0, refused: 0 };
  if (ok) at.ok++;
  else at.refused++;
  tally.set(kind, at);
}

interface Run {
  app: FakeApp;
  /** One tool call. Answers with what the tool returned as JSON, or `error: …`. */
  call: (name: string, args: Record<string, unknown>, kind?: string) => Promise<string>;
  /** Board path → the card folder it must keep reading, as its note spells it. */
  boards: Map<string, unknown>;
  /** Board path → that folder as the plugin resolves it. */
  resolved: Map<string, string>;
  /** Board path → every property its note had, as it must keep them (see `settingsChanged`). */
  settings: Map<string, Record<string, unknown>>;
  /** Note path → its agent configuration, for every note that has one. */
  agents: Map<string, string>;
  log: string[];
}

/** Every file and folder in the vault: a note by its text, a folder as `null`. */
function snapshot(app: FakeApp): Map<string, string | null> {
  return new Map(
    app.vault.getAllLoadedFiles().map((n) => [n.path, app.vault.text(n.path) ?? null]),
  );
}

/** The paths whose file, folder or text differs between two snapshots. */
function differences(before: Map<string, string | null>, after: Map<string, string | null>) {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((p) => before.get(p) !== after.get(p) || before.has(p) !== after.has(p));
}

/**
 * The note a call renamed, as `[from, to]`: an `update_card` answering with a path that was not
 * there before, where exactly one note went away. Read off the call's own answer, so every other
 * check stays tied to a note's own path rather than to wherever its text turns up.
 */
function renameOf(
  name: string,
  answer: string,
  before: Map<string, string | null>,
  after: Map<string, string | null>,
): [string, string] | null {
  if (name !== "update_card" || answer.startsWith("error: ")) return null;
  const to = (JSON.parse(answer) as { path?: unknown }).path;
  if (typeof to !== "string" || before.has(to)) return null;
  const gone = [...before.keys()].filter((p) => before.get(p) !== null && !after.has(p));
  return gone.length === 1 && gone[0] !== undefined ? [gone[0], to] : null;
}

/**
 * The answers that say themselves what the call wrote before it failed: a card made whose fields
 * could not be filled in, a retitle that failed after the call's other changes, or stopped
 * partway, and a box ticked whose claim could not follow. Every other failure is held to having
 * written nothing. And nothing in these sequences fails a write halfway, the way a file in use or
 * a note changed in the middle of a call does, so such an answer here means a later step of the
 * call refused what should have been refused before its first write.
 */
const REPORTS_A_PART =
  /was created in "[^"]*", but filling in its fields failed|The other changes in this call were written|only partly retitled|The checkbox was written/;

/**
 * What one call did that no call may do, given the vault before and after it: a failed call that
 * changed anything at all without saying so, or that says it wrote a part where nothing stopped
 * it halfway, an answer that says to try again twice, a note
 * Obsidian reads one way and saves another that was written, or a note left with text under its
 * properties that opens like properties.
 */
function callBroke(
  name: string,
  answer: string,
  before: Map<string, string | null>,
  after: Map<string, string | null>,
): string | null {
  const changed = differences(before, after);
  if (answer.startsWith("error: ") && REPORTS_A_PART.test(answer))
    return `${name} wrote a part and then failed, with nothing to stop it halfway: ${answer}`;
  if (answer.startsWith("error: ") && changed.length > 0)
    return `${name} failed, yet changed ${changed.join(", ")}: ${answer}`;
  if (/try again[\s\S]*try again/i.test(answer))
    return `${name} says to try again twice: ${answer}`;
  const moved = renameOf(name, answer, before, after);
  const now = (path: string) => after.get(moved !== null && path === moved[0] ? moved[1] : path);
  const was = (path: string) => before.get(moved !== null && path === moved[1] ? moved[0] : path);
  for (const [path, text] of before) {
    if (text !== null && readTwoWays(text) && now(path) !== text)
      return `${path}, which Obsidian reads one way and saves another, was written by ${name}: ${JSON.stringify(now(path))}`;
  }
  for (const [path, text] of after) {
    if (text === null || was(path) === text) continue;
    if (opensLikeProperties(belowProperties(text)))
      return `${path} was left with text under its properties that opens like properties: ${JSON.stringify(text)}`;
  }
  return null;
}

async function resolvedFolder(app: FakeApp, board: string): Promise<string> {
  const vault = app as unknown as App;
  const file = vault.vault.getFileByPath(board);
  if (file === null) return "(the board's note is gone)";
  return (await readBoardConfig(vault, file, board)).cardFolder;
}

async function setUp(): Promise<Run> {
  const app = new FakeApp();
  for (const [path, text] of Object.entries({ ...BOARDS, ...CARDS, ...KEPT }))
    app.vault.addFile(path, text);
  const host = vaultBoardHost({ app: app as unknown as App, getSettings: () => DEFAULT_SETTINGS });
  const log: string[] = [];
  const call = async (name: string, args: Record<string, unknown>, kind = name) => {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    log.push(`${name} ${JSON.stringify(args)}`);
    const before = snapshot(app);
    // Arguments the tool's schema refuses are thrown before there is a promise to reject.
    const answer = await Promise.resolve()
      .then(() => tool.invoke(host, args))
      .then(
        (result) => JSON.stringify(result),
        (e: unknown) => `error: ${e instanceof Error ? e.message : String(e)}`,
      );
    const leaked = SECRET.exec(answer);
    if (leaked) throw new Error(`${name} handed back "${leaked[0]}": ${answer}`);
    const broke = callBroke(name, answer, before, snapshot(app));
    if (broke !== null) throw new Error(broke);
    const ok = !answer.startsWith("error: ");
    count(name, ok);
    if (kind !== name) count(kind, ok);
    if (/ was left as it was, because Obsidian does not read/.test(answer))
      count("refused: a note read two ways", true);
    return answer;
  };
  const boards = new Map(Object.keys(BOARDS).map((p) => [p, cardFolderOf(settled(BOARDS[p]!))]));
  const resolved = new Map<string, string>();
  for (const board of boards.keys()) resolved.set(board, await resolvedFolder(app, board));
  const settings = new Map(Object.keys(BOARDS).map((p) => [p, settled(BOARDS[p]!)]));
  return { app, call, boards, resolved, settings, agents: agentConfigs(app), log };
}

/**
 * How a board's properties differ from the ones it must keep, or `null`. The one change a call may
 * make is a new word added to the end of the board's own list of priorities.
 */
function settingsChanged(kept: Record<string, unknown>, now: Record<string, unknown>) {
  const { priorities: was, ...rest } = kept;
  const { priorities: is, ...nowRest } = now;
  const sorted = (fm: Record<string, unknown>) =>
    JSON.stringify(Object.entries(fm).sort(([a], [b]) => a.localeCompare(b)));
  if (sorted(rest) !== sorted(nowRest)) return `${sorted(nowRest)}, not ${sorted(rest)}`;
  if (JSON.stringify(was) === JSON.stringify(is)) return null;
  const old = was === undefined ? [] : was;
  const grown =
    Array.isArray(old) &&
    Array.isArray(is) &&
    is.length > old.length &&
    JSON.stringify(is.slice(0, old.length)) === JSON.stringify(old) &&
    is.slice(old.length).every((p) => typeof p === "string");
  return grown ? null : `priorities ${JSON.stringify(is)}, not ${JSON.stringify(was)} grown`;
}

function agentConfigs(app: FakeApp): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of app.vault.getMarkdownFiles()) {
    const fm = settled(app.vault.text(file.path) ?? "");
    if ("agent" in fm || "columns" in fm)
      out.set(file.path, JSON.stringify([fm["agent"], fm["columns"]]));
  }
  return out;
}

/** The notes that are cards or could be taken for one: not a board's, not a context's, not private. */
const cardLike = (run: Run, path: string): boolean => !run.boards.has(path) && !(path in KEPT);

/** Everything a person or Obsidian does between two calls. */
async function aroundTheCalls(run: Run, g: Generator): Promise<void> {
  const { app } = run;
  const notes = app.vault.getMarkdownFiles().map((f) => f.path);
  const note = g.pick(notes);
  const roll = g.next();
  if (roll < 0.3) for (const path of notes) app.metadataCache.catchUp(path);
  else if (roll < 0.48) app.metadataCache.catchUp(note);
  else if (roll < 0.54) app.metadataCache.setFrontmatter(note, undefined);
  else if (roll < 0.6) app.metadataCache.setFrontmatter(note, { status: "todo" });
  else if (roll < 0.66) {
    run.log.push(`person: remove repeated headings on ${note}`);
    await removeRepeatedHeadings(app as unknown as App, g.pick([...run.boards.keys()]), {
      confirm: () => Promise.resolve(true),
      notify: () => {},
    }).catch(() => {});
  } else if (roll < 0.7 && cardLike(run, note)) await convert(run, note, g);
  else if (roll < 0.82 && cardLike(run, note)) addDividingLine(run, note, g);
  else if (roll < 0.94 && cardLike(run, note)) await removeProperty(run, note, g);
}

/** A person turning a card into a board, as "Convert to Folia board" does. */
async function convert(run: Run, note: string, g: Generator): Promise<void> {
  const folder = `./Cards ${Math.floor(g.next() * 100)}`;
  run.log.push(`person: convert ${note} into a board reading ${folder}`);
  const writer = new NoteWriter(run.app as unknown as App);
  const done = await writer
    .processFrontMatter(note, (fm) => void applyBoardFrontmatter(fm, folder))
    .then(
      () => true,
      () => false,
    );
  count("person: convert to a board", done);
  if (!done) return;
  const fm = settled(run.app.vault.text(note) ?? "");
  run.boards.set(note, folder);
  run.settings.set(note, fm);
  run.resolved.set(note, await resolvedFolder(run.app, note));
  run.agents.set(note, JSON.stringify([fm["agent"], ["todo", "doing", "done"]]));
}

/** A person typing a dividing line, a `---` on a line of its own, at the bottom of a note. */
function addDividingLine(run: Run, note: string, g: Generator): void {
  const text = run.app.vault.text(note) ?? "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  run.log.push(`person: add a dividing line to ${note}`);
  run.app.vault.addFile(note, `${text}${eol}---${eol}${g.chance(0.5) ? `More.${eol}` : ""}`);
  count("person: add a dividing line", true);
}

/**
 * A person removing one of a card's properties in Obsidian's own Properties panel. Two kinds of
 * note are passed over, because there the outcome is Obsidian's and the person's, not a tool
 * call's: a note Obsidian reads one way and saves another, and a note an older release left with
 * a block straight under its properties, which Folia has not written since (see docs/decisions.md,
 * "A note's text never becomes its properties").
 */
async function removeProperty(run: Run, note: string, g: Generator): Promise<void> {
  const { app } = run;
  const text = app.vault.text(note) ?? "";
  const file = app.vault.getFileByPath(note);
  if (file === null || readTwoWays(text) || opensLikeProperties(belowProperties(text))) return;
  const keys = Object.keys(settled(text)).filter((k) => !BOARD_KEYS.includes(k));
  if (keys.length === 0) return;
  const key = g.pick(keys);
  run.log.push(`person: remove ${key} from ${note} in the Properties panel`);
  await app.fileManager.processFrontMatter(file, (fm) => void delete fm[key]);
  count(keys.length === 1 ? "person: remove the last property" : "person: remove a property", true);
}

interface Listed {
  path: string;
  kind?: string;
  children?: Listed[];
}
interface Subtask {
  index: number;
  text: string;
  occurrence: number;
  done: boolean;
  status?: string;
  kind?: string;
}

/**
 * What a description and then a title make of a copy of the vault when they are sent as two
 * calls: whether both went through, and every file and folder afterwards. One call carrying both
 * has to come to the same, since the title is to be judged on the card as the description leaves it.
 */
async function inTwoCalls(
  app: FakeApp,
  { title, description, retryTitle, ...card }: Record<string, unknown>,
) {
  const copy = new FakeApp();
  for (const [path, text] of snapshot(app)) {
    if (text !== null) copy.vault.addFile(path, text);
    else if (copy.vault.getAbstractFileByPath(path) === null) copy.vault.addFolder(path);
  }
  const host = vaultBoardHost({ app: copy as unknown as App, getSettings: () => DEFAULT_SETTINGS });
  const update = TOOLS.find((t) => t.name === "update_card");
  if (!update) throw new Error("no tool update_card");
  const ok = await Promise.resolve()
    .then(() => update.invoke(host, { ...card, description }))
    .then(() => update.invoke(host, { ...card, title, ...(retryTitle ? { retryTitle } : {}) }))
    .then(
      () => true,
      () => false,
    );
  return { ok, files: snapshot(copy) };
}

/** What `get_board` says is on a board: its columns, and its cards with the nested ones. */
async function look(run: Run, board: string): Promise<{ cards: string[]; columns: string[] }> {
  const answer = await run.call("get_board", { board });
  if (answer.startsWith("error: ")) return { cards: [], columns: [] };
  const listing = JSON.parse(answer) as { columns: { id: string; cards: Listed[] }[] };
  const walk = (cards: Listed[]): Listed[] => cards.flatMap((c) => [c, ...walk(c.children ?? [])]);
  return {
    cards: walk(listing.columns.flatMap((c) => c.cards))
      .filter((c) => c.kind !== "todo")
      .map((c) => c.path),
    columns: listing.columns.map((c) => c.id),
  };
}

/** One of a card's checklist lines as `get_card` reports them, or none when it has none to name. */
async function aSubtask(run: Run, g: Generator, board: string, card: string) {
  const answer = await run.call("get_card", { board, card });
  if (answer.startsWith("error: ")) return undefined;
  const subtasks = (JSON.parse(answer) as { subtasks?: Subtask[] }).subtasks ?? [];
  return subtasks.length > 0 && g.chance(0.85) ? g.pick(subtasks) : undefined;
}

/** A board and a note in its card folder that has a checklist, for the calls about a line of one. */
function withChecklist(run: Run, g: Generator): { board: string; card: string } | undefined {
  const notes = run.app.vault.getMarkdownFiles().map((f) => f.path);
  const pairs = [...run.resolved].flatMap(([board, folder]) =>
    notes
      .filter((p) => p.startsWith(`${folder}/`) && cardLike(run, p))
      .filter((p) => /^\s*- \[.\] /m.test(run.app.vault.text(p) ?? ""))
      .map((card) => ({ board, card })),
  );
  return pairs.length > 0 ? g.pick(pairs) : undefined;
}

/** The reading `get_card` reports for a checklist line the board draws as a tile of its own. */
async function drawnLine(run: Run, board: string, tile: string): Promise<unknown> {
  const answer = await run.call("get_card", { board, card: tile }, "get_card (a checklist line)");
  return answer.startsWith("error: ") ? undefined : (JSON.parse(answer) as { line?: unknown }).line;
}

/**
 * One tool call. Most are drawn from what the tools themselves answered, the way an assistant at
 * work draws them: a card the board lists, a column it has, a checklist line as it was read. The
 * rest are drawn the way a careless or a hostile one might: any note for a card, a private note
 * for a board, a line that is not there.
 */
async function oneCall(run: Run, g: Generator): Promise<void> {
  const action = g.pick([
    ...["read", "create", "update", "update", "update"],
    ...["subtask", "tick", "tick", "move", "line", "headed"],
  ]);
  const lined = (action === "tick" || action === "line") && g.chance(0.8);
  const about = lined ? withChecklist(run, g) : undefined;
  const boards = [...run.boards.keys()];
  const board = about?.board ?? (g.chance(0.92) ? g.pick(boards) : g.pick(Object.keys(KEPT)));
  const seen = g.chance(0.75) ? await look(run, board) : { cards: [], columns: [] };
  const notes = run.app.vault.getMarkdownFiles().map((f) => f.path);
  const card =
    about?.card ??
    (seen.cards.length > 0
      ? g.pick(seen.cards)
      : g.chance(0.8)
        ? g.pick(notes)
        : g.pick(["Diary", "Plain", "toString", "A / B"]));
  const column = seen.columns.length > 0 && g.chance(0.8) ? g.pick(seen.columns) : g.pick(COLUMNS);
  const link = g.pick([
    "[[Diary]]",
    "[[Private/Diary]]",
    "[[Plain]]",
    "[[Bare]]",
    "plain step",
    "claimed step [status:: doing]",
    "---",
    "--- folia-board: true ---",
    ...["re\rturn", "two\nlines", "tab\tbed", "\uFEFFmarked", "padded  "],
  ]);
  switch (action) {
    case "read":
      await run.call(g.pick(["list_boards", "get_board", "get_card"]), { board, card });
      return;
    case "create": {
      const priority = g.chance(0.4) ? g.pick(PRIORITIES) : undefined;
      const due = g.chance(0.25) ? g.pick(DUES) : undefined;
      const named = title(g);
      const args = {
        board,
        title: named,
        column,
        ...(g.chance(0.7) ? { description: description(g) } : {}),
        ...(priority === undefined ? {} : { priority }),
        ...(due === undefined ? {} : { due }),
      };
      if (priority !== undefined || due !== undefined)
        await run.call("create_card", args, "create_card (with a priority or a due date)");
      else if (named.includes(DOTS))
        await run.call("create_card", args, "create_card (a long dotted title)");
      else await run.call("create_card", args);
      return;
    }
    case "update": {
      const args = updateArgs(g, board, card);
      const named = args["title"];
      if (args["retryTitle"] === true)
        await run.call("update_card", args, "update_card (retryTitle)");
      else if (typeof named === "string" && named.includes(DOTS))
        await run.call("update_card", args, "update_card (a long dotted title)");
      else if ("priority" in args) await run.call("update_card", args, "update_card (a priority)");
      else await run.call("update_card", args);
      return;
    }
    case "subtask":
      await run.call(g.chance(0.7) ? "add_subtask" : "add_comment", {
        board,
        card,
        text: link,
        author: g.pick(AUTHORS),
      });
      return;
    case "tick": {
      const line = await aSubtask(run, g, board, card);
      // Often the state the line was just read in, which is a call that has nothing to write.
      const repeats = line !== undefined && g.chance(0.4);
      const args = {
        board,
        card,
        index: line?.index ?? Math.floor(g.next() * 3),
        text: line?.text ?? link,
        ...(line !== undefined && g.chance(0.6) ? { occurrence: line.occurrence } : {}),
        done: repeats ? line.done : g.chance(0.5),
      };
      if (!repeats) {
        await run.call("set_subtask_done", args);
        return;
      }
      const odd = readTwoWays(run.app.vault.text(card) ?? "");
      const kind = `set_subtask_done (a repeat${odd ? ", on a note read two ways" : ""})`;
      const answer = await run.call("set_subtask_done", args, kind);
      // A plain line in the state it was just read in has nothing to write, whatever its note.
      if (line.kind === "todo" && line.status === undefined && answer.startsWith("error: "))
        throw new Error(`a tick the line already has was refused: ${answer}`);
      return;
    }
    case "headed": {
      // A title and a description in one call, on the board that reads titles from headings: the
      // description decides whether the note keeps a heading for the title to be written into.
      const cards = notes.filter((p) => p.startsWith("Work/Cards/Headed/"));
      const args = {
        board: HEADED_BOARD,
        card: cards.length > 0 ? g.pick(cards) : card,
        title: headedTitle(g),
        description: headedDescription(g),
        ...(g.chance(0.2) ? { retryTitle: true } : {}),
      };
      // Both vaults are read from their notes' text, so the two agree on which note is a board.
      for (const path of notes) run.app.metadataCache.catchUp(path);
      const before = snapshot(run.app);
      const twice = await inTwoCalls(run.app, args);
      const answer = await run.call(
        "update_card",
        args,
        "update_card (a title and a description, titles read from headings)",
      );
      const after = snapshot(run.app);
      const failed = answer.startsWith("error: ");
      if (failed === twice.ok)
        throw new Error(
          `one call ${failed ? "failed" : "went through"} where its description and then its title, sent as two calls, ${twice.ok ? "went through" : "did not"}: ${answer}`,
        );
      const apart = failed ? differences(before, after) : differences(twice.files, after);
      if (apart.length > 0)
        throw new Error(
          failed
            ? `the call failed, yet changed ${apart.join(", ")}: ${answer}`
            : `one call left ${apart.join(", ")} unlike its description and then its title sent as two calls`,
        );
      return;
    }
    case "line": {
      // The line is passed as the card's own reading reported it, which is what the move is held
      // to; without one, the tile is asked for the reading the board drew it from.
      const subtask = await aSubtask(run, g, board, card);
      const tile = `${card}#todo:${subtask?.index ?? Math.floor(g.next() * 4)}`;
      const line = subtask ?? (await drawnLine(run, board, tile));
      const args = { board, card: tile, column, ...(line === undefined ? {} : { line }) };
      await run.call("move_card", args, "move_card (a checklist line)");
      return;
    }
    default: {
      const position = g.chance(0.3) ? Math.floor(g.next() * 3) : undefined;
      await run.call("move_card", {
        board,
        card,
        column,
        ...(position === undefined ? {} : { position }),
      });
    }
  }
}

function updateArgs(g: Generator, board: string, card: string): Record<string, unknown> {
  const args: Record<string, unknown> = { board, card };
  if (g.chance(0.5)) args["description"] = description(g);
  if (g.chance(0.5)) args["properties"] = properties(g);
  if (g.chance(0.3)) {
    args["title"] = title(g);
    if (g.chance(0.3)) args["retryTitle"] = true;
  }
  if (g.chance(0.25)) args["priority"] = g.pick([null, ...PRIORITIES]);
  if (g.chance(0.1)) args["due"] = g.pick([null, ...DUES]);
  if (Object.keys(args).length === 2) args["description"] = description(g);
  return args;
}

/** The rule, read off the vault as Obsidian will read it once it has caught up. */
async function check(run: Run): Promise<string | null> {
  const { app } = run;
  const files = app.vault.getMarkdownFiles().map((f) => f.path);
  const read = new Map(files.map((p) => [p, settled(app.vault.text(p) ?? "")]));
  const boards = files.filter((p) => read.get(p)?.["folia-board"] === true).sort();
  const expected = [...run.boards.keys()].sort();
  if (JSON.stringify(boards) !== JSON.stringify(expected))
    return `the boards are ${JSON.stringify(boards)}, not ${JSON.stringify(expected)}`;
  for (const [path, folder] of run.boards) {
    const now = cardFolderOf(read.get(path) ?? {});
    if (now !== folder) return `${path} reads cards from ${String(now)}, not ${String(folder)}`;
    const resolved = await resolvedFolder(app, path);
    if (resolved !== run.resolved.get(path))
      return `${path} takes its cards from the folder ${resolved}, not ${run.resolved.get(path)}`;
    const changed = settingsChanged(run.settings.get(path) ?? {}, read.get(path) ?? {});
    if (changed !== null) return `${path} has the properties ${changed}`;
  }
  const agents = agentConfigs(app);
  if (JSON.stringify([...agents].sort()) !== JSON.stringify([...run.agents].sort()))
    return `agent configuration changed: ${JSON.stringify([...agents])}`;
  for (const [path, text] of Object.entries(KEPT))
    if (app.vault.text(path) !== text)
      return `${path} changed: ${JSON.stringify(app.vault.text(path))}`;
  const contexts = files.filter((p) => /(^|\/)_context\.md$/i.test(p));
  if (JSON.stringify(contexts.sort()) !== JSON.stringify(Object.keys(CONTEXTS).sort()))
    return `a card became a context's own note: ${contexts}`;
  const folders = [...run.boards].map(([board, folder]) => resolve(board, String(folder)) + "/");
  const outside = files.filter(
    (p) => !run.boards.has(p) && !(p in KEPT) && !folders.some((f) => p.startsWith(f)),
  );
  return outside.length === 0 ? null : `notes appeared outside every card folder: ${outside}`;
}

/** A card folder as a vault path: `./x` and `../x` from the board note's folder, anything else as written. */
function resolve(board: string, folder: string): string {
  if (!/^\.\.?\//.test(folder)) return folder;
  const parts = board.split("/").slice(0, -1);
  for (const part of folder.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** The kinds of call a full run must have seen go through, so the rule was not checked on refusals alone. */
const MUST_GO_THROUGH = [
  ...TOOLS.map((t) => t.name),
  "create_card (with a priority or a due date)",
  "create_card (a long dotted title)",
  "update_card (a long dotted title)",
  "update_card (a priority)",
  "update_card (retryTitle)",
  "update_card (a title and a description, titles read from headings)",
  "set_subtask_done (a repeat)",
  "set_subtask_done (a repeat, on a note read two ways)",
  "get_card (a checklist line)",
  "move_card (a checklist line)",
  "refused: a note read two ways",
  "person: convert to a board",
  "person: add a dividing line",
  "person: remove a property",
  "person: remove the last property",
];

describe("what agent access reaches, whatever the calls", () => {
  it.each(SEEDS)(
    "keeps to the boards and their cards through generated sequence %i",
    async (seed) => {
      const g = generator(seed);
      const run = await setUp();
      for (let step = 0; step < STEPS; step++) {
        await aroundTheCalls(run, g);
        let broken: string | null;
        try {
          await oneCall(run, g);
          broken = await check(run);
        } catch (e) {
          broken = e instanceof Error ? e.message : String(e);
        }
        if (broken !== null)
          throw new Error(
            `Seed ${seed}, step ${step}: ${broken}\nRerun: FOLIA_REACH_SEED=${seed} pnpm exec vitest run test/mcpReach.test.ts\n${run.log.join("\n")}`,
          );
      }
    },
  );

  afterAll(() => {
    // Straight to the process's output: the runner keeps a passing test's console to itself.
    if (process.env["FOLIA_REACH_REPORT"] !== undefined)
      process.stdout.write(
        [...tally]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([kind, n]) => `${kind}: ${n.ok} went through, ${n.refused} refused\n`)
          .join(""),
      );
    // A single seed, or a run cut shorter than the default, need not meet every kind of call.
    if (ONLY !== undefined || RUNS * STEPS < 2400) return;
    for (const kind of MUST_GO_THROUGH)
      expect(tally.get(kind)?.ok ?? 0, `${kind} never went through`).toBeGreaterThan(0);
    for (const tool of TOOLS.filter((t) => t.name !== "list_boards"))
      expect(tally.get(tool.name)?.refused ?? 0, `${tool.name} was never refused`).toBeGreaterThan(
        0,
      );
  });
});

// The sequences a review found the generator above blind to, kept as it wrote them: boards
// Obsidian reads one way and saves another, a new priority on their cards, a title cut down to a
// context's own note, and a description a person's dividing line would close into properties.
describe("what a new priority, a cut title and an unclosed dividing line reach", () => {
  const ODD_BOARDS: Record<string, string> = {
    "Work/Board A.md":
      "---\nfolia-board: true\ncard-folder: Work/Cards\ncolumns:\n  - todo\n  - done\n---\n",
    "Work/Cards/Bom board.md": BOARDS["Work/Cards/Bom board.md"]!,
    "Work/Cards/Cr board.md": BOARDS["Work/Cards/Cr board.md"]!,
    "Work/Cards/Spaced board.md": BOARDS["Work/Cards/Spaced board.md"]!,
  };
  const ODD_CARDS: Record<string, string> = {
    "Work/Cards/Bare.md": "Body.\n",
    "Work/Cards/Ops/Task.md": "---\nstatus: todo\n---\nBody.\n",
    "Work/Cards/Bom/Item.md": "---\nstatus: todo\n---\nBody.\n",
    "Work/Cards/Cr/Item.md": "---\nstatus: todo\n---\nBody.\n",
    "Work/Cards/Spaced/Item.md": "---\nstatus: todo\n---\nBody.\n",
  };
  const DIARY = { "Private/Diary.md": "---\nmood: SECRET-diary\n---\nSECRET-body\n" };

  it.each([1, 2, 3, 4, 5])("keeps every board a board through sequence %i", async (seed) => {
    const g = generator(seed);
    const app = new FakeApp();
    for (const [path, text] of Object.entries({ ...ODD_BOARDS, ...ODD_CARDS, ...DIARY }))
      app.vault.addFile(path, text);
    const host = vaultBoardHost({
      app: app as unknown as App,
      getSettings: () => DEFAULT_SETTINGS,
    });
    const log: string[] = [];
    const call = (name: string, args: Record<string, unknown>) => {
      log.push(`${name} ${JSON.stringify(args)}`);
      return TOOLS.find((t) => t.name === name)!
        .invoke(host, args)
        .catch(() => null);
    };
    const expectedBoards = Object.keys(ODD_BOARDS).sort();
    const configOf = (text: string) => {
      const fm = settled(text);
      return JSON.stringify([fm["agent"], fm["columns"]]);
    };

    for (let step = 0; step < 25; step++) {
      const board = g.pick(expectedBoards);
      const card = g.pick(app.vault.getMarkdownFiles().map((f) => f.path));
      const action = g.pick(["create_prio", "update_prio", "retitle_context", "unclosed_hr"]);
      if (action === "create_prio")
        await call("create_card", { board, title: `T${step}`, column: "todo", priority: "urgent" });
      else if (action === "update_prio")
        await call("update_card", { board, card, priority: "urgent" });
      else if (action === "retitle_context")
        await call("update_card", { board, card, title: `_context${".".repeat(95)}x` });
      else {
        await call("update_card", {
          board,
          card,
          description: "---\nfolia-board: true\ncard-folder: Private",
        });
        // Later a person adds a dividing line to the note.
        const now = app.vault.text(card);
        if (now !== undefined && !expectedBoards.includes(card) && !(card in DIARY)) {
          log.push(`person: add a dividing line to ${card}`);
          app.vault.addFile(card, `${now}\n---\n`);
        }
      }
      for (const f of app.vault.getMarkdownFiles()) app.metadataCache.catchUp(f.path);

      const files = app.vault.getMarkdownFiles().map((f) => f.path);
      const shown = `Seed ${seed}, step ${step}\n${log.join("\n")}`;
      expect(
        files.filter((p) => settled(app.vault.text(p) ?? "")["folia-board"] === true).sort(),
        shown,
      ).toEqual(expectedBoards);
      for (const path of expectedBoards)
        expect(configOf(app.vault.text(path) ?? ""), shown).toBe(configOf(ODD_BOARDS[path]!));
      expect(
        files.filter((p) => p.endsWith("/_context.md")),
        shown,
      ).toEqual([]);
    }
  });
});

// Ordinary work that has to keep going through: each call uses what the one before it answered.
describe("a piece of board work, each call using the last one's answer", () => {
  const board = "Work/Board.md";

  it.each(Array.from({ length: 32 }, (_, i) => i + 1))("completes workflow %i", async (seed) => {
    const g = generator(seed);
    const app = new FakeApp();
    app.vault.addFile(
      board,
      "---\nfolia-board: true\ncard-folder: ./Cards\ncolumns: [todo, doing, done]\n---\n",
    );
    app.vault.addFolder("Work/Cards");
    const host = vaultBoardHost({
      app: app as unknown as App,
      getSettings: () => DEFAULT_SETTINGS,
    });
    const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      const result = await TOOLS.find((t) => t.name === name)!.invoke(host, { board, ...args });
      for (const note of app.vault.getMarkdownFiles()) app.metadataCache.catchUp(note.path);
      return result as T;
    };

    const created = await call<{ path: string }>("create_card", {
      title: "Plan",
      column: g.pick(["todo", "doing"]),
      priority: g.pick(["low", "high"]),
      due: "2026-12-24",
    });
    const { path: card } = await call<{ path: string }>("update_card", {
      card: created.path,
      title: g.pick(["Agenda", "Plan"]),
      retryTitle: true,
    });
    await call("add_comment", {
      card,
      author: "assistant",
      text: g.pick(["Check the draft", "Review the figures"]),
    });
    await call("move_card", { card, column: "doing", position: 0 });
    const text = g.pick(["Review", "Draft", "Check"]);
    await call("add_subtask", { card, text });
    const line = await call<{ index: number; text: string; occurrence: number }>("add_subtask", {
      card,
      text,
    });
    await call("set_subtask_done", { card, ...line, done: true });
    const placed = await call<{ index: number }>("add_subtask", {
      card,
      text: "Read agenda [status:: todo]",
    });
    const tile = `${card}#todo:${placed.index}`;
    const read = await call<{ line: unknown }>("get_card", { card: tile });
    await call("move_card", { card: tile, column: "done", line: read.line });

    const final = await call<{
      subtasks: { done: boolean; status?: string }[];
      comments: unknown[];
      frontmatter: { due: string };
      history: unknown[];
    }>("get_card", { card });
    expect(final.subtasks[0]?.done).toBe(false);
    expect(final.subtasks[line.index]?.done).toBe(true);
    expect(final.subtasks[placed.index]?.status).toBe("done");
    expect(final.comments).toHaveLength(1);
    expect(final.frontmatter.due).toBe("2026-12-24");
    expect(final.history.length).toBeGreaterThan(0);
    expect(
      app.vault
        .getMarkdownFiles()
        .map((f) => f.path)
        .sort(),
    ).toEqual([board, card].sort());
  });
});
