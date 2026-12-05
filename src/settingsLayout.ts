import { MCP_DEFAULT_BIND_ADDRESS, isLoopbackBindAddress } from "./bindAddress";
import {
  AGENT_DELAY_MAX,
  DEFAULT_SETTINGS,
  MCP_PORT_MAX,
  MCP_PORT_MIN,
  type KanbanSettings,
} from "./settings";

// The settings tab as data: what it offers, in what order, under which headings, worded how, and
// what makes a row go inert. Both renderings read it — the declarative definitions Obsidian 1.13
// and later index for the settings search (`./obsidian/settingsDefinitions`) and the imperative tab
// `./obsidian/settingTab` draws below that — so the tab is one tab whichever API is there.

/**
 * The settings a user edits from the settings tab. The rest of `KanbanSettings` is bookkeeping the
 * plugin writes for itself (`commentsSeen`, `commentsBaseline`) and never shows.
 */
export type EditableSettingKey =
  | "boardNoteDefaultView"
  | "addCardFlow"
  | "cardNextTodos"
  | "subitemsDefault"
  | "userName"
  | "historyScope"
  | "boardPan"
  | "boardSetupCommands"
  | "boardSetupFileMenu"
  | "boardSetupEditorMenu"
  | "mcpEnabled"
  | "mcpPort"
  | "mcpBindAddress"
  | "agentCommand"
  | "agentPrompt"
  | "agentDelay"
  | "experimentalAgentColumns";

/** The settings that are a plain on/off. Kept as a value, not only a type, so `settingsPatchFor`
 *  can recognise one at runtime — a boolean reaching the dropdown branch would be refused. */
export const TOGGLE_SETTING_KEYS = [
  "boardSetupCommands",
  "boardSetupFileMenu",
  "boardSetupEditorMenu",
  "mcpEnabled",
  "experimentalAgentColumns",
] as const satisfies readonly EditableSettingKey[];

/** Every setting whose control is a dropdown, i.e. one with a fixed list of choices. */
export type DropdownKey = Exclude<
  EditableSettingKey,
  | "cardNextTodos"
  | "userName"
  | "mcpPort"
  | "mcpBindAddress"
  | "agentCommand"
  | "agentPrompt"
  | "agentDelay"
  | (typeof TOGGLE_SETTING_KEYS)[number]
>;

/**
 * The choices of every dropdown setting, value -> label, in the order they are offered. Typed
 * against `KanbanSettings` so a value that is not part of a setting's union is a compile error, and
 * used as the single source for both the option list and the validation `settingsPatchFor` runs.
 */
export const SETTING_OPTIONS = {
  boardNoteDefaultView: { board: "The board", markdown: "The markdown editor" },
  addCardFlow: {
    inline: "Inline",
    "inline-edit": "Inline, then open details",
    detail: "Open details to create",
  },
  subitemsDefault: { expanded: "Expanded", collapsed: "Collapsed" },
  historyScope: { moves: "Moves only", structural: "Structural changes", all: "Everything" },
  boardPan: { shift: "Shift + click and drag", empty: "Click and drag (empty space only)" },
} as const satisfies { [K in DropdownKey]: Record<KanbanSettings[K] & string, string> };

/** Where the bind-address copy says what a token on the network can start, which is true only
 *  while agent columns are on. {@link settingCopy} fills it in, or drops it. */
const AGENT_REACH_MARK = "{{agentReach}}";
const AGENT_REACH = ", and start an agent on this computer by moving a card into an agent column";

/**
 * Name and description of every row of the settings tab. Both renderings read from here — the
 * imperative `display()` that Obsidian below 1.13 calls, and the declarative definitions 1.13 and
 * later index for the settings search — so their wording cannot drift apart.
 *
 * Names are short because {@link SETTING_GROUPS} puts each row under a heading that already says
 * what it is about, and a description says what a choice *does* rather than listing the options the
 * control is about to list anyway. What a row depends on is part of its description, in words, and
 * stays there whether or not the row is disabled at that moment — a greyed row with no explanation
 * is the thing this tab was rebuilt to stop doing.
 */
