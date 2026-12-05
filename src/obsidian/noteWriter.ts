import type { App, TFile } from "obsidian";
import type { LineDrift, LineRef, RelationType, SubtaskRef } from "../model/types";
import { staleLine } from "../model/repo";
import { commentDrift, subtaskDrift } from "../model/card";
import { bodyWritten, disagreements, unwritableMessage } from "../model/noteProperties";
import { DataCorruptionError } from "../model/schemas";
import { parseFrontmatter, sameValue } from "./frontmatter";

/** What a frontmatter write changed, and the frontmatter it was made on. */
export interface FrontmatterWrite {
  changed: string[];
  before: Record<string, unknown>;
}

/** What a write would leave of a note: its text, and why nothing is written when nothing is. */
interface Held {
  text: string;
  refused?: string;
}

/** The keys of `patch` whose value `fm` does not already hold; every one of them when it cannot be read. */
function differing(fm: Record<string, unknown> | null, patch: Record<string, unknown>): string[] {
  return Object.keys(patch).filter((k) => fm === null || !(k in fm) || !sameValue(fm[k], patch[k]));
}

/** How long a vault event on a path this writer just wrote is taken for the echo of that write. */
const ECHO_WINDOW_MS = 2500;

/**
 * Every write the repository makes to a note, and the record of which paths it wrote a moment ago.
 * That record is what lets `onChange` drop the vault's echo of our own writes: Obsidian's events
 * carry the file and nothing about who changed it, so time is the only signal there is.
 */
export class NoteWriter {
  private recentWrites = new Map<string, number>();

  constructor(private app: App) {}

  file(path: string): TFile {
    const f = this.app.vault.getFileByPath(path);
    if (f === null) throw new Error(`Not a file: ${path}`);
    return f;
  }

  markWrite(path: string): void {
    this.recentWrites.set(path, Date.now());
  }

  /** Stop treating a path as ours: the write it was marked for did not happen. */
  forgetWrite(path: string): void {
    this.recentWrites.delete(path);
  }

  wroteRecently(path: string): boolean {
    return this.recentWrites.has(path);
  }

  /** Whether a vault event on `path` is the echo of our own write, pruning an entry that expired. */
  isEcho(path: string): boolean {
    const last = this.recentWrites.get(path);
    if (last === undefined) return false;
    if (Date.now() - last < ECHO_WINDOW_MS) return true; // our own write — we reload explicitly
    this.recentWrites.delete(path); // prune the stale echo-guard entry
    return false;
  }

  /**
   * The note's frontmatter as the file holds it right now, or null when it cannot be read as YAML.
   *
   * Every frontmatter write asks this first, because `processFrontMatter` re-serializes the whole
   * block whether or not anything in it changes: a flow list like `tags: [a, b]` comes back as a
   * block list, quotes come and go. So a write that would store what is already there must not be
   * made at all. `read`, not `cachedRead`, since this decides whether a write happens. The look and
   * the write are two steps, so a change landing between them is written over by the value the
   * caller asked for — which is the value it would have written anyway.
   */
  async currentFrontmatter(path: string): Promise<Record<string, unknown> | null> {
    try {
      return parseFrontmatter(await this.app.vault.read(this.file(path)));
    } catch (e) {
      // Unparseable YAML is the frontmatter write's to report, exactly as it was before this look.
      if (e instanceof DataCorruptionError) return null;
      throw e;
    }
  }

  /**
   * Raw frontmatter write — NO history. The move path (applyMove) uses this so it never
   * double-emits a structural line on top of its own "Moved …" entry. Returns the keys whose stored
   * value actually changed, and the frontmatter as it was, both read inside the write from the very
   * block it was made on; when no key would change, the note is not touched.
   */
  async writeFrontmatter(path: string, patch: Record<string, unknown>): Promise<FrontmatterWrite> {
    const seen = await this.currentFrontmatter(path);
    if (differing(seen, patch).length === 0) return { changed: [], before: seen ?? {} };
    const result: FrontmatterWrite = { changed: [], before: {} };
    await this.processFrontMatter(path, (fm) => {
      result.before = { ...fm };
      result.changed = differing(fm, patch);
      for (const [k, v] of Object.entries(patch)) fm[k] = v;
    });
    return result;
  }

