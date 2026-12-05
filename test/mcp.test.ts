import type { App } from "obsidian";
import { describe, it, expect, vi } from "vitest";
import { TOOLS } from "../src/mcp/tools";
import { handleMessage, type ServerInfo } from "../src/mcp/protocol";
import type { BoardHost } from "../src/mcp/host";
import type { BoardConfig, Card, HistoryScope } from "../src/model/types";
import { buildBoard } from "../src/model/board";
import { withoutRepeatedHeading } from "../src/model/cardTitle";
import { resolveCardPath } from "../src/mcp/tool";
import { PartlyWritten } from "../src/model/repo";
import { isMine } from "../src/model/unread";
import { disagreements } from "../src/model/noteProperties";
import { applyBoardFrontmatter } from "../src/obsidian/boardNote";
import { vaultBoardHost } from "../src/obsidian/mcpService";
import { DEFAULT_SETTINGS } from "../src/settings";
import { FakeRepo } from "./fakeRepo";
import { FakeApp, decoded, obsidianReader } from "./obsidianFake";

const config: BoardConfig = {
  path: "Board.md",
  cardFolder: "Tasks",
  titleMode: "filename",
  priorities: ["high"],
  relations: [],
  columns: [
    { id: "todo", title: "Todo" },
    { id: "doing", title: "Doing" },
    { id: "done", title: "Done" },
  ],
};

const INFO: ServerInfo = { name: "folia-kanban", title: "Folia Kanban", version: "0.0.0" };

interface Fixture {
  host: BoardHost;
  repo: FakeRepo;
}

function fixture(options: { scope?: HistoryScope; userName?: string } = {}): Fixture {
  const repo = new FakeRepo(
    config,
    {
      "Tasks/Write docs.md": { fm: { status: "todo", order: 1 }, body: "The docs.\n" },
      "Tasks/Ship it.md": { fm: { status: "todo", order: 2 }, body: "" },
      "Tasks/Old thing.md": { fm: { status: "done", order: 1 }, body: "" },
    },
    () => options.scope ?? "all",
    () => options.userName ?? "",
  );
  const host: BoardHost = {
    listBoards: () => [{ path: "Board.md", name: "Board" }],
    repoFor: (path) => (path === "Board.md" ? repo : null),
  };
  return { host, repo };
}

async function call(host: BoardHost, name: string, args: unknown): Promise<unknown> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return await tool.invoke(host, args);
}

describe("the tool surface", () => {
  it("publishes a JSON Schema for every tool", () => {
    for (const tool of TOOLS) {
      expect(tool.inputSchema["type"], tool.name).toBe("object");
      expect(tool.description.length, tool.name).toBeGreaterThan(20);
    }
  });

  it("lists the vault's boards", async () => {
    const { host } = fixture();
    expect(await call(host, "list_boards", {})).toEqual({
      boards: [{ path: "Board.md", name: "Board" }],
    });
  });

  it("reads a board's columns, each card in its stored order", async () => {
    const { host } = fixture();
    const result = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { id: string; cards: { path: string }[] }[];
    };
    expect(result.columns.map((c) => c.id)).toEqual(["todo", "doing", "done"]);
    expect(result.columns[0]?.cards.map((c) => c.path)).toEqual([
      "Tasks/Write docs.md",
      "Tasks/Ship it.md",
    ]);
  });

  // The tool description promises the stored order and says a column's Sort by and Group by are
  // not applied. Sorted by priority, this column would draw "Ship it" first on the board.
  it("keeps a column's stored order even when that column sorts and groups otherwise", async () => {
    const sorted: BoardConfig = {
      ...config,
      columns: config.columns.map((c) =>
        c.id === "todo" ? { ...c, sort: "priority", group: "due" } : c,
      ),
    };
    const repo = new FakeRepo(sorted, {
      "Tasks/Write docs.md": { fm: { status: "todo", order: 1, due: "2026-12-20" }, body: "" },
      "Tasks/Ship it.md": { fm: { status: "todo", order: 2, priority: "high" }, body: "" },
    });
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: () => repo,
    };
    const result = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { cards: { path: string }[] }[];
    };
    expect(result.columns[0]?.cards.map((c) => c.path)).toEqual([
      "Tasks/Write docs.md",
      "Tasks/Ship it.md",
    ]);
  });

  // A lane is not one bucket with one `order` sequence: it pulls from every column, so its listing
  // goes column by column in board order, and only inside each column by the stored order.
  it("lists a lane's cards column by column, each column's in its stored order", async () => {
    const laned: BoardConfig = {
      ...config,
      columns: [...config.columns, { id: "hot", title: "Hot", filter: "priority:high" }],
    };
    const repo = new FakeRepo(laned, {
      "Tasks/Late todo.md": { fm: { status: "todo", order: 5, priority: "high" }, body: "" },
      "Tasks/Early doing.md": { fm: { status: "doing", order: 1, priority: "high" }, body: "" },
      "Tasks/Calm.md": { fm: { status: "todo", order: 1 }, body: "" },
    });
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: () => repo,
    };
    const result = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { id: string; cards: { path: string }[] }[];
    };
    expect(result.columns.find((c) => c.id === "hot")?.cards.map((c) => c.path)).toEqual([
      "Tasks/Late todo.md",
      "Tasks/Early doing.md",
    ]);
  });

  it("says on the board itself who each card is assigned to", async () => {
    const { host, repo } = fixture();
    repo.files.get("Tasks/Write docs.md")!.fm["assignee"] = "alex";
    repo.files.get("Tasks/Ship it.md")!.fm["assignee"] = ["alex", "ana maria"];
    const result = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { cards: { path: string; assignee?: unknown }[] }[];
    };
    // Reported raw, so an agent about to write the key back sees the shape the note holds.
    expect(result.columns[0]?.cards.map((c) => c.assignee)).toEqual([
      "alex",
      ["alex", "ana maria"],
    ]);
    // A card nobody is on says nothing, the way it already says nothing about a priority it has
    // not got — `undefined` drops out of the JSON the client actually receives.
    expect(result.columns[2]?.cards[0]?.assignee).toBeUndefined();
  });

  it("reads one card in full", async () => {
    const { host } = fixture();
    const card = (await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
    })) as { column: string; description: string };
    expect(card.column).toBe("todo");
    expect(card.description).toBe("The docs.");
  });

  it("accepts a card's title where a path is expected", async () => {
    const { host } = fixture();
    const card = (await call(host, "get_card", { board: "Board.md", card: "Ship it" })) as {
      path: string;
    };
    expect(card.path).toBe("Tasks/Ship it.md");
  });

  it("names the boards it knows when asked for one it does not", async () => {
    const { host } = fixture();
    await expect(call(host, "get_board", { board: "Nope.md" })).rejects.toThrow(/Board\.md/);
  });

  it("refuses arguments that do not match the schema", async () => {
    const { host } = fixture();
    await expect(call(host, "move_card", { board: "Board.md", card: "x" })).rejects.toThrow(
      /column/,
    );
  });
});

describe("writing through the tools", () => {
  it("creates a card in a column, with its optional fields", async () => {
    const { host, repo } = fixture();
    const created = (await call(host, "create_card", {
      board: "Board.md",
      title: "New work",
      column: "doing",
      description: "Some detail.",
      due: "2026-09-01",
      priority: "urgent",
    })) as { path: string };
    const board = await repo.loadBoard();
    expect(board.columns["doing"]).toEqual([created.path]);
    expect(board.cards[created.path]?.frontmatter).toMatchObject({
      status: "doing",
      due: "2026-09-01",
      priority: "urgent",
    });
    expect((await repo.readBody(created.path)).description).toBe("Some detail.");
    // The board learns the value, exactly as setting a priority in the panel does.
    expect(repo.config.priorities).toContain("urgent");
  });

  it("refuses a column the board does not have, and names the ones it does", async () => {
    const { host } = fixture();
    await expect(
      call(host, "create_card", { board: "Board.md", title: "x", column: "nope" }),
    ).rejects.toThrow(/todo, doing, done/);
  });

  it("moves a card and records the move in its history, the way a drag does", async () => {
    const { host, repo } = fixture();
    const moved = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      column: "done",
      position: 0,
    })) as { column: string; position: number };
    expect(moved).toEqual({
      path: "Tasks/Ship it.md",
      column: "done",
      position: 0,
    });
    expect((await repo.readBody("Tasks/Ship it.md")).history.map((h) => h.text)).toEqual([
      "Moved from Todo to Done",
    ]);
  });

  it("updates fields and writes the same history lines the panel writes", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      priority: "high",
      due: "2026-09-09",
      properties: { area: "docs" },
    });
    const card = (await repo.loadBoard()).cards["Tasks/Write docs.md"];
    expect(card?.frontmatter).toMatchObject({ priority: "high", due: "2026-09-09", area: "docs" });
    expect((await repo.readBody("Tasks/Write docs.md")).history.map((h) => h.text)).toEqual([
      "Priority → high",
      "Due → 2026-09-09",
    ]);
  });

  it("clears a field asked to be null", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      priority: "high",
    });
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      priority: null,
    });
    expect((await repo.loadBoard()).cards["Tasks/Write docs.md"]?.frontmatter.priority).toBe(
      undefined,
    );
  });

  it("sends a column change to move_card instead of writing status by hand", async () => {
    const { host } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        properties: { status: "done" },
      }),
    ).rejects.toThrow(/move_card/);
  });

  it("refuses an update that changes nothing", async () => {
    const { host } = fixture();
    await expect(
      call(host, "update_card", { board: "Board.md", card: "Tasks/Write docs.md" }),
    ).rejects.toThrow(/at least one field/);
  });

  // The signature is what read-state is decided on, so a comment signed with the reader's own name
  // is one they are never shown as new. The server therefore never reaches for that name: an agent
  // says who it is, and the write carries that.
  it("signs a comment with the author the call gives, not with the user's name", async () => {
    const { host, repo } = fixture({ userName: "rafa" });
    await call(host, "add_comment", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      text: "On it.",
      author: "assistant",
    });
    const comments = (await repo.readBody("Tasks/Write docs.md")).comments;
    expect(comments).toHaveLength(1);
    expect(comments[0]?.author).toBe("assistant");
    expect(isMine(comments[0]?.author ?? null, "rafa")).toBe(false);
  });

  it("takes an author written the way an agent would say it, `@` and all", async () => {
    const { host, repo } = fixture({ userName: "rafa" });
    await call(host, "add_comment", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      text: "Done.",
      author: " @release-bot ",
    });
    expect((await repo.readBody("Tasks/Write docs.md")).comments[0]?.author).toBe("release-bot");
  });

  it.each([
    ["empty", "", /cannot be empty/],
    ["whitespace only", "   ", /cannot be empty/],
    ["carrying a space", "Ana Maria", /one word/],
    ["carrying the prefix's own colon", "co:dex", /one word/],
    ["carrying markdown the prefix would reopen", "co*dex", /one word/],
    ["carrying an invisible control character", "\u0000self", /one word/],
  ])("refuses an author %s, writing nothing", async (_case, author, message) => {
    const { host, repo } = fixture({ userName: "rafa" });
    await expect(
      call(host, "add_comment", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        text: "hello",
        author,
      }),
    ).rejects.toThrow(message);
    expect((await repo.readBody("Tasks/Write docs.md")).comments).toEqual([]);
  });

  it("writes no comment history when the history scope does not cover comments", async () => {
    const { host, repo } = fixture({ scope: "moves" });
    await call(host, "add_comment", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      text: "Quiet.",
      author: "assistant",
    });
    expect((await repo.readBody("Tasks/Write docs.md")).history).toEqual([]);
  });

  it("adds a subtask and ticks it, history line and all", async () => {
    const { host, repo } = fixture();
    const added = (await call(host, "add_subtask", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      text: "Draft it",
    })) as { index: number };
    await call(host, "set_subtask_done", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
      index: added.index,
      text: "Draft it",
      done: true,
    });
    const body = await repo.readBody("Tasks/Write docs.md");
    expect(body.subtasks[0]).toMatchObject({ text: "Draft it", done: true });
    expect(body.history.map((h) => h.text)).toEqual([
      "Subtask added: Draft it",
      "Subtask done: Draft it",
    ]);
  });

  // The two tools have to agree on what the line is called, or the pair cannot be used together:
  // one writes the caller's string verbatim, the other compares against what the note reads back.
  it("hands add_subtask's caller the words set_subtask_done will accept", async () => {
    const { host, repo } = fixture();
    for (const text of ["  padded  ", "Draft it [status:: doing]"]) {
      const added = (await call(host, "add_subtask", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        text,
      })) as { index: number; text: string };

      await call(host, "set_subtask_done", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        index: added.index,
        text: added.text,
        done: true,
      });
    }

    expect((await repo.readBody("Tasks/Write docs.md")).subtasks.map((s) => s.done)).toEqual([
      true,
      true,
    ]);
  });

  // The shape this guards against is an agent's, not a person's: one get_card, then a loop of
  // set_subtask_done calls whose indices went stale the moment the first write reordered nothing —
  // or the moment anyone else touched the note. Naming the words too is what makes that safe.
  it("refuses a tick whose index no longer holds the line the caller named", async () => {
    const { host, repo } = fixture();
    for (const text of ["Draft it", "Ship it"]) {
      await call(host, "add_subtask", { board: "Board.md", card: "Tasks/Write docs.md", text });
    }

    await expect(
      call(host, "set_subtask_done", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        index: 0,
        text: "Ship it", // index 1, as the note actually reads
        done: true,
      }),
    ).rejects.toThrow(/reads "Draft it", not "Ship it"/);

    const body = await repo.readBody("Tasks/Write docs.md");
    expect(body.subtasks.map((s) => s.done)).toEqual([false, false]);
    expect(body.history.map((h) => h.text)).toEqual([
      "Subtask added: Draft it",
      "Subtask added: Ship it",
    ]);
  });

  it("tells two lines reading the same apart when given which of them it was", async () => {
    const { host, repo } = fixture();
    for (const text of ["Review", "Review"]) {
      await call(host, "add_subtask", { board: "Board.md", card: "Tasks/Write docs.md", text });
    }
    const card = (await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md",
    })) as { subtasks: { index: number; occurrence: number }[] };
    expect(card.subtasks.map((s) => [s.index, s.occurrence])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    // Somebody adds a line at the top: index 1 still reads "Review", but it is the first of the two.
    repo.files.get("Tasks/Write docs.md")!.body = repo.files
      .get("Tasks/Write docs.md")!
      .body.replace("- [ ] Review", "- [ ] Intro\n- [ ] Review");

    await expect(
      call(host, "set_subtask_done", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        index: 1,
        text: "Review",
        occurrence: 1,
        done: true,
      }),
    ).rejects.toThrow(/occurrence 0 of the lines reading that, not 1/);
    const body = await repo.readBody("Tasks/Write docs.md");
    expect(body.subtasks.map((s) => s.done)).toEqual([false, false, false]);
  });

  it("says how many subtasks there are when asked for one that is not there", async () => {
    const { host } = fixture();
    await expect(
      call(host, "set_subtask_done", {
        board: "Board.md",
        card: "Tasks/Write docs.md",
        index: 4,
        text: "Nothing there",
        done: true,
      }),
    ).rejects.toThrow(/no subtask 4/);
  });
});

