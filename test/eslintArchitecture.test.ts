import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint();
const importObsidian = (filePath: string) =>
  eslint.lintText(
    'import { normalizePath } from "obsidian";\nexport const path = normalizePath;\n',
    {
      filePath,
    },
  );
const readActiveGlobals = (filePath: string) =>
  eslint.lintText(
    "export const all = [activeDocument.body, activeWindow.innerWidth, window.activeDocument, globalThis.activeWindow, self.activeDocument];\n",
    { filePath },
  );

// The first lint builds the TypeScript program the type-aware rules need, which under a loaded
// full run can take longer than one case is allowed. Paid once here, each case times only itself.
beforeAll(() => eslint.lintText("", { filePath: "src/model/card.ts" }), 60_000);

describe("obsidian import fence", () => {
  it.each(["src/model/card.ts", "src/ui/App.tsx", "src/mcp/tools.ts", "src/settings.ts"])(
    "rejects the obsidian package in %s",
    async (file) => {
      const [result] = await importObsidian(file);
      expect(result?.messages.map((m) => m.ruleId)).toContain("no-restricted-imports");
    },
  );

  it.each(["src/obsidian/vaultRepo.ts", "src/main.ts", "src/view.tsx"])(
    "leaves %s free to import it",
    async (file) => {
      const [result] = await importObsidian(file);
      expect(result?.fatalErrorCount).toBe(0);
      expect(result?.messages.map((m) => m.ruleId)).not.toContain("no-restricted-imports");
    },
  );
});

describe("obsidian active-window globals fence", () => {
  const fenceRules = ["no-restricted-globals", "no-restricted-properties"];

  it.each(["src/model/card.ts", "src/ui/context.ts", "src/mcp/tools.ts", "src/settings.ts"])(
    "rejects activeDocument and activeWindow in %s",
    async (file) => {
      const [result] = await readActiveGlobals(file);
      // The model and MCP also ban `window` itself (the DOM fence below); only this fence counts.
      const banned = result?.messages.filter(
        (m) => fenceRules.includes(m.ruleId ?? "") && m.message.includes("focused window"),
      );
      expect(banned?.map((m) => [m.ruleId, m.severity])).toEqual([
        ["no-restricted-globals", 2],
        ["no-restricted-globals", 2],
        ["no-restricted-properties", 2],
        ["no-restricted-properties", 2],
        ["no-restricted-properties", 2],
      ]);
    },
  );

  it.each(["src/obsidian/vaultRepo.ts", "src/main.ts", "src/view.tsx"])(
    "leaves %s free to use them",
    async (file) => {
      const [result] = await readActiveGlobals(file);
      expect(result?.fatalErrorCount).toBe(0);
      expect(result?.messages.filter((m) => fenceRules.includes(m.ruleId ?? ""))).toEqual([]);
    },
  );
});

const ruleIdsOf = async (code: string, filePath: string) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result?.fatalErrorCount).toBe(0);
  return result?.messages.map((m) => m.ruleId) ?? [];
};

describe("app-supplied modules fence", () => {
  const appModules =
    'import { ipcRenderer } from "electron";\n' +
    'import type { WebContents } from "electron/main";\n' +
    'import { EditorView } from "@codemirror/view";\n' +
    'import type { Tree } from "@lezer/common";\n' +
    "export const all = (w: WebContents, t: Tree) => [ipcRenderer, EditorView, w, t];\n";

  it.each(["src/model/card.ts", "src/ui/App.tsx", "src/mcp/tools.ts", "src/settings.ts"])(
    "rejects electron, CodeMirror and Lezer in %s",
    async (file) => {
      const ids = await ruleIdsOf(appModules, file);
      expect(ids.filter((id) => id === "no-restricted-imports")).toHaveLength(4);
    },
  );

  it.each(["src/obsidian/vaultRepo.ts", "src/main.ts", "src/view.tsx"])(
    "leaves %s free to import them",
    async (file) => {
      expect(await ruleIdsOf(appModules, file)).not.toContain("no-restricted-imports");
    },
  );
});

