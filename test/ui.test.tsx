import { useState } from "react";
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { act, cleanup, render, screen, within, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/ui/App";
import { FakeRepo } from "./fakeRepo";
import { fakeDetailModals, fakeLaunches, testHost } from "./fakeHost";
import type { BoardConfig } from "../src/model/types";
import { applySettingsPatch, type BoardSettings } from "../src/settings";
import { DEFAULT_BOARD_SETTINGS as DEFAULT_SETTINGS } from "./boardSettings";
import { SettingsContext, useSettings } from "../src/ui/context";
import { BLOCKS, normalizeRelationTypes } from "../src/model/relationships";
import { columnDraft, columnPatch } from "../src/model/columns";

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

function makeRepo() {
  return new FakeRepo(config, {
    "Tasks/Alpha.md": {
      fm: { type: "task", status: "todo", priority: "A", area: "home" },
      body: "\nDesc A\n\n## Subtasks\n- [ ] first todo\n- [x] done todo\n- [ ] [[Beta]]\n\n## Comments\n- _2026-06-13 09:00:_ hi there\n",
    },
    "Tasks/Beta.md": { fm: { type: "task", status: "todo" }, body: "" },
    "Tasks/Gamma.md": {
      fm: { type: "task", status: "doing", due: "2026-06-01" },
      body: "",
    },
  });
}

/** Stands in for `KanbanView`'s side of the `BoardHost` port: holds the board's `/` handler and
 *  lets a test fire it at a chosen target, the way the view's keymap scope does. */
function fakeHost() {
  let onSlash: ((event: KeyboardEvent) => boolean) | null = null;
  return {
    bindSearchShortcut(handler: (event: KeyboardEvent) => boolean) {
      onSlash = handler;
      return () => {
        onSlash = null;
      };
    },
    /**
     * Fire the board's handler the way the view's keymap scope does, and answer the port's own
     * question: did the board take this key? The real view inverts that for Obsidian, whose
     * `KeymapEventListener` reads `false` as "cancel this key" — the opposite polarity, and the
     * reason nothing here should be read as an assertion about the Obsidian contract.
     */
    boardTakes: (target: EventTarget | null, mods: Partial<KeyboardEventInit> = {}) => {
      const event = new KeyboardEvent("keydown", { key: "/", ...mods });
      Object.defineProperty(event, "target", { value: target });
      return onSlash?.(event) ?? false;
    },
    bound: () => onSlash !== null,
    ...fakeDetailModals(),
    agents: fakeLaunches().agents,
  };
}

/**
 * Swap in a ResizeObserver a test can drive. Records every (observer, target) pair so a test can
 * fire the one it means.
 */
function captureResizeObserver() {
  const original = globalThis.ResizeObserver;
  const watches: { target: Element; fire: (entries: Element[]) => void }[] = [];
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(target: Element) {
      watches.push({
        target,
        fire: (entries) =>
          this.cb(
            entries.map((t) => ({ target: t }) as ResizeObserverEntry),
            this as unknown as ResizeObserver,
          ),
      });
    }
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  return {
    targets: () => watches.map((w) => w.target),
    /**
     * Notify every observer watching `target`, the way one real resize does. `entries` defaults to
     * that same target.
     */
    fire: (target: Element, entries: Element[] = [target]) => {
      const matching = watches.filter((w) => w.target === target);
      if (matching.length === 0) throw new Error("nothing is observing that element");
      act(() => matching.forEach((w) => w.fire(entries)));
    },
    restore: () => (globalThis.ResizeObserver = original),
  };
}

/**
 * Render the board into a second window, the way Obsidian's pop-out puts a leaf in one. An iframe
 * is the only two-window shape jsdom has, and it is enough: its document has a real `defaultView`
 * with an `innerHeight` of its own, while `activeDocument` (the setup file points it at the main
 * one) keeps standing for the window that has focus.
 */
function renderInSecondWindow(repo: FakeRepo, innerHeight: number) {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const view = doc.defaultView! as Window & typeof globalThis;
  // Obsidian gives a pop-out window the same DOM helpers as the main one, which setup.ts stands in
  // for on the main window only; the host controls draw with them.
  const { createEl, createDiv } = HTMLElement.prototype;
  Object.assign(view.HTMLElement.prototype, { createEl, createDiv });
  Object.assign(view.Node.prototype, { empty: Node.prototype.empty });
  Object.defineProperty(view, "innerHeight", { configurable: true, value: innerHeight });
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const result = render(
    <App
      repo={repo}
      settings={DEFAULT_SETTINGS}
      onUpdateSettings={() => {}}
      today="2026-06-13"
      host={testHost(doc)}
    />,
    { container, baseElement: doc.body },
  );
  return { ...result, doc, view, frame };
}

const render_ = (repo: FakeRepo, settings = DEFAULT_SETTINGS) =>
  render(
    <App
      repo={repo}
      settings={settings}
      onUpdateSettings={() => {}}
      today="2026-06-13"
      host={testHost()}
    />,
  );

/** Same as `render_`, but settings updates (e.g. a subitems-collapse toggle) actually apply —
 *  needed for anything that reads its own patch back through `useSettings()`. `settingsBox`, when
 *  given, is kept pointed at the live settings object after every update, for assertions on state
 *  that has no visible DOM signal (e.g. exactly which paths `collapsedCards` holds). */
function renderStateful(
  repo: FakeRepo,
  initial: BoardSettings,
  settingsBox?: { current: BoardSettings },
) {
  function Stateful() {
    const [settings, setSettings] = useState(initial);
    if (settingsBox) settingsBox.current = settings;
    return (
      <App
        repo={repo}
        settings={settings}
        onUpdateSettings={(patch) => setSettings((s) => applySettingsPatch(s, patch))}
        today="2026-06-13"
        host={host}
      />
    );
  }
  const host = testHost();
  return render(<Stateful />);
}

/** The board told the person this in a notice. A string is the whole message; a pattern, part of it. */
async function expectNotice(
  repo: FakeRepo,
  text: string | RegExp,
  tone: "success" | "error" = "error",
): Promise<void> {
  const message = typeof text === "string" ? text : expect.stringMatching(text);
  await waitFor(() => expect(repo.notices).toContainEqual({ message, tone }));
}

/**
 * jsdom has no PointerEvent, and RTL's pointer `fireEvent` drops the init props (button, shiftKey),
 * so a listener keyed on the middle button would never see one. Native MouseEvents at the
 * pointer-named types carry those props, and a real PointerEvent is a MouseEvent anyway.
 */
const dispatchPointer = (el: HTMLElement, type: string, init: MouseEventInit) =>
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init }));

/**
 * The events a middle click really produces: the pointer press and release, then the `auxclick` a
 * middle release makes — a middle button never produces a `click`. The pointer half matters,
 * because the board pans on a middle-button drag and a bare `auxclick` never reaches the listener
 * that decides whether a press is a pan.
 */
const middleClick = (el: HTMLElement) => {
  dispatchPointer(el, "pointerdown", { button: 1, clientX: 0 });
  dispatchPointer(el, "pointerup", { button: 1, clientX: 0 });
  fireEvent(el, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
};

describe("board rendering", () => {
  it("renders columns with the right cards and counts; subcards are not top-level", async () => {
    render_(makeRepo());
    expect(await screen.findByText("Alpha")).toBeInTheDocument();

    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Alpha")).toBeInTheDocument();
    // Beta is a subcard: it renders nested under Alpha (not standalone) and doesn't bump the count.
    expect(within(todoCol).getByText("Beta").closest(".folia-card")).toHaveClass(
      "folia-card--nested",
    );
    expect(within(todoCol).getByLabelText("1 cards")).toHaveTextContent("1"); // count = top-level only

    const doingCol = screen.getByText("Doing").closest("section") as HTMLElement;
    expect(within(doingCol).getByText("Gamma")).toBeInTheDocument();
  });

  it("nests a subcard in a .folia-subcard-group under its parent, not as a standalone card", async () => {
    render_(makeRepo());
    const alphaTree = (await screen.findByText("Alpha")).closest(".folia-card-tree") as HTMLElement;
    const group = alphaTree.querySelector(".folia-subcard-group") as HTMLElement;
    expect(group).not.toBeNull();
    // Beta renders inside the group as a nested card...
    const beta = within(group).getByText("Beta").closest(".folia-card") as HTMLElement;
    expect(beta).toHaveClass("folia-card--nested");
    // ...and is the only place Beta appears — not as a top-level card in any column.
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    const betaCards = within(todoCol).getAllByText("Beta");
    expect(betaCards).toHaveLength(1);
    expect(betaCards[0]?.closest(".folia-card-tree > .folia-card")).toBeNull();
  });

  it("renders a grandchild recursively so a 2-level subtree never vanishes", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[Mid]]\n",
      },
      "Tasks/Mid.md": {
        fm: { type: "task" },
        body: "\n# Mid\n\n## Subtasks\n- [ ] [[Leaf]]\n",
      },
      "Tasks/Leaf.md": { fm: { type: "task" }, body: "\n# Leaf\n" },
    });
    render_(repo);
    const tree = (await screen.findByText("Root")).closest(".folia-card-tree") as HTMLElement;
    // Neither child claims a column, so both stay nested under Root at their own depth.
    expect(within(tree).getByText("Mid")).toBeInTheDocument();
    expect(within(tree).getByText("Leaf")).toBeInTheDocument();
    expect(
      within(screen.getByText("Doing").closest("section") as HTMLElement).queryByText("Mid"),
    ).toBeNull();
  });

  it("moves a subcard whose own status names another column into that column, with its parent shown", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[Mid]]\n",
      },
      "Tasks/Mid.md": { fm: { type: "task", status: "doing" }, body: "\n# Mid\n" },
    });
    render_(repo);
    await screen.findByText("Root", { selector: ".folia-card-title" });
    const doing = screen.getByText("Doing").closest("section") as HTMLElement;
    const mid = within(doing).getByText("Mid").closest(".folia-card") as HTMLElement;
    expect(mid).toHaveClass("folia-card--subitem");
    // The nesting is gone, so the tile says whose work it is instead.
    expect(within(mid).getByRole("button", { name: /Part of Root/ })).toBeInTheDocument();
    // And it renders exactly once — not also under Root.
    expect(screen.getAllByText("Mid")).toHaveLength(1);
  });

  it("places an inline todo that claims a column, and keeps it out of its parent's next-todos", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Root\n\n## Subtasks\n- [ ] Write the docs [status:: doing]\n- [ ] Stay home\n",
      },
    });
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    await screen.findByText("Root", { selector: ".folia-card-title" });
    const doing = screen.getByText("Doing").closest("section") as HTMLElement;
    const tile = within(doing).getByText("Write the docs").closest(".folia-card") as HTMLElement;
    expect(tile).toHaveAttribute("data-subitem", "todo");
    expect(within(tile).getByRole("button", { name: /Part of Root/ })).toBeInTheDocument();
    // It left the parent's inline list; the todo with no claim is still there.
    const todo = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todo).queryByText("Write the docs")).toBeNull();
    expect(within(todo).getByText("Stay home")).toBeInTheDocument();
    // The parent still counts it: progress is 0 of 2, not 0 of 1.
    expect(within(todo).getByText("0/2")).toBeInTheDocument();
  });

  it("shows chips and subtask/subcard/comment stats on a card", async () => {
    render_(makeRepo());
    const alpha = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    expect(within(alpha).getByText("A")).toBeInTheDocument(); // priority chip
    expect(within(alpha).getByText("1/3")).toBeInTheDocument(); // 1 of 3 checklist lines done (2 todos + 1 subcard)
    expect(within(alpha).getByLabelText("1 subcard")).toHaveTextContent("1"); // 1 subcard
    // The badge names what it counts AND what is new: no card has been opened, so its one comment
    // (unsigned, so not "mine") is unread.
    expect(within(alpha).getByLabelText("1 comment, 1 unread comment")).toHaveTextContent("1");

    const gamma = screen.getByText("Gamma").closest(".folia-card") as HTMLElement;
    expect(within(gamma).getByLabelText("Due 2026-06-01")).toHaveTextContent("12d ago"); // overdue, relative
  });
});

describe("missing card folder (#20260821.07)", () => {
  it("shows a notice naming the folder instead of looking like a genuinely empty board", async () => {
    const repo = new FakeRepo(config, {});
    repo.cardFolderMissing = true;
    render_(repo);
    expect(await screen.findByText(/Card folder "Tasks" was not found/)).toBeInTheDocument();
    // The board still renders — columns are usable, cards just start out empty.
    expect(screen.getByText("Todo")).toBeInTheDocument();
  });

  it("shows no notice when the card folder is present", async () => {
    render_(makeRepo());
    await screen.findByText("Alpha");
    expect(screen.queryByText(/Card folder/)).not.toBeInTheDocument();
  });

  it("refuses to load — no board, no reachable add-card — when the folder can't ever self-heal", async () => {
    // A card-folder that resolves to a FILE (not a missing folder) has no "add a card creates it"
    // recovery path, so it stays a hard load failure instead of a soft notice.
    const repo = new FakeRepo(config, {});
    repo.failLoadWith =
      'Card folder "Tasks" is not a folder. Fix the board\'s card-folder property.';
    render_(repo);
    expect(await screen.findByText(/Couldn.t load the board/)).toBeInTheDocument();
    expect(screen.queryByText("Todo")).not.toBeInTheDocument();
  });
});

describe("card detail — priority", () => {
  const openPriority = async (repo = makeRepo()) => {
    const user = userEvent.setup();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    return { repo, user, field: within(detail).getByLabelText("Priority") as HTMLInputElement };
  };

  it("suggests the board's own values rather than a predefined word scale", async () => {
    const { repo, field } = await openPriority();
    expect(field).toHaveValue("A");
    // A free-text field offers its values once something is typed; emptied, it offers nothing.
    expect(repo.suggestOn(field).candidates("")).toEqual([]);
    expect(
      repo
        .suggestOn(field)
        .candidates("x")
        .map((s) => s.text),
    ).toEqual(["A"]);
  });

  it("commits a picked row the way Enter does, by leaving the field", async () => {
    const { repo, user, field } = await openPriority();
    await user.clear(field);
    await user.type(field, "bl");
    act(() => repo.suggestOn(field).onPick({ text: "blocker" }));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm.priority).toBe("blocker"));
    expect(field).not.toHaveFocus();
  });

  it("accepts a value the board has never seen and remembers it on the board note", async () => {
    const { repo, user, field } = await openPriority();
    await user.clear(field);
    await user.type(field, "blocker{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm.priority).toBe("blocker"));
    // Only `blocker`. The `A` the card carried is not remembered by this edit: the note's list is
    // a ranking, and nobody said `A` outranks `blocker` — it merely happened to be on a card.
    await waitFor(() => expect(repo.config.priorities).toEqual(["blocker"]));
  });

  it("remembers only the value that was set, not the words the other cards carry", async () => {
    // Three cards, three unranked words, no `priorities` on the note. Picking one of them must
    // write that one word, not all three in an order decided by spelling.
    const repo = new FakeRepo(config, {
      "Tasks/Later.md": {
        fm: { type: "task", status: "todo", priority: "later" },
        body: "\n# Later\n",
      },
      "Tasks/Now.md": { fm: { type: "task", status: "todo", priority: "now" }, body: "\n# Now\n" },
      "Tasks/Soon.md": {
        fm: { type: "task", status: "todo", priority: "soon" },
        body: "\n# Soon\n",
      },
    });
    const user = userEvent.setup();
    render_(repo);
    await user.click(await screen.findByText("Later"));
    const detail = await screen.findByTestId("card-detail");
    const field = within(detail).getByLabelText("Priority") as HTMLInputElement;
    await user.clear(field);
    await user.type(field, "now{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Later.md")!.fm.priority).toBe("now"));
    await waitFor(() => expect(repo.config.priorities).toEqual(["now"]));
  });

  it("remembers the value that was typed, not the A/B/C the field suggested", async () => {
    // A board with no priorities anywhere: the field suggests the todo.txt starting set, but
    // typing `blocker` must remember `blocker` alone, not the three values nobody chose.
    const repo = new FakeRepo(config, {
      "Tasks/Solo.md": { fm: { type: "task", status: "todo" }, body: "\n# Solo\n" },
    });
    const user = userEvent.setup();
    render_(repo);
    await user.click(await screen.findByText("Solo"));
    const detail = await screen.findByTestId("card-detail");
    const field = within(detail).getByLabelText("Priority") as HTMLInputElement;
    expect(
      repo
        .suggestOn(field)
        .candidates("x")
        .map((s) => s.text),
    ).toEqual(["A", "B", "C"]);
    await user.type(field, "blocker{Enter}");
    await waitFor(() => expect(repo.config.priorities).toEqual(["blocker"]));
  });

  it("clearing the field removes the priority key and remembers nothing new", async () => {
    const { repo, user, field } = await openPriority();
    await user.clear(field);
    await user.tab();
    await waitFor(() => expect("priority" in repo.files.get("Tasks/Alpha.md")!.fm).toBe(false));
    expect(repo.config.priorities).toEqual([]);
  });
});

describe("card detail — description preview height", () => {
  /** Open Alpha's panel with the observer captured, and hand back the pieces a test measures. */
  async function openWithObserver() {
    const observers = captureResizeObserver();
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    return {
      ...observers,
      preview: detail.querySelector(".folia-desc-view") as HTMLElement,
      panel: detail as HTMLElement,
      root: document.querySelector(".folia-root") as HTMLElement,
      maxH: () =>
        (detail.querySelector(".folia-desc-view") as HTMLElement).style.getPropertyValue(
          "--folia-desc-max-h",
        ),
    };
  }

  /** jsdom has no layout, so the measurement is `innerHeight - 0 - 24`. Moving the window height
   *  stands in for whatever moved the preview, since the assertion is only whether it re-ran. */
  function withWindowHeight(value: number, fn: () => void) {
    const height = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value });
    try {
      fn();
    } finally {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    }
  }

  it("caps the preview by the board's own window, not the one that has focus", async () => {
    // The pop-out case for the preview: measured against the main window's much taller viewport,
    // the cap would let the description run off the bottom of the pop-out.
    const user = userEvent.setup();
    const { doc, findByText } = renderInSecondWindow(makeRepo(), 600);
    await findByText("Alpha");
    await user.click(await findByText("Alpha"));
    const preview = doc.querySelector(".folia-desc-view") as HTMLElement;
    // jsdom reports every rect as zero, so this is that window's height less the 24px gutter.
    expect(preview.style.getPropertyValue("--folia-desc-max-h")).toBe("576px");
    expect(window.innerHeight).not.toBe(600);
  });

  it("re-measures when the board's own box changes, not only when the window resizes", async () => {
    const { targets, fire, restore, root, panel, maxH } = await openWithObserver();
    try {
      // A split drag resizes the root without touching the window; the panel's own border drag
      // resizes only the panel. Both are watched, and neither is the preview itself, whose size IS
      // the value being set here — observing that would be a feedback loop.
      expect(targets()).toContain(root);
      expect(targets()).toContain(panel);

      const before = maxH();
      withWindowHeight(500, () => fire(root));
      expect(maxH()).toBe("476px");
      expect(maxH()).not.toBe(before);
    } finally {
      restore();
    }
  });

  it("answers a panel resize only when its width moved, since its height follows the cap", async () => {
    const { fire, restore, panel, maxH } = await openWithObserver();
    try {
      const before = maxH();
      // The panel growing taller is the panel reacting to the cap. Answering it would loop.
      withWindowHeight(500, () => fire(panel));
      expect(maxH()).toBe(before);

      // A narrower panel can wrap the header above the preview and move it, so that is answered.
      Object.defineProperty(panel, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          width: 280,
          height: 0,
          top: 0,
          left: 0,
          right: 280,
          bottom: 0,
          x: 0,
          y: 0,
        }),
      });
      withWindowHeight(500, () => fire(panel));
      expect(maxH()).toBe("476px");
    } finally {
      restore();
    }
  });
});

describe("card detail", () => {
  it("opens on click and shows description, subtasks and comments", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByRole("heading", { name: "Alpha" })).toBeInTheDocument();
    expect(within(detail).getByText("hi there")).toBeInTheDocument();
    expect(within(detail).getByText("first todo")).toBeInTheDocument();
    expect(within(detail).getByText("Beta")).toBeInTheDocument(); // subcard link
  });

  it("shows the description rendered, and clicking it reveals the editable textarea", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    // View mode: fakeRepo renders the markdown as textContent (no raw editor yet).
    const rendered = await within(detail).findByText("Desc A");
    expect(rendered).toHaveClass("folia-desc-rendered");
    // Obsidian's reading-view class is not published, so the container does not wear it.
    expect(rendered).not.toHaveClass("markdown-rendered");
    expect(within(detail).queryByLabelText("Edit description")).not.toBeNull();
    expect(within(detail).queryByRole("textbox", { name: "Edit description" })).toBeNull();
    // Clicking the rendered area flips to the raw textarea.
    await user.click(rendered);
    expect(await within(detail).findByRole("textbox", { name: "Edit description" })).toHaveValue(
      "Desc A",
    );
  });

  it("refuses to save a description that would start a section the plugin owns", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByText("Desc A"));
    const box = within(detail).getByRole("textbox", { name: "Edit description" });
    const before = repo.files.get("Tasks/Alpha.md")!.body;
    await user.clear(box);
    await user.type(box, "Intro{enter}{enter}## History{enter}{enter}of the project");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    // Nothing written, the editor stays open with the draft, and the reason is on screen.
    const alert = await within(detail).findByRole("alert");
    expect(alert).toHaveTextContent("## History");
    expect(repo.files.get("Tasks/Alpha.md")!.body).toBe(before);
    expect(box).toHaveValue("Intro\n\n## History\n\nof the project");
    // Editing the draft clears the message; a fixed heading then saves.
    await user.type(box, " end");
    expect(within(detail).queryByRole("alert")).toBeNull();
    await user.clear(box);
    await user.type(box, "Intro{enter}{enter}```js{enter}const a = 1;");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    expect(await within(detail).findByRole("alert")).toHaveTextContent("never closed");
    expect(repo.files.get("Tasks/Alpha.md")!.body).toBe(before);
    await user.clear(box);
    await user.type(box, "Intro{enter}{enter}## Timeline{enter}{enter}of the project");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("## Timeline"));
  });

  it("saves an edited description via setDescription and returns to view", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByText("Desc A"));
    const box = within(detail).getByRole("textbox", { name: "Edit description" });
    await user.clear(box);
    await user.type(box, "Brand new body");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("Brand new body"));
    // Back in view mode: the textarea is gone and the new text renders.
    await waitFor(() =>
      expect(within(detail).queryByRole("textbox", { name: "Edit description" })).toBeNull(),
    );
    expect(await within(detail).findByText("Brand new body")).toBeInTheDocument();
  });

  it("caps the rendered preview with a viewport-derived max-height var (#15)", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const view = (await within(detail).findByText("Desc A")).closest(
      ".folia-desc-view",
    ) as HTMLElement;
    // The layout effect measures the preview's position against the viewport and writes the ceiling
    // as a CSS var; assert it wired through (px value, robust to the test viewport's innerHeight).
    await waitFor(() =>
      expect(view.style.getPropertyValue("--folia-desc-max-h")).toMatch(/^\d+px$/),
    );
  });

  it("preserves the rendered preview's height as the textarea's min-height when entering edit (#15)", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const rendered = await within(detail).findByText("Desc A");
    // jsdom reports 0 for layout; stub the preview wrapper's measured height so the capture is real.
    const view = rendered.closest(".folia-desc-view") as HTMLElement;
    Object.defineProperty(view, "offsetHeight", { configurable: true, value: 247 });
    await user.click(rendered);
    const box = within(detail).getByRole("textbox", { name: "Edit description" });
    expect(box.style.minHeight).toBe("247px"); // panel keeps its height, no jump
  });

  it("drops the carried-over height after leaving edit mode (#15)", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const rendered = await within(detail).findByText("Desc A");
    Object.defineProperty(rendered.closest(".folia-desc-view") as HTMLElement, "offsetHeight", {
      configurable: true,
      value: 247,
    });
    await user.click(rendered);
    expect(within(detail).getByRole("textbox", { name: "Edit description" }).style.minHeight).toBe(
      "247px",
    );
    // Revert returns to view mode; re-entering with no measured height carries nothing over.
    await user.click(within(detail).getByRole("button", { name: "Revert" }));
    const back = await within(detail).findByText("Desc A");
    Object.defineProperty(back.closest(".folia-desc-view") as HTMLElement, "offsetHeight", {
      configurable: true,
      value: 0,
    });
    await user.click(back);
    expect(within(detail).getByRole("textbox", { name: "Edit description" }).style.minHeight).toBe(
      "",
    );
  });

  it("renders each comment's text through the markdown component", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const comment = await within(detail).findByText("hi there");
    expect(comment).toHaveClass("folia-comment-text");
    // The Markdown component renders a <div>; the earlier code rendered a raw <span>,
    // so the tag discriminates that the text now flows through repo.renderMarkdown.
    expect(comment.tagName).toBe("DIV");
  });

  it("adds a comment and persists it", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "new note{Enter}");
    expect(await within(detail).findByText("new note")).toBeInTheDocument();
    expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("new note");
  });

  it("toggles a subtask and adds a todo", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Toggle first todo"));
    // first todo now done -> body has it checked
    expect(repo.files.get("Tasks/Alpha.md")!.body).toMatch(/- \[x\] first todo/);
    await user.type(within(detail).getByLabelText("Add a subtask"), "extra task{Enter}");
    expect(await within(detail).findByText("extra task")).toBeInTheDocument();
  });

  // Picking a column for a todo replaces whatever its line claimed, and what the person picked
  // against is what the panel was showing. A value somebody else wrote since is theirs: the write
  // is refused, the note keeps it, and the reason is on screen rather than in the note's history.
  it("says so instead of writing over a claim changed under the panel's column picker", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] real one [status:: doing]\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("First", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    // Edited elsewhere while the panel sat open on its own reading of the line.
    repo.files.get("Tasks/First.md")!.body = "\n# First\n\n## Subtasks\n- [ ] real one\n";
    const before = repo.files.get("Tasks/First.md")!.body;

    await user.selectOptions(within(detail).getByLabelText("Column for real one"), "done");

    await expectNotice(repo, /now claims no column of its own/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // The panel reads the note itself, so its rows can be newer than the board behind them. What the
  // person picked against is the row they were looking at, and that is what the write is held to.
  it("holds the column picker to the claim the panel showed, not the board's older one", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] real one [status:: doing]\n",
      },
    });
    render_(repo);
    const tile = await screen.findByText("First", { selector: ".folia-card-title" });
    // Moved elsewhere before the panel opens: the panel's own read sees `review`, the board `doing`.
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] real one [status:: review]\n";
    await user.click(tile);
    const detail = await screen.findByTestId("card-detail");

    await user.selectOptions(within(detail).getByLabelText("Column for real one"), "done");

    await waitFor(() =>
      expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[x\] real one \[status:: done\]/),
    );
  });

  it("gives every subitem the same column picker, whichever kind it is", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");

    // An inline todo: the claim is written on its own checklist line.
    await user.selectOptions(within(detail).getByLabelText("Column for first todo"), "doing");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Alpha.md")!.body).toMatch(
        /- \[ \] first todo \[status:: doing\]/,
      ),
    );

    // A subcard file: the same control, written to the child note's own frontmatter — and Done
    // ticks the line that names it here, as it does for the todo's own box.
    await user.selectOptions(within(detail).getByLabelText("Column for [[Beta]]"), "done");
    await waitFor(() => expect(repo.files.get("Tasks/Beta.md")!.fm.status).toBe("done"));
    await waitFor(() =>
      expect(repo.files.get("Tasks/Alpha.md")!.body).toMatch(/- \[x\] \[\[Beta\]\]/),
    );

    // Both now stand in their own columns, out of Alpha's group.
    const doing = document.querySelector('[data-column="doing"]') as HTMLElement;
    expect(await within(doing).findByText("first todo")).toBeInTheDocument();
    const done = document.querySelector('[data-column="done"]') as HTMLElement;
    expect(within(done).getByText("Beta")).toBeInTheDocument();
    expect(within(done).getByText("Beta").closest(".folia-card")).toHaveClass(
      "folia-card--subitem",
    );
  });

  it("ticking a subcard's box in the detail panel sends the child to Done, and back", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.files.get("Tasks/Beta.md")!.fm.status = "doing"; // a child standing in a column of its own
    // A second card listing the same child: its line follows without anyone opening it.
    repo.files.get("Tasks/Gamma.md")!.body = "\n# Gamma\n\n## Subtasks\n- [ ] [[Beta]]\n";
    render_(repo);
    await user.click(await screen.findByText("Alpha", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Toggle [[Beta]]"));
    await waitFor(() => expect(repo.files.get("Tasks/Beta.md")!.fm.status).toBe("done"));
    expect(repo.files.get("Tasks/Alpha.md")!.body).toMatch(/- \[x\] \[\[Beta\]\]/);
    expect(repo.files.get("Tasks/Gamma.md")!.body).toMatch(/- \[x\] \[\[Beta\]\]/);
    // Unticking a child in Done drops its claim: it comes home to Alpha's group.
    await user.click(await within(detail).findByLabelText("Toggle [[Beta]]"));
    await waitFor(() => expect(repo.files.get("Tasks/Beta.md")!.fm.status).toBeUndefined());
    expect(repo.files.get("Tasks/Alpha.md")!.body).toMatch(/- \[ \] \[\[Beta\]\]/);
    expect(repo.files.get("Tasks/Gamma.md")!.body).toMatch(/- \[ \] \[\[Beta\]\]/);
  });

  it("offers no column for a subtask whose link names no card on the board", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Subtasks\n- [ ] [[Nowhere]]\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Alpha", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    // There is no note to write a status to, so the control says so rather than dropping a choice.
    expect(
      within(detail).getByLabelText("Column for [[Nowhere]]: no card on the board to place"),
    ).toBeDisabled();
  });

  it("lets a claim naming no column of this board be selected away from", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Subtasks\n- [ ] Typo'd [status:: Doing]\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Alpha", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    const select = within(detail).getByLabelText("Column for Typo'd") as HTMLSelectElement;
    // The board ignores `Doing` (no such column id), but the picker shows the note's own words —
    // otherwise it would read as "With this card" and choosing that would fire nothing.
    expect(select.value).toBe("Doing");
    await user.selectOptions(select, "");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toMatch(/- \[ \] Typo'd\n/));
  });

  it("navigates to a subcard via its link", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByText("Beta"));
    expect(await screen.findByRole("heading", { name: "Beta" })).toBeInTheDocument();
  });

  it("edits a comment, keeping its timestamp", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Edit comment"));
    const box = within(detail).getByLabelText("Edit comment") as HTMLTextAreaElement;
    await user.clear(box);
    await user.type(box, "edited text{Enter}");
    expect(await within(detail).findByText("edited text")).toBeInTheDocument();
    const body = repo.files.get("Tasks/Alpha.md")!.body;
    expect(body).toContain("edited text");
    expect(body).toContain("_2026-06-13 09:00:_"); // timestamp preserved
    expect(body).not.toContain("hi there");
  });

  it("commits an in-progress comment edit when the dialog closes", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Edit comment"));
    const box = within(detail).getByLabelText("Edit comment") as HTMLTextAreaElement;
    await user.clear(box);
    await user.type(box, "saved on close"); // no Enter — still focused, edit in flight
    // Closing the dialog blurs the field first, which commits it.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("saved on close"));
    expect(repo.files.get("Tasks/Alpha.md")!.body).not.toContain("hi there");
  });

  it("deletes a comment", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("hi there")).toBeInTheDocument();
    await user.click(within(detail).getByLabelText("Delete comment"));
    await waitFor(() => expect(within(detail).queryByText("hi there")).not.toBeInTheDocument());
    expect(repo.files.get("Tasks/Alpha.md")!.body).not.toContain("hi there");
    expect(within(detail).getByText("No comments yet.")).toBeInTheDocument();
  });

  // One labelling convention for the whole form: the fixed fields name themselves with the same
  // key element as the custom property rows, so they share the property gutter.
  it("labels the fixed fields the way it labels the custom properties", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    for (const name of ["Status", "Priority", "Due", "Assignee"]) {
      const key = within(detail).getByText(name, { selector: ".folia-prop-key" });
      expect(key.closest("label")).toBe(within(detail).getByLabelText(name).closest("label"));
    }
    expect(within(detail).getByText("area", { selector: ".folia-prop-key" })).toBeInTheDocument();
  });

  it.each(["Enter", "blur"])("saves the finished due date once on %s", async (finish) => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const write = vi.spyOn(repo, "setFrontmatter");
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const due = await screen.findByLabelText("Due", { selector: "input" });
    due.focus();
    // jsdom has no date segments. Replay what the native field reports for each year digit.
    for (const [index, digit] of Array.from("2026").entries()) {
      const year = "2026".slice(0, index + 1).padStart(4, "0");
      fireEvent.keyDown(due, { key: digit });
      fireEvent.input(due, { target: { value: `${year}-12-06` } });
      fireEvent.keyUp(due, { key: digit });
      fireEvent.change(due);
      expect(write).not.toHaveBeenCalled();
    }
    if (finish === "Enter") await user.keyboard("{Enter}");
    else await user.tab();
    await waitFor(() =>
      expect(write).toHaveBeenCalledExactlyOnceWith("Tasks/Alpha.md", { due: "2026-12-06" }),
    );
    expect(due).toHaveValue("2026-12-06");
  });

  it("saves a calendar selection and clears it without leaving the field", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const write = vi.spyOn(repo, "setFrontmatter");
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const due = await screen.findByLabelText("Due", { selector: "input" });
    due.focus();
    fireEvent.keyDown(due, { key: " " }); // opens the picker, which receives the keyup
    fireEvent.input(due, { target: { value: "2026-12-07" } });
    fireEvent.input(due, { target: { value: "2026-12-08" } });
    expect(write).not.toHaveBeenCalled();
    fireEvent.change(due);
    await waitFor(() =>
      expect(write).toHaveBeenCalledExactlyOnceWith("Tasks/Alpha.md", { due: "2026-12-08" }),
    );
    fireEvent.input(due, { target: { value: "" } });
    fireEvent.change(due);
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm).not.toHaveProperty("due"));
  });

  it("edits a custom property", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const box = within(detail).getByLabelText("Value of area") as HTMLInputElement;
    await user.clear(box);
    await user.type(box, "office");
    box.blur();
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm.area).toBe("office"));
  });

  it("keeps a number a number and a boolean a boolean through an edit", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3, done: true });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, " 5 {Enter}");
    const done = within(detail).getByLabelText("Value of done");
    await user.clear(done);
    await user.type(done, "FALSE");
    done.blur();
    const fm = repo.files.get("Tasks/Alpha.md")!.fm;
    await waitFor(() => expect(fm).toMatchObject({ estimate: 5, done: false }));
    expect(estimate).toHaveValue("5");
    expect(done).toHaveValue("false");
  });

  it("refuses text a typed property cannot hold, and keeps it in the field", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    const write = vi.spyOn(repo, "setFrontmatter");
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc{Enter}");
    expect(estimate).toHaveValue("abc");
    expect(estimate).toHaveAttribute("aria-invalid", "true");
    expect(estimate).toHaveAccessibleDescription(
      "This property holds a number. To store text, add it again below under the same name.",
    );
    expect(write).not.toHaveBeenCalled();
    expect(repo.files.get("Tasks/Alpha.md")!.fm["estimate"]).toBe(3);

    await user.clear(estimate);
    await user.type(estimate, "8");
    estimate.blur();
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["estimate"]).toBe(8));
    expect(estimate).not.toHaveAttribute("aria-invalid");
  });

  it("says so when another card opens over a property value the row refused", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc");
    await user.click(within(detail).getByText("Beta"));
    await screen.findByRole("heading", { name: "Beta" });
    await expectNotice(repo, /“estimate” was not saved\./);
    expect(repo.files.get("Tasks/Alpha.md")!.fm["estimate"]).toBe(3);
  });

  it("drops refused text once the value changes, so it cannot overwrite the new one", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc{Enter}");
    expect(estimate).toHaveAttribute("aria-invalid", "true");

    // The way out the refusal names: the same name again, in the add row.
    await user.type(within(detail).getByLabelText("New property name"), "estimate");
    await user.type(within(detail).getByLabelText("New property value"), "about three");
    await user.click(within(detail).getByLabelText("Add property"));
    await waitFor(() => expect(estimate).toHaveValue("about three"));
    expect(estimate).not.toHaveAttribute("aria-invalid");
    await user.click(estimate);
    estimate.blur();
    expect(repo.files.get("Tasks/Alpha.md")!.fm["estimate"]).toBe("about three");
  });

  it("keeps refused text when an edit from elsewhere keeps the value's type", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc{Enter}");
    await act(async () => {
      repo.files.get("Tasks/Alpha.md")!.fm["estimate"] = 4;
      repo.notify();
    });
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["estimate"]).toBe(4));
    expect(estimate).toHaveValue("abc");
    expect(estimate).toHaveAttribute("aria-invalid", "true");
  });

  it("asks before the panel removes a todo, and unlinks a subcard's line without asking", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.answerConfirm = () => false;
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const row = (text: string) =>
      within(detail).getByLabelText(`Toggle ${text}`).closest("li") as HTMLElement;

    await user.click(within(row("first todo")).getByLabelText("Remove"));
    await waitFor(() => expect(repo.confirms).toHaveLength(1));
    expect(repo.confirms[0]?.message).toContain('"first todo"');
    expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("- [ ] first todo");

    repo.answerConfirm = () => true;
    await user.click(within(row("first todo")).getByLabelText("Remove"));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).not.toContain("first todo"));
    await waitFor(() => expect(within(detail).queryByLabelText("Toggle first todo")).toBeNull());

    const beta = within(detail).getByRole("button", { name: "Beta" }).closest("li") as HTMLElement;
    await user.click(within(beta).getByLabelText("Remove"));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).not.toContain("[[Beta]]"));
    expect(repo.confirms).toHaveLength(2);
    expect(repo.files.has("Tasks/Beta.md")).toBe(true);
  });

  it("refuses a panel removal whose line moved while the confirm was open", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    let answer!: (yes: boolean) => void;
    repo.answerConfirm = () => new Promise((settle) => (answer = settle));
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const row = within(detail).getByLabelText("Toggle first todo").closest("li") as HTMLElement;
    await user.click(within(row).getByLabelText("Remove"));
    await waitFor(() => expect(repo.confirms).toHaveLength(1));

    // A line lands above it meanwhile, so the position the panel read now holds another todo.
    const e = repo.files.get("Tasks/Alpha.md")!;
    e.body = e.body.replace("- [ ] first todo", "- [ ] slid in\n- [ ] first todo");
    act(() => repo.notify());
    const before = e.body;
    act(() => answer(true));

    await expectNotice(repo, /no longer reads "first todo"/);
    expect(repo.files.get("Tasks/Alpha.md")!.body).toBe(before);
  });

  it("does not report refused text on a card the user deleted", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc{Enter}");
    await user.click(within(detail).getByLabelText("Delete card"));
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
    expect(repo.deletePrompts).toEqual(["Tasks/Alpha.md"]);
    expect(repo.notices).toEqual([]);
  });

  it("does not report refused text for a property the user removed", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc");
    await user.click(within(detail).getByLabelText("Remove estimate"));
    await waitFor(() => expect("estimate" in repo.files.get("Tasks/Alpha.md")!.fm).toBe(false));
    expect(screen.queryByText(/was not saved/)).toBeNull();
  });

  it("lets a title YAML read as a number become a name", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { title: 2024 });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const title = within(detail).getByLabelText("Value of title");
    await user.clear(title);
    await user.type(title, "Launch plan{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["title"]).toBe("Launch plan"));
    expect(title).not.toHaveAttribute("aria-invalid");
  });

  it("deletes a custom property", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Remove area"));
    await waitFor(() => expect("area" in repo.files.get("Tasks/Alpha.md")!.fm).toBe(false));
  });

  it("adds a custom property", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("New property name"), "energy");
    await user.type(within(detail).getByLabelText("New property value"), "low");
    await user.click(within(detail).getByLabelText("Add property"));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["energy"]).toBe("low"));
  });
});

