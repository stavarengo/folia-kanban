// Naming a card's file after its title: where a new card goes, and what a retitle writes. Every
// step is ordered so that a failure halfway never costs the title that was typed.

import type { App, TFile } from "obsidian";
import { FileSystemAdapter, normalizePath } from "obsidian";
import {
  TITLE_KEY,
  cardFileName,
  resolveTitle,
  retitleHeading,
  sameTitle,
  type HeadingRetitle,
} from "../model/cardTitle";
import { setDescription } from "../model/card";
import { retargetTitleLinks } from "../model/titleMarkdown";
import { dateOnly } from "../model/dates";
import { baseName } from "../model/pathOps";
import { PartlyWritten } from "../model/repo";
import type { TitleMode } from "../model/types";
import { ambiguousCaseMessage, type ResolvedBoardConfig } from "./boardConfig";
import { failure, unwritten } from "./failures";
import { parseFrontmatter } from "./frontmatter";
import type { CardNote } from "./cardNotes";
import type { NoteWriter } from "./noteWriter";
import { pathTaken } from "./pathTaken";
import { linkTextTo, resolveLink } from "./vaultLinks";

// Windows refuses a whole path over 260 characters, counted in UTF-16 units. A card's whole path,
// `.md` and the number that tells two notes apart included, stays within this.
const PATH_CHARS = 240;
/** The least room a folder must leave for a card's name, before its extension. */
const SHORTEST_NAME = 20;
const EXTENSION = ".md";

/** What these writes go through: the vault, and the writer that marks them as the board's own. */
export interface CardFiles {
  app: App;
  writer: NoteWriter;
}

/** Whether the note at `path` is named with exactly `title`, so nothing else has to hold it. */
function namedExactly(path: string, title: string): boolean {
  return sameTitle(baseName(path).replace(/\.md$/i, ""), title);
}

/**
 * Where a card titled `title` goes in `folder`: a file named after the title, cut to what a path
 * can hold on this computer, and numbered past a name already taken. `except` is the card's own
 * path when it is the one being renamed.
 */
function cardPath(app: App, folder: string, title: string, except?: string): string {
  const adapter = app.vault.adapter;
  const vaultPath = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
  const room =
    PATH_CHARS - (vaultPath ? vaultPath.length + 1 : 0) - (folder ? folder.length + 1 : 0);
  if (room < SHORTEST_NAME + EXTENSION.length) {
    throw new Error(
      `The folder "${folder || vaultPath}" has too long a path to hold a card: a note's whole path can have ${PATH_CHARS} characters here, and this folder leaves ${Math.max(room, 0)} for the file name. Move the folder somewhere with a shorter path.`,
    );
  }
  const taken = pathTaken(app.vault, except);
  for (let n = 0; ; n++) {
    const path = normalizePath(`${folder}/${cardFileName(title, n, room)}`);
    if (!taken(path)) return path;
  }
}

/**
 * Write a new card's note into the board's card folder and answer with its path. `title` is
 * already normalized. Either the card is made whole or nothing is left behind.
 */
export async function createCardNote(
  { app, writer }: CardFiles,
  config: ResolvedBoardConfig,
  card: { title: string; status: string },
): Promise<string> {
  if (!card.title) throw new Error("A card needs a title.");
  // Creating the folder as written would only add one more spelling beside the ones already there.
  if (config.cardFolderCaseMatches.length > 1) throw new Error(ambiguousCaseMessage(config));
  // Named first, so a folder with no room for the name is refused before it is made.
  const path = cardPath(app, config.cardFolder, card.title);
  if (!app.vault.getAbstractFileByPath(config.cardFolder))
    await app.vault.createFolder(config.cardFolder).catch(() => {});
  // Create the note first, then let Obsidian serialize the frontmatter — never hand-build
  // YAML (an odd column id / title could otherwise produce malformed frontmatter).
  const file = await writer.create(path).catch((e: unknown) => {
    throw unwritten(app, e);
  });
  try {
    await writer.processFrontMatter(file.path, (fm) => {
      fm["type"] = "task";
      fm["status"] = card.status;
      fm["created"] = dateOnly();
      if (!namedExactly(path, card.title)) fm[TITLE_KEY] = card.title;
    });
  } catch (e) {
    // A note without its fields is not the card that was asked for, and one without its `title`
    // has lost whatever the file name could not hold. It is taken back, so nothing half-made
    // stays behind and the caller's next try starts clean.
    const left = await app.fileManager.trashFile(file).then(
      () => "",
      () => ` An unfinished note was left at ${path}.`,
    );
    throw new Error(`The card could not be written: ${failure(app, e)}.${left}`, { cause: e });
  }
  return path;
}