export const SETTING_COPY = {
  boardNoteDefaultView: {
    name: "Open board notes as",
    desc: "Which view a note carrying `folia-board: true` opens in from the file explorer, a link, search or the quick switcher. A sidebar always shows the markdown, since a board would have no room there. A single note overrides this with `folia-view: board` or `folia-view: markdown` of its own, and the button in the tab header swaps between the two at any time.",
  },
  addCardFlow: {
    name: "Add-card flow",
    desc: "What the add-card button does: add a card in place, add it and open its details, or open the details and create the card from there.",
  },
  cardNextTodos: {
    name: "Next subtasks shown",
    desc: "How many of a card's next unticked subtasks to preview on its tile. Zero shows none.",
  },
  subitemsDefault: {
    name: "Subitems default state",
    desc: "Whether a card's nested subitems (its preview of next subtasks and its subcard files) start expanded or collapsed. Toggling a card, or a column's collapse/expand-all, overrides this for that card from then on.",
  },
  userName: {
    name: "Your name",
    desc: "Who you are on this board. Signs the comments you write (e.g. “alex” → “- _2026-08-21 11:49 @alex:_ …”), so your own never show as unread and one landing after yours reads as a reply — and it is who “me” means when you assign a card to yourself or filter the board down to your own. Leave empty to write comments unsigned; the one-click assign and the Mine filter are then not offered, and a name typed into a card by hand still works.",
  },
  historyScope: {
    name: "What history records",
    desc: "Moves records card moves and reorders only; structural adds priority, status and due-date changes; everything adds comments, subtasks and blocking links on top.",
  },
  boardPan: {
    name: "Horizontal drag",
    desc: "How to pan the board sideways. Shift+drag pans from anywhere, including over cards; click and drag pans only from empty board space, leaving cards and columns free to be dragged themselves. Middle-button drag always pans.",
  },
  boardSetupCommands: {
    name: "Board setup in the command palette",
    desc: "Offer the two board-setup actions there: make a new note that is already a board, or add the board properties to the note you have open.",
  },
  boardSetupFileMenu: {
    name: "Board setup in the file menu",
    desc: "Offer them wherever Obsidian gives a file or folder a menu — the file explorer, a tab header, a note's “More options”: on a folder, to make a board inside it; on a note, to turn that note into one.",
  },
  boardSetupEditorMenu: {
    name: "Board setup in the editor menu",
    desc: "Offer turning the note into a board from the right-click menu inside its editor.",
  },
  mcpEnabled: {
    name: "Enable AI assistant access",
    desc: "Let an AI assistant read and change the boards and cards in this vault. Its changes show in a card's history the same way yours do. At the usual settings, only programs on this computer can connect. Off until you turn it on. See [how to connect your assistant](docs/ai-assistant.md).",
  },
  mcpPort: {
    name: "Server port",
    desc: `The port the server listens on (${MCP_PORT_MIN}–${MCP_PORT_MAX}). Change it if something else on this computer already holds it. Only used while AI assistant access is on.`,
  },
  mcpBindAddress: {
    name: "Bind address",
    desc: `Where AI assistant access can be reached from. Leave it at ${MCP_DEFAULT_BIND_ADDRESS}, the default, so that only programs on this computer can connect. With any other address, another computer that can reach it and has the access key can read and change every board in this vault${AGENT_REACH_MARK}. Only used while AI assistant access is on. Read [the technical reference](docs/mcp.md) before you change it.`,
  },
  agentCommand: {
    name: "Command",
    desc: "The shell command a card starts when the board, or an agent, moves it into a column whose board note gives it `agent:`. It runs in the column's `cwd`, detached from Obsidian, so it outlives it. Write placeholders such as {{card}} or {{prompt}} bare, never inside quotes: each becomes one shell word. The same context arrives as FOLIA_* variables, and the access key only ever as FOLIA_MCP_TOKEN. The default opens a Claude Code session in a tmux window (attach with `tmux -L folia attach -t agents`) with the Folia Mod loaded: the session reaches the board without any setup, names its card on its status line, and stops once the card leaves the column. Empty it to go back to the default. Only used while AI assistant access is on. See [the Agents in columns guide](docs/agents-in-columns.md).",
  },
  agentPrompt: {
    name: "Prompt",
    desc: "What the agent is asked to do, handed to the command as {{prompt}} and FOLIA_PROMPT, with the same placeholders filled in word for word. The default asks it to work the card like a teammate through the board's own tools and move it where it belongs when it is done. Empty it to go back to the default. Only used while AI assistant access is on.",
  },
  agentDelay: {
    name: "Wait before starting",
    desc: `Seconds a card waits in an agent column, with Cancel and Now on its tile, before its agent starts (0–${AGENT_DELAY_MAX}). Moving the card out in that time is enough to stop it. Zero starts at once. Only used while AI assistant access is on.`,
  },
  experimentalAgentColumns: {
    name: "Agents in columns",
    desc: "Start an AI agent on every card the board, or an agent, moves into a column whose board note gives it `agent:`, and show its settings under Agents in columns. Experimental: it may change or break in any release, so use it at your own risk. Off until you turn it on, and it needs AI assistant access switched on as well. While it is off, `agent:` in your notes is kept as it is and does nothing. See [the Agents in columns guide](docs/agents-in-columns.md).",
  },
} as const satisfies Record<EditableSettingKey, { name: string; desc: string }>;

