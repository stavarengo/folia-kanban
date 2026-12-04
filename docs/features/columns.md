# Columns: names, colours and limits

Call the columns what you like, add or remove them, put them in any order, and change how each one looks and sorts its cards.

## Rename, add, move or delete a column

- **Rename.** Click the column's title, type the new name and press Enter. Escape keeps the old name.
- **Add.** Click **Add column** at the right end of the board, type a name in **Column name…** and press Enter, or click **Add**.
- **Move.** Drag the column by its title to a new place. Or click the ⋯ button at the top of the column and choose **Move left** or **Move right**.
- **Delete.** Click the ⋯ button at the top of the column and choose **Delete column**. A window asks you to confirm; click **Delete**. The cards in that column are not deleted: they move to the nearest column on its left that has no rule. If there is none on the left, they move to the nearest one on its right.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-column-menu.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-column-menu.light.png">
  <img alt="The menu of the In Progress column, opened from its ⋯ button: Edit column, Collapse all subitems, Expand all subitems, Move left, Move right and Delete column" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-column-menu.dark.png" width="360">
</picture>
</p>

## Colour, limit, order and more

Click the ⋯ button at the top of the column and choose **Edit column…**. Change what you want, then click **Save**, or **Cancel** to leave everything as it was.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-edit-column.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-edit-column.light.png">
  <img alt="The Edit column window for a Design column: title, purple colour, an empty WIP limit, the Filter rule tag:design, Group by None, Sort by Manual, opacity at 100 percent and Park aside off" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-edit-column.dark.png" width="560">
</picture>
</p>

- **Title**: the column's name.
- **Color**: one of eight colours that go with your Obsidian theme (blue, green, orange, purple, red, cyan, pink and yellow), or **No color**.
- **WIP limit**: how many cards the column should hold at most. When there are more, the column's card count shows it. Leave it empty for no limit.
- **Filter rule**: makes the column gather cards by a rule. See [Column rules](column-rules.md).
- **Group by**: **Due date** splits the column's cards under headings such as **Overdue**, **Today** and **No due date**. **None** shows them in one list.
- **Sort by**: **Manual** shows the order you set by dragging. **Priority** sorts by priority. **Due date** puts the most urgent group first, such as overdue cards, and keeps your own order within each group.
- **Opacity**: fades the column, from 100% down to 10%, so it draws less attention. Below 100%, a second slider, **Reveal on hover**, sets how strongly the column shows while you point at it.
- **Park aside**: moves the column off towards the right of the board, for work you want out of the way.

## Good to know

- **A WIP limit is a warning, not a lock.** A column over its limit still takes more cards; the move is yours to make.
- **Renaming keeps the cards.** A column's title is only its name. The cards stay in it when you rename it.
- **The last column stays.** You cannot delete a board's only column.
- **When a column cannot be deleted.** If a column still holds cards and every other column has a rule, there is nowhere for its cards to go, and the board says so instead of deleting it. Move the cards first, or add an ordinary column (one without a rule), then try **Delete column** again.
- **Sorted and grouped columns.** While a column is sorted by priority or due date, or grouped by due date, the order you see is not the order you set by hand. To see that order again, set **Sort by** to **Manual** and **Group by** to **None**.

## What it writes in your note

Folia writes this list for you, in the board note, in order. On a new board, a column is just its id, the name cards use for it. Once you rename or change a column, Folia may write every column out with its id and title, and a column you have changed in **Edit column** also gets its settings:

```yaml
columns:
  - id: todo
    title: Todo
  - id: doing
    title: In Progress
    color: blue
    limit: 3
  - id: later
    title: Later
    opacity: 0.5
    hoverOpacity: 0.8
    parked: true
  - id: done
    title: Done
```

The id (`doing`) is what each card's `status` names, so renaming a column changes only its `title` and the cards stay put. [Reference](../reference.md#board-and-card-properties) lists every setting a column can carry.

[All guides](../features.md)
