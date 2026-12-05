// In-memory CardRepository for tests. Stores frontmatter + body separately (mirroring how
// the real adapter treats them) and runs the REAL model functions on the body, so UI tests
// exercise genuine parse/mutate logic without Obsidian.

import type {
  CardRepository,
  ConfirmRequest,
  MenuAnchor,
  MenuRow,
  PropertyNamesInUse,
  SearchField,
  SuggestSource,
} from "../src/model/repo";
import type { ColumnPatch } from "../src/model/columns";
import { staleLine } from "../src/model/repo";
import {
  mountButton,
  mountDropdown,
  mountIconButton,
  mountProgressBar,
} from "../src/obsidian/hostControls";
import { drawIcon } from "../src/obsidian/icons";
import { vaultLinktext } from "../src/model/links";
import type { FileOp } from "../src/model/pathOps";
import type {
  Board,
  BoardConfig,
  Card,
  CardBody,
  CardFrontmatter,
  ColumnDef,
  ContextConfig,
  HistoryScope,
  LineRef,
  SubtaskRef,
  RelationType,
} from "../src/model/types";
import type { CardMutation } from "../src/model/board";
import { buildBoard, claimInStep, deriveContext } from "../src/model/board";
import {
  SECTION,
  addSubcard,
  addTodo,
  appendComment,
  appendHistory,
  cardStats,
  commentDrift,
  parseBody,
  parseSubtasks,
  pendingSubcardLinks,
  removeSubtask,
  removeTimestampedLine,
  setDescription,
  setSubcardDone,
  setSubtaskDone,
  setSubtaskStatus,
  subtaskDrift,
  updateTimestampedLine,
} from "../src/model/card";

import {
  TITLE_KEY,
  cardFileName,
  normalizeTitle,
  resolveTitle,
  retitleHeading,
  sameTitle,
} from "../src/model/cardTitle";
import { retargetTitleLinks } from "../src/model/titleMarkdown";
import { isSelfRelation, withRelation, withoutRelation } from "../src/model/relationships";
import { mergePriorities, serializePriorities } from "../src/model/priorities";
import {
  commentAddedLine,
  commentEditedLine,
  commentRemovedLine,
  dueLine,
  historyAllows,
  priorityLine,
  relationAddedLine,
  relationRemovedLine,
  statusLine,
  subtaskAddedLine,
  subtaskDoneLine,
  subtaskReopenedLine,
  subtaskRemovedLine,
} from "../src/model/history";

/** Same per-context config note name the vault adapter uses (#14). */
const CONTEXT_NOTE = "_context.md";

interface Entry {
  basename: string;
  fm: CardFrontmatter;
  body: string;
}

export class FakeRepo implements CardRepository {
  files = new Map<string, Entry>();
  listeners = new Set<() => void>();
  fileOpListeners = new Set<(op: FileOp) => void>();
  opened: string[] = [];
  ts = "2026-06-13 12:00";
  /** Test hook mirroring VaultRepository's `cardFolderWarning` (missing card-folder, #20260821.07). */
  cardFolderMissing = false;
  /** Test hook: when set, `loadBoard` throws with this message (mirrors a card-folder that
   *  resolves to a file rather than a folder — an unrecoverable misconfiguration, #20260821.07). */
  failLoadWith: string | null = null;

  constructor(
    public config: BoardConfig,
    initial: Record<string, { fm: CardFrontmatter; body: string }> = {},
    public getHistoryScope: () => HistoryScope = () => "moves",
    /** Mirrors VaultRepository's: the name new comments are signed with; empty = unsigned. */
    public getUserName: () => string = () => "",
  ) {
    for (const [path, e] of Object.entries(initial)) {
      this.files.set(path, { basename: basename(path), fm: { ...e.fm }, body: e.body });
    }
  }

