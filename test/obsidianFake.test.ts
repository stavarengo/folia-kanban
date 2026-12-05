import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disagreements } from "../src/model/noteProperties";
import { FakeApp, debounce, type TFile } from "./obsidianFake";

describe("the Obsidian debounce fake", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps the original deadline by default while replacing the pending arguments", () => {
    vi.useFakeTimers();
    const callback = vi.fn<(value: string) => void>();
    const schedule = debounce(callback, 150);

    schedule("first");
    vi.advanceTimersByTime(100);
    schedule("last");
    vi.advanceTimersByTime(50);

    expect(callback).toHaveBeenCalledExactlyOnceWith("last");
  });

  it("resets the deadline when asked and supports cancel and run", () => {
    vi.useFakeTimers();
    const callback = vi.fn<(value: string) => string>((value) => value);
    const schedule = debounce(callback, 150, true);

    schedule("first");
    vi.advanceTimersByTime(100);
    schedule("last");
    vi.advanceTimersByTime(149);
    expect(callback).not.toHaveBeenCalled();
    expect(schedule.run()).toBe("last");
    schedule("cancelled");
    expect(schedule.cancel()).toBe(schedule);
    vi.advanceTimersByTime(300);

    expect(callback).toHaveBeenCalledExactlyOnceWith("last");
  });
});

describe("the Obsidian fileToLinktext fake", () => {
  it("uses the shortest unambiguous path and defaults to omitting .md", () => {
    const app = new FakeApp();
    const root = app.vault.addFile("Child.md");
    const nested = app.vault.addFile("Work/Child.md");

    expect(app.metadataCache.fileToLinktext(root, "Work/Parent.md")).toBe("Child");
    expect(app.metadataCache.fileToLinktext(nested, "Work/Parent.md")).toBe("Work/Child");
    expect(app.metadataCache.fileToLinktext(nested, "Work/Parent.md", false)).toBe("Work/Child.md");
  });

  it("follows the relative and absolute path settings", () => {
    const app = new FakeApp();
    const target = app.vault.addFile("Work/Other/Child.md");

    app.metadataCache.newLinkFormat = "relative";
    expect(app.metadataCache.fileToLinktext(target, "Work/Here/Parent.md")).toBe("../Other/Child");
    app.metadataCache.newLinkFormat = "absolute";
    expect(app.metadataCache.fileToLinktext(target, "Work/Here/Parent.md")).toBe(
      "Work/Other/Child",
    );
  });

  it("widens a dotted Markdown basename when an extensionless file takes the short name", () => {
    const app = new FakeApp();
    app.vault.addFile("Report.v2");
    const target = app.vault.addFile("Work/Report.v2.md");

    expect(app.metadataCache.fileToLinktext(target, "Work/Parent.md")).toBe("Work/Report.v2");
  });
});

// What Obsidian 1.12.7 and 1.15.1 each did with these notes, written to disk byte for byte and
// then read, indexed and put through `fileManager.processFrontMatter` three times: adding a key,
// changing nothing, and removing the `area` key. The two versions agreed on every note. A string
// starting `YAMLParseError` is the write throwing.
describe("the fake's reading and property writing, against what Obsidian was measured doing", () => {
  type Change = (fm: Record<string, unknown>) => void;
  const changes: Record<"add" | "unchanged" | "remove", Change> = {
    add: (fm) => void (fm["estimate"] = 2),
    unchanged: () => {},
    remove: (fm) => void delete fm["area"],
  };
  interface Measured {
    disk: string;
    read: string;
    properties: Record<string, unknown> | null;
    add: string;
    unchanged: string;
    remove: string;
  }
  const shapes = Object.entries(
    JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), "test/fixtures/obsidian-note-writes.json"),
        "utf8",
      ),
    ) as Record<string, Measured>,
  );

  async function written(disk: string, change: Change): Promise<string> {
    const app = new FakeApp();
    const file = app.vault.addFile("Note.md", disk);
    try {
      await app.fileManager.processFrontMatter(file, change);
    } catch (e) {
      return String(e);
    }
    return app.vault.text("Note.md") ?? "";
  }

  it.each(shapes)("reads %s as Obsidian does", async (_, shape) => {
    const app = new FakeApp();
    const file = app.vault.addFile("Note.md", shape.disk);
    expect(await app.vault.read(file)).toBe(shape.read);
    expect(await app.vault.cachedRead(file)).toBe(shape.read);
    let handed = "";
    await app.vault.process(file, (text) => (handed = text));
    expect(handed).toBe(shape.disk);
    let properties: Record<string, unknown> | null = null;
    try {
      properties = app.vault.frontmatter("Note.md");
    } catch {
      // YAML Obsidian cannot parse is properties it does not show.
    }
    expect(properties !== null && Object.keys(properties).length > 0 ? properties : null).toEqual(
      shape.properties,
    );
  });

  it.each(shapes)("writes the properties of %s as Obsidian does", async (_, shape) => {
    for (const how of ["add", "unchanged", "remove"] as const) {
      const out = await written(shape.disk, changes[how]);
      if (shape[how].startsWith("YAMLParseError")) expect(out, how).toMatch(/^YAMLParseError/);
      else expect(out, how).toBe(shape[how]);
    }
  });

  it("fires nothing and writes nothing when `process` hands the text back as it was", async () => {
    const app = new FakeApp();
    const file: TFile = app.vault.addFile("Note.md", "Body.\n");
    let modified = 0;
    app.vault.on("modify", () => modified++);
    await app.vault.process(file, (text) => text);
    expect(modified).toBe(0);
  });

  // The rule Folia writes by, checked on the measurements rather than on the fake: wherever it
  // finds nothing to disagree on, Obsidian kept every property the note showed and added the new
  // one beside them; wherever Obsidian buried them under a second block, it finds a disagreement.
  it.each(shapes)(
    "is told by the rule which of them Obsidian writes as it reads: %s",
    (_, shape) => {
      const before = Object.keys(shape.properties ?? {});
      const after = new FakeApp();
      after.vault.addFile("Note.md", shape.add);
      let kept: string[] = [];
      try {
        kept = Object.keys(after.vault.frontmatter("Note.md"));
      } catch {
        // The write threw, or left YAML nothing reads.
      }
      // A write that threw left the note as it was, which buries nothing.
      if (shape.add.startsWith("YAMLParseError")) return;
      const intact = before.every((key) => kept.includes(key)) && kept.includes("estimate");
      if (disagreements(shape.disk).length === 0) expect(intact, shape.add).toBe(true);
      if (before.length > 0 && !intact) expect(disagreements(shape.disk)).not.toEqual([]);
    },
  );
});
