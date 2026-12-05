import { describe, it, expect, vi } from "vitest";
import {
  applyReloc,
  buildBoard,
  claimInStep,
  resolveCardFolder,
  columnEffectiveOrders,
  computeDropOrder,
  deriveContext,
  findDoneColumn,
  makeTodoPath,
  moveSubtask,
  boardLinkResolver,
  syncSubcardLines,
  syncSubtaskClaim,
  parseTodoPath,
  reassignColumn,
  isComputedOrder,
  filterVisiblePaths,
  type FilterVisibility,
  makeCardDragId,
  moveCard,
  moveColumn,
  nestedCards,
  planDrop,
  resolveDragReloc,
  resolveDrop,
  splitCardDragId,
  subtaskRef,
  isTodoLine,
  subtreePaths,
} from "../src/model/board";
import type { Board, BoardConfig, Card, ColumnDef, SubItem, TodoLine } from "../src/model/types";
import { BLOCKS } from "../src/model/relationships";

const config: BoardConfig = {
  path: "Board.md",
  cardFolder: "Tasks",
  titleMode: "filename",
  priorities: [],
  relations: [BLOCKS],
  columns: [
    { id: "todo", title: "Todo" },
    { id: "doing", title: "Doing" },
    { id: "done", title: "Done" },
  ],
};

function card(
  basename: string,
  fm: Partial<Card["frontmatter"]> = {},
  childLinks: string[] = [],
): Card {
  return {
    path: `Tasks/${basename}.md`,
    basename,
    title: basename,
    titleSource: "filename",
    frontmatter: fm,
    childLinks,
  };
}

describe("buildBoard", () => {
  it("groups top-level cards by status into columns", () => {
    const b = buildBoard(config, [
      card("A", { status: "todo" }),
      card("B", { status: "doing" }),
      card("C", { status: "done" }),
    ]);
    expect(b.columns["todo"]).toEqual(["Tasks/A.md"]);
    expect(b.columns["doing"]).toEqual(["Tasks/B.md"]);
    expect(b.columns["done"]).toEqual(["Tasks/C.md"]);
  });

  it("places cards with an unknown status into the first column (nothing lost)", () => {
    const b = buildBoard(config, [card("X", { status: "weird" })]);
    expect(b.columns["todo"]).toEqual(["Tasks/X.md"]);
  });

  it("excludes subcards (linked by a parent) from the board top level", () => {
    const b = buildBoard(config, [
      card("Parent", { status: "todo" }, ["Child"]),
      card("Child", { status: "todo" }),
    ]);
    expect(b.columns["todo"]).toEqual(["Tasks/Parent.md"]); // Child is nested, not top-level
    expect(b.parentOf["Tasks/Child.md"]).toBe("Tasks/Parent.md");
  });

  it("surfaces cards in a mutual/cyclic subcard link as top-level instead of dropping them", () => {
    const b = buildBoard(config, [
      card("A", { status: "todo" }, ["B"]),
      card("B", { status: "todo" }, ["A"]), // A<->B cycle: neither has a real top-level root
    ]);
    expect((b.columns["todo"] ?? []).sort()).toEqual(["Tasks/A.md", "Tasks/B.md"]); // nothing vanishes
    // A cycle has no genuine parentage, so neither card is anyone's nested child — childrenOf is
    // empty for both. (Otherwise each would render doubly: top-level AND nested under the other.)
    expect(b.childrenOf["Tasks/A.md"]).toBeUndefined();
    expect(b.childrenOf["Tasks/B.md"]).toBeUndefined();
  });
});

describe("childrenOf (nested subcard rendering)", () => {
  it("inverts parentOf into ordered children, ordered by order then basename", () => {
    const b = buildBoard(config, [
      card("Parent", { status: "todo" }, ["Zeta", "Yankee", "Echo"]),
      card("Zeta", { status: "todo" }), // unordered -> sorted alphabetically after ordered ones
      card("Yankee", { status: "todo", order: 2 }),
      card("Echo", { status: "todo", order: 1 }),
    ]);
    // Echo (order 1) then Yankee (order 2) then the unordered Zeta — same ranking columns use.
    expect(b.childrenOf["Tasks/Parent.md"]).toEqual([
      "Tasks/Echo.md",
      "Tasks/Yankee.md",
      "Tasks/Zeta.md",
    ]);
  });

  it("nests a grandchild under its parent when neither claims a column of its own", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", {}, ["Leaf"]),
      card("Leaf", {}),
    ]);
    // Only Root is top-level; Mid and Leaf have no status, so they follow Root's column.
    expect(b.columns["todo"]).toEqual(["Tasks/Root.md"]);
    expect(b.columns["doing"]).toEqual([]);
    expect(b.columns["done"]).toEqual([]);
    // The full chain is reachable via childrenOf so recursive rendering surfaces every card once.
    expect(b.childrenOf["Tasks/Root.md"]).toEqual(["Tasks/Mid.md"]);
    expect(b.childrenOf["Tasks/Mid.md"]).toEqual(["Tasks/Leaf.md"]);
  });

  it("keeps a subcard nested when its own status names its parent's column", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", { status: "todo" }),
    ]);
    expect(b.columns["todo"]).toEqual(["Tasks/Root.md"]);
    expect(b.childrenOf["Tasks/Root.md"]).toEqual(["Tasks/Mid.md"]);
  });

  it("places a subcard in the column its own status names, once, with its parent recorded", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", { status: "doing" }, ["Leaf"]),
      card("Leaf", { status: "done" }),
    ]);
    expect(b.columns["todo"]).toEqual(["Tasks/Root.md"]);
    expect(b.columns["doing"]).toEqual(["Tasks/Mid.md"]);
    expect(b.columns["done"]).toEqual(["Tasks/Leaf.md"]);
    // Each moved subcard leaves its parent's nested group, so nothing renders twice...
    expect(b.childrenOf["Tasks/Root.md"]).toBeUndefined();
    expect(b.childrenOf["Tasks/Mid.md"]).toBeUndefined();
    // ...but the parentage the `↳ parent` reference reads is still there.
    expect(b.placedOf["Tasks/Mid.md"]).toBe("Tasks/Root.md");
    expect(b.placedOf["Tasks/Leaf.md"]).toBe("Tasks/Mid.md");
  });

  it("carries a placed subcard's own nested subtree with it", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", { status: "doing" }, ["Leaf"]),
      card("Leaf", {}),
    ]);
    expect(b.columns["doing"]).toEqual(["Tasks/Mid.md"]);
    expect(b.columns["done"]).toEqual([]);
    // Leaf claims nothing, so it follows Mid — into Mid's new column, still nested under it.
    expect(b.childrenOf["Tasks/Mid.md"]).toEqual(["Tasks/Leaf.md"]);
  });

  it("does not infinite-loop on a cycle and leaves its members childless", () => {
    // A->B->C->A. buildBoard returns without hanging; cycle members have no genuine parent.
    const b = buildBoard(config, [
      card("A", { status: "todo" }, ["B"]),
      card("B", { status: "todo" }, ["C"]),
      card("C", { status: "todo" }, ["A"]),
    ]);
    expect((b.columns["todo"] ?? []).sort()).toEqual(["Tasks/A.md", "Tasks/B.md", "Tasks/C.md"]);
    expect(Object.keys(b.childrenOf)).toEqual([]);
    // `parentOf` links every cycle member, but none of them is anybody's placed subitem — so no
    // tile claims a `↳ parent` it does not visibly have.
    expect(Object.keys(b.placedOf)).toEqual([]);
  });
});

describe("subtreePaths (§ collapse-all/expand-all root set)", () => {
  it("walks the full nested subtree of every root, roots included", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", {}, ["Leaf"]),
      card("Leaf", {}),
      card("Other", { status: "todo" }),
    ]);
    expect(subtreePaths(b, ["Tasks/Root.md", "Tasks/Other.md"]).sort()).toEqual(
      ["Tasks/Leaf.md", "Tasks/Mid.md", "Tasks/Other.md", "Tasks/Root.md"].sort(),
    );
  });

  it("does not infinite-loop on a cycle", () => {
    const b = buildBoard(config, [
      card("A", { status: "todo" }, ["B"]),
      card("B", { status: "todo" }, ["C"]),
      card("C", { status: "todo" }, ["A"]),
    ]);
    // Cycle members have no genuine childrenOf entry (see above), so each root walks alone.
    expect(subtreePaths(b, ["Tasks/A.md"])).toEqual(["Tasks/A.md"]);
  });

  it("returns just the roots when none has children", () => {
    const b = buildBoard(config, [card("Solo", { status: "todo" })]);
    expect(subtreePaths(b, ["Tasks/Solo.md"])).toEqual(["Tasks/Solo.md"]);
  });
});

describe("nestedCards (§ filters lift a matching subcard past a non-matching parent)", () => {
  it("reports every genuinely-nested, non-placed card with its inherited column and parent", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", {}, ["Leaf"]),
      card("Leaf", {}),
    ]);
    expect(nestedCards(b).sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "Tasks/Leaf.md", column: "todo", parentPath: "Tasks/Mid.md" },
      { path: "Tasks/Mid.md", column: "todo", parentPath: "Tasks/Root.md" },
    ]);
  });

  it("omits a placed subcard (already a column entry via its own status)", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", { status: "doing" }, ["Leaf"]),
      card("Leaf", {}),
    ]);
    // Mid is placed (its own column), so it is not reported; Leaf inherits Mid's column.
    expect(nestedCards(b)).toEqual([
      { path: "Tasks/Leaf.md", column: "doing", parentPath: "Tasks/Mid.md" },
    ]);
  });

  it("omits top-level cards, including cycle members", () => {
    const b = buildBoard(config, [
      card("A", { status: "todo" }, ["B"]),
      card("B", { status: "todo" }, ["A"]),
    ]);
    expect(nestedCards(b)).toEqual([]);
  });

  it("returns an empty list for a board with no nesting", () => {
    const b = buildBoard(config, [card("Solo", { status: "todo" })]);
    expect(nestedCards(b)).toEqual([]);
  });
});

