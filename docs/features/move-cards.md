# Move cards by mouse or keyboard

Move a card to another column as the work goes along, or to a new place in its own column to change the order. You can drag it with the mouse or move it with the keyboard.

## Drag a card

Press on a card, drag it to another column, or between two cards in the same column, and let go.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-drag.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-drag.light.png">
  <img alt="The card Set up redirects lifted from Todo and held over In Progress, about to be dropped" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-drag.dark.png">
</picture>
</p>

Above, "Set up redirects" is on its way from **Todo** to **In Progress**.

## Move it with the keyboard

Press Tab until the card is selected. Then:

- **To another column.** Press Enter to open the card's details, press Tab until **Status** is selected, and choose the column with the arrow keys. The card moves at once.
- **Up or down in its column.** Press the Menu key, which opens the same menu as a right-click, and choose **Move up** or **Move down**. If your keyboard has no Menu key, press Shift+F10.
- **By picking it up.** Press Space to pick the card up, move it with the arrow keys, and press Space again to put it down. Escape puts it back where it was. The arrow keys jump to the nearest card on screen, and they can stop on a subcard shown under another card, where putting the card down does nothing. If that happens, press Escape, hide those subcards with the small arrow beside **Subitems** on their card, and try again.

## Other ways

- **From the card's details.** Open the card and choose a column under **Status**.
- **One place up or down.** Right-click the card and choose **Move up** or **Move down**.
- **Straight to Done.** Point at the card and click its checkmark; on "Plan the launch", its label reads 'Mark "Plan the launch" done'. You can also right-click the card and choose **Mark done**. Either moves the card to the Done column. Both show only while the card is not finished and the board has a Done column.

## Good to know

- **Subcards nested under a card** cannot be dragged on their own. To move one, open the card it belongs to and choose a column beside it under **Subtasks & subcards**; see [Subtasks](subtasks.md#give-it-a-column-of-its-own).
- **Columns with a rule.** To drop a card into a column with a rule, let go on an empty part of the column, not on one of the cards it shows. There, the board takes in a card that matches the rule, and refuses one that does not with a message that says why. See [Column rules](column-rules.md#good-to-know).
- **Sorted columns.** If the column sorts or groups cards for you, it may keep showing them in that order after you drag one. See [Columns](columns.md#colour-limit-order-and-more) to switch back to your own order.
- **A dependency never stops a move.** You can move a card marked **Blocked** to an ordinary column, or to a column whose rule it matches.

## What it writes in your note

Dragging a card to another column changes two properties in its note, and records the move in its history:

```md
---
status: doing
order: 3
---

## History
- _2026-12-04 10:15:_ Moved from Todo to Doing
```

`status` is the card's column and `order` its place in that column. Choosing a column under **Status** in the card's details changes `status` and keeps `order`. That change gets a history line only when Settings → **Folia Kanban** → **Comments and history** → **What history records** is set to **Structural changes** or **Everything**.

A subtask that stands in a column of its own has no note. Moving it rewrites its line in the note of the card it belongs to, and the history line goes there.

[All guides](../features.md)
