# Make your first board

This guide takes you from installing Folia Kanban to a board with your first card on it. You never have to edit a note.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-how-it-works.dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-how-it-works.light.webp">
  <img alt="With Folia Kanban already installed, the folder Website relaunch is right-clicked in the list of notes and folders and New Folia board is chosen. The board opens with three columns, Todo, Doing and Done. In Todo, Add a card is clicked, Plan the launch is typed and Enter adds the card. A second card, Write the homepage copy, is added, and Plan the launch is dragged into Doing." src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-how-it-works.dark.webp">
</picture>
</p>

## Install Folia Kanban

Folia Kanban needs Obsidian 1.11.4 or newer, on a computer. Settings → **General** shows your version. It does not run on phones or tablets.

1. In Obsidian, open Settings → **Community plugins**. If Obsidian says community plugins are turned off, click the button that turns them on.
2. Click **Browse**, type **Folia Kanban**, pick it from the list and click **Install**.
3. Click **Enable**. You can also switch it on later, under Settings → **Community plugins** → **Installed plugins**.

To install it by hand instead, by downloading its files, see [Install in the README](../README.md#install).

## Create the board

1. In the list of notes and folders on the left (Obsidian's file explorer), right-click the folder that should hold your board, such as **Projects**. Any folder will do. To make a new one first, right-click where it should go and choose **New folder**.
2. Choose **New Folia board**.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-new-board-menu.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-new-board-menu.light.png">
  <img alt="The menu that opens when you right-click a folder named Projects in the file explorer, with New Folia board highlighted" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-new-board-menu.dark.png" width="360">
</picture>
</p>

The board opens straight away, with three empty columns: **Todo**, **Doing** and **Done**. In the folder you right-clicked you now have a note called **Board**, which is the board, and a folder called **Cards** beside it, which will hold your cards. If those names are taken, Folia picks **Board 1** and **Cards 1**, and so on.

Folia does not ask for a name. To give the board a name of your own, rename the **Board** note the usual Obsidian way, for example by right-clicking it in the file explorer and choosing **Rename...**.

There are two other ways to make a board:

- **From the command palette.** Open the command palette (Ctrl+P, or Cmd+P on a Mac), type **Folia Kanban: Create board** and press Enter. The new board goes where Obsidian puts new notes, following its own setting for that.
- **From a note you already have.** Right-click the note in the file explorer, its tab, or anywhere in its text, and choose **Convert to Folia board**. Or open the note and run **Folia Kanban: Convert this note into a board** from the command palette. The note keeps its name and its text, so to choose the board's name this way, name the note first.

If you would rather not see these choices in the menus or the command palette, each place has its own switch under Settings → **Folia Kanban** → **Boards and board notes**.

## Add your first card

1. At the bottom of the **Todo** column, click **Add a card**.
2. Type what needs doing in the box that says **What needs doing?**
3. Press Enter, or click **Add card**. **Cancel** throws the draft away.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-new-board.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-new-board.light.png">
  <img alt="A new board with the empty columns Todo, Doing and Done, and the box for a new card open in Todo with Plan the launch typed in it" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-new-board.dark.png">
</picture>
</p>

The card appears in the column. Each card is a note of its own, in the **Cards** folder.

To have Folia open the new card's details as soon as you add it, or to fill in the details before the card is made, change Settings → **Folia Kanban** → **Adding cards** → **Add-card flow**.

## Open, rename or delete a card

**Open it.** Click the card. Its details open in a window over the board, with everything about the card in one place: its **Title**, **Status** (its column), **Priority**, **Due** date and **Assignee**, plus its description, subtasks, card dependencies, comments and history. Other properties with a text, number or checkbox value can show there too. If the note changes while the window is open, the window shows the change.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-detail.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-detail.light.png">
  <img alt="The Plan the launch card open in a window, with its fields, description, subtasks and subcards, the Blocks and Blocked by sections, comments and history" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-detail.dark.png" width="560">
</picture>
</p>

**Rename it.** Right-click the card and choose **Rename**, type the new title and press Enter. Escape keeps the old one. You can also change the **Title** in the card's details.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-menu.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-menu.light.png">
  <img alt="The menu that opens when you right-click a card on the board, with choices such as Open details, Rename, Open note, Priority, Move up, Move down, Add subcard and Delete card" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-menu.dark.png" width="360">
</picture>
</p>

**Delete it.** Right-click the card and choose **Delete card**. Obsidian then does what it does when you delete any note: depending on its settings under Settings → **Files and links**, it may ask you first, and it either moves the note to the trash or deletes it for good. Deleting a card does not delete its subcards; they keep their notes.

Right-click a card to see everything you can do with it. When you point at a card, small buttons appear beside its left edge to open its note, delete it, and mark it done. The checkmark button names the card, such as 'Mark "Plan the launch" done', and moves the card to the Done column. It shows only while the card is not finished and the board has a Done column. The same three buttons sit at the top of the card's details.

## Move it along

Drag the card from **Todo** to **Doing**, and drop it. Its note now records the move. [Move cards by mouse or keyboard](features/move-cards.md) shows every way to move a card, including from the keyboard.

## Change the columns

Click a column's title to rename it, type the new name and press Enter. To add a column, click **Add column** at the right end of the board, type its name and press Enter. [Columns: names, colours and limits](features/columns.md) shows the rest: reordering, colours, limits and deleting.

## Open your board again

Click the board's note in the file explorer, and it opens as the board. Two other ways find it for you:

- the **Open Folia Kanban board** button in Obsidian's left ribbon, the strip of icons down the left side of the window;
- the command **Folia Kanban: Open board**, from the command palette.

Both open the board you are on, or your only board if you have just one. With several, they show a list that says **Choose a Folia Kanban board to open**. When you click the ribbon button or pick from its list, hold the keys Obsidian normally uses to open a link in a new tab, a split or a new window, and the board opens there.

## Where to go next

- [Card dependencies](features/card-dependencies.md): mark which cards wait on which.
- [Assignees](features/assignees.md): put a person's name on a card.
- [Subtasks](features/subtasks.md): split a card into smaller steps.
- [Column rules](features/column-rules.md): a column that gathers cards by tag (a label on a card), priority, person and more.
- [Card comments](features/card-comments.md): discuss the work on the card.

The full list is in [Using Folia Kanban](features.md).

## What it writes in your note

You never need this section to use the board. If you are curious, this is what Folia wrote for you. **New Folia board** writes this at the top of the **Board** note, followed by a heading with the name the note got when it was made, such as `# Board`:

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

`folia-board: true` makes the note a board, `card-folder` names the folder that holds its cards, and `columns` lists the columns. Every Markdown note in that folder or its subfolders counts as a card, except the note of any board and notes named `_context.md`. Converting a note adds the same three properties, but leaves alone a card folder or columns the note already names.

You can also make a board by hand. Open a note, choose **Add file property** from the note's ⋯ menu, and name the property **folia-board**. If it shows as a text field, click the icon beside its name, point at **Property type**, and choose **Checkbox**. Then tick it. A board made this way has no **Cards** folder of its own; it looks for its cards in a folder named `Tasks`, at the top of your vault first and then beside the note, and starts with seven columns: Todo, Next, Doing, Waiting, Parked, Later and Done.

[Your board is just Markdown](markdown.md) explains every part of a board note and a card note.

[All guides](features.md)