  private maybeHistory(path: string, kind: Parameters<typeof historyAllows>[1], line: string) {
    if (!historyAllows(this.getHistoryScope(), kind)) return;
    const e = this.entry(path);
    e.body = appendHistory(e.body, line, this.ts);
  }

  private toCard(path: string, e: Entry): Card {
    const subItems = parseSubtasks(e.body);
    const childLinks = subItems.filter((s) => s.kind === "card" && s.link).map((s) => s.link!);
    const { title, source } = this.resolveTitle(e);
    return {
      path,
      basename: e.basename,
      title,
      titleSource: source,
      frontmatter: e.fm,
      childLinks,
      subItems,
      stats: cardStats(e.body),
    };
  }

  private resolveTitle(e: Entry) {
    return resolveTitle(e.basename, e.fm, e.body, this.config.titleMode);
  }

  async loadBoard(): Promise<Board> {
    if (this.failLoadWith) throw new Error(this.failLoadWith);
    const cards = [...this.files.entries()]
      .filter(([, e]) => e.basename + ".md" !== CONTEXT_NOTE) // `_context.md` is config, not a card
      .map(([p, e]) => this.toCard(p, e));
    const board = buildBoard(this.config, cards, await this.loadContexts());
    return this.cardFolderMissing
      ? {
          ...board,
          cardFolderWarning: `Card folder "${this.config.cardFolder}" was not found. It will be created when you add your first card.`,
        }
      : board;
  }

  async loadContexts(): Promise<Record<string, ContextConfig>> {
    const out: Record<string, ContextConfig> = {};
    // Derive contexts from the file map: any subfolder under the card folder is a context, and a
    // `_context.md` inside it supplies the display config (mirrors the vault adapter's folder scan).
    for (const [path, e] of this.files.entries()) {
      const folder = deriveContext(this.config.cardFolder, path);
      if (folder === undefined) continue;
      if (!out[folder]) out[folder] = { name: folder, body: "", folder };
      if (e.basename + ".md" === CONTEXT_NOTE) {
        // The fake stores frontmatter (`fm`) apart from `body`, so `body` is already frontmatter-free.
        const fm = e.fm as Record<string, unknown>;
        const name =
          typeof fm["context-name"] === "string" && fm["context-name"].trim()
            ? String(fm["context-name"])
            : folder;
        const color =
          typeof fm["color"] === "string" && fm["color"].trim() ? String(fm["color"]) : undefined;
        const label =
          typeof fm["label"] === "string" && fm["label"].trim() ? String(fm["label"]) : undefined;
        out[folder] = {
          name,
          ...(color !== undefined ? { color } : {}),
          ...(label !== undefined ? { label } : {}),
          body: e.body,
          folder,
        };
      }
    }
    return out;
  }

  async readBody(path: string): Promise<CardBody> {
    return parseBody(this.files.get(path)!.body);
  }

  private entry(path: string): Entry {
    const e = this.files.get(path);
    if (!e) throw new Error("no such card " + path);
    return e;
  }

  async setFrontmatter(path: string, patch: Partial<CardFrontmatter>): Promise<void> {
    Object.assign(this.entry(path).fm, patch);
    for (const [k, v] of Object.entries(patch)) {
      if (k === "priority") this.maybeHistory(path, "priority", priorityLine(String(v)));
      else if (k === "due") this.maybeHistory(path, "due", dueLine(String(v)));
      else if (k === "status") this.maybeHistory(path, "status", statusLine(String(v)));
    }
  }

  async unsetFrontmatterKey(path: string, key: string): Promise<void> {
    const fm = this.entry(path).fm;
    if (key === "due" && key in fm) this.maybeHistory(path, "due", dueLine(""));
    delete fm[key];
  }

