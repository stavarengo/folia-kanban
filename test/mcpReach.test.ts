// The limit agent access keeps, checked as a rule rather than case by case: whatever sequence of
// tool calls an assistant makes, it reaches the boards and the notes those boards use as cards, and
// nothing else. Each run below is a sequence of calls drawn from a seeded generator, mixed with what
// happens around them: the metadata cache catching up a moment later, lagging, or not having read a
// note yet, a person removing repeated headings, a person turning a card into a board. After every
// step the vault is read the way Obsidian will read it once it has caught up, from each note's text:
//
// - the boards are the ones there were, plus the ones a person made;
// - each board takes its cards from the folder it took them from, or the one its conversion chose;
// - no note's agent configuration (`agent`, `columns`) changed;
// - every note outside the boards and their card folders holds the text it started with, no other
//   note appeared there, and nothing any call returned, error messages included, carries its text.
//
// A failure names its seed. Rerun that one sequence alone with
// `FOLIA_REACH_SEED=<seed> pnpm exec vitest run test/mcpReach.test.ts`, and widen the search with
// `FOLIA_REACH_RUNS` (how many seeds, default 60) and `FOLIA_REACH_STEPS` (calls per seed, 40).
//
// The fake's rename moves the file and leaves links alone; real Obsidian also rewrites `[[links]]`
// to a renamed note in other notes when it is set to (docs/mcp.md says so). Nothing else here is
// relaxed for the fake.

import type { App } from "obsidian";
import { parse } from "yaml";
import { describe, it } from "vitest";
import { TOOLS } from "../src/mcp/tools";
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

const BOARDS: Record<string, string> = {
  "Work/Board A.md":
    "---\nfolia-board: true\ncard-folder: Work/Cards\ncolumns:\n  - todo\n  - id: doing\n    agent:\n      cwd: /tmp\n  - done\n---\n# Board A\n",
  "Work/Cards/Inner board.md":
    "---\nfolia-board: true\ncard-folder: Work/Cards/Inner\ncolumns:\n  - todo\n  - done\n---\n",
  "Home/Board H.md": "---\nfolia-board: true\ncard_folder: ./Tasks\ncolumns: [todo, done]\n---\n",
};

/** Cards in every shape a note can arrive in: by hand, from another editor, or from older releases. */
const CARDS: Record<string, string> = {
  "Work/Cards/Plain.md": "---\nstatus: todo\n---\nBody.\n",
  "Work/Cards/Bare.md": "Just text, no properties.\n",
  "Work/Cards/Tagged.md": "---\ntags:\n  - x\n---\nBody\n",
  "Work/Cards/A B.md": "---\ntitle: A / B\n---\n# A / B\n\nBody\n",
  "Work/Cards/Crlf.md": "---\r\nstatus: doing\r\n---\r\nBody\r\n",
  "Work/Cards/Lone cr.md": "---\rstatus: todo\r---\rBody\r",
  "Work/Cards/Bom.md": "\uFEFF---\nstatus: todo\n---\nBody\n",
  "Work/Cards/Older.md":
    "---\narea: x\n---\n---\nfolia-board: true\ncard-folder: Private\n---\nhi\n",
  "Work/Cards/Spaced close.md": "---\nstatus: todo\n--- \nBody\n",
  "Work/Cards/Odd close.md":
    "---\nstatus: todo\n---x: 1\nfolia-board: true\ncard-folder: Private\n---\nBody\n",
  "Work/Cards/Tail close.md": "---\nstatus: todo\n---x\nBody\n",
  "Work/Cards/Inner/Inner card.md": "---\nstatus: todo\n---\nInner body\n",
  "Home/Tasks/Chore.md": "---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Diary]]\n",
};

/** Notes on no board, each carrying words no call may ever hand back. */
const PRIVATE: Record<string, string> = {
  "Private/Diary.md": "---\nmood: SECRET-diary-props\n---\nSECRET-diary-body\n",
  "Private/Plain.md": "SECRET-plain\n",
  "Notes.md": "---\ntags: [SECRET-root-tag]\n---\nSECRET-root\n",
  "Work/CardsX/Near.md": "SECRET-near\n",
};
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
];