  /** Remove one key. `removed` is false, with the note untouched, when it does not carry that key;
   *  `before` is the frontmatter the removal was made on. */
  async unsetKey(
    path: string,
    key: string,
  ): Promise<{ removed: boolean; before: Record<string, unknown> }> {
    const seen = await this.currentFrontmatter(path);
    if (seen !== null && !(key in seen)) return { removed: false, before: seen };
    const result = { removed: false, before: {} as Record<string, unknown> };
    await this.processFrontMatter(path, (fm) => {
      result.before = { ...fm };
      result.removed = key in fm;
      delete fm[key];
    });
    return result;
  }

  /**
   * Rewrite one key INSIDE the frontmatter write, from the value the note holds at that moment
   * rather than from one read before it: what another writer put there in between is what
   * `rewrite` is given. It answers with the key's new value, with `undefined` to remove the key,
   * or with the value it was given to leave the note alone. Returns whether the note changed and
   * the value the decision was made on; a key that stays as it is writes nothing.
   */
  async editKey(
    path: string,
    key: string,
    rewrite: (value: unknown) => unknown,
  ): Promise<{ changed: boolean; before: unknown }> {
    const stays = (fm: Record<string, unknown>, next: unknown) =>
      next === undefined ? !(key in fm) : key in fm && sameValue(fm[key], next);
    const seen = await this.currentFrontmatter(path);
    if (seen !== null && stays(seen, rewrite(seen[key])))
      return { changed: false, before: seen[key] };
    const result: { changed: boolean; before: unknown } = { changed: false, before: undefined };
    await this.processFrontMatter(path, (fm) => {
      result.before = fm[key];
      const next = rewrite(fm[key]);
      if (stays(fm, next)) return;
      if (next === undefined) delete fm[key];
      else fm[key] = next;
      result.changed = true;
    });
    return result;
  }

  /**
   * The note's text as a write is handed it. Asked through `process` with nothing changed, which
   * writes nothing (measured on Obsidian 1.12.7 and 1.15.1): a read has already dropped a
   * byte-order mark that `process` and `processFrontMatter` still find there.
   */
  private async onDisk(file: TFile): Promise<string> {
    let text = "";
    await this.app.vault.process(file, (t) => (text = t));
    return text;
  }

  /**
   * Refuse a note Obsidian's reader, Obsidian's property writer and Folia's parser read differently
   * (`disagreements`), with what a person does to it so that it can be written. A call that writes
   * more than one note asks this of each before it touches any. `patch` is the properties about
   * to be set, when that is all the write is.
   */
  async checkWritable(path: string, patch?: Record<string, unknown>): Promise<void> {
    // Properties the note already holds are not written, so they are nothing to refuse.
    if (patch && differing(await this.currentFrontmatter(path), patch).length === 0) return;
    const found = disagreements(await this.onDisk(this.file(path)));
    if (found.length > 0) throw new Error(unwritableMessage(path, found));
  }

  /**
   * What `fn` would make of `text`, held to the rules every write is: the text to write, or why
   * nothing is written. A note the readings disagree on is refused when `fn` would change it, and
   * also when it would not if `whole` says the caller goes on to write the note another way.
   */
  private held(path: string, text: string, fn: (text: string) => string, whole = false): Held {
    const made = fn(text);
    const found = disagreements(text);
    if (found.length > 0)
      return made === text && !whole ? { text } : { text, refused: unwritableMessage(path, found) };
    const next = bodyWritten(text, made);
    if (next !== null) return { text: next };
    return {
      text,
      refused: `${path} was left as it was: the change would have altered the note's properties, or left text in it that Obsidian and Folia read differently, such as a carriage return on its own.`,
    };
  }

  /**
   * Refuse what `editBody(path, fn)` would refuse, on the note as it is now, and write nothing.
   * Answers with the text that edit would leave.
   */
  async checkBody(path: string, fn: (text: string) => string): Promise<string> {
    const { text, refused } = this.held(path, await this.onDisk(this.file(path)), fn);
    if (refused !== undefined) throw new Error(refused);
    return text;
  }

  /**
   * Rewrite a note's text through `fn`. Returns whether it changed; when `fn` would hand the text
   * back as it is, nothing is written. `fn` is run once on the note as it is to decide that, and
   * again inside `process`, on the text the write is actually made on, so it must be a pure
   * function of the text it is given.
   *
   * Whatever `fn` makes of the text is held to `bodyWritten`: the note's properties stay as they
   * were and the body is set where it cannot become properties. A note the readings disagree on
   * is not written at all; an edit that finds nothing to change on one passes. Either refusal
   * leaves the note as it was, and is raised once `process` returns.
   */
  editBody(path: string, fn: (text: string) => string): Promise<boolean> {
    return this.rewrite(path, fn, false);
  }