/** A row's name and description as the settings currently stand: the bind address names what a
 *  token on the network can start only while agent columns are on. Both renderings read this, and
 *  hand the description to {@link descParts} for its links. */
export function settingCopy(
  key: EditableSettingKey,
  settings: KanbanSettings,
): { name: string; desc: string } {
  const { name, desc } = SETTING_COPY[key];
  const reach = settings.experimentalAgentColumns ? AGENT_REACH : "";
  return { name, desc: desc.replace(AGENT_REACH_MARK, reach) };
}

/** Where the guides are read. They are not shipped with the plugin, so a pointer to one is a web
 *  link. */
const DOCS_URL = "https://github.com/stavarengo/folia-kanban/blob/main/docs/";

/** A stretch of a description: plain words, or words that link a guide. */
export type DescPart = string | { text: string; href: string };

/** A description cut up where it links a guide, which the copy writes as `[words](docs/page.md)`. */
export function descParts(desc: string): DescPart[] {
  const parts: DescPart[] = [];
  let from = 0;
  for (const link of desc.matchAll(/\[([^\]]+)\]\(docs\/([^)]+)\)/g)) {
    const [whole, text = "", page = ""] = link;
    if (link.index > from) parts.push(desc.slice(from, link.index));
    parts.push({ text, href: DOCS_URL + page });
    from = link.index + whole.length;
  }
  if (from < desc.length) parts.push(desc.slice(from));
  return parts;
}

/**
 * The control a row is drawn with, so both renderings build the same row from one description
 * instead of each spelling every row out. A dropdown's options are not repeated here: they live in
 * {@link SETTING_OPTIONS}, which is what `settingsPatchFor` validates against.
 */
export type RowControlSpec =
  | { kind: "dropdown"; options: Record<string, string> }
  | { kind: "toggle" }
  | { kind: "slider"; min: number; max: number; step: number }
  | { kind: "text"; placeholder: string }
  | { kind: "held" };

/** Placeholder shown in the "Your name" field. */
export const USER_NAME_PLACEHOLDER = "Alex";

/** Upper bound of the next-subtasks preview: more than a handful stops being a preview. */
export const CARD_NEXT_TODOS_MAX = 5;