// The popup itself is Obsidian's and has no stand-in here (see test/obsidianFake.ts): what these
// cover is everything the panel decides — which names it offers, in which order, and what a pick
// does to the field.
describe("property names suggest themselves (20260827.08)", () => {
  /** A board whose cards, and whose vault, already use property names of their own. */
  const suggestingRepo = () => {
    const repo = makeRepo();
    repo.propertyNames = { inCardFolder: ["area", "energy"], elsewhere: ["mood"] };
    return repo;
  };

  /**
   * Open Alpha's panel. What the vault uses is asked for as the panel opens, not on focus: the
   * popup can be opened by the very click that lands in the field, and a list still waiting for
   * its answer would show only Folia's own names at the moment someone is looking at it.
   */
  const openAlpha = async (repo: FakeRepo) => {
    const user = userEvent.setup();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("New property name") as HTMLInputElement;
    await waitFor(() =>
      expect(
        repo
          .suggestOn(input)
          .candidates("")
          .some((s) => s.note === "in your vault"),
      ).toBe(true),
    );
    return { user, detail, input };
  };

  it("asks the vault once for the panel, not once per keystroke", async () => {
    const repo = suggestingRepo();
    const { user, input } = await openAlpha(repo);

    await user.type(input, "ene");

    expect(repo.propertyNamesAsked).toBe(1);
  });

  it("offers Folia's own names first, then the board's, then the vault's", async () => {
    const repo = suggestingRepo();
    const { input } = await openAlpha(repo);

    const offered = repo.suggestOn(input).candidates("");
    // Alpha already carries status, priority, area and type, so none of those is offered again.
    expect(offered.map((s) => s.text)).toEqual([
      "order",
      "due",
      "assignee",
      "title",
      "created",
      "tags",
      "context",
      // `agent` and `agent-run` belong to agent columns, which are off until switched on.
      "blocks",
      "blocked-by",
      "energy",
      "mood",
    ]);
    // The ones the panel edits itself are offered — a misspelling is answered with the right
    // spelling — but marked, so the popup says where that name actually lives.
    expect(offered.filter((s) => s.note === "edited in this panel").map((s) => s.text)).toEqual([
      "order",
      "due",
      "assignee",
      "title",
      "created",
      "blocks",
      "blocked-by",
    ]);
    expect(offered.filter((s) => s.note === "on this board").map((s) => s.text)).toEqual([
      "energy",
    ]);
    expect(offered.filter((s) => s.note === "in your vault").map((s) => s.text)).toEqual(["mood"]);
  });

  it("puts a picked name in the field, and it stays there through the next render", async () => {
    const repo = suggestingRepo();
    const { user, detail, input } = await openAlpha(repo);

    act(() => repo.suggestOn(input).onPick({ text: "energy" }));

    expect(input.value).toBe("energy");
    // The value field re-renders the form; a name written behind React's back would vanish here.
    await user.type(within(detail).getByLabelText("New property value"), "high");
    expect(input.value).toBe("energy");
    await user.click(within(detail).getByLabelText("Add property"));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["energy"]).toBe("high"));
  });

  it("says why a name with a field of its own cannot be added here", async () => {
    const repo = suggestingRepo();
    const { user, detail, input } = await openAlpha(repo);

    await user.type(input, "due");

    expect(
      within(detail).getByText(
        "“due” has a field of its own in this panel, so it is not added as a property here.",
      ),
    ).toBeInTheDocument();
    expect(within(detail).getByLabelText("Add property")).toBeDisabled();
    expect(input.getAttribute("aria-describedby")).toBeTruthy();
  });

  it("refuses a name that only differs in case from one the card already has", async () => {
    const repo = suggestingRepo();
    const { user, detail, input } = await openAlpha(repo);

    // Alpha carries `area: home`; YAML would keep `Area` beside it and the board would read neither.
    await user.type(input, "Area");

    expect(
      within(detail).getByText(
        "This card already has “area”, so “Area” would be a second property the board ignores.",
      ),
    ).toBeInTheDocument();
    expect(within(detail).getByLabelText("Add property")).toBeDisabled();
  });

  it("refuses a panel field however it is spelled, and names the spelling that counts", async () => {
    const repo = suggestingRepo();
    const { user, detail, input } = await openAlpha(repo);

    await user.type(input, "DUE");

    expect(
      within(detail).getByText(
        "“due” has a field of its own in this panel, so it is not added as a property here.",
      ),
    ).toBeInTheDocument();
    expect(within(detail).getByLabelText("Add property")).toBeDisabled();
  });

  it("still offers Folia's own names when the vault cannot say what it uses", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.propertyNamesFails = true;
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("New property name");
    await waitFor(() => expect(repo.propertyNamesAsked).toBe(1));

    expect(input).toBeInTheDocument();
    const offered = repo
      .suggestOn(input)
      .candidates("")
      .map((s) => s.text);
    expect(offered).toContain("due");
    expect(offered).not.toContain("mood");
  });
});

describe("detail dialog", () => {
  /** Opens Alpha with a host whose dialog the test can reach. */
  const open = async (repo = makeRepo()) => {
    const user = userEvent.setup();
    const modals = fakeDetailModals();
    render(
      <App
        repo={repo}
        settings={DEFAULT_SETTINGS}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={{ ...testHost(), ...modals }}
      />,
    );
    const tile = await screen.findByText("Alpha");
    await user.click(tile);
    const detail = await screen.findByTestId("card-detail");
    return { repo, user, modals, detail, tile, dialog: modals.current()! };
  };

  it("draws the panel in the host's dialog, outside the board root", async () => {
    const { detail, dialog } = await open();
    expect(dialog.contentEl.contains(detail)).toBe(true);
    expect(dialog.contentEl).toHaveClass("folia-scope");
    expect(document.querySelector(".folia-root")!.contains(detail)).toBe(false);
  });

  it("closes the dialog and the panel on Escape, and focus goes back to the card", async () => {
    const { user, dialog, tile } = await open();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
    expect(dialog.closed).toBe(true);
    expect(tile.closest(".folia-card")!.contains(document.activeElement)).toBe(true);
  });

  it("closes the panel when the host's close button closes the dialog", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog.containerEl).getByLabelText("Close dialog"));
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
  });

  it("saves a half-typed field when the dialog closes", async () => {
    const { repo, user, detail } = await open();
    const priority = within(detail).getByLabelText("Priority");
    await user.clear(priority);
    await user.type(priority, "urgent");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm.priority).toBe("urgent"));
  });

  it("says so when the dialog closes on a property value the row refuses", async () => {
    const repo = makeRepo();
    Object.assign(repo.files.get("Tasks/Alpha.md")!.fm, { estimate: 3 });
    const { user, detail } = await open(repo);
    const estimate = within(detail).getByLabelText("Value of estimate");
    await user.clear(estimate);
    await user.type(estimate, "abc");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
    await expectNotice(repo, /“estimate” was not saved\. This property holds a number\./);
    expect(repo.files.get("Tasks/Alpha.md")!.fm["estimate"]).toBe(3);
  });

  it("gives Escape in the description to the editor: the draft goes, the dialog stays", async () => {
    const { repo, user, detail, dialog } = await open();
    await user.click(within(detail).getByLabelText("Edit description"));
    const editor = await within(detail).findByRole("textbox", { name: "Edit description" });
    await user.type(editor, " and more");
    await user.keyboard("{Escape}");

    expect(within(detail).queryByRole("textbox", { name: "Edit description" })).toBeNull();
    expect(dialog.closed).toBe(false);
    expect(repo.files.get("Tasks/Alpha.md")!.body).not.toContain("and more");

    // The editor is gone, so the next Escape is the dialog's again.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog.closed).toBe(true));
  });

  it("closes the dialog before opening the note elsewhere", async () => {
    const { repo, user, detail, dialog } = await open();
    await user.click(within(detail).getByLabelText("Open note"));
    expect(dialog.closed).toBe(true);
    expect(repo.opened).toEqual(["Tasks/Alpha.md"]);
  });

  /** Plants an anchor in a rendered markdown block, since the fake renderer draws plain text. */
  const plantLink = (container: Element, href: string) => {
    const a = document.createElement("a");
    a.setAttribute("href", href);
    a.innerHTML = "<em>link</em>";
    container.appendChild(a);
    return a.firstElementChild as HTMLElement;
  };

  it("follows a link in the description after closing the dialog", async () => {
    const { repo, user, detail, dialog } = await open();
    const desc = detail.querySelector(".folia-desc-rendered")!;
    await user.click(plantLink(desc, "Beta#Notes"));
    expect(dialog.closed).toBe(true);
    expect(repo.followed).toEqual([{ linktext: "Beta#Notes", sourcePath: "Tasks/Alpha.md" }]);
  });

  it("follows a link in a comment, resolved against the card", async () => {
    const { repo, detail, dialog } = await open();
    middleClick(plantLink(detail.querySelector(".folia-comment-text")!, "Beta"));
    expect(dialog.closed).toBe(true);
    expect(repo.followed).toEqual([{ linktext: "Beta", sourcePath: "Tasks/Alpha.md" }]);
  });

  it("leaves a tag or an external link to its default, without editing the description", async () => {
    const { repo, user, detail, dialog } = await open();
    const desc = detail.querySelector(".folia-desc-rendered")!;
    // Past the panel, the default is the browser's; jsdom cannot navigate, and says so loudly.
    const noNavigation = (e: Event) => e.preventDefault();
    document.addEventListener("click", noNavigation);
    await user.click(plantLink(desc, "#tag"));
    await user.click(plantLink(desc, "https://example.com"));
    expect(dialog.closed).toBe(false);
    expect(repo.followed).toEqual([]);
    expect(within(detail).queryByRole("textbox", { name: "Edit description" })).toBeNull();
    document.removeEventListener("click", noNavigation);
  });

  it("keeps one dialog from the create form to the card it creates", async () => {
    const user = userEvent.setup();
    const modals = fakeDetailModals();
    const opened = vi.fn(modals.openDetailModal);
    render(
      <App
        repo={makeRepo()}
        settings={{ ...DEFAULT_SETTINGS, addCardFlow: "detail" }}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={{ ...testHost(), openDetailModal: opened }}
      />,
    );
    await screen.findByText("Alpha");
    await user.click(screen.getAllByLabelText(/^Add card/)[0]!);
    await user.type(await screen.findByLabelText("New card title"), "Fresh{Enter}");
    await screen.findByRole("dialog", { name: "Fresh" });
    expect(opened).toHaveBeenCalledTimes(1);
    expect(modals.current()?.closed).toBe(false);
  });

  it("keeps one dialog when a newer reload overtakes the one the create form waited on", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const modals = fakeDetailModals();
    const opened = vi.fn(modals.openDetailModal);
    render(
      <App
        repo={repo}
        settings={{ ...DEFAULT_SETTINGS, addCardFlow: "detail" }}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={{ ...testHost(), openDetailModal: opened }}
      />,
    );
    await screen.findByText("Alpha");
    await user.click(screen.getAllByLabelText(/^Add card/)[0]!);
    const title = await screen.findByLabelText("New card title");
    // From here every read waits for the test to let it through.
    const real = repo.loadBoard.bind(repo);
    const held: (() => void)[] = [];
    vi.spyOn(repo, "loadBoard").mockImplementation(async () => {
      await new Promise<void>((go) => held.push(go));
      return real();
    });
    await user.type(title, "Fresh{Enter}");
    await waitFor(() => expect(held).toHaveLength(1));
    act(() => repo.notify());
    await waitFor(() => expect(held).toHaveLength(2));
    // The first read lands after the second started, so it is dropped: the board is unchanged.
    await act(async () => held[0]!());
    expect(screen.getByTestId("card-detail")).toBeInTheDocument();
    expect(modals.current()?.closed).toBe(false);

    // The form reads again for itself, so both newer reads are let through.
    await waitFor(() => expect(held).toHaveLength(3));
    await act(async () => held[1]!());
    await act(async () => held[2]!());
    await screen.findByRole("dialog", { name: "Fresh" });
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("leaves a create form started later alone when an earlier create's read lands", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "detail" });
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Add card to Done"));
    const title = await screen.findByLabelText("New card title");
    const real = repo.loadBoard.bind(repo);
    const held: (() => void)[] = [];
    vi.spyOn(repo, "loadBoard").mockImplementation(async () => {
      await new Promise<void>((go) => held.push(go));
      return real();
    });
    await user.type(title, "Fresh{Enter}");
    await waitFor(() => expect(held).toHaveLength(1));

    // Leave before the read lands and start another card somewhere else.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
    await user.click(screen.getAllByLabelText(/^Add card to (?!Done)/)[0]!);
    const second = await screen.findByLabelText("New card title");
    await user.type(second, "half typed");

    await act(async () => held[0]!());
    expect(screen.getByLabelText("New card title")).toHaveValue("half typed");
  });

  it("says what it has to say in a notice, which the app draws above the dialog", async () => {
    const repo = makeRepo();
    const { user, detail } = await open(repo);
    await user.click(within(detail).getByLabelText("Mark done"));
    await expectNotice(repo, "Alpha — done!", "success");
  });

  it("closes the dialog when the board goes away", async () => {
    const { dialog } = await open();
    cleanup();
    expect(dialog.closed).toBe(true);
  });
});

describe("creating cards", () => {
  it("inline flow adds the card to the column and stays (no detail)", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo); // default addCardFlow: 'inline'
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Add card to Done"));
    await user.type(screen.getByLabelText("New card title"), "Fresh card{Enter}");
    const doneCol = screen
      .getAllByTestId("column")
      .find((c) => (c as HTMLElement).dataset["column"] === "done")!;
    expect(await within(doneCol).findByText("Fresh card")).toBeInTheDocument();
    // 'inline' is add-only: the detail must NOT open.
    expect(screen.queryByTestId("card-detail")).toBeNull();
  });

  it("inline-edit flow adds the card and opens its detail", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "inline-edit" });
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Add card to Done"));
    await user.type(screen.getByLabelText("New card title"), "Fresh card{Enter}");
    expect(await screen.findByRole("heading", { name: "Fresh card" })).toBeInTheDocument();
    const doneCol = screen
      .getAllByTestId("column")
      .find((c) => (c as HTMLElement).dataset["column"] === "done")!;
    expect(within(doneCol).getByText("Fresh card")).toBeInTheDocument();
  });

  it("detail flow opens a create form and creates the card on Create", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const created: Array<[string, string]> = [];
    const origCreate = repo.createCard.bind(repo);
    repo.createCard = async (title: string, status: string) => {
      created.push([title, status]);
      return origCreate(title, status);
    };
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "detail" });
    await screen.findByText("Alpha");
    // 'detail' flow: clicking "Add a card" shows the create form, NOT the inline composer.
    await user.click(screen.getByLabelText("Add card to Done"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByRole("heading", { name: /New card in Done/ })).toBeInTheDocument();
    const titleInput = within(detail).getByLabelText("New card title");
    const createBtn = within(detail).getByRole("button", { name: "Create" });
    expect(createBtn).toBeDisabled(); // disabled until non-empty
    await user.type(titleInput, "Made via detail");
    expect(createBtn).toBeEnabled();
    await user.click(createBtn);
    // createCard called with the column preset as status, then the created card's detail opens.
    expect(created).toContainEqual(["Made via detail", "done"]);
    expect(await screen.findByRole("heading", { name: "Made via detail" })).toBeInTheDocument();
    const doneCol = screen
      .getAllByTestId("column")
      .find((c) => (c as HTMLElement).dataset["column"] === "done")!;
    expect(within(doneCol).getByText("Made via detail")).toBeInTheDocument();
  });

  it("detail flow does not double-create on rapid submits", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const created: Array<[string, string]> = [];
    const origCreate = repo.createCard.bind(repo);
    // Defer resolution so both clicks land inside the in-flight window.
    let release: () => void = () => {};
    repo.createCard = async (title: string, status: string) => {
      created.push([title, status]);
      await new Promise<void>((r) => {
        release = r;
      });
      return origCreate(title, status);
    };
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "detail" });
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Add card to Done"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("New card title"), "Once");
    const createBtn = within(detail).getByRole("button", { name: "Create" });
    await user.click(createBtn);
    await user.click(createBtn); // second submit while the first is still in flight
    release();
    await screen.findByRole("heading", { name: "Once" });
    expect(created).toHaveLength(1);
  });
});

describe("inline card title edit (#12)", () => {
  // Enter inline edit via the right-click menu's "Rename" (single click opens the detail, so the
  // rename gesture lives in the context menu). Returns the live <input>.
  const startRename = async (
    user: ReturnType<typeof userEvent.setup>,
    scope: HTMLElement,
    cardName: string,
  ) => {
    const matches = within(scope).getAllByText(cardName);
    const card = matches[0]?.closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Rename/ }),
    );
    return within(scope).getByLabelText("Card title") as HTMLInputElement;
  };

  it("renames the card file (basename) via renameCard, link-aware, and the board label follows", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const input = await startRename(user, todoCol, "Alpha");
    expect(input.value).toBe("Alpha");
    await user.clear(input);
    await user.type(input, "Renamed Alpha{Enter}");
    // The file was renamed (basename is the source of truth for the board title).
    expect(await within(todoCol).findByText("Renamed Alpha")).toBeInTheDocument();
    expect(repo.files.has("Tasks/Renamed Alpha.md")).toBe(true);
    expect(repo.files.has("Tasks/Alpha.md")).toBe(false);
  });

  it("titles a slug-named card by its file name, and a rename renames the file (#137, #138)", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/01-fix-export.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Fix the export path\n\nDesc\n",
      },
    });
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    // No guessing from the shape of a file name: the note's heading is description, not a title.
    expect(within(todoCol).getByText("01-fix-export")).toBeInTheDocument();
    expect(within(todoCol).queryByText("Fix the export path")).not.toBeInTheDocument();
    const input = await startRename(user, todoCol, "01-fix-export");
    await user.clear(input);
    await user.type(input, "Fix the export path on Windows{Enter}");
    expect(await within(todoCol).findByText("Fix the export path on Windows")).toBeInTheDocument();
    // The file moved; the note's own text, its old heading included, did not change.
    expect(repo.files.has("Tasks/01-fix-export.md")).toBe(false);
    expect(repo.files.get("Tasks/Fix the export path on Windows.md")!.body).toBe(
      "\n# Fix the export path\n\nDesc\n",
    );
  });

  it("on a `card-title: heading` board, shows a card by its heading and writes a rename back to it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      { ...config, titleMode: "heading" },
      {
        "Tasks/01-fix-export.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Fix the export path\n\nDesc\n",
        },
      },
    );
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Fix the export path")).toBeInTheDocument();
    expect(within(todoCol).queryByText("01-fix-export")).not.toBeInTheDocument();
    const input = await startRename(user, todoCol, "Fix the export path");
    await user.clear(input);
    await user.type(input, "Fix the export path on Windows{Enter}");
    expect(await within(todoCol).findByText("Fix the export path on Windows")).toBeInTheDocument();
    // The heading changed; the file did not move.
    expect(repo.files.has("Tasks/01-fix-export.md")).toBe(true);
    expect(repo.files.get("Tasks/01-fix-export.md")!.body).toBe(
      "\n# Fix the export path on Windows\n\nDesc\n",
    );
  });

  it("the detail panel names a subcard by its title, as words, not by its file name", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Parent.md": {
        fm: { type: "task", status: "todo" },
        body: "\n## Subtasks\n- [ ] [[01-fix-export]]\n",
      },
      "Tasks/01-fix-export.md": {
        fm: {
          type: "task",
          status: "todo",
          title: "Fix the [export](https://example.com/export) path",
        },
        body: "",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Parent"));
    const detail = await screen.findByTestId("card-detail");
    // The row is a button that opens the subcard, so the title's own link is not drawn inside it.
    const link = within(detail).getByRole("button", { name: "Fix the export path" });
    expect(link).toHaveClass("folia-link");
    expect(link).toHaveTextContent(/^Fix the export path$/);
    expect(within(detail).queryByText("01-fix-export")).not.toBeInTheDocument();
  });

  it("a card's `title` wins, and a rename names the file after the new title and drops the key", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo", title: "Alpha from YAML" },
        body: "\n# Alpha heading\n",
      },
    });
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const input = await startRename(user, todoCol, "Alpha from YAML");
    await user.clear(input);
    await user.type(input, "Alpha renamed{Enter}");
    expect(await within(todoCol).findByText("Alpha renamed")).toBeInTheDocument();
    // The file name holds the new title exactly, so `title` has nothing left to say.
    expect(repo.files.has("Tasks/Alpha.md")).toBe(false);
    expect(repo.files.get("Tasks/Alpha renamed.md")!.fm).not.toHaveProperty("title");
    expect(repo.files.get("Tasks/Alpha renamed.md")!.body).toBe("\n# Alpha heading\n");
  });

  it("keeps subcard parentage after a rename by rewriting inbound wikilinks", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    // Beta is a subcard of Alpha (Alpha's ## Subtasks links [[Beta]]). Rename Beta.
    const input = await startRename(user, todoCol, "Beta");
    await user.clear(input);
    await user.type(input, "Beta Renamed{Enter}");
    // Beta still nests under Alpha (the parent's wikilink was rewritten), not surfaced top-level.
    const alphaTree = (await within(todoCol).findByText("Alpha")).closest(
      ".folia-card-tree",
    ) as HTMLElement;
    const group = alphaTree.querySelector(".folia-subcard-group") as HTMLElement;
    expect(within(group).getByText("Beta Renamed")).toBeInTheDocument();
    expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("[[Beta Renamed]]");
  });

  it("Escape cancels with no write; an empty/whitespace title is rejected", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    // Escape → revert, no rename.
    const input1 = await startRename(user, todoCol, "Alpha");
    await user.type(input1, "ignored{Escape}");
    expect(within(todoCol).getByText("Alpha")).toBeInTheDocument();
    expect(repo.files.has("Tasks/Alpha.md")).toBe(true);
    // Empty title → rejected (revert to old name), no rename.
    const input2 = await startRename(user, todoCol, "Alpha");
    await user.clear(input2);
    await user.type(input2, "{Enter}");
    expect(await within(todoCol).findByText("Alpha")).toBeInTheDocument();
    expect(repo.files.has("Tasks/Alpha.md")).toBe(true);
  });
});

describe("urgency cue (#3)", () => {
  it("marks overdue / today / soon cards with data-urgency and leaves others neutral", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Over.md": {
        fm: { type: "task", status: "todo", due: "2026-06-10" },
        body: "\n# Over\n",
      },
      "Tasks/Now.md": {
        fm: { type: "task", status: "todo", due: "2026-06-13" },
        body: "\n# Now\n",
      },
      "Tasks/Soon.md": {
        fm: { type: "task", status: "todo", due: "2026-06-15" },
        body: "\n# Soon\n",
      },
      "Tasks/Far.md": {
        fm: { type: "task", status: "todo", due: "2026-12-01" },
        body: "\n# Far\n",
      },
      "Tasks/Plain.md": { fm: { type: "task", status: "todo" }, body: "\n# Plain\n" },
      "Tasks/Finished.md": {
        fm: { type: "task", status: "done", due: "2026-06-10" },
        body: "\n# Finished\n",
      },
    });
    render_(repo); // today = 2026-06-13
    await screen.findByText("Over");
    const cardOf = (name: string) => screen.getByText(name).closest(".folia-card") as HTMLElement;
    expect(cardOf("Over").dataset["urgency"]).toBe("overdue");
    expect(cardOf("Now").dataset["urgency"]).toBe("today");
    expect(cardOf("Soon").dataset["urgency"]).toBe("soon");
    expect(cardOf("Far").dataset["urgency"]).toBeUndefined();
    expect(cardOf("Plain").dataset["urgency"]).toBeUndefined();
    // A done card carries no urgency cue (mirrors "no cue when done").
    expect(cardOf("Finished").dataset["urgency"]).toBeUndefined();
  });
});

describe("live reload", () => {
  it("reflects an external change after onChange fires", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    // externally move Gamma to done
    repo.files.get("Tasks/Gamma.md")!.fm.status = "done";
    repo.notify();
    await waitFor(() => {
      const doneCol = screen.getByText("Done").closest("section") as HTMLElement;
      expect(within(doneCol).getByText("Gamma")).toBeInTheDocument();
    });
  });
});

describe("next todos on cards", () => {
  // A dedicated card whose first checklist line is DONE, so the undone todos carry indices 1 and 2
  // (not 0 and 1) — proving the rendered data-todo-index is the SubItem.index, the D2 toggle handle.
  const nextTodosRepo = () =>
    new FakeRepo(config, {
      "Tasks/WithTodos.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# WithTodos\n\n## Subtasks\n- [x] done one\n- [ ] real one\n- [ ] real two\n",
      },
    });

  it("renders up to cardNextTodos rows with the SubItem index as data-todo-index", async () => {
    render_(nextTodosRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("WithTodos")).closest(".folia-card") as HTMLElement;
    const rows = card.querySelectorAll(".folia-card-next-todo");
    expect(rows).toHaveLength(2);
    const [row0, row1] = Array.from(rows);
    expect(row0).toHaveTextContent("real one");
    expect(row0?.getAttribute("data-todo-index")).toBe("1");
    expect(row1).toHaveTextContent("real two");
    expect(row1?.getAttribute("data-todo-index")).toBe("2");
  });

  it("renders no next-todo rows when cardNextTodos is 0", async () => {
    render_(nextTodosRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 0 });
    const card = (await screen.findByText("WithTodos")).closest(".folia-card") as HTMLElement;
    expect(card.querySelectorAll(".folia-card-next-todo")).toHaveLength(0);
  });

  it("caps the rendered rows at cardNextTodos even with more undone todos", async () => {
    // 3 undone todos with cardNextTodos:2 exercises the render-time slice(0, N) — a regression that
    // dropped the slice would render all 3.
    const repo = new FakeRepo(config, {
      "Tasks/ThreeTodos.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# ThreeTodos\n\n## Subtasks\n- [ ] a\n- [ ] b\n- [ ] c\n",
      },
    });
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("ThreeTodos")).closest(".folia-card") as HTMLElement;
    const rows = card.querySelectorAll(".folia-card-next-todo");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("a");
    expect(rows[1]).toHaveTextContent("b");
  });
});