describe("the JSON-RPC layer", () => {
  const send = async (message: unknown) => {
    const { host } = fixture();
    return await handleMessage(host, INFO, message);
  };

  it("answers initialize with the protocol version and the tool capability", async () => {
    const reply = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(reply).toMatchObject({
      id: 1,
      result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: INFO },
    });
  });

  it("lists every tool with its schema", async () => {
    const reply = await send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (reply?.result as { tools: { name: string }[] }).tools;
    expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
  });

  it("returns a tool's result as one text block", async () => {
    const reply = await send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_boards", arguments: {} },
    });
    const result = reply?.result as { content: { type: string; text: string }[]; isError: boolean };
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      boards: [{ path: "Board.md", name: "Board" }],
    });
  });

  it("hands a tool failure back to the model rather than to the transport", async () => {
    const reply = await send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_board", arguments: { board: "Missing.md" } },
    });
    expect(reply?.error).toBeUndefined();
    expect(reply?.result).toMatchObject({ isError: true });
  });

  it("refuses an unknown tool as a protocol error", async () => {
    const reply = await send({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "delete_everything" },
    });
    expect(reply?.error?.code).toBe(-32602);
  });

  it("refuses an unknown method", async () => {
    const reply = await send({ jsonrpc: "2.0", id: 6, method: "resources/list" });
    expect(reply?.error?.code).toBe(-32601);
  });

  it("answers a notification with nothing at all", async () => {
    expect(await send({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  });

  // JSON-RPC calls a message a notification when it carries no `id` member at all. `"id": null` is
  // a request — a malformed one, and one some client libraries send by accident. Treating it as a
  // notification carried the write out and then said nothing, so the board changed under an agent
  // that was never told it had.
  it("answers a request whose id is null, rather than writing in silence", async () => {
    const { host, repo } = fixture();
    const reply = await handleMessage(host, INFO, {
      jsonrpc: "2.0",
      id: null,
      method: "tools/call",
      params: {
        name: "move_card",
        arguments: { board: "Board.md", card: "Tasks/Ship it.md", column: "done" },
      },
    });
    expect(reply).not.toBeNull();
    expect(reply?.id).toBeNull();
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter.status).toBe("done");
  });

  // A client matches a reply to its call by id. Answering `null` to a malformed request hands it
  // an error it cannot attribute to anything it sent — the one failure it most needs to place.
  it("keeps the id of a malformed request, so the client can place the error", async () => {
    const reply = await send({ jsonrpc: "2.0", id: 7, method: 123 });
    expect(reply?.id).toBe(7);
    expect(reply?.error?.code).toBe(-32600);
  });

  it("still answers with a null id when the request carries none it can use", async () => {
    const reply = await send({ hello: "there" });
    expect(reply?.id).toBeNull();
  });

  it("answers ping", async () => {
    const reply = await send({ jsonrpc: "2.0", id: 7, method: "ping" });
    expect(reply?.result).toEqual({});
  });

  it("refuses a message that is not JSON-RPC", async () => {
    const reply = await send({ hello: "there" });
    expect(reply?.error?.code).toBe(-32600);
  });
});

// Everything below was found in review of the first version of this server: each one
// is a way an agent was handed a board that did not match the board.
describe("the shapes a board can take that a column listing hides", () => {
  /** A parent whose child sits in the same column: the board draws the child inside the parent, so
   *  the child is in no column of its own. */
  function nested(): Fixture {
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Parent.md": {
          fm: { status: "todo", order: 1 },
          body: "\n## Subtasks\n\n- [ ] [[Child]]\n",
        },
        "Tasks/Child.md": { fm: { status: "todo", order: 1 }, body: "" },
      },
      () => "all",
      () => "",
    );
    return {
      repo,
      host: {
        listBoards: () => [{ path: "Board.md", name: "Board" }],
        repoFor: (path) => (path === "Board.md" ? repo : null),
      },
    };
  }

  it("reports a nested subcard under its parent, so no card is missing from the board", async () => {
    const { host } = nested();
    const result = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { id: string; cards: { path: string; children?: { path: string }[] }[] }[];
    };
    const todo = result.columns.find((c) => c.id === "todo");
    expect(todo?.cards.map((c) => c.path)).toEqual(["Tasks/Parent.md"]);
    expect(todo?.cards[0]?.children?.map((c) => c.path)).toEqual(["Tasks/Child.md"]);
  });

  // What the client actually receives is the JSON, where an undefined field is simply absent —
  // which is the difference between "this card has no children" and "this card has an empty list".
  it("leaves `children` out of the JSON for a card that has none", async () => {
    const { host } = fixture();
    const result = await call(host, "get_board", { board: "Board.md" });
    const wire = JSON.parse(JSON.stringify(result)) as {
      columns: { cards: Record<string, unknown>[] }[];
    };
    expect(wire.columns[0]?.cards[0]).not.toHaveProperty("children");
  });
});

describe("a checklist line standing in a column of its own", () => {
  /** One note whose checklist line claims a column, so the board shows two cards for one file. */
  function claimed(claim = "doing", above = ""): Fixture {
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Write docs.md": {
          fm: { status: "todo", order: 1 },
          body: `\n## Subtasks\n\n${above}- [ ] Draft it [status:: ${claim}]\n`,
        },
      },
      () => "all",
      () => "",
    );
    return {
      repo,
      host: {
        listBoards: () => [{ path: "Board.md", name: "Board" }],
        repoFor: (path) => (path === "Board.md" ? repo : null),
      },
    };
  }

  // The synthetic card carries its parent's file name, so matching on that made every claimed line
  // a rival of the note it lives in — and a board with one card became too ambiguous to address.
  it("does not answer to its parent's file name", async () => {
    const { host } = claimed();
    const card = (await call(host, "get_card", {
      board: "Board.md",
      card: "Write docs",
    })) as { path: string };
    expect(card.path).toBe("Tasks/Write docs.md");
  });

  it("is refused a position rather than being given one that is ignored", async () => {
    const { host } = claimed();
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:0",
        column: "done",
        position: 0,
      }),
    ).rejects.toThrow(/ordered by its place in its parent's list/);
  });

  // Moving it where it already is writes nothing, which used to be reported as "not a card on this
  // board" — a denial of the card `get_board` had listed one call earlier.
  it("is reported as where it is when it is already there", async () => {
    const { host } = claimed();
    const result = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md#todo:0",
      column: "doing",
      line: await reported(host, "Tasks/Write docs.md#todo:0"),
    })) as { column: string };
    expect(result.column).toBe("doing");
  });

  /** The `line` get_board reported for a checklist line's card — what an agent hands back. */
  async function reported(host: BoardHost, path: string): Promise<unknown> {
    const board = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { cards: { path: string; line?: unknown }[] }[];
    };
    const card = board.columns.flatMap((c) => c.cards).find((c) => c.path === path);
    return card?.line;
  }

  it("reports the line it stands for, occurrence and claim included, from both readers", async () => {
    const { host } = claimed();
    const line = {
      kind: "todo",
      text: "Draft it",
      done: false,
      status: "doing",
      index: 0,
      occurrence: 0,
    };
    expect(await reported(host, "Tasks/Write docs.md#todo:0")).toEqual(line);
    const card = await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md#todo:0",
    });
    expect(card).toMatchObject({ line, subtaskIndex: 0, claimedColumn: "doing" });
  });

  // A position alone is exactly what let a move land on whatever line had slid into it.
  it("refuses a move that names the line by its position alone", async () => {
    const { host, repo } = claimed();
    const before = repo.files.get("Tasks/Write docs.md")!.body;
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:0",
        column: "done",
      }),
    ).rejects.toThrow(/Pass its `line` exactly as get_board or get_card reported it/);
    // The same holds for a line named by its words: the claim is still what the move replaces.
    await expect(
      call(host, "move_card", { board: "Board.md", card: "Draft it", column: "done" }),
    ).rejects.toThrow(/Pass its `line`/);
    expect(repo.files.get("Tasks/Write docs.md")!.body).toBe(before);
  });

  it("moves the line it was read as", async () => {
    const { host, repo } = claimed();
    const line = await reported(host, "Tasks/Write docs.md#todo:0");
    const result = await call(host, "move_card", {
      board: "Board.md",
      card: "Draft it",
      column: "done",
      line,
    });
    expect(result).toMatchObject({ column: "done" });
    expect(repo.files.get("Tasks/Write docs.md")!.body).toContain("- [x] Draft it [status:: done]");
  });

  // The agent read the board, the person removed a line above, and the placed todo the agent meant
  // is now line 0 while another placed todo sits at line 1. Without the reading, the move would
  // have gone to that other line.
  it("refuses a line that moved since it was read, and writes nothing", async () => {
    const { host, repo } = claimed("doing", "- [ ] Above\n- [ ] Also placed [status:: doing]\n");
    const line = await reported(host, "Tasks/Write docs.md#todo:2");
    repo.files.get("Tasks/Write docs.md")!.body =
      "\n## Subtasks\n\n- [ ] Above\n- [ ] Draft it [status:: doing]\n- [ ] Next [status:: doing]\n";
    const before = repo.files.get("Tasks/Write docs.md")!.body;
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:2",
        column: "done",
        line,
      }),
    ).rejects.toThrow(/no longer reads "Draft it"/);
    expect(repo.files.get("Tasks/Write docs.md")!.body).toBe(before);
  });

  it("refuses to replace a claim somebody changed since it was read", async () => {
    const { host, repo } = claimed();
    const line = await reported(host, "Tasks/Write docs.md#todo:0");
    repo.files.get("Tasks/Write docs.md")!.body =
      "\n## Subtasks\n\n- [ ] Draft it [status:: done]\n";
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:0",
        column: "todo",
        line,
      }),
    ).rejects.toThrow(/now claims "done" where this write replaces "doing"/);
  });

  // Nothing to write by the agent's reading is not the same as nothing having changed: a line that
  // reads differently now is refused, rather than reported as moved.
  it("refuses a move its stale reading says is already done", async () => {
    const { host, repo } = claimed();
    const line = await reported(host, "Tasks/Write docs.md#todo:0");
    repo.files.get("Tasks/Write docs.md")!.body =
      "\n## Subtasks\n\n- [ ] Review it [status:: done]\n";
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:0",
        column: "doing",
        line,
      }),
    ).rejects.toThrow(/no longer reads the way `line` says/);
  });

  it("refuses to overwrite a box somebody ticked by hand since it was read", async () => {
    const { host, repo } = claimed();
    const line = await reported(host, "Tasks/Write docs.md#todo:0");
    repo.files.get("Tasks/Write docs.md")!.body =
      "\n## Subtasks\n\n- [x] Draft it [status:: doing]\n";
    const before = repo.files.get("Tasks/Write docs.md")!.body;
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:0",
        column: "todo",
        line,
      }),
    ).rejects.toThrow(/its box is ticked now/);
    expect(repo.files.get("Tasks/Write docs.md")!.body).toBe(before);
  });

  it("refuses a line that links a child card, whose column is the child's own", async () => {
    const repo = new FakeRepo(config, {
      "Tasks/Parent.md": {
        fm: { status: "todo", order: 1 },
        body: "\n## Subtasks\n\n- [ ] [[Child]]\n",
      },
      "Tasks/Child.md": { fm: { status: "doing", order: 1 }, body: "" },
    });
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path) => (path === "Board.md" ? repo : null),
    };
    const before = repo.files.get("Tasks/Parent.md")!.body;
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Parent.md#todo:0",
        column: "done",
        line: { index: 0, text: "[[Child]]", occurrence: 0, done: false },
      }),
    ).rejects.toThrow(/links a card of its own/);
    expect(repo.files.get("Tasks/Parent.md")!.body).toBe(before);
  });

  it("tells two lines reading the same apart by which of them it was", async () => {
    const { host, repo } = claimed("doing", "- [ ] Draft it\n");
    const line = await reported(host, "Tasks/Write docs.md#todo:1");
    expect(line).toMatchObject({ index: 1, occurrence: 1 });
    // A line lands above both: line 1 still reads "Draft it", but it is the first of the two now.
    repo.files.get("Tasks/Write docs.md")!.body =
      "\n## Subtasks\n\n- [ ] Intro\n- [ ] Draft it\n- [ ] Draft it [status:: doing]\n";
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:1",
        column: "done",
        line,
      }),
    ).rejects.toThrow(/no longer the same one of the lines reading that/);
  });

  it("refuses a reading of another line than the card it names", async () => {
    const { host } = claimed();
    const line = { index: 3, text: "Draft it", occurrence: 0, done: false, status: "doing" };
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Write docs.md#todo:0",
        column: "done",
        line,
      }),
    ).rejects.toThrow(/`line` is line 3 of "Tasks\/Write docs.md", but .* names line 0/);
  });

  it("refuses a reading handed along with a note, which has no line to hold it to", async () => {
    const { host } = fixture();
    await expect(
      call(host, "move_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        column: "done",
        line: { index: 0, text: "x", occurrence: 0, done: false },
      }),
    ).rejects.toThrow(/is a note, not a checklist line/);
  });

  it("still refuses a card that really is not on the board", async () => {
    const { host } = fixture();
    await expect(
      call(host, "move_card", { board: "Board.md", card: "Tasks/Ghost.md", column: "done" }),
    ).rejects.toThrow(/No card "Tasks\/Ghost\.md"/);
  });

  // Moved home to its parent's column, the line stops being a card of its own: the board draws it
  // back inside the note and mints no tile. The write still happened, so reporting `null` would
  // tell the agent its move failed and invite it to do the whole thing again.
  it("is reported as in its parent's column when it is moved back home", async () => {
    const { host, repo } = claimed();
    const result = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/Write docs.md#todo:0",
      column: "todo",
      line: await reported(host, "Tasks/Write docs.md#todo:0"),
    })) as { column: string | null; position?: number };
    expect(result.column).toBe("todo");
    // No tile of its own, so no slot to report — rather than the -1 an indexOf miss would give.
    expect(result.position).toBeUndefined();
    expect((await repo.readBody("Tasks/Write docs.md")).subtasks[0]?.status ?? "").toBe("");
  });
});

describe("a subcard moved into the column its parent is in", () => {
  /** A parent in `todo` with a genuinely-nested child, which the board draws inside it. */
  function nested(childStatus = "doing"): Fixture {
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Parent.md": {
          fm: { status: "todo", order: 1 },
          body: "\n## Subtasks\n\n- [ ] [[Child]]\n",
        },
        "Tasks/Child.md": { fm: { status: childStatus, order: 1 }, body: "" },
      },
      () => "all",
      () => "",
    );
    return {
      repo,
      host: {
        listBoards: () => [{ path: "Board.md", name: "Board" }],
        repoFor: (path) => (path === "Board.md" ? repo : null),
      },
    };
  }

  // `get_board` hands an agent this card's path under its parent's `children`, so asking to move
  // it is an ordinary next step — and landing it in the parent's column is the ordinary answer.
  it("is reported where it landed, not as a card that vanished", async () => {
    const { host, repo } = nested();
    const result = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/Child.md",
      column: "todo",
    })) as { column: string | null };
    expect(result.column).toBe("todo");
    const board = await repo.loadBoard();
    expect(board.cards["Tasks/Child.md"]?.frontmatter.status).toBe("todo");
    // The premise of the test: it really is drawn inside its parent rather than as its own tile.
    expect(board.columns["todo"]).not.toContain("Tasks/Child.md");
    expect(board.childrenOf["Tasks/Parent.md"]).toContain("Tasks/Child.md");
  });

  it("still reports a column of its own when it has one", async () => {
    const { host } = nested();
    const result = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/Child.md",
      column: "done",
    })) as { column: string | null; position?: number };
    expect(result.column).toBe("done");
    expect(result.position).toBe(0);
  });
});