/** What each row is drawn with. `held` means the row draws itself — see {@link heldFieldOutcome}. */
export const SETTING_CONTROLS = {
  boardNoteDefaultView: { kind: "dropdown", options: SETTING_OPTIONS.boardNoteDefaultView },
  addCardFlow: { kind: "dropdown", options: SETTING_OPTIONS.addCardFlow },
  cardNextTodos: { kind: "slider", min: 0, max: CARD_NEXT_TODOS_MAX, step: 1 },
  subitemsDefault: { kind: "dropdown", options: SETTING_OPTIONS.subitemsDefault },
  userName: { kind: "text", placeholder: USER_NAME_PLACEHOLDER },
  historyScope: { kind: "dropdown", options: SETTING_OPTIONS.historyScope },
  boardPan: { kind: "dropdown", options: SETTING_OPTIONS.boardPan },
  boardSetupCommands: { kind: "toggle" },
  boardSetupFileMenu: { kind: "toggle" },
  boardSetupEditorMenu: { kind: "toggle" },
  mcpEnabled: { kind: "toggle" },
  mcpPort: { kind: "held" },
  mcpBindAddress: { kind: "held" },
  agentCommand: { kind: "held" },
  agentPrompt: { kind: "held" },
  agentDelay: { kind: "slider", min: 0, max: AGENT_DELAY_MAX, step: 1 },
  experimentalAgentColumns: { kind: "toggle" },
} as const satisfies Record<EditableSettingKey, RowControlSpec>;

/**
 * A section of the tab: a heading and the rows under it, in the order they are shown. This is the
 * whole shape of the settings tab, and both renderings walk it — so the grouping and the order are
 * one thing, not two that drift.
 *
 * The order runs from what a user changes to make the plugin fit their vault down to what most
 * vaults never touch: how board notes open, then the cards
 * themselves, then adding one, then who is writing and what gets recorded, then agent access, and
 * last the switches for features that are not settled yet.
 */
export interface SettingGroupSpec {
  /** Identifies the group in code — the agent-access one is desktop-only and carries token rows. */
  id: "boards" | "cards" | "addingCards" | "identity" | "agentAccess" | "agents" | "experimental";
  heading: string;
  keys: readonly EditableSettingKey[];
}

/** The headings a notice sends the user to, named so the notice cannot drift from the tab. */
export const AGENT_ACCESS_HEADING = "AI assistant access";
export const AGENTS_HEADING = "Agents in columns";

export const SETTING_GROUPS = [
  {
    id: "boards",
    heading: "Boards and board notes",
    keys: [
      "boardNoteDefaultView",
      "boardPan",
      "boardSetupCommands",
      "boardSetupFileMenu",
      "boardSetupEditorMenu",
    ],
  },
  { id: "cards", heading: "Cards on the board", keys: ["cardNextTodos", "subitemsDefault"] },
  { id: "addingCards", heading: "Adding cards", keys: ["addCardFlow"] },
  { id: "identity", heading: "Comments and history", keys: ["userName", "historyScope"] },
  {
    id: "agentAccess",
    heading: AGENT_ACCESS_HEADING,
    keys: ["mcpEnabled", "mcpPort", "mcpBindAddress"],
  },
  {
    id: "agents",
    heading: AGENTS_HEADING,
    keys: ["agentCommand", "agentPrompt", "agentDelay"],
  },
  { id: "experimental", heading: "Experimental", keys: ["experimentalAgentColumns"] },
] as const satisfies readonly SettingGroupSpec[];

/** The groups that belong to an experimental feature, and the switch that brings each one in. */
const GROUP_SHOWN: Partial<Record<SettingGroupSpec["id"], (s: KanbanSettings) => boolean>> = {
  agents: (s) => s.experimentalAgentColumns,
};

/** Whether a group is on the tab as the settings currently stand. Both renderings ask this, so a
 *  group cannot be there on one path and gone on the other. */
export function isGroupShown(id: SettingGroupSpec["id"], settings: KanbanSettings): boolean {
  return GROUP_SHOWN[id]?.(settings) ?? true;
}