describe("collapse/expand subitems", () => {
  const nextTodosRepo = () =>
    new FakeRepo(config, {
      "Tasks/WithTodos.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# WithTodos\n\n## Subtasks\n- [x] done one\n- [ ] real one\n- [ ] real two\n",
      },
    });

  it("shows no toggle on a card with no subitems", async () => {
    render_(makeRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const gamma = (await screen.findByText("Gamma")).closest(".folia-card") as HTMLElement;
    expect(gamma.querySelector(".folia-card-subitems-toggle")).toBeNull();
  });

  it("one toggle hides both the inline-todos preview and the subcard group, with a count summary", async () => {
    const user = userEvent.setup();
    renderStateful(makeRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const alphaTree = (await screen.findByText("Alpha")).closest(".folia-card-tree") as HTMLElement;
    const alpha = within(alphaTree).getByText("Alpha").closest(".folia-card") as HTMLElement;

    // Expanded by default (board-wide default is "expanded"): both forms of subitem show.
    expect(within(alpha).getByText("first todo")).toBeInTheDocument();
    expect(alphaTree.querySelector(".folia-subcard-group")).not.toBeNull();
    const toggle = within(alpha).getByRole("button", { name: 'Hide subitems for "Alpha"' });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // Icon() must merge a caller className onto its own base class, not replace it — this toggle
    // is the first caller to pass one, and losing `folia-icon` would silently drop the icon's
    // sizing/alignment rules along with the chevron-rotation state class.
    expect(toggle.querySelector(".lucide-chevron-down")?.parentElement).toHaveClass("folia-icon");

    await user.click(toggle);

    // Alpha has 3 checklist lines total (2 todos + 1 subcard link), 1 already done.
    const collapsedToggle = within(alpha).getByRole("button", {
      name: 'Show 3 subitems, 1 done, for "Alpha"',
    });
    expect(collapsedToggle).toBeInTheDocument();
    expect(collapsedToggle.querySelector(".lucide-chevron-down")?.parentElement).toHaveClass(
      "folia-icon",
      "folia-is-collapsed",
    );
    expect(within(alpha).queryByText("first todo")).toBeNull();
    expect(alphaTree.querySelector(".folia-subcard-group")).toBeNull();

    await user.click(
      within(alpha).getByRole("button", { name: 'Show 3 subitems, 1 done, for "Alpha"' }),
    );
    expect(within(alpha).getByText("first todo")).toBeInTheDocument();
    expect(alphaTree.querySelector(".folia-subcard-group")).not.toBeNull();
  });

  it("hides a card's own inline-todos preview when collapsed even with no subcards", async () => {
    const user = userEvent.setup();
    renderStateful(nextTodosRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("WithTodos")).closest(".folia-card") as HTMLElement;
    expect(card.querySelectorAll(".folia-card-next-todo")).toHaveLength(2);

    await user.click(within(card).getByRole("button", { name: 'Hide subitems for "WithTodos"' }));
    expect(card.querySelectorAll(".folia-card-next-todo")).toHaveLength(0);
  });

  it("starts collapsed board-wide when subitemsDefault is 'collapsed'", async () => {
    render_(nextTodosRepo(), {
      ...DEFAULT_SETTINGS,
      cardNextTodos: 2,
      subitemsDefault: "collapsed",
    });
    const card = (await screen.findByText("WithTodos")).closest(".folia-card") as HTMLElement;
    expect(card.querySelectorAll(".folia-card-next-todo")).toHaveLength(0);
    expect(
      within(card).getByRole("button", { name: 'Show 3 subitems, 1 done, for "WithTodos"' }),
    ).toBeInTheDocument();
  });

  it("column menu's collapse-all/expand-all applies to every card in that column, recursively", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[Mid]]\n",
      },
      "Tasks/Mid.md": {
        fm: { type: "task" },
        body: "\n# Mid\n\n## Subtasks\n- [ ] [[Leaf]]\n",
      },
      "Tasks/Leaf.md": { fm: { type: "task" }, body: "\n# Leaf\n" },
    });
    const settingsBox = { current: DEFAULT_SETTINGS };
    renderStateful(repo, DEFAULT_SETTINGS, settingsBox);
    await screen.findByText("Root");
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    // Everything is nested and visible up front.
    expect(within(todoCol).getByText("Mid")).toBeInTheDocument();
    expect(within(todoCol).getByText("Leaf")).toBeInTheDocument();

    await user.click(within(todoCol).getByRole("button", { name: /Column options/ }));
    await user.click(screen.getByRole("menuitem", { name: "Collapse all subitems" }));

    expect(within(todoCol).queryByText("Mid")).toBeNull();
    expect(within(todoCol).queryByText("Leaf")).toBeNull();
    // Leaf has no children of its own — collapse-all writes an override only for cards whose
    // own toggle actually does something, so Leaf never gets a wasted `data.json` entry.
    expect(Object.keys(settingsBox.current.collapsedCards).sort()).toEqual([
      "Tasks/Mid.md",
      "Tasks/Root.md",
    ]);

    await user.click(within(todoCol).getByRole("button", { name: /Column options/ }));
    await user.click(screen.getByRole("menuitem", { name: "Expand all subitems" }));

    // Expand-all reaches the grandchild too, not just Root's direct child.
    expect(within(todoCol).getByText("Mid")).toBeInTheDocument();
    expect(within(todoCol).getByText("Leaf")).toBeInTheDocument();
  });

  it("column menu's collapse-all reaches a card that arrived while the menu was open", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[Leaf]]\n",
      },
      "Tasks/Leaf.md": { fm: { type: "task" }, body: "\n# Leaf\n" },
    });
    const settingsBox = { current: DEFAULT_SETTINGS };
    renderStateful(repo, DEFAULT_SETTINGS, settingsBox);
    await screen.findByText("Root");
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    await user.click(within(todoCol).getByRole("button", { name: /Column options/ }));
    const row = screen.getByRole("menuitem", { name: "Collapse all subitems" });

    repo.files.set("Tasks/Late.md", {
      basename: "Late",
      fm: { type: "task", status: "todo" },
      body: "\n# Late\n\n## Subtasks\n- [ ] [[Tail]]\n",
    });
    repo.files.set("Tasks/Tail.md", { basename: "Tail", fm: { type: "task" }, body: "\n# Tail\n" });
    act(() => repo.notify());
    await within(todoCol).findByText("Tail");
    await user.click(row);

    expect(Object.keys(settingsBox.current.collapsedCards).sort()).toEqual([
      "Tasks/Late.md",
      "Tasks/Root.md",
    ]);
  });

  it("column menu's collapse-all also reaches a card whose only subitem is an inline-todos preview", async () => {
    const user = userEvent.setup();
    renderStateful(nextTodosRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    expect(todoCol.querySelectorAll(".folia-card-next-todo")).toHaveLength(2);

    await user.click(within(todoCol).getByRole("button", { name: /Column options/ }));
    await user.click(screen.getByRole("menuitem", { name: "Collapse all subitems" }));

    expect(todoCol.querySelectorAll(".folia-card-next-todo")).toHaveLength(0);
  });

  it("a file-name rename carries the card's collapsed override to its new path", async () => {
    const user = userEvent.setup();
    renderStateful(makeRepo(), { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;

    await user.click(within(todoCol).getByRole("button", { name: 'Hide subitems for "Alpha"' }));
    expect(
      within(todoCol).getByRole("button", { name: 'Show 3 subitems, 1 done, for "Alpha"' }),
    ).toBeInTheDocument();

    const alphaTitle = within(todoCol).getByText("Alpha").closest(".folia-card-title")!;
    fireEvent.contextMenu(alphaTitle);
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Rename/ }),
    );
    const input = within(todoCol).getByLabelText("Card title") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, "Renamed Alpha{Enter}");

    // The collapsed override followed the card to its new path — it does not silently reset to
    // the board's expanded default just because the file moved.
    const renamed = await within(todoCol).findByText("Renamed Alpha");
    expect(
      within(renamed.closest(".folia-card") as HTMLElement).getByRole("button", {
        name: 'Show 3 subitems, 1 done, for "Renamed Alpha"',
      }),
    ).toBeInTheDocument();
  });

  it("deleting a card prunes its collapsed override, so a later card at the same path isn't handed it", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    renderStateful(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    let todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    await user.click(within(todoCol).getByRole("button", { name: 'Hide subitems for "Alpha"' }));

    const alpha = within(todoCol).getByText("Alpha").closest(".folia-card") as HTMLElement;
    await user.click(within(alpha).getByRole("button", { name: /Delete "Alpha"/ }));
    await waitFor(() => expect(repo.files.has("Tasks/Alpha.md")).toBe(false));

    // Recreate a card at the exact same path and confirm it starts at the board default
    // (expanded), not silently collapsed by Alpha's stale override.
    repo.files.set("Tasks/Alpha.md", {
      basename: "Alpha",
      fm: { type: "task", status: "todo" },
      body: "\n# Alpha\n\n## Subtasks\n- [ ] new todo\n- [ ] [[Beta]]\n",
    });
    repo.notify();
    todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const newAlpha = await within(todoCol).findByText("new todo");
    expect(newAlpha).toBeInTheDocument();
    const newAlphaCard = newAlpha.closest(".folia-card") as HTMLElement;
    expect(
      within(newAlphaCard).getByRole("button", { name: 'Hide subitems for "Alpha"' }),
    ).toBeInTheDocument();
  });
});

describe("board pan-scroll", () => {
  // jsdom has no layout, so board.scrollLeft always reads back 0 — we can only assert the
  // folia-is-pan-scrolling class lifecycle here. The click-hijack suppression and actual scroll offset
  // need the live test-vault verification (compat-clicks / pointer capture aren't simulated in jsdom).

  it("toggles folia-is-pan-scrolling on a shift pan and clears it on pointerup", async () => {
    render_(makeRepo());
    await screen.findByText("Alpha");
    const board = document.querySelector(".folia-board") as HTMLElement;
    dispatchPointer(board, "pointerdown", { shiftKey: true, button: 0, clientX: 100 });
    expect(board).toHaveClass("folia-is-pan-scrolling");
    dispatchPointer(board, "pointermove", { clientX: 60 });
    dispatchPointer(board, "pointerup", { clientX: 60 });
    expect(board).not.toHaveClass("folia-is-pan-scrolling");
  });

  it("defaults to shift-pan mode and ignores a plain left-press (cards stay clickable)", async () => {
    render_(makeRepo()); // DEFAULT_SETTINGS.boardPan === "shift"
    await screen.findByText("Alpha");
    const board = document.querySelector(".folia-board") as HTMLElement;
    expect(board).toHaveAttribute("data-pan", "shift");
    // A plain left-press must NOT pan in shift mode — it's reserved for card drag / clicks.
    dispatchPointer(board, "pointerdown", { button: 0, clientX: 100 });
    expect(board).not.toHaveClass("folia-is-pan-scrolling");
    dispatchPointer(board, "pointerup", { clientX: 100 });
  });

  it("middle-button pans regardless of mode, from a card and from a control alike", async () => {
    render_(makeRepo());
    const card = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    const board = document.querySelector(".folia-board") as HTMLElement;
    // Nothing on the board is exempt from a middle-button drag: what separates a drag from a click
    // is the movement, and the click suppression below reads that, not where the press landed.
    for (const from of [board, card, within(card).getByLabelText('Open note for "Alpha"')]) {
      dispatchPointer(from, "pointerdown", { button: 1, clientX: 100 });
      expect(board).toHaveClass("folia-is-pan-scrolling");
      dispatchPointer(from, "pointerup", { clientX: 100 });
      expect(board).not.toHaveClass("folia-is-pan-scrolling");
    }
  });

  it("empty mode pans a plain left-press on bare background but not over a column/card", async () => {
    render_(makeRepo(), { ...DEFAULT_SETTINGS, boardPan: "empty" });
    await screen.findByText("Alpha");
    const board = document.querySelector(".folia-board") as HTMLElement;
    expect(board).toHaveAttribute("data-pan", "empty");

    // Plain left-press on the bare board background → pans.
    dispatchPointer(board, "pointerdown", { button: 0, clientX: 100 });
    expect(board).toHaveClass("folia-is-pan-scrolling");
    dispatchPointer(board, "pointerup", { clientX: 100 });
    expect(board).not.toHaveClass("folia-is-pan-scrolling");

    // Plain left-press whose target sits inside a column (a card) must NOT pan — that gesture belongs
    // to the card (drag/click). The handler reads the real event target, so dispatch from the card.
    const card = screen.getByText("Alpha").closest(".folia-card") as HTMLElement;
    dispatchPointer(card, "pointerdown", { button: 0, clientX: 100 });
    expect(board).not.toHaveClass("folia-is-pan-scrolling");
    dispatchPointer(card, "pointerup", { clientX: 100 });
  });
});

describe("drag overlay portal", () => {
  // The lifted ghost (DragOverlay) is `position: fixed`, so it must resolve against the viewport. In
  // Obsidian a `.workspace-leaf` ancestor of our React root carries a CSS transform (tab/slide
  // animations) which would become the overlay's containing block and offset the ghost ~one column
  // off the cursor while the drop placeholder stays put. The fix portals the overlay OUT of the
  // `.folia-root` subtree into the board's `ownerDocument.body`, escaping any transformed ancestor.
  // jsdom has no PointerEvent, but the keyboard sensor (Space to pick up) drives a real drag here.
  it("renders the lifted card ghost into the document body, outside the .folia-root subtree", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }"); // Space → pick up the focused card

    const overlay = document.querySelector(".folia-card-overlay") as HTMLElement;
    expect(overlay).not.toBeNull(); // the ghost mounted during the active drag

    const root = document.querySelector(".folia-root") as HTMLElement;
    // The bug: the overlay nests inside `.folia-root` (→ under Obsidian's transformed leaf). The fix
    // hoists it clear of that subtree so `fixed` is viewport-relative again.
    expect(root.contains(overlay)).toBe(false);
    // It lands in the board element's OWN document body (dnd-kit wraps the content in one positioned
    // div, so the body is the wrapper's parent). ownerDocument keeps this correct in a pop-out window.
    expect(overlay.ownerDocument.body.contains(overlay)).toBe(true);
    expect(overlay.parentElement?.parentElement).toBe(overlay.ownerDocument.body);

    await user.keyboard("{Escape}"); // drop the drag so the test leaves no active overlay
  });

  it("draws the ghost's chips as the tile draws them, so a long one is cut short there too", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.files.get("Tasks/Alpha.md")!.fm["assignee"] = "Maximiliana Wolfeschlegelsteinhausen";
    render_(repo);
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    const chipsOf = (el: Element) =>
      [...el.querySelectorAll(".folia-chip")].map((chip) => chip.innerHTML);
    const tileChips = chipsOf(main.closest(".folia-card")!);
    main.focus();
    await user.keyboard("{ }");

    const overlay = document.querySelector(".folia-card-overlay") as HTMLElement;
    expect(tileChips).toContainEqual(expect.stringContaining("Maximiliana"));
    expect(chipsOf(overlay)).toEqual(tileChips);

    await user.keyboard("{Escape}");
  });
});

describe("reduced-motion drag", () => {
  // The theme's reduced-motion media query cannot reach dnd-kit: it writes its motion as inline
  // styles and Web Animations. jsdom has no layout, so the drop tween (which needs real rects) is
  // covered live; the keyboard drag's overlay tween between arrow steps is observable here.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const liftedOverlayTransition = async (reduce: boolean) => {
    vi.spyOn(window, "matchMedia").mockImplementation((media: string) =>
      Object.assign(new EventTarget(), {
        media,
        matches: reduce && media === "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
      }),
    );
    const user = userEvent.setup();
    render_(makeRepo());
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }");
    // dnd-kit puts the overlay's transition on the positioned wrapper around our ghost.
    const wrapper = document.querySelector(".folia-card-overlay")?.parentElement as HTMLElement;
    const transition = wrapper.style.transition;
    await user.keyboard("{Escape}");
    return transition;
  };

  it("tweens a keyboard-lifted card between steps when no preference is set", async () => {
    expect(await liftedOverlayTransition(false)).toContain("250ms");
  });

  it("moves a keyboard-lifted card without a tween under reduced motion", async () => {
    expect(await liftedOverlayTransition(true)).toBe("none");
  });
});

describe("pop-out window ownership", () => {
  // `activeDocument` is Obsidian's handle on "the document of whichever window has focus". A board
  // can sit in one window while another has focus, so every surface it portals out of the React
  // tree — and every listener it hangs off a document — has to resolve the board's OWN document.
  // Standing in for that other, focused window: a second document `activeDocument` points at while
  // the board stays in the first. On the bug the surfaces follow it there and vanish from the board.
  const inOtherFocusedWindow = async (fn: (decoy: Document) => Promise<void>) => {
    const decoy = document.implementation.createHTMLDocument("another Obsidian window");
    const real = activeDocument;
    activeDocument = decoy;
    try {
      await fn(decoy);
    } finally {
      activeDocument = real;
    }
  };

  // The menu takes its document from the element or event it is anchored to, never from
  // `activeDocument`, so what the board owes it is an anchor inside the board's own document.
  it("anchors the column menu under its own button, and hands the editor to the host", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");

    await inOtherFocusedWindow(async (decoy) => {
      const user = userEvent.setup();
      const button = screen.getByRole("button", { name: "Column options for Todo" });
      await user.click(button);
      expect(repo.menus.at(-1)?.at).toEqual({ below: button });

      await user.click(
        within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Edit column/ }),
      );
      expect(repo.columnEditor?.column.id).toBe("todo");
      expect(decoy.body.childElementCount).toBe(0);
    });
  });

  it("anchors a card's context menu at the click, in the board's own document", async () => {
    const repo = makeRepo();
    render_(repo);
    const card = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;

    await inOtherFocusedWindow(async (decoy) => {
      fireEvent.contextMenu(card, { clientX: 20, clientY: 20 });
      const at = repo.menus.at(-1)?.at;
      expect(at && "event" in at && (at.event.target as Node).ownerDocument).toBe(document);
      expect(decoy.body.childElementCount).toBe(0);
    });
  });
});

describe("card context menu", () => {
  // Two ordered top-level cards in Todo so Move up/down has room; Alpha keeps its next-todos.
  const ctxRepo = () =>
    new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo", order: 1, priority: "low" },
        body: "\n# First\n\n## Subtasks\n- [x] done one\n- [ ] real one\n- [ ] real two\n",
      },
      "Tasks/Second.md": {
        fm: { type: "task", status: "todo", order: 2, priority: "urgent" },
        body: "\n# Second\n",
      },
    });

  const openCardMenu = async (cardName: string, repo = ctxRepo()) => {
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText(cardName)).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    return { repo, menu: await screen.findByRole("menu") };
  };

  describe("from the keyboard", () => {
    const focusCard = async (cardName: string, repo = ctxRepo()) => {
      render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
      const tile = (await screen.findByText(cardName)).closest(".folia-card") as HTMLElement;
      const main = tile.querySelector<HTMLElement>(".folia-card-open")!;
      main.focus();
      return { repo, main };
    };

    it.each([
      ["the Menu key", { key: "ContextMenu" }],
      ["Shift+F10", { key: "F10", shiftKey: true }],
    ])("opens the focused card's menu with %s, under the card", async (_, keys) => {
      const { repo, main } = await focusCard("First");
      fireEvent.keyDown(main, keys);

      expect(repo.menus.at(-1)?.at).toEqual({ below: main });
      expect(
        within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Open details" }),
      ).toBeInTheDocument();
    });

    it("opens nothing while the card is lifted for a keyboard drag", async () => {
      const user = userEvent.setup();
      const { repo, main } = await focusCard("First");
      await user.keyboard("{ }");
      expect(document.querySelector(".folia-card-overlay")).not.toBeNull();

      await user.keyboard("{Shift>}{F10}{/Shift}");
      // Windows follows the Menu key with its own contextmenu on keyup, at the still-focused card.
      fireEvent.contextMenu(main, { clientX: 0, clientY: 0 });
      expect(repo.menus).toEqual([]);
      await user.keyboard("{Escape}");
    });

    it.each([
      ["F10 without Shift", { key: "F10" }],
      ["Ctrl+Shift+F10", { key: "F10", shiftKey: true, ctrlKey: true }],
    ])("leaves %s alone", async (_, keys) => {
      const { repo, main } = await focusCard("First");
      fireEvent.keyDown(main, keys);
      expect(repo.menus).toEqual([]);
    });

    it("keeps the menu under the card when the platform follows the key with its own contextmenu", async () => {
      const { repo, main } = await focusCard("First");
      fireEvent.keyDown(main, { key: "ContextMenu" });
      // Windows: the contextmenu comes on keyup, at a point on the focused card.
      fireEvent.keyUp(main, { key: "ContextMenu" });
      fireEvent.contextMenu(main, { clientX: 60, clientY: 170 });
      expect(repo.menus.map((m) => m.at)).toEqual([{ below: main }]);

      // Once that has passed, a right-click is a right-click again.
      await new Promise((r) => setTimeout(r));
      fireEvent.contextMenu(main, { clientX: 60, clientY: 170 });
      expect(repo.menus).toHaveLength(2);
      expect("event" in repo.menus[1]!.at).toBe(true);
    });

    it("takes a right-click after the menu key whose keyup never reached the card", async () => {
      const { repo, main } = await focusCard("First");
      fireEvent.keyDown(main, { key: "ContextMenu" });
      fireEvent.pointerDown(main, { button: 2 });
      fireEvent.contextMenu(main, { clientX: 60, clientY: 170 });
      expect(repo.menus).toHaveLength(2);
    });

    it("opens a placed todo's own menu", async () => {
      const repo = new FakeRepo(config, {
        "Tasks/First.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# First\n\n## Subtasks\n- [ ] placed [status:: doing]\n",
        },
      });
      const { main } = await focusCard("placed", repo);
      fireEvent.keyDown(main, { key: "ContextMenu" });
      const menu = await screen.findByRole("menu");
      expect(within(menu).getByRole("menuitem", { name: "Remove subtask" })).toBeInTheDocument();
    });
  });

  it("anchors a contextmenu that reports no position to the card", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const tile = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    const main = tile.querySelector<HTMLElement>(".folia-card-open")!;
    fireEvent.contextMenu(main, { clientX: 0, clientY: 0 });
    expect(repo.menus.at(-1)?.at).toEqual({ below: main });
  });

  it("opens a right-click's menu at the pointer", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const tile = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(tile.querySelector(".folia-card-title")!, { clientX: 300, clientY: 200 });
    const at = repo.menus.at(-1)?.at;
    expect(at && "event" in at && [at.event.clientX, at.event.clientY]).toEqual([300, 200]);
  });

  it("carries the click's modifiers to the repository from every Open-note affordance", async () => {
    // The board cannot read a modifier itself (which key is "Mod" is the platform's business, and
    // that lives behind the port), so what it owes is the click. These assertions are about the
    // event arriving intact — where each one sends the note is the adapter's test.
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);

    const card = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    await user.keyboard("{Control>}");
    await user.click(within(card).getByLabelText('Open note for "Alpha"'));
    await user.keyboard("{/Control}");
    expect(repo.opened).toEqual(["Tasks/Alpha.md"]);
    expect(repo.openedWith[0]).toMatchObject({ ctrlKey: true });

    // The whole middle-click gesture, not a bare auxclick: the board pans on a middle-button drag,
    // and a press that never reaches the pan listener would let this pass with the pan still armed.
    // The whole gesture, not a bare auxclick: the board arms a pan on any middle press, so a
    // middle click reaches this button only because the press never became a drag.
    const openNote = within(card).getByLabelText('Open note for "Alpha"');
    middleClick(openNote);
    expect(repo.openedWith[1]).toMatchObject({ button: 1 });
    // ...and it must not also select the card, the way a plain click on the face would.
    expect(screen.queryByTestId("card-detail")).not.toBeInTheDocument();

    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    const menu = await screen.findByRole("menu");
    await user.keyboard("{Control>}");
    await user.click(within(menu).getByRole("menuitem", { name: /Open note/ }));
    await user.keyboard("{/Control}");
    expect(repo.openedWith[2]).toMatchObject({ ctrlKey: true });

    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.keyboard("{Control>}");
    await user.click(within(detail).getByLabelText("Open note"));
    await user.keyboard("{/Control}");
    expect(repo.openedWith[3]).toMatchObject({ ctrlKey: true });
  });

  it("pans instead of opening when the middle button was dragged, not clicked", async () => {
    const repo = makeRepo();
    render_(repo);
    const card = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    const openNote = within(card).getByLabelText('Open note for "Alpha"');
    const board = document.querySelector(".folia-board") as HTMLElement;

    dispatchPointer(openNote, "pointerdown", { button: 1, clientX: 300 });
    expect(board).toHaveClass("folia-is-pan-scrolling");
    dispatchPointer(board, "pointermove", { clientX: 200 });
    dispatchPointer(board, "pointerup", { clientX: 200 });
    fireEvent(openNote, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));

    expect(board).not.toHaveClass("folia-is-pan-scrolling");
    expect(repo.opened).toEqual([]);
  });

  it("opens on an unmodified click exactly as it always did", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    const card = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;

    await user.click(within(card).getByLabelText('Open note for "Alpha"'));

    expect(repo.opened).toEqual(["Tasks/Alpha.md"]);
    expect(repo.openedWith[0]).toMatchObject({ ctrlKey: false, metaKey: false, button: 0 });
  });

  it.each([
    [true, false],
    [false, true],
  ])(
    "asks before the menu's Delete card trashes the note (confirmed: %s)",
    async (confirmed, kept) => {
      const repo = ctxRepo();
      repo.answerDelete = () => confirmed;
      const settings = { current: DEFAULT_SETTINGS };
      renderStateful(
        repo,
        { ...DEFAULT_SETTINGS, collapsedCards: { "Tasks/First.md": true } },
        settings,
      );
      const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
      fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
      const menu = await screen.findByRole("menu");

      await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Delete card/ }));

      await waitFor(() => expect(repo.deletePrompts).toEqual(["Tasks/First.md"]));
      await waitFor(() => expect(repo.files.has("Tasks/First.md")).toBe(kept));
      // A cancelled delete leaves the card everything it had, its per-card state included.
      await waitFor(() => expect(screen.queryByText("First") !== null).toBe(kept));
      expect(settings.current.collapsedCards["Tasks/First.md"]).toBe(kept ? true : undefined);
    },
  );

  it("opens a card menu with the expected items on right-click", async () => {
    const { menu } = await openCardMenu("First");
    expect(within(menu).getByRole("menuitem", { name: /Open details/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Rename/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Mark done/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Open note/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Move up/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Move down/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Add subcard/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Delete card/ })).toBeInTheDocument();
    // Priority rows, the current value checked.
    expect(within(menu).getByText("Priority")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "low" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("disables Move up at the top of the column and Move down at the bottom", async () => {
    const { menu } = await openCardMenu("First"); // First is at the top
    expect(within(menu).getByRole("menuitem", { name: /Move up/ })).toBeDisabled();
    expect(within(menu).getByRole("menuitem", { name: /Move down/ })).toBeEnabled();
  });

  it("Move down reorders the card within its column", async () => {
    const { repo, menu } = await openCardMenu("First");
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitem", { name: /Move down/ }));
    // First now sorts after Second: its order is bumped past Second's (order 2).
    await waitFor(() =>
      expect(Number(repo.files.get("Tasks/First.md")!.fm.order)).toBeGreaterThan(2),
    );
  });

  it("Change priority sets the chosen priority via the repo", async () => {
    const { repo, menu } = await openCardMenu("First");
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitemradio", { name: "urgent" }));
    await waitFor(() => expect(repo.files.get("Tasks/First.md")!.fm.priority).toBe("urgent"));
  });

  it("offers the board's own priority values, not a predefined scale", async () => {
    const { menu } = await openCardMenu("First");
    // The two values the board's cards actually use, strongest first — and nothing the plugin
    // invented: `high`/`medium` are not on this board, so they are not suggested.
    expect(
      within(menu)
        .getAllByRole("menuitemradio")
        .map((b) => b.textContent),
    ).toEqual(["urgent", "low", "No priority"]);
  });

  it("marks the current priority selected even when the note spells it differently", async () => {
    const repo = new FakeRepo(
      { ...config, priorities: ["LOW"] },
      {
        "Tasks/First.md": {
          fm: { type: "task", status: "todo", order: 1, priority: "low" },
          body: "\n# First\n",
        },
      },
    );
    const { menu } = await openCardMenu("First", repo);
    // The board remembers `LOW`; the card carries `low`. One priority, so one checked option.
    expect(within(menu).getByRole("menuitemradio", { name: "LOW" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("draws a board's own priority scale as a ranked ramp, not as grey badges", async () => {
    const repo = new FakeRepo(
      { ...config, priorities: ["blocker", "middling", "whenever"] },
      {
        "Tasks/First.md": {
          fm: { type: "task", status: "todo", order: 1, priority: "blocker" },
          body: "\n# First\n",
        },
        "Tasks/Second.md": {
          fm: { type: "task", status: "todo", order: 2, priority: "middling" },
          body: "\n# Second\n",
        },
        "Tasks/Third.md": {
          fm: { type: "task", status: "todo", order: 3, priority: "whenever" },
          body: "\n# Third\n",
        },
        // A value only this card carries: the note never listed it, so it gets no ramp position.
        "Tasks/Fourth.md": {
          fm: { type: "task", status: "todo", order: 4, priority: "invented" },
          body: "\n# Fourth\n",
        },
      },
    );
    render_(repo);
    const tone = async (name: string) => {
      const card = (await screen.findByText(name)).closest(".folia-card") as HTMLElement;
      return {
        strip: card.getAttribute("data-prio"),
        chip: within(card).getByLabelText(/^Priority /).className,
      };
    };
    expect(await tone("First")).toEqual({
      strip: "prio-1",
      chip: "folia-chip folia-chip-prio-1",
    });
    expect(await tone("Second")).toEqual({
      strip: "prio-2",
      chip: "folia-chip folia-chip-prio-2",
    });
    expect(await tone("Third")).toEqual({
      strip: "prio-4",
      chip: "folia-chip folia-chip-prio-4",
    });
    expect(await tone("Fourth")).toEqual({
      strip: "muted",
      chip: "folia-chip folia-chip-muted",
    });
  });

  it("treats a whitespace-only priority as no priority at all", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo", order: 1, priority: "   " },
        body: "\n# First\n",
      },
    });
    const { menu } = await openCardMenu("First", repo);
    expect(within(menu).getByRole("menuitemradio", { name: "No priority" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("keeps a card's own `priority: none` apart from the choice that removes the priority", async () => {
    // "none" is a value like any other word here: offered, checked, and not to be confused with the
    // removal choice beside it, which is why that one is not called "None".
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo", order: 1, priority: "none" },
        body: "\n# First\n",
      },
    });
    const { menu } = await openCardMenu("First", repo);
    expect(within(menu).getByRole("menuitemradio", { name: "none" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(menu).getByRole("menuitemradio", { name: "No priority" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("remembers a chosen priority in the board note so it outlives its last card", async () => {
    const { repo, menu } = await openCardMenu("First");
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitemradio", { name: "urgent" }));
    // Only the chosen value is written. `low`, which so far only a card carries, keeps being
    // offered as a suggestion but is not ranked into the note by an edit that was not about it.
    await waitFor(() => expect(repo.config.priorities).toEqual(["urgent"]));
  });

  it("Add subcard opens the card detail with its subcard input focused and adds the subcard", async () => {
    const { repo, menu } = await openCardMenu("First");
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitem", { name: /Add subcard/ }));
    const detail = await screen.findByTestId("card-detail");
    const subcardInput = within(detail).getByLabelText("Add a subcard") as HTMLInputElement;
    await waitFor(() => expect(subcardInput).toHaveFocus());
    await user.type(subcardInput, "Child task{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/First.md")!.body).toContain("[[Child task]]"));
  });

  it("clearing priority from the menu removes the key instead of writing an empty value", async () => {
    const { repo, menu } = await openCardMenu("First");
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitemradio", { name: "No priority" }));
    await waitFor(() => expect("priority" in repo.files.get("Tasks/First.md")!.fm).toBe(false));
  });

  it("hides Mark done for a card already in the done column", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Finished.md": { fm: { type: "task", status: "done" }, body: "\n# Finished\n" },
    });
    render_(repo);
    const card = (await screen.findByText("Finished")).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /Mark done/ })).toBeNull();
  });

  it("opens a todo-scoped menu on a next-todo row and toggles by its data-todo-index", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    const todoRow = card.querySelector('.folia-card-next-todo[data-todo-index="1"]') as HTMLElement;
    fireEvent.contextMenu(todoRow);
    const menu = await screen.findByRole("menu");
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitem", { name: /Mark done/ }));
    // Index 1 is the first undone todo ("real one"); toggling it checks that line.
    await waitFor(() => expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[x\] real one/));
  });

  it("sends a plain todo to a column of its own from the todo menu, then brings it back", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    const todoRow = card.querySelector('.folia-card-next-todo[data-todo-index="1"]') as HTMLElement;
    fireEvent.contextMenu(todoRow);
    const user = userEvent.setup();
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitemradio", { name: "Doing" }));
    await waitFor(() =>
      expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[ \] real one \[status:: doing\]/),
    );
    // It is now a tile in Doing, right-clickable back to living with its card.
    const doing = screen.getByText("Doing").closest("section") as HTMLElement;
    const tile = await within(doing).findByText("real one");
    fireEvent.contextMenu(tile);
    const tileMenu = await screen.findByRole("menu");
    await user.click(within(tileMenu).getByRole("menuitemradio", { name: "With its card" }));
    await waitFor(() =>
      expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[ \] real one\n/),
    );
  });

  it("keeps a placed todo's claim in step when its box is ticked from the menu", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] real one [status:: doing]\n",
      },
    });
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    await screen.findByText("First", { selector: ".folia-card-title" });
    const doing = document.querySelector('[data-column="doing"]') as HTMLElement;
    fireEvent.contextMenu(within(doing).getByText("real one"));
    const menu = await screen.findByRole("menu");
    // The menu shows what the LINE says, not where the tile happens to render.
    expect(within(menu).getByRole("menuitemradio", { name: "Doing" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Mark done/ }));
    // Ticking the box moves the claim with it — the tile never lands in a column its line denies.
    await waitFor(() =>
      expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[x\] real one \[status:: done\]/),
    );
  });

  // Where the claim belongs after a tick is worked out from the note as the write lands, so a claim
  // changed under the drawn board does not send the line to a column decided before that change.
  it("ticks a line whose claim was changed under the board, against what the note says now", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] real one [status:: doing]\n",
      },
    });
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    await screen.findByText("First", { selector: ".folia-card-title" });
    const doing = document.querySelector('[data-column="doing"]') as HTMLElement;
    // Sent back to living with its card in another pane, while this board sat there drawn.
    repo.files.get("Tasks/First.md")!.body = "\n# First\n\n## Subtasks\n- [ ] real one\n";

    fireEvent.contextMenu(within(doing).getByText("real one"));
    const menu = await screen.findByRole("menu");
    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Mark done/ }));

    // The box is written; the line is not handed a column nobody put it in.
    await waitFor(() =>
      expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[x\] real one\n/),
    );
    expect(repo.files.get("Tasks/First.md")!.body).not.toContain("[status::");
  });

  it("shows the line's real claim on a next-todo row, not a blank one", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "doing" },
        body: "\n# First\n\n## Subtasks\n- [ ] pinned [status:: doing]\n",
      },
    });
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("First", { selector: ".folia-card-title" })).closest(
      ".folia-card",
    ) as HTMLElement;
    // The line claims its card's own column, so it renders inline — but it DOES claim one, and the
    // menu opened from the row has to say so or it would offer to "move" it where it already is.
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="0"]')!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "Doing" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // Choosing that same column is a request to stop claiming it, not a no-op with a history line.
    await userEvent.setup().click(within(menu).getByRole("menuitemradio", { name: "Doing" }));
    await waitFor(() => expect(repo.files.get("Tasks/First.md")!.body).toMatch(/- \[ \] pinned\n/));
    expect(repo.files.get("Tasks/First.md")!.body).not.toContain("[status::");
  });

  // A menu opened on a row keeps standing across the reload that takes the row away. The column it
  // was picked for names the line the menu was raised on, so the refusal now comes from the note
  // itself, in the words every stale-line write is refused in. Writing nothing is right; saying
  // nothing is not, because the picker looks to the person like it worked.
  it("says so when the todo whose column was picked is no longer in the note", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="2"]')!);
    const menu = await screen.findByRole("menu");
    // "real two" goes away elsewhere — another pane, an agent, a sync pull — and the board catches
    // up while the menu still stands open on the position that line held.
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [x] done one\n- [ ] real one\n";
    act(() => repo.notify());
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitemradio", { name: "Doing" }));

    await expectNotice(repo, /no longer reads "real two"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // Same hole on the other button of that menu: sending a line home names no column, so there is
  // no claim to replace and nothing for the note to refuse — the board is what has to say the line
  // has gone.
  it("says so when a todo the board cannot name is sent back to its card", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="2"]')!);
    const menu = await screen.findByRole("menu");
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [x] done one\n- [ ] real one\n";
    act(() => repo.notify());
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent
      .setup()
      .click(within(menu).getByRole("menuitemradio", { name: "With its card" }));

    await expectNotice(repo, /no longer draws the subtask/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // The other way a column picker writes nothing: the reading it was picked against — here the
  // ticked column in the menu — already puts the line where it was just sent. The person asked for
  // no change, so there is none to report; what they still get is the board on the note as it is.
  it("stays quiet when a todo is sent to the column it already claims, and catches the board up", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] placed [status:: doing]\n",
      },
    });
    // Counted rather than inferred from the note: a write that went out and was refused would
    // leave the note untouched too, and that is the opposite of quiet.
    let writes = 0;
    const applyMove = repo.applyMove.bind(repo);
    repo.applyMove = async (m) => {
      writes += 1;
      return applyMove(m);
    };
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    await screen.findByText("First", { selector: ".folia-card-title" });
    const doing = document.querySelector('[data-column="doing"]') as HTMLElement;
    fireEvent.contextMenu(within(doing).getByText("placed"));
    const menu = await screen.findByRole("menu");
    // Reworded elsewhere while the board sat drawn, so a board that catches up shows the new words.
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] renamed elsewhere [status:: doing]\n";
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitemradio", { name: "Doing" }));

    await within(doing).findByText("renamed elsewhere");
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
    expect(writes).toBe(0);
    // Not the absence of one message but of every one: a success toast would be just as wrong.
    expect(repo.notices).toEqual([]);
  });

  // The detail panel's own way into the same silence. A rename reaches the board as two events —
  // the vault's, at once, and the reload behind it — and the panel is deliberately held open on
  // the new path across that gap. The board has no card there yet, so the move has nothing to be
  // worked out against, and the pick used to disappear without a word.
  it("says so when a subtask's column is picked while the board is still behind a rename", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] real one\n",
      },
    });
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("First", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    const entry = repo.files.get("Tasks/First.md")!;
    repo.files.delete("Tasks/First.md");
    repo.files.set("Tasks/Renamed.md", entry);
    // Only the vault's half: the board's reload is still in flight, which is the whole window.
    act(() =>
      repo.notifyFileOp({ kind: "rename", from: "Tasks/First.md", to: "Tasks/Renamed.md" }),
    );
    const before = repo.files.get("Tasks/Renamed.md")!.body;

    await user.selectOptions(await within(detail).findByLabelText("Column for real one"), "doing");

    await expectNotice(repo, /no longer draws the subtask/);
    expect(repo.files.get("Tasks/Renamed.md")!.body).toBe(before);
  });

  // A lane takes no line by hand, and that refusal writes nothing and names its rule. What it also
  // does now is leave the board on the note as it is, the way a card refused mid-drag has always
  // been put back — so a board that had drifted does not stay drifted because of a refusal.
  it("leaves the board on what the note says after a lane refuses a todo's column", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Alpha\n\n## Subtasks\n- [ ] Buy soil\n",
        },
      },
    );
    render_(repo);
    await user.click(await screen.findByText("Alpha", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    expect(
      within(document.querySelector('[data-column="todo"]') as HTMLElement).getByText("Alpha"),
    ).toBeInTheDocument();
    // Sent to Done elsewhere while the board sat drawn: only a reload can move the tile there.
    repo.files.get("Tasks/Alpha.md")!.fm["status"] = "done";
    const before = repo.files.get("Tasks/Alpha.md")!.body;

    await user.selectOptions(
      await within(detail).findByLabelText("Column for Buy soil"),
      "research",
    );

    await expectNotice(repo, /does not match it/);
    expect(repo.files.get("Tasks/Alpha.md")!.body).toBe(before);
    const done = document.querySelector('[data-column="done"]') as HTMLElement;
    await within(done).findByText("Alpha");
  });

  // #50. A right-click menu names one checklist line, and it stays open across a board reload. So
  // when a line above goes — another pane, an agent, a sync pull — the line below slides into the
  // position the menu was raised on, and every action still offered from that menu would land on
  // it. The line-identity guard cannot notice by itself: the line now sitting there carries its
  // own words and its own claim, and matches the note exactly. The menu has to carry the reading
  // it was opened with.
  const shiftRepo = () =>
    new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta\n- [ ] gamma\n",
      },
    });

  /** Open the todo menu on "beta", then let "alpha" go, which slides "gamma" into beta's place. */
  const menuOnBetaAfterAlphaGoes = async (repo: FakeRepo) => {
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const card = (await screen.findByText("First", { selector: ".folia-card-title" })).closest(
      ".folia-card",
    ) as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="1"]')!);
    const menu = await screen.findByRole("menu");
    repo.files.get("Tasks/First.md")!.body = "\n# First\n\n## Subtasks\n- [ ] beta\n- [ ] gamma\n";
    act(() => repo.notify());
    await waitFor(() => expect(screen.queryByText("alpha")).toBeNull());
    return menu;
  };

  it("will not tick the todo that slid into the place of the one its menu was raised on", async () => {
    const repo = shiftRepo();
    const menu = await menuOnBetaAfterAlphaGoes(repo);
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Mark done/ }));

    await expectNotice(repo, /no longer reads "beta"/);
    // Neither line is ticked: not gamma, which nobody clicked, and not beta, which has moved.
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // Two lines reading the same: a line added above both slides the first one into the place of the
  // second, words and all. Which of the two it is still tells them apart, and the refusal says so.
  it("will not tick the identical line that slid into the place of the one its menu was raised on", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] Review\n- [ ] Review\n",
      },
    });
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const card = (await screen.findByText("First", { selector: ".folia-card-title" })).closest(
      ".folia-card",
    ) as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="1"]')!);
    const menu = await screen.findByRole("menu");
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] Intro\n- [ ] Review\n- [ ] Review\n";
    act(() => repo.notify());
    await within(card).findByText("Intro");
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Mark done/ }));

    await expectNotice(repo, /no longer the same one of the lines reading that/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  it("will not untick a box somebody ticked by hand under the menu", async () => {
    const repo = shiftRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const card = (await screen.findByText("First", { selector: ".folia-card-title" })).closest(
      ".folia-card",
    ) as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="1"]')!);
    const menu = await screen.findByRole("menu");
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] alpha\n- [x] beta\n- [ ] gamma\n";
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitemradio", { name: "Doing" }));

    await expectNotice(repo, /its box is ticked now/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  it("will not remove the todo that slid into the place of the one its menu was raised on", async () => {
    const repo = shiftRepo();
    const menu = await menuOnBetaAfterAlphaGoes(repo);
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Remove subtask/ }));

    await waitFor(() => expect(repo.confirms).toHaveLength(1));
    expect(repo.confirms[0]?.message).toContain('"beta"');
    await expectNotice(repo, /no longer reads "beta"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  it("will not give a column to the todo that slid into the place of the one its menu was raised on", async () => {
    const repo = shiftRepo();
    const menu = await menuOnBetaAfterAlphaGoes(repo);
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitemradio", { name: "Doing" }));

    await expectNotice(repo, /no longer reads "beta"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // The three below guard the OTHER half of the rule, which carrying the menu's reading must not
  // trade away: they pass before this change as well as after it. The column list is a radio group,
  // and a person clicking the option it already shows as chosen is asking for no change — so there
  // is none to report, however far the note has drifted under the menu meanwhile. Nothing is
  // written on any of these paths, so no other line can be touched by the quiet; what would be new
  // is a message, and a message about a choice nobody made against the note as it now reads.
  //
  // Counted rather than inferred from the note, the way the neighbouring silence test counts: a
  // write that went out and was refused leaves the note untouched too, which is the opposite of
  // quiet.
  const countingWrites = (repo: FakeRepo) => {
    const counted = { n: 0 };
    const applyMove = repo.applyMove.bind(repo);
    repo.applyMove = async (m) => {
      counted.n += 1;
      return applyMove(m);
    };
    return counted;
  };

  it("stays quiet when a claim arrives under the menu on a todo sent back to its card", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta\n",
      },
    });
    const writes = countingWrites(repo);
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const card = (await screen.findByText("First", { selector: ".folia-card-title" })).closest(
      ".folia-card",
    ) as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="1"]')!);
    const menu = await screen.findByRole("menu");
    const home = within(menu).getByRole("menuitemradio", { name: "With its card" });
    // The whole reason this asks for nothing: the line claimed no column when the menu was raised,
    // so this is the option already chosen, and clicking it says "leave it as I found it".
    expect(home).toHaveAttribute("aria-checked", "true");
    // Placed in Doing elsewhere: same words, same position, a claim the person never saw.
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta [status:: doing]\n";
    act(() => repo.notify());
    const doing = document.querySelector('[data-column="doing"]') as HTMLElement;
    await within(doing).findByText("beta");
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(home);

    await within(doing).findByText("beta");
    expect(writes.n).toBe(0);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
    expect(repo.notices).toEqual([]);
  });

  it("stays quiet when a reworded todo is sent to the column it still claims", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] placed [status:: doing]\n",
      },
    });
    const writes = countingWrites(repo);
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    await screen.findByText("First", { selector: ".folia-card-title" });
    const doing = document.querySelector('[data-column="doing"]') as HTMLElement;
    fireEvent.contextMenu(within(doing).getByText("placed"));
    const menu = await screen.findByRole("menu");
    // Reworded under the open menu, and the board catches up — the one the neighbouring silence
    // test leaves out, since it never lets the board reload.
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] renamed elsewhere [status:: doing]\n";
    act(() => repo.notify());
    await within(doing).findByText("renamed elsewhere");
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent.setup().click(within(menu).getByRole("menuitemradio", { name: "Doing" }));

    await within(doing).findByText("renamed elsewhere");
    expect(writes.n).toBe(0);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
    expect(repo.notices).toEqual([]);
  });

  // Coming home says where a todo shows and never whether the work is over, so a box ticked under
  // the menu is not the pick failing: the line claims nothing, it is with its card, and that is
  // exactly what was asked for.
  it("stays quiet when a todo ticked under the menu is sent back to the card it never left", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta\n",
      },
    });
    const writes = countingWrites(repo);
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const card = (await screen.findByText("First", { selector: ".folia-card-title" })).closest(
      ".folia-card",
    ) as HTMLElement;
    fireEvent.contextMenu(card.querySelector('.folia-card-next-todo[data-todo-index="1"]')!);
    const menu = await screen.findByRole("menu");
    repo.files.get("Tasks/First.md")!.body = "\n# First\n\n## Subtasks\n- [ ] alpha\n- [x] beta\n";
    act(() => repo.notify());
    // Ticked elsewhere, so the row leaves the card's outstanding list — the menu stays open on it.
    await waitFor(() => expect(within(card).queryByText("beta")).toBeNull());
    const before = repo.files.get("Tasks/First.md")!.body;

    await userEvent
      .setup()
      .click(within(menu).getByRole("menuitemradio", { name: "With its card" }));

    // The reload behind every exit is what says the action is over; nothing was written into it.
    await waitFor(() => expect(within(card).queryByText("beta")).toBeNull());
    expect(writes.n).toBe(0);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
    expect(repo.notices).toEqual([]);
  });

  // The same shift reaches the tile's own "Remove subtask?", which is not a menu but outlives a reload
  // just as one does: a placed todo's tile is named by the position of its line, so a line taken
  // away above it leaves the tile standing, redrawn from whatever slid into that position, with the
  // confirm still open on what the person clicked.
  it("will not remove the todo that slid into the place of the one its confirm was raised on", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta [status:: doing]\n- [ ] gamma [status:: doing]\n",
      },
    });
    // The person takes their time over the confirm, and the note moves on meanwhile.
    let answer!: (yes: boolean) => void;
    repo.answerConfirm = () => new Promise((settle) => (answer = settle));
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 3 });
    const user = userEvent.setup();
    const tile = (await screen.findByText("beta")).closest(".folia-card") as HTMLElement;
    await user.click(within(tile).getByLabelText('Remove subtask "beta"'));
    await waitFor(() => expect(repo.confirms).toHaveLength(1));
    expect(repo.confirms[0]?.message).toContain('"beta"');
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] beta [status:: doing]\n- [ ] gamma [status:: doing]\n";
    act(() => repo.notify());
    await waitFor(() => expect(screen.queryByText("alpha")).toBeNull());
    const before = repo.files.get("Tasks/First.md")!.body;

    // The tile it stood on now draws gamma, but the confirm was about beta, and so is the removal.
    act(() => answer(true));

    await expectNotice(repo, /no longer reads "beta"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // The tile's own ✓ is aimed at the line the tile was drawn from. A note that has moved on before
  // the board redraws refuses the move out loud, rather than completing whatever the position holds.
  it("will not complete a placed todo whose line the note no longer holds there", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta [status:: doing]\n- [ ] gamma [status:: doing]\n",
      },
    });
    render_(repo);
    const user = userEvent.setup();
    const tile = (await screen.findByText("beta")).closest(".folia-card") as HTMLElement;
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] beta [status:: doing]\n- [ ] gamma [status:: doing]\n";
    const before = repo.files.get("Tasks/First.md")!.body;

    await user.click(within(tile).getByLabelText('Mark "beta" done'));

    await expectNotice(repo, /no longer reads "beta"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  it("removes a todo from the todo menu", async () => {
    const repo = ctxRepo();
    render_(repo, { ...DEFAULT_SETTINGS, cardNextTodos: 2 });
    const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    const todoRow = card.querySelector('.folia-card-next-todo[data-todo-index="2"]') as HTMLElement;
    fireEvent.contextMenu(todoRow);
    const menu = await screen.findByRole("menu");
    const user = userEvent.setup();
    const before = repo.files.get("Tasks/First.md")!.body;
    repo.answerConfirm = () => false;
    await user.click(within(menu).getByRole("menuitem", { name: /Remove subtask/ }));
    await waitFor(() => expect(repo.confirms).toHaveLength(1));
    expect(repo.confirms[0]).toMatchObject({ title: "Remove subtask", cta: "Remove" });
    expect(repo.confirms[0]?.message).toContain('"real two"');
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);

    repo.answerConfirm = () => true;
    fireEvent.contextMenu(todoRow);
    const again = await screen.findByRole("menu");
    await user.click(within(again).getByRole("menuitem", { name: /Remove subtask/ }));
    await waitFor(() => expect(repo.files.get("Tasks/First.md")!.body).not.toContain("real two"));
  });
});