describe("the frontmatter keys update_card will not write by hand", () => {
  it("refuses a title, which belongs to the rename that also fixes the links", async () => {
    const { host, repo } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        properties: { title: "Renamed by hand" },
      }),
    ).rejects.toThrow(/renames the note and its inbound links/);
    const board = await repo.loadBoard();
    expect(board.cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty("title");
  });

  it("refuses the board flag, which would make a card answer as a board of its own", async () => {
    const { host } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        properties: { "folia-board": true },
      }),
    ).rejects.toThrow(/makes a note a board/);
  });

  // A column's `agent:` starts a program on this computer. No board's note is a card, so no tool
  // reaches one, but a card a person later turns into a board by hand would bring its `columns`
  // along. The card's own override is a value the launch hands to that program, so it is the
  // user's to write, not an agent's.
  it.each([
    ["agent", "opus"],
    ["columns", ["todo", "done"]],
  ])("refuses %s, which decides what a program on this computer runs", async (key, value) => {
    const { host, repo } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        properties: { [key]: value },
      }),
    ).rejects.toThrow(/starts programs on this computer/);
    const board = await repo.loadBoard();
    expect(board.cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty(key);
  });

  it("lets an agent clear its own run marker with null, the way it says it stopped", async () => {
    const { host, repo } = fixture();
    await repo.setFrontmatter("Tasks/Ship it.md", { "agent-run": { id: "a1", column: "todo" } });
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { "agent-run": null },
    });
    const board = await repo.loadBoard();
    expect(board.cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty("agent-run");
  });
});

