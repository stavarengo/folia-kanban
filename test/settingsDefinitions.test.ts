import type {
  Setting,
  SettingDefinition,
  SettingDefinitionGroup,
  SettingDefinitionItem,
  SettingGroup,
  SettingGroupItem,
} from "obsidian";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MCP_BIND_ADDRESS_INVALID,
  MCP_PORT_INVALID,
  heldFieldOutcome,
  settingDefinitions,
  settingDesc,
  settingsPatchFor,
  type HeldFieldKey,
  templateFieldOutcome,
} from "../src/obsidian/settingsDefinitions";
import {
  CARD_NEXT_TODOS_MAX,
  DEPENDENT_SETTING_KEYS,
  MCP_TOKEN_COPY,
  MCP_TOKEN_REGENERATE,
  ABOUT_HEADING,
  SETTING_CONTROLS,
  SETTING_COPY,
  SETTING_GROUPS,
  SETTING_OPTIONS,
  TOGGLE_SETTING_KEYS,
  USER_NAME_PLACEHOLDER,
  bindAddressConfirm,
  descParts,
  isRowDisabled,
  settingCopy,
  type EditableSettingKey,
} from "../src/settingsLayout";
import { DEFAULT_SETTINGS, MCP_PORT_MAX, MCP_PORT_MIN, type KanbanSettings } from "../src/settings";
import { MCP_DEFAULT_BIND_ADDRESS } from "../src/bindAddress";

const noop = (): void => {};

/** Every group on the tab, the experimental ones included: what the layout tests walk. */
const ALL_ON: KanbanSettings = { ...DEFAULT_SETTINGS, experimentalAgentColumns: true };

const definitions = settingDefinitions(() => ALL_ON, "1.2.3", {
  copy: noop,
  regenerate: noop,
  renderHeldField: noop,
});

/**
 * Every string, and every template literal, spelled out in the imperative tab, the plugin that owns
 * it and the launch that sends the user to the tab — comments stripped first, so prose about a
 * setting is not mistaken for its own wording.
 */