/**
 * Extra words the 1.13 settings search should find a row by. Short names read better under a
 * heading but they take words with them — a row called "Next subtasks shown" no longer contains
 * "cards on the board", and the heading above it is not indexed. Each row therefore carries its own
 * heading plus whatever it used to be called, so a search that used to land on it still does.
 */

/** What the agent-access heading and its rows used to say, kept on them so the old words still find
 *  them. */
export const AGENT_ACCESS_ALIAS = "agent access";

export const EXTRA_ALIASES: Partial<Record<EditableSettingKey, readonly string[]>> = {
  boardNoteDefaultView: ["default view", "folia-view", "markdown editor"],
  addCardFlow: ["add card button", "new card", "inline"],
  cardNextTodos: ["next todos shown", "todos", "subtasks", "checklist", "preview"],
  subitemsDefault: ["subcards", "collapse", "expand"],
  userName: ["comments", "author", "signature", "unread", "assign", "assignee", "mine"],
  historyScope: ["history scope", "log", "audit"],
  boardPan: ["pan", "scroll sideways", "shift"],
  boardSetupCommands: ["board setup", "create board", "convert to board"],
  boardSetupFileMenu: ["board setup", "create board", "convert to board", "file explorer"],
  boardSetupEditorMenu: ["board setup", "convert to board", "right-click"],
  mcpEnabled: [AGENT_ACCESS_ALIAS, `enable ${AGENT_ACCESS_ALIAS}`, "mcp", "agent", "server"],
  // Taken from the defaults rather than typed out again: a release that moves either would
  // otherwise leave the search pointing at a value nothing uses.
  mcpPort: [AGENT_ACCESS_ALIAS, "mcp", "port", String(DEFAULT_SETTINGS.mcpPort)],
  mcpBindAddress: [
    AGENT_ACCESS_ALIAS,
    "mcp",
    "bind",
    MCP_DEFAULT_BIND_ADDRESS,
    "loopback",
    "network",
  ],
  agentCommand: ["agent", "launch", "tmux", "claude", "shell", "agent-run"],
  agentPrompt: ["agent", "instructions", "claude"],
  agentDelay: ["agent", "countdown", "delay", "grace", "cancel"],
  experimentalAgentColumns: ["agent", "agent column", "launch", "experimental"],
};

/** What a row needs the settings to say before it means anything. A row whose dependency is not met
 *  is disabled rather than hidden: a setting that vanishes is a setting nobody can find again. The
 *  words that explain the dependency live in {@link SETTING_COPY}, always visible. The one exception
 *  is a whole group behind an experimental switch, which {@link isGroupShown} leaves out while the
 *  switch is off; the switch itself stays in view, under Experimental (see `docs/decisions.md`). */
const ROW_DISABLED: Partial<Record<EditableSettingKey, (s: KanbanSettings) => boolean>> = {
  mcpPort: (s) => !s.mcpEnabled,
  mcpBindAddress: (s) => !s.mcpEnabled,
  // A launch hands its agent the server's address and token; with no server there is no launch.
  agentCommand: (s) => !s.mcpEnabled,
  agentPrompt: (s) => !s.mcpEnabled,
  agentDelay: (s) => !s.mcpEnabled,
};

/** The rows that go inert under another setting. Exported so the guard that every one of them
 *  explains itself can reach all of them, rather than the handful someone remembered to list. */
export const DEPENDENT_SETTING_KEYS = Object.keys(ROW_DISABLED) as EditableSettingKey[];

/** Whether a row is inert as the settings currently stand. Both renderings ask this, so a row
 *  cannot be live on one path and greyed on the other. */
export function isRowDisabled(key: EditableSettingKey, settings: KanbanSettings): boolean {
  return ROW_DISABLED[key]?.(settings) ?? false;
}

/** The rows whose new value changes which *other* rows exist or are live, so the imperative tab has
 *  to be drawn again rather than left as it is. */
export const TAB_REDRAW_KEYS = ["mcpEnabled", "experimentalAgentColumns"] as const;