describe("column config (#1 filter, #6 group/sort, #8 edit modal, #10 opacity/parked)", () => {
  const openColumnMenu = async (columnTitle: string) => {
    const trigger = await screen.findByRole("button", {
      name: `Column options for ${columnTitle}`,
    });
    fireEvent.click(trigger);
    return screen.findByRole("menu");
  };

  // The host's icon button hands a key press's callback no event (only a pointer click carries
  // one), so the menu has to anchor off the element the wrapper keeps live instead — this is the
  // path that misses if that wiring breaks.
  it("opens the column menu from the keyboard, anchored to its own button", async () => {
    const repo = makeRepo();
    render_(repo);
    const user = userEvent.setup();
    const trigger = await screen.findByRole("button", { name: "Column options for Todo" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(repo.menus.at(-1)?.at).toEqual({ below: trigger });
    await screen.findByRole("menu");
  });

  it("presses the column menu button with Space without arming the column drag", async () => {
    const repo = makeRepo();
    render_(repo);
    const user = userEvent.setup();
    const trigger = await screen.findByRole("button", { name: "Column options for Todo" });
    trigger.focus();
    await user.keyboard("{ }");
    expect(repo.menus.at(-1)?.at).toEqual({ below: trigger });
    const column = trigger.closest(".folia-column") as HTMLElement;
    expect(column).not.toHaveClass("folia-is-dragging");
  });

  it("the column menu's Edit column hands the column to the host's dialog", async () => {
    const repo = makeRepo();
    render_(repo);
    const menu = await openColumnMenu("Todo");
    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Edit column/ }));
    expect(repo.columnEditor?.column).toEqual(repo.config.columns.find((c) => c.id === "todo"));
  });

  it("opens Edit column on the column as it reads when picked, not when the menu opened", async () => {
    const repo = makeRepo();
    render_(repo);
    const menu = await openColumnMenu("Todo");
    // Another pane writing the board note, as the fake stores it, not the shared fixture.
    repo.config = {
      ...repo.config,
      columns: repo.config.columns.map((c) =>
        c.id === "todo" ? { ...c, filter: "area:home" } : c,
      ),
    };
    act(() => repo.notify());
    // The board's reload is asynchronous; let it land before the row is picked.
    await new Promise((r) => setTimeout(r, 50));
    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Edit column/ }));
    expect(repo.columnEditor?.column.filter).toBe("area:home");
  });

  it("saving the editor persists all fields via setColumns in one write", async () => {
    const repo = makeRepo();
    render_(repo);
    const menu = await openColumnMenu("Todo");
    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: /Edit column/ }));
    const { column, save } = repo.columnEditor!;
    const setColumns = vi.spyOn(repo, "setColumns");

    act(() =>
      save(
        columnPatch({
          ...columnDraft(column),
          title: "Backlog",
          filter: "area:home",
          group: "due",
          sort: "priority",
          opacity: 0.5,
          parked: true,
        })!,
      ),
    );

    await waitFor(() =>
      expect(repo.config.columns.find((c) => c.id === "todo")).toMatchObject({
        id: "todo",
        title: "Backlog",
        filter: "area:home",
        group: "due",
        sort: "priority",
        opacity: 0.5,
        parked: true,
      }),
    );
    expect(setColumns).toHaveBeenCalledTimes(1);
  });

  it("#1 a column filter rule shows only matching cards (ANDs with nothing here)", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo", filter: "area:home" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Home.md": { fm: { type: "task", status: "todo", area: "home" }, body: "\n# Home\n" },
        "Tasks/Work.md": { fm: { type: "task", status: "todo", area: "work" }, body: "\n# Work\n" },
      },
    );
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Home")).toBeInTheDocument();
    expect(within(todoCol).queryByText("Work")).toBeNull();
  });

  it("#1 a filter-lane pulls matching cards CROSS-BOARD (status need not equal the lane id)", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "doing", title: "Doing" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        // Two area:research cards living in OTHER columns + one non-matching card.
        "Tasks/ResearchA.md": {
          fm: { type: "task", status: "todo", area: "research" },
          body: "\n# ResearchA\n",
        },
        "Tasks/ResearchB.md": {
          fm: { type: "task", status: "doing", area: "research" },
          body: "\n# ResearchB\n",
        },
        "Tasks/Other.md": {
          fm: { type: "task", status: "todo", area: "home" },
          body: "\n# Other\n",
        },
      },
    );
    render_(repo);
    const researchCol = (await screen.findByText("Research")).closest("section") as HTMLElement;
    // Both research cards appear in the lane although neither has status == "research".
    expect(within(researchCol).getByText("ResearchA")).toBeInTheDocument();
    expect(within(researchCol).getByText("ResearchB")).toBeInTheDocument();
    expect(within(researchCol).queryByText("Other")).toBeNull();
    // The lane badge counts the matched cards actually shown (2), not the (empty) "research" status bucket.
    expect(
      within(researchCol).getByText("2", { selector: ".folia-column-count" }),
    ).toBeInTheDocument();
    // The pulled cards still ALSO render in their own status columns (no cross-column de-dupe).
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    expect(within(todoCol).getByText("ResearchA")).toBeInTheDocument();
  });

  it("#2 a lane-mirrored card and its status placement are two distinct sortable nodes (namespaced ids)", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/ResearchA.md": {
          fm: { type: "task", status: "todo", area: "research" },
          body: "\n# ResearchA\n",
        },
      },
    );
    render_(repo);
    await screen.findByText("Research");
    // The same card (data-path) mounts twice — once in its status column, once in the lane. With the
    // namespaced sortable ids each placement registers its OWN sortable, so both render as distinct
    // nodes (a bare-path collision would have dnd-kit drop/duplicate one). Both must be present.
    const placements = document.querySelectorAll('.folia-card[data-path="Tasks/ResearchA.md"]');
    expect(placements).toHaveLength(2);
    // Both are real draggable sortables (dnd-kit marks the activator with this roledescription),
    // proving neither placement was de-registered by an id clash.
    placements.forEach((p) => {
      expect(p.querySelector('[aria-roledescription="sortable"]')).not.toBeNull();
    });
  });

  it("#6 group:due renders bucket headings within the column", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo", group: "due" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Late.md": {
          fm: { type: "task", status: "todo", due: "2026-06-01" },
          body: "\n# Late\n",
        },
        "Tasks/Soon.md": {
          fm: { type: "task", status: "todo", due: "2026-06-13" },
          body: "\n# Soon\n",
        },
      },
    );
    render_(repo); // today=2026-06-13 → Late overdue, Soon today
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const headings = [...todoCol.querySelectorAll(".folia-card-group-heading")].map(
      (h) => h.textContent,
    );
    expect(headings).toEqual(["Overdue", "Today"]);
  });

  it("a `sort: priority` column ranks a board's own words by the note's list", async () => {
    // End to end through the real Column: the note's scale has to reach the sort, not just the
    // badge. Without it `normal` (a word the plugin knows) would outrank both invented words.
    const repo = new FakeRepo(
      {
        ...config,
        priorities: ["blocker", "normal", "whenever"],
        columns: [{ id: "todo", title: "Todo", sort: "priority" }],
      },
      {
        "Tasks/Whenever.md": {
          fm: { type: "task", status: "todo", order: 1, priority: "whenever" },
          body: "\n# Whenever\n",
        },
        "Tasks/Normal.md": {
          fm: { type: "task", status: "todo", order: 2, priority: "normal" },
          body: "\n# Normal\n",
        },
        "Tasks/Blocker.md": {
          fm: { type: "task", status: "todo", order: 3, priority: "blocker" },
          body: "\n# Blocker\n",
        },
      },
    );
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    await waitFor(() =>
      expect([...todoCol.querySelectorAll(".folia-card-title")].map((t) => t.textContent)).toEqual([
        "Blocker",
        "Normal",
        "Whenever",
      ]),
    );
  });

  it("#10 a faded + parked column gets the de-emphasis classes and CSS vars", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "rabbit", title: "Rabbit", opacity: 0.4, hoverOpacity: 0.8, parked: true },
        ],
      },
      { "Tasks/Solo.md": { fm: { type: "task", status: "todo" }, body: "\n# Solo\n" } },
    );
    render_(repo);
    const rabbit = (await screen.findByText("Rabbit")).closest("section") as HTMLElement;
    expect(rabbit).toHaveClass("folia-is-faded");
    expect(rabbit).toHaveClass("folia-is-parked");
    expect(rabbit.style.getPropertyValue("--folia-col-opacity")).toBe("0.4");
    expect(rabbit.style.getPropertyValue("--folia-col-hover-opacity")).toBe("0.8");
  });
});

describe("search filter (single source of truth)", () => {
  it("free-text in the search box filters the board's cards", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards");
    await user.type(search, "alpha");
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Alpha")).toBeInTheDocument();
    // Gamma is in Doing and doesn't match "alpha" → filtered out.
    const doingCol = screen.getByText("Doing").closest("section") as HTMLElement;
    expect(within(doingCol).queryByText("Gamma")).toBeNull();
    // match count reflects the filtered set
    expect(screen.getByText(/of/, { selector: ".folia-toolbar-status span" })).toHaveTextContent(
      "1 of",
    );
  });

  it("pressing '/' (focus not in a field) focuses the search input, as the placeholder promises", async () => {
    const host = fakeHost();
    render(
      <App
        repo={makeRepo()}
        settings={DEFAULT_SETTINGS}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={host}
      />,
    );
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards");
    expect(document.activeElement).not.toBe(search);
    // The board answers for a key typed with focus on <body> — .folia-root isn't focusable, so this
    // is exactly the case the shortcut exists for — and tells the host it took the key.
    let took = false;
    act(() => {
      took = host.boardTakes(document.body);
    });
    expect(took).toBe(true);
    expect(document.activeElement).toBe(search);
  });

  it("claims no '/' at all while there is no search box to focus", async () => {
    // A scope match is final in Obsidian: a registered key that the handler declines is still not
    // passed on. So a board that cannot use the key must not be bound for it in the first place.
    const host = fakeHost();
    const broken = makeRepo();
    broken.failLoadWith = "card folder is a file";
    render(
      <App
        repo={broken}
        settings={DEFAULT_SETTINGS}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={host}
      />,
    );
    await screen.findByText(/Couldn’t load the board/);
    expect(host.bound()).toBe(false);
  });

  it("keeps the '/' while a board that had loaded cannot be read again", async () => {
    // The board stays on screen as it was last read, search box included, with the error over
    // it, so the key still has somewhere to go.
    const host = fakeHost();
    const repo = makeRepo();
    render(
      <App
        repo={repo}
        settings={DEFAULT_SETTINGS}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={host}
      />,
    );
    await screen.findByText("Alpha");
    expect(host.bound()).toBe(true);

    repo.failLoadWith = "card folder is a file";
    act(() => repo.notify());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t refresh the board: card folder is a file. It is shown as it was last read.",
    );
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(host.bound()).toBe(true);

    // The error goes once the board can be read again.
    repo.failLoadWith = null;
    act(() => repo.notify());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(host.bound()).toBe(true);
  });

  it("takes the Shift-typed '/' too, which is the only one some layouts have", async () => {
    const host = fakeHost();
    render(
      <App
        repo={makeRepo()}
        settings={DEFAULT_SETTINGS}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={host}
      />,
    );
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards");
    // On a German layout "/" is Shift+7, so Shift is not a reason to decline.
    let took = false;
    act(() => {
      took = host.boardTakes(document.body, { shiftKey: true });
    });
    expect(took).toBe(true);
    expect(document.activeElement).toBe(search);
  });

  it("'/' typed in a field is left to that field, and the board unbinds when it unmounts", async () => {
    const host = fakeHost();
    const view = render(
      <App
        repo={makeRepo()}
        settings={DEFAULT_SETTINGS}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={host}
      />,
    );
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards");
    // Declining is what makes the host let the key through to the input the user is typing in.
    let took = true;
    act(() => {
      took = host.boardTakes(search);
    });
    expect(took).toBe(false);
    expect(document.activeElement).not.toBe(search);
    view.unmount();
    expect(host.bound()).toBe(false);
  });

  it("the Overdue chip populates the input with due:overdue and filters to overdue cards", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await screen.findByText("Alpha");
    await user.click(screen.getByRole("button", { name: "Overdue" }));
    // The chip wrote the token into the one source of truth — the search input.
    expect(screen.getByLabelText("Search cards")).toHaveValue("due:overdue");
    // Gamma (due 2026-06-01, today 2026-06-13) is overdue → kept; Alpha (no due) → filtered out.
    const doingCol = screen.getByText("Doing").closest("section") as HTMLElement;
    expect(within(doingCol).getByText("Gamma")).toBeInTheDocument();
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).queryByText("Alpha")).toBeNull();
  });

  it("clicking an active chip again removes its token from the input (toggle)", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await screen.findByText("Alpha");
    const chip = screen.getByRole("button", { name: "Overdue" });
    await user.click(chip);
    expect(screen.getByLabelText("Search cards")).toHaveValue("due:overdue");
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await user.click(chip);
    expect(screen.getByLabelText("Search cards")).toHaveValue("");
    expect(chip).toHaveAttribute("aria-pressed", "false");
    // back to unfiltered: Alpha is visible again
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Alpha")).toBeInTheDocument();
  });

  it("a typed key:value token filters via the §1 grammar", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await screen.findByText("Alpha");
    await user.type(screen.getByLabelText("Search cards"), "area:home");
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Alpha")).toBeInTheDocument(); // area=home
    const doingCol = screen.getByText("Doing").closest("section") as HTMLElement;
    expect(within(doingCol).queryByText("Gamma")).toBeNull(); // no area
  });

  it("offers the filter keys for a bare word, and a pick replaces only the word under the caret", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards") as HTMLInputElement;
    await user.type(search, "status:todo ar");
    const source = repo.suggestOn(search);

    const fragment = source.queryAt!(search.value, search.selectionStart!);
    expect(fragment).toBe("ar");
    expect(source.candidates(fragment)).toContainEqual({ text: "area:", note: "frontmatter area" });
    act(() => source.onPick({ text: "area:" }));
    // A key keeps the caret after its colon, so the value is typed next.
    expect(search).toHaveValue("status:todo area:");
    expect(search.selectionStart).toBe(search.value.length);
  });

  it("offers a key's values once its colon is typed, ending a picked token with a space", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards") as HTMLInputElement;
    await user.type(search, "due:o");
    const source = repo.suggestOn(search);

    expect(source.candidates("due:o").map((s) => s.text)).toEqual([
      "due:overdue",
      "due:soon",
      "due:today",
      "due:none",
    ]);
    act(() => source.onPick({ text: "due:overdue" }));
    expect(search).toHaveValue("due:overdue ");
    // The pick is reported like typing: the board filters on it.
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).queryByText("Alpha")).toBeNull();
  });

  it("keeps a plain word on Enter rather than turning it into the key it resembles", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards") as HTMLInputElement;
    await user.type(search, "read");
    const source = repo.suggestOn(search);

    expect(source.freeText?.("read")).toBe(true);
    expect(source.freeText?.("due:o")).toBe(false);
    // The typed word is the first row, so Enter picks it, and picking it changes nothing.
    act(() => source.onPick({ text: "read" }));
    expect(search).toHaveValue("read");
  });

  it("suggests for the word the caret is in, not the end of the query", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards") as HTMLInputElement;
    await user.type(search, "due:o area:h");
    search.setSelectionRange(5, 5);
    const source = repo.suggestOn(search);

    expect(source.queryAt!(search.value, 5)).toBe("due:o");
    act(() => source.onPick({ text: "due:overdue" }));
    expect(search).toHaveValue("due:overdue area:h");
  });

  it("clears a non-empty query on Escape, and leaves the field on the next one", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await screen.findByText("Alpha");
    const search = screen.getByLabelText("Search cards");
    await user.type(search, "alpha");
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(search).not.toHaveFocus();
  });
});

describe("nested subcards under a filter (#20260826.10)", () => {
  it("surfaces a matching subcard by search term, lifted to the top level with a parent reference", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await screen.findByText("Alpha");
    // Baseline (no filter): Beta renders nested under Alpha, not as a standalone top-level card.
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).getByText("Beta").closest(".folia-card")).toHaveClass(
      "folia-card--nested",
    );
    // Alpha is a plain, draggable top-level tile: it carries no non-draggable marker.
    expect(within(todoCol).getByText("Alpha").closest(".folia-card")).not.toHaveClass(
      "folia-card--static",
    );

    await user.type(screen.getByLabelText("Search cards"), "beta");

    // Alpha (Beta's parent) does not match "beta" itself, so it is not shown at all — and Beta is
    // lifted to the column's top level instead of being hidden along with its non-matching parent.
    // (Its title itself, not the "Part of Alpha" reference button Beta now carries.)
    expect(within(todoCol).queryByText("Alpha", { selector: ".folia-card-title" })).toBeNull();
    const beta = within(todoCol).getByText("Beta").closest(".folia-card") as HTMLElement;
    // It is a top-level tile now — not inside a `.folia-subcard-group` — but not draggable either:
    // it is not a member of any real column bucket while the filter narrows the view, so it renders
    // without a drag affordance rather than risk a drop nothing can resolve.
    expect(beta.closest(".folia-subcard-group")).toBeNull();
    expect(beta.querySelector('[aria-roledescription="sortable"]')).toBeNull();
    expect(within(beta).getByRole("button", { name: /Part of Alpha/ })).toBeInTheDocument();
    // And it is drawn as what it now is: a full-size tile carrying the subitem's dashed edge, not
    // the smaller, quieter nested styling of a card sitting inside a parent's group.
    expect(beta).toHaveClass("folia-card--subitem");
    expect(beta).not.toHaveClass("folia-card--nested");
    // It does carry the marker every non-draggable tile carries, which is what drops the grab
    // cursor: a tile must not offer an affordance it cannot honour.
    expect(beta).toHaveClass("folia-card--static");

    // The toolbar agrees with the screen: one card tile is rendered and the counter credits
    // exactly one match, out of every card the board holds (Alpha, Beta, Gamma) — the denominator
    // counts nested cards too, so it does not shrink the moment a filter is typed.
    expect(document.querySelectorAll(".folia-card")).toHaveLength(1);
    expect(screen.getByText(/of/, { selector: ".folia-toolbar-status span" })).toHaveTextContent(
      "1 of 3",
    );

    // Clearing the filter restores the original nesting — nothing changes when no filter is active.
    await user.clear(screen.getByLabelText("Search cards"));
    expect(await within(todoCol).findByText("Alpha")).toBeInTheDocument();
    expect(within(todoCol).getByText("Beta").closest(".folia-card")).toHaveClass(
      "folia-card--nested",
    );
  });

  it("lifts a matching grandchild past two non-matching ancestors, into its inherited column", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[Mid]]\n",
      },
      "Tasks/Mid.md": {
        fm: { type: "task" },
        body: "\n# Mid\n\n## Subtasks\n- [ ] [[Leaf]]\n",
      },
      "Tasks/Leaf.md": { fm: { type: "task" }, body: "\n# Leaf\n" },
    });
    render_(repo);
    await screen.findByText("Root", { selector: ".folia-card-title" });

    await user.type(screen.getByLabelText("Search cards"), "leaf");

    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    expect(within(todoCol).queryByText("Root", { selector: ".folia-card-title" })).toBeNull();
    expect(within(todoCol).queryByText("Mid", { selector: ".folia-card-title" })).toBeNull();
    const leaf = within(todoCol).getByText("Leaf").closest(".folia-card") as HTMLElement;
    expect(leaf.closest(".folia-subcard-group")).toBeNull();
    expect(leaf.querySelector('[aria-roledescription="sortable"]')).toBeNull();
    // The reference names Leaf's IMMEDIATE parent, not the top-level ancestor.
    expect(within(leaf).getByRole("button", { name: /Part of Mid/ })).toBeInTheDocument();
  });

  it("keeps a matching child nested under a matching parent, and hides a non-matching sibling", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo", tags: ["urgent"] },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[MatchChild]]\n- [ ] [[OtherChild]]\n",
      },
      "Tasks/MatchChild.md": { fm: { type: "task", tags: ["urgent"] }, body: "\n# MatchChild\n" },
      "Tasks/OtherChild.md": { fm: { type: "task" }, body: "\n# OtherChild\n" },
    });
    render_(repo);
    await screen.findByText("Root", { selector: ".folia-card-title" });

    await user.type(screen.getByLabelText("Search cards"), "urgent");

    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    const rootTree = within(todoCol)
      .getByText("Root", { selector: ".folia-card-title" })
      .closest(".folia-card-tree") as HTMLElement;
    // Root still matches, so MatchChild renders nested under it exactly as it does unfiltered...
    expect(within(rootTree).getByText("MatchChild").closest(".folia-card")).toHaveClass(
      "folia-card--nested",
    );
    // ...while OtherChild does not match the filter and is hidden entirely, not lifted anywhere.
    expect(screen.queryByText("OtherChild")).toBeNull();
  });

  it("drops the subitems toggle from a match whose only child the filter hides", async () => {
    const user = userEvent.setup();
    // Root matches; Kid does not, so nothing would appear if Root were expanded. A toggle that
    // reveals nothing is a control that does nothing, so it is not drawn while the filter holds.
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo", tags: ["urgent"] },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[Kid]]\n",
      },
      "Tasks/Kid.md": { fm: { type: "task" }, body: "\n# Kid\n" },
    });
    render_(repo);
    await screen.findByText("Root", { selector: ".folia-card-title" });
    // Unfiltered, the toggle is there and Kid is nested under Root.
    expect(screen.getByRole("button", { name: /subitems for "Root"/ })).toBeInTheDocument();

    await user.type(screen.getByLabelText("Search cards"), "urgent");

    expect(screen.queryByText("Kid")).toBeNull();
    expect(screen.queryByRole("button", { name: /subitems for "Root"/ })).toBeNull();

    await user.clear(screen.getByLabelText("Search cards"));
    expect(await screen.findByRole("button", { name: /subitems for "Root"/ })).toBeInTheDocument();
  });

  it("draws a card its lane refuses in the fallback column, and counts it there", async () => {
    const user = userEvent.setup();
    // TopParent's own status files it in the Research lane's bucket, but the lane ignores its
    // bucket and pulls by its rule (`area:research`), which TopParent fails. It used to be drawn
    // nowhere; the first plain column takes it in instead, so both it and the child nested under it
    // are on screen and the toolbar credits both.
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/TopParent.md": {
          fm: { type: "task", status: "research", area: "home", tags: ["urgent"] },
          body: "\n# TopParent\n\n## Subtasks\n- [ ] [[Widget]]\n",
        },
        "Tasks/Widget.md": { fm: { type: "task", tags: ["urgent"] }, body: "\n# Widget\n" },
      },
    );
    render_(repo);
    await screen.findByText("Research");

    await user.type(screen.getByLabelText("Search cards"), "urgent");

    expect(document.querySelectorAll(".folia-card")).toHaveLength(2);
    expect(screen.getByText(/of/, { selector: ".folia-toolbar-status span" })).toHaveTextContent(
      "2 of 2",
    );
    // Drawn under Todo, the board's first column with no rule of its own — never inside Research,
    // which shows only what its rule reaches.
    const todo = document.querySelectorAll(".folia-column")[0];
    expect(todo?.textContent).toContain("TopParent");
  });

  it("does not credit a match hidden inside a collapsed parent", async () => {
    const user = userEvent.setup();
    // Root matches the search itself, so its child is NOT lifted — it belongs nested under Root.
    // But Root is collapsed, so it draws no group and the child is on screen nowhere. The tally
    // has to agree with that, or it advertises a match the user cannot find.
    const repo = new FakeRepo(config, {
      "Tasks/Root.md": {
        fm: { type: "task", status: "todo", tags: ["urgent"] },
        body: "\n# Root\n\n## Subtasks\n- [ ] [[MatchChild]]\n",
      },
      "Tasks/MatchChild.md": { fm: { type: "task", tags: ["urgent"] }, body: "\n# MatchChild\n" },
    });
    render_(repo, { ...DEFAULT_SETTINGS, subitemsDefault: "collapsed" });
    await screen.findByText("Root", { selector: ".folia-card-title" });

    await user.type(screen.getByLabelText("Search cards"), "urgent");

    expect(screen.queryByText("MatchChild")).toBeNull();
    expect(document.querySelectorAll(".folia-card")).toHaveLength(1);
    expect(screen.getByText(/of/, { selector: ".folia-toolbar-status span" })).toHaveTextContent(
      "1 of 2",
    );
  });

  it("does not lift a nested card into a filter-lane column, even when it inherits the lane's id", async () => {
    const user = userEvent.setup();
    // "Research" is a filter-lane (pulls cards matching `area:research` cross-board). TopParent's
    // own `status` happens to equal the lane's id, but its `area` does not match the lane's rule —
    // so the lane's own display never pulls TopParent in. A nested child that inherits TopParent's
    // column must not sneak into the lane just because it shares that column id: the lane's rule was
    // never run against it.
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/TopParent.md": {
          fm: { type: "task", status: "research", area: "home" },
          body: "\n# TopParent\n\n## Subtasks\n- [ ] [[Widget]]\n",
        },
        "Tasks/Widget.md": { fm: { type: "task" }, body: "\n# Widget\n" },
      },
    );
    render_(repo);
    await screen.findByText("Research");

    await user.type(screen.getByLabelText("Search cards"), "widget");

    const researchCol = screen.getByText("Research").closest("section") as HTMLElement;
    expect(within(researchCol).queryByText("Widget")).toBeNull();
    // Not shown anywhere else either — TopParent's own column never resolves to a lane rule it
    // does not itself pass, and lifting into a lane is out of scope for this fix (see Column.tsx).
    expect(screen.queryByText("Widget")).toBeNull();
    // The toolbar's "N of M" count must not credit a match nothing on screen shows: Widget still
    // counts toward the denominator (it is a real card), but not the numerator — it needs a lift
    // its lane-inherited column cannot give it, so nothing on screen backs up crediting it a match.
    expect(screen.getByText(/of/, { selector: ".folia-toolbar-status span" })).toHaveTextContent(
      "0 of 2",
    );
  });
});