const tabStringLiterals = (): string[] => {
  const source = ["src/obsidian/settingTab.ts", "src/main.ts", "src/obsidian/agentLaunch.ts"]
    .map((path) => readFileSync(resolve(process.cwd(), path), "utf8"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
  const literal = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  return [...source.matchAll(literal)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
};

/** A headed section of the tab. */
const isGroup = (item: SettingDefinitionItem): item is SettingDefinitionGroup =>
  "type" in item && item.type === "group";

/** A plain row, as opposed to the group that holds it or a sub-page (which this tab never makes). */
const isRow = (item: SettingDefinitionItem | SettingGroupItem): item is SettingDefinition =>
  !("type" in item);

/**
 * Every row of the tab, in the order it renders them, each carrying the heading it sits under. The
 * tab is a list of groups now, so anything asking "is this row there, and is it live" has to walk
 * into them.
 */
const rowsOf = (
  items: SettingDefinitionItem[],
): { row: SettingDefinition; heading: string | null }[] =>
  items.flatMap((item) => {
    if (!isGroup(item)) return isRow(item) ? [{ row: item, heading: null }] : [];
    const heading = item.heading ?? null;
    return (item.items ?? []).filter(isRow).map((row) => ({ row, heading }));
  });

const rows = rowsOf(definitions).map((r) => r.row);

/** A description as it reads on the tab, whether or not it carries links. */
const descText = (desc: string | DocumentFragment | undefined): string =>
  typeof desc === "string" ? desc : (desc?.textContent ?? "");

/** A description's words with its links read as their words: what {@link descText} gives back. */
const plain = (desc: string): string =>
  descParts(desc)
    .map((part) => (typeof part === "string" ? part : part.text))
    .join("");

/** The keys of every `control` row of the declarative tab, in the order it renders them. */
const controlKeys = rows.flatMap((d) => ("control" in d && d.control ? [d.control.key] : []));

/** The port and the bind address are not controls: they draw themselves, because Obsidian's
 *  declarative controls write on every keystroke and offer no blur to hold that back. */
const HELD_KEYS = [
  "mcpPort",
  "mcpBindAddress",
  "agentCommand",
  "agentPrompt",
] as const satisfies readonly HeldFieldKey[];

const heldRow = (key: HeldFieldKey) => rows.find((d) => d.name === SETTING_COPY[key].name);

/** Every setting the tab offers, however the row that offers it is built. */
const editableKeys = [...controlKeys, ...HELD_KEYS];

describe("settingDefinitions", () => {
  it("exposes every editable setting, and nothing the plugin only keeps for itself", () => {
    expect(new Set(editableKeys)).toEqual(new Set(Object.keys(SETTING_COPY)));
    for (const key of editableKeys) expect(DEFAULT_SETTINGS).toHaveProperty(key);
  });

  it("takes its wording from the shared copy", () => {
    for (const [key, copy] of Object.entries(SETTING_COPY)) {
      const def = rows.find(
        (d) => ("control" in d && d.control?.key === key) || d.name === copy.name,
      );
      const shared = settingCopy(key as EditableSettingKey, ALL_ON);
      expect(def?.name).toBe(shared.name);
      expect(descText(def?.desc)).toBe(plain(shared.desc));
    }
  });

  // A path in a description was a path the reader had to go and find. Every pointer to a guide is a
  // link now, written in the copy as `[words](docs/page.md)` so both tabs draw the same one.
  it("links every guide a description points at, and only guides that exist", () => {
    const descs = [
      ...Object.keys(SETTING_COPY).map((k) => settingCopy(k as EditableSettingKey, ALL_ON).desc),
      MCP_TOKEN_COPY.desc,
      MCP_TOKEN_REGENERATE.desc,
    ];
    const pages = descs.flatMap((desc) => {
      expect(plain(desc), desc).not.toMatch(/docs\/|\.md\b|\]\(/);
      return descParts(desc).flatMap((part) => (typeof part === "string" ? [] : [part.href]));
    });
    expect(new Set(pages.map((href) => href.split("/docs/")[1]))).toEqual(
      new Set(["ai-assistant.md", "mcp.md", "agents-in-columns.md"]),
    );
    for (const href of pages) {
      expect(href).toMatch(/^https:\/\/github\.com\/stavarengo\/folia-kanban\/blob\/main\/docs\//);
      expect(existsSync(resolve(process.cwd(), "docs", href.split("/docs/")[1] ?? "")), href).toBe(
        true,
      );
    }
  });

  it("draws a pointer to a guide as a link, and leaves a description without one as it is", () => {
    const linked = settingDesc("See [the guide](docs/mcp.md) first.");
    expect(descText(linked)).toBe("See the guide first.");
    const anchors = typeof linked === "string" ? [] : [...linked.querySelectorAll("a")];
    expect(anchors.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["the guide", "https://github.com/stavarengo/folia-kanban/blob/main/docs/mcp.md"],
    ]);
    expect(settingDesc("No guide here.")).toBe("No guide here.");
    const switchRow = rows.find((d) => d.name === SETTING_COPY.mcpEnabled.name);
    expect(typeof switchRow?.desc).not.toBe("string");
  });

  // The imperative tab is read as text for the same reason as above. A description handed to a row
  // as it is written would show the link's markup to everyone on Obsidian below 1.13.
  it("hands every description the imperative tab draws through the same link drawing", () => {
    const source = readFileSync(resolve(process.cwd(), "src/obsidian/settingTab.ts"), "utf8");
    const drawn = [...source.matchAll(/\.setDesc\(([^\n]*)/g)].map((m) => m[1] ?? "");
    expect(drawn.filter((arg) => !arg.startsWith("settingDesc("))).toEqual([
      "this.plugin.manifest.version);",
    ]);
  });

  // The other rendering of the tab lives in src/obsidian/settingTab.ts, which is not imported here
  // (it extends `PluginSettingTab`, which the test fake of the obsidian runtime does not provide).
  // Reading it as text is what is left: a name, description or heading spelled out there again is a second source of truth,
  // and the two would drift the first time one of them is reworded. What is read is every string
  // literal that file and the plugin hold, with their comments taken out first — wording duplicated
  // for real is always a literal, while a whole-file search would trip over any word that also
  // lives in an identifier.
  it("is the only place the imperative tab can get the tab's wording from", () => {
    const literals = tabStringLiterals();
    const wording = [
      ABOUT_HEADING,
      ...SETTING_GROUPS.map((g) => g.heading),
      ...Object.values(SETTING_COPY).flatMap((c) => [c.name, c.desc]),
      ...[MCP_TOKEN_COPY, MCP_TOKEN_REGENERATE].flatMap((c) => [c.name, c.desc, c.button]),
    ];
    for (const text of wording)
      expect(
        literals.filter((l) => l.includes(text)),
        text,
      ).toEqual([]);
  });

  it("reports the version it is given", () => {
    // Under a heading of its own: below 1.13 a heading is a row with siblings, not a container, so
    // a version row after the last section would read as part of it.
    expect(definitions.at(-1)).toMatchObject({
      heading: ABOUT_HEADING,
      items: [{ name: "Version", desc: "1.2.3" }],
    });
  });

  // The tab used to be one flat list of fourteen rows whose only grouping was a naming convention
  // inside the row names ("Side panel — ..."). The groups are the structure now, and this is what
  // stops a row from being added to the copy and forgotten by the layout, or listed twice.
  it("lays the tab out as the groups it declares, with every setting under exactly one heading", () => {
    expect(definitions.filter(isGroup).map((g) => g.heading)).toEqual([
      ...SETTING_GROUPS.map((g) => g.heading),
      ABOUT_HEADING,
    ]);
    const laidOut = SETTING_GROUPS.flatMap((g) => [...g.keys]);
    expect(new Set(laidOut)).toEqual(new Set(Object.keys(SETTING_COPY)));
    expect(laidOut).toHaveLength(new Set(laidOut).size);
  });

  // A short name reads better under a heading but takes words with it: "Next subtasks shown" no
  // longer contains "cards on the board", and Obsidian does not index the heading above it. Every row
  // carries its own heading as a search term so a search that used to land on it still does.
  it("gives every row the heading it sits under as a search term", () => {
    for (const { row, heading } of rowsOf(definitions)) {
      if (heading === null) continue;
      expect(row.aliases ?? [], row.name).toContain(heading);
    }
  });

  // The agent-access heading was reworded for people who do not know what MCP is. Someone who
  // learned the old heading should still land on the same rows by searching for it.
  it("finds the agent-access rows by the words of the heading they used to sit under", () => {
    const agentAccess = rowsOf(definitions).filter(
      ({ heading }) => heading === SETTING_GROUPS.find((g) => g.id === "agentAccess")?.heading,
    );
    expect(agentAccess.map(({ row }) => row.name)).toEqual([
      ...["mcpEnabled", "mcpPort", "mcpBindAddress"].map(
        (k) => SETTING_COPY[k as EditableSettingKey].name,
      ),
      MCP_TOKEN_COPY.name,
      MCP_TOKEN_REGENERATE.name,
    ]);
    for (const { row } of agentAccess) {
      expect(row.aliases ?? [], row.name).toContain("agent access");
      expect(row.aliases ?? [], row.name).toContain("mcp");
    }
  });

  // `renderRow` in src/obsidian/settingTab.ts casts a "held" row's key to `HeldFieldKey`. A third held row added
  // to the controls without being added to that type would make the cast lie, silently.
  it("holds exactly the fields the held-field type names", () => {
    const held = Object.entries(SETTING_CONTROLS)
      .filter(([, spec]) => spec.kind === "held")
      .map(([key]) => key);
    expect(new Set(held)).toEqual(new Set(HELD_KEYS));
  });

  it("keeps the name field's placeholder on the row that asks for a name", () => {
    const control = rows.find((d) => "control" in d && d.control?.key === "userName")?.control;
    expect(control && "placeholder" in control ? control.placeholder : null).toBe(
      USER_NAME_PLACEHOLDER,
    );
  });

  // Greying a row without saying why is what made the old tab hard to read. The words stay whether
  // or not the row is live, because a description Obsidian fixes at render time cannot appear only
  // when the dependency is unmet.
  it("says in words what every dependent row waits for", () => {
    // Iterated, not listed: a row gated later must earn its explanation too, and a hand-written
    // list is exactly how the two agent-access fields came to be greyed with nothing saying why.
    for (const key of DEPENDENT_SETTING_KEYS)
      expect(SETTING_COPY[key].desc, key).toMatch(/\bOnly used\b/);
    // The token rows are gated the same way without being settings, so they are named here.
    for (const copy of [MCP_TOKEN_COPY, MCP_TOKEN_REGENERATE])
      expect(copy.desc, copy.name).toContain("until AI assistant access is on");
  });

  // Both tabs ask this one question, so a row cannot be live on one path and greyed on the other.
  it("reads a row's dependency the same way for whichever tab is asking", () => {
    expect(isRowDisabled("mcpPort", DEFAULT_SETTINGS)).toBe(true);
    expect(isRowDisabled("mcpPort", { ...DEFAULT_SETTINGS, mcpEnabled: true })).toBe(false);
    // A row nothing gates is never greyed, whatever the settings say.
    const ungated: EditableSettingKey[] = [
      "boardNoteDefaultView",
      "userName",
      "historyScope",
      "cardNextTodos",
    ];
    for (const key of ungated) expect(isRowDisabled(key, DEFAULT_SETTINGS), key).toBe(false);
  });
});

describe("settingsPatchFor", () => {
  it("accepts every option a dropdown offers, and the value that setting starts on", () => {
    for (const [key, options] of Object.entries(SETTING_OPTIONS)) {
      for (const value of Object.keys(options))
        expect(settingsPatchFor(key, value)).toEqual({ [key]: value });
      expect(Object.keys(options)).toContain(DEFAULT_SETTINGS[key as keyof KanbanSettings]);
    }
  });

  it("refuses a value the setting does not offer, an unknown key, and a prototype key", () => {
    expect(settingsPatchFor("boardPan", "sideways")).toBeNull();
    expect(settingsPatchFor("boardPan", 1)).toBeNull();
    expect(settingsPatchFor("commentsSeen", {})).toBeNull();
    expect(settingsPatchFor("toString", "shift")).toBeNull();
    expect(settingsPatchFor("userName", 42)).toBeNull();
  });

  it("keeps the numeric settings inside the range their control offers", () => {
    expect(settingsPatchFor("cardNextTodos", 2)).toEqual({ cardNextTodos: 2 });
    expect(settingsPatchFor("cardNextTodos", "nope")).toBeNull();
    // Number("") / Number(null) / Number(true) are 0, 0 and 1: read as numbers they would move a
    // setting to the bottom of its range instead of being refused.
    expect(settingsPatchFor("cardNextTodos", "")).toBeNull();
    expect(settingsPatchFor("cardNextTodos", "   ")).toBeNull();
    expect(settingsPatchFor("cardNextTodos", true)).toBeNull();
    expect(settingsPatchFor("cardNextTodos", null)).toBeNull();
    expect(settingsPatchFor("cardNextTodos", Number.NaN)).toBeNull();
    // A control that reports its value as a numeric string is still a number.
    expect(settingsPatchFor("cardNextTodos", "4")).toEqual({ cardNextTodos: 4 });
    expect(settingsPatchFor("cardNextTodos", -3)).toEqual({ cardNextTodos: 0 });
    expect(settingsPatchFor("cardNextTodos", 99)).toEqual({ cardNextTodos: CARD_NEXT_TODOS_MAX });
  });

  it("accepts a boolean for an on/off setting and refuses anything else", () => {
    for (const key of TOGGLE_SETTING_KEYS) {
      expect(settingsPatchFor(key, true)).toEqual({ [key]: true });
      expect(settingsPatchFor(key, false)).toEqual({ [key]: false });
      // A toggle falling through to the dropdown branch would be refused, and the setting would
      // render, click, and silently never persist.
      expect(settingsPatchFor(key, "true")).toBeNull();
      expect(settingsPatchFor(key, 1)).toBeNull();
      expect(typeof DEFAULT_SETTINGS[key]).toBe("boolean");
    }
  });

  it("keeps the board-setup affordances on and agent access off out of the box", () => {
    expect(DEFAULT_SETTINGS.boardSetupCommands).toBe(true);
    expect(DEFAULT_SETTINGS.boardSetupFileMenu).toBe(true);
    expect(DEFAULT_SETTINGS.boardSetupEditorMenu).toBe(true);
    // Agent access opens a port; nothing should do that until the user asks for it.
    expect(DEFAULT_SETTINGS.mcpEnabled).toBe(false);
    // And when it is turned on, it is on this machine only until the user says otherwise.
    expect(DEFAULT_SETTINGS.mcpBindAddress).toBe(MCP_DEFAULT_BIND_ADDRESS);
  });

  it("holds the MCP port to the unprivileged range", () => {
    expect(settingsPatchFor("mcpPort", "8080")).toEqual({ mcpPort: 8080 });
    expect(settingsPatchFor("mcpPort", 80)).toEqual({ mcpPort: MCP_PORT_MIN });
    expect(settingsPatchFor("mcpPort", 999999)).toEqual({ mcpPort: MCP_PORT_MAX });
    expect(settingsPatchFor("mcpPort", "not a port")).toBeNull();
  });

  // Not clamped the way the port is: an address has no nearest allowed value, and half of one is
  // not a request for anything, so a value that is not an address is refused outright.
  it("takes a bind address only when it is one, and stores one spelling of it", () => {
    expect(settingsPatchFor("mcpBindAddress", "0.0.0.0")).toEqual({ mcpBindAddress: "0.0.0.0" });
    expect(settingsPatchFor("mcpBindAddress", " 192.168.1.5 ")).toEqual({
      mcpBindAddress: "192.168.1.5",
    });
    expect(settingsPatchFor("mcpBindAddress", "[::1]")).toEqual({ mcpBindAddress: "::1" });
    for (const bad of [
      "",
      "192.168.1",
      "999.1.1.1",
      "evil.example",
      // A name, however special: it lands on 127.0.0.1 or ::1 depending on a hosts file.
      "localhost",
      "192.168.1.5%eth0",
      27125,
      null,
    ]) {
      expect(settingsPatchFor("mcpBindAddress", bad), String(bad)).toBeNull();
    }
  });

  // The declarative control is what could not be used here: Obsidian runs its `validate` on every
  // keystroke and writes every accepted one through, so typing 192.168.1.55 would bind
  // 192.168.1.5 on the way, and there is no blur to hold that back.
  it("draws the port and the bind address itself rather than as a control", () => {
    for (const key of HELD_KEYS) {
      const row = heldRow(key);
      expect(row, key).toBeDefined();
      expect(row && "render" in row && typeof row.render, key).toBe("function");
      expect(row && "control" in row && row.control, key).toBeFalsy();
    }
  });

  it("hands the row it is asked to draw to the tab, with the key it belongs to", () => {
    const drawn: HeldFieldKey[] = [];
    const defs = settingDefinitions(() => ALL_ON, "1.2.3", {
      copy: noop,
      regenerate: noop,
      renderHeldField: (key) => drawn.push(key),
    });
    for (const key of HELD_KEYS) {
      const row = rowsOf(defs)
        .map((r) => r.row)
        .find((d) => d.name === SETTING_COPY[key].name);
      // The row hands both straight on and reads neither, so nothing has to stand in for them.
      if (row && "render" in row) row.render({} as Setting, {} as SettingGroup);
    }
    expect(drawn).toEqual([...HELD_KEYS]);
  });

  // What the field must show once focus leaves it is the whole point: an emptied one showing a
  // grey 127.0.0.1 while the server is on 0.0.0.0 is the field lying about where the server is.
  it("puts a refused field back to what is really stored, and says why", () => {
    const stored = { ...DEFAULT_SETTINGS, mcpBindAddress: "0.0.0.0", mcpPort: 8080 };
    expect(heldFieldOutcome("mcpBindAddress", "localhost", stored, true)).toEqual({
      show: "0.0.0.0",
      commit: null,
      error: MCP_BIND_ADDRESS_INVALID,
      notice: MCP_BIND_ADDRESS_INVALID,
    });
    expect(heldFieldOutcome("mcpPort", "not a port", stored, true)).toEqual({
      show: "8080",
      commit: null,
      error: MCP_PORT_INVALID,
      notice: MCP_PORT_INVALID,
    });
  });

  // Emptying the field is how someone reaches for the default, not a mistake to be told about —
  // but the field still goes back to the truth rather than showing the placeholder.
  it("puts an emptied field back without interrupting", () => {
    const stored = { ...DEFAULT_SETTINGS, mcpBindAddress: "0.0.0.0" };
    for (const typed of ["", "   "]) {
      expect(
        heldFieldOutcome("mcpBindAddress", typed, stored, true),
        JSON.stringify(typed),
      ).toEqual({
        show: "0.0.0.0",
        commit: null,
        error: MCP_BIND_ADDRESS_INVALID,
        notice: null,
      });
    }
  });

  it("commits a value that was meant, in the spelling that gets stored", () => {
    expect(heldFieldOutcome("mcpBindAddress", " [::1] ", DEFAULT_SETTINGS, false)).toEqual({
      show: "::1",
      commit: { mcpBindAddress: "::1" },
      error: null,
      notice: null,
    });
    // Out of range is pulled into it, and the field then shows where it landed rather than what
    // was typed.
    expect(heldFieldOutcome("mcpPort", "80", DEFAULT_SETTINGS, false)).toEqual({
      show: String(MCP_PORT_MIN),
      commit: { mcpPort: MCP_PORT_MIN },
      error: null,
      notice: null,
    });
  });

  // Every write restarts the server. Re-typing the address it is already on must not.
  it("writes nothing when the value is the one already stored", () => {
    expect(
      heldFieldOutcome("mcpBindAddress", MCP_DEFAULT_BIND_ADDRESS, DEFAULT_SETTINGS, true),
    ).toEqual({
      show: MCP_DEFAULT_BIND_ADDRESS,
      commit: null,
      error: null,
      notice: null,
    });
    expect(
      heldFieldOutcome("mcpPort", String(DEFAULT_SETTINGS.mcpPort), DEFAULT_SETTINGS, true).commit,
    ).toBeNull();
  });

  // Settings are stored only where someone set them, so a field showing a default is showing a
  // value nobody chose. Typing that value is the choice, and dropping the write as a no-op would
  // throw it away — leaving a later release free to move the server the user deliberately put here.
  it("commits a value equal to the default when the default is all that was showing", () => {
    expect(
      heldFieldOutcome("mcpBindAddress", MCP_DEFAULT_BIND_ADDRESS, DEFAULT_SETTINGS, false).commit,
    ).toEqual({ mcpBindAddress: MCP_DEFAULT_BIND_ADDRESS });
    expect(
      heldFieldOutcome("mcpPort", String(DEFAULT_SETTINGS.mcpPort), DEFAULT_SETTINGS, false).commit,
    ).toEqual({ mcpPort: DEFAULT_SETTINGS.mcpPort });
  });

  it("trims the name comments are signed with", () => {
    expect(settingsPatchFor("userName", "  alex  ")).toEqual({ userName: "alex" });
  });
});

describe("the agent-access token rows", () => {
  // A token that cannot be replaced is a password only until it leaks. The row is there, and it is
  // dead until there is a token to replace.
  it("offers replacing the token, disabled until agent access is on", () => {
    const found = rows.find((r) => r.name === MCP_TOKEN_REGENERATE.name);
    expect(found).toBeDefined();
    const disabled = found && "disabled" in found ? found.disabled : undefined;
    expect(typeof disabled === "function" ? disabled() : false).toBe(true);
    const on = rowsOf(
      settingDefinitions(() => ({ ...DEFAULT_SETTINGS, mcpEnabled: true }), "1.2.3", {
        copy: noop,
        regenerate: noop,
        renderHeldField: noop,
      }),
    ).find((r) => r.row.name === MCP_TOKEN_REGENERATE.name)?.row;
    const onDisabled = on && "disabled" in on ? on.disabled : undefined;
    expect(typeof onDisabled === "function" ? onDisabled() : false).toBe(false);
  });

  // From Obsidian 1.13 there is no "Copy token" button, only the row; before it, the button sits on
  // that row. Naming the row is right on both, naming the button is right on neither of them alone.
  it("sends a replaced token that missed the clipboard to the row that copies it", () => {
    expect(MCP_TOKEN_REGENERATE.replacedNotCopied).toContain(`${MCP_TOKEN_COPY.name} row`);
    expect(MCP_TOKEN_REGENERATE.replacedNotCopied).not.toContain(MCP_TOKEN_COPY.button);
  });

  it("runs the action it was given", () => {
    let called = 0;
    const row = rowsOf(
      settingDefinitions(() => DEFAULT_SETTINGS, "1.2.3", {
        copy: noop,
        regenerate: () => {
          called += 1;
        },
        renderHeldField: noop,
      }),
    ).find((r) => r.row.name === MCP_TOKEN_REGENERATE.name)?.row;
    const action = row && "action" in row ? row.action : undefined;
    // Obsidian hands the row element and its index; neither is read here.
    action?.(document.createElement("div"), 0);
    expect(called).toBe(1);
  });
});

describe("the agents-in-columns rows", () => {
  it("sit under their own heading, after agent access, greyed until agent access is on", () => {
    const headings = SETTING_GROUPS.map((g) => g.heading);
    expect(headings.indexOf("Agents in columns")).toBe(headings.indexOf("AI assistant access") + 1);
    for (const key of ["agentCommand", "agentPrompt", "agentDelay"] as const) {
      expect(isRowDisabled(key, DEFAULT_SETTINGS), key).toBe(true);
      expect(isRowDisabled(key, { ...DEFAULT_SETTINGS, mcpEnabled: true }), key).toBe(false);
    }
  });

  it("are not on the tab at all, heading included, until the experimental switch is on", () => {
    const off = settingDefinitions(() => DEFAULT_SETTINGS, "1.2.3", {
      copy: noop,
      regenerate: noop,
      renderHeldField: noop,
    });
    const headings = off.filter(isGroup).map((g) => g.heading);
    expect(headings).not.toContain("Agents in columns");
    expect(headings.at(-2)).toBe("Experimental");
    const offRows = rowsOf(off).map((r) => r.row);
    for (const key of ["agentCommand", "agentPrompt", "agentDelay"] as const)
      expect(
        offRows.find((d) => d.name === SETTING_COPY[key].name),
        key,
      ).toBeUndefined();
    // Off, nothing else on the tab says what an agent column does, either.
    for (const row of offRows.filter((d) => d.name !== SETTING_COPY.experimentalAgentColumns.name))
      expect(descText(row.desc), row.name).not.toMatch(/agent column/);
    expect(bindAddressConfirm("0.0.0.0", DEFAULT_SETTINGS).message).not.toMatch(/agent column/);
    expect(bindAddressConfirm("0.0.0.0", ALL_ON).message).toMatch(/agent column/);
    expect(settingCopy("mcpBindAddress", ALL_ON).desc).toMatch(/start an agent on this computer/);
  });

  it("are switched on from the Experimental section, off out of the box", () => {
    expect(DEFAULT_SETTINGS.experimentalAgentColumns).toBe(false);
    const experimental = definitions.filter(isGroup).find((g) => g.heading === "Experimental");
    expect(experimental?.items).toMatchObject([
      { control: { type: "toggle", key: "experimentalAgentColumns" } },
    ]);
    expect(SETTING_COPY.experimentalAgentColumns.desc).toMatch(/Experimental/);
  });

  it("offers the wait as a slider from 0 to 60, and holds it to whole seconds in range", () => {
    expect(SETTING_CONTROLS.agentDelay).toEqual({ kind: "slider", min: 0, max: 60, step: 1 });
    expect(settingsPatchFor("agentDelay", 99)).toEqual({ agentDelay: 60 });
    expect(settingsPatchFor("agentDelay", 2.4)).toEqual({ agentDelay: 2 });
    expect(settingsPatchFor("agentDelay", "x")).toBeNull();
  });

  it("takes any text for a template, and nothing else", () => {
    expect(settingsPatchFor("agentCommand", "echo hi")).toEqual({ agentCommand: "echo hi" });
    expect(settingsPatchFor("agentPrompt", 5)).toBeNull();
  });

  // Storage is sparse so a release that improves the default reaches every install that never
  // chose its own. Writing the default back because the field was focused and left would freeze it.
  describe("leaving a template field", () => {
    const settings = { ...DEFAULT_SETTINGS, agentPrompt: "mine" };
    it("writes nothing when nothing was changed, the default included", () => {
      expect(
        templateFieldOutcome("agentCommand", DEFAULT_SETTINGS.agentCommand, settings, false),
      ).toBeNull();
      expect(templateFieldOutcome("agentPrompt", "mine", settings, true)).toBeNull();
    });
    it("goes back to the default when emptied or put back exactly as the default reads", () => {
      expect(templateFieldOutcome("agentPrompt", "  ", settings, true)).toBe("reset");
      expect(
        templateFieldOutcome("agentPrompt", DEFAULT_SETTINGS.agentPrompt, settings, true),
      ).toBe("reset");
      expect(templateFieldOutcome("agentCommand", "", DEFAULT_SETTINGS, false)).toBeNull();
    });
    it("writes an edit of the user's own", () => {
      expect(templateFieldOutcome("agentPrompt", "yours", settings, true)).toEqual({
        agentPrompt: "yours",
      });
    });
  });
});
