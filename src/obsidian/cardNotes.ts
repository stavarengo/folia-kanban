import type { App } from "obsidian";
import { TFile, TFolder, Vault, parseFrontMatterTags } from "obsidian";
import type { Card, CardFrontmatter, ContextConfig, TitleMode } from "../model/types";
import { cardStats, parseSubtasks } from "../model/card";
import { splitFrontmatter } from "../model/noteProperties";
import { CONTEXT_NOTE_BASENAME, resolveTitle } from "../model/cardTitle";
import { ContextFrontmatterSchema, DataCorruptionError, decode } from "../model/schemas";
import { readNote } from "./failures";
import { parseFrontmatter } from "./frontmatter";
import { isBoardFrontmatter } from "./viewMode";

/** The per-context config note (#14). Lives inside a context subfolder; read-only for the plugin. */
export const CONTEXT_NOTE = `${CONTEXT_NOTE_BASENAME}.md`;

/** A card's note, with the text it was told apart from a board's by. */
export interface CardNote {
  file: TFile;
  text: string;
}

/**
 * Whether a note is a board's, by either of the two readings of it: the metadata cache, or its
 * text read the way Obsidian reads properties. The cache lags a write by a tick and has nothing yet
 * for a note it has not indexed, and the text can be a write ahead of it; a note that either one
 * makes a board is one. YAML that cannot be parsed is no properties to Obsidian either.
 */
function isBoardNote(app: App, file: TFile, text: string): boolean {
  if (isBoardFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter)) return true;
  try {
    return isBoardFrontmatter(parseFrontmatter(text));
  } catch {
    return false;
  }
}

/**
 * Every note under the card folder that is a card: not a context note, and not a board's note,
 * this board's or any other. A board note configures a board, the folder it takes its cards from
 * included. As a card of the board whose folder holds it, it would be written by everything that
 * writes a card, agent access too, and what that other board reads would change with it.
 *
 * This board's own note is told apart by its path, which no cache can get wrong; another board's
 * by `isBoardNote`. Every list of a board's cards comes from here. A note that cannot be read fails
 * the list, unless `skipUnreadable` passes it over.
 */
export async function cardNotesIn(
  app: App,
  folder: TFolder,
  boardPath: string,
  { skipUnreadable = false }: { skipUnreadable?: boolean } = {},
): Promise<CardNote[]> {
  const files: TFile[] = [];
  Vault.recurseChildren(folder, (child) => {
    if (
      child instanceof TFile &&
      child.extension === "md" &&
      child.path !== boardPath &&
      child.name !== CONTEXT_NOTE
    )
      files.push(child);
  });
  const notes: CardNote[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = await readNote(app, file);
    } catch (e) {
      if (skipUnreadable) continue;
      throw e;
    }
    if (!isBoardNote(app, file, text)) notes.push({ file, text });
  }
  return notes;
}

export function readCard(app: App, { file: f, text }: CardNote, titleMode: TitleMode): Card {
  let fm = frontmatterOf(app, f);
  if (Object.keys(fm).length === 0) {
    try {
      fm = parseFrontmatter(text);
    } catch (e) {
      // §17: surface which card is corrupt instead of silently dropping its fields.
      throw new DataCorruptionError(`Card "${f.path}" has invalid frontmatter`, { cause: e });
    }
  }
  const subItems = parseSubtasks(text);
  const childLinks = subItems
    .filter((s) => s.kind === "card" && s.link)
    .map((s) => s.link ?? "")
    .filter((l) => l !== "");
  const { title, source } = resolveTitle(f.basename, fm, text, titleMode);
  const bodyTags = bodyTagsOf(app, f);
  return {
    path: f.path,
    basename: f.basename,
    title,
    titleSource: source,
    frontmatter: fm,
    childLinks,
    subItems,
    stats: cardStats(text),
    ...(bodyTags.length > 0 ? { bodyTags } : {}),
    // Always set, even empty: an absent field makes the model read `tags` as written.
    frontmatterTags: (parseFrontMatterTags(fm) ?? []).map((t) => t.replace(/^#/, "")),
  };
}

function frontmatterOf(app: App, file: TFile): CardFrontmatter {
  const cached = app.metadataCache.getFileCache(file)?.frontmatter;
  return cached ?? {};
}

/**
 * The tags Obsidian read out of a note's body, `#` stripped, in the order they appear.
 *
 * Read from the metadata cache and nowhere else, deliberately: which `#word` in a body is a tag
 * is Obsidian's own lexer's answer (code fences, inline code, the character set, escapes), and a
 * regex here would be a second, quietly different answer — which is the very drift this fix
 * exists to close. So a note with no cache entry yet contributes no body tags, unlike its
 * frontmatter (which `readCard` re-parses from the text when the cache has nothing).
 */
function bodyTagsOf(app: App, file: TFile): string[] {
  const tags = app.metadataCache.getFileCache(file)?.tags ?? [];
  const out: string[] = [];
  for (const t of tags) {
    const tag = t.tag.replace(/^#/, "");
    if (tag !== "") out.push(tag);
  }
  return out;
}

/**
 * Each immediate subfolder of the card folder is a context. An optional `_context.md` inside it
 * supplies the display name / color / label / body; a subfolder without the note still counts as a
 * context (name = folder), so its cards can be filtered by `context:` even before it's configured.
 */
export async function readContexts(
  app: App,
  folderPath: string,
): Promise<Record<string, ContextConfig>> {
  const root = app.vault.getFolderByPath(folderPath);
  const out: Record<string, ContextConfig> = {};
  if (root === null) return out;
  for (const child of root.children) {
    if (!(child instanceof TFolder)) continue;
    out[child.name] = await readContext(app, child);
  }
  return out;
}

async function readContext(app: App, child: TFolder): Promise<ContextConfig> {
  const folder = child.name;
  const note = child.children.find((f) => f instanceof TFile && f.name === CONTEXT_NOTE);
  if (!(note instanceof TFile)) return { name: folder, body: "", folder };
  const text = await readNote(app, note);
  const fm = decode(
    ContextFrontmatterSchema,
    parseFrontmatter(text),
    `context config (${note.path})`,
  );
  const cn = fm["context-name"];
  const name = cn !== undefined && cn.trim() ? cn : folder;
  const color = fm["color"] !== undefined && fm["color"].trim() ? fm["color"] : undefined;
  const label = fm["label"] !== undefined && fm["label"].trim() ? fm["label"] : undefined;
  return {
    name,
    ...(color !== undefined ? { color } : {}),
    ...(label !== undefined ? { label } : {}),
    body: splitFrontmatter(text).body,
    folder,
  };
}
