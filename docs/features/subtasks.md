# Subtasks

Split a card into smaller steps and tick them off as you go; the card's progress bar fills up as you do. A subtask is a checkbox on a card. When one step is big enough to need a card of its own, add a subcard instead. A subcard is a whole card for a smaller step, with its own details and comments. It appears underneath the card it belongs to.

Either kind can also appear separately in a column of its own while the card it belongs to stays where it is.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-subitems.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-subitems.light.png">
  <img alt="Plan the launch with its subcard nested under it, and its subtask Book the newsletter slot standing in In Progress with a reference back to it" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-subitems.dark.png">
</picture>
</p>

Above, the subcard "Draft the announcement" sits nested under "Plan the launch", and the subtask "Book the newsletter slot" stands in **In Progress**, marked ↳ Plan the launch.

## Add a subtask

1. Click the card to open its details.
2. Find **Subtasks & subcards**, and click the box that says **Add a todo…**. The app calls a subtask a "todo" in a few places; it is the same thing.
3. Type the step and press Enter.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-subtasks-section.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-subtasks-section.light.png">
  <img alt="The Subtasks and subcards part of a card's details: a ticked subtask, a subcard, a subtask with a column chosen beside it, and the Add a todo and Add a subcard boxes at the bottom" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-subtasks-section.dark.png" width="560">
</picture>
</p>

## Tick it off

Click the subtask's checkbox. Click it again to untick it. The progress bar on the card counts ticked subtasks and subcards together.

## Add a subcard

1. Open the card's details.
2. Under **Subtasks & subcards**, click the box that says **Add a subcard…**.
3. Type a title and press Enter.

Or right-click the card on the board and choose **Add subcard**, which opens the details at that box.

Folia makes a new card with that title, nested under the first one. Click its title in the list to open its own details.

## Give it a column of its own

1. Open the details of the card the subtask or subcard belongs to.
2. Under **Subtasks & subcards**, use the column list at the right of the row, which reads **With this card** until you choose a column.

It now shows in that column on its own, marked with ↳ and the name of the card it belongs to. That card still counts it in its progress bar. To bring it back, choose **With this card** in the same list.

Once it stands in a column, you can also drag it to another one. To move a subtask back from the board, right-click it and, under **Move to**, choose **With its card**, which does the same as **With this card**. The same menu has **Mark done**, **Remove todo** and **Open card**.

## Fold them away

A card with subcards nested under it, or with its next subtasks shown on it (see the settings below), has a **Subitems** button (subitems are its subtasks and subcards together). Click it to fold them away; it then reads how many subitems the card has and how many are done. Click it again to unfold them.

To fold or unfold every card in a column at once, click the column's ⋯ button and choose **Collapse all subitems** or **Expand all subitems**.

Two settings, under Settings → **Folia Kanban** → **Cards on the board**, change what you see:

- **Next todos shown** shows a card's next unticked subtasks on the card itself, up to five. It starts at 0, which shows none.
- **Subitems default state** chooses whether nested subitems start **Expanded** or **Collapsed**.

## Turn a subtask into a subcard

There is no button that turns a subtask into a subcard. You can do it by clicking, but the new subcard goes to the end of the list:

1. In the card's details, add a subcard with the same title, as in [Add a subcard](#add-a-subcard). If the old subtask was ticked, tick the new row's checkbox; if it had a column, choose that column again.
2. Click the × beside the old subtask. A window asks **Remove todo**; click **Remove**.

This next part is optional: if the place in the list does not matter, the steps above are enough. To keep its place in the list, this needs a small edit in the note's text. Make the subcard as in step 1, then right-click the card and choose **Open note**. Under `## Subtasks`, change the old line so that, after its checkbox, it holds nothing but a link to the new card, such as `- [ ] [[Draft the announcement]]`, and delete the line the subcard added at the end.

## Good to know

- **Ticking and Done.** Moving a subtask or subcard to the board's Done column ticks its checkbox. And ticking a plain subtask that stands in a column of its own moves it to Done, if the board has a Done column.
- **Its column is the same as the card's.** If you choose the column the card already stands in, the subtask stays nested under it.
- **Removing a subcard's row.** The × beside a subcard removes it from this list without asking. Its note stays. If no other card lists it as a subcard, it becomes an ordinary card on the board. Removing a plain subtask asks first, because the line is gone for good.
- **A link to nothing.** A subcard row whose card no longer exists shows as a name with no card behind it, and its column dropdown is greyed out.
- **Two cards that list each other.** If two cards each list the other as a subcard, and no third card lists either, both stay on the board as ordinary cards.
- **Deleting a card** does not delete its subcards.

## What it writes in your note

The subtasks are a checklist under `## Subtasks` in the card's note:

```md
## Subtasks
- [x] Pick the launch date
- [ ] [[Draft the announcement]]
- [ ] Book the newsletter slot [status:: doing]
```

- `- [x]` is a ticked subtask, `- [ ]` an unticked one.
- A line that holds nothing but a link to another card, such as `[[Draft the announcement]]`, makes that card a subcard. The subcard is a note of its own, in the card folder.
- `[status:: doing]` at the end of a line gives a plain subtask a column of its own; `doing` is the column's id, as listed under `columns` in the board note. A subcard gets its column from the `status` property in its own note instead.

[All guides](../features.md)