describe("settings context", () => {
  it("exposes the provided settings via useSettings()", () => {
    function Probe() {
      const settings = useSettings();
      return (
        <span data-testid="probe">
          {settings.addCardFlow}/{settings.cardNextTodos}
        </span>
      );
    }
    const value = {
      settings: { ...DEFAULT_SETTINGS, addCardFlow: "detail" as const, cardNextTodos: 3 },
      update: () => {},
    };
    render(
      <SettingsContext.Provider value={value}>
        <Probe />
      </SettingsContext.Provider>,
    );
    expect(screen.getByTestId("probe")).toHaveTextContent("detail/3");
  });
});

describe("context grouping marker (#14)", () => {
  function ctxRepo() {
    return new FakeRepo(config, {
      "Tasks/Acme/A.md": { fm: { type: "task", status: "todo" }, body: "\n# A\n" },
      "Tasks/Acme/_context.md": {
        fm: { "context-name": "Acme Corp", color: "rgb(91, 141, 239)", label: "client" },
        body: "\n# Acme\n",
      },
      "Tasks/Loose.md": { fm: { type: "task", status: "todo" }, body: "\n# Loose\n" },
    });
  }

  it("marks a context member with the strip, color var, data-context, and label chip", async () => {
    render_(ctxRepo());
    const a = (await screen.findByText("A")).closest(".folia-card") as HTMLElement;
    expect(a).toHaveClass("folia-card--has-context");
    expect(a).toHaveAttribute("data-context", "Acme");
    expect(a.style.getPropertyValue("--folia-ctx-color")).toBe("rgb(91, 141, 239)");
    expect(a.querySelector(".folia-card-context-strip")).not.toBeNull();
    // The label chip shows the short label and names the context in its tooltip.
    const chip = within(a).getByText("client").closest(".folia-chip");
    expect(chip).toHaveClass("folia-chip-context");
    expect(chip).toHaveAttribute("aria-label", "Context: Acme Corp");
  });

  it("leaves a card without a context unmarked", async () => {
    render_(ctxRepo());
    const loose = (await screen.findByText("Loose")).closest(".folia-card") as HTMLElement;
    expect(loose).not.toHaveClass("folia-card--has-context");
    expect(loose).not.toHaveAttribute("data-context");
    expect(loose.querySelector(".folia-card-context-strip")).toBeNull();
    expect(within(loose).queryByText("client")).toBeNull();
  });

  it("renders the strip-less but filterable case when a subfolder has no _context.md", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Beta/B.md": { fm: { type: "task", status: "todo" }, body: "\n# B\n" },
    });
    render_(repo);
    const b = (await screen.findByText("B")).closest(".folia-card") as HTMLElement;
    // It still carries the derived context (so context:beta filters it)...
    expect(b).toHaveClass("folia-card--has-context");
    expect(b).toHaveAttribute("data-context", "Beta");
    // ...but with no color/label configured, neither the colored strip nor a chip renders.
    expect(b.querySelector(".folia-card-context-strip")).toBeNull();
    expect(b.style.getPropertyValue("--folia-ctx-color")).toBe("");
  });
});

describe("inline column-title edit (#7)", () => {
  const user = userEvent.setup();

  const titleSpan = (text: string) => screen.getByText(text, { selector: ".folia-column-title" });

  it("clicking a column title swaps in an input seeded with the current title, selected", async () => {
    render_(makeRepo());
    await screen.findByText("Alpha");
    await user.click(titleSpan("Todo"));
    const input = screen.getByLabelText("Rename column Todo") as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe("Todo");
    // Seeded text is selected so typing replaces it.
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("Todo".length);
  });

  it("commits the rename on Enter (persists via setColumns) and re-renders the new title", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    await user.click(titleSpan("Todo"));
    const input = screen.getByLabelText("Rename column Todo");
    await user.clear(input);
    await user.type(input, "Backlog{Enter}");
    expect(
      await screen.findByText("Backlog", { selector: ".folia-column-title" }),
    ).toBeInTheDocument();
    expect(repo.config.columns.find((c) => c.id === "todo")?.title).toBe("Backlog");
  });

  it("commits the rename on blur", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    await user.click(titleSpan("Doing"));
    const input = screen.getByLabelText("Rename column Doing");
    await user.clear(input);
    await user.type(input, "In progress");
    fireEvent.blur(input);
    expect(
      await screen.findByText("In progress", { selector: ".folia-column-title" }),
    ).toBeInTheDocument();
    expect(repo.config.columns.find((c) => c.id === "doing")?.title).toBe("In progress");
  });

  it("cancels on Escape: reverts to the old title with no write", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    await user.click(titleSpan("Done"));
    const input = screen.getByLabelText("Rename column Done");
    await user.clear(input);
    await user.type(input, "Shipped{Escape}");
    expect(
      await screen.findByText("Done", { selector: ".folia-column-title" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Shipped", { selector: ".folia-column-title" })).toBeNull();
    expect(repo.config.columns.find((c) => c.id === "done")?.title).toBe("Done");
  });

  it("rejects an empty/whitespace title: keeps the old title, no write", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");
    await user.click(titleSpan("Todo"));
    const input = screen.getByLabelText("Rename column Todo");
    await user.clear(input);
    await user.type(input, "   {Enter}");
    expect(
      await screen.findByText("Todo", { selector: ".folia-column-title" }),
    ).toBeInTheDocument();
    expect(repo.config.columns.find((c) => c.id === "todo")?.title).toBe("Todo");
  });

  it("does not arm the inline editor when the column menu button is clicked", async () => {
    render_(makeRepo());
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Column options for Todo"));
    // The menu opens and the header title stays a span, not an input.
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.queryByLabelText("Rename column Todo")).toBeNull(); // inline editor not armed
  });
});

describe("cross-column make-room (live relocation gap)", () => {
  // jsdom has no layout. Give the keyboard sensor columns side by side, cards stacked vertically and subcards indented under their parent.
  const COL_X: Record<string, number> = { todo: 0, doing: 400, done: 800 };
  const cardY: Record<string, number> = {};
  let liftedRect: DOMRect | undefined;
  let original: PropertyDescriptor | undefined;

  beforeAll(() => {
    original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "getBoundingClientRect");
    Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value(this: HTMLElement): DOMRect {
        if (liftedRect && this.classList.contains("folia-card-overlay")) return liftedRect;
        const colEl = this.matches?.("[data-column]")
          ? this
          : (this.closest?.("[data-column]") ?? null);
        const colId = colEl?.getAttribute("data-column") ?? "todo";
        const baseX = COL_X[colId] ?? 0;
        let x = baseX;
        let y = 0;
        let w = 300;
        let h = 600;
        const path = this.getAttribute?.("data-path");
        if (path && !this.matches?.("[data-column]")) {
          const indent = this.classList.contains("folia-card--nested") ? 18 : 0;
          x = baseX + 10 + indent;
          y = cardY[path] ?? 40;
          w = 280 - indent;
          h = 60;
        }
        return {
          x,
          y,
          left: x,
          top: y,
          right: x + w,
          bottom: y + h,
          width: w,
          height: h,
          toJSON() {},
        } as DOMRect;
      },
    });
  });
  afterEach(() => {
    liftedRect = undefined;
  });
  afterAll(() => {
    if (original) Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", original);
    else
      delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
  });

  const crossRepo = () =>
    new FakeRepo(config, {
      "Tasks/Alpha.md": { fm: { type: "task", status: "todo", order: 1 }, body: "\n# Alpha\n" },
      "Tasks/Delta.md": { fm: { type: "task", status: "doing", order: 1 }, body: "\n# Delta\n" },
      "Tasks/Echo.md": { fm: { type: "task", status: "doing", order: 2 }, body: "\n# Echo\n" },
    });

  // Fix card vertical positions so the keyboard sensor lands Alpha over a specific doing card.
  const placeCards = () => {
    cardY["Tasks/Alpha.md"] = 40;
    cardY["Tasks/Delta.md"] = 40;
    cardY["Tasks/Echo.md"] = 110;
  };

  const cardsIn = (title: string) => {
    const col = screen.getByText(title).closest("section") as HTMLElement;
    return within(col)
      .queryAllByTestId("card")
      .map((c) => c.getAttribute("data-path"));
  };

  // The keyboard sensor computes each move from the PREVIOUS keypress's settled `over`, so the two
  // ArrowRights must be dispatched separately (each flushed in its own act) — a combined keystroke
  // batches before dnd-kit re-measures and never crosses out of the source column. From the source
  // card: the first ArrowRight settles on the source column, the second crosses into doing.
  const crossIntoDoing = async (user: ReturnType<typeof userEvent.setup>) => {
    // Separate keypresses (userEvent flushes effects between awaits) so the sensor re-measures and the
    // second move sees the settled `over` from the first — a combined keystroke never crosses columns.
    await user.keyboard("{ArrowRight}");
    await user.keyboard("{ArrowRight}");
  };

  it("moves right past an expanded, indented subcard and announces and saves the next column", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": { fm: { status: "todo", order: 1 }, body: "" },
      "Tasks/Parent.md": {
        fm: { status: "todo", order: 2 },
        body: "## Subtasks\n- [ ] [[Child]]\n",
      },
      "Tasks/Child.md": { fm: { status: "todo" }, body: "" },
    });
    placeCards();
    cardY["Tasks/Parent.md"] = 110;
    cardY["Tasks/Child.md"] = 180;
    const user = userEvent.setup();
    render_(repo);
    const child = (await screen.findByText("Child")).closest(".folia-card")!;
    expect(child).toHaveClass("folia-card--nested");

    const control = screen.getByRole("button", { name: /^Alpha\b/ });
    liftedRect = control.closest(".folia-card")!.getBoundingClientRect();
    control.focus();
    await user.keyboard("{ }");
    await user.keyboard("{ArrowRight}");
    const announcement = screen.getByRole("status");
    expect(announcement).toHaveTextContent("Alpha is over Doing.");
    await user.keyboard("{ }");
    expect(announcement).toHaveTextContent("Dropped Alpha into Doing.");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")?.fm.status).toBe("doing"));
  });

  it("opens a make-room gap in the target column BEFORE the drop (Alpha shows under doing)", async () => {
    placeCards();
    const user = userEvent.setup();
    render_(crossRepo());
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }"); // pick up Alpha (still in todo)
    expect(cardsIn("Todo")).toContain("Tasks/Alpha.md");

    await crossIntoDoing(user); // navigate into the doing column → opens the gap
    // The make-room gap: Alpha is now RENDERED in the doing column (moved out of todo) BEFORE any drop.
    await waitFor(() => expect(cardsIn("Doing")).toContain("Tasks/Alpha.md"));
    expect(cardsIn("Todo")).not.toContain("Tasks/Alpha.md");

    await user.keyboard("{Escape}"); // clean up the active drag
  });

  it("draws a stranded card once while it is being dragged, not in two columns at once", async () => {
    // Alpha's status names the Research lane, which will not draw it, so the fallback column shows
    // it — a card no bucket contains. The relocation that opens the gap can only remove a card from
    // a bucket, so the fallback has to let go of it by hand or two tiles claim one sortable id.
    placeCards();
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "doing", title: "Doing" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "research", area: "home", order: 1 },
          body: "\n# Alpha\n",
        },
      },
    );
    render_(repo);
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    expect(cardsIn("Todo")).toEqual(["Tasks/Alpha.md"]); // the fallback column drew it
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);

    await waitFor(() => expect(cardsIn("Doing")).toContain("Tasks/Alpha.md"));
    expect(
      document.querySelectorAll('[data-path="Tasks/Alpha.md"][data-testid="card"]'),
    ).toHaveLength(1);
    expect(cardsIn("Todo")).not.toContain("Tasks/Alpha.md");

    await user.keyboard("{Escape}");
  });

  it("refuses a drop into a lane the card does not match, and snaps the card back", async () => {
    // The headline gesture: Doing carries a rule Alpha fails, so the drop writes nothing, says why,
    // and the card returns to Todo rather than staying in the make-room gap the drag opened.
    placeCards();
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "doing", title: "Doing", filter: "area:research" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Alpha.md": { fm: { type: "task", status: "todo", order: 1 }, body: "\n# Alpha\n" },
      },
    );
    render_(repo);
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);
    // Mid-drag the card has left Todo's bucket, and a lane draws only by its rule, so nothing shows
    // it in place — this is exactly the state a refusal must not leave behind.
    await waitFor(() => expect(cardsIn("Todo")).not.toContain("Tasks/Alpha.md"));
    await user.keyboard("{ }"); // drop it

    await expectNotice(repo, /does not match it/);
    expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("todo");
    // Back where it started, not left behind in the gap.
    await waitFor(() => expect(cardsIn("Todo")).toContain("Tasks/Alpha.md"));
    expect(cardsIn("Doing")).not.toContain("Tasks/Alpha.md");
  });

  it("refuses a drop on a board that could not be read again, and snaps the card back", async () => {
    // No board arrives to close the gap the drag opened: the refused drop has to close it itself.
    placeCards();
    const user = userEvent.setup();
    const repo = crossRepo();
    render_(repo);
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    repo.failLoadWith = "the vault cannot be read";
    act(() => repo.notify());
    await screen.findByText(/Couldn’t refresh the board/);
    const moved = vi.spyOn(repo, "applyMove");
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);
    await waitFor(() => expect(cardsIn("Doing")).toContain("Tasks/Alpha.md"));
    await user.keyboard("{ }"); // drop it

    await expectNotice(repo, /The board on screen may be out of date/);
    expect(moved).not.toHaveBeenCalled();
    expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("todo");
    await waitFor(() => expect(cardsIn("Todo")).toContain("Tasks/Alpha.md"));
    expect(cardsIn("Doing")).not.toContain("Tasks/Alpha.md");
  });

  it("lets the same drop through once the card matches the lane's rule", async () => {
    placeCards();
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "doing", title: "Doing", filter: "area:research" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "todo", order: 1, area: "research" },
          body: "\n# Alpha\n",
        },
      },
    );
    render_(repo);
    // Matching the rule, Alpha is already drawn twice — in Todo and in the lane. Drag the Todo one.
    await screen.findAllByText("Alpha");
    const todoCol = screen.getByText("Todo").closest("section") as HTMLElement;
    const main = within(todoCol)
      .getByText("Alpha")
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);
    await user.keyboard("{ }");

    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("doing"));
    expect(screen.queryByText(/does not match it/)).toBeNull();
  });

  it("persists the cross-column move on drop (Alpha's status becomes doing)", async () => {
    placeCards();
    const user = userEvent.setup();
    const repo = crossRepo();
    render_(repo);
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);
    await waitFor(() => expect(cardsIn("Doing")).toContain("Tasks/Alpha.md"));
    await user.keyboard("{ }"); // drop
    // The move persisted through the repo: Alpha's status frontmatter is now "doing".
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm.status).toBe("doing"));
  });

  it("Escape mid cross-column drag reverts: the gap clears and the board is unchanged", async () => {
    placeCards();
    const user = userEvent.setup();
    const repo = crossRepo();
    render_(repo);
    const main = (await screen.findByText("Alpha"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);
    await waitFor(() => expect(cardsIn("Doing")).toContain("Tasks/Alpha.md")); // gap open
    await user.keyboard("{Escape}"); // cancel
    // The gap is cleared: Alpha is back in Todo, gone from Doing, and nothing was persisted.
    await waitFor(() => expect(cardsIn("Todo")).toContain("Tasks/Alpha.md"));
    expect(cardsIn("Doing")).not.toContain("Tasks/Alpha.md");
    expect(repo.files.get("Tasks/Alpha.md")!.fm.status).toBe("todo");
  });

  // A placed todo's tile is named by its line's position. A line removed above it while it is being
  // dragged — another pane, a sync pull — hands that position to the line below, and a drop that
  // looked the tile up again would move that other line. The drop carries what was picked up.
  it("will not move the placed todo that slid into the place of the one being dragged", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/First.md": {
        fm: { type: "task", status: "doing", order: 1 },
        body: "\n# First\n\n## Subtasks\n- [ ] alpha\n- [ ] beta [status:: todo]\n- [ ] gamma [status:: todo]\n",
      },
      "Tasks/Echo.md": { fm: { type: "task", status: "doing", order: 2 }, body: "\n# Echo\n" },
    });
    cardY["Tasks/First.md#todo:1"] = 40;
    cardY["Tasks/First.md#todo:2"] = 180;
    cardY["Tasks/First.md"] = 40;
    cardY["Tasks/Echo.md"] = 110;
    render_(repo);
    const main = (await screen.findByText("beta"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    main.focus();
    await user.keyboard("{ }");
    await crossIntoDoing(user);
    await waitFor(() => expect(cardsIn("Doing")).toContain("Tasks/First.md#todo:1"));
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [ ] beta [status:: todo]\n- [ ] gamma [status:: todo]\n";
    act(() => repo.notify());
    await waitFor(() => expect(screen.queryByText("alpha")).toBeNull());
    const before = repo.files.get("Tasks/First.md")!.body;

    await user.keyboard("{ }");

    await expectNotice(repo, /no longer reads "beta"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });

  // A checked line stands in Done whatever it claims, so another writer can change its claim while
  // it is being dragged without moving its tile. The drop replaces the claim the person picked up,
  // and a claim somebody wrote in the meantime is refused rather than overwritten.
  it("will not overwrite a claim somebody changed while the todo was being dragged", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "done", title: "Done" },
          { id: "todo", title: "Todo" },
          { id: "doing", title: "Doing" },
        ],
      },
      {
        "Tasks/First.md": {
          fm: { type: "task", status: "todo", order: 1 },
          body: "\n# First\n\n## Subtasks\n- [x] beta [status:: doing]\n",
        },
      },
    );
    cardY["Tasks/First.md#todo:0"] = 40;
    cardY["Tasks/First.md"] = 40;
    render_(repo);
    const main = (await screen.findByText("beta"))
      .closest(".folia-card")!
      .querySelector(".folia-card-open") as HTMLElement;
    expect(cardsIn("Done")).toContain("Tasks/First.md#todo:0");
    main.focus();
    await user.keyboard("{ }");
    await user.keyboard("{ArrowLeft}");
    // Over its own card's column, which sends the line home: its claim goes, and the claim that
    // write replaces is the one the person picked up.
    await waitFor(() => expect(cardsIn("Todo")).toContain("Tasks/First.md#todo:0"));
    repo.files.get("Tasks/First.md")!.body =
      "\n# First\n\n## Subtasks\n- [x] beta [status:: todo]\n";
    act(() => repo.notify());
    const before = repo.files.get("Tasks/First.md")!.body;

    await user.keyboard("{ }");

    await expectNotice(repo, /now claims "todo" where this write replaces "doing"/);
    expect(repo.files.get("Tasks/First.md")!.body).toBe(before);
  });
});