/** Move the note to `dest`, link-aware. `keyed` says the new title is already in its `title` key. */
async function moveNote(
  { app, writer }: CardFiles,
  file: TFile,
  dest: string,
  keyed: boolean,
): Promise<void> {
  if (dest === file.path) return;
  const name = file.name;
  writer.markWrite(file.path);
  writer.markWrite(dest);
  try {
    // fileManager.renameFile rewrites inbound [[links]] (the parent's ## Subtasks link survives).
    await app.fileManager.renameFile(file, dest);
  } catch (e) {
    if (!keyed) throw unwritten(app, e);
    throw new PartlyWritten(
      `The title was saved, but the file could not be renamed to match: ${failure(app, e)}. It is still called ${name}. Try again to rename it.`,
      { cause: e },
    );
  }
}

/**
 * Take away the `title` key that held `was`, now that the file name holds the new title. Only
 * that very title is removed: one another writer put there since is theirs, and is kept.
 */
async function dropTitleKey({ app, writer }: CardFiles, path: string, was: string): Promise<void> {
  const holdsOld = (value: unknown) => typeof value === "string" && sameTitle(value.trim(), was);
  const name = baseName(path);
  let outcome: { changed: boolean; before: unknown };
  try {
    outcome = await writer.editKey(path, TITLE_KEY, (value) =>
      holdsOld(value) ? undefined : value,
    );
  } catch (e) {
    const why = failure(app, e);
    // A refusal already ends by saying to try again once the note is put right.
    const retry = /try again$/i.test(why) ? "" : " Try again.";
    throw new PartlyWritten(
      `The file is now called ${name}, but the note's old \`title\` property could not be removed, so the card still shows it: ${why}.${retry}`,
      { cause: e },
    );
  }
  if (outcome.changed || outcome.before === undefined) return;
  const now = typeof outcome.before === "string" ? outcome.before : JSON.stringify(outcome.before);
  throw new PartlyWritten(
    `The file is now called ${name}, but the note's \`title\` property was changed to "${now}" while the title was being saved. It was kept, so the card shows it. Save the title again to replace it.`,
  );
}

/** Why a heading could not take a title, in the words the field shows. */
function headingRefusal(outcome: Exclude<HeadingRetitle, { text: string }>, title: string): string {
  if (outcome.refused === "unreadable") {
    const read =
      outcome.readsAs === null
        ? "the board would not read it as the title"
        : `the board would read it as "${outcome.readsAs}"`;
    return `This board reads a card's title from the first heading of its note, and a heading cannot hold "${title}": ${read}. Nothing was written.`;
  }
  return outcome.found === null
    ? "The note's heading was removed while the title was being saved, so nothing was written. Save the title again and the file will be named after it."
    : `The note's heading was changed to "${outcome.found}" while the title was being saved, so nothing was written. Save the title again to replace it.`;
}

/**
 * Write `title` over the heading the title `was` is read from, or refuse and write nothing. With
 * `checkedAfter`, only refuse: the heading is judged on the note as that edit leaves it and the
 * note asked, and nothing is written.
 */
async function retitleInHeading(
  { app, writer }: CardFiles,
  path: string,
  { was, title }: { was: string; title: string },
  checkedAfter?: (text: string) => string,
): Promise<void> {
  // The heading is judged inside the write, on the text the write is made on: a heading another
  // writer changed or removed since the title was read is refused there, not written over.
  const seen: { outcome: HeadingRetitle | null } = { outcome: null };
  const edit = (text: string) => {
    seen.outcome = retitleHeading(text, was, title);
    return "text" in seen.outcome ? seen.outcome.text : text;
  };
  await (
    checkedAfter
      ? writer.checkBody(path, (text) => edit(checkedAfter(text)))
      : writer.editBody(path, edit)
  ).catch((e: unknown) => {
    throw unwritten(app, e);
  });
  if (seen.outcome === null || "text" in seen.outcome) return;
  // Nothing was written, so a change arriving now is somebody else's and must reload the board.
  if (!checkedAfter) writer.forgetWrite(path);
  throw new Error(headingRefusal(seen.outcome, title));
}

/** A card whose `title` links to the note being renamed, as it was read before the move. */
interface TitleLinks {
  title: string;
  path: string;
  /** The linkpaths in that title that reach the note. */
  linkpaths: Set<string>;
}

/**
 * The other cards whose `title` holds a `[[link]]` to `file`. Read before the file moves:
 * afterwards those links name nothing. Obsidian's own link-aware rename does not look inside a
 * property's text, so these are the board's to keep.
 *
 * A card whose frontmatter cannot be read is passed over, like one whose note cannot be (see the
 * repository's `cards`): a title that cannot be read cannot be rewritten either, and another card's
 * trouble is no reason this one's retitle gives for failing.
 */