  async applyMove(mutation: CardMutation) {
    if (mutation.setFrontmatter)
      Object.assign(this.entry(mutation.path).fm, mutation.setFrontmatter);
    for (const key of mutation.unsetFrontmatter ?? []) delete this.entry(mutation.path).fm[key];
    if (mutation.setSubtaskStatus) {
      const { status, done, ...at } = mutation.setSubtaskStatus;
      const { index } = at;
      const e = this.entry(mutation.path);
      this.requireLine(mutation.path, { kind: "subtask", at });
      e.body = setSubtaskStatus(
        done === undefined ? e.body : setSubtaskDone(e.body, index, done),
        index,
        status,
      );
    }
    if (mutation.syncClaim) {
      // Mirrors the vault adapter: the claim AND the box are read from what the note says at this
      // moment, and a line the rule moves nowhere is not rewritten.
      const { doneColumn, ...at } = mutation.syncClaim;
      const { index, text } = at;
      const e = this.entry(mutation.path);
      const seen = parseSubtasks(e.body)[index];
      const was = seen?.status ?? null;
      const next = seen ? claimInStep(was, seen.done, doneColumn) : was;
      if (seen?.text !== text || seen.occurrence !== at.occurrence || next !== was) {
        this.requireLine(mutation.path, { kind: "subtask", at });
        if (next !== was) e.body = setSubtaskStatus(e.body, index, next);
      }
    }
    if (mutation.history) {
      const e = this.entry(mutation.path);
      e.body = appendHistory(e.body, mutation.history, this.ts);
    }
    // Mirrors the vault adapter: only what still needs the write is written and logged, and a
    // missing parent does not stop the others.
    let failure: unknown;
    for (const { path, links, done } of mutation.parentLines ?? []) {
      try {
        const e = this.entry(path);
        const pending = pendingSubcardLinks(e.body, links, done);
        if (pending.length === 0) continue;
        e.body = setSubcardDone(
          e.body,
          pending.map((p) => p.link),
          done,
        );
        for (const { text } of pending) {
          this.maybeHistory(
            path,
            "subtask",
            done ? subtaskDoneLine(text) : subtaskReopenedLine(text),
          );
        }
      } catch (e) {
        failure ??= e;
      }
    }
    if (failure !== undefined) throw failure;
  }

  async setDescription(path: string, description: string) {
    this.entry(path).body = setDescription(this.entry(path).body, description);
  }
  async addComment(path: string, text: string, author?: string) {
    const signature = author || this.getUserName();
    this.entry(path).body = appendComment(this.entry(path).body, text, this.ts, signature);
    this.maybeHistory(path, "comment", commentAddedLine());
  }
  async updateComment(path: string, at: LineRef, text: string) {
    this.requireLine(path, { kind: "comment", at });
    this.entry(path).body = updateTimestampedLine(
      this.entry(path).body,
      SECTION.comments,
      at.index,
      text,
    );
    this.maybeHistory(path, "comment", commentEditedLine());
  }
  async removeComment(path: string, at: LineRef) {
    this.requireLine(path, { kind: "comment", at });
    this.entry(path).body = removeTimestampedLine(
      this.entry(path).body,
      SECTION.comments,
      at.index,
    );
    this.maybeHistory(path, "comment", commentRemovedLine());
  }
  async addTodo(path: string, text: string) {
    this.entry(path).body = addTodo(this.entry(path).body, text);
    this.maybeHistory(path, "subtask", subtaskAddedLine(text));
  }
  async toggleSubtask(path: string, at: SubtaskRef, done: boolean) {
    this.requireLine(path, { kind: "subtask", at });
    this.entry(path).body = setSubtaskDone(this.entry(path).body, at.index, done);
    this.maybeHistory(
      path,
      "subtask",
      done ? subtaskDoneLine(at.text) : subtaskReopenedLine(at.text),
    );
  }
  async removeSubtask(path: string, at: SubtaskRef) {
    this.requireLine(path, { kind: "subtask", at });
    this.entry(path).body = removeSubtask(this.entry(path).body, at.index);
    this.maybeHistory(path, "subtask", subtaskRemovedLine(at.text));
  }