describe("blocking relationships", () => {
  // History scope "all" (the shipped default) so the relationship history lines are in play.
  function blockRepo() {
    return new FakeRepo(
      config,
      {
        "Tasks/Blocker.md": {
          fm: { type: "task", status: "todo", blocks: ["[[Waiting]]"] },
          body: "\n# Blocker\n",
        },
        "Tasks/Waiting.md": { fm: { type: "task", status: "doing" }, body: "\n# Waiting\n" },
        "Tasks/Loose.md": { fm: { type: "task", status: "todo" }, body: "\n# Loose\n" },
      },
      () => "all",
    );
  }

  const blockSuggestions = (repo: FakeRepo, detail: HTMLElement) =>
    repo
      .suggestOn(within(detail).getByLabelText("Link a card under Blocks"))
      .candidates("x")
      .map((s) => s.text);

  // The detail panel repeats the card's title, so pick the occurrence that is a board tile.
  const cardOf = (title: string) =>
    screen
      .getAllByText(title)
      .map((el) => el.closest(".folia-card"))
      .find((el): el is HTMLElement => el !== null) as HTMLElement;

  it("marks the blocked card and the blocker with distinct chips", async () => {
    render_(blockRepo());
    await screen.findByText("Blocker");
    expect(within(cardOf("Waiting")).getByText("Blocked").closest(".folia-chip")).toHaveClass(
      "folia-chip-danger",
    );
    expect(within(cardOf("Blocker")).getByText("Blocks 1").closest(".folia-chip")).toHaveClass(
      "folia-chip-accent",
    );
    // A card in neither direction stays clean.
    expect(within(cardOf("Loose")).queryByText("Blocked")).toBeNull();
  });

  it("stops marking the pair once the blocker is done", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Blocker.md": {
        fm: { type: "task", status: "done", blocks: ["[[Waiting]]"] },
        body: "\n# Blocker\n",
      },
      "Tasks/Waiting.md": { fm: { type: "task", status: "doing" }, body: "\n# Waiting\n" },
    });
    render_(repo);
    await screen.findByText("Waiting");
    expect(within(cardOf("Waiting")).queryByText("Blocked")).toBeNull();
  });

  it("shows both directions in the detail panel and navigates to the linked card", async () => {
    const user = userEvent.setup();
    render_(blockRepo());
    await user.click(await screen.findByText("Waiting"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByRole("heading", { name: "Blocked by" })).toBeInTheDocument();
    // "Blocked by" is derived, so its rows carry no remove control.
    const row = within(detail).getByRole("button", { name: "Blocker" });
    expect(within(detail).queryByLabelText(/^Remove .* link to/)).toBeNull();
    await user.click(row);
    expect(await screen.findByRole("heading", { name: "Blocker" })).toBeInTheDocument();
  });

  it("adds a blocking link from the detail panel, writing only the blocker's frontmatter", async () => {
    const user = userEvent.setup();
    const repo = blockRepo();
    render_(repo);
    await user.click(await screen.findByText("Loose"));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("Link a card under Blocks");
    await user.type(input, "Waiting{Enter}");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Loose.md")!.fm["blocks"]).toEqual(["[[Waiting]]"]),
    );
    // Only the declaring end is written; the inverse stays derived.
    expect(repo.files.get("Tasks/Waiting.md")!.fm["blocked-by"]).toBeUndefined();
    // Default history scope is "all", so the change is recorded.
    expect(repo.files.get("Tasks/Loose.md")!.body).toContain("Blocks added: [[Waiting]]");
  });

  it("adds the card a picked row names, whatever was typed", async () => {
    const user = userEvent.setup();
    const repo = blockRepo();
    render_(repo);
    await user.click(await screen.findByText("Loose"));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("Link a card under Blocks");
    await user.type(input, "Wai");
    act(() => repo.suggestOn(input).onPick({ text: "Waiting" }));
    await waitFor(() =>
      expect(repo.files.get("Tasks/Loose.md")!.fm["blocks"]).toEqual(["[[Waiting]]"]),
    );
    expect(input).toHaveValue("");
  });

  it("keeps placed inline todos out of the blocking picker — they are lines, not notes", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Waiting.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Waiting\n\n## Subtasks\n- [ ] Write docs [status:: doing]\n",
      },
      "Tasks/Loose.md": { fm: { type: "task", status: "todo" }, body: "\n# Loose\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Loose", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("Link a card under Blocks") as HTMLInputElement;
    const options = blockSuggestions(repo, detail);
    // The subtask's own title is not a link target, and the note that owns it is still offered
    // under its own name — the synthetic card borrows that name and must not make it ambiguous.
    expect(options).toContain("Waiting");
    expect(options).not.toContain("Write docs");
    expect(options.some((o) => o.includes("#todo:"))).toBe(false);

    await user.type(input, "Waiting{Enter}");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Loose.md")!.fm["blocks"]).toEqual(["[[Waiting]]"]),
    );
  });

  it("removes a link the card declares, dropping the key when the last one goes", async () => {
    const user = userEvent.setup();
    const repo = blockRepo();
    render_(repo);
    await user.click(await screen.findByText("Blocker"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Remove Blocks link to Waiting"));
    await waitFor(() =>
      expect(repo.files.get("Tasks/Blocker.md")!.fm).not.toHaveProperty("blocks"),
    );
    expect(repo.files.get("Tasks/Blocker.md")!.body).toContain("Blocks removed: [[Waiting]]");
  });

  it("reads a hand-written blocked-by as the same edge, and says where it is declared", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Blocker.md": { fm: { type: "task", status: "todo" }, body: "\n# Blocker\n" },
      "Tasks/Waiting.md": {
        fm: { type: "task", status: "doing", "blocked-by": ["[[Blocker]]"] },
        body: "\n# Waiting\n",
      },
    });
    render_(repo);
    await screen.findByText("Blocker");
    expect(within(cardOf("Blocker")).getByText("Blocks 1")).toBeInTheDocument();
    // The blocker's own "Blocks" list shows it, but points at where it is declared instead of
    // offering a remove button it could not honour.
    await user.click(screen.getByText("Blocker"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("via blocked-by")).toBeInTheDocument();
    expect(within(detail).queryByLabelText(/^Remove .* link to/)).toBeNull();
  });

  it("shows a target that matches no card as missing rather than dropping it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Loose.md": {
        fm: { type: "task", status: "todo", blocks: ["[[Ghost]]"] },
        body: "\n# Loose\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Loose"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("Ghost")).toHaveClass("folia-link-missing");
    // Nothing on the board is actually waiting, so the tile stays unmarked.
    expect(within(cardOf("Loose")).queryByText(/^Blocks/)).toBeNull();
  });

  it("offers no remove button when both notes state the link, and says why", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Blocker.md": {
        fm: { type: "task", status: "todo", blocks: ["[[Waiting]]"] },
        body: "\n# Blocker\n",
      },
      "Tasks/Waiting.md": {
        fm: { type: "task", status: "doing", "blocked-by": ["[[Blocker]]"] },
        body: "\n# Waiting\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Blocker"));
    const detail = await screen.findByTestId("card-detail");
    // Clearing only this note's `blocks` would leave Waiting's `blocked-by` to re-derive the edge,
    // so the row explains where else it lives instead of offering a button that cannot deliver.
    expect(within(detail).getByText("also via blocked-by")).toBeInTheDocument();
    expect(within(detail).queryByLabelText(/^Remove .* link to/)).toBeNull();
  });

  it("says where a hand-written blocked-by lives, since the derived list cannot edit it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Blocker.md": { fm: { type: "task", status: "todo" }, body: "\n# Blocker\n" },
      "Tasks/Waiting.md": {
        fm: { type: "task", status: "doing", "blocked-by": ["[[Blocker]]"] },
        body: "\n# Waiting\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Waiting"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("from this note")).toBeInTheDocument();
  });

  it("writes the file name, not the displayed title, when a card is picked by title", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Here.md": { fm: { type: "task", status: "todo" }, body: "\n# Here\n" },
      // A file its title does not name: a card from before files were named after their titles.
      "Tasks/04-tune-the-index.md": {
        fm: { type: "task", status: "todo", title: "Tune the search index" },
        body: "",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Here"));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("Link a card under Blocks");
    await user.type(input, "Tune the search index{Enter}");
    // A wikilink binds to the file name, so that is what must land in the property.
    await waitFor(() =>
      expect(repo.files.get("Tasks/Here.md")!.fm["blocks"]).toEqual(["[[04-tune-the-index]]"]),
    );
  });

  it("offers a card under the words its title reads as, and keeps cards titled alike both reachable", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Here.md": { fm: { type: "task", status: "todo" }, body: "" },
      "Tasks/monitor MR1.md": {
        fm: { type: "task", status: "todo", title: "monitor [MR1](https://example.com/1)" },
        body: "",
      },
      // Two cards may share a title: the second is filed under a number, its title in `title`.
      "Tasks/Idea.md": { fm: { type: "task", status: "todo" }, body: "" },
      "Tasks/Idea 1.md": { fm: { type: "task", status: "todo", title: "Idea" }, body: "" },
    });
    render_(repo);
    await user.click(await screen.findByText("Here"));
    const detail = await screen.findByTestId("card-detail");
    const input = within(detail).getByLabelText("Link a card under Blocks");
    // Nothing is offered before something is typed; what is typed is matched by the host.
    const offered = repo
      .suggestOn(input)
      .candidates("i")
      .map((c) => c.text);
    expect(offered).toEqual(expect.arrayContaining(["monitor MR1", "Idea", "Idea 1"]));
    expect(offered).not.toContain("monitor [MR1](https://example.com/1)");
    // A name only one file has is that file's, so "Idea" is the first card and never a guess.
    await user.type(input, "Idea{Enter}");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Here.md")!.fm["blocks"]).toEqual(["[[Idea]]"]),
    );
    await user.type(within(detail).getByLabelText("Link a card under Blocks"), "Idea 1{Enter}");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Here.md")!.fm["blocks"]).toEqual(["[[Idea]]", "[[Idea 1]]"]),
    );
  });

  it("links a card whose file name is shared by its path, not by that ambiguous name", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Here.md": { fm: { type: "task", status: "todo" }, body: "\n# Here\n" },
      // Same file name, different folders — distinguishable only by their titles.
      "Tasks/One/B.md": {
        fm: { type: "task", status: "todo", title: "Keyboard bug" },
        body: "\n",
      },
      "Tasks/Two/B.md": { fm: { type: "task", status: "todo", title: "Mouse bug" }, body: "\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Here"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(
      within(detail).getByLabelText("Link a card under Blocks"),
      "Keyboard bug{Enter}",
    );
    // `[[B]]` would be refused by the board as ambiguous and land dead, so the path is written.
    await waitFor(() =>
      expect(repo.files.get("Tasks/Here.md")!.fm["blocks"]).toEqual(["[[Tasks/One/B]]"]),
    );
    // And it really binds: the blocked card carries the marker.
    expect(within(cardOf("Keyboard bug")).getByText("Blocked")).toBeInTheDocument();
  });

  it("clears every spelling a note gives one link, so the row does not come back", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Blocker.md": {
          fm: { type: "task", status: "todo", blocks: ["[[Waiting]]", "[[Tasks/Waiting]]"] },
          body: "\n# Blocker\n",
        },
        "Tasks/Waiting.md": { fm: { type: "task", status: "doing" }, body: "\n# Waiting\n" },
      },
      () => "all",
    );
    render_(repo);
    await user.click(await screen.findByText("Blocker"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Remove Blocks link to Waiting"));
    await waitFor(() =>
      expect(repo.files.get("Tasks/Blocker.md")!.fm).not.toHaveProperty("blocks"),
    );
  });

  it("offers a card by its path when its file name alone could not reach it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Here.md": { fm: { type: "task", status: "todo" }, body: "\n# Here\n" },
      "Tasks/One/B.md": { fm: { type: "task", status: "todo" }, body: "\n" },
      "Tasks/Two/B.md": { fm: { type: "task", status: "todo" }, body: "\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Here"));
    const detail = await screen.findByTestId("card-detail");
    // Neither the shared file name nor the title (which equals it here) can pick one of the two,
    // so each is offered under its path instead — the one label that names exactly one note.
    expect(blockSuggestions(repo, detail)).toEqual(["Tasks/One/B", "Tasks/Two/B"]);
  });

  it("refuses a link to the card itself, which the board would only drop again", async () => {
    const user = userEvent.setup();
    const repo = blockRepo();
    render_(repo);
    await user.click(await screen.findByText("Loose"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Link a card under Blocks"), "Loose{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Loose.md")!.fm).not.toHaveProperty("blocks"));
  });

  it("writes a single-bracket history line when the target is typed as a wikilink", async () => {
    const user = userEvent.setup();
    const repo = blockRepo();
    render_(repo);
    await user.click(await screen.findByText("Loose"));
    const detail = await screen.findByTestId("card-detail");
    // fireEvent, not user.type: `[` opens a key descriptor in userEvent's typing syntax.
    const input = within(detail).getByLabelText("Link a card under Blocks");
    fireEvent.change(input, { target: { value: "[[Waiting]]" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(repo.files.get("Tasks/Loose.md")!.fm["blocks"]).toEqual(["[[Waiting]]"]),
    );
    expect(repo.files.get("Tasks/Loose.md")!.body).toContain("Blocks added: [[Waiting]]");
    expect(repo.files.get("Tasks/Loose.md")!.body).not.toContain("[[[[");
  });

  it("offers each card once, and drops a title two cards share rather than guess", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Here.md": { fm: { type: "task", status: "todo" }, body: "\n# Here\n" },
      // Two cards, different files, the same displayed title.
      "Tasks/dup-1.md": { fm: { type: "task", status: "todo", title: "Review" }, body: "\n" },
      "Tasks/dup-2.md": { fm: { type: "task", status: "todo", title: "Review" }, body: "\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Here"));
    const detail = await screen.findByTestId("card-detail");
    const options = blockSuggestions(repo, detail);
    // The shared title is not on offer; each file name still is, since those are unambiguous.
    expect(options).not.toContain("Review");
    expect(options).toEqual(expect.arrayContaining(["dup-1", "dup-2"]));
    expect(options).not.toContain("Here"); // the card being edited is never offered
  });

  it("keeps the relationship keys out of the generic property rows and the add form", async () => {
    const user = userEvent.setup();
    render_(blockRepo());
    await user.click(await screen.findByText("Blocker"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).queryByLabelText("Value of blocks")).toBeNull();
    await user.type(within(detail).getByLabelText("New property name"), "blocks");
    expect(within(detail).getByRole("button", { name: "Add property" })).toBeDisabled();
  });
});

describe("unread comments", () => {
  /** The comment line holding `text`, which must carry no unread tint and no new/reply tag. */
  const expectPlainLine = (detail: HTMLElement, text: string) => {
    const li = within(detail).getByText(text).closest("li") as HTMLElement;
    expect(li.className).not.toMatch(/folia-comment-(unread|reply)/);
    expect(li.querySelector(".folia-comment-flag")).toBeNull();
  };
  const conversation = () =>
    new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @rafa:_ mine\n- _2026-06-13 10:00 @agent:_ from the agent\n",
      },
    });
  const asRafa: BoardSettings = { ...DEFAULT_SETTINGS, userName: "rafa" };

  it("flags the tile as a reply when an unread comment follows one of yours", async () => {
    render_(conversation(), asRafa);
    const alpha = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    // Two comments, one of them yours — so only the agent's counts, and it came after yours.
    expect(
      within(alpha).getByLabelText("2 comments, 1 unread comment, a reply to yours"),
    ).toHaveClass("folia-comments-reply");
    // The tile's own name carries it too: it is what a screen reader says for the card's button,
    // which the badge is not part of.
    expect(
      within(alpha).getByRole("button", { name: "Alpha, 1 unread comment, a reply to yours" }),
    ).toBeInTheDocument();
  });

  it("names the tile with its subtask progress before its unread comments", async () => {
    // The bar is drawn beside the tile's button, not inside it, so the button's name is where a
    // screen reader hears how far the card has got.
    render_(
      new FakeRepo(config, {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Alpha\n\n## Subtasks\n- [x] one\n- [ ] two\n\n## Comments\n- _2026-06-13 10:00 @agent:_ hi\n",
        },
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Alpha, 1 of 2 subtasks done, 1 unread comment" }),
    ).toBeInTheDocument();
  });

  it("with no name set nothing is yours, so both comments read as plain unread", async () => {
    render_(conversation());
    const alpha = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    expect(within(alpha).getByLabelText("2 comments, 2 unread comments")).toHaveClass(
      "folia-comments-unread",
    );
  });

  it("opening a card shows the New divider, keeps it for the visit, and quiets the tile", async () => {
    const user = userEvent.setup();
    const box = { current: asRafa };
    renderStateful(conversation(), asRafa, box);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("New")).toBeInTheDocument();
    expect(within(detail).getByText("reply")).toBeInTheDocument();
    expect(within(detail).getByText("@agent")).toBeInTheDocument();

    // The visit records the newest comment as seen...
    await waitFor(() =>
      expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBe("2026-06-13 10:00#1"),
    );
    // ...but the panel keeps showing what was new when it opened — otherwise it would erase the
    // markers in the same breath as showing them.
    expect(within(detail).getByText("New")).toBeInTheDocument();
    // The tile is quiet again.
    const alpha = document.querySelector('.folia-card[data-path="Tasks/Alpha.md"]') as HTMLElement;
    await waitFor(() => expect(within(alpha).getByLabelText("2 comments")).toBeInTheDocument());
  });

  it("never records one card's comments as seen on another when the panel switches cards", async () => {
    const user = userEvent.setup();
    const box = { current: asRafa };
    const repo = new FakeRepo(config, {
      "Tasks/Newer.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Newer\n\n## Comments\n- _2026-06-20 10:00 @agent:_ recent\n",
      },
      "Tasks/Older.md": {
        fm: { type: "task", status: "doing" },
        body: "\n# Older\n\n## Comments\n- _2026-06-13 10:00 @agent:_ ancient\n",
      },
    });
    renderStateful(repo, asRafa, box);
    await user.click(await screen.findByText("Newer"));
    await screen.findByTestId("card-detail");
    await waitFor(() => expect(box.current.commentsSeen["Tasks/Newer.md"]).toBeDefined());

    // Switching cards re-renders the panel while it still holds the previous card's body. If that
    // body reached the marker, Older's older comment would be filed as already read, unseen.
    await user.click(screen.getByText("Older"));
    await waitFor(() => expect(box.current.commentsSeen["Tasks/Older.md"]).toBeDefined());
    expect(box.current.commentsSeen["Tasks/Older.md"]).toBe("2026-06-13 10:00#1");
  });

  it("never hands a comment you just wrote back to you as unread — even with no name set", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
      },
    });
    // No name set — the default. The comment is written unsigned, so nothing in the note says it
    // is the reader's; only the panel knows, because the panel is what typed it.
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "on it{Enter}");
    await within(detail).findByText("on it");
    // The agent's line keeps the marker it opened with; the reader's own line gets none.
    const flags = within(detail).getAllByText("new");
    expect(flags).toHaveLength(1);
    expect(flags[0]?.closest("li")).toHaveTextContent("take a look");
  });

  it("keeps the tile quiet for a comment you wrote unsigned, during the visit and after it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
      },
    });
    const box = { current: DEFAULT_SETTINGS };
    renderStateful(repo, DEFAULT_SETTINGS, box);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await waitFor(() =>
      expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBe("2026-06-13 09:00#1"),
    );
    await user.type(within(detail).getByLabelText("Write a comment"), "on it{Enter}");
    await within(detail).findByText("on it");
    // Unsigned in the note, so to the tile it is nobody's — the marker has to cover it, or the
    // reader's own words light the badge.
    const alpha = document.querySelector('.folia-card[data-path="Tasks/Alpha.md"]') as HTMLElement;
    await waitFor(() => expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBe(`${repo.ts}#1`));
    expect(within(alpha).getByLabelText("2 comments")).toBeInTheDocument();
    // Reopening the card must not tag the reader's own line as new either.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
    await user.click(screen.getByText("Alpha"));
    const again = await screen.findByTestId("card-detail");
    expect(within(again).queryByText("new")).toBeNull();
  });

  it("keeps two comments sent back to back both yours", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
      },
    });
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    // The second Enter lands before the first post's reload has come back.
    const input = within(detail).getByLabelText("Write a comment");
    fireEvent.change(input, { target: { value: "first" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "second" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await within(detail).findByText("second");
    await within(detail).findByText("first");
    const flags = within(detail).getAllByText("new");
    expect(flags).toHaveLength(1);
    expect(flags[0]?.closest("li")).toHaveTextContent("take a look");
  });

  it("still knows a comment is yours after you edit it, or delete the one above it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
      },
    });
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "on it{Enter}");
    const mine = (await within(detail).findByText("on it")).closest("li") as HTMLElement;
    // Edit the reader's own line: the text changes, the ownership must not.
    await user.click(within(mine).getByRole("button", { name: "Edit comment" }));
    const box = within(mine).getByLabelText("Edit comment");
    await user.clear(box);
    await user.type(box, "on it now{Enter}");
    await within(detail).findByText("on it now");
    expect(within(detail).getAllByText("new")).toHaveLength(1);
    expectPlainLine(detail, "on it now");
    // Delete the agent's line above it: the reader's own shifts up one slot, still theirs.
    const theirs = within(detail).getByText("take a look").closest("li") as HTMLElement;
    await user.click(within(theirs).getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(within(detail).queryByText("take a look")).toBeNull());
    expect(within(detail).queryByText("new")).toBeNull();
    expectPlainLine(detail, "on it now");
  });

  it("never claims a line signed by someone else, even with the same words as yours", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ ready?\n",
      },
    });
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "yes{Enter}");
    await within(detail).findByText("yes");
    // The agent answers with the same word while the panel is open; the next reload shows it.
    repo.files.get("Tasks/Alpha.md")!.body += `- _${repo.ts} @agent:_ yes\n`;
    await user.type(within(detail).getByLabelText("Write a comment"), "great{Enter}");
    await within(detail).findByText("great");
    const lines = within(detail)
      .getAllByText("yes")
      .map((el) => el.closest("li") as HTMLElement);
    expect(lines).toHaveLength(2);
    // The reader's unsigned "yes" is theirs; the agent's signed "yes" is a reply to it.
    expect(lines[0]?.querySelector(".folia-comment-flag")).toBeNull();
    expect(lines[1]).toHaveClass("folia-comment-reply");
    expectPlainLine(detail, "great");
  });

  it("keeps two own comments with the same words both yours, and forgets only the one deleted", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
      },
    });
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "ok{Enter}");
    await within(detail).findByText("ok");
    await user.type(within(detail).getByLabelText("Write a comment"), "ok{Enter}");
    await waitFor(() => expect(within(detail).getAllByText("ok")).toHaveLength(2));
    for (const el of within(detail).getAllByText("ok")) {
      const li = el.closest("li") as HTMLElement;
      expect(li.querySelector(".folia-comment-flag")).toBeNull();
    }
    // Delete the first "ok": the second stays the reader's own.
    const first = within(detail).getAllByText("ok")[0]?.closest("li") as HTMLElement;
    await user.click(within(first).getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(within(detail).getAllByText("ok")).toHaveLength(1));
    expectPlainLine(detail, "ok");
  });

  it("keeps a card's read-state when deleting it fails", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
      },
    });
    repo.deleteCard = async () => {
      throw new Error("locked");
    };
    const box = { current: asRafa };
    renderStateful(
      repo,
      { ...asRafa, commentsSeen: { "Tasks/Alpha.md": "2026-06-13 09:00#1" } },
      box,
    );
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByRole("button", { name: "Delete card" }));
    await expectNotice(repo, "locked");
    // The card is still there, its panel still open on it, and so is what the reader had read on it.
    expect(screen.getByTestId("card-detail")).toBeInTheDocument();
    expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBe("2026-06-13 09:00#1");
  });

  it("recognises its own signed comment under a name the grammar rewrites, and leaves it out of the marker", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ take a look\n",
        },
      },
      () => "moves",
      () => "Ana Maria",
    );
    const box = { current: DEFAULT_SETTINGS };
    renderStateful(repo, { ...DEFAULT_SETTINGS, userName: "Ana Maria" }, box);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "on it{Enter}");
    await within(detail).findByText("on it");
    expect(repo.files.get("Tasks/Alpha.md")!.body).toContain(`_${repo.ts} @Ana-Maria:_ on it`);
    // Only the agent's line is new; the reader's own is recognised through its written signature.
    const flags = within(detail).getAllByText("new");
    expect(flags).toHaveLength(1);
    expect(flags[0]?.closest("li")).toHaveTextContent("take a look");
    // A signed own comment stays out of the watermark, so a colleague's line that syncs in later,
    // dated between the two, still counts.
    await waitFor(() =>
      expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBe("2026-06-13 09:00#1"),
    );
    const alpha = document.querySelector('.folia-card[data-path="Tasks/Alpha.md"]') as HTMLElement;
    expect(within(alpha).getByLabelText("2 comments")).toBeInTheDocument();
  });

  it("does not mistake someone else's comment for yours because you typed the same words", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @agent:_ ok\n",
      },
    });
    const box = { current: DEFAULT_SETTINGS };
    renderStateful(repo, DEFAULT_SETTINGS, box);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "ok{Enter}");
    await waitFor(() => expect(within(detail).getAllByText("ok")).toHaveLength(2));
    // The agent's "ok" keeps its tag; the reader's identical "ok" gets none.
    const flags = within(detail).getAllByText("new");
    expect(flags).toHaveLength(1);
    expect(flags[0]?.closest("li")).toHaveTextContent("2026-06-13 09:00");
    // And the marker moved forward rather than being thrown away.
    await waitFor(() => expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBe(`${repo.ts}#1`));
  });

  it("still calls it a reply when the answer lands inside the same minute as yours", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @rafa:_ thoughts?\n- _2026-06-13 09:00 @agent:_ yes\n",
      },
    });
    render_(repo, asRafa);
    const alpha = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    // Timestamps carry no seconds, so an agent answering straight away shares your minute.
    expect(
      within(alpha).getByLabelText("2 comments, 1 unread comment, a reply to yours"),
    ).toBeInTheDocument();
  });

  it("forgets a stale marker when the card's timestamped comments are gone", async () => {
    const user = userEvent.setup();
    const box = { current: asRafa };
    const repo = new FakeRepo(config, {
      "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" },
    });
    // A marker left over from comments that a hand edit has since removed. Kept, it would file a
    // later comment dated before it as already read.
    renderStateful(
      repo,
      { ...asRafa, commentsSeen: { "Tasks/Alpha.md": "2026-06-20 10:00#1" } },
      box,
    );
    await user.click(await screen.findByText("Alpha"));
    await screen.findByTestId("card-detail");
    await waitFor(() => expect(box.current.commentsSeen["Tasks/Alpha.md"]).toBeUndefined());
  });

  it("judges a card never opened against the install baseline, not as fully unread", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      // Both comments predate the baseline: the upgrade case, where nothing should light up.
      "Tasks/Alpha.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Alpha\n\n## Comments\n- _2026-06-13 09:00 @rafa:_ mine\n- _2026-06-13 10:00 @agent:_ from the agent\n",
      },
      // One before, one in the baseline's own minute, one after: only the last is news.
      "Tasks/Beta.md": {
        fm: { type: "task", status: "doing" },
        body: "\n# Beta\n\n## Comments\n- _2026-06-13 10:00 @agent:_ old\n- _2026-06-14 09:00 @agent:_ same minute\n- _2026-06-14 09:01 @agent:_ after the baseline\n",
      },
    });
    const box = { current: asRafa };
    renderStateful(repo, { ...asRafa, commentsBaseline: "2026-06-14 09:00" }, box);
    const alpha = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    expect(within(alpha).getByLabelText("2 comments")).toBeInTheDocument();
    const beta = screen.getByText("Beta").closest(".folia-card") as HTMLElement;
    expect(within(beta).getByLabelText("3 comments, 1 unread comment")).toBeInTheDocument();

    // The panel draws the New rule at the same place the tile counted from...
    await user.click(screen.getByText("Beta"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("New")).toBeInTheDocument();
    expect(within(detail).getAllByText("new")).toHaveLength(1);
    // ...and the visit gives the card a marker of its own, leaving the baseline untouched.
    await waitFor(() =>
      expect(box.current.commentsSeen["Tasks/Beta.md"]).toBe("2026-06-14 09:01#1"),
    );
    expect(box.current.commentsBaseline).toBe("2026-06-14 09:00");
  });

  it("shows no markers once the card has been seen", async () => {
    const user = userEvent.setup();
    render_(conversation(), {
      ...asRafa,
      commentsSeen: { "Tasks/Alpha.md": "2026-06-13 10:00#1" },
    });
    const alpha = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    expect(within(alpha).getByLabelText("2 comments")).toBeInTheDocument();
    await user.click(screen.getByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).queryByText("New")).toBeNull();
  });
});

describe("relationship types beyond blocks", () => {
  const resultOf = normalizeRelationTypes([{ key: "a-result-of", inverse: "results-in" }]);
  const typedRepo = () =>
    new FakeRepo(
      { ...config, relations: resultOf },
      {
        "Tasks/Outcome.md": {
          // The scalar form on purpose: an array never reaches the generic property rows anyway,
          // so only a scalar proves the rows stay out of a declared key.
          fm: { type: "task", status: "done", "a-result-of": "[[Cause]]" },
          body: "\n# Outcome\n",
        },
        "Tasks/Cause.md": { fm: { type: "task", status: "todo" }, body: "\n# Cause\n" },
        "Tasks/Loose.md": { fm: { type: "task", status: "todo" }, body: "\n# Loose\n" },
      },
      () => "all",
    );
  const cardOf = (title: string) =>
    screen
      .getAllByText(title)
      .map((el) => el.closest(".folia-card"))
      .find((el): el is HTMLElement => el !== null) as HTMLElement;

  it("marks both ends with the type's own words, and a done end does not fade a plain link", async () => {
    render_(typedRepo());
    await screen.findByText("Outcome");
    expect(within(cardOf("Outcome")).getByText("A result of 1").closest(".folia-chip")).toHaveClass(
      "folia-chip-muted",
    );
    expect(within(cardOf("Cause")).getByText("Results in 1").closest(".folia-chip")).toHaveClass(
      "folia-chip-muted",
    );
    expect(within(cardOf("Loose")).queryByText(/result/)).toBeNull();
  });

  it("gives every type its own pair of sections in the panel, blocks first", async () => {
    const user = userEvent.setup();
    render_(typedRepo());
    await user.click(await screen.findByText("Cause"));
    const detail = await screen.findByTestId("card-detail");
    const headings = within(detail)
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings.indexOf("Blocks")).toBeLessThan(headings.indexOf("A result of"));
    expect(headings).toEqual(
      expect.arrayContaining(["Blocks", "Blocked by", "A result of", "Results in"]),
    );
    // The derived side names the card that declared it.
    const incoming = within(detail).getByRole("heading", { name: "Results in" })
      .parentElement as HTMLElement;
    expect(within(incoming).getByRole("button", { name: "Outcome" })).toBeInTheDocument();
  });

  it("writes a typed link under its own key and logs it under the type's label", async () => {
    const user = userEvent.setup();
    const repo = typedRepo();
    render_(repo);
    await user.click(await screen.findByText("Loose"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Link a card under A result of"), "Cause{Enter}");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Loose.md")!.fm["a-result-of"]).toEqual(["[[Cause]]"]),
    );
    expect(repo.files.get("Tasks/Loose.md")!.fm["blocks"]).toBeUndefined();
    expect(repo.files.get("Tasks/Loose.md")!.body).toContain("A result of added: [[Cause]]");
    expect(within(cardOf("Loose")).getByText("A result of 1")).toBeInTheDocument();
  });

  it("keeps a type's keys out of the generic property rows and the add form", async () => {
    const user = userEvent.setup();
    render_(typedRepo());
    await user.click(await screen.findByText("Outcome"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).queryByText("a-result-of")).toBeNull();
    await user.type(within(detail).getByPlaceholderText("property"), "results-in");
    expect(within(detail).getByRole("button", { name: "Add property" })).toBeDisabled();
  });

  it("refuses to write a type the board note does not name", async () => {
    const repo = typedRepo();
    await repo.addRelation("Tasks/Loose.md", "depends-on", "Cause");
    expect(repo.files.get("Tasks/Loose.md")!.fm["depends-on"]).toBeUndefined();
    expect(repo.files.get("Tasks/Loose.md")!.body).not.toContain("added");
  });
});

describe("is: and unread: in the search box and chips", () => {
  const asRafa: BoardSettings = { ...DEFAULT_SETTINGS, userName: "rafa" };
  const mixedRepo = () =>
    new FakeRepo(config, {
      "Tasks/Blocker.md": {
        fm: { type: "task", status: "todo", blocks: ["[[Waiting]]"] },
        body: "\n# Blocker\n",
      },
      "Tasks/Waiting.md": { fm: { type: "task", status: "doing" }, body: "\n# Waiting\n" },
      "Tasks/Chatty.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Chatty\n\n## Comments\n- _2026-06-13 09:00 @rafa:_ mine\n- _2026-06-13 10:00 @agent:_ reply\n",
      },
      "Tasks/Quiet.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Quiet\n\n## Comments\n- _2026-06-13 10:00 @agent:_ news\n",
      },
    });
  const visible = (title: string) => screen.queryByText(title) !== null;

  it("the Blocked chip narrows the board to cards wearing the marker", async () => {
    const user = userEvent.setup();
    render_(mixedRepo(), asRafa);
    await screen.findByText("Blocker");
    await user.click(screen.getByRole("button", { name: "Blocked" }));
    expect(screen.getByLabelText("Search cards")).toHaveValue("is:blocked");
    expect(visible("Waiting")).toBe(true);
    expect(visible("Blocker")).toBe(false);
    expect(visible("Chatty")).toBe(false);
    expect(screen.getByText("1 of 4")).toBeInTheDocument();
  });

  it("is:unblocked and is:blocking answer from the same counts", async () => {
    const user = userEvent.setup();
    render_(mixedRepo(), asRafa);
    await screen.findByText("Blocker");
    const search = screen.getByLabelText("Search cards");
    await user.type(search, "is:unblocked");
    expect(visible("Waiting")).toBe(false);
    expect(visible("Blocker")).toBe(true);
    expect(visible("Quiet")).toBe(true);
    await user.clear(search);
    await user.type(search, "is:blocking");
    expect(visible("Blocker")).toBe(true);
    expect(visible("Waiting")).toBe(false);
  });

  it("the Unread chip narrows to what the reader has not read; unread:replies to answers", async () => {
    const user = userEvent.setup();
    render_(mixedRepo(), asRafa);
    await screen.findByText("Chatty");
    await user.click(screen.getByRole("button", { name: "Unread" }));
    expect(screen.getByLabelText("Search cards")).toHaveValue("unread:comments");
    expect(visible("Chatty")).toBe(true);
    expect(visible("Quiet")).toBe(true);
    expect(visible("Blocker")).toBe(false);
    const search = screen.getByLabelText("Search cards");
    await user.clear(search);
    await user.type(search, "unread:replies");
    expect(visible("Chatty")).toBe(true);
    expect(visible("Quiet")).toBe(false);
  });

  it("keeps the card you open on the filtered board until you close it", async () => {
    const user = userEvent.setup();
    const box = { current: asRafa };
    renderStateful(mixedRepo(), asRafa, box);
    await screen.findByText("Chatty");
    await user.click(screen.getByRole("button", { name: "Unread" }));
    expect(screen.getByText("2 of 4")).toBeInTheDocument();
    await user.click(screen.getByText("Chatty"));
    const detail = await screen.findByTestId("card-detail");
    // Opening really marks the comments seen…
    await waitFor(() => expect(box.current.commentsSeen["Tasks/Chatty.md"]).toBeDefined());
    // …yet the tile stays put and the count does not drop while the panel is open.
    expect(screen.getByText("2 of 4")).toBeInTheDocument();
    expect(screen.getAllByText("Chatty").some((el) => el.closest(".folia-card"))).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(detail).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("1 of 4")).toBeInTheDocument());
    expect(screen.queryByText("Chatty")).toBeNull();
  });

  it("a column lane can filter on unread — it then shows each reader their own set", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [...config.columns, { id: "inbox", title: "Inbox", filter: "unread:comments" }],
      },
      {
        "Tasks/Quiet.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Quiet\n\n## Comments\n- _2026-06-13 10:00 @agent:_ news\n",
        },
        "Tasks/Silent.md": { fm: { type: "task", status: "todo" }, body: "\n# Silent\n" },
      },
    );
    render_(repo, asRafa);
    const inbox = (await screen.findByText("Inbox")).closest("section") as HTMLElement;
    expect(within(inbox).getByText("Quiet")).toBeInTheDocument();
    expect(within(inbox).queryByText("Silent")).toBeNull();
  });

  it("suggests is: and unread: values once the key is typed", async () => {
    const repo = mixedRepo();
    render_(repo, asRafa);
    await screen.findByText("Blocker");
    const source = repo.suggestOn(screen.getByLabelText("Search cards"));
    expect(source.candidates("is:").map((s) => s.text)).toContain("is:unblocked");
    expect(source.candidates("unread:r").map((s) => s.text)).toContain("unread:replies");
  });
});

describe("the detail panel reads links the way the board does", () => {
  it("binds a folder-qualified subcard link, as the board nests it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Parent.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Parent\n\n## Subtasks\n- [ ] [[Tasks/Sub/Child]]\n",
      },
      "Tasks/Sub/Child.md": { fm: { type: "task", status: "todo" }, body: "\n# Child\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Parent"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByRole("button", { name: "Child" })).toHaveClass("folia-link");
    expect(within(detail).getByRole("combobox", { name: /^Column for/ })).toBeEnabled();
  });

  it("refuses a basename two cards share, as the board does", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Parent.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Parent\n\n## Subtasks\n- [ ] [[Child]]\n",
      },
      "Tasks/A/Child.md": { fm: { type: "task", status: "todo" }, body: "\n# Child\n" },
      "Tasks/B/Child.md": { fm: { type: "task", status: "todo" }, body: "\n# Child\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Parent"));
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByText("Child")).toHaveClass("folia-link-missing");
    expect(within(detail).getByRole("combobox", { name: /^Column for/ })).toBeDisabled();
  });
});

describe("the detail panel reports a failed write", () => {
  it("keeps a subcard's typed title in its box when adding it fails, with the reason under it", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const add = vi.spyOn(repo, "addSubcard").mockRejectedValueOnce(new Error("disk is full"));
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const box = within(detail).getByLabelText("Add a subcard");
    await user.type(box, "Child{Enter}");
    // What was typed is a card's title: it stays where it was typed, the reason beside it.
    expect(await within(detail).findByRole("alert")).toHaveTextContent("Not saved: disk is full");
    expect(box).toHaveValue("Child");
    expect(repo.notices).toEqual([]);
    // Enter again is the retry, and only then does the box let go of the text.
    await user.type(box, "{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("[[Child]]"));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(within(detail).queryByRole("alert")).toBeNull();
    expect(add).toHaveBeenCalledTimes(2);
  });

  /** Todo · Research (a lane on `area:research`) · Done, holding one card that fails the rule. */
  const lanedRepo = () =>
    new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
          { id: "done", title: "Done" },
        ],
      },
      { "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" } },
    );

  it("gives a card added through the detail flow what the lane's rule names, and says so first", async () => {
    const user = userEvent.setup();
    const repo = lanedRepo();
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "detail" });
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    await user.click(screen.getByLabelText("Add card to Research"));
    const detail = await screen.findByTestId("card-detail");
    const title = within(detail).getByLabelText("New card title");
    expect(title).toHaveAccessibleDescription("Added with area research");
    await user.type(title, "Survey");
    await user.click(within(detail).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(repo.files.get("Tasks/Survey.md")?.fm["area"]).toBe("research"));
    expect(repo.files.get("Tasks/Survey.md")?.fm["status"]).toBe("research");
  });

  it("refuses the panel's own Status field when the target column is a lane", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "todo", area: "home" },
          body: "\n# Alpha\n",
        },
      },
    );
    render_(repo);
    await user.click(await screen.findByText("Alpha", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");

    await user.selectOptions(within(detail).getByLabelText("Status"), "research");

    await expectNotice(repo, /does not match it/);
    expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("todo");
    // The field goes back to what the note says rather than keeping the refused pick.
    await waitFor(() => expect(within(detail).getByLabelText("Status")).toHaveValue("todo"));
  });

  it("refuses giving a subcard a lane's column from the panel", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/Root.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Root\n\n## Subtasks\n- [ ] [[Kid]]\n",
        },
        "Tasks/Kid.md": { fm: { type: "task", area: "home" }, body: "\n# Kid\n" },
      },
    );
    render_(repo);
    await user.click(await screen.findByText("Root", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");

    await user.selectOptions(
      await within(detail).findByLabelText("Column for [[Kid]]"),
      "research",
    );

    await expectNotice(repo, /does not match it/);
    expect(repo.files.get("Tasks/Kid.md")?.fm["status"]).toBeUndefined();
    await waitFor(() =>
      expect(within(detail).getByLabelText("Column for [[Kid]]")).toHaveValue(""),
    );
  });

  it("does not claim a card is done when the done column refused it", async () => {
    const user = userEvent.setup();
    // A board whose Done column carries a rule: marking a card done writes nothing, so the toast
    // must be the refusal and never the cheerful "— done!".
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "done", title: "Done", filter: "priority:high" },
        ],
      },
      { "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" } },
    );
    render_(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    await user.click(screen.getByLabelText('Mark "Alpha" done'));

    await expectNotice(repo, /does not match it/);
    expect(screen.queryByText(/— done!/)).toBeNull();
    expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("todo");
  });

  it("still deletes an empty column when every other column is a lane", async () => {
    const user = userEvent.setup();
    // Nothing to rehome means no neighbour is needed: refusing here would be a column that cannot
    // be deleted for a reason that does not apply to it.
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
        ],
      },
      {
        "Tasks/Alpha.md": { fm: { type: "task", status: "research", area: "research" }, body: "" },
      },
    );
    render_(repo);
    await screen.findByText("Research");

    await user.click(screen.getByLabelText("Column options for Todo"));
    await user.click(await screen.findByRole("menuitem", { name: /Delete column/ }));

    await waitFor(() => expect(screen.queryByText("Todo")).toBeNull());
    expect(repo.confirms).toMatchObject([{ title: "Delete column", cta: "Delete" }]);
  });

  it("refuses to give a checklist line a column a lane would not draw it in", async () => {
    const user = userEvent.setup();
    // A placed checklist line stands in a column exactly as a card does, so the same rule holds:
    // a bare line carries no `area`, so the Research lane would never draw it.
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "area:research" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Alpha.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Alpha\n\n## Subtasks\n- [ ] Buy soil\n",
        },
      },
    );
    const before = repo.files.get("Tasks/Alpha.md")?.body;
    render_(repo);
    await user.click(await screen.findByText("Alpha", { selector: ".folia-card-title" }));
    const detail = await screen.findByTestId("card-detail");

    await user.selectOptions(
      await within(detail).findByLabelText("Column for Buy soil"),
      "research",
    );

    await expectNotice(repo, /does not match it/);
    expect(repo.files.get("Tasks/Alpha.md")?.body).toBe(before);
    await waitFor(() =>
      expect(within(detail).getByLabelText("Column for Buy soil")).toHaveValue(""),
    );
  });

  // The lane judges the line actually being moved. A line added above since the board was drawn
  // leaves the board's tile at that index belonging to a different todo, and a rule read from the
  // other one's words would wave through — or refuse — on somebody else's account.
  it("judges the lane on the line the panel is moving, not the tile at that index", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "chosen", title: "Chosen", filter: "Alpha" },
          { id: "done", title: "Done" },
        ],
      },
      {
        // The card sits in Done, so a line claiming Todo is drawn as a tile of its own there.
        "Tasks/Card.md": {
          fm: { type: "task", status: "done" },
          body: "\n# Card\n\n## Subtasks\n- [ ] Alpha [status:: todo]\n",
        },
      },
    );
    render_(repo);
    const tile = await screen.findByText("Card", { selector: ".folia-card-title" });
    // A second todo lands above Alpha, so index 0 is Beta on the note and still Alpha on the board.
    repo.files.get("Tasks/Card.md")!.body =
      "\n# Card\n\n## Subtasks\n- [ ] Beta [status:: todo]\n- [ ] Alpha [status:: todo]\n";
    await user.click(tile);
    const detail = await screen.findByTestId("card-detail");
    const before = repo.files.get("Tasks/Card.md")!.body;

    await user.selectOptions(await within(detail).findByLabelText("Column for Beta"), "chosen");

    // The lane's rule is the word "Alpha", which Beta does not match — judged on Beta, not on the
    // tile the board still has at index 0.
    await expectNotice(repo, /does not match it/);
    expect(repo.files.get("Tasks/Card.md")!.body).toBe(before);
  });

  // And judged as the tile it will BE: a placed todo inherits its card's context and name, so a
  // lane reading either must see them, or it would refuse the very line it is about to draw.
  it("judges that line as the tile the board will draw, context and all", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "work", title: "Work", filter: "context:Work" },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/Work/Card.md": {
          fm: { type: "task", status: "done" },
          body: "\n# Card\n\n## Subtasks\n- [ ] Alpha [status:: todo]\n",
        },
      },
    );
    render_(repo);
    // The card itself matches the lane too, so it is drawn twice; either tile opens the same panel.
    const [tile] = await screen.findAllByText("Card", { selector: ".folia-card-title" });
    // Reworded elsewhere, so the board's tile at index 0 is no longer this line by its words.
    repo.files.get("Tasks/Work/Card.md")!.body =
      "\n# Card\n\n## Subtasks\n- [ ] Beta [status:: todo]\n";
    await user.click(tile!);
    const detail = await screen.findByTestId("card-detail");

    await user.selectOptions(await within(detail).findByLabelText("Column for Beta"), "work");

    // The line lives in a note under `Work/`, so the lane's rule holds and the claim is written.
    await waitFor(() =>
      expect(repo.files.get("Tasks/Work/Card.md")!.body).toContain("- [ ] Beta [status:: work]"),
    );
    expect(screen.queryByText(/does not match it/)).toBeNull();
  });

  it("rehomes a deleted column's cards to a plain column, never into a lane", async () => {
    const user = userEvent.setup();
    // Deleting Todo would otherwise hand its cards to its neighbour, Research — a lane whose rule
    // Alpha fails, which is exactly the status nothing may write.
    const repo = lanedRepo();
    render_(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    await user.click(screen.getByLabelText("Column options for Todo"));
    await user.click(await screen.findByRole("menuitem", { name: /Delete column/ }));

    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("done"));
  });

  it("keeps the column and its cards when the delete is cancelled", async () => {
    const user = userEvent.setup();
    const repo = lanedRepo();
    repo.answerConfirm = () => false;
    render_(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    await user.click(screen.getByLabelText("Column options for Todo"));
    await user.click(await screen.findByRole("menuitem", { name: /Delete column/ }));

    await waitFor(() => expect(repo.confirms).toHaveLength(1));
    expect(repo.confirms[0]?.message).toContain('"Todo"');
    expect(repo.config.columns.some((c) => c.id === "todo")).toBe(true);
    expect(repo.files.get("Tasks/Alpha.md")?.fm["status"]).toBe("todo");
  });

  it("adds a card to a lane already carrying what the lane's rule names, so the lane draws it", async () => {
    const user = userEvent.setup();
    // Research is filled by `area:research`. The added card is written with that area — the rule's
    // own spelling — and the composer says so before anything is written.
    const repo = lanedRepo();
    render_(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    await user.click(screen.getByLabelText("Add card to Research"));
    const title = screen.getByLabelText("New card title");
    expect(title).toHaveAccessibleDescription("Added with area research");
    await user.type(title, "Survey{Enter}");

    await waitFor(() => expect(repo.files.get("Tasks/Survey.md")?.fm["area"]).toBe("research"));
    const research = screen
      .getAllByTestId("column")
      .find((c) => c.getAttribute("data-column") === "research")!;
    expect(
      await within(research).findByText("Survey", { selector: ".folia-card-title" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/does not match it/)).not.toBeInTheDocument();
  });

  it("judges lanes that read the reader or Your name without tripping over a card that has no note yet", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "unseen", title: "Unseen", filter: "unread:comments" },
          { id: "seen", title: "Seen", filter: "unread:none" },
          { id: "mine", title: "Mine", filter: "assignee:me" },
        ],
      },
      { "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" } },
    );
    const { unmount } = render_(repo);
    await screen.findAllByText("Alpha", { selector: ".folia-card-title" });
    // A new card has nothing unread, so it can join `unread:none` and never `unread:comments`.
    expect(screen.queryByLabelText("Add card to Unseen")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Add card to Seen")).toBeInTheDocument();
    // With no name set, `assignee:me` cannot be judged, and what cannot be judged is not refused.
    expect(screen.getByLabelText("Add card to Mine")).toBeInTheDocument();
    unmount();

    const user = userEvent.setup();
    render_(repo, { ...DEFAULT_SETTINGS, userName: "Rafa" });
    await screen.findAllByText("Alpha", { selector: ".folia-card-title" });
    await user.click(screen.getByLabelText("Add card to Mine"));
    expect(screen.getByLabelText("New card title")).toHaveAccessibleDescription(
      "Added with assignee Rafa",
    );
  });

  it("keeps a lane's add control when only the title can meet its rule, and a refused title typed", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "plans", title: "Plans", filter: "roadmap" },
        ],
      },
      { "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" } },
    );
    render_(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    await user.click(screen.getByLabelText("Add card to Plans"));
    await user.type(screen.getByLabelText("New card title"), "Groceries{Enter}");
    await expectNotice(repo, /does not match it/);
    expect(repo.files.has("Tasks/Groceries.md")).toBe(false);
    // The composer stays open with what was typed, so the title can be fixed rather than retyped.
    const title = screen.getByLabelText("New card title");
    expect(title).toHaveValue("Groceries");

    await user.clear(title);
    await user.type(title, "Roadmap launch{Enter}");
    await waitFor(() => expect(repo.files.has("Tasks/Roadmap launch.md")).toBe(true));
  });

  it("offers no add-card control on a lane an added card could never join, and names its rule", async () => {
    // `is:blocked` reads a relationship, which nothing typed into a composer can give a card. The
    // control would only ever end in a refusal, so the lane says how it fills instead.
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "stuck", title: "Stuck", filter: "is:blocked" },
        ],
      },
      { "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" } },
    );
    render_(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });

    expect(screen.queryByLabelText("Add card to Stuck")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Add card to Todo")).toBeInTheDocument();
    const stuck = screen
      .getAllByTestId("column")
      .find((c) => c.getAttribute("data-column") === "stuck")!;
    expect(within(stuck).getByText("is:blocked", { selector: "code" })).toBeInTheDocument();
    // Empty, it says so once: the rule line, not a "No matches" above it as well.
    expect(within(stuck).queryByText("No matches")).not.toBeInTheDocument();
  });

  it("keeps the typed title in the create form when the card cannot be written, with the reason under it", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const create = vi
      .spyOn(repo, "createCard")
      .mockRejectedValueOnce(new Error("folder is read-only"));
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "detail" });
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Add card to Done"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("New card title"), "Doomed");
    await user.click(within(detail).getByRole("button", { name: "Create" }));
    // The reason sits beside the text it is about, and stays there; it is not a notice that fades.
    expect(await within(detail).findByRole("alert")).toHaveTextContent(
      "Not saved: folder is read-only",
    );
    expect(repo.notices).toEqual([]);
    expect(within(detail).getByLabelText("New card title")).toHaveValue("Doomed");
    expect(within(detail).getByRole("button", { name: "Create" })).toBeEnabled();
    // Sending it again, unchanged, is the retry.
    await user.click(within(detail).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(repo.files.has("Tasks/Doomed.md")).toBe(true));
    expect(create).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("heading", { name: "Doomed" })).toBeInTheDocument();
  });
});