describe("filterVisiblePaths (§ what a filter actually shows, for counting)", () => {
  const laneConfig: BoardConfig = {
    ...config,
    columns: [
      { id: "todo", title: "Todo" },
      { id: "research", title: "Research", filter: "area:research" },
    ],
  };
  /** The rules for a board with nothing collapsed, unless overridden. Lane rules are the model's. */
  const rules = (over: Partial<FilterVisibility> = {}): FilterVisibility => ({
    matches: () => true,
    showsChildren: () => true,
    ctx: { today: "2026-09-10", doneColumnId: "done", relations: {} },
    ...over,
  });

  it("always includes a card standing in a plain column, filter or not", () => {
    // Solo stands on its own; Placed is a subcard whose own status puts it in a column of its own,
    // which is a bucket member exactly like a top-level card and renders there whatever the filter
    // says about its parent.
    const b = buildBoard(config, [
      card("Solo", { status: "todo" }),
      card("Root", { status: "todo" }, ["Placed"]),
      card("Placed", { status: "doing" }),
    ]);
    const visible = filterVisiblePaths(b, rules({ matches: () => false }));
    expect(visible.has("Tasks/Solo.md")).toBe(true);
    expect(visible.has("Tasks/Placed.md")).toBe(true);
  });

  it("includes a card in a lane's bucket that no lane pulls in — the fallback column draws it", () => {
    // Its own `status` names the lane, so buildBoard files it there — but a lane ignores its bucket
    // and pulls by its rule, which this card fails. The board's first plain column takes it in
    // instead of the card being drawn nowhere, so the tally may count it.
    const b = buildBoard(laneConfig, [card("Stray", { status: "research", area: "home" })]);
    expect(filterVisiblePaths(b, rules()).has("Tasks/Stray.md")).toBe(true);
  });

  it("excludes it when the board has no plain column to fall back to", () => {
    // Every column is a rule-view, so a card matching no rule has no place the board can give it.
    const allLanes: BoardConfig = {
      ...config,
      columns: [
        { id: "research", title: "Research", filter: "area:research" },
        { id: "garden", title: "Garden", filter: "area:garden" },
      ],
    };
    const b = buildBoard(allLanes, [card("Stray", { status: "research", area: "home" })]);
    expect(filterVisiblePaths(b, rules()).has("Tasks/Stray.md")).toBe(false);
  });

  it("includes a card in a lane's bucket that the lane does pull in", () => {
    const b = buildBoard(laneConfig, [card("Real", { status: "research", area: "research" })]);
    expect(filterVisiblePaths(b, rules()).has("Tasks/Real.md")).toBe(true);
  });

  it("includes a card another lane pulls in, though its own status names a lane that will not", () => {
    // Every lane pulls from every bucket, so the lane a card's `status` happens to name is not the
    // only one that can draw it: this card fails laneA's rule but passes laneB's, and laneB shows
    // it. Asking only the column its status names would deny a card the user is looking at.
    const twoLanes: BoardConfig = {
      ...config,
      columns: [
        { id: "todo", title: "Todo" },
        { id: "laneA", title: "Lane A", filter: "area:aaa" },
        { id: "laneB", title: "Lane B", filter: "area:bbb" },
      ],
    };
    const b = buildBoard(twoLanes, [card("Cross", { status: "laneA", area: "bbb" })]);
    expect(filterVisiblePaths(b, rules()).has("Tasks/Cross.md")).toBe(true);
  });

  it("includes a matching nested card whose non-matching parent lifts it", () => {
    const b = buildBoard(config, [card("Root", { status: "todo" }, ["Leaf"]), card("Leaf", {})]);
    const matches = (p: string) => p === "Tasks/Leaf.md";
    const visible = filterVisiblePaths(b, rules({ matches }));
    expect(visible.has("Tasks/Leaf.md")).toBe(true); // lifted
    // Root stands in a plain column, so it renders SOMEWHERE regardless of whether it matches — a
    // caller ANDs this with its own match predicate to decide whether to CREDIT it as a match.
    expect(visible.has("Tasks/Root.md")).toBe(true);
  });

  it("includes a matching nested card whose matching parent nests it, even in a lane's column", () => {
    // The lane genuinely pulls Root in (`area: research`), so Root is on screen and SubcardGroup
    // nests Child below it. Nesting is not lane-scoped — only the LIFT is — so Child counts.
    const b = buildBoard(laneConfig, [
      card("Root", { status: "research", area: "research" }, ["Child"]),
      card("Child", {}),
    ]);
    const visible = filterVisiblePaths(b, rules());
    expect(visible.has("Tasks/Root.md")).toBe(true);
    expect(visible.has("Tasks/Child.md")).toBe(true);
  });

  it("excludes a matching nested card whose non-matching parent's inherited column is a lane", () => {
    const b = buildBoard(laneConfig, [
      card("Root", { status: "research", area: "research" }, ["Child"]),
      card("Child", {}),
    ]);
    const matches = (p: string) => p === "Tasks/Child.md";
    const visible = filterVisiblePaths(b, rules({ matches }));
    expect(visible.has("Tasks/Child.md")).toBe(false); // would need a lift, but its column is a lane
  });

  it("excludes a matching nested card whose matching parent is collapsed", () => {
    // The two branches are exclusive, the way Column has them: a collapsed parent draws no group,
    // and its child is NOT lifted instead (the lift is for a parent that does not match). Counting
    // it would credit a match the board shows nowhere.
    const b = buildBoard(config, [card("Root", { status: "todo" }, ["Leaf"]), card("Leaf", {})]);
    const rootCollapsed = (p: string) => p !== "Tasks/Root.md";
    expect(
      filterVisiblePaths(b, rules({ showsChildren: rootCollapsed })).has("Tasks/Leaf.md"),
    ).toBe(false);
    expect(filterVisiblePaths(b, rules()).has("Tasks/Leaf.md")).toBe(true);
  });

  it("excludes a nested card that does not match, however visible its parent is", () => {
    const b = buildBoard(config, [card("Root", { status: "todo" }, ["Leaf"]), card("Leaf", {})]);
    const matches = (p: string) => p === "Tasks/Root.md";
    expect(filterVisiblePaths(b, rules({ matches })).has("Tasks/Leaf.md")).toBe(false);
  });

  it("lifts a matching grandchild whose immediate parent breaks the chain", () => {
    const b = buildBoard(config, [
      card("Root", { status: "todo" }, ["Mid"]),
      card("Mid", {}, ["Leaf"]),
      card("Leaf", {}),
    ]);
    // Root matches (irrelevant, it's already visible either way); Mid does not; Leaf does. Only
    // the IMMEDIATE parent decides: Mid does not match, so Leaf cannot nest and is lifted instead
    // — a matching ancestor further up neither saves it nor is needed.
    const matches = (p: string) => p === "Tasks/Root.md" || p === "Tasks/Leaf.md";
    expect(filterVisiblePaths(b, rules({ matches })).has("Tasks/Leaf.md")).toBe(true);
  });
});

