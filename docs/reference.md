# Reference

The keyboard and mouse actions, board and card properties, and every setting and command of Folia Kanban. [The guides](features.md) show how to use each feature.

## Keyboard and mouse

| Action | How |
| --- | --- |
| Search | Press `/` in a board |
| Move a card | Drag it. Or focus it, press Space, move it with the arrow keys and press Space again; Escape cancels. The arrow keys can stop on a subcard shown under another card, where dropping does nothing; [Move cards](features/move-cards.md#move-it-with-the-keyboard) has the other keyboard routes |
| Open a card | Click it, or press Enter on a focused card |
| Open the card menu | Right-click a card or press Menu or Shift+F10 on a focused card. **Open details**, **Rename**, **Mark done** (unfinished card and a Done column), **Assign to me** or **Unassign me** (with **Your name** set), **Open note**, **Priority**, **Move up**, **Move down**, **Copy path**, **Copy path relative to vault**, **Copy path relative to board folder**, **Copy base name**, **Add subcard**, **Delete card** |
| Act on a subtask shown on a card | Right-click it for **Mark done**, **Remove todo**, **Move to** a column or **With its card**, and **Open card** |
| Open the column menu | The column's ⋯ button: **Edit column…**, **Collapse all subitems**, **Expand all subitems**, **Move left**, **Move right** and **Delete column** |
| Rename or reorder a column | Click its title to rename it, or drag the title to move it |
| Pan sideways | Shift+drag anywhere, or drag with the middle button. Settings → **Horizontal drag** can make a plain drag on empty space pan instead |
| Send a comment | Enter in the comment box |
| Swap the tab between board and Markdown | The button in the tab header (from a sidebar, the board shows in another tab) |

## Board and card properties

In the board note:

| Key | What it does |
| --- | --- |
| `folia-board` | `true` makes the note a board |
| `card-folder` | The folder that holds the cards. `./Cards` is relative to the board note; a bare name is looked up from the vault root first. Default `Tasks` |
| `card-title` | Where card titles come from: `filename` (the default) or `heading`. Compare both in [`examples/title-modes/`](../examples/title-modes/) |
| `folia-view` | `board` or `markdown`: how this note opens, overriding the setting |
| `priorities` | The board's priority words, strongest first |
| `relations` | Relationship types beyond `blocks` |
| `columns` | The columns, each a plain id or an entry with the fields below |
| `agent` | Defaults for the board's agent columns |

In a column entry:

| Key | What it does |
| --- | --- |
| `id` | The id a card's `status` names |
| `title` | The name shown on the board |
| `color` | `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple` or `pink`, the column dialog's palette, or any CSS colour, such as `"#9aa0a6"` |
| `limit` | The soft WIP limit |
| `filter` | A search rule; the column then gathers every card that matches it |
| `group` | `none` or `due` |
| `sort` | `manual`, `priority` or `due` |
| `opacity` | How strongly the column is drawn, from 0 to 1 |
| `hoverOpacity` | How strongly a faded column is drawn while the pointer is over it, from 0 to 1. Default 1 |
| `parked` | `true` parks the column aside |
| `agent` | A mapping, such as `{}` or `{ model: sonnet }`, that makes the column an agent column. A column with a rule ignores it |

In a card note:

| Key | What it does |
| --- | --- |
| `status` | The id of the card's column |
| `order` | The card's place in the column, which can be fractional |
| `priority` | Any word; the board suggests the ones it already uses |
| `due` | A date, `YYYY-MM-DD` |
| `assignee` | One name or a list |
| `tags` | Obsidian tags, found with `tag:` |
| `area` | One value, found with `area:` and `tag:` |
| `title` | A title that wins over the file name or heading |
| `blocks` | The cards this one holds up |

Folia marks a new card with `type: task` and writes its creation date in `created`. Cards can also name a `context`, list card dependencies under `blocked-by`, and use `agent` and `agent-run` for [agents in columns](agents-in-columns.md). Any other property you give a card stays in its note.

Every Markdown note in the card folder and its subfolders is a card, except board notes, this board's or another's, and `_context.md` files. Each folder directly inside the card folder is a context, and an optional `_context.md` in it sets its `context-name`, a `color` for its cards and the `label` on its chip.

## Settings

Settings, under Settings → **Folia Kanban**, with defaults in brackets:

- Boards and board notes
  - **Open board notes as**: whether a board note opens as the board or in the Markdown editor (The board).
  - **Horizontal drag**: how to pan the board sideways (Shift + click and drag).
  - **Board setup in the command palette**: offer **Create board** and **Convert this note into a board** (on).
  - **Board setup in the file menu**: offer **New Folia board** on folders and **Convert to Folia board** on notes (on).
  - **Board setup in the editor menu**: offer **Convert to Folia board** in the editor's right-click menu (on).
- Cards on the board
  - **Next todos shown**: how many of a card's next undone todos its tile previews, 0 to 5 (0).
  - **Subitems default state**: whether nested subitems start expanded or collapsed (Expanded).
- Adding cards
  - **Add-card flow**: Inline, Inline, then open details, or Open details to create (Inline).
- Comments and history
  - **Your name**: signs your comments and is who "me" means (empty).
  - **What history records**: Moves only, Structural changes or Everything (Everything).
- Agent access (MCP)
  - **Enable agent access** (off), **Server port** (27125), **Bind address** (127.0.0.1), **Agent token** and **Replace the token**.
- Agents in columns, shown only while the Experimental switch is on
  - **Command**, **Prompt** and **Wait before starting** (10 seconds, 0 to 60).
- Experimental
  - **Agents in columns** (off).
- About
  - The version you are running.

## Commands

| Command | Offered |
| --- | --- |
| **Open board** | Always |
| **Create board** | Unless its settings switch is off |
| **Convert this note into a board** | With a non-board note open, unless that switch is off |
| **Remove headings that repeat the card title** | With a board note in the active tab, as a board or as Markdown |