describe("an open detail panel follows its note", () => {
  it("shows a comment that arrived from elsewhere", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await within(detail).findByText("hi there");
    const file = repo.files.get("Tasks/Alpha.md")!;
    file.body += "- _2026-06-13 10:00 @agent:_ from outside\n";
    repo.notify();
    expect(await within(detail).findByText("from outside")).toBeInTheDocument();
  });

  it("keeps a description draft and a half-written comment, and says the note moved on", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByLabelText("Edit description"));
    const editor = within(detail).getByLabelText("Edit description") as HTMLTextAreaElement;
    await user.type(editor, " and more");
    await user.type(within(detail).getByLabelText("Write a comment"), "half a thought");
    const file = repo.files.get("Tasks/Alpha.md")!;
    file.body = file.body.replace("Desc A", "Desc B");
    repo.notify();
    expect(await within(detail).findByRole("status")).toHaveTextContent(/changed in the note/);
    expect(editor).toHaveValue("Desc A and more");
    expect(within(detail).getByLabelText("Write a comment")).toHaveValue("half a thought");
    await user.click(within(detail).getByRole("button", { name: "Revert" }));
    expect(await within(detail).findByText("Desc B")).toBeInTheDocument();
    expect(within(detail).getByLabelText("Write a comment")).toHaveValue("half a thought");
  });

  it("keeps an inline comment edit on its comment when the one above it is removed elsewhere", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Two.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Two\n\n## Comments\n- _2026-06-13 09:00:_ first\n- _2026-06-13 09:05:_ second\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Two"));
    const detail = await screen.findByTestId("card-detail");
    await within(detail).findByText("second");
    await user.click(within(detail).getAllByRole("button", { name: "Edit comment" })[1]!);
    await user.type(within(detail).getByRole("textbox", { name: "Edit comment" }), " edited");
    const file = repo.files.get("Tasks/Two.md")!;
    file.body = file.body.replace("- _2026-06-13 09:00:_ first\n", "");
    repo.notify();
    await waitFor(() => expect(within(detail).queryByText("first")).not.toBeInTheDocument());
    expect(within(detail).getByRole("textbox", { name: "Edit comment" })).toHaveValue(
      "second edited",
    );
    await user.keyboard("{Enter}");
    await waitFor(() => expect(file.body).toContain("- _2026-06-13 09:05:_ second edited"));
    expect(file.body).not.toContain("first");
  });
});

describe("the card's one Title field", () => {
  it("retitles the card from the panel: the file follows, and `title` is kept only while the file name cannot hold the title", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const field = () => within(detail).getByLabelText("Title") as HTMLInputElement;
    expect(field()).toHaveValue("Alpha");
    // The file is named after the title, so there is nothing to say about the file.
    expect(within(detail).queryByText(/^File:/)).not.toBeInTheDocument();

    await user.clear(field());
    await user.type(field(), "Alpha, shown{Enter}");
    await waitFor(() => expect(repo.files.has("Tasks/Alpha, shown.md")).toBe(true));
    expect(repo.files.has("Tasks/Alpha.md")).toBe(false);
    expect(repo.files.get("Tasks/Alpha, shown.md")!.fm).not.toHaveProperty("title");
    expect(await screen.findByRole("heading", { name: "Alpha, shown" })).toBeInTheDocument();
    expect(within(detail).queryByText(/^File:/)).not.toBeInTheDocument();

    // A title the file name cannot spell is kept whole in `title`, and the panel says what the
    // file is called instead.
    await user.clear(field());
    await user.type(field(), "Alpha: shown?{Enter}");
    await waitFor(() => expect(repo.files.has("Tasks/Alpha shown.md")).toBe(true));
    expect(repo.files.get("Tasks/Alpha shown.md")!.fm["title"]).toBe("Alpha: shown?");
    expect(await screen.findByRole("heading", { name: "Alpha: shown?" })).toBeInTheDocument();
    await waitFor(() => expect(field()).toHaveValue("Alpha: shown?"));
    expect(within(detail).getByText("File: Alpha shown.md")).toBeInTheDocument();
    // The key has its own control, so the generic property rows must not offer it a second time.
    expect(within(detail).queryByLabelText("Value of title")).not.toBeInTheDocument();

    // And `title` goes again, on its own, once the file name can hold the title.
    await user.clear(field());
    await user.type(field(), "Alpha{Enter}");
    await waitFor(() => expect(repo.files.has("Tasks/Alpha.md")).toBe(true));
    expect(repo.files.get("Tasks/Alpha.md")!.fm).not.toHaveProperty("title");
    await waitFor(() => expect(within(detail).queryByText(/^File:/)).not.toBeInTheDocument());
  });

  it("offers no file name field, no override, no resulting title and no explanation of it", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    const card = (await screen.findByText("Alpha")).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /Override card title/ })).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: "Open details" }));
    const detail = await screen.findByTestId("card-detail");
    await within(detail).findByText("hi there");
    for (const label of ["File name", "Override card title"])
      expect(within(detail).queryByLabelText(label), label).toBeNull();
    for (const text of ["File name", "Override card title", "Resulting display title"])
      expect(within(detail).queryByText(text), text).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Why this title?" })).toBeNull();
    expect(within(detail).getAllByLabelText("Title")).toHaveLength(1);
  });

  it("puts an emptied Title field back to the card's title rather than writing a blank one", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    const rename = vi.spyOn(repo, "renameCard");
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const field = within(detail).getByLabelText("Title");
    await user.clear(field);
    await user.type(field, "   {Enter}");
    await waitFor(() => expect(field).toHaveValue("Alpha"));
    expect(rename).not.toHaveBeenCalled();
    expect(repo.files.has("Tasks/Alpha.md")).toBe(true);
  });
});

describe("the detail panel keeps its drafts when a write fails or the note moves on", () => {
  it("a failed description save keeps the editor open with the draft in place", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.setDescription = async () => {
      throw new Error("note is locked");
    };
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByLabelText("Edit description"));
    await user.type(within(detail).getByLabelText("Edit description"), " kept");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    await expectNotice(repo, "note is locked");
    expect(within(detail).getByLabelText("Edit description")).toHaveValue("Desc A kept");
    expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("Desc A");
  });

  it("an untouched inline comment edit does not write over a change that arrived from elsewhere", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await within(detail).findByText("hi there");
    await user.click(within(detail).getByRole("button", { name: "Edit comment" }));
    const file = repo.files.get("Tasks/Alpha.md")!;
    file.body = file.body.replace("hi there", "hi there, rewritten outside");
    repo.notify();
    await waitFor(() => expect(file.body).toContain("rewritten outside"));
    await user.click(within(detail).getByRole("heading", { name: "Alpha" }));
    await waitFor(() =>
      expect(within(detail).queryByRole("textbox", { name: "Edit comment" })).toBeNull(),
    );
    expect(file.body).toContain("hi there, rewritten outside");
  });
});

describe("the Title field on a board that reads titles from headings", () => {
  it("shows the heading as the title, says what the file is called, and writes a retitle back to the heading", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(
      { ...config, titleMode: "heading" },
      {
        "Tasks/Notes.md": {
          fm: { type: "task", status: "todo" },
          body: "\n# Notes from the kickoff\n\nBody.\n",
        },
      },
    );
    render_(repo);
    await user.click(await screen.findByText("Notes from the kickoff"));
    const detail = await screen.findByTestId("card-detail");
    const field = within(detail).getByLabelText("Title");
    expect(field).toHaveValue("Notes from the kickoff");
    expect(within(detail).getByText("File: Notes.md")).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "Kickoff notes{Enter}");
    expect(await screen.findByRole("heading", { name: "Kickoff notes" })).toBeInTheDocument();
    expect(repo.files.get("Tasks/Notes.md")!.body).toBe("\n# Kickoff notes\n\nBody.\n");
  });
});

describe("the detail panel hands text back when a small write fails", () => {
  it("a failed comment post puts the comment back in the box", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.addComment = async () => {
      throw new Error("cannot write");
    };
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "long thought{Enter}");
    await expectNotice(repo, "cannot write");
    await waitFor(() =>
      expect(within(detail).getByLabelText("Write a comment")).toHaveValue("long thought"),
    );
  });

  it("a description save that lands after more typing leaves the editor open with the new words", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    let release: () => void = () => {};
    const origSet = repo.setDescription.bind(repo);
    repo.setDescription = async (path: string, text: string) => {
      await new Promise<void>((r) => {
        release = r;
      });
      return origSet(path, text);
    };
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByLabelText("Edit description"));
    const editor = within(detail).getByLabelText("Edit description");
    // A trailing newline: the note stores the description trimmed, and the editor must not read
    // that difference as the note having moved on.
    await user.type(editor, " one{Enter}");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    await user.type(editor, "two");
    release();
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("Desc A one"));
    expect(within(detail).getByLabelText("Edit description")).toHaveValue("Desc A one\ntwo");
    expect(within(detail).queryByRole("status")).toBeNull();
  });

  it("keeps an inline edit on its own comment among same-minute comments when one is removed elsewhere", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Two.md": {
        fm: { type: "task", status: "todo" },
        body: "\n# Two\n\n## Comments\n- _2026-06-13 09:00 @alex:_ first\n- _2026-06-13 09:00 @alex:_ second\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Two"));
    const detail = await screen.findByTestId("card-detail");
    await within(detail).findByText("second");
    await user.click(within(detail).getAllByRole("button", { name: "Edit comment" })[0]!);
    await user.type(within(detail).getByRole("textbox", { name: "Edit comment" }), " edited");
    const file = repo.files.get("Tasks/Two.md")!;
    file.body = file.body.replace("- _2026-06-13 09:00 @alex:_ first\n", "");
    repo.notify();
    await waitFor(() => expect(within(detail).queryByText("first")).not.toBeInTheDocument());
    // The comment under edit is gone, so its editor goes with it rather than land on "second".
    expect(within(detail).queryByRole("textbox", { name: "Edit comment" })).toBeNull();
    expect(file.body).toContain("- _2026-06-13 09:00 @alex:_ second\n");
  });
});

describe("an open detail panel survives a read it could not complete", () => {
  it("keeps the panel and its drafts when a body read fails", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "still here");
    let failed = 0;
    repo.readBody = async () => {
      failed++;
      throw new Error("mid-rewrite");
    };
    repo.notify();
    await waitFor(() => expect(failed).toBeGreaterThan(0));
    expect(screen.getByTestId("card-detail")).toBeInTheDocument();
    expect(within(detail).getByLabelText("Write a comment")).toHaveValue("still here");
    expect(within(detail).getByText("Desc A")).toBeInTheDocument();
  });

  it("keeps a property value being typed when that key changes in the note", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const field = within(detail).getByLabelText("Value of area");
    await user.clear(field);
    await user.type(field, "garden");
    repo.files.get("Tasks/Alpha.md")!.fm["area"] = "office";
    repo.notify();
    await waitFor(() => expect(within(detail).getByLabelText("Priority")).toBeInTheDocument());
    expect(within(detail).getByLabelText("Value of area")).toHaveValue("garden");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["area"]).toBe("garden"));
  });
});

describe("the detail panel's reads and field writes stay with their card", () => {
  it("a slow write on one card does not put that card's body on the card opened next", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    let release: () => void = () => {};
    const origAdd = repo.addTodo.bind(repo);
    repo.addTodo = async (path: string, text: string) => {
      await new Promise<void>((r) => {
        release = r;
      });
      return origAdd(path, text);
    };
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    let detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Add a subtask"), "slow todo{Enter}");
    await user.click(within(detail).getByRole("button", { name: "Beta" }));
    await screen.findByRole("heading", { name: "Beta" });
    // Opening another card is a new panel: re-read the live one, the old node is gone.
    detail = await screen.findByTestId("card-detail");
    // Hold the board reload that follows the write, so the window in which Alpha's own re-read
    // lands on the panel now showing Beta stays open long enough to look at.
    let releaseLoad: () => void = () => {};
    const origLoad = repo.loadBoard.bind(repo);
    let reads = 0;
    const origRead = repo.readBody.bind(repo);
    repo.readBody = async (path: string) => {
      reads++;
      return origRead(path);
    };
    repo.loadBoard = async () => {
      await new Promise<void>((r) => {
        releaseLoad = r;
      });
      return origLoad();
    };
    release();
    await waitFor(() => expect(reads).toBeGreaterThan(0));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("slow todo"));
    expect(within(detail).queryByText("first todo")).toBeNull();
    expect(within(detail).queryByText("slow todo")).toBeNull();
    releaseLoad();
    await screen.findByRole("heading", { name: "Beta" });
  });

  it("a failed property write keeps the typed value in its field", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.setFrontmatter = async () => {
      throw new Error("frontmatter locked");
    };
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const field = within(detail).getByLabelText("Value of area");
    await user.clear(field);
    await user.type(field, "garden{Enter}");
    await expectNotice(repo, "frontmatter locked");
    expect(within(detail).getByLabelText("Value of area")).toHaveValue("garden");
  });
});

describe("a field draft belongs to the card it was typed on", () => {
  it("does not carry a Title draft over to the next card opened", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Title"), " shown");
    // Leaving the field for another card commits it, to the card it was typed on.
    await user.click(screen.getByText("Gamma"));
    await screen.findByRole("heading", { name: "Gamma" });
    const gammaDetail = await screen.findByTestId("card-detail");
    expect(within(gammaDetail).getByLabelText("Title")).toHaveValue("Gamma");
    await user.click(within(gammaDetail).getByLabelText("Title"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(repo.files.has("Tasks/Alpha shown.md")).toBe(true));
    expect(repo.files.has("Tasks/Gamma.md")).toBe(true);
    expect(repo.files.get("Tasks/Gamma.md")!.fm["title"]).toBeUndefined();
  });

  it("a blank title key written by hand still has a row it can be removed from", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Blank.md": { fm: { type: "task", status: "todo", title: "" }, body: "\n# Blank\n" },
    });
    render_(repo);
    await user.click(await screen.findByText("Blank"));
    const detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Remove title"));
    await waitFor(() => expect("title" in repo.files.get("Tasks/Blank.md")!.fm).toBe(false));
  });
});

describe("work started on one card does not reach the card opened next", () => {
  it("a failed todo write on the previous card does not hand its text to the next card's input", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    let fail: () => void = () => {};
    repo.addTodo = async () =>
      new Promise<void>((_, reject) => {
        fail = () => reject(new Error("too late"));
      });
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Add a subtask"), "alpha todo{Enter}");
    await user.click(within(detail).getByRole("button", { name: "Beta" }));
    await screen.findByRole("heading", { name: "Beta" });
    fail();
    await expectNotice(repo, "too late");
    expect(within(detail).getByLabelText("Add a subtask")).toHaveValue("");
  });

  it("a description save finishing on the previous card leaves the next card's editor alone", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    let release: () => void = () => {};
    const origSet = repo.setDescription.bind(repo);
    repo.setDescription = async (path: string, text: string) => {
      await new Promise<void>((r) => {
        release = r;
      });
      return origSet(path, text);
    };
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    let detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByLabelText("Edit description"));
    await user.type(within(detail).getByLabelText("Edit description"), " saved late");
    await user.click(within(detail).getByRole("button", { name: "Save" }));
    await user.click(within(detail).getByRole("button", { name: "Beta" }));
    await screen.findByRole("heading", { name: "Beta" });
    detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByLabelText("Edit description"));
    await user.type(within(detail).getByLabelText("Edit description"), "Beta words");
    release();
    await waitFor(() =>
      expect(repo.files.get("Tasks/Alpha.md")!.body).toContain("Desc A saved late"),
    );
    expect(within(detail).getByLabelText("Edit description")).toHaveValue("Beta words");
    expect(within(detail).queryByRole("status")).toBeNull();
  });
});

describe("the previous card's description never seeds the next card's editor", () => {
  it("opens an empty editor on the next card when its read has not landed", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    let detail = await screen.findByTestId("card-detail");
    await user.click(await within(detail).findByLabelText("Edit description"));
    await user.type(within(detail).getByLabelText("Edit description"), " typed on Alpha");
    let releaseRead: () => void = () => {};
    const origRead = repo.readBody.bind(repo);
    repo.readBody = async (path: string) => {
      if (path === "Tasks/Beta.md")
        await new Promise<void>((r) => {
          releaseRead = r;
        });
      return origRead(path);
    };
    await user.click(within(detail).getByRole("button", { name: "Beta" }));
    await screen.findByRole("heading", { name: "Beta" });
    detail = await screen.findByTestId("card-detail");
    await user.click(within(detail).getByLabelText("Edit description"));
    expect(within(detail).getByLabelText("Edit description")).toHaveValue("");
    releaseRead();
    await waitFor(() => expect(within(detail).getByLabelText("Edit description")).toHaveValue(""));
    expect(repo.files.get("Tasks/Beta.md")!.body).not.toContain("typed on Alpha");
  });
});

describe("file operations done outside the board", () => {
  /**
   * A rename the way Obsidian delivers it: the file moves, the vault reports the operation, and the
   * board's reload arrives separately (the adapter debounces it by 150ms). Two `act`s, because one
   * would batch them into a single render and hide the state the board is actually in between them.
   */
  function renameOutside(repo: FakeRepo, from: string, to: string) {
    const entry = repo.files.get(from)!;
    repo.files.delete(from);
    repo.files.set(to, entry);
    act(() => repo.notifyFileOp({ kind: "rename", from, to }));
    act(() => repo.notify());
  }

  it("keeps the detail panel on the card when its file is renamed from the explorer", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Gamma"));
    expect(await screen.findByTestId("card-detail")).toBeInTheDocument();

    renameOutside(repo, "Tasks/Gamma.md", "Tasks/Gamma renamed.md");

    // The title lives in the note's heading, so it does not change — what must survive is the
    // panel. A selection left pointing at the old path resolves to no card, and the panel would
    // close for good instead of coming back on the card's new path.
    const detail = await screen.findByTestId("card-detail");
    expect(within(detail).getByRole("heading", { name: "Gamma" })).toBeInTheDocument();
  });

  it("follows a card whose whole folder was moved, which the vault reports as one operation", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/team/Delta.md": { fm: { type: "task", status: "todo" }, body: "" },
    });
    renderStateful(repo, DEFAULT_SETTINGS);
    // No heading and no title key: the card is named by its file, so the panel's title says which
    // path the selection is actually on. A selection left behind would close the panel instead.
    await user.click(await screen.findByText("Delta"));
    expect(await screen.findByTestId("card-detail")).toBeInTheDocument();

    const entry = repo.files.get("Tasks/team/Delta.md")!;
    repo.files.delete("Tasks/team/Delta.md");
    repo.files.set("Tasks/squad/Delta.md", entry);
    // One operation for the folder — the vault never reports the files inside it separately.
    act(() => repo.notifyFileOp({ kind: "rename", from: "Tasks/team", to: "Tasks/squad" }));
    act(() => repo.notify());

    const detail = await screen.findByTestId("card-detail");
    await waitFor(() =>
      expect(within(detail).getByRole("heading", { name: "Delta" })).toBeInTheDocument(),
    );
  });

  // Not discriminating on its own — a selection left on the deleted path also resolves to no card
  // — but it pins the panel closing cleanly rather than throwing on a card that is gone.
  it("closes the panel when the open card's file is deleted from the explorer", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    renderStateful(repo, DEFAULT_SETTINGS);
    await user.click(await screen.findByText("Gamma"));
    expect(await screen.findByTestId("card-detail")).toBeInTheDocument();

    repo.files.delete("Tasks/Gamma.md");
    act(() => repo.notifyFileOp({ kind: "delete", path: "Tasks/Gamma.md" }));
    act(() => repo.notify());

    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
  });

  it("survives an in-app rename, where the action and the vault's report both move the selection", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    renderStateful(repo, DEFAULT_SETTINGS);
    // Beta's title comes from its file name, so renaming it renames the file — and the fake reports
    // that operation the way the vault does, so the action's own follow-up and the listener both run.
    const beta = (await screen.findByText("Beta")).closest(".folia-card") as HTMLElement;
    await user.click(within(beta).getByText("Beta"));
    expect(await screen.findByTestId("card-detail")).toBeInTheDocument();

    fireEvent.contextMenu(beta.querySelector(".folia-card-title")!);
    await user.click(await screen.findByRole("menuitem", { name: /Rename/ }));
    const input = within(beta).getByLabelText("Card title") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, "Beta renamed{Enter}");

    const detail = await screen.findByTestId("card-detail");
    // The panel is still on the card, now under its new path — the two migrations did not undo
    // each other, and neither left the selection pointing at the old one.
    await waitFor(() =>
      expect(within(detail).getByRole("heading", { name: "Beta renamed" })).toBeInTheDocument(),
    );
  });
});

describe("copy a card's path", () => {
  // A board that does NOT sit at the vault root: the only arrangement where the board-folder path
  // and the vault path differ, which is the whole reason both are offered.
  const nested: BoardConfig = { ...config, path: "Projects/Acme/Board.md" };
  const repoWithBoardInFolder = () =>
    new FakeRepo(nested, {
      "Tasks/First.md": { fm: { type: "task", status: "todo" }, body: "\n# First\n" },
    });

  let written: string[] = [];
  let failNext = false;

  beforeAll(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          if (failNext) return Promise.reject(new Error("denied"));
          written.push(text);
          return Promise.resolve();
        },
      },
    });
  });
  afterAll(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });

  const openMenu = async (repo: FakeRepo) => {
    render_(repo, DEFAULT_SETTINGS);
    const card = (await screen.findByText("First")).closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    return await screen.findByRole("menu");
  };

  // fireEvent, not userEvent: `userEvent.setup()` installs a clipboard stub of its own, which
  // would replace the one these tests read back.
  const copy = async (label: RegExp, repo = repoWithBoardInFolder()) => {
    written = [];
    const menu = await openMenu(repo);
    fireEvent.click(within(menu).getByRole("menuitem", { name: label }));
    // The toast lands when the clipboard promise settles, a microtask after the click; flush it
    // inside `act` so the state update it causes is not left dangling outside one.
    await act(async () => {});
    return repo;
  };

  it("copies the file's path on this device", async () => {
    const repo = await copy(/^Copy path$/);
    expect(written).toEqual(["/vault/Tasks/First.md"]);
    await expectNotice(repo, "Copied /vault/Tasks/First.md", "success");
  });

  it("copies the vault path", async () => {
    await copy(/relative to vault/);
    expect(written).toEqual(["Tasks/First.md"]);
  });

  it("copies the path as seen from the board note's folder, climbing out of it", async () => {
    await copy(/relative to board folder/);
    expect(written).toEqual(["../../Tasks/First.md"]);
  });

  it("copies the base name", async () => {
    await copy(/Copy base name/);
    expect(written).toEqual(["First.md"]);
  });

  it("says so instead of copying when the vault has no filesystem path (mobile)", async () => {
    const repo = repoWithBoardInFolder();
    repo.vaultBasePath = null;
    await copy(/^Copy path$/, repo);
    expect(written).toEqual([]);
    await expectNotice(repo, "This vault has no filesystem path on this device");
  });

  it("says so when the device gives the plugin no clipboard at all", async () => {
    const saved = Object.getOwnPropertyDescriptor(navigator, "clipboard")!;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    try {
      const repo = await copy(/relative to vault/);
      await expectNotice(repo, "This device gives the plugin no clipboard access");
    } finally {
      Object.defineProperty(navigator, "clipboard", saved);
    }
  });

  it("reports a clipboard the browser refused", async () => {
    failNext = true;
    let repo: FakeRepo;
    try {
      repo = await copy(/relative to vault/);
    } finally {
      failNext = false;
    }
    await expectNotice(repo, "Could not write to the clipboard");
  });
});

describe("the panel's section inputs belong to the card they were typed on (20260826.07)", () => {
  it("drops every half-typed section input when the panel moves to another card", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const alpha = await screen.findByTestId("card-detail");
    await user.type(within(alpha).getByLabelText("Write a comment"), "half a comment");
    await user.type(within(alpha).getByLabelText("Add a subtask"), "half a todo");
    await user.type(within(alpha).getByLabelText("Add a subcard"), "half a subcard");
    await user.type(within(alpha).getByLabelText("Link a card under Blocks"), "half a link");
    await user.type(within(alpha).getByLabelText("New property name"), "energy");
    await user.type(within(alpha).getByLabelText("New property value"), "high");

    await user.click(screen.getByText("Gamma"));
    await screen.findByRole("heading", { name: "Gamma" });
    const gamma = await screen.findByTestId("card-detail");
    for (const label of [
      "Write a comment",
      "Add a subtask",
      "Add a subcard",
      "Link a card under Blocks",
      "New property name",
      "New property value",
    ]) {
      expect(within(gamma).getByLabelText(label)).toHaveValue("");
    }

    // The point of the drop: Enter on the second card writes to the second card, and the first
    // card never receives the text that was typed on it.
    await user.type(within(gamma).getByLabelText("Write a comment"), "for Gamma{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Gamma.md")!.body).toContain("for Gamma"));
    expect(repo.files.get("Tasks/Gamma.md")!.body).not.toContain("half a comment");
    expect(repo.files.get("Tasks/Alpha.md")!.body).not.toContain("half a comment");
  });

  it("re-runs a one-shot focus action invoked twice on the card already open", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const openSubcardField = async () => {
      const tile = within(todoCol).getAllByText("Alpha")[0]!.closest(".folia-card") as HTMLElement;
      fireEvent.contextMenu(tile.querySelector(".folia-card-title")!);
      await user.click(
        within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Add subcard" }),
      );
    };
    await openSubcardField();
    const detail = await screen.findByTestId("card-detail");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(detail).getByLabelText("Add a subcard")),
    );
    // Something half-typed, so re-opening has something to lose.
    await user.type(within(detail).getByLabelText("Write a comment"), "half a comment");
    // Move focus elsewhere and ask again: the action has to land a second time on the same card.
    within(detail).getByLabelText("Write a comment").focus();
    await openSubcardField();
    const reopened = await screen.findByTestId("card-detail");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(reopened).getByLabelText("Add a subcard")),
    );
    // ...on the SAME panel: re-opening the card already showing must not remount it, or the
    // action would land on an empty panel and the comment would be gone.
    expect(reopened).toBe(detail);
    expect(within(reopened).getByLabelText("Write a comment")).toHaveValue("half a comment");
  });

  it("keeps the drafts when the open card's own tile is clicked again", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const tile = () => within(todoCol).getAllByText("Alpha")[0]!;
    await user.click(tile());
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "half a comment");
    await user.type(within(detail).getByLabelText("Add a subtask"), "half a todo");
    await user.click(tile());
    const again = await screen.findByTestId("card-detail");
    expect(again).toBe(detail);
    expect(within(again).getByLabelText("Write a comment")).toHaveValue("half a comment");
    expect(within(again).getByLabelText("Add a subtask")).toHaveValue("half a todo");
  });
});

describe("a rename under the open panel keeps what was typed in it (20260826.09)", () => {
  /** Move a card's file the way the file explorer or a sync pull would: the vault reports the
   *  rename at once, and the board reload that will know the new path comes later. */
  const externalRename = (repo: FakeRepo, from: string, to: string) => {
    const entry = repo.files.get(from)!;
    repo.files.delete(from);
    repo.files.set(to, { ...entry, basename: to.replace(/^.*\//, "").replace(/\.md$/, "") });
    act(() => repo.notifyFileOp({ kind: "rename", from, to }));
  };

  it("keeps the panel, and every draft in it, across an external rename", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "half a comment");
    await user.type(within(detail).getByLabelText("Add a subtask"), "half a todo");
    const area = within(detail).getByLabelText("Value of area");
    await user.clear(area);
    await user.type(area, "garden");
    await user.click(await within(detail).findByLabelText("Edit description"));
    await user.type(within(detail).getByLabelText("Edit description"), " and more");

    externalRename(repo, "Tasks/Alpha.md", "Tasks/Renamed.md");

    // The board has not reloaded yet: this is exactly the window the panel used to disappear in.
    expect(screen.getByTestId("card-detail")).toBe(detail);
    expect(within(detail).getByLabelText("Write a comment")).toHaveValue("half a comment");
    expect(within(detail).getByLabelText("Add a subtask")).toHaveValue("half a todo");
    expect(within(detail).getByLabelText("Value of area")).toHaveValue("garden");
    expect(within(detail).getByLabelText("Edit description")).toHaveValue("Desc A and more");

    act(() => repo.notify());
    await screen.findByRole("heading", { name: "Renamed" });
    expect(screen.getByTestId("card-detail")).toBe(detail);
    expect(within(detail).getByLabelText("Write a comment")).toHaveValue("half a comment");
    expect(within(detail).getByLabelText("Edit description")).toHaveValue("Desc A and more");

    // And the drafts still commit — to the card under its new name.
    await user.type(within(detail).getByLabelText("Write a comment"), "{Enter}");
    await waitFor(() =>
      expect(repo.files.get("Tasks/Renamed.md")!.body).toContain("half a comment"),
    );
  });

  it("still closes the panel when the open card's file leaves the board", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    await screen.findByTestId("card-detail");
    // Moved somewhere the board has no card for it: the selection follows the file, and the first
    // board that lands after the move has no answer at the new path, so the panel closes as before.
    repo.files.delete("Tasks/Alpha.md");
    act(() => repo.notifyFileOp({ kind: "rename", from: "Tasks/Alpha.md", to: "Elsewhere.md" }));
    act(() => repo.notify());
    await waitFor(() => expect(screen.queryByTestId("card-detail")).toBeNull());
  });
});

