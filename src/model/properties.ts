// The frontmatter keys Folia Kanban gives a meaning of its own — the note format the README
// documents — written down once. Everything that used to keep its own copy of this knowledge reads
// it from here: the keys a relationship type may not take over (`relationships.ts`), the keys the
// detail panel edits through a dedicated control (`ui/CardDetail.tsx`), the keys an agent is
// refused when it writes properties by hand (`mcp/cardTools.ts`), and the typed fields of
// `CardFrontmatter` (`types.ts`, checked against this list by the compiler).
//
// It is also what the detail panel's property-name suggestions offer first: the plugin's own
// vocabulary, before the board's and the vault's. A key that only some of those places knew about
// was a key the others silently ignored, which is the drift this list exists to end.

/** Where a key is written: on a card note, or on the board note that lists the cards. */
type PropertyScope = "card" | "board";

/** One key Folia Kanban understands, with everything the plugin knows about it. */
interface FoliaProperty {
  key: string;
  /**
   * Other spellings the plugin reads for this key, such as `card_folder`. A spelling read is a
   * spelling refused: everything said here of the key holds for each of them.
   */
  aliases?: readonly string[];
  scope: PropertyScope;
  /**
   * True when the card detail panel edits this key through a control of its own. Such a key is
   * never added as a generic property row — there would be two conflicting ways to write it.
   */
  panelField?: boolean;
  /**
   * Why a tool must not set this key through a generic `properties` map, phrased for the agent
   * that tried and naming what it should have used instead. Absent when nothing refuses the key.
   */
  toolRefusal?: string;
  /**
   * True for a key the board reads with a plain `String(fm[key])` coercion — `matchToken` in
   * `ui/cardView.ts` — so a list landing there is not a wider value, it is one the `area:` filter
   * and `tagValues`'s free-text search (also `ui/cardView.ts`) silently stop matching. A tool's
   * `properties` map refuses a list for a key marked here; every other key, Folia's own or the
   * vault's, is read whole by `get_card`/`get_board` and may be written back the same shape,
   * scalar or list — a key the plugin has no opinion about, `aliases` and `cssclasses` included,
   * has nothing here that would misread a list.
   */
  scalarOnly?: boolean;
  /** True for a key that only means something while agent columns, an experimental feature, are
   *  on. It is read and written like any other key either way; only the suggestions follow it. */
  agentColumns?: boolean;
}

const AGENT_CONFIG_REFUSAL =
  "agent configuration starts programs on this computer; it is edited by hand in the board note";

/**
 * Why a tool may not write a board's own setting onto a card. No tool reaches a board's note, and
 * a card carrying one would hand it to the board it becomes the day a person turns it into one.
 */
const BOARD_SETTING_REFUSAL =
  "that is one of a board's own settings, kept in the board note and edited there by hand; on a card it would configure the board that card became if it were ever turned into one";

/**
 * The vocabulary. Card keys come first in the order the README's example note lists them, because
 * that order is what the panel's suggestions show.
 */