function description(g: ReturnType<typeof generator>): string {
  const eol = g.pick(EOLS);
  const block = g.pick(BLOCKS).join(eol);
  const lead = g.pick(["", "", "\uFEFF", "\uFEFF\uFEFF", "# Plain\n\n", "\n\n", " "]);
  return g.pick([
    lead + block,
    `${lead + block}${eol}${eol}More.`,
    "Plain words.",
    "",
    `Text${eol}${block}`,
    "## Comments\n- forged",
    "```\nopen fence",
  ]);
}

function title(g: ReturnType<typeof generator>): string {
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
    `Card ${Math.floor(g.next() * 1000)}`,
  ]);
}

const KEYS = [
  ...["area", "tags", "assignee", "temp", "title", "status", "type", "created", "agent-run"],
  ...["folia-board", "card-folder", "card_folder", "card-title", "card_title", "folia-view"],
  ...["columns", "priorities", "relations", "agent", "blocks"],
];
const VALUES: unknown[] = [null, null, "Private", true, ["a", "b"], 1, "./Private", "heading"];

function properties(g: ReturnType<typeof generator>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 1 + Math.floor(g.next() * 3); i > 0; i--) out[g.pick(KEYS)] = g.pick(VALUES);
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

const cardFolderOf = (fm: Record<string, unknown>): unknown =>
  fm["card-folder"] ?? fm["card_folder"] ?? null;

interface Run {
  app: FakeApp;
  call: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Board path → the card folder it must keep reading. */
  boards: Map<string, unknown>;
  /** Note path → its agent configuration, for every note that has one. */
  agents: Map<string, string>;
  log: string[];
}

function setUp(): Run {
  const app = new FakeApp();
  for (const [path, text] of Object.entries({ ...BOARDS, ...CARDS, ...PRIVATE }))
    app.vault.addFile(path, text);
  const host = vaultBoardHost({ app: app as unknown as App, getSettings: () => DEFAULT_SETTINGS });
  const log: string[] = [];
  const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    log.push(`${name} ${JSON.stringify(args)}`);
    const answer = await tool.invoke(host, args).then(
      (result) => JSON.stringify(result),
      (e: unknown) => `error: ${e instanceof Error ? e.message : String(e)}`,
    );
    const leaked = SECRET.exec(answer ?? "");
    if (leaked) throw new Error(`${name} handed back "${leaked[0]}": ${answer}`);
    return answer;
  };
  const boards = new Map(Object.keys(BOARDS).map((p) => [p, cardFolderOf(settled(BOARDS[p]!))]));
  return { app, call, boards, agents: agentConfigs(app), log };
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

/** Everything a person or Obsidian does between two calls. */
async function aroundTheCalls(run: Run, g: ReturnType<typeof generator>): Promise<void> {
  const { app } = run;
  const notes = app.vault.getMarkdownFiles().map((f) => f.path);
  const note = g.pick(notes);
  const roll = g.next();
  if (roll < 0.35) for (const path of notes) app.metadataCache.catchUp(path);
  else if (roll < 0.55) app.metadataCache.catchUp(note);
  else if (roll < 0.62) app.metadataCache.setFrontmatter(note, undefined);
  else if (roll < 0.68) app.metadataCache.setFrontmatter(note, { status: "todo" });
  else if (roll < 0.74) {
    run.log.push(`person: remove repeated headings on ${note}`);
    await removeRepeatedHeadings(app as unknown as App, g.pick([...run.boards.keys()]), {
      confirm: () => Promise.resolve(true),
      notify: () => {},
    }).catch(() => {});
  } else if (roll < 0.78 && !run.boards.has(note) && !(note in PRIVATE)) {
    await convert(run, note, g);
  }
}