function titleLinksTo(app: App, file: TFile, cards: readonly CardNote[]): Map<TFile, TitleLinks> {
  const found = new Map<TFile, TitleLinks>();
  for (const { file: card, text } of cards) {
    if (card === file || !text.includes("[[")) continue;
    let title: unknown;
    try {
      title = parseFrontmatter(text)[TITLE_KEY];
    } catch {
      // A note whose frontmatter cannot be read has no title to hold a link.
      continue;
    }
    if (typeof title !== "string") continue;
    const linkpaths = new Set<string>();
    retargetTitleLinks(
      title,
      (linkpath) => {
        if (resolveLink(app, linkpath, card.path) === file.path) linkpaths.add(linkpath);
        return false;
      },
      "",
    );
    if (linkpaths.size > 0) found.set(card, { title, path: card.path, linkpaths });
  }
  return found;
}

/**
 * Point the links in one card's title at `dest`, and say how it went: `"changed"` for a title
 * that is no longer the one the links were read from, `"moved"` for a card that is no longer the
 * note at the path they were read in, and the reason for a write that failed.
 *
 * Only that very title is rewritten, and only where the card still is. By now the old name is
 * free, so the same linkpath in a title written since may name a new note of that name, and read
 * from another folder it may name a different note altogether: rewriting it would point somebody
 * else's link at the card that moved. All of it is judged inside the write, on the note the write
 * is made on. A check made before it says nothing about a card moved while the write was waiting.
 */
async function retargetOne(
  { app, writer }: CardFiles,
  dest: string,
  card: TFile,
  seen: TitleLinks,
): Promise<"done" | "changed" | "moved" | { failed: string }> {
  const moved = () => card.path !== seen.path || app.vault.getFileByPath(seen.path) !== card;
  // Asked first as well: a write addressed to a path the card has left would only fail to find it.
  if (moved()) return "moved";
  const judged: { kept: "changed" | "moved" | null } = { kept: null };
  try {
    await writer.editKey(seen.path, TITLE_KEY, (value) => {
      judged.kept = moved() ? "moved" : value !== seen.title ? "changed" : null;
      return judged.kept !== null
        ? value
        : retargetTitleLinks(
            seen.title,
            (linkpath) => seen.linkpaths.has(linkpath),
            linkTextTo(app, dest, seen.path),
          );
    });
  } catch (e) {
    return { failed: failure(app, e) };
  }
  return judged.kept ?? "done";
}

/** What is said of the cards whose title links were left alone, for one card or for several. */
function leftAlone(why: "changed" | "moved", cards: readonly string[]): string {
  const [only] = cards;
  const one = cards.length === 1 && only !== undefined;
  const names = cards.join(", ");
  const happened =
    why === "changed"
      ? one
        ? `the title of ${only} was changed while that was being saved, so the link to the card in it was left alone`
        : `the titles of ${names} were changed while that was being saved, so the links to the card in them were left alone`
      : one
        ? `${only} was moved or replaced while that was being saved, so the link to the card in its title was left alone`
        : `${names} were moved or replaced while that was being saved, so the links to the card in their titles were left alone`;
  return `The card was retitled, but ${happened}. Check ${one ? "that title" : "those titles"} by hand.`;
}

/** Point the title links collected by {@link titleLinksTo} at the file's new path. */
async function retargetTitleLinksTo(
  files: CardFiles,
  dest: string,
  links: ReadonlyMap<TFile, TitleLinks>,
): Promise<void> {
  const stale: string[] = [];
  const left: Record<"changed" | "moved", string[]> = { changed: [], moved: [] };
  let why = "";
  for (const [card, seen] of links) {
    const outcome = await retargetOne(files, dest, card, seen);
    if (outcome === "done") continue;
    // A card that moved is named as it was read: its file may have another name by now.
    if (outcome === "moved") left.moved.push(baseName(seen.path));
    else if (outcome === "changed") left.changed.push(card.name);
    else {
      stale.push(card.name);
      why = outcome.failed;
    }
  }
  const unfinished: string[] = [];
  if (stale.length > 0)
    unfinished.push(
      `The card was retitled, but the link to it in the title of ${stale.join(", ")} could not be updated: ${why}. Edit ${stale.length === 1 ? "that title" : "those titles"} by hand.`,
    );
  for (const kind of ["changed", "moved"] as const)
    if (left[kind].length > 0) unfinished.push(leftAlone(kind, left[kind]));
  if (unfinished.length > 0) throw new PartlyWritten(unfinished.join(" "));
}

/** One failure for everything a retitle left unfinished, so that none of it goes unsaid. */
function allUnfinished(failures: readonly Error[]): Error {
  const [only] = failures;
  if (only !== undefined && failures.length === 1) return only;
  return new PartlyWritten(failures.map((e) => e.message).join(" "), { cause: failures });
}