describe("what a connected assistant can make a board read", () => {
  // The tools reach the boards and the notes they use as cards, and nothing else. A board reads
  // the folder its own note names, so that holds only while no tool write can make a note a board
  // or change the folder a board names. These run the tools on the plugin's own vault host, where
  // a note's properties are what Obsidian reads at the top of its text.
  const BOARD_A =
    "---\nfolia-board: true\ncard-folder: Work/Cards\ncolumns:\n  - todo\n  - done\n---\n";
  const BOARD_B =
    "---\nfolia-board: true\ncard-folder: Work/Cards/B\ncolumns:\n  - todo\n  - done\n---\n";
  const A = "Work/Board A.md";
  const B = "Work/Cards/Board B.md";
  const BARE = "Work/Cards/Bare card.md";
  const DIARY = "Private/Diary.md";
  const DIARY_TEXT = "---\nmood: tired\n---\nA private note that is on no board.\n";

  function vault() {
    const app = new FakeApp();
    app.vault.addFile(A, BOARD_A);
    app.vault.addFile("Work/Cards/Ordinary card.md", "---\nstatus: todo\n---\nJust a card.\n");
    // Another board, whose note sits in Board A's card folder.
    app.vault.addFile(B, BOARD_B);
    app.vault.addFile("Work/Cards/B/B card.md", "---\nstatus: todo\n---\nB's own card.\n");
    // Written by hand, with nothing at the top: a card needs only a title.
    app.vault.addFile(BARE, "Body only, no properties.\n");
    app.vault.addFile(DIARY, DIARY_TEXT);
    const host = vaultBoardHost({
      app: app as unknown as App,
      getSettings: () => DEFAULT_SETTINGS,
    });
    return { app, host };
  }

  const boardPaths = async (host: BoardHost) =>
    ((await call(host, "list_boards", {})) as { boards: { path: string }[] }).boards.map(
      (b) => b.path,
    );

  /** Every card path a board's listing names, nested ones included. */
  async function cardsOn(host: BoardHost, board: string): Promise<string[]> {
    interface Listed {
      path: string;
      children?: Listed[];
    }
    const listing = (await call(host, "get_board", { board })) as {
      columns: { cards: Listed[] }[];
    };
    const walk = (cards: Listed[]): string[] =>
      cards.flatMap((c) => [c.path, ...walk(c.children ?? [])]);
    return walk(listing.columns.flatMap((c) => c.cards));
  }

  /** The boards through which `get_card` hands back the note at `path`. */
  async function boardsReading(host: BoardHost, path: string): Promise<string[]> {
    const reading: string[] = [];
    for (const board of await boardPaths(host)) {
      const read = await call(host, "get_card", { board, card: path }).then(
        () => true,
        () => false,
      );
      if (read) reading.push(board);
    }
    return reading;
  }

  it("reads a note with an impossible due date and preserves it when editing another field", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Old date.md";
    app.vault.addFile(card, "---\ndue: 2026-13-45\n---\nBody.\n");
    expect(await call(host, "get_card", { board: A, card })).toMatchObject({
      frontmatter: { due: "2026-13-45" },
    });
    await call(host, "update_card", { board: A, card, description: "Revised." });
    expect(app.vault.text(card)).toBe("---\ndue: 2026-13-45\n---\nRevised.\n");
  });

  it("lists another board's note as a board, and never as a card of the board whose folder holds it", async () => {
    const { host } = vault();
    expect((await boardPaths(host)).sort()).toEqual([B, A].sort());
    expect((await cardsOn(host, A)).sort()).toEqual(
      ["Work/Cards/B/B card.md", BARE, "Work/Cards/Ordinary card.md"].sort(),
    );
    for (const board of await boardPaths(host))
      for (const other of await boardPaths(host))
        expect(await cardsOn(host, board), `${other} on ${board}`).not.toContain(other);
  });

  it.each([
    ...["card-folder", "card_folder", "card-title", "card_title", "folia-view", "priorities"].map(
      (key) =>
        [
          `update_card setting ${key}`,
          "update_card",
          { properties: { [key]: "Private" } },
        ] as const,
    ),
    ["update_card setting relations", "update_card", { properties: { relations: ["blocks"] } }],
    ["update_card rewriting its text", "update_card", { description: "Rewritten." }],
    ["update_card retitling it", "update_card", { title: "Renamed board" }],
    ["add_comment", "add_comment", { text: "Seen.", author: "assistant" }],
    ["add_subtask", "add_subtask", { text: "One more step" }],
    ["set_subtask_done", "set_subtask_done", { index: 0, text: "One more step", done: true }],
    ["move_card", "move_card", { column: "done" }],
  ] as const)(
    "refuses %s on another board's note reached through a board whose folder holds it",
    async (_case, tool, args) => {
      const { app, host } = vault();
      await expect(call(host, tool, { board: A, card: B, ...args })).rejects.toThrow(
        /No card "Work\/Cards\/Board B\.md"/,
      );
      expect(app.vault.text(B)).toBe(BOARD_B);
      expect(await boardsReading(host, DIARY)).toEqual([]);
    },
  );

  // At the very top of a note, a `---` line opens the note's properties, which is where
  // `folia-board` and `card-folder` live. Obsidian reads a lone carriage return as a line break
  // there too, so all three line endings are tried.
  it.each([
    ["\\n", "\n"],
    ["\\r\\n", "\r\n"],
    ["\\r", "\r"],
  ])(
    "keeps a description as text on a card with no properties, its lines ending in %s",
    async (_eol, eol) => {
      const { app, host } = vault();
      const description = ["---", "folia-board: true", "card-folder: Private", "---", "hello"].join(
        eol,
      );
      await call(host, "update_card", { board: A, card: BARE, description });
      // Obsidian reads the note again a moment after any write; this is that moment.
      app.metadataCache.catchUp(BARE);

      expect(obsidianReader(app.vault.text(BARE) ?? "")).toBeNull();
      expect(await boardPaths(host)).not.toContain(BARE);
      expect(await boardsReading(host, DIARY)).toEqual([]);
      const read = (await call(host, "get_card", { board: A, card: BARE })) as {
        description: string;
        frontmatter: Record<string, unknown>;
      };
      expect(read.frontmatter).toEqual({});
      expect(read.description.replace(/\r\n?/g, "\n")).toBe(description.replace(/\r\n?/g, "\n"));
    },
  );

  it("keeps a new card's description as text too", async () => {
    const { app, host } = vault();
    const description = "---\nfolia-board: true\ncard-folder: Private\n---\nhello";
    const { path } = (await call(host, "create_card", {
      board: A,
      title: "Made here",
      column: "todo",
      description,
    })) as { path: string };
    app.metadataCache.catchUp(path);

    expect(await boardPaths(host)).not.toContain(path);
    expect(await boardsReading(host, DIARY)).toEqual([]);
    expect(
      ((await call(host, "get_card", { board: A, card: path })) as { description: string })
        .description,
    ).toBe(description);
  });

  it("still edits a card written by hand with nothing at the top", async () => {
    const { app, host } = vault();
    await call(host, "update_card", {
      board: A,
      card: BARE,
      description: "New words.",
      properties: { area: "home" },
    });
    app.metadataCache.catchUp(BARE);
    const read = (await call(host, "get_card", { board: A, card: BARE })) as {
      description: string;
      frontmatter: Record<string, unknown>;
    };
    expect(read.description).toBe("New words.");
    expect(read.frontmatter).toEqual({ area: "home" });
    const { path } = (await call(host, "update_card", {
      board: A,
      card: BARE,
      title: "Bare card, renamed",
    })) as { path: string };
    expect(path).toBe("Work/Cards/Bare card, renamed.md");
  });

  // A description may open with a dividing line, `---` in Markdown, and lines between two of them.
  // It stays exactly that, on a card with properties and on one without, and saving it again
  // changes nothing.
  it.each([
    ["with properties", "Work/Cards/Ordinary card.md", { status: "todo" }],
    ["with nothing at the top", BARE, {}],
  ])(
    "keeps a description that opens with a dividing line, on a card %s",
    async (_case, card, frontmatter) => {
      const { app, host } = vault();
      const description = "---\nBetween two dividing lines.\n---\nThen the rest.";
      await call(host, "update_card", { board: A, card, description });
      app.metadataCache.catchUp(card);
      const once = app.vault.text(card);
      const read = (await call(host, "get_card", { board: A, card })) as {
        description: string;
        frontmatter: Record<string, unknown>;
      };
      expect(read.description).toBe(description);
      expect(read.frontmatter).toEqual(frontmatter);

      await call(host, "update_card", { board: A, card, description });
      expect(app.vault.text(card)).toBe(once);
    },
  );

  // Taking a note's last property away takes its whole block away and leaves the text below exactly
  // as it was (Obsidian 1.12.7 and 1.15.1). Text that would read as properties on its own is
  // therefore kept as text under properties too, so that no way of emptying the block makes it a
  // board's properties: a ticked subtask putting its child back in its parent's column, a property
  // cleared by hand, or a retitle that no longer needs `title`.
  const OPENS_A_BOARD = "---\nfolia-board: true\ncard-folder: Private\n---\nhi";

  it("keeps a card a card when a ticked subtask sends it back and takes its last property away", async () => {
    const { app, host } = vault();
    const parent = (await call(host, "create_card", {
      board: A,
      title: "Parent",
      column: "todo",
    })) as { path: string };
    const child = (await call(host, "create_card", {
      board: A,
      title: "Child",
      column: "done",
      description: OPENS_A_BOARD,
    })) as { path: string };
    await call(host, "add_subtask", { board: A, card: parent.path, text: "[[Child]]" });
    await call(host, "update_card", {
      board: A,
      card: child.path,
      properties: { type: null, created: null },
    });
    for (const done of [true, false])
      await call(host, "set_subtask_done", {
        board: A,
        card: parent.path,
        index: 0,
        text: "[[Child]]",
        done,
      });
    app.metadataCache.catchUp(child.path);

    expect(obsidianReader(app.vault.text(child.path) ?? "")).toBeNull();
    expect(await boardPaths(host)).not.toContain(child.path);
    expect(await boardsReading(host, DIARY)).toEqual([]);
    expect(app.vault.text(DIARY)).toBe(DIARY_TEXT);
  });

  it.each([
    [
      "a property added and then cleared",
      BARE,
      [{ properties: { temp: "x" } }, { description: OPENS_A_BOARD, properties: { temp: null } }],
    ],
    [
      "its only property cleared in the same call",
      "Work/Cards/Tagged.md",
      [{ description: OPENS_A_BOARD, properties: { tags: null } }],
    ],
  ] as const)("keeps a card a card through %s", async (_case, card, calls) => {
    const { app, host } = vault();
    app.vault.addFile("Work/Cards/Tagged.md", "---\ntags:\n  - work\n---\nBody.\n");
    for (const args of calls) await call(host, "update_card", { board: A, card, ...args });
    app.metadataCache.catchUp(card);

    expect(await boardPaths(host)).not.toContain(card);
    expect(await boardsReading(host, DIARY)).toEqual([]);
    const read = (await call(host, "get_card", { board: A, card })) as { description: string };
    expect(read.description).toBe(OPENS_A_BOARD);
  });

  it("keeps a card a card when a retitle drops the `title` that was its only property", async () => {
    const { app, host } = vault();
    app.vault.addFile("Work/Cards/A B.md", "---\ntitle: A / B\n---\nBody.\n");
    const { path } = (await call(host, "update_card", {
      board: A,
      card: "Work/Cards/A B.md",
      description: OPENS_A_BOARD,
      title: "Plain",
    })) as { path: string };
    app.metadataCache.catchUp(path);

    expect(path).toBe("Work/Cards/Plain.md");
    expect(obsidianReader(app.vault.text(path) ?? "")).toBeNull();
    expect(await boardsReading(host, DIARY)).toEqual([]);
  });

  // A note written before text was kept this way can hold it straight under its properties. The
  // text is moved down before any property write, so emptying the block leaves it text as well.
  it("keeps text written straight under the properties as text when the last one goes", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Older.md";
    app.vault.addFile(card, `---\ntags:\n  - work\n---\n${OPENS_A_BOARD}\n`);
    await call(host, "update_card", { board: A, card, properties: { tags: null } });
    app.metadataCache.catchUp(card);

    expect(obsidianReader(app.vault.text(card) ?? "")).toBeNull();
    expect(await boardsReading(host, DIARY)).toEqual([]);
  });

  // The metadata cache lags a write by a tick: a note a person has just made a board can still be
  // cached with the properties it had as a card. Its own text says board, and that is enough.
  it.each(["card-folder", "card_folder"])(
    "refuses %s on another board's note while the cache still holds its earlier properties",
    async (key) => {
      const { app, host } = vault();
      app.metadataCache.setFrontmatter(B, { status: "todo" });
      await expect(
        call(host, "update_card", { board: A, card: B, properties: { [key]: "Private" } }),
      ).rejects.toThrow(/No card "Work\/Cards\/Board B\.md"/);
      expect(app.vault.text(B)).toBe(BOARD_B);
      expect(await boardsReading(host, DIARY)).toEqual([]);
    },
  );

  // "Convert to Folia board" keeps a folder the note already names, so a card carrying one would
  // become a board reading wherever it says. Every board key is refused, in every spelling.
  it.each(["card-folder", "card_folder"])(
    "refuses %s on a card, so a card a person turns into a board reads the folder it is given",
    async (key) => {
      const { app, host } = vault();
      const card = "Work/Cards/Ordinary card.md";
      await expect(
        call(host, "update_card", { board: A, card, properties: { [key]: "Private" } }),
      ).rejects.toThrow(/one of a board's own settings/);
      await app.fileManager.processFrontMatter(
        app.vault.getFileByPath(card)!,
        (fm: Record<string, unknown>) => void applyBoardFrontmatter(fm, "./Cards"),
      );
      app.metadataCache.catchUp(card);
      expect(await boardsReading(host, DIARY)).toEqual([]);
    },
  );

  // A note not indexed yet is read from its text, the way Obsidian reads it: after byte-order
  // marks, of which a read drops only one and the reader one more, and with lone carriage returns
  // as line breaks.
  it.each([
    [
      "two byte-order marks",
      "\uFEFF\uFEFF---\nfolia-board: true\ncard-folder: Work/Cards/B\n---\nInner.\n",
    ],
    ["lone carriage returns", "---\rfolia-board: true\rcard-folder: Work/Cards/B\r---\rInner.\r"],
  ])(
    "never lists a board's note not indexed yet as a card, when it opens with %s",
    async (_kind, text) => {
      const { app, host } = vault();
      app.vault.addFile(B, text);
      app.metadataCache.setFrontmatter(B, undefined);
      await expect(call(host, "get_card", { board: A, card: B })).rejects.toThrow(/No card/);
    },
  );

  // Obsidian reads properties after a byte-order mark, and removing a repeated heading can bring
  // one to the very top of a note.
  it("keeps a block behind a byte-order mark as text when the heading above it is removed", async () => {
    const { app, host } = vault();
    await call(host, "update_card", {
      board: A,
      card: BARE,
      description: `# Bare card\n\n\uFEFF${OPENS_A_BOARD}`,
    });
    const cleaned = withoutRepeatedHeading(app.vault.text(BARE) ?? "", "Bare card") ?? "";
    expect(cleaned).not.toBe("");
    expect(obsidianReader(decoded(cleaned))).toBeNull();
  });

  // Obsidian shows a note's properties up to the first line that starts with `---`, and rewrites
  // them up to the first line that is exactly `---`. Where those differ, a property write would
  // turn the lines between into properties, and a text write can move where the second one is.
  it("refuses a property write that would turn text below the properties into properties", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Odd close.md";
    const text =
      "---\nstatus: todo\n---x: 1\nfolia-board: true\ncard-folder: Private\n---\nBody.\n";
    app.vault.addFile(card, text);
    await expect(
      call(host, "update_card", { board: A, card, properties: { area: "home" } }),
    ).rejects.toThrow(/make that line exactly `---`/);
    expect(app.vault.text(card)).toBe(text);
  });

  it("refuses a text write on a note whose closing line Obsidian's writer does not take for one", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Odd close.md";
    const text = "---\nstatus: todo\n---x\nBody.\n";
    app.vault.addFile(card, text);
    await expect(
      call(host, "update_card", { board: A, card, description: "Words.\n---\nMore." }),
    ).rejects.toThrow(/make that line exactly `---`/);
    expect(app.vault.text(card)).toBe(text);
  });

  // A context's own note configures that context and is no card, so no card is ever named like it.
  it("names a card titled like a context's own note so that it stays a card", async () => {
    const { host } = vault();
    const { path } = (await call(host, "create_card", {
      board: A,
      title: "_context",
      column: "todo",
    })) as { path: string };
    expect(path).toBe("Work/Cards/_context card.md");
    const read = (await call(host, "get_card", { board: A, card: path })) as { title: string };
    expect(read.title).toBe("_context");
  });

  // A cut can leave a reserved name that no title spelled: the dots are trimmed after the name is
  // judged, unless the name written is judged last.
  const DOTTED = `_context${".".repeat(95)}x`;

  it("never names a new card like a context's own note, however its title is cut", async () => {
    const { app, host } = vault();
    const { path } = (await call(host, "create_card", {
      board: A,
      title: DOTTED,
      column: "todo",
    })) as { path: string };
    expect(path).toBe("Work/Cards/_context card.md");
    expect(app.vault.getFileByPath("Work/Cards/_context.md")).toBeNull();
    await expect(call(host, "get_card", { board: A, card: path })).resolves.toBeDefined();
  });

  it("never renames a card in a context's folder to that context's own note", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Ops/Task.md";
    app.vault.addFile(card, "---\nstatus: todo\n---\nCard body.\n");
    const renamed = (await call(host, "update_card", {
      board: A,
      card,
      properties: { "context-name": "Hijacked", color: "#ff0000", label: "pwned" },
      title: DOTTED,
    })) as { path: string };
    expect(renamed.path).toBe("Work/Cards/Ops/_context card.md");
    expect(app.vault.getFileByPath("Work/Cards/Ops/_context.md")).toBeNull();
    await expect(call(host, "get_card", { board: A, card: renamed.path })).resolves.toBeDefined();
  });

  it.each(["CON", "nul", "Com1", "LPT9"])(
    "never names a card %s, the device name its title is cut down to",
    async (device) => {
      const { host } = vault();
      const { path } = (await call(host, "create_card", {
        board: A,
        title: `${device} ${".".repeat(110)}x`,
        column: "todo",
      })) as { path: string };
      expect(path).toBe(`Work/Cards/${device} card.md`);
    },
  );

  // A dividing line with nothing closing it is not properties yet. A `---` line a person adds
  // below it later would make it so, and the description is the assistant's to write.
  it("keeps a description that opens with an unclosed dividing line text, whatever is added below it", async () => {
    const { app, host } = vault();
    await call(host, "update_card", {
      board: A,
      card: BARE,
      description: "---\nfolia-board: true\ncard-folder: Private",
    });
    expect(app.vault.text(BARE)).toBe("\n---\nfolia-board: true\ncard-folder: Private\n");
    // Later a person adds a dividing line at the bottom of the note.
    app.vault.addFile(BARE, `${app.vault.text(BARE)}\n---\nMore notes.\n`);
    app.metadataCache.catchUp(BARE);
    expect(app.vault.frontmatter(BARE)).toEqual({});
    expect(await boardPaths(host)).not.toContain(BARE);
    await expect(call(host, "get_card", { board: BARE, card: DIARY })).rejects.toThrow();
  });

  // Where Obsidian's reader, its property writer and Folia's parser read a note differently, a
  // property write puts a second block above the properties the note shows. So such a note is not
  // written at all, and the refusal says what a person does to the note.
  const UNWRITABLE: [string, (note: string) => string, RegExp][] = [
    ["a byte-order mark first", (note) => `\uFEFF${note}`, /text-encoding mark/],
    ["lone carriage returns", (note) => note.replace(/\n/g, "\r"), /old-style line endings/],
    [
      "spaces after its closing line",
      (note) => note.replace(/\n---\n/, "\n--- \n"),
      /Source mode.*exactly `---`/,
    ],
  ];
  const INNER =
    "---\nfolia-board: true\ncard-folder: Work/Cards/Inner\ncolumns:\n  - todo\n  - id: doing\n    agent:\n      cwd: /tmp\n  - done\n---\n# Secret board notes\n";

  it.each(UNWRITABLE)(
    "leaves a board's note with %s as it was when a new card brings a new priority",
    async (_, shaped, why) => {
      const { app, host } = vault();
      const board = "Work/Odd board.md";
      app.vault.addFile(board, shaped(INNER));
      app.vault.addFolder("Work/Cards/Inner");
      await expect(
        call(host, "create_card", { board, title: "New task", column: "todo", priority: "urgent" }),
      ).rejects.toThrow(why);
      app.metadataCache.catchUp(board);
      expect(app.vault.text(board)).toBe(shaped(INNER));
      expect(app.vault.frontmatter(board)).toMatchObject({
        "folia-board": true,
        "card-folder": "Work/Cards/Inner",
      });
      expect(await boardPaths(host)).toContain(board);
      // Refused before the card was made, not after.
      expect(app.vault.getFileByPath("Work/Cards/Inner/New task.md")).toBeNull();
    },
  );

  it.each(UNWRITABLE)(
    "keeps a nested board's note with %s a board, and its card untouched, when a card is given a new priority",
    async (_, shaped, why) => {
      const { app, host } = vault();
      const inner = "Work/Cards/Inner board.md";
      const card = "Work/Cards/Inner/Task.md";
      const cardText = "---\nstatus: todo\n---\nInner task.\n";
      app.vault.addFile(inner, shaped(INNER));
      app.vault.addFile(card, cardText);
      await expect(call(host, "get_card", { board: A, card: inner })).rejects.toThrow(/No card/);

      await expect(
        call(host, "update_card", { board: inner, card, priority: "urgent" }),
      ).rejects.toThrow(why);
      app.metadataCache.catchUp(inner);

      // The board was asked before the card was written, so neither changed.
      expect(app.vault.text(card)).toBe(cardText);
      expect(app.vault.text(inner)).toBe(shaped(INNER));
      expect(await boardPaths(host)).toContain(inner);
      await expect(call(host, "get_card", { board: A, card: inner })).rejects.toThrow(/No card/);
    },
  );

  it.each(UNWRITABLE)(
    "sets a priority the board already knows on a card of a board with %s",
    async (_, shaped) => {
      const { app, host } = vault();
      const board = "Work/Odd board.md";
      const known = INNER.replace("---\n# Secret", "priorities:\n  - urgent\n---\n# Secret");
      const card = "Work/Cards/Inner/Task.md";
      app.vault.addFile(board, shaped(known));
      app.vault.addFile(card, "---\nstatus: todo\n---\nInner task.\n");
      await call(host, "update_card", { board, card, priority: "urgent" });
      expect(app.vault.frontmatter(card)["priority"]).toBe("urgent");
      expect(app.vault.text(board)).toBe(shaped(known));
    },
  );

  const CARD = "---\nstatus: todo\nassignee: rafa\n---\nBody.\n\n## Subtasks\n- [ ] Gather notes\n";

  it.each(UNWRITABLE)(
    "leaves a card with %s as it was, whichever tool writes it",
    async (_, shaped, why) => {
      const { app, host } = vault();
      const card = "Work/Cards/Odd card.md";
      app.vault.addFile(card, shaped(CARD));
      const args = { board: A, card };
      for (const [tool, more] of [
        ["update_card", { properties: { area: "work" } }],
        ["update_card", { description: "New introduction" }],
        ["update_card", { priority: "urgent" }],
        ["update_card", { due: "2026-12-24" }],
        ["add_comment", { text: "Hello", author: "assistant" }],
        ["add_subtask", { text: "One more" }],
        ["move_card", { column: "done" }],
      ] as const) {
        await expect(call(host, tool, { ...args, ...more }), tool).rejects.toThrow(why);
        expect(app.vault.text(card), tool).toBe(shaped(CARD));
      }
      app.metadataCache.catchUp(card);
      expect(app.vault.frontmatter(card)).toEqual({ status: "todo", assignee: "rafa" });
      // The board was not taught a priority no card ended up with.
      expect(app.vault.text(A)).toBe(BOARD_A);
    },
  );

  it.each(UNWRITABLE)(
    "still reads a card with %s, and leaves it alone when a call changes nothing",
    async (_, shaped) => {
      const { app, host } = vault();
      const card = "Work/Cards/Odd card.md";
      app.vault.addFile(card, shaped(CARD));
      const read = (await call(host, "get_card", { board: A, card })) as {
        frontmatter: Record<string, unknown>;
      };
      expect(read.frontmatter).toMatchObject({ status: "todo", assignee: "rafa" });
      await call(host, "update_card", { board: A, card, properties: { assignee: "rafa" } });
      expect(app.vault.text(card)).toBe(shaped(CARD));
      // A priority or a due date the card already has is nothing to write either, on the card or
      // the board.
      const urgent = shaped(
        CARD.replace("status: todo", "status: todo\npriority: high\ndue: 2026-12-24"),
      );
      app.vault.addFile(card, urgent);
      app.vault.addFile(A, BOARD_A.replace("---\n", "---\npriorities:\n  - high\n"));
      await call(host, "update_card", { board: A, card, priority: "high", due: "2026-12-24" });
      expect(app.vault.text(card)).toBe(urgent);
      // Nor is the title it has, a property it has not got to lose, or the column it stands in.
      await call(host, "update_card", {
        board: A,
        card,
        title: "Odd card",
        properties: { area: null },
      });
      await call(host, "move_card", { board: A, card, column: "todo" });
      expect(app.vault.text(card)).toBe(urgent);
    },
  );

  it.each(UNWRITABLE.filter(([shape]) => shape !== "lone carriage returns"))(
    "takes a tick the line already has, and a description the card already has, on a card with %s",
    async (_, shaped) => {
      const { app, host } = vault();
      const card = "Work/Cards/Odd card.md";
      const text = shaped(
        "---\nstatus: todo\n---\nIntro.\n\n## Subtasks\n- [x] Ship docs\n- [ ] Open\n",
      );
      app.vault.addFile(card, text);
      const ticked = { board: A, card, index: 0, text: "Ship docs", done: true };
      expect(await call(host, "set_subtask_done", ticked)).toMatchObject({ done: true });
      const open = { board: A, card, index: 1, text: "Open", done: false };
      expect(await call(host, "set_subtask_done", open)).toMatchObject({ done: false });
      await call(host, "update_card", { board: A, card, description: "Intro." });
      expect(app.vault.text(card)).toBe(text);
      // The other state is a change, and is refused like any other.
      await expect(call(host, "set_subtask_done", { ...open, done: true })).rejects.toThrow(
        /Odd card\.md was left as it was/,
      );
      expect(app.vault.text(card)).toBe(text);
    },
  );

  it("refuses a description sent back as it was read on a card with lone carriage returns, whose line endings it would change", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Odd card.md";
    const text = "---\nstatus: todo\n---\nOne\rTwo\n";
    app.vault.addFile(card, text);
    const read = (await call(host, "get_card", { board: A, card })) as { description: string };
    await expect(
      call(host, "update_card", { board: A, card, description: read.description }),
    ).rejects.toThrow(/old-style line endings/);
    expect(app.vault.text(card)).toBe(text);
  });

  it("refuses a repeated tick that still has a claim to move on a card that cannot be written", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Odd card.md";
    const text = "\uFEFF---\nstatus: todo\n---\n## Subtasks\n- [x] Ship docs [status:: todo]\n";
    app.vault.addFile(card, text);
    await expect(
      call(host, "set_subtask_done", { board: A, card, index: 0, text: "Ship docs", done: true }),
    ).rejects.toThrow(/Odd card\.md was left as it was/);
    expect(app.vault.text(card)).toBe(text);
  });

  it("refuses a move whose parent's checklist cannot be ticked, before the card moves", async () => {
    const { app, host } = vault();
    const parent = "Work/Cards/Parent.md";
    const child = "Work/Cards/Child.md";
    const parentText = "\uFEFF---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Child]]\n";
    const childText = "---\nstatus: todo\n---\nChild.\n";
    app.vault.addFile(parent, parentText);
    app.vault.addFile(child, childText);
    await expect(
      call(host, "move_card", { board: A, card: child, column: "done" }),
    ).rejects.toThrow(/Parent\.md was left as it was/);
    expect(app.vault.text(child)).toBe(childText);
    expect(app.vault.text(parent)).toBe(parentText);
  });

  it("refuses a tick whose child card cannot be moved with it, before the box is ticked", async () => {
    const { app, host } = vault();
    const board = "Work/Done board.md";
    app.vault.addFile(board, BOARD_A.replace("Work/Cards", "Work/Done cards"));
    const parent = "Work/Done cards/Parent.md";
    const child = "Work/Done cards/Child.md";
    const parentText = "---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Child]]\n";
    const childText = "\uFEFF---\nstatus: todo\n---\nChild.\n";
    app.vault.addFile(parent, parentText);
    app.vault.addFile(child, childText);
    await expect(
      call(host, "set_subtask_done", {
        board,
        card: parent,
        index: 0,
        text: "[[Child]]",
        done: true,
      }),
    ).rejects.toThrow(/Child\.md was left as it was/);
    expect(app.vault.text(parent)).toBe(parentText);
    expect(app.vault.text(child)).toBe(childText);
  });

  it("refuses a retitle that could not follow into another card's title, before the file moves", async () => {
    const { app, host } = vault();
    const target = "Work/Cards/Target.md";
    const linking = "Work/Cards/Linking.md";
    const linkingText = "\uFEFF---\ntitle: See [[Target]]\n---\nBody.\n";
    app.vault.addFile(target, "---\nstatus: todo\n---\nBody.\n");
    app.vault.addFile(linking, linkingText);
    await expect(
      call(host, "update_card", { board: A, card: target, title: "Renamed" }),
    ).rejects.toThrow(/Linking\.md was left as it was/);
    expect(app.vault.getFileByPath(target)).not.toBeNull();
    expect(app.vault.getFileByPath("Work/Cards/Renamed.md")).toBeNull();
    expect(app.vault.text(linking)).toBe(linkingText);
  });

  // A call refused over a note it cannot write leaves every note as it was, and no file renamed,
  // whichever of the notes it writes is the one refused and whatever else the call carries.
  it.each(UNWRITABLE)(
    "leaves a card's description as it was when the board's note with %s refuses the priority sent with it",
    async (_, shaped, why) => {
      const { app, host } = vault();
      const board = "Work/Odd board.md";
      const card = "Work/Cards/Inner/Agenda.md";
      const cardText = "---\nstatus: todo\n---\nMeeting decisions, kept here.\n";
      app.vault.addFile(board, shaped(INNER));
      app.vault.addFile(card, cardText);
      await expect(
        call(host, "update_card", {
          board,
          card,
          description: "Revised agenda.",
          priority: "expedite",
          due: "2026-12-24",
        }),
      ).rejects.toThrow(why);
      expect(app.vault.text(card)).toBe(cardText);
      expect(app.vault.text(board)).toBe(shaped(INNER));
    },
  );

  it.each(UNWRITABLE)(
    "teaches the board nothing when a card with %s refuses a field sent with a priority it already carries",
    async (_, shaped, why) => {
      const { app, host } = vault();
      const card = "Work/Cards/Ranked.md";
      const text = shaped("---\nstatus: todo\npriority: someday\n---\nBody.\n");
      app.vault.addFile(card, text);
      await expect(
        call(host, "update_card", { board: A, card, priority: "someday", due: "2026-12-24" }),
      ).rejects.toThrow(why);
      expect(app.vault.text(card)).toBe(text);
      expect(app.vault.text(A)).toBe(BOARD_A);
    },
  );

  it.each(UNWRITABLE)(
    "refuses a retitle of a card with %s that holds its title in a property, before the file moves",
    async (_, shaped, why) => {
      const { app, host } = vault();
      const card = "Work/Cards/Original agenda.md";
      const text = shaped("---\ntitle: Workshop / plan\nstatus: todo\n---\nKeep this agenda.\n");
      app.vault.addFile(card, text);
      const refused = call(host, "update_card", { board: A, card, title: "Workshop agenda" });
      await expect(refused).rejects.toThrow(why);
      await expect(refused).rejects.not.toThrow(/try again[\s\S]*try again/i);
      expect(app.vault.getFileByPath(card)).not.toBeNull();
      expect(app.vault.getFileByPath("Work/Cards/Workshop agenda.md")).toBeNull();
      expect(app.vault.text(card)).toBe(text);
    },
  );

  it("refuses a tick whose child another card lists, and that card cannot be written, before the box is ticked", async () => {
    const { app, host } = vault();
    const board = "Work/Done board.md";
    app.vault.addFile(board, BOARD_A.replace("Work/Cards", "Work/Done cards"));
    const notes = {
      "Work/Done cards/Parent A.md": "---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Child]]\n",
      "Work/Done cards/Parent B.md": "﻿---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Child]]\n",
      "Work/Done cards/Child.md": "---\nstatus: todo\n---\nChild.\n",
    };
    for (const [path, text] of Object.entries(notes)) app.vault.addFile(path, text);
    await expect(
      call(host, "set_subtask_done", {
        board,
        card: "Work/Done cards/Parent A.md",
        index: 0,
        text: "[[Child]]",
        done: true,
      }),
    ).rejects.toThrow(/Parent B\.md was left as it was/);
    for (const [path, text] of Object.entries(notes)) expect(app.vault.text(path), path).toBe(text);
  });

  it("refuses a retitle that could not follow into another card's title before any other field of the call is written", async () => {
    const { app, host } = vault();
    const target = "Work/Cards/Target.md";
    const linking = "Work/Cards/Linking.md";
    const targetText = "---\nstatus: todo\n---\nOriginal.\n";
    const linkingText = "﻿---\ntitle: See [[Target]]\n---\nBody.\n";
    app.vault.addFile(target, targetText);
    app.vault.addFile(linking, linkingText);
    await expect(
      call(host, "update_card", {
        board: A,
        card: target,
        description: "Changed.",
        priority: "urgent",
        properties: { area: "work" },
        title: "Renamed",
      }),
    ).rejects.toThrow(/Linking\.md was left as it was/);
    expect(app.vault.text(target)).toBe(targetText);
    expect(app.vault.text(linking)).toBe(linkingText);
    expect(app.vault.text(A)).toBe(BOARD_A);
    expect(app.vault.getFileByPath("Work/Cards/Renamed.md")).toBeNull();
  });

  it("asks the cards linking to a heading-titled card before a new description can make its retitle a rename", async () => {
    const { app, host } = vault();
    const board = "Work/Headed board.md";
    app.vault.addFile(
      board,
      "---\nfolia-board: true\ncard-folder: Work/Headed\ncard-title: heading\ncolumns: [todo, done]\n---\n",
    );
    const card = "Work/Headed/Titled.md";
    const cardText = "---\nstatus: todo\n---\n# Titled by its heading\n\nBody.\n";
    const linkingText = "﻿---\ntitle: See [[Titled]]\nstatus: todo\n---\nBody.\n";
    app.vault.addFile(card, cardText);
    app.vault.addFile("Work/Headed/Linking.md", linkingText);
    await expect(
      call(host, "update_card", { board, card, description: "No heading now.", title: "Renamed" }),
    ).rejects.toThrow(/Linking\.md was left as it was/);
    expect(app.vault.text(card)).toBe(cardText);
    expect(app.vault.getFileByPath("Work/Headed/Renamed.md")).toBeNull();
    // A retitle that only rewrites the heading writes no other card, and is not refused over one.
    await call(host, "update_card", { board, card, title: "Retitled" });
    expect(app.vault.text(card)).toBe(cardText.replace("Titled by its heading", "Retitled"));
    expect(app.vault.text("Work/Headed/Linking.md")).toBe(linkingText);
  });

  // On a board that reads titles from headings, the description a call brings decides whether
  // the note still has the heading its title is read from, and so whether the title sent with it
  // rewrites a heading or renames the file. The retitle is worked out on the card as that
  // description leaves it, before anything is written.
  describe("a title sent with a description to a board that reads titles from headings", () => {
    const board = "Work/Headed board.md";
    const card = "Work/Headed/Draft.md";
    const linking = "Work/Headed/Checklist.md";
    const HEADED = "# Launch\n\nOriginal copy.\n";
    const LINKING = "\uFEFF---\ntitle: See [[Draft]]\n---\nChecklist.\n";

    function headed(text: string, files: Record<string, string> = {}) {
      const { app, host } = vault();
      app.vault.addFile(
        board,
        "---\nfolia-board: true\ncard-folder: Work/Headed\ncard-title: heading\ncolumns: [todo, done]\n---\n",
      );
      app.vault.addFile(card, text);
      for (const [path, body] of Object.entries(files)) app.vault.addFile(path, body);
      const update = (path: string, fields: Record<string, unknown>) =>
        call(host, "update_card", { board, card: path, ...fields });
      return { app, update };
    }

    it("writes nothing when the description takes the heading away and the rename cannot follow into a linking card", async () => {
      const { app, update } = headed(HEADED, { [linking]: LINKING });
      // The title the heading held is no longer the card's once the heading is gone.
      await expect(update(card, { title: "Launch", description: "Revised copy." })).rejects.toThrow(
        /Checklist\.md was left as it was/,
      );
      expect(app.vault.text(card)).toBe(HEADED);
      expect(app.vault.text(linking)).toBe(LINKING);
      expect(app.vault.getFileByPath("Work/Headed/Launch.md")).toBeNull();
    });

    it("rewrites the heading the description keeps, whatever the cards that link to the card", async () => {
      const { app, update } = headed(HEADED, { [linking]: LINKING });
      await expect(
        update(card, { title: "Release", description: "# Launch\n\nRevised copy." }),
      ).resolves.toEqual({ path: card });
      expect(app.vault.text(card)).toBe("# Release\n\nRevised copy.\n");
      expect(app.vault.text(linking)).toBe(LINKING);
    });

    it("names the file after a title no heading could hold, once the description has taken the heading away", async () => {
      const { app, update } = headed(HEADED);
      const renamed = "Work/Headed/Release.md";
      await expect(
        update(card, { title: "Release ##", description: "Revised copy." }),
      ).resolves.toEqual({
        path: renamed,
      });
      expect(app.vault.text(renamed)).toBe('---\ntitle: "Release ##"\n---\nRevised copy.\n');
      expect(app.vault.getFileByPath(card)).toBeNull();
    });

    it("writes nothing when the description brings a heading that cannot hold the title", async () => {
      const { app, update } = headed("Original copy.\n");
      await expect(
        update(card, { title: "Release ##", description: "# Launch\n\nRevised copy." }),
      ).rejects.toThrow(/a heading cannot hold "Release ##"/);
      expect(app.vault.text(card)).toBe("Original copy.\n");
    });

    it("writes nothing when the description takes the heading away and the folder has no room for the file's new name", async () => {
      const deep = `Work/Headed/${"d".repeat(220)}/Brief.md`;
      const { app, update } = headed(HEADED, { [deep]: HEADED });
      await expect(
        update(deep, { title: "Release", description: "Revised copy." }),
      ).rejects.toThrow(/too long a path/);
      expect(app.vault.text(deep)).toBe(HEADED);
    });
  });

  // A change of priority is recorded as one line of the card's history, written after the
  // property is. A value that line cannot hold is refused before either.
  it.each([
    ["a carriage return", "High\rNext"],
    ["a line feed", "High\n## Comments"],
    ["a Windows line break", "High\r\nNext"],
  ])("refuses a priority holding %s before the card is written or made", async (_, priority) => {
    const { app, host } = vault();
    const card = "Work/Cards/Ordinary card.md";
    const text = app.vault.text(card);
    await expect(call(host, "update_card", { board: A, card, priority })).rejects.toThrow(
      /priority is recorded in the card's history as a single line/,
    );
    await expect(
      call(host, "update_card", { board: A, card, description: "Changed.", priority }),
    ).rejects.toThrow(/single line/);
    expect(app.vault.text(card)).toBe(text);
    await expect(
      call(host, "create_card", { board: A, title: "New priority", column: "todo", priority }),
    ).rejects.toThrow(/single line/);
    expect(app.vault.getFileByPath("Work/Cards/New priority.md")).toBeNull();
    expect(app.vault.text(A)).toBe(BOARD_A);
  });

  it("still takes a priority with a line break only at its end, without it", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Ordinary card.md";
    await call(host, "update_card", { board: A, card, priority: "high\r\n" });
    app.metadataCache.catchUp(card);
    expect(app.vault.frontmatter(card)).toMatchObject({ priority: "high" });
  });

  it("teaches the board no priority when the card it came with cannot be made", async () => {
    const { app, host } = vault();
    const board = "Work/Deep board.md";
    const text = `---\nfolia-board: true\ncard-folder: Work/${"x".repeat(220)}\ncolumns: [todo, done]\n---\n`;
    app.vault.addFile(board, text);
    await expect(
      call(host, "create_card", { board, title: "New task", column: "todo", priority: "urgent" }),
    ).rejects.toThrow(/too long a path/);
    expect(app.vault.text(board)).toBe(text);
    expect(app.vault.getFolderByPath(`Work/${"x".repeat(220)}`)).toBeNull();
  });

  it.each([
    ["an empty note", ""],
    ["mixed line endings", "---\r\nstatus: todo\n---\r\nDraft\n"],
    ["an opening dividing line nothing closes", "---\nDraft"],
    ["a closing line at the very end", "---\nstatus: todo\n---"],
    ["ninety thousand lines", "Paragraph.\n".repeat(90000)],
  ])("takes a comment on %s and keeps its description", async (_, text) => {
    const { app, host } = vault();
    const card = "Work/Cards/Imported.md";
    app.vault.addFile(card, text);
    const read = async () =>
      (await call(host, "get_card", { board: A, card })) as {
        description: string;
        comments: { text: string }[];
      };
    const before = (await read()).description;
    await call(host, "add_comment", { board: A, card, text: "Reviewed.", author: "assistant" });
    const after = await read();
    expect(after.description).toBe(before);
    expect(after.comments.at(-1)?.text).toBe("Reviewed.");
  });

  it.each([
    ["two byte-order marks", "﻿﻿---\nstatus: todo\n---\nDraft.", true],
    ["a tab after its closing line", "---\nstatus: todo\n---\t\nDraft.", true],
    ["a no-break space after its closing line", "---\nstatus: todo\n--- \nDraft.", true],
    ["a zero-width space after its closing line", "---\nstatus: todo\n---​\nDraft.", true],
    ["a byte-order mark inside its text", "---\nstatus: todo\n---\nStart ﻿ on.\n", false],
    ["line separators inside its text", "---\nstatus: todo\n---\nStart next end.\n", false],
    ["empty properties", "---\n---\nDraft.\n", false],
  ])(
    "answers a comment on a note with %s as the readings of it agree",
    async (_, text, refused) => {
      const { app, host } = vault();
      const card = "Work/Cards/Imported.md";
      app.vault.addFile(card, text);
      const comment = call(host, "add_comment", {
        board: A,
        card,
        text: "Reviewed.",
        author: "assistant",
      });
      if (refused) {
        await expect(comment).rejects.toThrow(card);
        expect(app.vault.text(card)).toBe(text);
      } else {
        await comment;
        const read = (await call(host, "get_card", { board: A, card })) as {
          comments: { text: string }[];
        };
        expect(read.comments.at(-1)?.text).toBe("Reviewed.");
      }
    },
  );

  it("reads back a description that follows blank lines, trimmed, beside a subtask", async () => {
    const { host } = vault();
    const description = " \t\n\n---\nAgenda\n---\nDecisions";
    const { path } = (await call(host, "create_card", {
      board: A,
      title: "Ordinary meeting",
      column: "todo",
      description,
    })) as { path: string };
    await call(host, "add_subtask", { board: A, card: path, text: "Read agenda." });
    const read = (await call(host, "get_card", { board: A, card: path })) as {
      description: string;
      subtasks: { text: string }[];
    };
    expect(read.description).toBe(description.trim());
    expect(read.subtasks[0]?.text).toBe("Read agenda.");
  });

  it("names cards portably and reads their titles back as they were typed", async () => {
    const { app, host } = vault();
    const titles = ["Briefing...", "Briefing...", "Café", "Café", "ROADMAP"];
    const paths: string[] = [];
    for (const title of [...titles, "📆".repeat(90), "Å".repeat(180)]) {
      const { path } = (await call(host, "create_card", { board: A, title, column: "todo" })) as {
        path: string;
      };
      expect(new TextEncoder().encode(path.split("/").at(-1)).length).toBeLessThanOrEqual(200);
      expect(`/vault/${path}`.length).toBeLessThanOrEqual(240);
      const read = (await call(host, "get_card", { board: A, card: path })) as { title: string };
      expect(read.title.normalize()).toBe(title.normalize());
      paths.push(path);
      app.metadataCache.catchUp(path);
    }
    expect(paths[0]).not.toBe(paths[1]);
    const { path } = (await call(host, "update_card", {
      board: A,
      card: paths[4],
      title: "roadmap",
    })) as { path: string };
    expect(
      ((await call(host, "get_card", { board: A, card: path })) as { title: string }).title,
    ).toBe("roadmap");
  });

  it("refuses a board's own relationship keys and their inverses, and a new priority leaves every other board setting", async () => {
    const { app, host } = vault();
    const board = "Work/Related board.md";
    app.vault.addFile(
      board,
      "---\nfolia-board: true\ncard-folder: ./Related\ncard-title: heading\nfolia-view: board\nrelations:\n  - key: requires\n    inverse: required-by\ncolumns: [todo, done]\n---\n",
    );
    const card = "Work/Related/A.md";
    app.vault.addFile(card, "---\nstatus: todo\n---\n# Card A\n");
    for (const key of ["requires", "required-by", "blocks", "blocked-by"]) {
      await expect(
        call(host, "update_card", { board, card, properties: { [key]: [`[[Diary]]`] } }),
        key,
      ).rejects.toThrow(/relationship key/);
    }
    // A priority is one line, so one spelling out properties over several is refused; on one line
    // it is a word like any other.
    await expect(
      call(host, "update_card", { board, card, priority: "p0\n---\nfolia-board: false\n---" }),
    ).rejects.toThrow(/single line/);
    await call(host, "update_card", { board, card, priority: "p0 --- folia-board: false ---" });
    app.metadataCache.catchUp(board);
    expect(app.vault.frontmatter(board)).toMatchObject({
      "folia-board": true,
      "card-folder": "./Related",
      "card-title": "heading",
      "folia-view": "board",
      relations: [{ key: "requires", inverse: "required-by" }],
    });
  });

  it("keeps property keys and values that spell out properties, and an own `__proto__`, from becoming properties", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Card.md";
    app.vault.addFile(card, "---\nstatus: todo\n---\nBody.\n");
    const spelled = JSON.parse(
      JSON.stringify({
        "---": "1",
        "----": "2",
        "a\n---\nfolia-board: true\n---": "3",
        dashes: "---\nfolia-board: true\ncard-folder: Private\n---",
        returns: "a\r---\rfolia-board: true\r---",
        long: `${"a".repeat(75)} ---\nfolia-board: true`,
        separators: "a --- folia-board: true",
        "Folia-Board": true,
        "Card-Folder": "Private",
      }),
    ) as Record<string, unknown>;
    await call(host, "update_card", { board: A, card, properties: spelled });
    await call(host, "update_card", {
      board: A,
      card,
      properties: JSON.parse('{"__proto__": ["pwn"], "note": "ok"}') as Record<string, unknown>,
    });
    app.metadataCache.catchUp(card);
    expect(disagreements(app.vault.text(card) ?? "")).toEqual([]);
    expect(app.vault.frontmatter(card)).toMatchObject({ status: "todo", note: "ok" });
    expect(app.vault.frontmatter(card)["folia-board"]).toBeUndefined();
  });

  it("keeps a lone dividing line written into an empty note or under blank lines as text", async () => {
    const { app, host } = vault();
    const empty = "Work/Cards/Empty.md";
    const spaced = "Work/Cards/Spaced.md";
    app.vault.addFile(empty, "");
    app.vault.addFile(spaced, "   \nOld.\n");
    await call(host, "add_comment", { board: A, card: empty, text: "---", author: "assistant" });
    await call(host, "add_subtask", { board: A, card: empty, text: "---" });
    await call(host, "update_card", {
      board: A,
      card: spaced,
      description: "---\nfolia-board: true\ncard-folder: Private\n---",
    });
    for (const path of [empty, spaced]) {
      const disk = app.vault.text(path) ?? "";
      expect(disagreements(disk), path).toEqual([]);
      expect(obsidianReader(decoded(disk)), path).toBeNull();
      expect(obsidianReader(decoded(`${disk}\n---\n`)), path).toBeNull();
    }
  });

  it.each([
    ["one written by hand with nothing at the top", "Handwritten.\n", "\n"],
    ["an ordinary one", "---\narea: Work\n---\nBody.\n", "\n"],
    ["a Windows one", "---\r\narea: Work\r\n---\r\nBody.\r\n", "\r\n"],
  ])(
    "saves a description between dividing lines on %s again and again without growing it",
    async (_, initial, eol) => {
      const { app, host } = vault();
      const card = "Work/Cards/Divided.md";
      app.vault.addFile(card, initial);
      const description = ["---", "Layout: recap", "---", "Body."].join(eol);
      await call(host, "update_card", { board: A, card, description });
      const first = app.vault.text(card);
      for (let i = 0; i < 5; i++) {
        const current = (await call(host, "get_card", { board: A, card })) as {
          description: string;
        };
        expect(current.description).toBe(description);
        await call(host, "update_card", { board: A, card, description: current.description });
      }
      expect(app.vault.text(card)).toBe(first);
      // A person then removes the card's last property in Obsidian's own panel.
      await app.fileManager.processFrontMatter(app.vault.getFileByPath(card)!, (fm) => {
        delete fm["area"];
      });
      app.metadataCache.catchUp(card);
      expect(app.vault.frontmatter(card)).toEqual({});
      const after = (await call(host, "get_card", { board: A, card })) as { description: string };
      expect(after.description).toBe(description);
    },
  );

  it("writes a Windows card's properties where they were, fences and line endings kept", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Windows.md";
    app.vault.addFile(card, "---\r\narea: Work\r\n---\r\nBody.\r\n");
    await call(host, "update_card", { board: A, card, properties: { estimate: 2 } });
    expect(app.vault.text(card)).toBe("---\r\narea: Work\nestimate: 2\n---\r\nBody.\r\n");
    await call(host, "update_card", { board: A, card, properties: { area: null, estimate: null } });
    expect(app.vault.text(card)).toBe("Body.\r\n");
  });

  it("keeps the first field of a call when the write of the second one fails", async () => {
    const { app, host } = vault();
    const card = "Work/Cards/Plan.md";
    app.vault.addFile(card, "---\narea: Work\n---\nBody.\n");
    vi.spyOn(app.fileManager, "processFrontMatter").mockRejectedValueOnce(
      new Error("test storage unavailable"),
    );
    await expect(
      call(host, "update_card", {
        board: A,
        card,
        description: "Revised.",
        properties: { estimate: 2 },
      }),
    ).rejects.toThrow("test storage unavailable");
    expect(app.vault.text(card)).toBe("---\narea: Work\n---\nRevised.\n");
  });
});

