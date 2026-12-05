// ESLint rule `folia/note-writes`: outside NoteWriter, nothing touches the members of Obsidian's
// API that write a note's text or properties, or create a note with text.
//
// A member is judged by the Obsidian type that declares it, read off the type of what it is taken
// from, never by how the code spells the receiver. So `app.vault.modify`, an alias of the vault
// (`const v = app.vault; v.modify`), a parameter typed `Vault`, a destructured method
// (`const { process } = vault`), a bracketed key (`vault["modify"]`) and a narrowed copy of the
// type (`Pick<DataAdapter, "write">`) are all the same member. A receiver typed `any` cannot be
// judged; the project's own rules already refuse `any`.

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
]);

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

    /** The type in `WRITES` that declares `member` on the type of `node`, if `member` writes a note. */
    function ownerOf(node, member) {
      const type = checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node));
      const property = checker.getPropertyOfType(checker.getNonNullableType(type), member);
      for (const declaration of property?.declarations ?? []) {
        const owner = declaration.parent?.name?.text;
        if (WRITES.get(owner)?.includes(member)) return owner;
      }
      return null;
    }

    function check(node, from, member) {
      if (typeof member !== "string") return;
      const owner = ownerOf(from, member);
      if (owner === null || allowed.has(`${owner}.${member}`)) return;
      context.report({ node, messageId: "write", data: { owner, member } });
    }

    /** The name a member is asked for by: an identifier, or a string in brackets. */
    const named = (key, computed) =>
      computed ? (key.type === "Literal" ? key.value : undefined) : key.name;

    return {
      MemberExpression(node) {
        check(node.property, node.object, named(node.property, node.computed));
      },
      // `const { modify } = vault`, and the same in a parameter list.
      ObjectPattern(node) {
        const from = node.parent.type === "VariableDeclarator" ? node.parent.init : node;
        if (!from) return;
        for (const property of node.properties) {
          if (property.type !== "Property") continue;
          check(property.key, from, named(property.key, property.computed));
        }
      },
    };
  },
};
