# Your board is just Markdown

Your board's columns and cards live in ordinary notes in your vault. You never have to open those notes to use the board, but you can, even in another editor, and the board shows your changes. Searching, folding subitems and reading comments leave the notes alone. To see a board's own note, use the button at the top of the board's tab (see [See the note behind the board](#see-the-note-behind-the-board)). The samples below show what Folia saves; you do not need to copy them.

This is the card "Plan the launch", opened as a note:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-note.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-note.light.png">
  <img alt="The card Plan the launch opened as a note in Obsidian, with its properties, such as priority and due date, at the top, its description, its subtasks and a comment" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-note.dark.png" width="560">
</picture>
</p>

And this is the same note on the board:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/markdown-card.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/markdown-card.light.png">
  <img alt="The Plan the launch card on the board, with its priority, assignee, progress bar and the nested subcard Draft the announcement" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/markdown-card.dark.png" width="320">
</picture>
</p>

## A card is a note

Behind the picture above is a note named `Plan the launch.md`, and this is all of it:

```md
---
status: todo
order: 2
priority: A
due: 2026-12-18
assignee: alex
---

Everything that has to happen before launch day.

## Subtasks
- [x] Pick the launch date
- [ ] [[Draft the announcement]]
- [ ] Book the newsletter slot [status:: doing]
- [ ] Brief the support team

## Comments
- _2026-12-03 16:20 @sam:_ The newsletter can fit us in on the 17th.
```

What each part does:

- **The properties at the top.** These are the note's settings, such as its column and due date. `status` names the card's column and `order` its place in that column. `priority`, `due` and `assignee` are the fields you see in the card's details. Obsidian's rule applies: the properties must be the very first thing in the note.
- **The description.** Everything between the properties and Folia's own sections, your own headings included.
- **`## Subtasks`.** One checkbox per subtask. A checkbox that holds nothing but a link to another card, such as `- [ ] [[Draft the announcement]]`, makes that card a subcard. `[status:: doing]` at the end of a line gives a plain subtask a column of its own. [Subtasks](features/subtasks.md) shows how to do all of this by clicking.
- **`## Comments`.** Each comment starts a new item in a list, and a comment can carry on over more than one line. A comment written on the board carries the time it was written and, when you have set your name, your name.
- **`## History`.** The board adds a line here for many changes, such as moves. Settings → **Folia Kanban** → **Comments and history** → **What history records** chooses which changes count:
  - **Moves only**.
  - **Structural changes**: moves, and setting the priority, column or due date.
  - **Everything**, the default: all of those, plus comments, subtasks and card dependencies.

  Some edits never add a line, such as changing the assignee or the description. Removing a due date adds a line with nothing after the arrow, such as `Due →`.

A card's title is its file name, unless the board is set to take titles from a heading in each card instead (`card-title: heading` on the board note; [`examples/title-modes/`](../examples/title-modes/) compares the two). When you rename a card whose title comes from a heading, the board edits that heading; otherwise it renames the file to match. Some titles cannot be a file name exactly, because they hold a character file names refuse or another note already has that name. The board then keeps the whole title in the card's `title` property and gives the file the closest name it can.

A card with no `status`, or one whose `status` names no column, starts in the board's first column. A subcard like that stays nested under its parent instead. If the first column has a rule, [Column rules](features/column-rules.md#good-to-know) says where the card shows.

## The board is a note too

The board itself is a note with three properties at the top:

```yaml
---
folia-board: true
card-folder: ./Cards
columns:
  - todo
  - doing
  - done
---
```

- `folia-board: true` makes the note a board.
- `card-folder` names the folder that holds the cards. `./Cards` means the `Cards` folder beside the board note.
- `columns` lists the columns, in order. A column can be a plain name, as here, or carry its title, colour, limit and rule, which is what **Edit column…** writes. [Columns](features/columns.md#what-it-writes-in-your-note) shows an example.

Every Markdown note in the card folder, and in every folder inside it, is a card on the board, with no tag or setting needed. The only exceptions are the board note itself and notes named `_context.md`.

> [!WARNING]
> Keep private notes out of a board's card folder and every folder inside it. Every note there becomes a card, and if you have [connected an AI assistant](ai-assistant.md), it can read your cards. Folia offers an assistant only your boards and their cards, but that limit is not a lock. An assistant that set out to get around it can, in some vaults, make a board take its cards from another folder. Keep notes that no assistant should ever read in a different vault. [What your assistant can and cannot do](ai-assistant.md#what-your-assistant-can-and-cannot-do) says more.

[Reference](reference.md#board-and-card-properties) lists the main properties of a board note, a column and a card.

## See the note behind the board

Click a board's note in the file explorer, and it opens as the board. To see its Markdown instead, click the button at the top of the board's tab: on the board it reads **Edit as markdown**, and in the editor it reads **Open as Folia Kanban board**, which takes you back.

To have board notes open in the editor every time, set Settings → **Folia Kanban** → **Boards and board notes** → **Open board notes as** to **The markdown editor**. A single board can override that setting with a property in its own note: `folia-view: board` or `folia-view: markdown`.

In a sidebar, a board note always opens as Markdown, because a board would have no room there. To see it as a board, click the note in the file explorer, and the board opens in the main area.

## Where Folia saves your board

The board reads and writes ordinary notes in your vault. Folia keeps no database, needs no account, has no sync service of its own and sends no usage reports. The connection for an AI assistant is off until you turn it on. It is a connection between Folia and an assistant on this computer, but the assistant may send what it reads to its online service; [Connect your AI assistant](ai-assistant.md) explains what it reaches.

When the board changes the text of a card, it touches only the section it changes, and `## History`. Properties are written through Obsidian, which may reorder them its own way. Edit a card in any editor, and the board updates.

[All guides](features.md)