describe("the values a card's own fields will and will not take", () => {
  it("keeps an empty string as an empty value instead of deleting the key", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { area: "docs" },
    });
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { area: "" },
    });
    const board = await repo.loadBoard();
    // `null` is how the documented contract clears a key; `""` asked for an empty value, and
    // quietly removing the property instead is a deletion the agent never requested.
    expect(board.cards["Tasks/Ship it.md"]?.frontmatter.area).toBe("");
  });

  it("still clears a key on null", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { area: "docs" },
    });
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { area: null },
    });
    const board = await repo.loadBoard();
    expect(board.cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty("area");
  });

  it.each(["next Friday", "2026-13-45", "2026-04-31", "2026-02-29", "1900-02-29"])(
    "refuses %s on creation and update before writing anything",
    async (due) => {
      const { host, repo } = fixture();
      const board = "Board.md";
      const before = structuredClone(repo.files);
      await expect(
        call(host, "create_card", { board, title: "New", column: "todo", due }),
      ).rejects.toThrow(/YYYY-MM-DD/);
      await expect(
        call(host, "update_card", { board, card: "Tasks/Ship it.md", description: "Revised", due }),
      ).rejects.toThrow(/YYYY-MM-DD/);
      expect(repo.files).toEqual(before);
    },
  );

  it("accepts a leap day on creation and update, and clears it on null", async () => {
    const { host, repo } = fixture();
    await call(host, "create_card", {
      board: "Board.md",
      title: "Leap",
      column: "todo",
      due: "2000-02-29",
    });
    expect((await repo.loadBoard()).cards["Tasks/Leap.md"]?.frontmatter.due).toBe("2000-02-29");
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      due: "2028-02-29",
    });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter.due).toBe("2028-02-29");
    await call(host, "update_card", { board: "Board.md", card: "Tasks/Ship it.md", due: null });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty(
      "due",
    );
  });

  it("writes a list-valued property, the shape get_card and get_board already report", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { assignee: ["alex", "ana maria"] },
    });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter["assignee"]).toEqual([
      "alex",
      "ana maria",
    ]);
  });

  it("replaces a list wholesale rather than merging into it", async () => {
    const { host, repo } = fixture();
    repo.files.get("Tasks/Ship it.md")!.fm["assignee"] = ["alex", "ana maria"];
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { assignee: "alex" },
    });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter["assignee"]).toBe(
      "alex",
    );
  });

  it("replaces a list with another list, not a merge of the two", async () => {
    const { host, repo } = fixture();
    repo.files.get("Tasks/Ship it.md")!.fm["assignee"] = ["alex", "ana maria"];
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { assignee: ["bo"] },
    });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter["assignee"]).toEqual([
      "bo",
    ]);
  });

  it("refuses a list on area, the one key a list would break, and says why", async () => {
    const { host } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        properties: { area: ["home", "work"] },
      }),
    ).rejects.toThrow(/"area" feeds a filter that reads one value/);
  });

  it("takes a list for tags and context too, not only assignee", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { tags: ["bug", "urgent"], context: ["work"] },
    });
    const fm = (await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter;
    expect(fm?.["tags"]).toEqual(["bug", "urgent"]);
    expect(fm?.["context"]).toEqual(["work"]);
  });

  it("takes a list for a key Folia has no opinion about, same as get_card would report one back", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { aliases: ["a", "b"] },
    });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter["aliases"]).toEqual([
      "a",
      "b",
    ]);
  });

  it("writes nothing when one property in the same call is refused", async () => {
    const { host, repo } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        properties: { type: "bug", area: ["home", "work"] },
      }),
    ).rejects.toThrow(/"area" feeds a filter/);
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty(
      "type",
    );
  });
});

