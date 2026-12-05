# Agent access: technical reference

This page is the full technical detail of agent access: settings, network use, connecting a client by hand, every tool and its limits. For what it is and how to turn it on, start with [Connect your AI assistant](ai-assistant.md). If you came here from the **Bind address** setting, go to [Moving it off this computer](#moving-it-off-this-computer).

## In short

- **What it is.** Folia Kanban can host a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server inside the plugin, so an AI agent drives your boards the way you drive them: it creates cards, moves them, sets fields, comments and ticks subtasks, and every one of those goes through the board's own rules.
- **Why it exists.** A card an agent touches gets the same history lines, the same signed comments (signed with the name the agent gives, which should be its own, not yours) and the same fractional ordering it would have got from you dragging it. An agent editing the card files directly does none of that, because it has no idea any of it is owed.
- **Where it listens.** It is off until you turn it on, and desktop only. It listens on `127.0.0.1`, a loopback address that only programs on this computer can connect to directly, unless you deliberately move it, and every request must carry a bearer token generated for this vault on this computer.
- **What it reaches.** There is one server per vault, and one token covers every board in it. Every tool but `list_boards`, which takes no arguments, addresses a board by the vault path of its board note, so several boards in one vault need no extra setup. Every Markdown note in a board's card folder and its subfolders is a card, except board notes, this board's or another's, and notes named `_context.md`, whether or not it was meant as one.
- **What stays out of reach.** No tool can make a note a board, change the folder a board takes its cards from, or change or remove a board's columns or its agent settings. A board's note is never a card, not even of a board whose card folder holds it, whether Obsidian has indexed it yet or not. The one thing a tool writes into a board's note is a new word in its list of priorities, when a card is given a priority the board has not seen. Obsidian saves that word by writing the board's properties out afresh, so a comment among them (a line starting with `#`) is dropped and a list written as `[todo, done]` comes back one item per line; what the properties say stays the same. Inside `properties`, `update_card` refuses every property a board reads from its note, `folia-board`, `card-folder` and `columns` among them, in every spelling the board reads (the list is [below](#what-update_card-refuses-and-how-it-clears)). Text a tool writes into a card stays text: it never becomes the card's properties, not even once the card's last property is removed or a dividing line is added below it. A card's file is never named like a context's own note, `_context.md`, whatever its title. A note that Obsidian does not read and save the same way is refused by every tool that would write it, with what to do about it ([below](#notes-no-tool-writes)). So the notes a client can read or write through the tools are the boards and the cards in the card folders you chose. Two things happen outside that. When a retitle changes a card's file name it uses Obsidian's own rename, which updates `[[links]]` to that card inside other notes when Obsidian is set to update links. And the separate experimental [Agents in columns](agents-in-columns.md) switch starts a program that runs as you, with your access to your files.
- **What it offers.** Nine tools and nothing else: no tool browses or searches the vault, lists folders, fetches an attachment, reads Obsidian's settings or another plugin's data files, or deletes a note. The only links a tool follows are between cards of the same board, exactly as on the board. Ticking a checklist line that links another card of the board moves that card to the done column when the card has a `status` of its own and, where that column is filled by a rule, matches the rule. Unticking the line of a card standing in the done column removes its `status`, so it takes its parent's column again. A linked card with no `status` already takes its parent's column, and keeps doing so whichever way the line is ticked. And moving a card ticks or unticks the lines that link it. That limits what an agent can discover. Overwriting a description or clearing a property still removes information.

## Turning it on

**Settings → Folia Kanban**, under the **AI assistant access** heading:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-settings.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-settings.light.png">
  <img alt="The AI assistant access settings: Enable AI assistant access switched on, Server port 27125, Bind address 127.0.0.1, then the Access key and Replace the access key rows" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-settings.dark.png">
</picture>
</p>

| Setting | What it is |
| --- | --- |
| **Enable AI assistant access** | Off by default. Switching it on generates the token (once, kept afterwards) and starts the server. |
| **Server port** | `27125` by default; any port from 1024 to 65535. Change it if something else already holds it. |
| **Bind address** | `127.0.0.1` by default, which keeps the server on this computer. `0.0.0.0` is every IPv4 address it has, `::` every address. Any address other than loopback puts it on a network. When you enter a network address in Settings, Folia asks you to confirm it. If that setting arrives through sync or was already saved when Obsidian starts, Folia can start listening there and then show a notice. Read [Moving it off this computer](#moving-it-off-this-computer) before you do. |
| **Access key** | Copies the access key. On Obsidian 1.13 and later the row itself is the action: select it. Older versions draw a **Copy key** button on the row. Disabled while agent access is off. The token is a password for every board in this vault: use it only to connect your client. There is no token until agent access is on. |
| **Replace the access key** | For when the old token has been somewhere it should not have been. On Obsidian 1.13 and later select the row; older versions draw a **Replace key** button on it. Disabled while agent access is off, so revoke the token before you switch access off. After you confirm (**Replace the access key?**, confirmed with **Replace key**), it issues a new token, copies it, and locks out every client still holding the old one until you paste the new one in. Switching agent access off and on again does *not* change the token, so a client configured once keeps working. |

If the port is already taken, or the bind address is not one this computer actually has, the plugin says so in a notice naming the address, the port and the reason. The toggle stays on, because it is what you asked for and the fix is usually a different port rather than giving up. But nothing is listening until you change it, and the plugin does not keep retrying a bind it already knows fails.

If this computer has no secure storage Obsidian can use, there is nowhere safe to keep the token. The plugin says so in a notice, and the server stays off rather than keeping the token in the clear.

## Connecting a client

With the server on and the token copied, register it in your MCP client. For Claude Code:

```sh
claude mcp add --scope user --transport http folia-kanban http://127.0.0.1:27125/mcp \
  --header "Authorization: Bearer <token>"
```

`--scope user` makes the server available to Claude Code in every folder; leave it out to register it only for the folder you run the command in. After **Replace key**, remove the old registration (`claude mcp remove folia-kanban --scope user`, or without `--scope user` in a folder you registered it in) and run the command again with the new token.

A session started by an [agent column](agents-in-columns.md) needs none of this, since it gets the server from the [Folia Mod](agents-in-columns.md#the-folia-mod). A registration of your own takes the mod's place in those sessions, though, because Claude Code keeps one server per URL and lets yours win; that page says what this costs and how to keep both.

If you have moved the server off this computer, then on the other computer use the listening computer's reachable IP address and the chosen port. If you selected `0.0.0.0` or `::`, use a specific address of that computer in the client URL. Put an IPv6 address in brackets. Any other MCP client works the same way:

- transport **Streamable HTTP**;
- endpoint `http://<address>:<port>/mcp`;
- header `Authorization: Bearer <token>`.

The server answers `POST` only. It never opens a stream of its own, so a client that also tries `GET` gets a `405` and carries on.

Sanity check from a terminal:

```sh
curl -s -X POST http://127.0.0.1:27125/mcp \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

A `401` means the token is missing or wrong, a `403` that the request's browser origin was refused (see [Which browser pages the server will talk to](#which-browser-pages-the-server-will-talk-to)), and a `404` that the path is not `/mcp`.

## Moving it off this computer

The default, `127.0.0.1`, is a loopback address: whatever network you are on, only programs on this computer can connect to it directly. (Folia treats the whole IPv4 loopback range and IPv6 `::1` as loopback too.) The bind-address setting exists because that is sometimes exactly the wrong thing. An agent in a container reaches its host through the container's gateway address, never through the host's loopback, so a client that is not on this computer needs the server to be somewhere it can see.

Understand what you are choosing:

- Bind to `0.0.0.0` and the server answers on **every IPv4 address** this computer has, including the ones it picks up later on a network you join tomorrow. `::` is the IPv6 wildcard, and on a dual-stack machine it covers IPv4 as well.
- Bind to one interface (`192.168.1.5`, or your container gateway) and it answers there.

Either way, any machine that can reach that address and holds the token can read and change every board in this vault, exactly as you can. The token is the whole of the boundary at that point, so:

- Move it only onto a network you actually trust, for as long as you need it, and put it back on `127.0.0.1` afterwards.
- Treat the token as what it now is, a password reachable from other machines. **Replace key** after any run where it might have gone somewhere it should not have.

The rules for the address:

- **An IP literal, never a name.** `0.0.0.0`, `192.168.1.5`, `::1` and `::` are accepted. A name is refused, `localhost` included. An address valid on this computer is a fact about its interfaces, while a name that resolves here today may resolve elsewhere tomorrow; `localhost` in particular lands on `127.0.0.1` or `::1` depending on a hosts file, so the setting and the socket would disagree about where the server is.
- **IPv6 goes in bare, and into a URL in brackets.** Bind `::1` and the endpoint is `http://[::1]:27125/mcp`.
- **Link-local IPv6 is a dead end.** A link-local address wants the interface it is local to (`fe80::1%eth0`). It binds, but there is no endpoint URL to hand a client: the WHATWG URL parser that browsers and most Node clients use rejects a zone inside an IPv6 host in either spelling. The bare `fe80::1` is accepted by the field but nothing can bind it, so it fails like any other address this computer does not have.
- **No second spelling of an IPv4 address.** An IPv6 address written with a dotted IPv4 tail is refused, and so is the IPv4-mapped range in its hex spelling (`::ffff:192.168.1.5` and `::ffff:c0a8:105` alike). Each is a second spelling of an address that already has one, and the traps are sharp: `::ffff:0.0.0.0` would read as a single interface while binding every one of them, and `::ffff:7f00:1` would read as a network address while binding plain loopback.
- **The bind decides, not the field.** Whether this computer actually has the address is settled when the server binds: an address it does not have fails, and the notice says so. Give it a real interface address. A multicast or broadcast literal binds happily and answers nothing useful, and the field cannot tell you that.

Whenever the server comes up on something other than loopback, it says so in a notice. It does this every time, including when Obsidian starts, because the setting travels with the vault and the computer now listening on a network may not be the one where that was chosen.

### Which browser pages the server will talk to

A page open in your browser can post to a server on your machine, or on your network, without you doing anything. So a request carrying an `Origin` header is checked before it is allowed to mean anything. (A request may omit `Origin`, and MCP clients usually do. When the header is present, Folia checks it, whatever software sent it.) The rule:

- A loopback origin, `localhost` included, is always allowed, whatever the bind is: a page served from this computer is as trusted as this computer.
- Any other origin must be an **IP literal**, and must be the address the server was bound to. Under a `0.0.0.0` or `::` bind any literal is allowed, since the server was deliberately put on every address the machine has and cannot tell which of them a legitimate page came in on.
- Any other hostname, such as `https://evil.example`, is refused under every bind, wildcard included. That is what stops DNS rebinding specifically: the attack works by making a name its author controls resolve to your address, and the `Origin` it then sends is that name, never a literal.
- `null` is an origin, not the absence of one (it is what a sandboxed iframe and a `file://` page send), so it is refused rather than waved through.

Be clear about how much this buys. Under a wildcard bind any bare-IP origin is admitted, so a page served from an address rather than a name is not stopped by it at all. This check is not what keeps another host out; the token is, and always was. A browser is held off twice over anyway: a cross-origin call carrying an `Authorization` header has to pass a preflight first, and this server answers no `OPTIONS` and returns no `Access-Control-Allow-Origin` at all, so the browser refuses the call whatever the origin rule said. Read the origin rule as a cheap extra lock on the one attack a token alone does invite, not as a boundary to lean on.

## The tools

Every tool takes `board`, the vault path of the board note (`Work/Board.md`), except `list_boards`. Tools that name a card take `card`. For a write, use the card's vault path from `get_board`. Short titles and file names also work. An ambiguous title is refused, while a shared file name can select the card Obsidian would open from the board note.

| Tool | Reads or writes | What it does |
| --- | --- | --- |
| `list_boards` | reads | Every note in the vault carrying `folia-board: true`. Start here. |
| `get_board` | reads | A board's columns and the cards in each, each with its priority, due date and `assignee`. The cards come in their stored order: a column's **Sort by** and **Group by**, and a search open on the board, are not applied. A card nested under another one is in no column of its own, so it is listed under its parent's `children`. A checklist line standing in a column of its own is listed as a card of kind `todo`, with its `line`: the reading `move_card` holds a move of it to. |
| `get_card` | reads | One card in full: column, frontmatter, description, subtasks, comments, history, relationships. Each subtask carries its `index`, its `text` and its `occurrence`, which of the lines reading exactly that text it is. Asked about a checklist line's card, it reports that line's `line`, the same one `get_board` does. |
| `create_card` | writes | Adds a card to a column, written into the board's card folder exactly as the add-card button writes it. Optional `description`, `priority`, `due`. A due date, including one supplied by the column's rule, must be a real calendar date in `YYYY-MM-DD` form. |
| `move_card` | writes | Moves a card to a `column`, optionally to a `position` in it (`0` is the top; omit it to append, or to leave a card already in that column where it is). A move to the column the card's own `status` names, with no `position` or with the one it holds, leaves the card's note as it is. A card that only appears in a column, because it has no `status`, because its `status` names no column of the board, or because it is drawn inside its parent, is given that column as its `status` by a move there, with an order and a history line. Records the move in the card's history and keeps a parent's checklist box in step, the same way a drag does. A checklist-line card takes no `position`, because its order comes from where the line sits in its parent's list; it needs a `line` instead, passed back exactly as `get_board` or `get_card` reported it. The reply says which column the card landed in, and its `position` only when it has a tile of its own: a card drawn inside its parent is ordered by that parent, not by a slot. |
| `update_card` | writes | Changes `title`, `description`, `priority`, `due`, or other editable card properties through `properties` (the reserved keys are [below](#what-update_card-refuses-and-how-it-clears)). `null` clears `priority`, `due` or a key in `properties`; `title` and `description` take text only. `retryTitle: true`, sent with the same `title`, finishes a retitle the tool reported as only partly done, such as a title that was stored while its file could not be renamed; without it, a title the card already has changes nothing. Use a real calendar date in `YYYY-MM-DD` form for `due`. |
| `add_comment` | writes | Appends a comment to `## Comments`, timestamped and signed with the `author` the call gives. It is required; give the agent's own name, because if it uses the user's, Folia treats the comment as theirs. One line: the tool takes no line break, though a comment written on the board can run over several lines. |
| `add_subtask` | writes | Appends an unchecked line to `## Subtasks`, and reports the `index`, `text` and `occurrence` of the line it added, which is what `set_subtask_done` asks for. One line: the tool takes no line break. |
| `set_subtask_done` | writes | Ticks or unticks one subtask, named by BOTH the `index` and the `text` `get_card` reported for it, and optionally its `occurrence`. A line claiming a column of its own is kept in step with its checkbox. |

A failure a caller can fix, such as an unknown board, an ambiguous card or a column that does not exist, comes back as a tool error with the text explaining it, so the model can correct itself. A malformed request, an unknown tool name or an unsupported request method is a protocol error.

### Ticking a subtask: `set_subtask_done`

`set_subtask_done` takes the line's words as well as its position, and refuses the write when the note no longer reads that way. An index is only a position: anything added or removed above a line (by hand, by sync, by another tool, or by an earlier call in the same loop) moves every line below it, and a tick decided against an old reading would land on somebody else's todo. So read the card, pass back what it said, and treat a refusal as the signal to read it again rather than as a failure to work around. If the line's position or wording changed before the tick, Folia leaves it alone. If the box was ticked and the follow-up change to its column failed, the message says which change landed. Read the card before retrying.

Where the line's own `[status:: …]` claim ends up is not part of what you pass, and is not decided from your reading either. It is worked out from the claim the note carries at the moment the write lands:

- ticking a line that claims a column moves that claim to the done column;
- unticking one that claims the done column drops it;
- a line claiming nothing is left claiming nothing.

So a claim somebody changed between your read and the write does not send the line somewhere decided before that change, and is not a refusal either.

Two limits are worth knowing:

- Words cannot tell apart two checklist lines that read exactly the same, which is what `occurrence` is for: pass it too, and a different line added or removed above a pair of identical lines is refused rather than landing on the other one. What even that cannot see is an edit that slides an identical line into your line's place: a twin inserted directly above it, one inserted or removed further up while your line has a twin right next to it, or yours deleted with its twin right below. The position, the words and the count all move together (see [Decisions](decisions.md#identical-checklist-lines-are-told-apart-by-count-not-by-identity)).
- Ticking a line that claims a column of its own is two writes rather than one, so a note edited in the moment between them can leave the box written and only the claim refused. The message says which half that was.

### Moving a checklist line: `move_card`

`move_card` holds a checklist line to the same kind of reading, and does not move one without it. Such a line is named by its position in its note (`Note.md#todo:2`, or its words, which resolve to that same position), and a position names whatever line sits there by the time the move lands: a line removed above it during your think time would hand the move to the line below.

So a checklist-line card needs its `line`, exactly as `get_board` or `get_card` reported it: its `index`, `text`, `occurrence`, `done` and, when it claims one, the `status` it claims. The move is refused, with nothing written, when the note no longer reads that way at that position, or when the line claims a different column, or has its box ticked or unticked differently, than the reading your move replaces. Read the card again after a refusal and move what is there now.

Moving a line to its own card's column removes its `[status:: …]` field, even when the field already names that column. The move ticks the box for the done column and unticks it for any other column. If both the field and the box already match what the move would write, the tool checks your reading and leaves the note alone.

A move without a `line` is refused with a message saying so. So is a `line` handed along with a card that is a note of its own, or one describing a line that links a card of its own (move that card instead). A `Note.md#todo:N` path is taken at its word even when the board draws no card for that line (its `line` is what the move is held to), so the same call also gives a line still living with its card a column of its own.

### What `update_card` refuses, and how it clears

`update_card` refuses `status`, `order`, `priority`, `due`, `title` and `folia-board` inside `properties`, and says which tool or field owns each instead. So an agent cannot set a column by hand and skip the history line that move is owed, or retitle a card in the frontmatter while the file and every link to it keep the old name. It refuses `agent` and `columns` too, on any note it reaches: they decide what a [column's agent](agents-in-columns.md) runs on this computer, which is the user's to write. It refuses the rest of a board's own settings as well, `card-folder`, `card-title`, `folia-view`, `priorities` and `relations`, and the spellings `card_folder` and `card_title` the board also reads: no board's note is a card, and a card carrying one would hand it to the board that card became if you ever turned it into one. `agent-run` is not refused: clearing it with `properties: {"agent-run": null}` is how an agent started on a card says it stopped without moving the card. It also refuses the board's card dependency keys, `blocks`, `blocked-by` and both ends of every card dependency type the board defines; create and remove card dependencies in Obsidian.

Supply `board` and `card` plus at least one of `title`, `description`, `priority`, `due` or `properties`. Folia checks for that last part when the tool runs, and reports a missing one as a tool error. An empty `properties` object is accepted and changes nothing.

Use `null` when you mean remove. An empty string is not a second way to clear a value, except for `priority`, where it always has been: clearing a priority is what the detail panel does when you empty the field, and the board treats the empty value as the absence of one. Everywhere else `""` is a value: `properties: { area: "" }` leaves an empty `area`, it does not remove it, and `due` refuses it outright, because an empty string is not a date. The same holds one level up for a list: `properties: { assignee: [] }` leaves an empty list sitting in the note, not a removed key.

Keep `area` to one text value: the `area:` filter lowercases a single value, and the tag search takes an area only when it is text, so `properties: { area: ["home", "work"] }` is refused rather than landing a value neither would match. Use `properties` for other editable card properties, `aliases` and `cssclasses` included. A list can contain text, numbers or true/false values.

A `priority` the board has not seen before is accepted and added to the board's vocabulary, exactly as typing a new one into a card's details does. The board's scale is yours, not a fixed list, which also means an agent inventing one leaves it there for you to prune by hand.

### Assignees

Assignment is one of those ordinary keys, and `get_board` reports it per card, so surveying who is on what costs one call. `properties: { assignee: "alex" }` assigns a card and `properties: { assignee: null }` unassigns it, which is exactly what the board's own **Assignee** field writes. Nothing refuses it and no dedicated field exists for it, because a name is a plain string: there is no vocabulary the board has to learn from it, no history line owed, and no format the board could misread. `assignee:me` in a filter is the **Your name** setting, which is the user's, not the agent's, so a tool should write the name it means.

A card can name several people (`assignee: [alex, ana]`, written by hand or by the board's own **Assign to me** button), and `get_board` and `get_card` both report that list. `properties` can write one back, `properties: { assignee: ["alex", "ana maria"] }`, in whatever shape the note should hold. Either shape still replaces the key wholesale: a scalar written over a list drops everyone but the one name, and a list written over a single name grows it to however many the call named. So read the value first and write back the whole list you mean to end up with, rather than the one name you are changing. The board's own **Assign to me** / **Unassign me** buttons are narrower on purpose, touching only your own name on a shared card; nothing in `properties` does that, because a generic key has no name of its own to leave alone.

### Descriptions, comments and subtasks

`create_card` and `update_card` refuse a `description` that would start one of the sections the board owns (`## Subtasks`, `## Comments`, `## History`) or leave a code fence open, exactly as the card's own Description box refuses it. A reserved section heading would let an agent write the board's history or sign a comment with your name, and the text below it would stop being description. A top `#` heading is allowed and stays description content. A description that opens with a `---` line is kept as text, whether or not a later `---` line closes it: it is written one blank line below the card's properties, or below the top of a note that has none, so it never becomes the card's properties, not even when a dividing line is added under it later. It reads back as it was sent, less any blank space at its start and end, and with its line breaks in the card's own line endings: a plain line feed (`\n`), or `\r\n` on a card written with Windows line endings. Saving what was read back changes nothing. A card that an earlier version left with such text straight under its properties keeps it there until Folia next writes that card. `add_comment` and `add_subtask` refuse a line break: each call writes one line, because a second line could be read as structure rather than as what you wrote. A comment written on the board can run over several lines.

`add_comment` requires `author`, the name the comment is signed with, and the server never falls back to the user's own. The assistant supplies that name, and the server checks only its format, never who is calling. A comment's signature is what tells the board whose it is. Signed with the reader's **Your name**, a comment is read as one of their own: it is never marked unread, so an agent's note would arrive silently, in the user's voice, and a later comment from someone else can then be marked as a reply to the user. Give your own name (`assistant`, `release-bot`) and it lands as somebody else's, which is what it is.

The name is written inside `- _<time> @name:_`, so it has to be one word. Whitespace, `:`, `@`, `*`, a backtick and square brackets are refused rather than quietly rewritten, so what the board attributes the comment to is exactly what the call asked for. A leading `@` is the one thing forgiven: `@assistant` and `assistant` both sign as `assistant`.

### Notes no tool writes

Every tool that writes refuses a note that Obsidian does not read and save the same way, and leaves it byte for byte as it was. There are three kinds:

| The note | What a person does about it |
| --- | --- |
| The line that closes its properties has something after the `---`, most often spaces. | Open the note, switch it to Source mode from its **More options** menu (⋮), and make that line exactly `---`. |
| The file starts with a byte-order mark, an invisible text-encoding mark some editors add. | Open the note in Obsidian, type a space at the end of its text and wait a few seconds. Obsidian then saves the note without the mark, and the space can be deleted again. Deleting it straight away does not work: Obsidian saves a note only when its text has changed, and by then it has not. If the same warning comes back, close the note, open it again and repeat: a file can start with two marks, and each save removes one. |
| A carriage return on its own ends a line somewhere in it, as in very old Mac files. | The same: type a space at the end of its text and wait a few seconds, and Obsidian saves the note with ordinary line endings. |

Which kind it is decides what a write would do. Where the file starts with a byte-order mark, the closing line has something after its `---`, or a carriage return on its own ends a line inside the properties, Obsidian shows the note's properties but does not save a change to them where it shows them. It writes the change as new properties above them, which hides the ones the note has, or saves nothing. Where a carriage return on its own ends a line only in the text below the properties, Obsidian saves a change to the properties where it shows them, and the disagreement is with Folia: Obsidian takes that carriage return for a line break and Folia does not, so Folia would be editing lines that are not how the note reads. So the tool answers with an error that names the note and the cause and says what the table says, and the call can be sent again once a person has done it.

A note of one of these kinds refuses a call before the call's first write, whichever of the notes the call writes it is: the card itself, the board's note when it has a new priority to learn, another card that a tick moves or whose checklist line a move or a tick changes, or a card whose title a retitle has to update. No note is changed then, and no file is renamed. Two things about the call itself are settled before the first write as well. `update_card` works a retitle out on the card as the `description` sent with it will leave it, since on a board that reads titles from headings the description decides whether the title goes into a heading or into the file's name. And a `priority` has to be one line, because a change of priority is recorded as one line of the card's history.

That is what is checked first, not a promise that a failed call wrote nothing. A file that cannot be renamed, a full disk, or a note somebody else changed in the middle of the call can stop it after part of it is written, and not every such error says which part. So after any error, read the card again before sending the call again. When a `create_card` error names a file it made, the card is on the board: continue from that file with `update_card` instead of creating it again.

Reading a note no tool writes still works, and so does a call that would change nothing in it: a tick the line already has, a move that leaves the card's note as it is, or a title, priority, due date or other property the card already holds. A description the card already has is taken too, except on a note with a carriage return on its own, where writing it back would change the note's line endings.

### Columns with a rule (lanes)

A column carrying a `filter:` rule is not a column a card can be put into. It is an auto-populated **lane** (the guides call this a column with a rule; see [Column rules](features/column-rules.md)): the board fills it with every card matching that rule, wherever the card's own `status` says it lives, and it never draws its own status bucket.

- So `create_card` and `move_card` refuse a target lane the card does not match, quote the rule, and write nothing, so neither tool leaves a card with a `status` no column draws. Give the card what the rule asks for with `update_card` first, or send it to a column with no rule of its own.
- `create_card` first gives the new card the plain values the rule names (its `area`, `priority`, `tag`s, `assignee` and a literal or `today` due date), exactly as the board's own add-card button does, so creating a card in an `area:research` lane just works. A `priority` or `due` passed to the call wins over the rule's, and is refused if it contradicts it. Free text in a rule can match the new card's title or its other searchable fields. A definite mismatch refuses the write.
- `get_board` reports a lane as the board draws it, with a `lane` note repeating that the listing is the rule resolved and not a bucket the cards belong to. One card can appear in several lanes and in its own status column at once.

The exception is a rule naming `unread:` or `assignee:me`. Both read state that lives with the person at the board (which comments they have seen, and the name in their **Your name** setting), and the server can see neither. When the remaining question depends on who is reading, the write can go through with a `warning` saying which part it could not judge; a different term in the same rule that definitely fails still refuses it. For that uncertain match, `get_board` includes the card in the lane only if its status names it.

### How much history a write records

The **What history records** setting (Settings → Folia Kanban → **Comments and history**) applies to agent writes exactly as it applies to yours. **Everything** (`all`, the default) records moves, setting a priority, setting or removing a due date, comments, subtasks and card dependencies. Some edits, including changing an assignee or description, leave no history line. On **Moves only** (`moves`), only moves do, for an agent as much as for you. That is the parity: not "agents always write history", but "agents write whatever you would have written".

## The contract

The tool names and their argument schemas are a public contract: your agent is configured against them, and a rename breaks it silently, in your vault, at run time. They are frozen in the repository's contract tests, so changing the surface has to be deliberate.

The server speaks MCP revision `2025-06-18`, and the small half of it a board needs: `initialize`, `ping`, `tools/list`, `tools/call`. No resources, no prompts, no server-initiated messages. Batched requests are refused, and so is a request body larger than 1,000,000 bytes (`413`).

Every write tool is published with MCP's `destructiveHint`, so a client that asks before running destructive tools knows which these are: all six that write. The three readers carry `readOnlyHint`.

Calls are answered one at a time. Every write reads the board, works out its change against what it read, and writes it back, so two moves into the same column running together would hand both cards the same slot. A board call is milliseconds of local file work, so the wait costs nothing worth having, but a queue is only as live as the call at its head:

- A call that has not finished in a minute is answered `504`.
- A client that opens a request and then goes quiet is timed out (10 seconds to send its headers, 30 for the whole request) rather than allowed to hold the line.

A `504` means the server stopped making you wait, not that the call was cancelled: it is still running and may still write. Nothing here can safely abandon a write half-made, and letting the queue move on would put two calls in the board at once, which is what the queue is for. So check the board before sending a timed-out call again: a retried `create_card` whose first attempt then lands is how you get the card twice.

## What it does not protect you from

Nothing stops an agent from editing your card files directly. Obsidian gives a plugin no lock on the vault, and a plugin cannot restrict what other software on your computer does with your files, whether agent access is on or off. This server is how an agent *can* do the right thing; keeping it to that route is a rule you give your agent, not one the plugin enforces. Likewise, a client keeps or forwards what it reads as it chooses, and Folia does not ask before each write: it checks the token, not each call.

The token is kept in Obsidian's own secret storage, not in the plugin's `data.json`, so it does not travel with the vault: a synced copy, a git remote or a backup carries your settings and your cards but not the credential to the server. It is per install: replace it on one computer and the others keep theirs. It is generated fresh on any install where agent access is on but no token has been minted yet. A vault opened on a second computer therefore has agent access on with a token of that machine's own, which is what you want, since the server it would host is that machine's too. On upgrade, Folia moves the old token out of `data.json` after Obsidian saves it securely. If Obsidian cannot save it, the old token stays in that file and the server stays off. Treat synced copies and backups that contain the old token as sensitive.

One upgrade case is worth knowing about, because it looks like a bug while it lasts. If another computer still runs a development build from before 0.1.0, which stored its token in the vault, update it as well. While the two builds share settings, the early build can keep issuing new tokens: it keeps writing its token back into `data.json` and this one keeps taking it out again, and each time the old one finds the file without it, it mints itself a *new* token. So during that window the agent configured against the old computer stops working, and keeps stopping until that computer is updated too. Update both, or switch agent access off on the one you are not using.

What none of this does is protect the token from anything already running as you on this computer, which is where Obsidian decrypts it to use it. On the default loopback bind that is the end of it, because software running as you already has your files and did not need the server to get them.

Moving the bind address off loopback changes that argument, and it is the reason the setting warns you where it lives. From that moment the token is a credential other machines can use. On a board with [agent columns](agents-in-columns.md), once that experimental feature is switched on, it is more than a key to your boards: moving a card into one starts an agent on this computer, pointed at that card and reading its text. And it is travelling as plain text over plain HTTP: there is no TLS here, so anything that can watch the connection can take it, and the board data with it. The plugin does not fix that for you. Keep a non-loopback bind to a network you trust, keep it on only while you need it, and replace the token afterwards.
