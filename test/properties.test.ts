// The one list of keys Folia Kanban knows, and the suggestions built from it.
//
// The first suite is the consolidation's proof: three places used to keep their own copy of this
// knowledge, and each is now derived. The literals below are those copies as they stood before the
// merge, so a change to `properties.ts` that quietly changes what the panel refuses, what a
// relationship type may take over, or what an agent is told, fails here rather than in a vault.

import { describe, expect, it } from "vitest";
import {
  FOLIA_CARD_KEYS,
  PANEL_FIELD_KEYS,
  SCALAR_ONLY_KEYS,
  TOOL_REFUSALS,
  boardSetting,
  editScalar,
  keySpellings,
  propertySuggestions,
  suggestedCardKeys,
} from "../src/model/properties";
import { BoardFrontmatterSchema } from "../src/model/schemas";
import type { CardFrontmatter } from "../src/model/types";

describe("the keys Folia Kanban knows", () => {
  it("reserves for itself exactly the card keys a relationship type could never take over", () => {
    expect([...FOLIA_CARD_KEYS].sort()).toEqual(
      [
        "status",
        "order",
        "priority",
        "area",
        "due",
        "assignee",
        "tags",
        "title",
        "context",
        "type",
        "created",
        "agent",
        "agent-run",
      ].sort(),
    );
  });

  it("suggests the agent-column keys only while that experimental feature is on", () => {
    expect(suggestedCardKeys(true)).toEqual(FOLIA_CARD_KEYS);
    expect(suggestedCardKeys(false)).toEqual(
      FOLIA_CARD_KEYS.filter((k) => k !== "agent" && k !== "agent-run"),
    );
  });

  it("hands the detail panel exactly the keys it edits through a control of its own", () => {
    expect([...PANEL_FIELD_KEYS].sort()).toEqual(
      ["status", "priority", "due", "assignee", "order", "type", "created", "title"].sort(),
    );
  });

  it("refuses an agent the keys a tool or a field owns, and every board key in every spelling", () => {
    expect(Object.keys(TOOL_REFUSALS).sort()).toEqual(
      [
        ...["status", "order", "priority", "due", "title", "folia-board", "agent", "columns"],
        ...["card-folder", "card_folder", "card-title", "card_title", "folia-view"],
        ...["priorities", "relations"],
      ].sort(),
    );
    expect(TOOL_REFUSALS["priority"]).toBe(
      "use update_card's own `priority` field, so the board remembers the value",
    );
    expect(TOOL_REFUSALS["agent"]).toBe(
      "agent configuration starts programs on this computer; it is edited by hand in the board note",
    );
    expect(TOOL_REFUSALS["columns"]).toBe(TOOL_REFUSALS["agent"]);
    expect(TOOL_REFUSALS["card_folder"]).toBe(TOOL_REFUSALS["card-folder"]);
  });

  // The board reads its settings through `BoardFrontmatterSchema` and `viewMode.ts`. A key added
  // there and not to the list in `properties.ts` would be one a tool could write onto a card that a
  // person later turns into a board.
  it("refuses every key the board note's reader names, in every spelling it reads", () => {
    const read = [...Object.keys(BoardFrontmatterSchema.shape), "folia-board", "folia-view"];
    for (const key of read) expect(TOOL_REFUSALS, key).toHaveProperty([key]);
    expect(keySpellings("card-folder")).toEqual(["card-folder", "card_folder"]);
    expect(boardSetting({ "card-folder": null, card_folder: "Cards" }, "card-folder")).toBe(
      "Cards",
    );
  });

  it("marks scalar-only exactly the card keys a list would break", () => {
    expect([...SCALAR_ONLY_KEYS].sort()).toEqual(["area"].sort());
  });

  it("declares every field CardFrontmatter spells out", () => {
    // The compiler already refuses a typed field this list does not know (see `types.ts`); this is
    // the same statement read from the other end, so the pairing is visible in a test too.
    const typed: (keyof CardFrontmatter)[] = ["status", "order", "priority", "area", "due"];
    for (const key of typed) expect(FOLIA_CARD_KEYS).toContain(key);
  });
});