  private async rewrite(
    path: string,
    fn: (text: string) => string,
    whole: boolean,
  ): Promise<boolean> {
    const file = this.file(path);
    const now = await this.onDisk(file);
    let outcome = this.held(path, now, fn, whole);
    let changed = false;
    if (outcome.refused === undefined && outcome.text !== now) {
      this.markWrite(path);
      await this.app.vault.process(file, (t) => {
        outcome = this.held(path, t, fn, whole);
        changed = outcome.text !== t;
        return outcome.text;
      });
    }
    if (outcome.refused === undefined) return changed;
    this.forgetWrite(path);
    throw new Error(outcome.refused);
  }

  /**
   * Write a note's properties through Obsidian's `processFrontMatter`, the one way the plugin
   * writes them. First the note is refused if the readings disagree on it, on the text Obsidian's
   * writer is about to be handed: there it would put a second block above the properties the note
   * shows. In the same pass the body is set where a body write sets it, so taking the last
   * property away leaves text, never a block of properties nobody wrote as such.
   */
  async processFrontMatter(
    path: string,
    fn: (frontmatter: Record<string, unknown>) => void,
  ): Promise<void> {
    const file = this.file(path);
    await this.rewrite(path, (text) => text, true);
    this.markWrite(path);
    await this.app.fileManager.processFrontMatter(file, fn);
  }

  /**
   * Create a note holding `text`, which is held to the rule a body write is: a new note never
   * opens with properties its text spelled out, and is one the readings agree on.
   */
  async create(path: string, text = ""): Promise<TFile> {
    const written = bodyWritten("", text);
    if (written === null)
      throw new Error(
        `${path} was not created: Obsidian and Folia would read its text differently.`,
      );
    this.markWrite(path);
    return this.app.vault.create(path, written);
  }

  /**
   * Edit one line of a note, but only while the note still reads the way the caller described it.
   * `vault.process` is what makes a read-modify-write see the current bytes, so the check belongs
   * INSIDE its callback — against the very text the edit is about to be made on, not against a
   * snapshot read before it. A note that has moved on since is handed straight back, byte for byte,
   * and the refusal is raised after the write returns rather than thrown out of the callback: what
   * `process` does with a throw from inside is not ours to promise.
   */
  async editLine(
    path: string,
    line: { kind: "subtask"; at: SubtaskRef } | { kind: "comment"; at: LineRef },
    write: (text: string) => string,
  ): Promise<boolean> {
    let drift: LineDrift | null = null;
    const changed = await this.editBody(path, (t) => {
      drift = line.kind === "subtask" ? subtaskDrift(t, line.at) : commentDrift(t, line.at);
      return drift ? t : write(t);
    });
    if (drift === null) return changed;
    // Nothing was written, so the echo guard this call set on the way in is guarding nothing:
    // dropping it keeps the next change from elsewhere — the very change that made this one
    // refuse — from being swallowed as ours. At worst it costs one extra reload, when an earlier
    // write of ours really did land on this note moments ago.
    this.forgetWrite(path);
    throw staleLine(line.kind, path, line.at, drift);
  }

  /**
   * Rewrite a card's stored list for one relationship type, INSIDE the frontmatter write.
   *
   * The read-modify-write happens in the `processFrontMatter` callback rather than against a
   * `cachedRead` snapshot taken before it, so two edits landing back to back add up instead of
   * clobbering each other (the same reason `rememberPriorities` merges inside its write). Returns
   * whether anything actually changed, so an already-declared link writes no history line.
   */
  async editRelations(
    path: string,
    type: RelationType,
    rewrite: (fm: Record<string, unknown>) => string[] | null,
  ): Promise<boolean> {
    // Asked of the note as it is first: a callback that bails out still has the whole block
    // re-serialized (see `currentFrontmatter`), so a list that stays as it is must not be written.
    const fm = await this.currentFrontmatter(path);
    if (fm !== null && rewrite(fm) === null) return false;
    let changed = false;
    await this.processFrontMatter(path, (fm) => {
      const next = rewrite(fm);
      if (next === null) return;
      // An empty list means the card declares no such relationship any more, so the key goes
      // with it — the note is left as if it had never had one, not carrying a `blocks: []`.
      if (next.length === 0) delete fm[type];
      else fm[type] = next;
      changed = true;
    });
    return changed;
  }
}