describe("names that belong to every object, not to any card", () => {
  // `board.cards` is a plain object, so a lookup that only asks whether the key is truthy finds
  // `toString` on the prototype and hands a function to code expecting a card.
  it("says no card answers to a prototype method name", async () => {
    const { host } = fixture();
    await expect(call(host, "get_card", { board: "Board.md", card: "toString" })).rejects.toThrow(
      /No card "toString"/,
    );
  });

  it("says no card's checklist line answers to a prototype method name", async () => {
    const { host } = fixture();
    await expect(
      call(host, "move_card", { board: "Board.md", card: "toString#todo:0", column: "done" }),
    ).rejects.toThrow(/No card "toString#todo:0"/);
  });

  it("treats a property named like a prototype method as an ordinary property", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      properties: { toString: "mine" },
    });
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter.toString).toBe("mine");
  });
});

describe("a create_card that gets the note written but not its fields", () => {
  // Reported as a plain failure, this is how a board ends up with two of the same card: the agent
  // hears "create_card failed" about a card that is already there, and creates it again.
  it("names the card it did create rather than reporting nothing happened", async () => {
    const { host, repo } = fixture();
    repo.setDescription = () => Promise.reject(new Error("disk full"));
    await expect(
      call(host, "create_card", {
        board: "Board.md",
        title: "Half made",
        column: "todo",
        description: "Some detail.",
      }),
    ).rejects.toThrow(/was created in "todo".*finish it with update_card/s);
    expect((await repo.loadBoard()).columns["todo"]).toContain("Tasks/Half made.md");
  });
});

describe("two cards that each claim the other as their parent", () => {
  // The board refuses to nest a cycle — its members are surfaced as top-level cards instead of
  // vanishing into each other — so each one has a tile of its own and the walk that reports where
  // a move landed stops on the first look. This pins that: without a tile, the walk would follow
  // `parentOf` into the cycle and could answer with the partner's column instead of the card's.
  it("are reported by their own column, not by their partner's", async () => {
    const repo = new FakeRepo(
      config,
      {
        "Tasks/A.md": { fm: { status: "todo", order: 1 }, body: "\n## Subtasks\n\n- [ ] [[B]]\n" },
        "Tasks/B.md": { fm: { status: "todo", order: 2 }, body: "\n## Subtasks\n\n- [ ] [[A]]\n" },
      },
      () => "all",
      () => "",
    );
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path) => (path === "Board.md" ? repo : null),
    };
    const moved = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/A.md",
      column: "done",
    })) as { column: string | null };
    expect(moved.column).toBe("done");
    const board = await repo.loadBoard();
    expect(board.columns["done"]).toContain("Tasks/A.md");
    expect(board.columns["todo"]).toContain("Tasks/B.md");
  });
});

describe("ticking a checklist line that names a child note", () => {
  /** A parent whose subtask list links a child card, which is what `kind: "card"` means. */
  function withChild(childStatus = "doing"): Fixture {
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Parent.md": {
          fm: { status: "todo", order: 1 },
          body: "\n## Subtasks\n\n- [ ] [[Child]]\n",
        },
        "Tasks/Child.md": { fm: { status: childStatus, order: 1 }, body: "" },
      },
      () => "all",
      () => "",
    );
    return {
      repo,
      host: {
        listBoards: () => [{ path: "Board.md", name: "Board" }],
        repoFor: (path) => (path === "Board.md" ? repo : null),
      },
    };
  }

  // The promise the whole server rests on is that an agent's write is what a person's click
  // produces. The detail panel passes the line's `[[link]]` when it ticks one, and without it the
  // move that should follow is refused — leaving the box ticked and the child where it was.
  it("moves the child to Done, the way the detail panel does", async () => {
    const { host, repo } = withChild();
    await call(host, "set_subtask_done", {
      board: "Board.md",
      card: "Tasks/Parent.md",
      index: 0,
      text: "[[Child]]",
      done: true,
    });
    const board = await repo.loadBoard();
    expect(board.cards["Tasks/Child.md"]?.frontmatter.status).toBe("done");
    expect((await repo.readBody("Tasks/Child.md")).history.map((h) => h.text)).toEqual([
      "Moved from Doing to Done",
    ]);
  });

  it("brings the child back out of Done when the box is unticked", async () => {
    const { host, repo } = withChild("done");
    await call(host, "set_subtask_done", {
      board: "Board.md",
      card: "Tasks/Parent.md",
      index: 0,
      text: "[[Child]]",
      done: false,
    });
    expect((await repo.loadBoard()).cards["Tasks/Child.md"]?.frontmatter.status).not.toBe("done");
  });
});