describe("ordering", () => {
  it("sorts unordered cards alphabetically", () => {
    const ranked = columnEffectiveOrders([card("Charlie"), card("Alpha"), card("Bravo")]);
    expect(ranked.map((r) => r.card.basename)).toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  it("places ordered cards first, then unordered alphabetically (no synthetic/real collisions)", () => {
    // D has order 1.5 (sorts first); A,B,C unordered get distinct effs beyond the max real order.
    const ranked = columnEffectiveOrders([
      card("A"),
      card("B"),
      card("C"),
      card("D", { order: 1.5 }),
    ]);
    expect(ranked.map((r) => r.card.basename)).toEqual(["D", "A", "B", "C"]);
    // every effective order is distinct, so a drop can never resolve to a duplicate rank
    expect(new Set(ranked.map((r) => r.eff)).size).toBe(ranked.length);
  });

  it("computeDropOrder returns midpoints / edges", () => {
    const cards = [card("A"), card("B"), card("C")]; // eff 0,1,2
    expect(computeDropOrder(cards, 0)).toBe(-1); // before A
    expect(computeDropOrder(cards, 1)).toBe(0.5); // between A,B
    expect(computeDropOrder(cards, 3)).toBe(3); // after C
    expect(computeDropOrder([], 0)).toBe(0); // empty column
  });

  it("a move writes exactly one order and lands in the right spot", () => {
    const cards = [card("A"), card("B"), card("C")];
    // move C to the very top of its column
    const b = buildBoard(
      config,
      cards.map((c) => ({ ...c, frontmatter: { status: "todo" } })),
    );
    const mut = moveCard(b, b.cards["Tasks/C.md"]!, "todo", 0)!;
    expect(mut.setFrontmatter).toEqual({ status: "todo", order: -1 });
    // apply and rebuild: C now first
    const moved = cards.map((c) =>
      c.basename === "C"
        ? card("C", { status: "todo", order: -1 })
        : card(c.basename, { status: "todo" }),
    );
    expect(buildBoard(config, moved).columns["todo"]).toEqual([
      "Tasks/C.md",
      "Tasks/A.md",
      "Tasks/B.md",
    ]);
  });
});

describe("a subcard reaching Done and its parent's checklist line", () => {
  function link(target: string, index: number, done = false): SubItem {
    return { kind: "card", text: `[[${target}]]`, done, link: target, index, occurrence: 0 };
  }
  const todoLine: SubItem = { kind: "todo", text: "Plain", done: false, index: 0, occurrence: 0 };
  function withItems(basename: string, fm: Partial<Card["frontmatter"]>, items: SubItem[]): Card {
    return {
      ...card(
        basename,
        fm,
        items.flatMap((s) => (s.kind === "card" && s.link ? [s.link] : [])),
      ),
      subItems: items,
      stats: {
        checklist: items.length,
        checklistDone: items.filter((s) => s.done).length,
        subcards: items.filter((s) => s.kind === "card").length,
        comments: 0,
        commentMarks: [],
        nextTodos: [],
      },
    };
  }

  it("moving the child into Done ticks the parent line, out of Done unticks it — by link", () => {
    const parent = withItems("Parent", { status: "todo" }, [todoLine, link("Child", 1)]);
    const b = buildBoard(config, [parent, card("Child", { status: "next" })]);
    expect(moveCard(b, b.cards["Tasks/Child.md"]!, "done", 0)).toMatchObject({
      path: "Tasks/Child.md",
      setFrontmatter: { status: "done" },
      parentLines: [{ path: "Tasks/Parent.md", links: ["Child"], done: true }],
    });
    // Not yet ticked and heading somewhere that is not Done: the line already says so, no write.
    expect(moveCard(b, b.cards["Tasks/Child.md"]!, "doing", 0)?.parentLines).toBeUndefined();

    const ticked = withItems("Parent", { status: "todo" }, [todoLine, link("Child", 1, true)]);
    const b2 = buildBoard(config, [ticked, card("Child", { status: "done" })]);
    expect(moveCard(b2, b2.cards["Tasks/Child.md"]!, "todo", 0)?.parentLines).toEqual([
      { path: "Tasks/Parent.md", links: ["Child"], done: false },
    ]);
    // A reorder says nothing about finishing.
    expect(moveCard(b2, b2.cards["Tasks/Child.md"]!, "done", 0)?.parentLines).toBeUndefined();
  });

  it("treats a drop in the column a status-less card renders in as a reorder", () => {
    // A and B link each other, so neither nests and both render top-level in the first column.
    const b = buildBoard(config, [
      withItems("A", { status: "todo" }, [link("B", 0, true)]),
      withItems("B", {}, [link("A", 0)]),
    ]);
    expect(b.columns["todo"]).toEqual(["Tasks/A.md", "Tasks/B.md"]);
    // The note's own record still says its `status` changed; only the checkbox reads it as a reorder.
    expect(moveCard(b, b.cards["Tasks/B.md"]!, "todo", 0)).toMatchObject({
      history: "Moved from — to Todo",
    });
    expect(moveCard(b, b.cards["Tasks/B.md"]!, "todo", 0)?.parentLines).toBeUndefined();
    expect(moveCard(b, b.cards["Tasks/B.md"]!, "doing", 0)?.parentLines).toEqual([
      { path: "Tasks/A.md", links: ["B"], done: false },
    ]);
    // Unless the first column IS Done: landing there is the statement, whatever the tile did.
    const doneFirst = { ...config, columns: [...config.columns].reverse() };
    const b2 = buildBoard(doneFirst, [
      withItems("A", { status: "todo" }, [link("B", 0)]),
      withItems("B", {}, [link("A", 0)]),
    ]);
    expect(moveCard(b2, b2.cards["Tasks/B.md"]!, "done", 0)?.parentLines).toEqual([
      { path: "Tasks/A.md", links: ["B"], done: true },
    ]);
  });

  it("a self-link is never counted done through its own status, since it is never ticked for it", () => {
    const self = withItems("Loop", { status: "done" }, [link("Loop", 0)]);
    expect(buildBoard(config, [self]).cards["Tasks/Loop.md"]?.stats?.checklistDone).toBe(0);
  });

  it("writes every note that links the child, and nothing when no note does", () => {
    const b = buildBoard(config, [
      withItems("A", { status: "todo" }, [link("Child", 0)]),
      withItems("B", { status: "doing" }, [link("Tasks/Child", 0), link("Child", 1)]),
      card("Child", { status: "todo" }),
      card("Loner", { status: "todo" }),
    ]);
    expect(syncSubcardLines(b, "Tasks/Child.md", "done")?.parentLines).toEqual([
      { path: "Tasks/A.md", links: ["Child"], done: true },
      { path: "Tasks/B.md", links: ["Tasks/Child", "Child"], done: true },
    ]);
    expect(syncSubcardLines(b, "Tasks/Loner.md", "done")).toBeNull();
  });

  it("leaves the line alone on a board with no done column", () => {
    const cols = [
      { id: "open", title: "Open" },
      { id: "later", title: "Later" },
    ];
    const b = buildBoard({ ...config, columns: cols }, [
      withItems("Parent", { status: "open" }, [link("Child", 0)]),
      card("Child", { status: "open" }),
    ]);
    expect(moveCard(b, b.cards["Tasks/Child.md"]!, "later", 0)?.parentLines).toBeUndefined();
  });

  it("binds an ambiguous link the way the vault does, when the vault answers", () => {
    // The rule Obsidian applies and the basename index could not: a name two folders share binds
    // to the note beside the one that wrote the link.
    const sameFolder = (link: string, source: string) =>
      link === "Child" ? `${source.slice(0, source.lastIndexOf("/"))}/Child.md` : null;
    const b = buildBoard(
      config,
      [
        {
          ...withItems("Parent", { status: "todo" }, [link("Child", 0)]),
          path: "Tasks/x/Parent.md",
        },
        { ...card("Child", { status: "todo" }), path: "Tasks/x/Child.md" },
        { ...card("Child", { status: "todo" }), path: "Tasks/y/Child.md" },
      ],
      {},
      sameFolder,
    );
    expect(boardLinkResolver(b, "Tasks/x/Parent.md")("Child")).toBe("Tasks/x/Child.md");
    expect(b.parentOf["Tasks/x/Child.md"]).toBe("Tasks/x/Parent.md");
    expect(b.parentOf["Tasks/y/Child.md"]).toBeUndefined();
  });

  it("binds nothing when the vault names a note that is not a card on this board", () => {
    const elsewhere = () => "Elsewhere/Child.md";
    const b = buildBoard(
      config,
      [
        withItems("Parent", { status: "todo" }, [link("Child", 0)]),
        card("Child", { status: "todo" }),
      ],
      {},
      elsewhere,
    );
    expect(boardLinkResolver(b, "Tasks/Parent.md")("Child")).toBeNull();
    expect(b.parentOf["Tasks/Child.md"]).toBeUndefined();
  });

  it("hands the vault the link name alone, without its anchor or its alias", () => {
    const seen: string[] = [];
    buildBoard(
      config,
      [
        withItems("Parent", { status: "todo" }, [link("Child#Notes|see this", 0)]),
        card("Child", {}),
      ],
      {},
      (link, source) => {
        seen.push(`${link} @ ${source}`);
        return null;
      },
    );
    expect(seen).toContain("Child @ Tasks/Parent.md");
  });

  it("reads the note name out of every way a link can be decorated", () => {
    const seen: string[] = [];
    const b = buildBoard(config, [card("Child", {})], {}, (link) => {
      seen.push(link);
      return null;
    });
    const resolve = boardLinkResolver(b, "Tasks/Parent.md");
    for (const l of ["Child#h|al", "Child|al#h", "Child.md#h", "  Child  ", "Sub/Child#^block"]) {
      resolve(l);
    }
    expect(seen).toEqual(["Child", "Child", "Child.md", "Child", "Sub/Child"]);
    // A link to a heading of the note it is written in names no card, and the vault is not asked.
    expect(resolve("#Notes")).toBeNull();
    expect(resolve("|alias")).toBeNull();
    expect(seen).toHaveLength(5);
  });

  it("does not bind an ambiguous link to either card", () => {
    const b = buildBoard(config, [
      withItems("Parent", { status: "todo" }, [link("Child", 0)]),
      { ...card("Child", { status: "todo" }), path: "Tasks/x/Child.md" },
      { ...card("Child", { status: "todo" }), path: "Tasks/y/Child.md" },
    ]);
    expect(boardLinkResolver(b, "Tasks/Parent.md")("Child")).toBeNull();
    expect(syncSubcardLines(b, "Tasks/x/Child.md", "done")).toBeNull();
  });

  it("counts an unticked line as done while its child sits in Done (a status edited by hand)", () => {
    // `buildBoard` writes the counted stats onto the card, so each reading gets fresh cards.
    const parent = () => withItems("Parent", { status: "todo" }, [todoLine, link("Child", 1)]);
    const doneOf = (child: Card, p = parent()) =>
      buildBoard(config, [p, child]).cards["Tasks/Parent.md"]?.stats?.checklistDone;
    expect(doneOf(card("Child", { status: "done" }))).toBe(1);
    // A ticked line is not counted twice, and a child anywhere else is not counted at all.
    const ticked = withItems("Parent", { status: "todo" }, [todoLine, link("Child", 1, true)]);
    expect(doneOf(card("Child", { status: "done" }), ticked)).toBe(1);
    expect(doneOf(card("Child", { status: "doing" }))).toBe(0);
    expect(doneOf(card("Child"))).toBe(0);
  });

  it("ticking the parent line by hand gives the answer an inline todo gives", () => {
    const b = buildBoard(config, [
      withItems("Parent", { status: "todo" }, [
        link("Placed", 0),
        link("Home", 1),
        link("Finished", 2, true),
      ]),
      card("Placed", { status: "doing" }),
      card("Home"),
      card("Finished", { status: "done" }),
    ]);
    // Ticking a child that stands somewhere sends it to Done, recorded in its note as a move.
    expect(syncSubtaskClaim(b, "Tasks/Parent.md", link("Placed", 0), true)).toEqual({
      path: "Tasks/Placed.md",
      setFrontmatter: { status: "done" },
      history: "Moved from Doing to Done",
    });
    // Un-ticking one in Done drops its claim: it rejoins its card.
    expect(syncSubtaskClaim(b, "Tasks/Parent.md", link("Finished", 2), false)).toEqual({
      path: "Tasks/Finished.md",
      unsetFrontmatter: ["status"],
      history: "Moved from Done to Todo",
    });
    // The write lands in another note, so the position alone never names it: the link the person
    // was shown must still be on that line, or nothing is written.
    expect(syncSubtaskClaim(b, "Tasks/Parent.md", link("Home", 0), true)).toBeNull();
    expect(
      syncSubtaskClaim(
        b,
        "Tasks/Parent.md",
        { kind: "card", text: "[[Placed]]", done: false, index: 0, occurrence: 0 },
        true,
      ),
    ).toBeNull();
    // Another card listing the same child follows; the clicked note itself is not written twice.
    const b2 = buildBoard(config, [
      withItems("Parent", { status: "todo" }, [link("Placed", 0)]),
      withItems("Other", { status: "doing" }, [link("Placed", 0)]),
      card("Placed", { status: "doing" }),
    ]);
    expect(syncSubtaskClaim(b2, "Tasks/Parent.md", link("Placed", 0), true)).toMatchObject({
      path: "Tasks/Placed.md",
      setFrontmatter: { status: "done" },
      parentLines: [{ path: "Tasks/Other.md", links: ["Placed"], done: true }],
    });
    // A child claiming nothing is left where it is, ticked or not.
    expect(syncSubtaskClaim(b, "Tasks/Parent.md", link("Home", 1), true)).toBeNull();
    expect(syncSubtaskClaim(b, "Tasks/Parent.md", link("Home", 1), false)).toBeNull();
    expect(syncSubtaskClaim(b, "Tasks/Parent.md", link("Placed", 0), false)).toBeNull(); // still in Doing
  });
});

describe("moveCard mutation", () => {
  const b = buildBoard(config, [card("A", { status: "todo" }), card("B", { status: "doing" })]);

  it("describes a cross-column move in history", () => {
    const mut = moveCard(b, b.cards["Tasks/A.md"]!, "doing", 0)!;
    expect(mut.setFrontmatter?.status).toBe("doing");
    expect(mut.history).toBe("Moved from Todo to Doing");
  });

  it("describes a same-column reorder in history", () => {
    const mut = moveCard(b, b.cards["Tasks/A.md"]!, "todo", 0)!;
    expect(mut.history).toBe("Reordered within Todo");
  });
});

describe("deriveContext (#14)", () => {
  it("returns the immediate subfolder for a card nested under the card folder", () => {
    expect(deriveContext("Tasks", "Tasks/Acme/Foo.md")).toBe("Acme");
  });
  it("returns undefined for a card sitting directly in the card folder", () => {
    expect(deriveContext("Tasks", "Tasks/Foo.md")).toBeUndefined();
  });
  it("returns only the FIRST subfolder for a deeply nested card", () => {
    expect(deriveContext("Tasks", "Tasks/Acme/Sub/Foo.md")).toBe("Acme");
  });
  it("takes the card folder as already resolved, so a trailing slash matches nothing", () => {
    // `readConfig` is the single place that turns the raw property into a path; tolerating a
    // second shape here would let a card's context depend on which spelling reached this far.
    expect(deriveContext("Tasks/", "Tasks/Acme/Foo.md")).toBeUndefined();
  });
  it("returns undefined for a path outside the card folder", () => {
    expect(deriveContext("Tasks", "Other/Acme/Foo.md")).toBeUndefined();
  });
});

describe("resolveCardFolder (#20260821.08)", () => {
  const board = "basic/Example Board.md";
  /** Resolve `value` against a vault where exactly `folders` and `files` exist. */
  const pick = (boardPath: string, value: string, folders: string[] = [], files: string[] = []) =>
    resolveCardFolder(
      boardPath,
      value,
      (p) => (folders.includes(p) ? "folder" : files.includes(p) ? "file" : null),
      () => folders,
    );

  describe("which readings a value allows", () => {
    it("prefers the vault-root reading of a plain path, with the board note's as fallback", () => {
      expect(pick(board, "Cards", ["Cards", "basic/Cards"])?.existing).toEqual([
        "Cards",
        "basic/Cards",
      ]);
    });
    it("allows only the board-note reading for an explicitly relative path", () => {
      expect(pick(board, "./Cards", ["Cards", "basic/Cards"])?.existing).toEqual(["basic/Cards"]);
    });
    it("climbs out of the board's folder for a `..` path", () => {
      expect(pick("a/b/Board.md", "../shared/Cards")?.path).toBe("a/shared/Cards");
    });
    it("resolves `.` and `..` segments in the middle of a path", () => {
      expect(pick(board, "Area/./Cards")?.path).toBe("Area/Cards");
      expect(pick(board, "Area/Sub/../Cards")?.path).toBe("Area/Cards");
    });
    it("joins without a stray leading slash for a board note at the vault root", () => {
      expect(pick("Board.md", "./Cards")?.path).toBe("Cards");
    });
    it("ignores a trailing slash", () => {
      expect(pick("Board.md", "Cards/")?.path).toBe("Cards");
    });
    it("treats `..` as a whole segment, so a folder named `..foo` or `...` survives", () => {
      // A nested board note, so a mishandled `..` would visibly climb instead of collapsing into
      // the same string the vault-root reading produces.
      expect(pick(board, "..foo/Cards", ["basic/..foo/Cards"])?.path).toBe("basic/..foo/Cards");
      expect(pick(board, ".../Cards")?.path).toBe(".../Cards");
    });
    it("reads a bare `.` as the board note's own folder", () => {
      expect(pick(board, ".")?.path).toBe("basic");
    });
    it("keeps the board-note reading when only the vault-root one escapes", () => {
      // `x/../../y` climbs one level past the root from the root, but only back to `a/` from `a/b/`.
      expect(pick("a/b/Board.md", "x/../../y")?.path).toBe("a/y");
    });
    it("refuses a value that climbs above the vault root under every reading", () => {
      expect(pick(board, "../../Cards")).toBeNull();
    });
    it("refuses a root-anchored value rather than reading it as the board note's folder", () => {
      // `/` names the vault root under both readings only because it is refused outright: resolved
      // against the board note's folder it would otherwise come out as that folder, silently
      // turning "the whole vault" into "the folder this note happens to sit in".
      expect(pick(board, "/")).toBeNull();
      expect(pick(board, "")).toBeNull();
    });
    it("refuses a relative value that lands on the vault root", () => {
      expect(pick("Board.md", ".")).toBeNull();
      expect(pick("Board.md", "..")).toBeNull();
    });
  });

  describe("which reading wins", () => {
    it("takes the vault-root folder when it exists", () => {
      expect(pick(board, "Cards", ["Cards", "basic/Cards"])?.path).toBe("Cards");
    });
    it("falls back to the folder beside the board note when the root one isn't there", () => {
      expect(pick(board, "Cards", ["basic/Cards"])?.path).toBe("basic/Cards");
    });
    it("keeps the vault-root reading when neither exists, so the folder is still created there", () => {
      // The create-on-first-card story predates this: a board with no card folder yet must keep
      // creating it exactly where it always did, not silently move it beside the board note.
      expect(pick(board, "Cards")).toEqual({ path: "Cards", existing: [], caseMatches: [] });
    });
    it("stays with the board-note reading of a `./` path even when a root folder exists", () => {
      expect(pick(board, "./Cards", ["Cards"])).toEqual({
        path: "basic/Cards",
        existing: [],
        caseMatches: [],
      });
    });
    it("reports both readings when both exist, so the caller can flag the ambiguity", () => {
      expect(pick(board, "Cards", ["Cards", "basic/Cards"])?.existing).toHaveLength(2);
    });
  });

  describe("a folder whose letter case differs (#117)", () => {
    it("loses to an exact vault-root folder", () => {
      expect(pick(board, "Cards", ["Cards", "basic/cards"])).toEqual({
        path: "Cards",
        existing: ["Cards"],
        caseMatches: [],
      });
    });
    it("loses to an exact folder beside the board note", () => {
      expect(pick(board, "Cards", ["cards", "basic/Cards"])).toEqual({
        path: "basic/Cards",
        existing: ["basic/Cards"],
        caseMatches: [],
      });
    });
    it("is taken under its real path when it is the only one, from the vault-root reading", () => {
      expect(pick(board, "Cards", ["cards"])).toEqual({
        path: "cards",
        existing: [],
        caseMatches: ["cards"],
      });
    });
    it("is taken under its real path when it is the only one, from the board-note reading", () => {
      expect(pick(board, "./Cards", ["basic/cards"])?.path).toBe("basic/cards");
      expect(pick(board, "Cards", ["basic/cards"])?.path).toBe("basic/cards");
    });
    it("ignores case in every segment the value wrote", () => {
      expect(pick(board, "Area/Cards", ["area/CARDS"])?.path).toBe("area/CARDS");
      expect(pick("a/b/Board.md", "../Shared", ["a/shared"])?.path).toBe("a/shared");
    });
    it("keeps the board note's own folder exact, so a sibling spelled differently is not reached", () => {
      // On Linux `Basic/` is another folder than the `basic/` this board note sits in.
      expect(pick(board, "./Cards", ["Basic/cards"])?.caseMatches).toEqual([]);
      expect(pick(board, "Cards", ["Basic/cards"])?.caseMatches).toEqual([]);
      expect(pick("a/b/Board.md", "../Shared", ["A/shared"])?.caseMatches).toEqual([]);
    });
    it("is not searched for under a reading the value does not allow", () => {
      // `./` means beside the board note only, whatever the case of a folder at the vault root.
      expect(pick(board, "./Cards", ["cards"])).toEqual({
        path: "basic/Cards",
        existing: [],
        caseMatches: [],
      });
    });
    it("is not guessed at when two spellings of one reading exist", () => {
      expect(pick(board, "./Cards", ["basic/cards", "basic/CARDS"])).toEqual({
        path: "basic/Cards",
        existing: [],
        caseMatches: ["basic/cards", "basic/CARDS"],
      });
    });
    it("is not guessed at when each reading finds one", () => {
      expect(pick(board, "Cards", ["cards", "basic/cards"])).toEqual({
        path: "Cards",
        existing: [],
        caseMatches: ["cards", "basic/cards"],
      });
    });
    it("loses to a file spelled exactly as written, which the caller then refuses", () => {
      expect(pick(board, "./Cards", ["basic/cards"], ["basic/Cards"])).toEqual({
        path: "basic/Cards",
        existing: [],
        caseMatches: [],
      });
    });
    it("is still found by the other reading when a file takes one", () => {
      // A bare value beside a file named like it: the vault-root reading may still match by case,
      // just as an exact folder there would win over the file.
      expect(pick(board, "Cards", ["cards"], ["basic/Cards"])?.path).toBe("cards");
      expect(pick(board, "Cards", ["basic/cards"], ["Cards"])?.path).toBe("basic/cards");
    });
    it("never walks the vault when a reading exists exactly", () => {
      const folders = vi.fn(() => ["cards"]);
      resolveCardFolder(board, "Cards", (p) => (p === "Cards" ? "folder" : null), folders);
      expect(folders).not.toHaveBeenCalled();
    });
  });
});

describe("buildBoard context derivation (#14)", () => {
  it("sets card.context from the path and carries the contexts map", () => {
    const b = buildBoard(
      config,
      [
        {
          path: "Tasks/Acme/A.md",
          basename: "A",
          title: "A",
          titleSource: "filename",
          frontmatter: { status: "todo" },
          childLinks: [],
        },
        {
          path: "Tasks/B.md",
          basename: "B",
          title: "B",
          titleSource: "filename",
          frontmatter: { status: "todo" },
          childLinks: [],
        },
      ],
      {
        Acme: {
          name: "Acme Corp",
          color: "#5b8def",
          label: "client",
          body: "Home page",
          folder: "Acme",
        },
      },
    );
    expect(b.cards["Tasks/Acme/A.md"]?.context).toBe("Acme");
    expect(b.cards["Tasks/B.md"]?.context).toBeUndefined();
    expect(b.contexts["Acme"]?.name).toBe("Acme Corp");
    // A folder-context card is still bucketed by status, exactly like any other card.
    expect(b.columns["todo"]).toEqual(expect.arrayContaining(["Tasks/Acme/A.md", "Tasks/B.md"]));
  });
  it("defaults to an empty contexts map (boards with no subfolders behave as today)", () => {
    const b = buildBoard(config, [
      {
        path: "Tasks/B.md",
        basename: "B",
        title: "B",
        titleSource: "filename",
        frontmatter: { status: "todo" },
        childLinks: [],
      },
    ]);
    expect(b.contexts).toEqual({});
    expect(b.cards["Tasks/B.md"]?.context).toBeUndefined();
  });
});

describe("moveColumn", () => {
  const cols: ColumnDef[] = [
    { id: "todo", title: "Todo" },
    { id: "doing", title: "Doing" },
    { id: "done", title: "Done" },
  ];
  const ids = (c: ColumnDef[]) => c.map((x) => x.id);

  it("moves a column left to the slot held by the target", () => {
    expect(ids(moveColumn(cols, "done", "todo"))).toEqual(["done", "todo", "doing"]);
  });

  it("moves a column right to the slot held by the target", () => {
    expect(ids(moveColumn(cols, "todo", "done"))).toEqual(["doing", "done", "todo"]);
  });

  it("swaps two adjacent columns", () => {
    expect(ids(moveColumn(cols, "todo", "doing"))).toEqual(["doing", "todo", "done"]);
  });

  it("returns the input unchanged when dropped onto itself", () => {
    expect(moveColumn(cols, "doing", "doing")).toBe(cols);
  });

  it("returns the input unchanged for an unknown active or over id", () => {
    expect(moveColumn(cols, "ghost", "todo")).toBe(cols);
    expect(moveColumn(cols, "todo", "ghost")).toBe(cols);
  });

  it("does not mutate the input array", () => {
    const before = ids(cols);
    moveColumn(cols, "done", "todo");
    expect(ids(cols)).toEqual(before);
  });

  it("preserves the full ColumnDef (not just the id) when reordering", () => {
    const rich: ColumnDef[] = [
      { id: "a", title: "A", color: "#fff", limit: 3 },
      { id: "b", title: "B" },
    ];
    expect(moveColumn(rich, "b", "a")).toEqual([
      { id: "b", title: "B" },
      { id: "a", title: "A", color: "#fff", limit: 3 },
    ]);
  });
});

describe("card drag id namespacing (#2 — cross-board lane duplicate-id fix)", () => {
  it("round-trips a plain column + path", () => {
    const id = makeCardDragId("todo", "Tasks/Foo.md");
    expect(id).toBe("todo::Tasks/Foo.md");
    expect(splitCardDragId(id)).toEqual({ columnId: "todo", path: "Tasks/Foo.md" });
  });

  it("gives a card mirrored in two columns two distinct ids that parse to the same path", () => {
    const inStatus = makeCardDragId("todo", "Tasks/Research.md");
    const inLane = makeCardDragId("research", "Tasks/Research.md");
    expect(inStatus).not.toBe(inLane); // distinct sortable ids → no dnd-kit collision
    expect(splitCardDragId(inStatus).path).toBe("Tasks/Research.md");
    expect(splitCardDragId(inLane).path).toBe("Tasks/Research.md"); // both resolve to the real card
    expect(splitCardDragId(inStatus).columnId).toBe("todo");
    expect(splitCardDragId(inLane).columnId).toBe("research");
  });

  it("splits on the FIRST separator so a path containing '::' survives", () => {
    const id = makeCardDragId("todo", "Tasks/Weird::Name.md");
    expect(splitCardDragId(id)).toEqual({ columnId: "todo", path: "Tasks/Weird::Name.md" });
  });

  it("treats an un-namespaced id as a bare path (empty column)", () => {
    expect(splitCardDragId("Tasks/Foo.md")).toEqual({ columnId: "", path: "Tasks/Foo.md" });
  });
});

describe("planDrop (drag routing — #2 namespacing + #3 computed-order guard)", () => {
  const colIds = ["todo", "doing", "done"];

  it("routes a bare column active id to a column reorder", () => {
    const b = buildBoard(config, [card("A", { status: "todo" })]);
    expect(planDrop(b, "doing", "todo", colIds)).toEqual({
      kind: "reorderColumns",
      activeId: "doing",
      overId: "todo",
    });
  });

  it("unwraps a namespaced card drop onto a column to a card move with the real ids", () => {
    const b = buildBoard(config, [card("A", { status: "todo" })]);
    expect(planDrop(b, "todo::Tasks/A.md", "doing", colIds)).toEqual({
      kind: "moveCard",
      path: "Tasks/A.md",
      overId: "doing",
    });
  });

  it("unwraps a namespaced card dropped over another namespaced card to the bare over path", () => {
    const b = buildBoard(config, [card("A", { status: "todo" }), card("B", { status: "doing" })]);
    expect(planDrop(b, "todo::Tasks/A.md", "doing::Tasks/B.md", colIds)).toEqual({
      kind: "moveCard",
      path: "Tasks/A.md",
      overId: "Tasks/B.md",
    });
  });

  it("#3 no-ops a same-column reorder when the column is grouped (computed order)", () => {
    const cfg = {
      ...config,
      columns: [
        { id: "todo", title: "Todo", group: "due" as const },
        { id: "done", title: "Done" },
      ],
    };
    const b = buildBoard(cfg, [card("A", { status: "todo" }), card("B", { status: "todo" })]);
    // Same-column drop on a grouped column → no-op (the order is recomputed every render).
    expect(planDrop(b, "todo::Tasks/A.md", "todo::Tasks/B.md", ["todo", "done"])).toEqual({
      kind: "noop",
    });
  });

  it("#3 STILL allows a cross-column move out of a computed-order column", () => {
    const cfg = {
      ...config,
      columns: [
        { id: "todo", title: "Todo", sort: "priority" as const },
        { id: "done", title: "Done" },
      ],
    };
    const b = buildBoard(cfg, [card("A", { status: "todo" })]);
    expect(planDrop(b, "todo::Tasks/A.md", "done", ["todo", "done"])).toEqual({
      kind: "moveCard",
      path: "Tasks/A.md",
      overId: "done",
    });
  });

  it("#3 allows a same-column reorder on a plain (manual) column", () => {
    const b = buildBoard(config, [card("A", { status: "todo" }), card("B", { status: "todo" })]);
    expect(planDrop(b, "todo::Tasks/A.md", "todo::Tasks/B.md", colIds)).toEqual({
      kind: "moveCard",
      path: "Tasks/A.md",
      overId: "Tasks/B.md",
    });
  });
});

describe("resolveDrop", () => {
  const b = buildBoard(config, [
    card("A", { status: "todo", order: 1 }),
    card("B", { status: "todo", order: 2 }),
    card("C", { status: "todo", order: 3 }),
  ]);

  it.each([
    ["itself, which is the slot it holds", "Tasks/B.md", 1],
    ["a neighbour, before which it goes", "Tasks/A.md", 0],
    ["its own column's body, the end of it", "todo", 2],
  ])("puts a card dropped on %s", (_, over, index) => {
    expect(resolveDrop(b, "Tasks/B.md", over)).toEqual({ columnId: "todo", index });
  });
});

describe("applyReloc (live cross-column make-room reducer)", () => {
  // A bare columns map keyed by column id → ordered card paths (what buildBoard produces).
  const cols = (): Record<string, string[]> => ({
    todo: ["Tasks/A.md", "Tasks/B.md"],
    doing: ["Tasks/C.md", "Tasks/D.md"],
    done: [],
  });

  it("removes the active path from its source and inserts it BEFORE beforePath in the target", () => {
    const out = applyReloc(cols(), {
      activeId: "todo::Tasks/A.md",
      fromColumn: "todo",
      toColumn: "doing",
      beforePath: "Tasks/D.md",
    });
    expect(out["todo"]).toEqual(["Tasks/B.md"]); // A removed from source
    expect(out["doing"]).toEqual(["Tasks/C.md", "Tasks/A.md", "Tasks/D.md"]); // A inserted before D
  });

  it("appends to the target when beforePath is null (dropped on the column body)", () => {
    const out = applyReloc(cols(), {
      activeId: "todo::Tasks/A.md",
      fromColumn: "todo",
      toColumn: "doing",
      beforePath: null,
    });
    expect(out["doing"]).toEqual(["Tasks/C.md", "Tasks/D.md", "Tasks/A.md"]);
  });

  it("appends when beforePath is not present in the target (defensive)", () => {
    const out = applyReloc(cols(), {
      activeId: "todo::Tasks/A.md",
      fromColumn: "todo",
      toColumn: "doing",
      beforePath: "Tasks/ghost.md",
    });
    expect(out["doing"]).toEqual(["Tasks/C.md", "Tasks/D.md", "Tasks/A.md"]);
  });

  it("empties the source column when its last card moves out", () => {
    const out = applyReloc(
      { todo: ["Tasks/A.md"], doing: [] },
      {
        activeId: "todo::Tasks/A.md",
        fromColumn: "todo",
        toColumn: "doing",
        beforePath: null,
      },
    );
    expect(out["todo"]).toEqual([]);
    expect(out["doing"]).toEqual(["Tasks/A.md"]);
  });

  it("is idempotent against a board where the card has ALREADY landed (no duplicate)", () => {
    // The clearing effect fires only after the reloaded board renders, so there's a frame of
    // landed-board + stale reloc. Re-removing from every column first keeps that frame duplicate-free.
    const landed = { todo: ["Tasks/B.md"], doing: ["Tasks/C.md", "Tasks/A.md", "Tasks/D.md"] };
    const out = applyReloc(landed, {
      activeId: "todo::Tasks/A.md",
      fromColumn: "todo",
      toColumn: "doing",
      beforePath: "Tasks/D.md",
    });
    expect(out["todo"]).toEqual(["Tasks/B.md"]);
    expect(out["doing"]).toEqual(["Tasks/C.md", "Tasks/A.md", "Tasks/D.md"]); // A appears exactly once
  });

  it("returns the input untouched when there is no reloc", () => {
    const input = cols();
    expect(applyReloc(input, null)).toBe(input);
  });

  // Rule B (headless): the optimistic gap position (applyReloc's insertion index) must equal the
  // persisted landing index (resolveDrop's index) for the SAME `over`, or the card hops a slot on
  // reload. We derive both from the same beforePath/toColumn the drag drew the gap with.
  describe("Rule B — gap position == landed position", () => {
    const indexOfActiveAfterReloc = (
      columns: Record<string, string[]>,
      activeId: string,
      fromColumn: string,
      toColumn: string,
      beforePath: string | null,
    ) => {
      const out = applyReloc(columns, { activeId, fromColumn, toColumn, beforePath });
      const { path } = splitCardDragId(activeId);
      return (out[toColumn] ?? []).indexOf(path);
    };

    it("insert-before: applyReloc index === resolveDrop index", () => {
      const b = buildBoard(config, [
        card("A", { status: "todo", order: 1 }),
        card("C", { status: "doing", order: 1 }),
        card("D", { status: "doing", order: 2 }),
      ]);
      const gap = indexOfActiveAfterReloc(
        b.columns,
        "todo::Tasks/A.md",
        "todo",
        "doing",
        "Tasks/D.md",
      );
      const landed = resolveDrop(b, "Tasks/A.md", "Tasks/D.md");
      expect(landed).not.toBeNull();
      expect(gap).toBe(landed!.index);
    });

    it("append (over = column body): applyReloc index === resolveDrop index", () => {
      const b = buildBoard(config, [
        card("A", { status: "todo", order: 1 }),
        card("C", { status: "doing", order: 1 }),
        card("D", { status: "doing", order: 2 }),
      ]);
      const gap = indexOfActiveAfterReloc(b.columns, "todo::Tasks/A.md", "todo", "doing", null);
      const landed = resolveDrop(b, "Tasks/A.md", "doing");
      expect(gap).toBe(landed!.index);
    });

    it("empty target: applyReloc index === resolveDrop index (0)", () => {
      const b = buildBoard(config, [card("A", { status: "todo", order: 1 })]);
      const gap = indexOfActiveAfterReloc(b.columns, "todo::Tasks/A.md", "todo", "done", null);
      const landed = resolveDrop(b, "Tasks/A.md", "done");
      expect(gap).toBe(0);
      expect(landed!.index).toBe(0);
    });
  });

  it("cross-column INTO a computed-order column persists (planDrop is NOT a no-op there)", () => {
    const cfg = {
      ...config,
      columns: [
        { id: "todo", title: "Todo" },
        { id: "doing", title: "Doing", sort: "priority" as const },
      ],
    };
    const b = buildBoard(cfg, [card("A", { status: "todo" }), card("B", { status: "doing" })]);
    // A dragged from todo INTO the computed-order `doing` is a real move (only SAME-column reorder
    // no-ops on a computed column), so the status gets set even though the order is don't-care.
    const plan = planDrop(b, "todo::Tasks/A.md", "doing", ["todo", "doing"]);
    expect(plan).toEqual({ kind: "moveCard", path: "Tasks/A.md", overId: "doing" });
  });
});

describe("resolveDragReloc (live make-room gap decision)", () => {
  const colIds = ["todo", "doing", "done"];

  it("over a card in another column → insert before that card's path", () => {
    expect(resolveDragReloc("todo::Tasks/A.md", "doing::Tasks/B.md", colIds)).toEqual({
      activeId: "todo::Tasks/A.md",
      fromColumn: "todo",
      toColumn: "doing",
      beforePath: "Tasks/B.md",
    });
  });

  it("over another column's body → append (beforePath null)", () => {
    expect(resolveDragReloc("todo::Tasks/A.md", "doing", colIds)).toEqual({
      activeId: "todo::Tasks/A.md",
      fromColumn: "todo",
      toColumn: "doing",
      beforePath: null,
    });
  });

  it("same-column hover → null (native sortable owns the reorder, never overridden)", () => {
    expect(resolveDragReloc("todo::Tasks/A.md", "todo::Tasks/B.md", colIds)).toBeNull();
    expect(resolveDragReloc("todo::Tasks/A.md", "todo", colIds)).toBeNull();
  });

  it("a column-drag active id → null (column reorder, not a card move)", () => {
    expect(resolveDragReloc("doing", "todo", colIds)).toBeNull();
  });

  it("no target → null", () => {
    expect(resolveDragReloc("todo::Tasks/A.md", null, colIds)).toBeNull();
  });
});

describe("isComputedOrder (#6 — auto-sorted columns)", () => {
  const mk = (cols: ColumnDef[]) => buildBoard({ ...config, columns: cols }, []);
  it("is false for a plain column (no group, manual sort)", () => {
    expect(isComputedOrder(mk([{ id: "todo", title: "Todo" }]), "todo")).toBe(false);
  });
  it("is true when the column groups", () => {
    expect(isComputedOrder(mk([{ id: "todo", title: "Todo", group: "due" }]), "todo")).toBe(true);
  });
  it("is true when the column sorts non-manually", () => {
    expect(isComputedOrder(mk([{ id: "todo", title: "Todo", sort: "due" }]), "todo")).toBe(true);
  });
  it("is false for an unknown column", () => {
    expect(isComputedOrder(mk([{ id: "todo", title: "Todo" }]), "ghost")).toBe(false);
  });
});

describe("subitems in a column of their own", () => {
  function todo(text: string, index: number, status?: string, done = false): TodoLine {
    return status === undefined
      ? { kind: "todo", text, done, index, occurrence: 0 }
      : { kind: "todo", text, done, status, index, occurrence: 0 };
  }
  /** The line the board itself read at that position — what a tile it drew carries. */
  function drawn(b: Board, parentPath: string, index: number): TodoLine {
    const line = subtaskRef(b, parentPath, index);
    if (!line || !isTodoLine(line)) throw new Error(`no todo ${index} in ${parentPath}`);
    return line;
  }
  function withTodos(basename: string, fm: Partial<Card["frontmatter"]>, items: SubItem[]): Card {
    return { ...card(basename, fm), subItems: items };
  }

  it("names the done column from the board's own columns", () => {
    expect(findDoneColumn(config.columns)).toBe("done");
    expect(findDoneColumn([{ id: "a", title: "Shipped" }])).toBe("a");
    expect(findDoneColumn([{ id: "a", title: "Open" }])).toBeNull();
  });

  it("round-trips a synthetic todo path", () => {
    const p = makeTodoPath("Tasks/Root.md", 3);
    expect(parseTodoPath(p)).toEqual({ parentPath: "Tasks/Root.md", index: 3 });
    expect(parseTodoPath("Tasks/Root.md")).toBeNull();
  });

  it("leaves a todo with no claim inside its parent", () => {
    const b = buildBoard(config, [withTodos("Root", { status: "todo" }, [todo("Plain", 0)])]);
    expect(b.columns["doing"]).toEqual([]);
    expect(Object.keys(b.cards)).toEqual(["Tasks/Root.md"]);
  });

  it("places a todo that claims another column, as a card of that column", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Write docs", 0, "doing"), todo("Plain", 1)]),
    ]);
    const p = makeTodoPath("Tasks/Root.md", 0);
    expect(b.columns["doing"]).toEqual([p]);
    expect(b.columns["todo"]).toEqual(["Tasks/Root.md"]);
    expect(b.cards[p]).toMatchObject({
      title: "Write docs",
      titleSource: "subtask",
      frontmatter: { status: "doing" },
      todoRef: { parentPath: "Tasks/Root.md", line: todo("Write docs", 0, "doing") },
    });
    expect(b.placedOf[p]).toBe("Tasks/Root.md");
  });

  it("keeps a todo home when its claim names the column its parent is already in", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Here", 0, "todo")]),
    ]);
    expect(b.columns["todo"]).toEqual(["Tasks/Root.md"]);
    expect(Object.keys(b.cards)).toEqual(["Tasks/Root.md"]);
  });

  it("ignores a claim that names no column of this board", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("X", 0, "nowhere")]),
    ]);
    expect(Object.keys(b.cards)).toEqual(["Tasks/Root.md"]);
  });

  it("sends a checked placed todo to the done column, whatever its field says", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Was doing", 0, "doing", true)]),
    ]);
    expect(b.columns["done"]).toEqual([makeTodoPath("Tasks/Root.md", 0)]);
    expect(b.columns["doing"]).toEqual([]);
  });

  it("follows a placed subcard's own column when reading its todos' home", () => {
    // Child sits in `doing` by its own status; a todo of Child claiming `doing` is therefore home.
    const child = { ...card("Child", { status: "doing" }), subItems: [todo("Here", 0, "doing")] };
    const b = buildBoard(config, [card("Root", { status: "todo" }, ["Child"]), child]);
    expect(b.columns["doing"]).toEqual(["Tasks/Child.md"]);
  });

  it("drops a placed todo from its parent's next-todos but keeps it in the progress count", () => {
    const parent: Card = {
      ...card("Root", { status: "todo" }),
      subItems: [todo("Moved", 0, "doing"), todo("Stays", 1)],
      stats: {
        checklist: 2,
        checklistDone: 0,
        subcards: 0,
        comments: 0,
        commentMarks: [],
        nextTodos: [
          { text: "Moved", index: 0 },
          { text: "Stays", index: 1 },
        ],
      },
    };
    const b = buildBoard(config, [parent]);
    const stats = b.cards["Tasks/Root.md"]?.stats;
    expect(stats?.nextTodos).toEqual([{ text: "Stays", index: 1 }]);
    expect(stats?.checklist).toBe(2);
  });

  it("counts a todo claiming the done column as done, ticked or not", () => {
    const parent: Card = {
      ...card("Root", { status: "todo" }),
      subItems: [todo("Hand-written", 0, "done"), todo("Open", 1)],
      stats: {
        checklist: 2,
        checklistDone: 0,
        subcards: 0,
        comments: 0,
        commentMarks: [],
        nextTodos: [
          { text: "Hand-written", index: 0 },
          { text: "Open", index: 1 },
        ],
      },
    };
    const b = buildBoard(config, [parent]);
    // It sits in Done, so the card it belongs to cannot still call it outstanding.
    expect(b.columns["done"]).toEqual([makeTodoPath("Tasks/Root.md", 0)]);
    expect(b.cards["Tasks/Root.md"]?.stats).toMatchObject({ checklist: 2, checklistDone: 1 });
  });

  // What the board hands a write instead of a bare position: the whole line it drew — its words,
  // for naming the line, and its claim, for deciding where the work belongs after a tick.
  it("names a checklist line by what the board read there, and nothing when it read none", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Write docs", 0, "doing"), todo("Plain", 1)]),
    ]);
    expect(subtaskRef(b, "Tasks/Root.md", 0)).toMatchObject({
      text: "Write docs",
      status: "doing",
    });
    expect(subtaskRef(b, "Tasks/Root.md", 1)).toMatchObject({ index: 1, text: "Plain" });
    expect(subtaskRef(b, "Tasks/Root.md", 7)).toBeNull();
    expect(subtaskRef(b, "Tasks/Nobody.md", 0)).toBeNull();
  });

  it("clears a claim that names its card's own column, so the todo cannot detach later", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Pinned home", 0, "todo")]),
    ]);
    // It renders with its card, but the line still claims `todo` — sending it home must write.
    expect(moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), null)).toMatchObject({
      path: "Tasks/Root.md",
      setSubtaskStatus: { index: 0, text: "Pinned home", status: null },
    });
    // Naming that same column is the same request, so it clears the claim rather than restating it:
    // a claim pinning a todo to its card's column would detach the todo the day the card moves.
    expect(
      moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), "todo")?.setSubtaskStatus,
    ).toEqual({
      index: 0,
      text: "Pinned home",
      occurrence: 0,
      claim: "todo",
      box: false,
      status: null,
      done: false,
    });
  });

  it("writes nothing when an unclaimed todo is sent to the column it already shows in", () => {
    const b = buildBoard(config, [withTodos("Root", { status: "todo" }, [todo("Plain", 0)])]);
    expect(moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), "todo")).toBeNull();
    expect(moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), null)).toBeNull();
  });

  // `null` here answers two unrelated questions, and a caller has to tell them apart: a line that
  // the supplied reading already puts where it was sent is nothing to write AND nothing to say,
  // while a board that cannot name the line at all is a choice that could not be carried out and
  // has to be reported. Naming the line in the call is what separates them — with a card this
  // board knows and a reading of that row in hand, the only `null` left is the first, and it is
  // relative to that reading rather than to the note, which only the write itself can speak for.
  it("separates a line already sent where its reading stands from one the board cannot name", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Placed", 0, "doing")]),
    ]);
    const line = todo("Placed", 0, "doing");
    // No card of that name: there is no note to write into, whatever the caller read.
    expect(moveSubtask(b, "Tasks/Nobody.md", line, "done")).toBeNull();
    // A reading of a line this board no longer draws still becomes the write: the note, not the
    // board, is what says whether that line stands, and the write refuses when it does not.
    expect(moveSubtask(b, "Tasks/Root.md", todo("Gone", 4, "doing"), "done")).toMatchObject({
      setSubtaskStatus: { index: 4, text: "Gone", occurrence: 0, claim: "doing" },
    });
    // Card known, line named — so this `null` is the line already claiming `doing`, unticked, and
    // asked for `doing` again.
    expect(moveSubtask(b, "Tasks/Root.md", line, "doing")).toBeNull();
    // Every other column, on that same named call, writes.
    expect(moveSubtask(b, "Tasks/Root.md", line, "done")).toMatchObject({
      path: "Tasks/Root.md",
      setSubtaskStatus: {
        index: 0,
        text: "Placed",
        occurrence: 0,
        claim: "doing",
        status: "done",
        done: true,
      },
    });
  });

  it("leaves a claim alone when the board has no done column to move it to", () => {
    const twoCols: BoardConfig = {
      ...config,
      columns: [
        { id: "todo", title: "Todo" },
        { id: "doing", title: "Doing" },
      ],
    };
    const b = buildBoard(twoCols, [
      withTodos("Root", { status: "todo" }, [todo("Placed", 0, "doing")]),
    ]);
    // Ticking the box must not erase the placement the user made — there is nowhere to move it to.
    expect(syncSubtaskClaim(b, "Tasks/Root.md", todo("Placed", 0, "doing"), true)).toBeNull();
  });

  it("sends a todo home without touching its checkbox — that is a move, not a claim", () => {
    // Deliberate: "with its card" says where a todo shows, never whether it is finished, so the
    // write leaves the box out entirely. Dragging it to another column is the move that reopens it.
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Finished", 0, "done", true)]),
    ]);
    expect(
      moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), null)?.setSubtaskStatus,
    ).toEqual({
      index: 0,
      text: "Finished",
      occurrence: 0,
      claim: "done",
      status: null,
    });
    expect(moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), "doing")).toMatchObject({
      setSubtaskStatus: { index: 0, text: "Finished", status: "doing", done: false },
    });
  });

  it("counts a done claim even when the card is already in that column and nothing moves", () => {
    const parent: Card = {
      ...card("Foo", { status: "done" }),
      subItems: [todo("Ship it", 0, "done")],
      stats: {
        checklist: 1,
        checklistDone: 0,
        subcards: 0,
        comments: 0,
        commentMarks: [],
        nextTodos: [{ text: "Ship it", index: 0 }],
      },
    };
    const b = buildBoard(config, [parent]);
    // No tile is minted (there is nowhere to move it to), but the card must not go on calling it
    // outstanding — sitting in Done and being finished are the same statement either way.
    expect(b.columns["done"]).toEqual(["Tasks/Foo.md"]);
    expect(b.cards["Tasks/Foo.md"]?.stats).toMatchObject({ checklist: 1, checklistDone: 1 });
    expect(b.cards["Tasks/Foo.md"]?.stats?.nextTodos).toEqual([]);
  });

  it("keeps every outstanding todo reachable when the first ones are placed", () => {
    const parent: Card = {
      ...card("Root", { status: "todo" }),
      subItems: [
        todo("p1", 0, "doing"),
        todo("p2", 1, "doing"),
        todo("p3", 2, "doing"),
        todo("p4", 3, "doing"),
        todo("p5", 4, "doing"),
        todo("open1", 5),
        todo("open2", 6),
      ],
      stats: {
        checklist: 7,
        checklistDone: 0,
        subcards: 0,
        comments: 0,
        commentMarks: [],
        nextTodos: [
          { text: "p1", index: 0 },
          { text: "p2", index: 1 },
          { text: "p3", index: 2 },
          { text: "p4", index: 3 },
          { text: "p5", index: 4 },
          { text: "open1", index: 5 },
          { text: "open2", index: 6 },
        ],
      },
    };
    const b = buildBoard(config, [parent]);
    expect(b.cards["Tasks/Root.md"]?.stats?.nextTodos.map((t) => t.text)).toEqual([
      "open1",
      "open2",
    ]);
  });

  // Where the claim belongs after a tick is not settled here: the rule goes to the write, which
  // answers it from the claim the note carries then. What is settled here is which line, and
  // whether this board has a done column for the rule to name at all.
  it("sends the claim rule to the write rather than an answer read off the board", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [
        todo("Placed", 0, "doing"),
        todo("Plain", 1),
        todo("Finished", 2, "done", true),
      ]),
    ]);
    expect(syncSubtaskClaim(b, "Tasks/Root.md", todo("Placed", 0, "doing"), true)).toEqual({
      path: "Tasks/Root.md",
      syncClaim: { index: 0, text: "Placed", occurrence: 0, doneColumn: "done" },
    });
    expect(syncSubtaskClaim(b, "Tasks/Root.md", todo("Finished", 2, "done", true), false)).toEqual({
      path: "Tasks/Root.md",
      syncClaim: { index: 2, text: "Finished", occurrence: 0, doneColumn: "done" },
    });
    // A line the board read as claiming nothing gets the same rule, since the note may say
    // otherwise by now — `claimInStep` is what decides that a claimless line stays claimless.
    expect(syncSubtaskClaim(b, "Tasks/Root.md", todo("Plain", 1), true)).toEqual({
      path: "Tasks/Root.md",
      syncClaim: { index: 1, text: "Plain", occurrence: 0, doneColumn: "done" },
    });
  });

  // The rule itself, which the write applies to what the note says at that moment.
  it("moves a claim to Done on a tick, drops a Done claim on an untick, invents nothing", () => {
    expect(claimInStep("doing", true, "done")).toBe("done");
    expect(claimInStep("review", true, "done")).toBe("done");
    expect(claimInStep("done", false, "done")).toBeNull();
    // A line claiming nothing was never placed and must not start now, either way.
    expect(claimInStep(null, true, "done")).toBeNull();
    expect(claimInStep(null, false, "done")).toBeNull();
    // A line standing anywhere but Done keeps its column when its box is unticked.
    expect(claimInStep("doing", false, "done")).toBe("doing");
    // With no done column, "finished work belongs in Done" names nowhere, so nothing moves.
    expect(claimInStep("doing", true, null)).toBe("doing");
    expect(claimInStep("doing", false, null)).toBe("doing");
  });

  it("can clear a claim that names no column of this board", () => {
    // Wrong case, or a column since renamed. The graph ignores the value, but it is in the note —
    // if the write path ignored it too, no interface could ever remove it.
    const b = buildBoard(config, [withTodos("Root", { status: "todo" }, [todo("X", 0, "Doing")])]);
    expect(b.columns["doing"]).toEqual([]); // not placed: no such column id
    expect(moveSubtask(b, "Tasks/Root.md", drawn(b, "Tasks/Root.md", 0), null)).toMatchObject({
      setSubtaskStatus: { index: 0, text: "X", status: null },
    });
  });

  it("moves a placed todo by writing its line, not frontmatter", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Write docs", 0, "doing")]),
    ]);
    const p = makeTodoPath("Tasks/Root.md", 0);
    expect(moveCard(b, b.cards[p]!, "done", 0)).toEqual({
      path: "Tasks/Root.md",
      setSubtaskStatus: {
        index: 0,
        text: "Write docs",
        occurrence: 0,
        claim: "doing",
        box: false,
        status: "done",
        done: true,
      },
      history: 'Moved subtask "Write docs" from Doing to Done',
    });
    // `todo` is the card's own column, so the line goes back to claiming nothing at all.
    expect(moveCard(b, b.cards[p]!, "todo", 0)?.setSubtaskStatus).toEqual({
      index: 0,
      text: "Write docs",
      occurrence: 0,
      claim: "doing",
      box: false,
      status: null,
      done: false,
    });
  });

  it("writes nothing for a placed todo dropped inside its own column", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Write docs", 0, "doing")]),
    ]);
    expect(moveCard(b, b.cards[makeTodoPath("Tasks/Root.md", 0)]!, "doing", 0)).toBeNull();
  });

  it("rehomes an orphan of either kind without history, marked as rehoming", () => {
    const b = buildBoard(config, [
      withTodos("Root", { status: "todo" }, [todo("Write docs", 0, "doing")]),
      card("Other", { status: "doing" }),
    ]);
    expect(reassignColumn(b, "Tasks/Other.md", "todo")).toEqual({
      path: "Tasks/Other.md",
      setFrontmatter: { status: "todo" },
      // A column going away is not a move anyone chose, so it must never start an agent.
      rehomed: true,
    });
    // No checkbox in the write: a column going away rehomes what it held, it does not decide the
    // work in it is unfinished — deleting the done column must not reopen everything that was in it.
    // No claim either: this does not replace a value it was chosen against, and holding it to one
    // would leave a line claiming a column that is about to stop existing.
    expect(reassignColumn(b, makeTodoPath("Tasks/Root.md", 0), "todo")).toEqual({
      path: "Tasks/Root.md",
      setSubtaskStatus: { index: 0, text: "Write docs", occurrence: 0, status: "todo" },
    });
  });
});