describe("Node and DOM globals fence", () => {
  const nodeGlobals =
    "export const all = [process.env, Buffer.from(''), global, require('x'), __dirname];\n";
  const domGlobals =
    "export const all = [document.body, window.innerWidth, localStorage.length, navigator.language];\n";
  // Obsidian's preset already bans localStorage everywhere in src, so the allowed cases leave it out.
  const pageGlobals =
    "export const page = [document.body, window.innerWidth, navigator.language];\n";
  const restricted = async (code: string, file: string) =>
    (await ruleIdsOf(code, file)).filter((id) => id === "no-restricted-globals").length;

  it.each(["src/model/card.ts", "src/ui/App.tsx", "src/mcp/tools.ts", "src/settings.ts"])(
    "rejects Node globals in %s",
    async (file) => {
      expect(await restricted(nodeGlobals, file)).toBe(5);
    },
  );

  it.each(["src/model/card.ts", "src/mcp/tools.ts"])("rejects DOM globals in %s", async (file) => {
    expect(await restricted(domGlobals, file)).toBe(4);
  });

  it.each(["src/model/card.ts", "src/mcp/tools.ts"])(
    "rejects them reached through self and globalThis in %s",
    async (file) => {
      const qualified =
        "export const all = [self.document.title, globalThis.navigator, self.process, globalThis.Buffer];\n";
      const ids = await ruleIdsOf(qualified, file);
      expect(ids.filter((id) => id === "no-restricted-properties")).toHaveLength(4);
    },
  );

  it.each(["src/model/card.ts", "src/mcp/tools.ts"])(
    "rejects an alias of self or globalThis in %s",
    async (file) => {
      const aliased =
        "const scope = self;\nconst root = globalThis;\nexport const all = [scope.document, root.navigator];\n";
      const ids = await ruleIdsOf(aliased, file);
      expect(ids.filter((id) => id === "no-restricted-globals")).toHaveLength(2);
    },
  );

  it("rejects Node globals reached through globalThis in the UI, not the DOM", async () => {
    const qualified = "export const all = [globalThis.process, self.document.title];\n";
    const ids = await ruleIdsOf(qualified, "src/ui/App.tsx");
    expect(ids.filter((id) => id === "no-restricted-properties")).toHaveLength(1);
  });

  it.each(["src/model/card.ts", "src/mcp/tools.ts"])(
    "does not steer %s toward window through the preset's own advice",
    async (file) => {
      const ids = await ruleIdsOf("export const t = setTimeout(() => {}, 1);\n", file);
      expect(ids).not.toContain("obsidianmd/prefer-window-timers");
    },
  );

  it("leaves the UI free to use the DOM", async () => {
    expect(await restricted(pageGlobals, "src/ui/App.tsx")).toBe(0);
  });

  it.each(["src/obsidian/vaultRepo.ts", "src/main.ts"])(
    "leaves %s free to use both",
    async (file) => {
      expect(await restricted(nodeGlobals + pageGlobals, file)).toBe(0);
    },
  );
});