describe("the panel has one Title field, and names the file only when it differs (20260827.01)", () => {
  it("retitles from the Title field: the file and the links to it follow, and the panel keeps its drafts", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Old name.md": { fm: { type: "task", status: "todo" }, body: "" },
      "Tasks/Parent.md": {
        fm: { type: "task", status: "todo" },
        body: "\n## Subtasks\n- [ ] [[Old name]]\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Old name"));
    const detail = await screen.findByTestId("card-detail");
    await within(detail).findByLabelText("Write a comment");
    await user.type(within(detail).getByLabelText("Write a comment"), "still being written");

    const title = within(detail).getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "New name{Enter}");

    // The FILE moved, and inbound links followed.
    await waitFor(() => expect(repo.files.has("Tasks/New name.md")).toBe(true));
    expect(repo.files.has("Tasks/Old name.md")).toBe(false);
    expect(repo.files.get("Tasks/New name.md")!.fm).not.toHaveProperty("title");
    expect(repo.files.get("Tasks/Parent.md")!.body).toContain("[[New name]]");
    // The panel stayed on the card, with what was being typed in it.
    const after = await screen.findByTestId("card-detail");
    expect(after).toBe(detail);
    expect(within(after).getByLabelText("Title")).toHaveValue("New name");
    expect(within(after).getByLabelText("Write a comment")).toHaveValue("still being written");
  });

  it("leaves a file that was named apart from its title alone until the card is retitled", async () => {
    // A card from before files were named after titles: a slug for a name, the title in `title`.
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/01-fix-export.md": {
        fm: { type: "task", status: "todo", title: "Fix the export path" },
        body: "",
      },
    });
    const rename = vi.spyOn(repo, "renameCard");
    render_(repo);
    await user.click(await screen.findByText("Fix the export path"));
    const detail = await screen.findByTestId("card-detail");
    const title = within(detail).getByLabelText("Title");
    expect(title).toHaveValue("Fix the export path");
    expect(within(detail).getByText("File: 01-fix-export.md")).toBeInTheDocument();
    // Looking is not retitling: leaving the field as it was writes nothing.
    await user.click(title);
    await user.tab();
    expect(rename).not.toHaveBeenCalled();
    expect(repo.files.has("Tasks/01-fix-export.md")).toBe(true);

    await user.type(title, " on Windows{Enter}");
    await waitFor(() =>
      expect(repo.files.has("Tasks/Fix the export path on Windows.md")).toBe(true),
    );
    expect(repo.files.get("Tasks/Fix the export path on Windows.md")!.fm).not.toHaveProperty(
      "title",
    );
    await waitFor(() => expect(within(detail).queryByText(/^File:/)).not.toBeInTheDocument());
  });

  it("ignores a board that arrives still knowing the card under its old path", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo);
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    await user.type(within(detail).getByLabelText("Write a comment"), "half a comment");

    // The vault reports the rename immediately, and a board that still places the card at the old
    // path can land after it — a read that began before the rename and finished after it looks
    // exactly like this from here. Either way that board has no answer about the move, so it must
    // not be allowed to close the window the panel is being held open by. (What is reproduced here
    // is the arriving board's CONTENT; the true in-flight interleaving is not something this fake
    // can stage, and is the general out-of-order hazard recorded in backlog 20260828.02.)
    act(() => repo.notifyFileOp({ kind: "rename", from: "Tasks/Alpha.md", to: "Tasks/Moved.md" }));
    await act(async () => {
      repo.notify();
      await Promise.resolve();
    });
    expect(screen.getByTestId("card-detail")).toBe(detail);
    expect(within(detail).getByLabelText("Write a comment")).toHaveValue("half a comment");

    // Then the real post-rename board arrives and the panel simply carries on, same mount.
    const entry = repo.files.get("Tasks/Alpha.md")!;
    repo.files.delete("Tasks/Alpha.md");
    repo.files.set("Tasks/Moved.md", { ...entry, basename: "Moved" });
    await act(async () => {
      repo.notify();
      await Promise.resolve();
    });
    const after = await screen.findByTestId("card-detail");
    expect(after).toBe(detail);
    expect(within(after).getByLabelText("Write a comment")).toHaveValue("half a comment");
    // A file renamed by hand is a retitle too, for a card whose title is its file name.
    expect(within(after).getByLabelText("Title")).toHaveValue("Moved");
  });

  it("allows a title another card has: the file is numbered, the title is kept, and the next blur renames nothing", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Old.md": { fm: { type: "task", status: "todo" }, body: "" },
      "Tasks/New.md": { fm: { type: "task", status: "todo" }, body: "" },
      "Tasks/Parent.md": {
        fm: { type: "task", status: "todo" },
        body: "\n## Subtasks\n- [ ] [[Old]]\n",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Old"));
    const detail = await screen.findByTestId("card-detail");
    const title = () => within(detail).getByLabelText("Title");
    await user.clear(title());
    await user.type(title(), "New{Enter}");

    // The name was taken, so the file got the next one free — and the link followed it there,
    // rather than to the card it collided with.
    await waitFor(() => expect(repo.files.has("Tasks/New 1.md")).toBe(true));
    expect(repo.files.get("Tasks/Parent.md")!.body).toContain("[[New 1]]");
    // The card is titled what was typed, not what its file had to be called.
    expect(repo.files.get("Tasks/New 1.md")!.fm["title"]).toBe("New");
    await waitFor(() => expect(within(detail).getByText("File: New 1.md")).toBeInTheDocument());
    expect(title()).toHaveValue("New");

    // Leaving the field without typing must write nothing: no walk to `New 2`, no link rewritten
    // a second time.
    await user.click(title());
    await user.tab();
    await waitFor(() => expect(title()).toHaveValue("New"));
    expect(repo.files.has("Tasks/New 2.md")).toBe(false);
    expect(repo.files.get("Tasks/Parent.md")!.body).toContain("[[New 1]]");
  });

  it("keeps a title a file name cannot hold whole, beside a file named with what it can", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Plain.md": { fm: { type: "task", status: "todo" }, body: "" },
    });
    render_(repo);
    await user.click(await screen.findByText("Plain"));
    const detail = await screen.findByTestId("card-detail");
    const title = within(detail).getByLabelText("Title");
    await user.clear(title);
    // `/` and `?` cannot be in a file name, so the file drops them and the title keeps them.
    await user.type(title, "Ship: v2/final?{Enter}");
    await waitFor(() => expect(repo.files.has("Tasks/Ship v2final.md")).toBe(true));
    expect(repo.files.get("Tasks/Ship v2final.md")!.fm["title"]).toBe("Ship: v2/final?");
    await waitFor(() => expect(title).toHaveValue("Ship: v2/final?"));
    expect(within(detail).getByText("File: Ship v2final.md")).toBeInTheDocument();
  });
});

/** The stylesheet as text, and the two ways these tests read it.
 *
 * jsdom loads no Obsidian theme, so nothing here can compute what a rule actually wins in the real
 * app; what a test CAN pin is what the file says and the order it says it in. `rule` returns one
 * rule's declarations by exact selector, `ruleAt` its offset in the file, so two rules can be
 * compared for position where source order is what decides between them. The theme is many files,
 * so they are concatenated in the order src/theme/index.css imports them — the order the browser
 * sees, and the only one in which a position comparison means anything. */
const styles = [...readFileSync("src/theme/index.css", "utf8").matchAll(/@import "\.\/([^"]+)";/g)]
  .map((m) => readFileSync(`src/theme/${m[1]}`, "utf8"))
  .join("");
const rule = (selector: string) => {
  const at = styles.indexOf(`\n${selector} {`);
  return at === -1 ? "" : styles.slice(at, styles.indexOf("\n}", at));
};
const ruleAt = (selector: string) => styles.indexOf(`\n${selector} {`);

describe("a title far wider than the panel (20260827.02)", () => {
  // One 200-character token with nothing to break on: the shape that used to push the header's
  // buttons out of reach. jsdom has no layout engine, so these tests cannot say the buttons are
  // on screen — no test in this suite can. What they pin is everything the fix is made of that a
  // DOM can hold: the actions live beside the title rather than inside it, the whole title is
  // recoverable without the header growing to hold it, and the CSS rules the behaviour rests on
  // are still in the stylesheet. Whether it looks right is a human's answer, in Obsidian.
  const HUGE = "x".repeat(200);

  it("keeps the actions out of the title, and the whole title reachable from the header", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Wide.md": { fm: { type: "task", status: "todo", title: HUGE }, body: "\n# Wide\n" },
    });
    render_(repo);
    await user.click(await screen.findByText(HUGE));
    const detail = await screen.findByTestId("card-detail");
    const heading = within(detail).getByRole("heading", { name: HUGE });
    // The whole title is recoverable from the header, as its tooltip, without it growing to hold it...
    expect(heading).toHaveAttribute("aria-label", HUGE);
    expect(rule(".folia-detail-title")).toContain("-webkit-line-clamp: 2");
    expect(rule(".folia-detail-title")).toContain("overflow-wrap: anywhere");
    // ...and the action buttons are the title's siblings, never inside it, and never shrink.
    const actions = detail.querySelector(".folia-detail-header .folia-row-actions") as HTMLElement;
    expect(heading.contains(actions)).toBe(false);
    expect(actions.parentElement).toBe(heading.parentElement);
    expect(rule(".folia-detail-header .folia-row-actions")).toContain("flex: 0 0 auto");
    for (const name of ["Delete card", "Open note"]) {
      expect(within(actions).getByLabelText(name)).toBeInTheDocument();
    }
  });

  it("keeps the whole title in the Title field, and wraps the file's name under it", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/Wide.md": { fm: { type: "task", status: "todo", title: HUGE }, body: "" },
    });
    render_(repo);
    await user.click(await screen.findByText(HUGE));
    const detail = await screen.findByTestId("card-detail");
    // The header clamps; the field is where the whole title is read and edited.
    expect(within(detail).getByLabelText("Title")).toHaveValue(HUGE);
    const file = detail.querySelector(".folia-title-file") as HTMLElement;
    expect(file).toHaveTextContent("File: Wide.md");
    // Neither the field nor the line under it may widen the panel: the column they sit in can
    // shrink, and a file name with nothing to break on breaks anyway.
    expect(rule(".folia-title-outcome")).toContain("min-width: 0");
    expect(rule(".folia-scope .folia-title-file")).toContain("overflow-wrap: anywhere");
  });
});

describe("the detail panel's scroller (#65)", () => {
  // The scroll keys only move the focused element's scroll container or an ancestor's, so one inner
  // box holds every control the panel has and takes focus on open. jsdom cannot scroll, so what is
  // pinned is that structure, in both render paths, and the rules it rests on.
  const expectEveryControlInScroller = (detail: HTMLElement) => {
    const scroller = detail.querySelector(".folia-detail-scroll");
    expect(scroller?.parentElement).toBe(detail);
    for (const control of within(detail).getAllByRole("button")) {
      expect(scroller?.contains(control)).toBe(true);
    }
  };

  it("keeps every control inside the scroller when editing a card", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    expectEveryControlInScroller(await screen.findByTestId("card-detail"));
  });

  it("lands focus on the card's name, inside the scroller, so the scroll keys reach it", async () => {
    const user = userEvent.setup();
    render_(makeRepo());
    await user.click(await screen.findByText("Alpha"));
    const detail = await screen.findByTestId("card-detail");
    const title = within(detail).getByRole("heading", { name: "Alpha" });
    expect(title).toHaveFocus();
    expect(detail.querySelector(".folia-detail-scroll")!.contains(title)).toBe(true);
  });

  it("keeps every control inside the scroller when creating a card", async () => {
    const user = userEvent.setup();
    render_(makeRepo(), { ...DEFAULT_SETTINGS, addCardFlow: "detail" });
    await screen.findByText("Alpha");
    await user.click(screen.getByLabelText("Add card to Done"));
    expectEveryControlInScroller(await screen.findByTestId("card-detail"));
  });

  it("scrolls an inner box instead of the panel", () => {
    expect(rule(".folia-detail")).not.toMatch(/overflow(-y)?:/);
    expect(rule(".folia-detail-scroll")).toContain("overflow-y: auto");
    expect(rule(".folia-detail-scroll")).toContain("min-height: 0");
  });
});

describe("a link that has to lose the theme's button shape (20260829.01, 20260829.02)", () => {
  // Every one of these lives in the cascade, which jsdom cannot run: it loads no Obsidian theme,
  // so there `.folia-link` already computes what it declares and no arrangement of the stylesheet
  // could ever look wrong. What a test CAN pin is the stylesheet's own shape — which rules exist,
  // what they say, and the order they say it in — plus the classes the markup actually puts on the
  // elements those rules are written for. Read the panel in Obsidian for the rest.

  it("undoes the theme's single-line button shape once, for every link the board draws", () => {
    // Obsidian's `button:not(.clickable-icon)` gives every button `white-space: nowrap` and
    // `height: var(--input-height)`. A link sitting in a paragraph survives neither: a long card
    // name cannot wrap, so it pushes its panel sideways instead of breaking.
    const base = rule(".folia-scope .folia-link");
    expect(base).toContain("white-space: normal");
    expect(base).toContain("height: auto");
  });

  it("writes each base class above the rules that refine it", () => {
    // Scoped base and refinement rules have equal specificity, so source order matters.
    for (const [base, refinements] of [
      [".folia-scope .folia-muted", [".folia-scope .folia-title-file"]],
    ] as const) {
      expect(ruleAt(base)).toBeGreaterThan(-1);
      for (const refinement of refinements) {
        expect(ruleAt(refinement)).toBeGreaterThan(ruleAt(base));
      }
    }
  });

  it("keeps the column menu button hidden until its column is hovered or it has focus", () => {
    // The hiding rule and the revealing ones weigh the same, so the reveal has to come later.
    const own = rule(".folia-scope .folia-column-menu-btn");
    expect(own).toContain("width: var(--folia-hit-md)");
    expect(own).toContain("opacity: 0");
    expect(own).toContain("transition: opacity");
    // The state selectors share one rule, so `ruleAt` (which anchors on a rule's own line) does not
    // reach them; their position in the file is what matters here.
    expect(styles.indexOf(".folia-column:hover .folia-column-menu-btn")).toBeGreaterThan(
      ruleAt(".folia-scope .folia-column-menu-btn"),
    );
  });

  it("keeps the file line under the title at the size it asks for", async () => {
    const user = userEvent.setup();
    const repo = new FakeRepo(config, {
      "Tasks/01-fix-export.md": {
        fm: { type: "task", status: "todo", title: "Fix the export path" },
        body: "",
      },
    });
    render_(repo);
    await user.click(await screen.findByText("Fix the export path"));
    const detail = await screen.findByTestId("card-detail");
    const file = detail.querySelector(".folia-title-file") as HTMLElement;
    // The line wears `.folia-muted`, whose base rule sets a larger size than this line asks for,
    // so the refinement needs the same scope.
    expect(file).toHaveClass("folia-muted");
    expect(rule(".folia-scope .folia-title-file")).toContain("font-size: var(--font-smaller)");
  });
});

describe("assigning a card (20260827.03)", () => {
  /** The board plus a reader who has told the plugin their name. */
  const named = (name: string): BoardSettings => ({ ...DEFAULT_SETTINGS, userName: name });

  const openPanel = async (repo: FakeRepo, settings = DEFAULT_SETTINGS) => {
    const user = userEvent.setup();
    render_(repo, settings);
    await user.click(await screen.findByText("Alpha"));
    return { user, detail: await screen.findByTestId("card-detail") };
  };

  it("writes a typed name into the note's frontmatter, and clearing it removes the key", async () => {
    const repo = makeRepo();
    const { user, detail } = await openPanel(repo);
    const field = within(detail).getByLabelText("Assignee") as HTMLInputElement;

    await user.type(field, "Alex");
    await user.tab();
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Alex"));

    await user.clear(field);
    await user.tab();
    // Removed, not left as an empty string: an unassigned card reads as one in its own note.
    await waitFor(() => expect("assignee" in repo.files.get("Tasks/Alpha.md")!.fm).toBe(false));
  });

  it("saves on Enter and on a picked row while there is no Assign-to-me button to leave for", async () => {
    const repo = makeRepo();
    repo.files.get("Tasks/Gamma.md")!.fm["assignee"] = "Robin";
    const { user, detail } = await openPanel(repo);
    const field = within(detail).getByLabelText("Assignee") as HTMLInputElement;

    // Enter blurs the field, and a blur that goes nowhere is not a move to the missing button.
    await user.type(field, "Rob{Enter}");
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Rob"));

    await user.click(field);
    act(() => repo.suggestOn(field).onPick({ text: "Robin" }));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Robin"));
  });

  it("assigns to the reader in one click, and the same button hands the card back", async () => {
    const repo = makeRepo();
    const { user, detail } = await openPanel(repo, named("Rafa"));

    await user.click(within(detail).getByRole("button", { name: /^Assign to me:/ }));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Rafa"));

    const back = await within(await screen.findByTestId("card-detail")).findByRole("button", {
      name: /^Unassign me:/,
    });
    await user.click(back);
    await waitFor(() => expect("assignee" in repo.files.get("Tasks/Alpha.md")!.fm).toBe(false));
  });

  it("offers the one-click case only once the reader has a name, and says where it comes from", async () => {
    const { detail } = await openPanel(makeRepo());
    expect(within(detail).queryByRole("button", { name: /^Assign to me:/ })).toBeNull();
    expect(within(detail).getByText(/Set “Your name” in the plugin settings/)).toBeInTheDocument();
    // The field itself still takes a name typed by hand — nothing about assignment is gated.
    expect(within(detail).getByLabelText("Assignee")).toBeEnabled();
  });

  it("offers the names the board already uses as suggestions", async () => {
    const repo = makeRepo();
    repo.files.get("Tasks/Gamma.md")!.fm["assignee"] = "Zoe";
    repo.files.get("Tasks/Beta.md")!.fm["assignee"] = "alex";
    const { detail } = await openPanel(repo);
    const field = within(detail).getByLabelText("Assignee");
    expect(
      repo
        .suggestOn(field)
        .candidates("x")
        .map((s) => s.text),
    ).toEqual(["alex", "Zoe"]);
  });

  it("takes the card from the board itself, through the card's context menu", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo, named("Rafa"));
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const card = within(todoCol).getAllByText("Alpha")[0]!.closest(".folia-card") as HTMLElement;

    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Assign to me" }),
    );
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Rafa"));

    // Second time round the same menu offers the way back, not a second helping of the same name.
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Assign to me" })).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: "Unassign me" }));
    await waitFor(() => expect("assignee" in repo.files.get("Tasks/Alpha.md")!.fm).toBe(false));
  });

  it("keeps a name that arrived while the card menu was open", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo, named("Rafa"));
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const card = within(todoCol).getAllByText("Alpha")[0]!.closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    const row = within(await screen.findByRole("menu")).getByRole("menuitem", {
      name: "Assign to me",
    });

    repo.files.get("Tasks/Alpha.md")!.fm["assignee"] = "alex";
    act(() => repo.notify());
    await waitFor(() => expect(within(card).getByText("alex")).toBeInTheDocument());
    await user.click(row);
    await waitFor(() =>
      expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toEqual(["alex", "Rafa"]),
    );
  });

  it("does not take the card from you when your name arrived while its menu was open", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo, named("Rafa"));
    const todoCol = (await screen.findByText("Todo")).closest("section") as HTMLElement;
    const card = within(todoCol).getAllByText("Alpha")[0]!.closest(".folia-card") as HTMLElement;
    fireEvent.contextMenu(card.querySelector(".folia-card-title")!);
    const row = within(await screen.findByRole("menu")).getByRole("menuitem", {
      name: "Assign to me",
    });

    repo.files.get("Tasks/Alpha.md")!.fm["assignee"] = "Rafa";
    act(() => repo.notify());
    await waitFor(() => expect(within(card).getByText("Rafa")).toBeInTheDocument());
    await user.click(row);
    await new Promise((r) => setTimeout(r, 50));
    expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Rafa");
  });

  it("adds and removes only the reader on a card two people are already on", async () => {
    const repo = makeRepo();
    repo.files.get("Tasks/Alpha.md")!.fm["assignee"] = ["alex", "ana maria"];
    const { user, detail } = await openPanel(repo, named("Rafa"));
    // The field shows the list the note holds, and the button is still an offer to join it.
    expect(within(detail).getByLabelText("Assignee")).toHaveValue("alex, ana maria");

    await user.click(within(detail).getByRole("button", { name: /^Assign to me:/ }));
    await waitFor(() =>
      expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toEqual([
        "alex",
        "ana maria",
        "Rafa",
      ]),
    );

    // And leaving takes only your own name off — the other two were somebody's decision, not yours.
    await user.click(
      await within(await screen.findByTestId("card-detail")).findByRole("button", {
        name: /^Unassign me:/,
      }),
    );
    await waitFor(() =>
      expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toEqual(["alex", "ana maria"]),
    );
  });

  it("keeps a list a list when leaving it, and removes the key when it empties", async () => {
    const repo = makeRepo();
    repo.files.get("Tasks/Alpha.md")!.fm["assignee"] = ["alex", "Rafa"];
    repo.files.get("Tasks/Gamma.md")!.fm["assignee"] = ["Rafa"];
    const { user, detail } = await openPanel(repo, named("Rafa"));

    // A shape somebody else authored stays the shape they authored, even down to one name.
    await user.click(within(detail).getByRole("button", { name: /^Unassign me:/ }));
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toEqual(["alex"]));

    // And a list that empties leaves no key behind, rather than an empty one.
    await user.click(await screen.findByText("Gamma"));
    const gamma = await screen.findByTestId("card-detail");
    await user.click(await within(gamma).findByRole("button", { name: /^Unassign me:/ }));
    await waitFor(() => expect("assignee" in repo.files.get("Tasks/Gamma.md")!.fm).toBe(false));
  });

  it.each([
    [
      "clicked",
      async (user: ReturnType<typeof userEvent.setup>, btn: HTMLElement) => user.click(btn),
    ],
    // Tabbing to the button blurs the field, which is the other way the same two writes collide.
    [
      "tabbed to",
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.tab();
        await user.keyboard("{Enter}");
      },
    ],
  ])("does not let a half-typed name race the button %s instead of it", async (_how, press) => {
    const repo = makeRepo();
    // Every assignee written, in order — the point is how MANY there were, not only the last one.
    const written: unknown[] = [];
    const setFrontmatter = repo.setFrontmatter.bind(repo);
    repo.setFrontmatter = async (path, patch) => {
      if ("assignee" in patch) written.push(patch["assignee"]);
      await setFrontmatter(path, patch);
    };
    const { user, detail } = await openPanel(repo, named("Rafa"));
    const field = within(detail).getByLabelText("Assignee") as HTMLInputElement;

    await user.type(field, "Alex");
    await press(user, within(detail).getByRole("button", { name: /^Assign to me:/ }));

    // One write, and it is the one the pressed button names. Two would mean the blur committed
    // "Alex" first and the toggle then computed its answer from a card it had already changed.
    await waitFor(() => expect(repo.files.get("Tasks/Alpha.md")!.fm["assignee"]).toBe("Rafa"));
    expect(written).toEqual(["Rafa"]);
    // And the field says what the note says, rather than keeping text that was never saved.
    await waitFor(() =>
      expect(within(screen.getByTestId("card-detail")).getByLabelText("Assignee")).toHaveValue(
        "Rafa",
      ),
    );
  });

  it("shows the assignment on the tile and filters the board down to it", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    repo.files.get("Tasks/Alpha.md")!.fm["assignee"] = "Rafa";
    render_(repo, named("Rafa"));
    await screen.findByText("Alpha");
    expect(screen.getByLabelText("Assigned to Rafa")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mine" }));
    expect(screen.getByLabelText("Search cards")).toHaveValue("assignee:me");
    await waitFor(() => expect(screen.queryByText("Gamma")).toBeNull());
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("does not offer a “Mine” filter to a reader the plugin cannot name", async () => {
    render_(makeRepo());
    await screen.findByText("Alpha");
    expect(screen.queryByRole("button", { name: "Mine" })).toBeNull();
  });
});

describe("a board read before a change can land after it (20260828.02)", () => {
  it("keeps the newer load's result when an older load resolves later", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");

    const originalLoadBoard = repo.loadBoard.bind(repo);
    const olderBoard = await originalLoadBoard();
    await repo.renameCard("Tasks/Alpha.md", "Alpha Renamed");
    const newerBoard = await originalLoadBoard();

    let resolveOlder!: (b: typeof olderBoard) => void;
    let resolveNewer!: (b: typeof newerBoard) => void;
    const older = new Promise<typeof olderBoard>((res) => {
      resolveOlder = res;
    });
    const newer = new Promise<typeof newerBoard>((res) => {
      resolveNewer = res;
    });
    let calls = 0;
    repo.loadBoard = async () => (++calls === 1 ? older : newer);

    // Two vault changes fire two reloads while both reads are still in flight; the second one
    // requested is the newer one.
    act(() => {
      repo.notify();
      repo.notify();
    });
    expect(calls).toBe(2);

    // The newer read resolves first, then the older one resolves after it — out of order.
    await act(async () => {
      resolveNewer(newerBoard);
    });
    await screen.findByText("Alpha Renamed");
    await act(async () => {
      resolveOlder(olderBoard);
    });
    // The stale, older result must not overwrite the newer one that already landed.
    expect(screen.queryByText("Alpha Renamed")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).toBeNull();
  });

  it("does not raise an error from a stale load that fails after a newer one already succeeded", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");

    const originalLoadBoard = repo.loadBoard.bind(repo);
    await repo.renameCard("Tasks/Alpha.md", "Alpha Renamed");
    const newerBoard = await originalLoadBoard();

    let rejectOlder!: (e: Error) => void;
    let resolveNewer!: (b: typeof newerBoard) => void;
    const older = new Promise<never>((_res, rej) => {
      rejectOlder = rej;
    });
    const newer = new Promise<typeof newerBoard>((res) => {
      resolveNewer = res;
    });
    let calls = 0;
    repo.loadBoard = async () => (++calls === 1 ? older : newer);

    act(() => {
      repo.notify();
      repo.notify();
    });
    expect(calls).toBe(2);

    await act(async () => {
      resolveNewer(newerBoard);
    });
    await screen.findByText("Alpha Renamed");
    await act(async () => {
      older.catch(() => {}); // the test's own handler; the app's is what we're checking below
      rejectOlder(new Error("stale read failed"));
    });
    // A failure from a superseded read must not blank the board with an error screen.
    expect(screen.queryByText(/Couldn.t load the board/)).toBeNull();
    expect(screen.queryByText("Alpha Renamed")).toBeInTheDocument();
  });

  it("keeps a newer load's failure over an older load's success arriving after it", async () => {
    const repo = makeRepo();
    render_(repo);
    await screen.findByText("Alpha");

    const originalLoadBoard = repo.loadBoard.bind(repo);
    const olderBoard = await originalLoadBoard();

    let resolveOlder!: (b: typeof olderBoard) => void;
    let rejectNewer!: (e: Error) => void;
    const older = new Promise<typeof olderBoard>((res) => {
      resolveOlder = res;
    });
    const newer = new Promise<never>((_res, rej) => {
      rejectNewer = rej;
    });
    let calls = 0;
    repo.loadBoard = async () => (++calls === 1 ? older : newer);

    act(() => {
      repo.notify();
      repo.notify();
    });
    expect(calls).toBe(2);

    await act(async () => {
      newer.catch(() => {});
      rejectNewer(new Error("newest read failed"));
    });
    await screen.findByText(/Couldn.t refresh the board/);
    await act(async () => {
      resolveOlder(olderBoard);
    });
    // The stale success must not clear an error raised by the newer, still-current request.
    expect(screen.queryByText(/Couldn.t refresh the board/)).toBeInTheDocument();
  });

  it("still opens the card it just created once a load that overtook the add-card flow's own load resolves", async () => {
    const user = userEvent.setup();
    const repo = makeRepo();
    render_(repo, { ...DEFAULT_SETTINGS, addCardFlow: "inline-edit" });
    await screen.findByText("Alpha");

    const originalLoadBoard = repo.loadBoard.bind(repo);
    let resolveOwnLoad!: () => void;
    const ownLoad = new Promise<void>((res) => {
      resolveOwnLoad = res;
    }).then(() => originalLoadBoard());
    let calls = 0;
    repo.loadBoard = async () => (++calls === 1 ? ownLoad : originalLoadBoard());

    await user.click(screen.getByLabelText("Add card to Done"));
    await user.type(screen.getByLabelText("New card title"), "Fresh card{Enter}");
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(1));

    // A second, unrelated vault change reloads before the add-card flow's own load resolves. It
    // is the newer request, and already sees the new card — createCard already wrote it.
    await act(async () => {
      repo.notify();
    });
    await screen.findByText("Fresh card");
    // The panel has not opened yet: the add-card flow is still awaiting its own, now superseded,
    // load before it selects the card it created.
    expect(screen.queryByTestId("card-detail")).toBeNull();

    await act(async () => {
      resolveOwnLoad();
    });
    // Once the add-card flow's own load finally settles — too late to apply, but not lost — it
    // still opens the card it created.
    expect(await screen.findByRole("heading", { name: "Fresh card" })).toBeInTheDocument();
  });
});

describe("column colour — what a board note paints", () => {
  const withColor = (color?: string): BoardConfig => ({
    ...config,
    columns: [
      { id: "todo", title: "Todo", ...(color ? { color } : {}) },
      ...config.columns.slice(1),
    ],
  });
  const repoWith = (color?: string) =>
    new FakeRepo(withColor(color), {
      "Tasks/Alpha.md": { fm: { type: "task", status: "todo" }, body: "\n# Alpha\n" },
    });

  it("paints a stored name through the host variable for it", async () => {
    render_(repoWith("green"));
    await screen.findByText("Alpha");
    const column = document.querySelector('[data-column="todo"]') as HTMLElement;
    expect(column.style.getPropertyValue("--folia-col-accent")).toBe("var(--color-green)");
  });

  it("keeps the auto-colour a board already shows, which is what pins the palette's order", async () => {
    // `autoColor` hashes a column id into COLUMN_COLORS, so the ARRAY ORDER decides what every
    // column the note never assigned looks like. Reordering it would repaint those columns on every
    // existing board with nothing stored to explain it, and no other check would notice: rule F
    // compares the JSON mirror, which would be reordered along with it. This pins one id.
    render_(repoWith());
    await screen.findByText("Alpha");
    const column = document.querySelector('[data-column="todo"]') as HTMLElement;
    expect(column.style.getPropertyValue("--folia-col-accent")).toBe("var(--color-pink)");
  });

  it("reads a bare CSS colour keyword as the palette name it spells", async () => {
    // The eight names are also CSS colour keywords, so a note that already said `color: red` now
    // paints the theme's red rather than #ff0000. It is the one case where this change alters what
    // an existing note renders, and it is deliberate: a board that asked for "red" gets the red the
    // rest of the app is using. Pinned here so the collision cannot be rediscovered as a surprise.
    render_(repoWith("red"));
    await screen.findByText("Alpha");
    const column = document.querySelector('[data-column="todo"]') as HTMLElement;
    expect(column.style.getPropertyValue("--folia-col-accent")).toBe("var(--color-red)");
  });

  it("paints a hex a board note already carried exactly as written", async () => {
    // The compatibility promise: a note written before the palette moved to names loses nothing.
    render_(repoWith("#9aa0a6"));
    await screen.findByText("Alpha");
    const column = document.querySelector('[data-column="todo"]') as HTMLElement;
    expect(column.style.getPropertyValue("--folia-col-accent")).toBe("#9aa0a6");
  });
});

describe("an agent launch on the tile", () => {
  const ALPHA = "Tasks/Alpha.md";
  const AGENTS_ON = { ...DEFAULT_SETTINGS, experimentalAgentColumns: true };
  function renderWithLaunches(repo = makeRepo(), settings = AGENTS_ON) {
    const launches = fakeLaunches();
    render(
      <App
        repo={repo}
        settings={settings}
        onUpdateSettings={() => {}}
        today="2026-06-13"
        host={testHost(document, launches.agents)}
      />,
    );
    return launches;
  }
  const tile = () => document.querySelector(`[data-path="${ALPHA}"]`) as HTMLElement;
  const face = () => tile().querySelector(".folia-card-open") as HTMLElement;

  it("shows a countdown with Cancel and Now beside the card's own control, never inside it", async () => {
    const launches = renderWithLaunches();
    await screen.findByText("Alpha", { selector: ".folia-card-title" });
    expect(tile().querySelector(".folia-agent-pending")).toBeNull();

    // A launch scheduled after the tile mounted still reaches it.
    act(() => launches.wait(ALPHA, Date.now() + 9_400));
    const group = within(tile()).getByRole("group", { name: 'Agent starting for "Alpha"' });
    expect(group.parentElement).toBe(tile());
    expect(face().contains(group)).toBe(false);
    expect(group).toHaveTextContent("Agent in 10s");
    expect(face()).toHaveAccessibleName(/Alpha, .*agent starting soon/);

    fireEvent.click(within(group).getByRole("button", { name: 'Start the agent for "Alpha" now' }));
    fireEvent.click(within(group).getByRole("button", { name: 'Cancel the agent for "Alpha"' }));
    expect(launches.calls).toEqual({ cancel: [ALPHA], startNow: [ALPHA] });

    act(() => launches.clear(ALPHA));
    expect(tile().querySelector(".folia-agent-pending")).toBeNull();
    expect(face()).not.toHaveAccessibleName(/agent starting soon/);
  });

  it("counts down once a second while it waits", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const launches = renderWithLaunches();
      await vi.waitFor(() => expect(tile()).not.toBeNull());
      act(() => launches.wait(ALPHA, Date.now() + 3_000));
      expect(tile()).toHaveTextContent("Agent in 3s");
      act(() => vi.advanceTimersByTime(1_000));
      expect(tile()).toHaveTextContent("Agent in 2s");
      act(() => vi.advanceTimersByTime(5_000));
      expect(tile()).toHaveTextContent("Agent in 0s");
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers only Cancel while the launch is being prepared", async () => {
    const launches = renderWithLaunches();
    await screen.findByText("Alpha", { selector: ".folia-card-title" });
    act(() => launches.prepare(ALPHA));
    const group = within(tile()).getByRole("group", { name: 'Agent starting for "Alpha"' });
    expect(group).toHaveTextContent("Agent starting…");
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Cancel"]);
  });

  it("shows a run on a card carrying agent-run, in its chips and its name", async () => {
    const repo = makeRepo();
    await repo.setFrontmatter(ALPHA, {
      "agent-run": { id: "3f9a1c2b", started: "2026-10-19 14:05", column: "todo" },
    });
    renderWithLaunches(repo);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });
    const chip = tile().querySelector(".folia-chip-accent") as HTMLElement;
    expect(chip).toHaveTextContent("Agent");
    expect(chip).toHaveAttribute(
      "aria-label",
      "An agent is working on this card, run 3f9a1c2b, started 2026-10-19 14:05",
    );
    expect(face()).toHaveAccessibleName(/agent running/);
  });

  // Agent columns are experimental and off by default: the board then looks as it did before
  // they existed, whatever the plugin's launches or the card's frontmatter say.
  it("shows neither a countdown nor a run while agent columns are off", async () => {
    const repo = makeRepo();
    await repo.setFrontmatter(ALPHA, {
      "agent-run": { id: "3f9a1c2b", started: "2026-10-19 14:05", column: "todo" },
    });
    const launches = renderWithLaunches(repo, DEFAULT_SETTINGS);
    await screen.findByText("Alpha", { selector: ".folia-card-title" });
    act(() => launches.wait(ALPHA, Date.now() + 9_400));
    expect(tile().querySelector(".folia-agent-pending")).toBeNull();
    expect(tile()).not.toHaveTextContent(/Agent/);
    expect(face()).not.toHaveAccessibleName(/agent/);
    // The marker is still the card's own: a property like any other, kept as it is.
    expect(repo.files.get(ALPHA)!.fm["agent-run"]).toMatchObject({ id: "3f9a1c2b" });
  });
});