describe("what the property-name field offers", () => {
  const lists = {
    folia: ["status", "priority", "due"],
    board: ["energy", "priority", "sprint"],
    vault: ["energy", "reviewer"],
    exclude: new Set<string>(),
    editedInPanel: new Set(["status", "priority", "due"]),
  };

  it("offers the plugin's own keys, then the board's, then the vault's", () => {
    expect(propertySuggestions(lists)).toEqual([
      // Marked, because the panel edits these three itself: the popup says where they live rather
      // than letting someone pick a name the Add button will refuse.
      { key: "status", group: "folia", editedInPanel: true },
      { key: "priority", group: "folia", editedInPanel: true },
      { key: "due", group: "folia", editedInPanel: true },
      { key: "energy", group: "board" },
      { key: "sprint", group: "board" },
      { key: "reviewer", group: "vault" },
    ]);
  });

  it("marks a name with a field of its own however either side spells it", () => {
    const shouty = { ...lists, board: ["Sprint"], editedInPanel: new Set(["SPRINT"]) };
    expect(propertySuggestions(shouty)).toContainEqual({
      key: "Sprint",
      group: "board",
      editedInPanel: true,
    });
  });

  it("never offers one name twice, whichever lists hold it", () => {
    const keys = propertySuggestions(lists).map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("leaves out the keys the card already carries, whichever list they came from", () => {
    const withExcluded = { ...lists, exclude: new Set(["priority", "energy"]) };
    expect(propertySuggestions(withExcluded).map((s) => s.key)).toEqual([
      "status",
      "due",
      "sprint",
      "reviewer",
    ]);
  });

  it("treats an excluded key as excluded however it is spelled", () => {
    const withExcluded = { ...lists, exclude: new Set(["Priority"]) };
    expect(propertySuggestions(withExcluded).map((s) => s.key)).not.toContain("priority");
  });
});

describe("editing a property value keeps its type", () => {
  it("passes text through untouched for a string", () => {
    expect(editScalar("home", " 5 ")).toEqual({ ok: true, value: " 5 " });
    expect(editScalar("home", "")).toEqual({ ok: true, value: "" });
  });

  it.each([
    ["5", 5],
    [" 5 ", 5],
    ["-2.5", -2.5],
    ["+3", 3],
    [".5", 0.5],
    ["5.", 5],
    ["1e3", 1000],
    ["0", 0],
  ])("reads %j as the number %d", (text, value) => {
    expect(editScalar(3, text)).toEqual({ ok: true, value });
  });

  it.each(["abc", "", "   ", "0x10", "5,5", "1 000", "Infinity", "NaN", "1e999", "5abc"])(
    "refuses %j for a number, rather than writing a string, a zero or NaN",
    (text) => {
      expect(editScalar(3, text)).toEqual({
        ok: false,
        reason:
          "This property holds a number. To store text, add it again below under the same name.",
      });
    },
  );

  it.each(["12345678901234567890", "9007199254740993.0", "12345678901234567890.5"])(
    "refuses %j, whose whole part has more digits than a number can keep",
    (text) => {
      expect(editScalar(3, text)).toEqual({
        ok: false,
        reason: "This number has more digits than the property can keep exactly.",
      });
    },
  );

  it("still reads a long fraction or an exponent the way a number does", () => {
    expect(editScalar(3, "0.12345678901234567890")).toEqual({
      ok: true,
      value: 0.12345678901234568,
    });
    expect(editScalar(3, "1e21")).toEqual({ ok: true, value: 1e21 });
  });

  it.each([
    ["true", true],
    ["false", false],
    ["TRUE", true],
    [" False ", false],
  ])("reads %j as the boolean %s", (text, value) => {
    expect(editScalar(true, text)).toEqual({ ok: true, value });
  });

  it.each(["yes", "no", "on", "1", "0", "", "truthy"])(
    "refuses %j for a boolean, since Obsidian reads it as a string",
    (text) => {
      expect(editScalar(false, text)).toEqual({
        ok: false,
        reason:
          "This property holds true or false. To store text, add it again below under the same name.",
      });
    },
  );
});