/** What a retitle is told beyond the card and its new title. */
export interface RetitleOptions {
  titleMode: TitleMode;
  /** See `CardRepository.renameCard`: carry the retitle out even when the title reads as unchanged. */
  retry: boolean;
  /** The board's cards, whose titles may link to the one being renamed. */
  cards: () => Promise<readonly CardNote[]>;
  /** See `CardRepository.prepareRename`: the description that is written before the retitle. */
  description: string | undefined;
}

/** The vault path of the folder a note sits in; `""` for the vault's own folder. */
function folderOf(file: TFile): string {
  const folder = file.parent === null ? "" : file.parent.path;
  return folder === "/" ? "" : folder;
}

/** A retitle worked out and asked of every note it writes: writing it answers with the card's path. */
type Retitle = () => Promise<string>;

/**
 * Name the file after `title`, keeping in the `title` key what the file name cannot hold. `was`
 * is the title that key holds now, when the card's title is read from it.
 */
async function prepareRename(
  files: CardFiles,
  file: TFile,
  title: string,
  { text, was, titleMode, cards }: { text: string; was: string | null } & RetitleOptions,
): Promise<Retitle> {
  const { app, writer } = files;
  // On a `card-title: heading` board a note's first heading is read as its title once the `title`
  // key is gone, so there the key stays for as long as the note has a heading.
  const shadowed = resolveTitle(file.basename, {}, text, titleMode).source === "heading";
  const dest = cardPath(app, folderOf(file), title, file.path);
  // The file follows the title. The `title` key exists only while the file name cannot spell the
  // title: a link, a character a file name refuses, or a name another note already has.
  const keyed = shadowed || !namedExactly(dest, title);
  const drops = !keyed && was !== null;
  const links = titleLinksTo(app, file, dest === file.path ? [] : await cards());
  // Every note the retitle writes is asked before the file moves: this card when its `title` key
  // is set or taken away, and the cards whose titles link to it. A key that could not be taken
  // away after the move would leave the card renamed and still showing its old title.
  if (keyed) await writer.checkWritable(file.path, { [TITLE_KEY]: title });
  if (drops) await writer.checkWritable(file.path);
  for (const card of links.keys()) await writer.checkWritable(card.path);
  return async () => {
    // Each order is the one a failure halfway leaves readable. A title the key holds is written
    // before the file moves, so the note never shows a title cut down to its file name; a key no
    // longer needed goes after the move, so the note keeps its old title until the new one is in.
    if (keyed) {
      await writer.writeFrontmatter(file.path, { [TITLE_KEY]: title }).catch((e: unknown) => {
        throw unwritten(app, e);
      });
    }
    await moveNote(files, file, dest, keyed);
    // Both steps are tried whatever the other does, and everything left unfinished is reported
    // together: a retry finds the file already moved and the stale links no longer findable, so
    // this is the one time they can be named.
    const unfinished: Error[] = [];
    const kept = (e: unknown) =>
      void unfinished.push(e instanceof Error ? e : new Error(String(e)));
    await retargetTitleLinksTo(files, dest, links).catch(kept);
    if (drops && was !== null) await dropTitleKey(files, dest, was).catch(kept);
    if (unfinished.length > 0) throw allUnfinished(unfinished);
    return dest;
  };
}

/**
 * Work out how the card in `file` takes the title `title` (already normalized, not blank), and ask
 * every note that writes before writing any: whatever refuses the retitle refuses it here, with
 * nothing written. The retitle answers with the card's path afterwards, and writes nothing when
 * that is the title it has, unless this is a retry.
 *
 * The card is judged as it reads once `options.description` is written. A description decides
 * whether the note still has the heading its title is read from, and so whether the retitle
 * rewrites a heading or renames the file.
 */
export async function prepareRetitle(
  files: CardFiles,
  file: TFile,
  title: string,
  options: RetitleOptions,
): Promise<Retitle> {
  const { description } = options;
  const first =
    description === undefined ? undefined : (t: string) => setDescription(t, description);
  const text =
    first === undefined
      ? await files.app.vault.cachedRead(file)
      : await files.writer.checkBody(file.path, first);
  const { title: current, source } = resolveTitle(
    file.basename,
    parseFrontmatter(text),
    text,
    options.titleMode,
  );
  // A heading holds its title whole, so there a save that failed left nothing half done.
  const retried = options.retry && source !== "heading";
  if (sameTitle(title, current) && !retried) return () => Promise.resolve(file.path);
  if (source === "heading") {
    const heading = { was: current, title };
    await retitleInHeading(files, file.path, heading, first ?? ((unchanged) => unchanged));
    return async () => {
      await retitleInHeading(files, file.path, heading);
      return file.path;
    };
  }
  const was = source === "frontmatter" ? current : null;
  return prepareRename(files, file, title, { ...options, text, was });
}