const FOLIA_PROPERTIES = [
  {
    key: "status",
    scope: "card",
    panelField: true,
    toolRefusal: "a card's column is set by move_card, which also records the move in its history",
  },
  {
    key: "order",
    scope: "card",
    panelField: true,
    toolRefusal: "a card's position in its column is set by move_card",
  },
  {
    key: "priority",
    scope: "card",
    panelField: true,
    toolRefusal: "use update_card's own `priority` field, so the board remembers the value",
  },
  {
    key: "due",
    scope: "card",
    panelField: true,
    toolRefusal: "use update_card's own `due` field",
  },
  {
    key: "assignee",
    scope: "card",
    panelField: true,
    // No `toolRefusal`: a name is a plain string with nothing behind it — no vocabulary the board
    // has to learn, no history line owed, no format the board would misread — so an agent writing
    // it through `properties` gets exactly what the panel's own field writes.
  },
  {
    key: "title",
    scope: "card",
    panelField: true,
    // Written by hand, this retitles the card in the frontmatter and nowhere else: the file keeps
    // its old name and every `[[wikilink]]` pointing at it — a parent's checklist line included —
    // still names the card that no longer exists under that title.
    toolRefusal:
      "use update_card's own `title` field, which renames the note and its inbound links",
  },
  { key: "type", scope: "card", panelField: true },
  { key: "created", scope: "card", panelField: true },
  {
    key: "area",
    scope: "card",
    scalarOnly: true,
    // The one declared card key a list actually breaks: `area:` in `matchToken` and `tagValues`'s
    // free-text search (`ui/cardView.ts`) both read it with `typeof fm.area === "string"` /
    // `String(fm.area)`. Every other declared key with no dedicated read logic (or one already
    // list-tolerant, like `tags` and `context` two lines down) has nothing here that would misread
    // a list, so nothing here refuses one.
  },
  { key: "tags", scope: "card" },
  { key: "context", scope: "card" },
  // Only the card's `model` and `effort` are read, but a value written here still decides what a
  // program started on this computer is asked to do, so it is set by hand, not by a tool.
  { key: "agent", scope: "card", toolRefusal: AGENT_CONFIG_REFUSAL, agentColumns: true },
  // No refusal: clearing it with `null` is how a launched agent says it stopped (docs/mcp.md).
  { key: "agent-run", scope: "card", agentColumns: true },
  {
    key: "folia-board",
    scope: "board",
    toolRefusal:
      "that flag is what makes a note a board, not a card — setting it on a card would hand agents a second, broken board",
  },
  // Every board key is refused to a tool, in every spelling (see `TOOL_REFUSALS`): no board's note
  // is ever a card (`cardNotesIn`), so these could only land on a card a person may later turn into
  // a board, which would then read the folder, and run the columns, that a tool wrote.
  { key: "card-folder", aliases: ["card_folder"], scope: "board" },
  { key: "card-title", aliases: ["card_title"], scope: "board" },
  { key: "folia-view", scope: "board" },
  // A column's `agent:` starts programs, and `columns` carries it.
  { key: "columns", scope: "board", toolRefusal: AGENT_CONFIG_REFUSAL },
  { key: "priorities", scope: "board" },
  { key: "relations", scope: "board" },
  { key: "agent", scope: "board", toolRefusal: AGENT_CONFIG_REFUSAL },
] as const satisfies readonly FoliaProperty[];

/** Every key this module declares, as a union — what the compiler checks other files against. */
export type FoliaPropertyKey = (typeof FOLIA_PROPERTIES)[number]["key"];

/**
 * The card keys, in the order above. A relationship type may not take any of them over, and the
 * detail panel suggests them before anything the board or the vault happens to use.
 */
export const FOLIA_CARD_KEYS: readonly string[] = FOLIA_PROPERTIES.filter(
  (p) => p.scope === "card",
).map((p) => p.key);

/** The card keys the detail panel suggests: all of them while agent columns are on, the rest of
 *  them while that experimental feature is off. */
export function suggestedCardKeys(agentColumns: boolean): readonly string[] {
  return FOLIA_PROPERTIES.filter(
    (p) => p.scope === "card" && (agentColumns || !("agentColumns" in p)),
  ).map((p) => p.key);
}

/**
 * The card keys the detail panel edits through a dedicated control, so its generic property rows
 * never offer a second, conflicting way to write them.
 */
export const PANEL_FIELD_KEYS: readonly string[] = FOLIA_PROPERTIES.filter(
  (p) => p.scope === "card" && "panelField" in p,
).map((p) => p.key);

/** Every spelling the plugin reads for `p`: the key first, then its aliases. */
function spellings(p: FoliaProperty): readonly string[] {
  return [p.key, ...(p.aliases ?? [])];
}

/** Every spelling the plugin reads for `key`, in the order a board note's value is looked for. */
export function keySpellings(key: FoliaPropertyKey): readonly string[] {
  return [...new Set(FOLIA_PROPERTIES.filter((p) => p.key === key).flatMap((p) => spellings(p)))];
}