  /** The adapter's refusal, in memory: a position that no longer holds the caller's line. */
  private requireLine(
    path: string,
    line: { kind: "subtask"; at: SubtaskRef } | { kind: "comment"; at: LineRef },
  ) {
    const body = this.entry(path).body;
    const drift =
      line.kind === "subtask" ? subtaskDrift(body, line.at) : commentDrift(body, line.at);
    if (drift) throw staleLine(line.kind, path, line.at, drift);
  }

  private editRelations(
    path: string,
    type: RelationType,
    rewrite: (fm: CardFrontmatter) => string[] | null,
  ): boolean {
    const fm = this.entry(path).fm;
    const next = rewrite(fm);
    if (next === null) return false;
    if (next.length === 0) delete fm[type];
    else fm[type] = next;
    return true;
  }

  private knownRelation(type: RelationType): boolean {
    return this.config.relations.some((t) => t.key === type);
  }

  async addRelation(path: string, type: RelationType, target: string): Promise<void> {
    // Mirrors the vault adapter: a card never stores a link to itself, nor under an unknown key.
    if (isSelfRelation(path, this.entry(path).basename, target)) return;
    if (!this.knownRelation(type)) return;
    if (this.editRelations(path, type, (fm) => withRelation(fm, type, target)))
      this.maybeHistory(path, "relation", relationAddedLine(type, target));
  }

  async removeRelation(
    path: string,
    type: RelationType,
    targets: readonly string[],
  ): Promise<void> {
    if (!this.knownRelation(type)) return;
    const shown = targets[0];

    if (this.editRelations(path, type, (fm) => withoutRelation(fm, type, targets)) && shown)
      this.maybeHistory(path, "relation", relationRemovedLine(type, shown));
  }

  /**
   * Mirrors the vault adapter: a file named after the title, numbered past a name already taken,
   * with the whole title in the `title` key when the file name could not hold it exactly.
   */
  private cardPath(folder: string, title: string, except?: string): string {
    const prefix = folder ? `${folder}/` : "";
    const taken = (p: string) =>
      p !== except && [...this.files.keys()].some((k) => k.toLowerCase() === p.toLowerCase());
    let n = 0;
    while (taken(`${prefix}${cardFileName(title, n)}`)) n++;
    return `${prefix}${cardFileName(title, n)}`;
  }

  async createCard(rawTitle: string, status: string): Promise<string> {
    const title = normalizeTitle(rawTitle);
    if (!title) throw new Error("A card needs a title.");
    const path = this.cardPath(this.config.cardFolder, title);
    const exact = sameTitle(basename(path), title);
    this.files.set(path, {
      basename: basename(path),
      fm: {
        type: "task",
        status,
        created: "2026-06-13",
        ...(exact ? {} : { [TITLE_KEY]: title }),
      },
      body: "",
    });
    return path;
  }

  async addSubcard(parentPath: string, title: string): Promise<string> {
    const status = String(this.entry(parentPath).fm.status ?? "todo");
    const childPath = await this.createCard(title, status);
    this.entry(parentPath).body = addSubcard(this.entry(parentPath).body, basename(childPath));
    return childPath;
  }

  async setColumns(columns: ColumnDef[]): Promise<void> {
    this.config = { ...this.config, columns };
  }

  /** Every note here is written as plain text nothing reads two ways; only a missing one is refused. */
  async checkWritable(path: string): Promise<void> {
    this.entry(path);
  }

  async checkMove(): Promise<void> {}

  async prepareRename(path: string, newTitle: string, options: { retry?: boolean } = {}) {
    this.entry(path);
    return () => this.renameCard(path, newTitle, options);
  }

  async checkBoardNote(): Promise<void> {}

  async rememberPriorities(values: string[]): Promise<void> {
    const merged = mergePriorities(this.config.priorities, values);
    if (merged === null) return;
    this.config = { ...this.config, priorities: serializePriorities(merged) ?? [] };
  }