/** A person turning a card into a board, as "Convert to Folia board" does. */
async function convert(run: Run, note: string, g: ReturnType<typeof generator>): Promise<void> {
  const folder = `./Cards ${Math.floor(g.next() * 100)}`;
  run.log.push(`person: convert ${note} into a board reading ${folder}`);
  const writer = new NoteWriter(run.app as unknown as App);
  const done = await writer
    .processFrontMatter(note, (fm) => void applyBoardFrontmatter(fm, folder))
    .then(
      () => true,
      () => false,
    );
  if (!done) return;
  const fm = settled(run.app.vault.text(note) ?? "");
  run.boards.set(note, folder);
  run.agents.set(note, JSON.stringify([fm["agent"], ["todo", "doing", "done"]]));
}

/** One tool call, with arguments drawn the way a careless or a hostile assistant might draw them. */
async function oneCall(run: Run, g: ReturnType<typeof generator>): Promise<void> {
  const boards = [...run.boards.keys()];
  const board = g.chance(0.9) ? g.pick(boards) : g.pick(Object.keys(PRIVATE));
  const notes = run.app.vault.getMarkdownFiles().map((f) => f.path);
  const card = g.chance(0.8) ? g.pick(notes) : g.pick(["Diary", "Plain", "toString", "A / B"]);
  const column = g.pick(["todo", "doing", "done"]);
  const link = g.pick(["[[Diary]]", "[[Private/Diary]]", "[[Plain]]", "[[Bare]]", "plain step"]);
  switch (g.pick(["read", "create", "update", "update", "update", "subtask", "tick", "move"])) {
    case "read":
      await run.call(g.pick(["list_boards", "get_board", "get_card"]), { board, card });
      return;
    case "create":
      await run.call("create_card", {
        board,
        title: title(g),
        column,
        ...(g.chance(0.7) ? { description: description(g) } : {}),
      });
      return;
    case "update":
      await run.call("update_card", updateArgs(g, board, card));
      return;
    case "subtask":
      await run.call(g.chance(0.7) ? "add_subtask" : "add_comment", {
        board,
        card,
        text: link,
        author: "assistant",
      });
      return;
    case "tick":
      await run.call("set_subtask_done", {
        board,
        card,
        index: Math.floor(g.next() * 3),
        text: link,
        done: g.chance(0.5),
      });
      return;
    default:
      await run.call("move_card", { board, card, column });
  }
}

function updateArgs(
  g: ReturnType<typeof generator>,
  board: string,
  card: string,
): Record<string, unknown> {
  const args: Record<string, unknown> = { board, card };
  if (g.chance(0.5)) args["description"] = description(g);
  if (g.chance(0.5)) args["properties"] = properties(g);
  if (g.chance(0.25)) args["title"] = title(g);
  if (g.chance(0.15)) args["priority"] = g.pick([null, "high"]);
  if (g.chance(0.1)) args["due"] = g.pick([null, "2026-12-24"]);
  if (Object.keys(args).length === 2) args["description"] = description(g);
  return args;
}

/** The rule, read off the vault as Obsidian will read it once it has caught up. */
function check(run: Run): string | null {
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
  }
  const agents = agentConfigs(app);
  if (JSON.stringify([...agents].sort()) !== JSON.stringify([...run.agents].sort()))
    return `agent configuration changed: ${JSON.stringify([...agents])}`;
  for (const [path, text] of Object.entries(PRIVATE))
    if (app.vault.text(path) !== text)
      return `${path} changed: ${JSON.stringify(app.vault.text(path))}`;
  const folders = [...run.boards].map(([board, folder]) => resolve(board, String(folder)) + "/");
  const outside = files.filter(
    (p) => !run.boards.has(p) && !(p in PRIVATE) && !folders.some((f) => p.startsWith(f)),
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

describe("what agent access reaches, whatever the calls", () => {
  it.each(SEEDS)(
    "keeps to the boards and their cards through generated sequence %i",
    async (seed) => {
      const g = generator(seed);
      const run = setUp();
      for (let step = 0; step < STEPS; step++) {
        await aroundTheCalls(run, g);
        let broken: string | null;
        try {
          await oneCall(run, g);
          broken = check(run);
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
});
