// ESLint rule `folia/note-writes`: outside NoteWriter, nothing touches the members of Obsidian's
// API that write a note's text or properties, create a note with text, or put text into an open
// editor (Obsidian's or CodeMirror's), nor any member of Node's `fs` that is not a read.
//
// A member is judged by the type or module that declares it, read off the type of what it is taken
// from, never by how the code spells the receiver. So `app.vault.modify`, an alias of the vault
// (`const v = app.vault; v.modify`), a parameter typed `Vault`, a destructured method
// (`const { process } = vault`, or `({ process } = vault)`), a key in brackets whose type is one
// string (`vault["modify"]`, `` vault[`modify`] ``, a `const` or `as const` name), a name imported
// from a module that re-exports it, and a narrowed copy of the type
// (`Pick<DataAdapter, "write">`) are all the same member. A receiver typed `any`
// cannot be judged, and neither can a key typed as any string; the project's own rules refuse
// `any`, and TypeScript refuses an arbitrary string key on these types. A value copied into a type
// written out by hand (`{ modify(f: TFile, data: string): Promise<void> }`) is declared by that
// type, not by the vault's, so the rule does not see it.

import ts from "typescript";

const ADAPTER = ["write", "writeBinary", "append", "appendBinary", "process", "copy"];

/** The members that write a note, by the Obsidian type that declares them. */
const WRITES = new Map([
  [
    "Vault",
    [
      "create",
      "createBinary",
      "modify",
      "modifyBinary",
      "append",
      "appendBinary",
      "process",
      "copy",
    ],
  ],
  ["DataAdapter", ADAPTER],
  ["FileSystemAdapter", ADAPTER],
  ["CapacitorAdapter", ADAPTER],
  ["FileManager", ["processFrontMatter"]],
  // Text put into an open editor is saved to its note by Obsidian a moment later.
  [
    "Editor",
    [
      "setValue",
      "setLine",
      "replaceRange",
      "replaceSelection",
      "transaction",
      "undo",
      "redo",
      "exec",
    ],
  ],
  ["TextFileView", ["setViewData", "requestSave", "save"]],
  ["MarkdownView", ["setViewData"]],
  ["MarkdownEditView", ["set"]],
  ["MarkdownSubView", ["set"]],
  ["EditorView", ["dispatch"]],
]);

/** Node's file modules, whose every member but these reads is refused. */
const NODE_FS = new Set(["fs", "fs/promises"]);
const FS_READS = new Set([
  ...["access", "accessSync", "exists", "existsSync", "stat", "statSync", "lstat", "lstatSync"],
  ...["readFile", "readFileSync", "readdir", "readdirSync", "readlink", "readlinkSync"],
  ...["realpath", "realpathSync", "constants", "promises"],
]);

/** Whether `member`, declared by the type or module named `owner`, writes. */
const writes = (owner, member) =>
  NODE_FS.has(owner) ? !FS_READS.has(member) : (WRITES.get(owner)?.includes(member) ?? false);

/** The name of the class, interface or module that declares `declaration`. */
function declarer(declaration) {
  const parent = declaration.parent;
  const holder = parent?.kind === ts.SyntaxKind.ModuleBlock ? parent.parent : parent;
  const name = holder?.name?.text;
  if (
    name === "EditorView" &&
    !/[/\\]node_modules[/\\]@codemirror[/\\]view[/\\]/.test(declaration.getSourceFile().fileName)
  )
    return undefined;
  return name;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noteWrites = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { allow: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      write:
        "{{owner}}.{{member}} writes a note. Write notes through NoteWriter (src/obsidian/noteWriter.ts), which holds every write to the rules in src/model/noteProperties.ts.",
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    if (!services?.program) return {};
    const checker = services.program.getTypeChecker();
    const allowed = new Set(context.options[0]?.allow ?? []);
    const tsNode = (node) => services.esTreeNodeToTSNodeMap.get(node);
    const typeOf = (node) => checker.getTypeAtLocation(tsNode(node));
    const propertyOf = (type, member) =>
      checker.getPropertyOfType(checker.getNonNullableType(type), member);

    /** The type or module that declares `member` on `type`, if `member` writes. */
    function ownerOf(type, member) {
      for (const declaration of propertyOf(type, member)?.declarations ?? []) {
        const owner = declarer(declaration);
        if (writes(owner, member)) return owner;
      }
      return null;
    }

    function report(node, owner, member) {
      if (allowed.has(`${owner}.${member}`)) return;
      context.report({ node, messageId: "write", data: { owner, member } });
    }

    function check(node, type, members) {
      for (const member of members) {
        const owner = ownerOf(type, member);
        if (owner !== null) report(node, owner, member);
      }
    }

    /** The names a member is asked for by: as written, or every string its bracketed key can be. */
    function named(key, computed) {
      if (!computed) return [key.type === "Identifier" ? key.name : String(key.value)];
      const type = typeOf(key);
      const parts = type.isUnion() ? type.types : [type];
      return parts.every((t) => t.isStringLiteral()) ? parts.map((t) => t.value) : [];
    }

    /**
     * The type a destructuring pattern takes its members from: what it is assigned or initialized
     * from, the member of the pattern around it that it unpacks, or else its own declared type.
     */
    function sourceType(pattern) {
      const parent = pattern.parent;
      if (parent.type === "VariableDeclarator" && parent.init) return typeOf(parent.init);
      if (parent.type === "AssignmentExpression" && parent.left === pattern)
        return typeOf(parent.right);
      const holder =
        parent.type === "AssignmentPattern" && parent.left === pattern ? parent.parent : parent;
      if (holder.type === "Property" && holder.parent.type === "ObjectPattern") {
        const [member] = named(holder.key, holder.computed);
        const property =
          member === undefined ? undefined : propertyOf(sourceType(holder.parent), member);
        if (property) return checker.getTypeOfSymbolAtLocation(property, tsNode(holder.key));
      }
      return typeOf(pattern);
    }

    return {
      MemberExpression(node) {
        check(node.property, typeOf(node.object), named(node.property, node.computed));
      },
      // `const { modify } = vault`, `({ modify } = vault)`, nested, and in a parameter list.
      ObjectPattern(node) {
        const from = sourceType(node);
        for (const property of node.properties) {
          if (property.type !== "Property") continue;
          check(property.key, from, named(property.key, property.computed));
        }
      },
      // `import { writeFile } from "node:fs"`, which a call then reaches by its own name. Judged by
      // where the imported name is declared, so a module re-exporting it is the same import.
      ImportSpecifier(node) {
        const local = checker.getSymbolAtLocation(tsNode(node.local));
        if (local === undefined) return;
        const target = local.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(local) : local;
        const member = target.getName();
        for (const declaration of target.declarations ?? []) {
          const owner = declarer(declaration);
          if (writes(owner, member)) return report(node, owner, member);
        }
      },
    };
  },
};