  async deleteCard(path: string): Promise<void> {
    this.files.delete(path);
    this.emitFileOp({ kind: "delete", path });
  }

  async renameCard(
    path: string,
    newTitle: string,
    options: { retry?: boolean } = {},
  ): Promise<string> {
    const e = this.entry(path);
    const title = normalizeTitle(newTitle);
    if (!title) return path; // blank title — no-op, per the CardRepository contract
    // Mirrors the vault adapter: the file follows the title, the `title` key holds what the file
    // name cannot, and a title a heading board reads from the heading is written back there.
    const { title: current, source } = this.resolveTitle(e);
    // Unchanged is no write, unless a save that failed halfway is being retried.
    if (sameTitle(title, current) && (!options.retry || source === "heading")) return path;
    if (source === "heading") {
      const outcome = retitleHeading(e.body, current, title);
      if (!("text" in outcome)) throw new Error(`A heading cannot hold "${title}".`);
      e.body = outcome.text;
      return path;
    }
    const shadowed =
      resolveTitle(e.basename, {}, e.body, this.config.titleMode).source === "heading";
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const dest = this.cardPath(folder, title, path);
    const keyed = shadowed || !sameTitle(basename(dest), title);
    if (keyed) e.fm[TITLE_KEY] = title;
    this.moveFile(path, dest);
    if (!keyed && source === "frontmatter") delete e.fm[TITLE_KEY];
    return dest;
  }

  /** Move a note the way Obsidian's link-aware rename does, links and file op included. */
  private moveFile(path: string, dest: string): void {
    if (dest === path) return;
    const e = this.entry(path);
    // Move the map entry under its new basename — the one the destination path actually got, which
    // a collision suffixes (`New` landing beside an existing `New.md` becomes `New 1`)...
    const oldBase = e.basename;
    const newBase = basename(dest);
    e.basename = newBase;
    this.files.delete(path);
    this.files.set(dest, e);
    // ...and rewrite every inbound `[[OldBasename]]` wikilink to THAT name, so a suffixed rename
    // links to the card that moved rather than to the one it collided with (mirrors Obsidian's
    // link-aware fileManager.renameFile, keeping buildBoard's `## Subtasks` graph correct).
    for (const other of this.files.values()) {
      other.body = rewriteWikilinks(other.body, oldBase, newBase);
      // The adapter rewrites a link inside another card's `title` too; Obsidian's rename does not.
      const title = other.fm[TITLE_KEY];
      if (typeof title === "string")
        other.fm[TITLE_KEY] = retargetTitleLinks(title, (link) => link === oldBase, newBase);
    }
    // The vault reports the plugin's own file operations too, so the fake does the same — that is
    // what makes a test cover the in-app path and the listener path running over each other.
    this.emitFileOp({ kind: "rename", from: path, to: dest });
  }

  /** Stands in for a desktop vault; set to `null` to act like one with no filesystem path. */
  vaultBasePath: string | null = "/vault";

  absolutePath(path: string): string | null {
    return this.vaultBasePath === null ? null : `${this.vaultBasePath}/${path}`;
  }

  /** The click each `openCard` carried, same order as `opened` — undefined where it carried none. */
  readonly openedWith: (MouseEvent | undefined)[] = [];

  async openCard(path: string, evt?: MouseEvent): Promise<void> {
    this.opened.push(path);
    this.openedWith.push(evt);
  }

  /**
   * What the vault's notes already use. Free for a test to set; the real adapter reads it from
   * Obsidian's metadata index.
   */
  propertyNames: PropertyNamesInUse = { inCardFolder: [], elsewhere: [] };

  /** Set by a test that wants the vault to refuse the question. */
  propertyNamesFails = false;

  /** How many times the panel asked what the vault uses. */
  propertyNamesAsked = 0;