describe("buildBoard's full output on one board holding every kind of placement", () => {
  const todo = (text: string, index: number, status?: string): TodoLine =>
    status === undefined
      ? { kind: "todo", text, done: false, index, occurrence: 0 }
      : { kind: "todo", text, done: false, status, index, occurrence: 0 };
  const link = (target: string, index: number): SubItem => ({
    kind: "card",
    text: `[[${target}]]`,
    done: false,
    link: target,
    index,
    occurrence: 0,
  });
  function note(path: string, fm: Partial<Card["frontmatter"]> = {}, items: SubItem[] = []): Card {
    const basename = path.replace(/.*\//, "").replace(/\.md$/, "");
    return {
      path,
      basename,
      title: basename,
      titleSource: "filename",
      frontmatter: fm,
      childLinks: items.flatMap((s) => (s.kind === "card" && s.link ? [s.link] : [])),
      subItems: items,
      stats: {
        checklist: items.length,
        checklistDone: 0,
        subcards: items.filter((s) => s.kind === "card").length,
        comments: 0,
        commentMarks: [],
        nextTodos: items.flatMap((s) =>
          s.kind === "todo" ? [{ text: s.text, index: s.index }] : [],
        ),
      },
    };
  }
  const root = "Tasks/ctx/Root.md";
  const b = buildBoard(config, [
    note(root, { status: "todo" }, [
      todo("Placed", 0, "doing"),
      todo("Finished", 1, "done"),
      link("Child", 2),
      todo("Plain", 3),
      todo("Home", 4, "todo"),
      link("Kid", 5),
      link("Fin", 6),
    ]),
    note("Tasks/Child.md", { status: "doing" }),
    note("Tasks/Kid.md"),
    note("Tasks/X.md", { status: "doing" }, [link("Y", 0)]),
    note("Tasks/Y.md", {}, [link("X", 0)]),
    note("Tasks/Fin.md", { status: "done" }),
  ]);
  const t0 = makeTodoPath(root, 0);
  const t1 = makeTodoPath(root, 1);

  it("lists the real cards in input order, then the todo tiles", () => {
    expect(Object.keys(b.cards)).toEqual([
      root,
      "Tasks/Child.md",
      "Tasks/Kid.md",
      "Tasks/X.md",
      "Tasks/Y.md",
      "Tasks/Fin.md",
      t0,
      t1,
    ]);
    expect(Object.values(b.cards).map((c) => c.context)).toEqual([
      "ctx",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "ctx",
      "ctx",
    ]);
  });

  it("records parentage, placement and nesting in a stable order", () => {
    expect(Object.entries(b.parentOf)).toEqual([
      ["Tasks/Child.md", root],
      ["Tasks/Kid.md", root],
      ["Tasks/Fin.md", root],
      ["Tasks/Y.md", "Tasks/X.md"],
      ["Tasks/X.md", "Tasks/Y.md"],
      [t0, root],
      [t1, root],
    ]);
    expect(Object.entries(b.placedOf)).toEqual([
      ["Tasks/Child.md", root],
      ["Tasks/Fin.md", root],
      [t0, root],
      [t1, root],
    ]);
    expect(b.childrenOf).toEqual({ [root]: ["Tasks/Kid.md"] });
    expect(b.columns).toEqual({
      todo: [root, "Tasks/Y.md"],
      doing: ["Tasks/Child.md", t0, "Tasks/X.md"],
      done: ["Tasks/Fin.md", t1],
    });
  });

  it("counts finished-by-column lines as done and drops placed todos from the next todos", () => {
    expect(b.cards[root]?.stats).toEqual({
      checklist: 7,
      checklistDone: 2,
      subcards: 3,
      comments: 0,
      commentMarks: [],
      nextTodos: [
        { text: "Plain", index: 3 },
        { text: "Home", index: 4 },
      ],
    });
    expect(b.cards[t1]).toEqual({
      path: t1,
      basename: "Root",
      title: "Finished",
      titleSource: "subtask",
      frontmatter: { status: "done" },
      childLinks: [],
      todoRef: { parentPath: root, line: { ...todo("Finished", 1, "done"), kind: "todo" } },
      context: "ctx",
    });
  });

  it("builds a board with no columns at all without placing anything", () => {
    const empty = buildBoard({ ...config, columns: [] }, [
      note("Tasks/A.md", { status: "todo" }),
      note("Tasks/P.md", {}, [link("A", 0)]),
    ]);
    expect(empty.columns).toEqual({});
    expect(empty.placedOf).toEqual({});
    expect(empty.childrenOf).toEqual({ "Tasks/P.md": ["Tasks/A.md"] });
  });

  describe("writes decided for a card that stands in no column of its own", () => {
    // K is nested under P and drawn inside it, so `columnOf` has no answer for K itself.
    const nest = buildBoard(config, [
      note("Tasks/P.md", { status: "todo" }, [link("K", 0)]),
      note("Tasks/K.md", {}, [todo("", 0, "doing"), link("Ghost", 1), link("Z", 2)]),
      note("Tasks/Z.md", { status: "done" }),
    ]);
    const line = subtaskRef(nest, "Tasks/K.md", 0);
    if (!line || !isTodoLine(line)) throw new Error("no todo 0 in K");

    it("records a move of an empty subtask even when its home has no column", () => {
      expect(moveSubtask(nest, "Tasks/K.md", line, null)).toEqual({
        path: "Tasks/K.md",
        setSubtaskStatus: { index: 0, text: "", occurrence: 0, claim: "doing", status: null },
        history: "Moved an empty subtask from Doing to —",
      });
      expect(moveSubtask(nest, "Tasks/K.md", line, "done")?.history).toBe(
        "Moved an empty subtask from Doing to Done",
      );
    });

    it("writes nothing for a linked line the board does not hold or cannot resolve", () => {
      expect(syncSubtaskClaim(nest, "Tasks/K.md", link("Z", 9), true)).toBeNull();
      expect(syncSubtaskClaim(nest, "Tasks/K.md", link("Ghost", 1), true)).toBeNull();
    });

    it("unticks a finished child home to a parent standing in no column", () => {
      expect(syncSubtaskClaim(nest, "Tasks/K.md", link("Z", 2), false)).toEqual({
        path: "Tasks/Z.md",
        unsetFrontmatter: ["status"],
        history: "Moved from Done to —",
      });
    });
  });

  it("leaves an unticked claim alone on a board with no done column", () => {
    const two = buildBoard({ ...config, columns: config.columns.slice(0, 2) }, [
      note("Tasks/R.md", { status: "todo" }, [todo("T", 0, "doing")]),
    ]);
    expect(syncSubtaskClaim(two, "Tasks/R.md", todo("T", 0, "doing"), false)).toBeNull();
  });

  it("moves a card to a column the board does not draw, naming it by its id", () => {
    expect(moveCard(b, b.cards["Tasks/Child.md"]!, "nowhere", 0)).toEqual({
      path: "Tasks/Child.md",
      history: "Moved from Doing to nowhere",
      setFrontmatter: { status: "nowhere", order: 0 },
    });
  });
});
