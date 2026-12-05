# Priority, due dates and tags

Mark which cards matter most, when each one is due, and what kind of work it is. All three are optional: use the ones that help you and ignore the rest.

## Priority

1. Click the card to open its details.
2. Click **Priority** and start typing. As you type, the board suggests the words it already uses. Pick one, or finish a word of your own.
3. Press Enter, or click elsewhere.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-fields.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-fields.light.png">
  <img alt="The top of a card's details: Title, Status, Priority, Due, and Assignee set to sam, with the Assign to me button beside it" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-fields.dark.png" width="560">
</picture>
</p>

To change it without opening the card, right-click the card and, under **Priority**, choose a priority, or **No priority** to take it off. To take it off from the details, empty the **Priority** field and press Enter, or click elsewhere.

A priority can be any word you like: A, B and C, or high and low, or words of your own such as "blocker" and "whenever". When you type a new word, the board remembers it and suggests it from then on. See [an example board with its own priority words](../../examples/custom-scale/).

Some words have a built-in order and colour: A to D, P0 to P4, and words such as urgent, high, medium, low and lowest. Words of your own follow their order in the board's list of priorities, the first one strongest, and a column sorted by priority follows that order. Changing that order needs a small edit in the board note: open it as Markdown (see [See the note behind the board](../markdown.md#see-the-note-behind-the-board)) and move your words around in its `priorities` list. A word with a fixed rank keeps it wherever it sits in the list.

## Due date

1. Open the card's details.
2. In **Due**, type the date and press Enter or click elsewhere to save it. You can also click the calendar icon and pick a day.

The date is saved as soon as you pick it. To take it off, clear the date in the same field.

On the board, a date close by reads as **Today**, **Tomorrow** or **in 3d** (in three days), a date that has passed as **Yesterday** or **2d ago** (two days ago), and a date further off as month and day, such as **12-18**. On a finished card the full date shows, such as **2026-12-22**. An unfinished card that is overdue or due within the next three days is tinted, so it stands out.

Above the board, **Overdue** shows the unfinished cards whose date has passed, and **Due soon** those due within three days, overdue ones included; see [Search and filter the board](search-and-filter.md#one-click-filters).

## Tags

A tag is a label, such as *design*, that sorts cards by topic. Folia has no tag picker of its own. Tags are Obsidian's, and you add them in the card's note, still by clicking:

1. Right-click the card and choose **Open note**. The note opens in Obsidian.
2. Find **Properties** at the top of the note. If it has no **tags** row yet, open the note's ⋯ menu (**More options**, at the top right of the note), choose **Add file property**, and name it **tags**.
3. Click the **tags** row, type a tag and press Enter. Add as many as you like.
4. Go back to the board. The card now shows its tags.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-tags-properties.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-tags-properties.light.png">
  <img alt="The Properties area at the top of a card's note in Obsidian, with a tags row holding the card's tags" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-tags-properties.dark.png" width="560">
</picture>
</p>

Tags written in the note's text, such as `#design`, count too. So does a card's **area**, a property some boards give their cards: searches and column rules treat it as a tag.

To find the cards with a tag, search for `tag:design`; to gather them in a column, see [Column rules](column-rules.md). A card added straight into a column with the rule `tag:design` gets the tag by itself.

## What it writes in your note

```yaml
---
priority: A
due: 2026-12-18
tags:
  - design
  - launch
---
```

A due date is written year-month-day. A new priority word is also added to the board note's list:

```yaml
priorities:
  - A
  - B
  - C
```

[All guides](../features.md)