describe("note writes go through NoteWriter", () => {
  const head =
    'import type { App, DataAdapter, Editor, MarkdownView, TFile, Vault } from "obsidian";\n';
  const writes: [string, string, number][] = [
    [
      "the vault spelled out",
      "export const w = (app: App, f: TFile) => app.vault.modify(f, '');",
      1,
    ],
    [
      "each way the vault writes or creates a note",
      "export const w = (v: Vault, f: TFile) => [v.process(f, (t) => t), v.append(f, ''), v.create('a.md', ''), v.modifyBinary(f, new ArrayBuffer(0)), v.copy(f, 'b.md')];",
      5,
    ],
    [
      "an alias of the vault",
      "export const w = (app: App, f: TFile) => {\n  const store = app.vault;\n  return store.modify(f, '');\n};",
      1,
    ],
    [
      "a renamed destructured vault",
      "export const w = ({ vault: store }: App, f: TFile) => store.modify(f, '');",
      1,
    ],
    [
      "a destructured method",
      "export const w = (app: App) => {\n  const { process, modify: change } = app.vault;\n  return [process, change];\n};",
      2,
    ],
    [
      "a method destructured in a parameter list",
      "export const w = ({ create }: Vault) => create;",
      1,
    ],
    ["a bracketed key", "export const w = (v: Vault, f: TFile) => v['modify'](f, '');", 1],
    [
      "a bare file manager",
      "export const w = ({ fileManager }: App, f: TFile) => fileManager.processFrontMatter(f, () => {});",
      1,
    ],
    [
      "the adapter",
      "export const w = (app: App) => [app.vault.adapter.write('a.md', ''), app.vault.adapter.append('a.md', '')];",
      2,
    ],
    [
      "a narrowed copy of the adapter's type",
      "export const w = (store: Pick<DataAdapter, 'write'>) => store.write('a.md', '');",
      1,
    ],
    [
      "a vault that may be absent",
      "export const w = (v: Vault | null, f: TFile) => v?.modify(f, '');",
      1,
    ],
    [
      "a method destructured in an assignment",
      "export const w = (v: Vault, f: TFile) => { let modify: Vault['modify']; ({ modify } = v); return modify(f, ''); };",
      1,
    ],
    [
      "a method destructured from the vault inside an assignment",
      "export const w = (app: App) => { let modify: Vault['modify']; ({ vault: { modify } } = app); return modify; };",
      1,
    ],
    [
      "keys in brackets spelled as a template, a `const` and an `as const`",
      "const k = 'modify' as const;\nconst c = 'process';\nexport const w = (v: Vault, f: TFile) => [v[`modify`](f, ''), v[k](f, ''), v[c](f, (t) => t)];",
      3,
    ],
    [
      "a key in brackets that may name a write",
      "export const w = (v: Vault, k: 'read' | 'modify') => v[k];",
      1,
    ],
    [
      "Node's file module, imported whole, by name, or as its promises",
      'import fs, { appendFileSync, promises } from "node:fs";\nimport { writeFile } from "fs/promises";\nexport const w = (p: string) => [fs.writeFileSync(p, "hi"), appendFileSync, promises.writeFile, writeFile, fs.promises.open(p, "w")];',
      5,
    ],
    [
      "CodeMirror's view, by the class that declares it",
      'import { editorEditorField } from "obsidian";\nexport const w = () => editorEditorField.init((state) => { const view = state.field(editorEditorField); view.dispatch({}); return view; });',
      1,
    ],
    [
      "text put into an open editor, or saved from its view",
      "export const w = (e: Editor, v: MarkdownView) => [e.setValue('hi'), e.replaceRange('x', { line: 0, ch: 0 }), v.setViewData('x', false), v.save(), v.editor.setLine(0, 'x'), v.currentMode.set('x', false)];",
      6,
    ],
  ];
  const found = async (code: string, file: string) =>
    (await ruleIdsOf(head + code + "\n", file)).filter((id) => id === "folia/note-writes").length;

  it.each(writes)("rejects %s outside the writer", async (_, code, count) => {
    expect(await found(code, "src/obsidian/vaultRepo.ts")).toBe(count);
  });

  // Each of these was once outside the rule: the version gate's file was exempt from it, and the
  // block of rules for `src/ui` replaced the options that carried it.
  it.each(["src/obsidian/compat.ts", "src/ui/App.tsx", "src/main.ts", "src/view.tsx"])(
    "rejects a note write in %s",
    async (file) => {
      expect(await found(writes[0]![1], file)).toBe(1);
    },
  );

  it("leaves the writer itself free to write", async () => {
    for (const [, code] of writes) expect(await found(code, "src/obsidian/noteWriter.ts")).toBe(0);
  });

  it("lets the Folia Mod write its own files through the adapter, and nothing else", async () => {
    const mod = "src/obsidian/foliaMod.ts";
    expect(await found(writes[9]![1], mod)).toBe(0);
    expect(await found(writes[0]![1], mod)).toBe(1);
    expect(await found("export const w = (a: DataAdapter) => a.append('a.md', '');", mod)).toBe(1);
  });

  it("leaves reads, and the writer's own methods of the same name, alone", async () => {
    const code =
      'import type { NoteWriter } from "./noteWriter";\n' +
      'import { promises as fs, readFileSync } from "fs";\n' +
      "export const r = (app: App, f: TFile, writer: NoteWriter, e: Editor) => [app.vault.read(f), app.vault.cachedRead(f), app.vault.adapter.read('a.md'), app.fileManager.trashFile(f), writer.processFrontMatter('a.md', () => {}), writer.create('a.md'), fs.stat('a.md'), readFileSync, e.getValue()];";
    expect(await found(code, "src/obsidian/vaultRepo.ts")).toBe(0);
  });

  it("leaves dispatch on an unrelated EditorView alone", async () => {
    const code =
      "declare class EditorView { dispatch(spec: object): void }\nexport const w = (v: EditorView) => v.dispatch({});";
    expect(await found(code, "src/obsidian/vaultRepo.ts")).toBe(0);
  });

  it("lets turning a note into a board save the person's own typing first, and nothing else", async () => {
    const setup = "src/obsidian/boardSetup.ts";
    expect(await found("export const w = (v: MarkdownView) => v.save();", setup)).toBe(0);
    expect(await found("export const w = (v: MarkdownView) => v.requestSave();", setup)).toBe(1);
    expect(await found(writes[0]![1], setup)).toBe(1);
  });
});

describe("scripts/ is linted", () => {
  it("runs the recommended rules on a script, with Node and browser globals", async () => {
    const [result] = await eslint.lintText(
      "export const run = () => [process.argv, window.innerWidth, undeclaredThing];\n",
      { filePath: "scripts/some-guard.mjs" },
    );
    expect(result?.warningCount).toBe(0);
    expect(result?.messages.map((m) => [m.ruleId, m.message])).toEqual([
      ["no-undef", "'undeclaredThing' is not defined."],
    ]);
  });
});