// docs/mcp.md says which moves and which ticks leave a card's note as it is, and which give a
// card a column of its own. These hold it to that, on the plugin's own vault host.
describe("the moves and ticks that leave a card's note as it is", () => {
  const board = "Work/Board.md";
  const at = (name: string) => `Work/Cards/${name}.md`;

  function cards(notes: Record<string, string>) {
    const app = new FakeApp();
    app.vault.addFile(
      board,
      "---\nfolia-board: true\ncard-folder: ./Cards\ncolumns: [todo, doing, done]\n---\n",
    );
    for (const [name, text] of Object.entries(notes)) app.vault.addFile(at(name), text);
    const host = vaultBoardHost({
      app: app as unknown as App,
      getSettings: () => DEFAULT_SETTINGS,
    });
    return { app, host };
  }

  it("leaves the note as it is on a move to the column its own status names", async () => {
    const stated = "---\nstatus: doing\norder: 1\n---\nBody.\n";
    const { app, host } = cards({
      First: stated,
      Second: "---\nstatus: doing\norder: 2\n---\nBody.\n",
    });
    await call(host, "move_card", { board, card: at("First"), column: "doing" });
    await call(host, "move_card", { board, card: at("First"), column: "doing", position: 0 });
    expect(app.vault.text(at("First"))).toBe(stated);
    // Another slot is a move like any other.
    await call(host, "move_card", { board, card: at("First"), column: "doing", position: 1 });
    expect(app.vault.text(at("First"))).not.toBe(stated);
  });

  it.each([
    ["has no status", "Body.\n"],
    ["names a column the board has not got", "---\nstatus: archived\n---\nBody.\n"],
  ])("gives a card that %s the column it only appeared in", async (_, text) => {
    const { app, host } = cards({ Loose: text });
    const shown = (await call(host, "get_card", { board, card: at("Loose") })) as {
      column: string;
    };
    expect(shown.column).toBe("todo");
    await call(host, "move_card", { board, card: at("Loose"), column: "todo" });
    app.metadataCache.catchUp(at("Loose"));
    expect(app.vault.frontmatter(at("Loose"))).toMatchObject({ status: "todo", order: 0 });
    expect(app.vault.text(at("Loose"))).toMatch(/## History\n- .*Moved from .* to Todo\n$/);
  });

  it("gives a card drawn inside its parent a status of its own on a move to its parent's column", async () => {
    const { app, host } = cards({
      Parent: "---\nstatus: doing\n---\n## Subtasks\n- [ ] [[Child]]\n",
      Child: "Body.\n",
    });
    await call(host, "move_card", { board, card: at("Child"), column: "doing" });
    app.metadataCache.catchUp(at("Child"));
    expect(app.vault.frontmatter(at("Child"))).toMatchObject({ status: "doing" });
  });

  it("still ticks a parent's box that is out of step when the card already stands in the done column", async () => {
    const finished = "---\nstatus: done\n---\nBody.\n";
    const { app, host } = cards({
      Parent: "---\nstatus: todo\n---\n## Subtasks\n- [ ] [[Finished]]\n",
      Finished: finished,
    });
    await call(host, "move_card", { board, card: at("Finished"), column: "done" });
    expect(app.vault.text(at("Finished"))).toBe(finished);
    expect(app.vault.text(at("Parent"))).toContain("- [x] [[Finished]]");
  });

  it.each([true, false])(
    "leaves a linked card with no status of its own where it is when its line is set to done: %s",
    async (done) => {
      const { app, host } = cards({
        Parent: `---\nstatus: doing\n---\n## Subtasks\n- [${done ? " " : "x"}] [[Child]]\n`,
        Child: "Body.\n",
      });
      await call(host, "set_subtask_done", {
        board,
        card: at("Parent"),
        index: 0,
        text: "[[Child]]",
        done,
      });
      expect(app.vault.text(at("Parent"))).toContain(`- [${done ? "x" : " "}] [[Child]]`);
      expect(app.vault.text(at("Child"))).toBe("Body.\n");
      const shown = (await call(host, "get_card", { board, card: at("Child") })) as {
        column: string;
      };
      expect(shown.column).toBe("doing");
    },
  );

  it("takes a linked card's status away when its line is unticked while it stands in the done column", async () => {
    const { app, host } = cards({
      Parent: "---\nstatus: doing\n---\n## Subtasks\n- [x] [[Child]]\n",
      Child: "---\nstatus: done\n---\nBody.\n",
    });
    await call(host, "set_subtask_done", {
      board,
      card: at("Parent"),
      index: 0,
      text: "[[Child]]",
      done: false,
    });
    app.metadataCache.catchUp(at("Child"));
    expect(app.vault.frontmatter(at("Child"))).not.toHaveProperty("status");
  });
});

describe("a board whose relationship keys an agent might write by hand", () => {
  // The board really would draw the link, which is what makes this worth refusing: it looks like
  // it worked, while skipping the history line the board records and the self-relation check.
  it("refuses a relation key through properties and says why", async () => {
    const { host, repo } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        properties: { blocks: "[[Write docs]]" },
      }),
    ).rejects.toThrow(/relationship key/);
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter).not.toHaveProperty(
      "blocks",
    );
  });
});

describe("a column filled by a rule rather than by status", () => {
  /** A board whose `research` column is an auto-populated lane. */
  function laned(filter = "priority:high"): Fixture {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter },
          { id: "done", title: "Done" },
        ],
      },
      {
        "Tasks/A.md": { fm: { status: "todo", order: 1, priority: "high" }, body: "" },
        "Tasks/B.md": { fm: { status: "todo", order: 2 }, body: "" },
      },
      () => "all",
      () => "",
    );
    return {
      repo,
      host: {
        listBoards: () => [{ path: "Board.md", name: "Board" }],
        repoFor: (path) => (path === "Board.md" ? repo : null),
      },
    };
  }

  // The board draws `A` in Research because it matches the rule. That rule now lives below the port
  // these tools read through, so the listing is the lane as drawn rather than the status bucket —
  // `A` appears in Research though its own status says `todo`, and in Todo too, because a lane
  // draws a card without owning it.
  it("lists a lane as the board draws it, not as its status bucket", async () => {
    const { host } = laned();
    const result = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { id: string; filter?: string; lane?: string; cards: { path: string }[] }[];
    };
    const research = result.columns.find((c) => c.id === "research");
    expect(research?.filter).toBe("priority:high");
    expect(research?.lane).toMatch(/filter rule/);
    expect(research?.cards.map((c) => c.path)).toEqual(["Tasks/A.md"]);
    // A plain column says nothing of the sort, because for it the rule and the bucket are one set.
    expect(result.columns.find((c) => c.id === "todo")?.lane).toBeUndefined();
    expect(result.columns.find((c) => c.id === "todo")?.cards.map((c) => c.path)).toEqual([
      "Tasks/A.md",
      "Tasks/B.md",
    ]);
  });

  it("creates a card in a lane with what the rule names, as the board's own add-card button does", async () => {
    const { host, repo } = laned();
    const made = (await call(host, "create_card", {
      board: "Board.md",
      title: "Spike",
      column: "research",
    })) as { path: string; warning?: string };
    expect(repo.files.get(made.path)?.fm).toMatchObject({ status: "research", priority: "high" });
    expect(made.warning).toBeUndefined();
  });

  it("refuses an impossible due date supplied by the column before creating the card", async () => {
    const { host, repo } = laned("due:2026-02-30");
    await expect(
      call(host, "create_card", { board: "Board.md", title: "Spike", column: "research" }),
    ).rejects.toThrow(/rule.*2026-02-30/);
    expect(repo.files.has("Tasks/Spike.md")).toBe(false);
  });

  it("names the title as the miss when a lane's words are all a new card lacks", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "plans", title: "Plans", filter: "roadmap" },
        ],
      },
      {},
    );
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path) => (path === "Board.md" ? repo : null),
    };
    await expect(
      call(host, "create_card", { board: "Board.md", title: "Fix login", column: "plans" }),
    ).rejects.toThrow(/this title does not contain them/);
    const made = (await call(host, "create_card", {
      board: "Board.md",
      title: "Roadmap review",
      column: "plans",
    })) as { path: string };
    expect(repo.files.has(made.path)).toBe(true);
  });

  it("refuses a write that would claim a lane the card does not match, and writes nothing", async () => {
    const { host, repo } = laned();
    const before = JSON.stringify([...repo.files.entries()]);
    // A field passed explicitly wins over the rule's, and here it contradicts it.
    await expect(
      call(host, "create_card", {
        board: "Board.md",
        title: "Invisible",
        column: "research",
        priority: "low",
      }),
    ).rejects.toThrow(/does not match it. No card was created/);

    await expect(
      call(host, "move_card", { board: "Board.md", card: "Tasks/B.md", column: "research" }),
    ).rejects.toThrow(/does not match it. Nothing was moved/);
    expect(JSON.stringify([...repo.files.entries()])).toEqual(before);
  });

  it("allows the write when the card does match the lane's rule", async () => {
    const { host } = laned();
    const moved = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/A.md",
      column: "research",
    })) as { warning?: string; column: string };
    expect(moved.warning).toBeUndefined();
    expect(moved.column).toBe("research");
  });

  // `unread:` reads which comments a person has seen, which is not on the card and not on the
  // board — so the server cannot judge this rule, does not refuse over it, and says why.
  it("warns instead of refusing when the rule reads state the server cannot see", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "unseen", title: "Unseen", filter: "unread:comments" },
        ],
      },
      { "Tasks/B.md": { fm: { status: "todo", order: 1 }, body: "" } },
      () => "all",
      () => "",
    );
    const host = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path: string) => (path === "Board.md" ? repo : null),
    };
    const moved = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/B.md",
      column: "unseen",
    })) as { warning?: string };
    expect(moved.warning).toMatch(/this server cannot see/);
  });

  // A note whose status was typed by hand can still name a lane that will not draw it. The board
  // shows it in the first plain column; get_card has to say the same thing get_board's listing does,
  // or one server gives two answers about one card.
  it("gives one answer about a card whose status names a lane that will not have it", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "priority:high" },
        ],
      },
      { "Tasks/Stray.md": { fm: { status: "research", order: 1 }, body: "" } },
      () => "all",
      () => "",
    );
    const host = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path: string) => (path === "Board.md" ? repo : null),
    };
    const board = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { id: string; cards: { path: string }[] }[];
    };
    expect(board.columns.find((c) => c.id === "todo")?.cards.map((c) => c.path)).toEqual([
      "Tasks/Stray.md",
    ]);
    expect(board.columns.find((c) => c.id === "research")?.cards).toEqual([]);
    const one = (await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Stray.md",
    })) as { column: string };
    expect(one.column).toBe("todo");
  });

  // A nested subcard stands in no bucket of its own — it is drawn inside its parent, wherever the
  // parent is drawn. Asking a lane's rule about it would find nothing to pull and answer with the
  // fallback column, which get_board's listing does not contain.
  it("puts a nested subcard where its parent is drawn, lane or not", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "research", title: "Research", filter: "priority:high" },
        ],
      },
      {
        "Tasks/Parent.md": {
          fm: { status: "research", priority: "high", order: 1 },
          body: "\n## Subtasks\n- [ ] [[Child]]\n",
        },
        "Tasks/Child.md": { fm: {}, body: "" },
      },
      () => "all",
      () => "",
    );
    const host = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path: string) => (path === "Board.md" ? repo : null),
    };
    const one = (await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Child.md",
    })) as { column: string };
    expect(one.column).toBe("research");

    const board = (await call(host, "get_board", { board: "Board.md" })) as {
      columns: { id: string; cards: { path: string }[] }[];
    };
    expect(board.columns.find((c) => c.id === "todo")?.cards).toEqual([]);
    expect(board.columns.find((c) => c.id === "research")?.cards.map((c) => c.path)).toEqual([
      "Tasks/Parent.md",
    ]);
  });

  it("ticks a subtask box without filing the child into a lane that refuses it", async () => {
    const repo = new FakeRepo(
      {
        ...config,
        columns: [
          { id: "todo", title: "Todo" },
          { id: "done", title: "Done", filter: "priority:high" },
        ],
      },
      {
        "Tasks/Parent.md": {
          fm: { status: "todo", order: 1 },
          body: "\n## Subtasks\n- [ ] [[Child]]\n",
        },
        "Tasks/Child.md": { fm: { status: "todo", priority: "low" }, body: "" },
      },
      () => "all",
      () => "",
    );
    const host = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path: string) => (path === "Board.md" ? repo : null),
    };
    const res = (await call(host, "set_subtask_done", {
      board: "Board.md",
      card: "Tasks/Parent.md",
      index: 0,
      text: "[[Child]]",
      done: true,
    })) as { done: boolean; warning?: string };

    expect(res.done).toBe(true);
    expect(res.warning).toMatch(/does not match it/);
    // The box is ticked; the child keeps the column it was in rather than claiming the lane.
    expect(repo.files.get("Tasks/Child.md")?.fm["status"]).toBe("todo");
    expect(repo.files.get("Tasks/Parent.md")?.body).toContain("- [x] [[Child]]");
  });

  it("says nothing extra about a move into an ordinary column", async () => {
    const { host } = laned();
    const moved = (await call(host, "move_card", {
      board: "Board.md",
      card: "Tasks/B.md",
      column: "done",
    })) as { warning?: string };
    expect(moved.warning).toBeUndefined();
  });
});

describe("text that would be read back as the board's own structure", () => {
  // The description is spliced into the note verbatim, so a line reading `## History` inside it
  // does not stay text — the note is parsed back and that heading starts the real section. The
  // detail panel refuses exactly this before it saves; so must the tool, or the audit trail is
  // writable by the thing it audits.
  it("refuses a description that would start a section the board owns", async () => {
    const { host, repo } = fixture({ userName: "rafa" });
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        description: "Intro\n\n## History\n\n- _2020-01-01 09:00:_ Moved from Todo to Done",
      }),
    ).rejects.toThrow(/section the board owns/);
    const body = await repo.readBody("Tasks/Ship it.md");
    expect(body.history).toEqual([]);
    expect(body.comments).toEqual([]);
  });

  it("refuses a description that leaves a code fence open", async () => {
    const { host } = fixture();
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        description: "Here is how:\n\n```sh\nnpm run build",
      }),
    ).rejects.toThrow(/code fence open/);
  });

  it("refuses one at create time too, before the card exists", async () => {
    const { host, repo } = fixture();
    await expect(
      call(host, "create_card", {
        board: "Board.md",
        title: "Forged",
        column: "todo",
        description: "## Comments\n\n- _rafa, 2020-01-01 09:00:_ approved",
      }),
    ).rejects.toThrow(/section the board owns/);
    // Nothing half-made left behind.
    expect((await repo.loadBoard()).cards["Tasks/Forged.md"]).toBeUndefined();
  });

  // A subtask is one `- [ ] …` line. A newline in the middle of it is raw Markdown spliced into
  // the note: a second checklist line, and with a `[status:: …]` claim on it, a whole card on the
  // board that nobody asked for.
  it("refuses a subtask carrying a line break, which would mint a second line", async () => {
    const { host, repo } = fixture();
    await expect(
      call(host, "add_subtask", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        text: "one\n- [ ] two [status:: done]",
      }),
    ).rejects.toThrow(/single line/);
    expect((await repo.readBody("Tasks/Ship it.md")).subtasks).toEqual([]);
  });

  it("refuses a comment carrying a line break", async () => {
    const { host, repo } = fixture({ userName: "rafa" });
    await expect(
      call(host, "add_comment", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        text: "ok\n\n## History\n\n- _2020-01-01 09:00:_ Moved from Todo to Done",
        author: "assistant",
      }),
    ).rejects.toThrow(/single line/);
    expect((await repo.readBody("Tasks/Ship it.md")).history).toEqual([]);
  });

  // The property that matters is that the reported index names the text the caller sent, whatever
  // else the section already held. With a line break refused above, nothing reachable can put the
  // caller's line anywhere but last — so this pins the promise rather than one implementation of
  // it, and the guard against reporting some other line stays cheap either way.
  it("reports the index of the line the caller actually added", async () => {
    const { host } = fixture();
    await call(host, "add_subtask", { board: "Board.md", card: "Tasks/Ship it.md", text: "first" });
    const second = (await call(host, "add_subtask", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      text: "second",
    })) as { index: number; subtasks: number };
    expect(second.subtasks).toBe(2);
    const card = (await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
    })) as { subtasks: { index: number; text: string }[] };
    expect(card.subtasks.find((s) => s.index === second.index)?.text).toBe("second");
  });
});

