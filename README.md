# Folia Kanban

**Kanban from plain Markdown.**

[![Version](https://img.shields.io/github/manifest-json/v/stavarengo/folia-kanban?label=version&color=555)](https://github.com/stavarengo/folia-kanban/releases) [![Obsidian](https://img.shields.io/github/manifest-json/minAppVersion/stavarengo/folia-kanban?label=obsidian&color=555)](https://obsidian.md) [![License: AGPL-3.0](https://img.shields.io/github/license/stavarengo/folia-kanban?color=555)](https://github.com/stavarengo/folia-kanban/blob/main/LICENSE)

A kanban board for [Obsidian](https://obsidian.md) where every card is a note in your vault. Link cards that depend on each other, assign people, split work into subtasks and, if you want, let a compatible AI assistant help with your cards.

**<a href="#install">Install</a>** · <a href="#let-your-ai-assistant-work-on-your-boards-optional)">Your AI assistant</a> · <a href="#how-does-it-work">How does it work?</a>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/hero.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/hero.light.png">
  <img alt="A Folia Kanban board in Obsidian with columns of cards: Todo, In Progress and In Review" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/hero.dark.png">
</picture>
</p>

## Your board, your way of working

Folia Kanban gives you a board and leaves the way you work to you. Call the columns what you like, add more or remove them, and change them whenever you want. A card needs only a title: priority, due date, assignee and the rest are there when you want them, and a priority can be any word you like. When a column has more cards than the limit you gave it, or a card is waiting for another one, the board shows it. You can still move the card.

<a name="let-your-ai-assistant-work-on-your-boards-optional)"></a>

## Let your AI assistant work on your boards (optional)

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-agent-door.dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-agent-door.light.svg">
  <img alt="Through a door you can open or close, your assistant can work on your boards and their cards. It cannot open your other notes through Folia. Obsidian can update links in those notes when a card file is renamed." src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-agent-door.dark.svg" width="560">
</picture>
</p>

**Optional and off by default.** Switch it on, and a compatible AI assistant on this computer can work on your Folia boards with you: read the cards, add and move them, and leave comments. Your assistant cannot open or read other notes through Folia. If it renames a card file, Obsidian can update links to that card in other notes when automatic link updates are on.

| Through Folia, your assistant can | Folia gives it no way to |
| --- | --- |
| Read your boards and their cards | Browse your other notes |
| Add, edit and move cards | Open attached files, such as pictures |
| Comment and tick subtasks | Delete a note |
| Work on every board in this vault | Get in while it is switched off |

The connection is between Folia and your assistant, on this computer. Folia itself sends nothing to an AI service, but your assistant may send what it reads to its online service, and any access you gave it elsewhere, such as to your files, still applies.

To turn it on, open Settings → **Folia Kanban** and switch on **Enable AI assistant access**. Switch it off and the connection closes. [What to know before you switch it on, and how to connect your assistant](https://github.com/stavarengo/folia-kanban/blob/main/docs/ai-assistant.md)

**Experimental:** a separate switch, off by default, lets a column start a program you choose on this computer, by default the Claude Code assistant, when a card is moved into it. That program can use the same files you can, and Folia hands it your access key without you doing anything. It works on Mac and Linux, and needs the connection above switched on. [Agents in columns](https://github.com/stavarengo/folia-kanban/blob/main/docs/agents-in-columns.md)

## Features

### Card dependencies

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-dependencies.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-dependencies.light.png">
  <img align="left" width="46%" alt="Two cards on the board: one marked Blocked, and the card holding it up marked Blocks 1" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-dependencies.dark.png">
</picture>

Open the card that has to finish first and, under **Blocks**, add the cards that are waiting for it. Those cards then show it under **Blocked by**. While the work is unfinished, the board marks both cards, and the **Blocked** filter shows every card that is waiting. [How to link cards](https://github.com/stavarengo/folia-kanban/blob/main/docs/features/card-dependencies.md)

<br clear="left">

### Assignees

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-assignees.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-assignees.light.png">
  <img align="left" width="46%" alt="Cards on the board showing the names of the people assigned to them" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-assignees.dark.png">
</picture>

Put a person's name on a card and it shows on the card. Names are plain text, so there are no accounts to set up. Set your own name once in Settings, and **Assign to me** takes one click while the **Mine** filter shows only your cards. [How to assign cards](https://github.com/stavarengo/folia-kanban/blob/main/docs/features/assignees.md)

<br clear="left">

### Subtasks

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-subtasks.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-subtasks.light.png">
  <img align="left" width="46%" alt="A card with a progress bar for its subtasks and a subcard nested under it" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-subtasks.dark.png">
</picture>

Split a card into subtasks and tick them off as you go; the card's progress bar fills up. When a piece of the work needs a card of its own, add a subcard instead: a whole card for a smaller step, shown under the card it belongs to. A subcard can also move to a column of its own, and still counts in that card's progress bar. [How subtasks and subcards work](https://github.com/stavarengo/folia-kanban/blob/main/docs/features/subtasks.md)

<br clear="left">

### Column rules

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-column-rules.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-column-rules.light.png">
  <img align="left" width="46%" alt="A column with a rule beside the board's other columns, showing the cards that match its rule" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-column-rules.dark.png">
</picture>

Give a column a rule, such as `tag:design`, and it gathers every card labelled with the tag *design* from across the board. A card in an ordinary column also stays where it is. You type the rule into the column's **Filter rule** field, with nothing to set up in the note. [How column rules work](https://github.com/stavarengo/folia-kanban/blob/main/docs/features/column-rules.md)

<br clear="left">

### Card comments

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-comments.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-comments.light.png">
  <img align="left" width="46%" alt="Cards on the board with comment badges, one marked with a dot for unread comments" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-comments.dark.png">
</picture>

Discuss the work right on the card. Set your name once, and a dot on the speech bubble that counts a card's comments tells you it has comments from others that you have not read yet; the **Unread** filter gathers every such card. [How card comments work](https://github.com/stavarengo/folia-kanban/blob/main/docs/features/card-comments.md)

<br clear="left">

## Also on the board

<table>
<tr>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-move-homepage.dark.png"><source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-move-homepage.light.png"><img alt="The card Redesign the homepage being dragged from In Progress into In Review" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-move-homepage.dark.png" width="100%"></picture></td>
<td><b>Move cards by mouse or keyboard.</b> Drag a card to another column or to a new place in its own. To make the same moves with the keyboard, press Space to pick up the card, use the arrow keys to move it, then press Space again to drop it. <a href="https://github.com/stavarengo/folia-kanban/blob/main/docs/features/move-cards.md">Moving cards, in full</a></td>
</tr>
<tr>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-search.dark.png"><source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-search.light.png"><img alt="The search box with the word page typed, and the board narrowed to the two cards that match" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-search.dark.png" width="100%"></picture></td>
<td><b>Search and filter the board.</b> Click the search box above the board, or press <kbd>/</kbd>, and type to find cards by title, tag, priority or assignee, or narrow the board with one click on <b>Mine</b>, <b>Overdue</b>, <b>Due soon</b>, <b>Blocked</b> or <b>Unread</b>. <a href="https://github.com/stavarengo/folia-kanban/blob/main/docs/features/search-and-filter.md">Search and filters, in full</a></td>
</tr>
</table>

## Your board is just Markdown

Each card is an ordinary note in your vault, so there is no database and nothing to export. What you change on a card, such as its column or due date, is saved in its note, and when you edit the note, the board shows the change. Both views below show the same card, "Plan the launch".

<table>
<thead><tr><th>Opened as a note</th><th>On the board</th></tr></thead>
<tbody><tr>
<td width="55%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-note.dark.png"><source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-note.light.png"><img alt="The card Plan the launch opened as a note in Obsidian, with its properties, such as priority and due date, at the top, its description, its subtasks and a comment" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/readme-note.dark.png" width="560"></picture></td>
<td valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/markdown-card.dark.png"><source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/markdown-card.light.png"><img alt="The Plan the launch card on the board, with its priority, assignee, progress bar and the nested subcard Draft the announcement" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/readme.preview-base/images/markdown-card.dark.png" width="320"></picture></td>
</tr></tbody>
</table>

[What each part of the note does](https://github.com/stavarengo/folia-kanban/blob/main/docs/markdown.md)

## How does it work?

1. Install Folia Kanban from Obsidian's community plugins and click **Enable**.
2. In the list of notes and folders on the left, right-click the folder that should hold your board and choose **New Folia board**.
3. The board opens with three columns, Todo, Doing and Done. Click **Add a card** at the bottom of Todo, type a title and press Enter: that is your first card. When you start on it, drag it to Doing.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-how-it-works.dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-how-it-works.light.webp">
  <img alt="With Folia Kanban already installed, the folder Website relaunch is right-clicked in the list of notes and folders and New Folia board is chosen. The board opens with three columns, Todo, Doing and Done. In Todo, Add a card is clicked, Plan the launch is typed and Enter adds the card. A second card, Write the homepage copy, is added, and Plan the launch is dragged into Doing." src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-how-it-works.dark.webp">
</picture>
</p>

[Make your first board, step by step](https://github.com/stavarengo/folia-kanban/blob/main/docs/first-board.md)

## Install

**Requirements:** Obsidian 1.11.4 or newer (Settings → **General** shows your version), on a computer. Phones and tablets are not supported; [the decision record](https://github.com/stavarengo/folia-kanban/blob/main/docs/decisions.md#mobile-is-not-supported-and-the-manifest-now-says-so) says why.

1. Open Settings → **Community plugins**. If Obsidian says community plugins are turned off, click the button that turns them on.
2. Click **Browse**, search for "Folia Kanban" and click **Install**.
3. Click **Enable**.

<details><summary>Install manually from a release</summary>Download <code>main.js</code>, <code>manifest.json</code> and <code>styles.css</code> from the <a href="https://github.com/stavarengo/folia-kanban/releases">Releases page</a> into <code>&lt;your vault&gt;/.obsidian/plugins/folia-kanban/</code>, then enable the plugin under Settings → <strong>Community plugins</strong>. To build it yourself, see <a href="https://github.com/stavarengo/folia-kanban/blob/main/CONTRIBUTING.md">the contributing guide</a>.</details>

## Learn more

- [Guides](https://github.com/stavarengo/folia-kanban/blob/main/docs/features.md): how to use the board, feature by feature, with pictures.
- [Make your first board](https://github.com/stavarengo/folia-kanban/blob/main/docs/first-board.md): install the plugin, make a board and add your first card.
- [Connect your AI assistant](https://github.com/stavarengo/folia-kanban/blob/main/docs/ai-assistant.md): what it can and cannot do, and how to turn it on.
- [Reference](https://github.com/stavarengo/folia-kanban/blob/main/docs/reference.md): keyboard and mouse actions, board and card properties, and Folia's settings and commands.
- [Example boards](https://github.com/stavarengo/folia-kanban/tree/main/examples): a vault of boards to explore. Open the folder as a vault and start with [its README](https://github.com/stavarengo/folia-kanban/blob/main/examples/README.md).
- [Your own priority scale](https://github.com/stavarengo/folia-kanban/tree/main/examples/custom-scale): priorities in your own words, ranked by the order you list them.
- [Title modes](https://github.com/stavarengo/folia-kanban/tree/main/examples/title-modes): titles from file names and from headings, side by side.
- [Agents in columns](https://github.com/stavarengo/folia-kanban/blob/main/docs/agents-in-columns.md) (experimental): a column that starts a program when a card is moved into it.
- [Agent access, technical reference](https://github.com/stavarengo/folia-kanban/blob/main/docs/mcp.md): connecting an assistant by hand, and the full detail of what the connection allows.
- [Decisions](https://github.com/stavarengo/folia-kanban/blob/main/docs/decisions.md): what was deliberately left out, and why.
- [Changelog](https://github.com/stavarengo/folia-kanban/blob/main/CHANGELOG.md): what changed in each release.
- [Contributing](https://github.com/stavarengo/folia-kanban/blob/main/CONTRIBUTING.md): building, testing and releasing.

## Support and feedback

If the plugin is useful to you, star it on [GitHub](https://github.com/stavarengo/folia-kanban). Bugs and ideas go to [GitHub Issues](https://github.com/stavarengo/folia-kanban/issues).

[AGPL-3.0](https://github.com/stavarengo/folia-kanban/blob/main/LICENSE) © Rafael Stavarengo