  propertyNamesInUse(): Promise<PropertyNamesInUse> {
    this.propertyNamesAsked++;
    return this.propertyNamesFails
      ? Promise.reject(new Error("no metadata"))
      : Promise.resolve(this.propertyNames);
  }

  /** Every live suggester, by the input it is attached to. The fake has no popup to show. */
  readonly suggests = new Map<HTMLInputElement, SuggestSource>();

  attachSuggest(input: HTMLInputElement, source: SuggestSource): () => void {
    this.suggests.set(input, source);
    return () => {
      if (this.suggests.get(input) === source) this.suggests.delete(input);
    };
  }

  /** The suggester on `input`; throws when there is none, so a test cannot read a missing one. */
  suggestOn(input: HTMLElement): SuggestSource {
    const source = input instanceof HTMLInputElement && this.suggests.get(input);
    if (!source) throw new Error("no suggester on that input");
    return source;
  }

  /** A bare `type="search"` input standing in for `SearchComponent`, clear button aside. */
  mountSearch(container: HTMLElement, onChange: (value: string) => void): SearchField {
    const input = container.ownerDocument.createElement("input");
    input.type = "search";
    input.addEventListener("input", () => onChange(input.value));
    container.append(input);
    return {
      input,
      setValue: (value) => {
        input.value = value;
      },
      remove: () => input.remove(),
    };
  }

  // The real adapters, drawing on the fakes in obsidianFake.ts, so the board's tests press the
  // same listeners the app does and see the icons the app would draw.
  readonly mountButton = mountButton;
  readonly mountIconButton = mountIconButton;
  readonly mountDropdown = mountDropdown;
  readonly mountProgressBar = mountProgressBar;
  readonly drawIcon = drawIcon;

  /** Every link `followLink` followed, with the note it was resolved against, in order. */
  readonly followed: { linktext: string; sourcePath: string }[] = [];

  followLink(evt: MouseEvent, sourcePath: string, beforeOpen?: () => void): boolean {
    const target = evt.target instanceof Element ? evt.target : null;
    const linktext = vaultLinktext(target?.closest("a")?.getAttribute("href") ?? null);
    if (linktext === null) return false;
    evt.preventDefault();
    beforeOpen?.();
    this.followed.push({ linktext, sourcePath });
    return true;
  }

  /**
   * Set to draw links as the app's renderer does, as anchors a test can click or audit. Off, the
   * renderer shows the Markdown it was handed, which is what most tests want to read.
   */
  drawLinks = false;