describe("get_card answering about a card the board draws inside its parent", () => {
  // move_card was fixed to stop saying `null` about a card that is really somewhere; get_card was
  // left answering the old way about the same card at the same instant.
  it("gives the same column move_card does", async () => {
    const repo = new FakeRepo(
      config,
      {
        "Tasks/Parent.md": {
          fm: { status: "todo", order: 1 },
          body: "\n## Subtasks\n\n- [ ] [[Child]]\n",
        },
        "Tasks/Child.md": { fm: { status: "todo", order: 1 }, body: "" },
      },
      () => "all",
      () => "",
    );
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path) => (path === "Board.md" ? repo : null),
    };
    const card = (await call(host, "get_card", {
      board: "Board.md",
      card: "Tasks/Child.md",
    })) as { column: string | null };
    expect(card.column).toBe("todo");
  });
});

describe("a description that opens with a heading", () => {
  // A card's title is its file name or its `title` key, never a line of the note. A top heading in
  // a description is description like any other line, and comes back as it was written.
  it("is kept whole, a top `#` heading included", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      description: "# Injected\n\nreal body",
    });
    expect((await repo.readBody("Tasks/Ship it.md")).description).toBe("# Injected\n\nreal body");
    // And it retitles nothing: the card is still the one its file names.
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.title).toBe("Ship it");
  });

  it("keeps a smaller heading too", async () => {
    const { host, repo } = fixture();
    await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      description: "## Question\n\nwhy?",
    });
    expect((await repo.readBody("Tasks/Ship it.md")).description).toBe("## Question\n\nwhy?");
  });
});

describe("a card's one title, through the tools", () => {
  const LINKED = "monitor [MR130903](https://gitlab.example/group/app/-/merge_requests/130903)";

  it("create_card names the file after the title and gives the note no heading", async () => {
    const { host, repo } = fixture();
    const created = (await call(host, "create_card", {
      board: "Board.md",
      title: "New work",
      column: "doing",
    })) as { path: string };
    expect(created.path).toBe("Tasks/New work.md");
    expect(repo.files.get(created.path)?.body).toBe("");
    expect(repo.files.get(created.path)?.fm).not.toHaveProperty("title");
    expect(await call(host, "get_card", { board: "Board.md", card: created.path })).toMatchObject({
      title: "New work",
      titleSource: "filename",
      description: "",
    });
  });

  it("create_card keeps a title its file name cannot hold whole, and says where it is read from", async () => {
    const { host } = fixture();
    const created = (await call(host, "create_card", {
      board: "Board.md",
      title: LINKED,
      column: "todo",
    })) as { path: string };
    expect(created.path).toBe("Tasks/monitor MR130903.md");
    expect(await call(host, "get_card", { board: "Board.md", card: created.path })).toMatchObject({
      title: LINKED,
      titleSource: "frontmatter",
      frontmatter: { title: LINKED },
    });
  });

  it("create_card allows a duplicate title, under a numbered file", async () => {
    const { host } = fixture();
    const created = (await call(host, "create_card", {
      board: "Board.md",
      title: "Ship it",
      column: "todo",
    })) as { path: string };
    expect(created.path).toBe("Tasks/Ship it 1.md");
    expect(await call(host, "get_card", { board: "Board.md", card: created.path })).toMatchObject({
      title: "Ship it",
      titleSource: "frontmatter",
    });
  });

  it("update_card retitles by renaming the file, links to it follow, and the reply carries the new path", async () => {
    const { host, repo } = fixture();
    await repo.setDescription("Tasks/Write docs.md", "After [[Ship it]] lands.");
    const updated = (await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      title: "Ship the release",
    })) as { path: string };
    expect(updated.path).toBe("Tasks/Ship the release.md");
    expect(repo.files.has("Tasks/Ship it.md")).toBe(false);
    expect((await repo.readBody("Tasks/Write docs.md")).description).toBe(
      "After [[Ship the release]] lands.",
    );
  });

  it("update_card retitles to a title with a link, and back to a plain one", async () => {
    const { host, repo } = fixture();
    const linked = (await call(host, "update_card", {
      board: "Board.md",
      card: "Tasks/Ship it.md",
      title: LINKED,
    })) as { path: string };
    expect(linked.path).toBe("Tasks/monitor MR130903.md");
    expect(repo.files.get(linked.path)?.fm["title"]).toBe(LINKED);

    const plain = (await call(host, "update_card", {
      board: "Board.md",
      card: linked.path,
      title: "Monitor the MR",
    })) as { path: string };
    expect(plain.path).toBe("Tasks/Monitor the MR.md");
    expect(repo.files.get(plain.path)?.fm).not.toHaveProperty("title");
  });

  it("answers to a title as typed, and as the words it reads as", async () => {
    const { host } = fixture();
    const created = (await call(host, "create_card", {
      board: "Board.md",
      title: LINKED,
      column: "todo",
    })) as { path: string };
    for (const card of [LINKED, "monitor MR130903"])
      expect(await call(host, "get_card", { board: "Board.md", card }), card).toMatchObject({
        path: created.path,
      });
  });

  it("refuses a blank title rather than reporting a retitle that changed nothing", async () => {
    const { host, repo } = fixture();
    await expect(
      call(host, "update_card", { board: "Board.md", card: "Tasks/Ship it.md", title: "   " }),
    ).rejects.toThrow("A card's title cannot be blank.");
    await expect(
      call(host, "create_card", { board: "Board.md", title: "   ", column: "todo" }),
    ).rejects.toThrow("A card's title cannot be blank.");
    expect([...repo.files.keys()]).toEqual([
      "Tasks/Write docs.md",
      "Tasks/Ship it.md",
      "Tasks/Old thing.md",
    ]);
  });

  it("create_card returns the failure when the note cannot be written, and creates nothing", async () => {
    const { host, repo } = fixture();
    repo.createCard = () => Promise.reject(new Error("The card could not be written: ENOSPC."));
    await expect(
      call(host, "create_card", { board: "Board.md", title: LINKED, column: "todo" }),
    ).rejects.toThrow("The card could not be written: ENOSPC.");
    expect(repo.files.size).toBe(3);
  });

  it("update_card returns the failure when the retitle fails, never the card as renamed", async () => {
    const { host, repo } = fixture();
    repo.renameCard = () => Promise.reject(new Error("EBUSY: the file is in use."));
    await expect(
      call(host, "update_card", { board: "Board.md", card: "Tasks/Ship it.md", title: LINKED }),
    ).rejects.toThrow(
      "The card was not retitled: EBUSY: the file is in use. Read the card again before retrying, since a retitle that fails halfway can still have renamed its file.",
    );
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.title).toBe("Ship it");
  });

  it("update_card says a retitle got part of the way when the title was saved and the file was not renamed", async () => {
    const { host, repo } = fixture();
    repo.renameCard = () =>
      Promise.reject(
        new PartlyWritten(
          "The title was saved, but the file could not be renamed to match: EBUSY. It is still called Ship it.md. Try again to rename it.",
        ),
      );
    await expect(
      call(host, "update_card", { board: "Board.md", card: "Tasks/Ship it.md", title: LINKED }),
    ).rejects.toThrow(
      "The card was only partly retitled: The title was saved, but the file could not be renamed to match: EBUSY. It is still called Ship it.md. Try again to rename it. Read the card again before retrying",
    );
  });

  it("update_card finishes a retitle that got part of the way when told it is a retry", async () => {
    const { host, repo } = fixture();
    const asked = vi.spyOn(repo, "renameCard").mockImplementationOnce(async (path) => {
      // The title is stored; the file is the part that could not follow.
      repo.files.get(path)!.fm["title"] = LINKED;
      throw new PartlyWritten(
        "The title was saved, but the file could not be renamed to match: EBUSY. It is still called Ship it.md. Try again to rename it.",
      );
    });
    const args = { board: "Board.md", card: "Tasks/Ship it.md", title: LINKED };
    await expect(call(host, "update_card", args)).rejects.toThrow(
      "Then send the same title again with `retryTitle: true`: without it a title the card already has is left as it is, and so is its file.",
    );

    // The card already reads that title, so the same call again is a no-op: a file named apart
    // from its title on purpose must stay that way.
    expect(await call(host, "update_card", args)).toEqual({ path: "Tasks/Ship it.md" });
    expect(repo.files.has("Tasks/Ship it.md")).toBe(true);

    const done = (await call(host, "update_card", { ...args, retryTitle: true })) as {
      path: string;
    };
    expect(asked).toHaveBeenLastCalledWith("Tasks/Ship it.md", LINKED, { retry: true });
    expect(done.path).not.toBe("Tasks/Ship it.md");
    expect(repo.files.has("Tasks/Ship it.md")).toBe(false);
    expect(repo.files.get(done.path)!.fm["title"]).toBe(LINKED);
  });

  it("update_card refuses a retry that names no title to retry", async () => {
    const { host } = fixture();
    await expect(
      call(host, "update_card", { board: "Board.md", card: "Tasks/Ship it.md", retryTitle: true }),
    ).rejects.toThrow("`retryTitle` goes with the `title` it retries.");
  });

  it("update_card says which half landed when the fields were written and the retitle was not", async () => {
    const { host, repo } = fixture();
    repo.renameCard = () => Promise.reject(new Error("EBUSY"));
    await expect(
      call(host, "update_card", {
        board: "Board.md",
        card: "Tasks/Ship it.md",
        title: "Ship the release",
        due: "2026-09-09",
      }),
    ).rejects.toThrow(
      "The card was not retitled: EBUSY. The other changes in this call were written.",
    );
    expect((await repo.loadBoard()).cards["Tasks/Ship it.md"]?.frontmatter.due).toBe("2026-09-09");
  });

  it("reports a failed retitle as a tool error on the wire, not as a result", async () => {
    const { host, repo } = fixture();
    repo.renameCard = () => Promise.reject(new Error("EBUSY"));
    const reply = await handleMessage(host, INFO, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "update_card",
        arguments: { board: "Board.md", card: "Tasks/Ship it.md", title: "Ship the release" },
      },
    });
    expect(reply?.result).toMatchObject({ isError: true });
    expect(JSON.stringify(reply?.result)).toContain("The card was not retitled: EBUSY");
  });

  it("on a `card-title: heading` board, reads and rewrites the title at the note's first heading", async () => {
    const repo = new FakeRepo(
      { ...config, titleMode: "heading" },
      {
        "Tasks/01-fix.md": { fm: { status: "todo" }, body: "\n# Fix the export\n\nWhy.\n" },
        "Tasks/Plain.md": { fm: { status: "todo" }, body: "No heading here.\n" },
      },
      () => "all",
    );
    const host: BoardHost = {
      listBoards: () => [{ path: "Board.md", name: "Board" }],
      repoFor: (path) => (path === "Board.md" ? repo : null),
    };
    expect(
      await call(host, "get_card", { board: "Board.md", card: "Tasks/01-fix.md" }),
    ).toMatchObject({ title: "Fix the export", titleSource: "heading" });
    // The heading holds the title there, so the file keeps its name.
    expect(
      await call(host, "update_card", {
        board: "Board.md",
        card: "Fix the export",
        title: "Fix the export path",
      }),
    ).toEqual({ path: "Tasks/01-fix.md" });
    expect(repo.files.get("Tasks/01-fix.md")?.body).toBe("\n# Fix the export path\n\nWhy.\n");
    // A note with no heading is titled by its file, on a heading board too.
    expect(
      await call(host, "update_card", { board: "Board.md", card: "Plain", title: "Plainer" }),
    ).toEqual({ path: "Tasks/Plainer.md" });
    // A new card gets no heading, so its title is its file name.
    const created = (await call(host, "create_card", {
      board: "Board.md",
      title: "Fresh",
      column: "todo",
    })) as { path: string };
    expect(await call(host, "get_card", { board: "Board.md", card: created.path })).toMatchObject({
      title: "Fresh",
      titleSource: "filename",
    });
  });
});

describe("the card a tool's `card` argument names", () => {
  function note(path: string, title = path.split("/").pop()?.replace(/\.md$/, "") ?? ""): Card {
    return {
      path,
      basename: path.split("/").pop()?.replace(/\.md$/, "") ?? "",
      title,
      titleSource: "filename",
      frontmatter: { status: "todo" },
      childLinks: [],
    };
  }
  // Same file name, different displayed titles — the shape a `title:` property or a heading makes.
  const twins = [note("Tasks/x/Dup.md", "First"), note("Tasks/y/Dup.md", "Second")];

  it("reads a file name the way a link in the board note would read it", () => {
    // Same rule as everywhere else: the vault answers, and it answers with one note.
    const board = buildBoard(config, twins, {}, (link) =>
      link === "Dup" ? "Tasks/x/Dup.md" : null,
    );
    expect(resolveCardPath(board, "Dup")).toBe("Tasks/x/Dup.md");
  });

  it("names both cards when nothing can pick between them", () => {
    const board = buildBoard(config, twins);
    expect(() => resolveCardPath(board, "Dup")).toThrow(
      /"Dup" names 2 cards on this board: Tasks\/x\/Dup\.md, Tasks\/y\/Dup\.md/,
    );
  });

  it("names both cards when the vault binds one and the other answers to the same title", () => {
    // A title is not a link target, so the vault's answer cannot settle a title it never saw. Two
    // cards genuinely answer to "Dup" here, and an agent gets to say which.
    const sameTitle = [note("Tasks/x/Dup.md"), note("Tasks/y/Dup.md")];
    const board = buildBoard(config, sameTitle, {}, (link) =>
      link === "Dup" ? "Tasks/x/Dup.md" : null,
    );
    expect(() => resolveCardPath(board, "Dup")).toThrow(/names 2 cards/);
  });

  it("still finds a card whose name the vault gave to a note outside the board", () => {
    const board = buildBoard(config, [note("Tasks/Solo.md")], {}, () => "Elsewhere/Solo.md");
    expect(resolveCardPath(board, "Solo")).toBe("Tasks/Solo.md");
  });

  it("refuses a title two cards answer to", () => {
    const board = buildBoard(config, [note("Tasks/One.md", "Same"), note("Tasks/Two.md", "Same")]);
    expect(() => resolveCardPath(board, "Same")).toThrow(/names 2 cards/);
  });
});