/** The value a board note gives `key`, under the first of its spellings that holds one. */
export function boardSetting(frontmatter: Record<string, unknown>, key: FoliaPropertyKey): unknown {
  for (const name of keySpellings(key)) {
    const value = Object.prototype.hasOwnProperty.call(frontmatter, name)
      ? frontmatter[name]
      : undefined;
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

/**
 * Spelling → why a tool is refused when it writes that key through a generic `properties` map:
 * every key with a refusal of its own, and every board key, in every spelling the plugin reads.
 * Derived, so a board key added to the list above is refused without anyone remembering to. Where
 * a key is listed twice, the first refusal stands.
 */
export const TOOL_REFUSALS: Readonly<Record<string, string>> = (() => {
  const refusals = new Map<string, string>();
  for (const p of FOLIA_PROPERTIES as readonly FoliaProperty[]) {
    const why = p.toolRefusal ?? (p.scope === "board" ? BOARD_SETTING_REFUSAL : undefined);
    if (why === undefined) continue;
    for (const name of spellings(p)) if (!refusals.has(name)) refusals.set(name, why);
  }
  return Object.fromEntries(refusals);
})();

/**
 * The declared card keys a list would break — see `FoliaProperty.scalarOnly`. A tool's
 * `properties` map refuses a list for a key in this set and writes one through for every other
 * key, Folia's own or the vault's.
 */
export const SCALAR_ONLY_KEYS: ReadonlySet<string> = new Set(
  FOLIA_PROPERTIES.filter((p) => p.scope === "card" && "scalarOnly" in p).map((p) => p.key),
);

/** Which of the three lists a suggested property name came from, in the order they are offered. */
type PropertyGroup = "folia" | "board" | "vault";

/** One suggested property name, and the list it came from. */
export interface PropertySuggestion {
  key: string;
  group: PropertyGroup;
  /**
   * True for a name the detail panel edits through a control of its own. It is still offered —
   * `Priority` typed beside an existing `priority` is exactly the mistake worth catching, and the
   * answer to it is the name spelled the way the plugin reads it — but the popup says where that
   * name is really edited, so nobody picks it expecting a new property row.
   */
  editedInPanel?: boolean;
}

/**
 * The property names to offer, in three groups and in this order: the plugin's own vocabulary, then
 * the keys used by notes in this board's card folder, then every other key used anywhere in the
 * vault. A key offered by an earlier group is never repeated by a later one, and `exclude` drops the
 * keys the form cannot add — the ones this card already carries, matched without regard to case so
 * a vault-wide `Area` is not offered to a card that has `area`. Matching them against what was typed
 * is the host's job.
 */
export function propertySuggestions(lists: {
  folia: readonly string[];
  board: readonly string[];
  vault: readonly string[];
  exclude: ReadonlySet<string>;
  /** Names that have a control of their own in the panel, so the popup can say so. */
  editedInPanel: ReadonlySet<string>;
}): PropertySuggestion[] {
  const excluded = new Set([...lists.exclude].map((key) => key.toLowerCase()));
  const edited = new Set([...lists.editedInPanel].map((key) => key.toLowerCase()));
  const seen = new Set<string>();
  const out: PropertySuggestion[] = [];
  const take = (keys: readonly string[], group: PropertyGroup): void => {
    for (const key of keys) {
      const lower = key.toLowerCase();
      if (seen.has(lower) || excluded.has(lower)) continue;
      seen.add(lower);
      out.push(edited.has(lower) ? { key, group, editedInPanel: true } : { key, group });
    }
  };
  take(lists.folia, "folia");
  take(lists.board, "board");
  take(lists.vault, "vault");
  return out;
}

/** A property value the detail panel shows as one line of text. */
export type ScalarValue = string | number | boolean;

/** What typed text becomes when it replaces a property value, or why it cannot. */
export type ScalarEdit = { ok: true; value: ScalarValue } | { ok: false; reason: string };

// YAML 1.2 decimal floats, the only numbers the text field accepts: `Number()` alone would read
// `""` as 0 and `0x10` as 16, neither of which is what anyone typing into a number meant.
const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

/**
 * Read `text` as a new value for a property that holds `previous`, keeping its YAML type: a number
 * stays a number and a boolean stays a boolean, so an edit never turns `estimate: 3` into
 * `estimate: "5"`. Text that does not spell a value of that type is refused rather than written as
 * a string, and so is an empty field or a whole part too long to keep exactly: the type would be
 * gone the moment the key held a string or nothing. Adding the property again under the same name
 * is the way to make it text, and the refusal says so, as Obsidian's own number field takes none.
 *
 * Booleans are `true` and `false` in any case, and nothing else: Obsidian reads YAML 1.2, where
 * `yes` and `on` are strings.
 */
export function editScalar(previous: ScalarValue, text: string): ScalarEdit {
  if (typeof previous === "string") return { ok: true, value: text };
  const typed = text.trim();
  if (typeof previous === "boolean") {
    const lower = typed.toLowerCase();
    if (lower === "true" || lower === "false") return { ok: true, value: lower === "true" };
    return {
      ok: false,
      reason:
        "This property holds true or false. To store text, add it again below under the same name.",
    };
  }
  const n = Number(typed);
  if (!DECIMAL.test(typed) || !Number.isFinite(n))
    return {
      ok: false,
      reason:
        "This property holds a number. To store text, add it again below under the same name.",
    };
  if (!/[eE]/.test(typed) && !Number.isSafeInteger(Math.trunc(n)))
    return { ok: false, reason: "This number has more digits than the property can keep exactly." };
  return { ok: true, value: n };
}