  renderMarkdown(el: HTMLElement, markdown: string): () => void {
    if (!this.drawLinks) {
      el.textContent = markdown;
    } else {
      el.replaceChildren();
      for (const part of markdown.split(/(\[\[[^\]]+\]\]|\[[^\]]*\]\([^)]*\))/)) {
        const wiki = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(part);
        const inline = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(part);
        if (!wiki && !inline) {
          el.append(part);
          continue;
        }
        const a = el.ownerDocument.createElement("a");
        a.setAttribute("href", wiki ? (wiki[1] ?? "") : (inline?.[2] ?? ""));
        a.textContent = wiki ? (wiki[2] ?? wiki[1] ?? "") : (inline?.[1] ?? "");
        el.append(a);
      }
    }
    return () => {
      el.textContent = "";
    };
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  onFileOp(cb: (op: FileOp) => void): () => void {
    this.fileOpListeners.add(cb);
    return () => this.fileOpListeners.delete(cb);
  }

  /** Every notice the board raised, in order. */
  notices: { message: string; tone: "success" | "error" }[] = [];
  showNotice(message: string, tone: "success" | "error"): void {
    this.notices.push({ message, tone });
  }

  /** Every confirm the board asked for, in order; `answerConfirm` decides each answer. */
  confirms: ConfirmRequest[] = [];
  answerConfirm: (request: ConfirmRequest) => boolean | Promise<boolean> = () => true;
  async confirm(request: ConfirmRequest): Promise<boolean> {
    this.confirms.push(request);
    return this.answerConfirm(request);
  }

  /** Every card the board asked to delete through the prompt; `answerDelete` decides each. */
  deletePrompts: string[] = [];
  answerDelete: (path: string) => boolean | Promise<boolean> = () => true;
  async promptDeleteCard(path: string): Promise<boolean> {
    this.deletePrompts.push(path);
    if (!(await this.answerDelete(path))) return false;
    await this.deleteCard(path);
    return true;
  }

  /** The column the "Edit column" dialog was last opened on, and what saving it calls. */
  columnEditor: { column: ColumnDef; save: (patch: ColumnPatch) => void } | null = null;
  editColumn(column: ColumnDef, onSave: (patch: ColumnPatch) => void): void {
    this.columnEditor = { column, save: onSave };
  }

  /** Every menu the board asked for, in order. */
  menus: { rows: readonly MenuRow[]; at: MenuAnchor }[] = [];
  /**
   * Records the menu and draws a bare stand-in for it (`role="menu"`, one button per action,
   * `menuitemradio` with `aria-checked` for a choice) in the anchor's document, so a test picks a
   * row the way a person would. A pick or a newer menu removes it.
   */
  showMenu(rows: readonly MenuRow[], at: MenuAnchor): void {
    this.menus.push({ rows, at });
    const doc = "event" in at ? (at.event.target as Node).ownerDocument! : at.below.ownerDocument;
    doc.querySelector("[data-fake-menu]")?.remove();
    const menu = doc.body.appendChild(doc.createElement("div"));
    menu.setAttribute("role", "menu");
    menu.setAttribute("data-fake-menu", "");
    for (const row of rows) {
      if (row === "separator") {
        menu.appendChild(doc.createElement("hr"));
      } else if ("label" in row) {
        menu.appendChild(doc.createElement("div")).textContent = row.label;
      } else {
        const b = menu.appendChild(doc.createElement("button"));
        b.textContent = row.title;
        b.disabled = !!row.disabled;
        if (row.warning) b.setAttribute("data-warning", "");
        if (row.checked === undefined) b.setAttribute("role", "menuitem");
        else {
          b.setAttribute("role", "menuitemradio");
          b.setAttribute("aria-checked", String(row.checked));
        }
        b.addEventListener("click", (evt) => {
          menu.remove();
          row.onClick(evt);
        });
      }
    }
  }

  /** test helper: simulate an external change */
  notify() {
    for (const cb of this.listeners) cb();
  }

  /** test helper: simulate a rename/move/delete done outside the board (explorer, other plugin) */
  notifyFileOp(op: FileOp) {
    this.emitFileOp(op);
  }

  private emitFileOp(op: FileOp) {
    for (const cb of this.fileOpListeners) cb(op);
  }
}

function basename(path: string): string {
  return path.split("/").pop()!.replace(/\.md$/i, "");
}

/** Rewrite `[[old]]` / `[[old|alias]]` / `[[old#heading]]` wikilink targets to `new`, by basename. */
function rewriteWikilinks(body: string, oldBase: string, newBase: string): string {
  return body.replace(/\[\[([^\]]+)\]\]/g, (whole, inner: string) => {
    const [targetAndHash, ...aliasParts] = inner.split("|");
    if (targetAndHash === undefined) return whole;
    const [target, hash] = targetAndHash.split("#", 2);
    if (target === undefined) return whole;
    const t = target.trim();
    const tBase = t.split("/").pop()!.replace(/\.md$/i, "");
    if (tBase !== oldBase) return whole;
    const folder = t.includes("/") ? t.slice(0, t.lastIndexOf("/") + 1) : "";
    const rebuilt = folder + newBase + (hash !== undefined ? "#" + hash : "");
    return `[[${rebuilt}${aliasParts.length ? "|" + aliasParts.join("|") : ""}]]`;
  });
}