/** What is said when the token cannot be kept anywhere. Obsidian stores it in the platform's secure
 *  storage and refuses rather than falling back to the clear, so on a machine that has none there
 *  is no token to have — the switch is on and nothing is listening, which is exactly the state the
 *  user cannot see for themselves. Shared by minting and by replacing, because it is one cause. */
export const MCP_TOKEN_UNAVAILABLE =
  "Folia Kanban: AI assistant access needs somewhere safe to keep its access key, and this computer has no secure storage Obsidian can use. It stays off rather than keeping the key unprotected.";

/** The row that hands the bearer token over, which the tab calls the access key; not a setting the
 *  user edits, so it stands apart. */
export const MCP_TOKEN_COPY = {
  name: "Access key",
  desc: "The private key your AI assistant needs to get in. Copy it from here and paste it where you connect your assistant. Keep it as safe as a password: anyone who has it can read and change every board in this vault. There is no key until AI assistant access is on.",
  button: "Copy key",
  copied: "Access key copied to the clipboard.",
  missing: "Turn AI assistant access on first. The access key is made then.",
} as const;

/**
 * The row that replaces the token. A password that cannot be changed is only a password until it
 * leaks: pasted into the wrong window, committed with a config file, read off a shared screen.
 * Switching agent access off and on again keeps the same token by design, so without this the only
 * way out is hand-editing the plugin's data file.
 */
export const MCP_TOKEN_REGENERATE = {
  name: "Replace the access key",
  desc: "Make a new key and stop the old one from working. Every assistant connected with the old key is locked out until you give it the new one. There is nothing to replace until AI assistant access is on.",
  button: "Replace key",
  done: "New access key made and copied to the clipboard.",
  // Named by the row, which is the control on every version: from Obsidian 1.13 the row itself
  // copies, and before it the row carries the button.
  replacedNotCopied: `New access key made, but it could not be copied to the clipboard. Copy it from the ${MCP_TOKEN_COPY.name} row.`,
  replacedButDown: `New access key made, but AI assistant access did not start again with it. Check the ${SETTING_COPY.mcpPort.name} and ${SETTING_COPY.mcpBindAddress.name} settings.`,
  missing: MCP_TOKEN_COPY.missing,
  confirm: {
    title: "Replace the access key?",
    message:
      "Every assistant connected with the current key is locked out of this vault until you give it the new one.",
    cta: "Replace key",
  },
} as const;

/**
 * Which part of what the settings tab holds is written at once, and the network address that has
 * to be confirmed first. Moving the server onto a network is the one commit that asks, and the
 * rest of the patch does not wait on the answer.
 */
export function splitHeldPatch(patch: Partial<KanbanSettings>): {
  now: Partial<KanbanSettings>;
  confirm: string | null;
} {
  const { mcpBindAddress: address, ...rest } = patch;
  if (address === undefined || isLoopbackBindAddress(address)) return { now: patch, confirm: null };
  return { now: rest, confirm: address };
}

/** What is asked before the server moves off this computer onto a network address. */
export function bindAddressConfirm(
  address: string,
  settings: KanbanSettings,
): {
  title: string;
  message: string;
  cta: string;
} {
  return {
    title: "Open AI assistant access to the network?",
    message: `Listening on ${address} puts AI assistant access on that network: any computer that can reach it and has the access key can read and change every board in this vault${settings.experimentalAgentColumns ? AGENT_REACH : ""}.`,
    cta: `Listen on ${address}`,
  };
}

/**
 * The heading the version row sits under, and the row's own label.
 *
 * The heading is not decoration. Below Obsidian 1.13 a heading is a row, not a container — a
 * `Setting` with `setHeading()` and siblings after it — so a version row appended after the last
 * section would read as part of that section, which on desktop is agent access. Giving it a
 * heading of its own is what makes the two tabs say the same thing.
 */
export const ABOUT_HEADING = "About";

/** Label of the row that reports the installed version. */
export const VERSION_SETTING_NAME = "Version";
