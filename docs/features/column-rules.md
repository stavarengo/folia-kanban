# Column rules

Give a column a rule, such as "every card tagged *design*", and the column fills itself: it gathers every card that matches the rule, from anywhere on the board. A tag is a label on a card; [Tags](priority-and-due-dates.md#tags) shows how to add one. A card in an ordinary column also stays where it is, so nothing moves. It is a way to keep one kind of work in view, such as everything for one person, everything urgent, or everything waiting on something else.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-lanes.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-lanes.light.png">
  <img alt="A Design column that gathers the cards tagged design, next to In Progress, with Redesign the homepage shown in both" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-lanes.dark.png">
</picture>
</p>

Above, the **Design** column shows "Choose the new logo" and "Redesign the homepage". "Redesign the homepage" also stays in **In Progress**.

## Give a column a rule

If you want a new column for the rule, click **Add column** at the right end of the board first. Otherwise the rule replaces what the column shows now.

1. Click the ⋯ button at the top of the column, and choose **Edit column…**.

   <p>
   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-column-menu.dark.png">
     <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-column-menu.light.png">
     <img alt="The menu of the In Progress column, opened from its ⋯ button: Edit column, Collapse all subitems, Expand all subitems, Move left, Move right and Delete column" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-column-menu.dark.png" width="360">
   </picture>
   </p>

2. In the **Edit column** window, click **Filter rule** and type the rule, for example `tag:design`.
3. Click **Save**.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-edit-column.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-edit-column.light.png">
  <img alt="The Edit column window for a Design column: title, purple colour, an empty WIP limit, the Filter rule tag:design, Group by None, Sort by Manual, opacity at 100 percent and Park aside off" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-edit-column.dark.png" width="560">
</picture>
</p>

The column now shows every card tagged *design*.

## Rules you can write

A rule uses the same words as the search box. Some examples:

| Rule | The column gathers |
| --- | --- |
| `tag:design` | every card tagged *design* |
| `priority:A` | every card with priority A |
| `assignee:me` | your own cards (needs [your name](assignees.md#set-your-name-first)) |
| `due:soon` | every unfinished card that is overdue, due today or due in the next three days |
| `is:blocked` | every card waiting on another card |
| `tag:design priority:A` | every card tagged *design* that also has priority A |

A card must meet every condition in the rule. [Search words](search-and-filter.md#search-words) lists them all.

## Add a card straight into it

Click **Add a card** at the bottom of a column with a rule, and the new card is given what the rule asks for: in a `tag:design` column, the new card is tagged *design*.

Some rules ask for something a new card cannot have yet, such as `is:blocked` or `due:soon`. Such a column has no **Add a card** button; in its place it reads, for example, "Cards matching is:blocked appear here".

## Remove the rule

Open **Edit column…** again, empty the **Filter rule** box and click **Save**. The column goes back to being an ordinary column.

## Good to know

- **A card can show in several places.** A card in an ordinary column shows there and in each column whose rule it matches. If its own column has a rule, it shows only where a rule matches.
- **Subcards come along.** A card shown by a rule brings the subcards nested under it, whether they match or not. A column with a rule never picks out a nested subcard on its own: the subcard has to be shown separately, in a column of its own, first (see [Subtasks](subtasks.md#give-it-a-column-of-its-own)), or the card it belongs to has to match.
- **Dropping a card in.** When you drag a card into a column with a rule, let go on an empty part of the column, not on one of the cards it shows. There, the board takes in a card that matches the rule, and refuses one that does not with a message that says why. To bring a card into the column, give it what the rule asks for, such as the tag (see [Tags](priority-and-due-dates.md#tags)) or the priority it lacks.
- **Rules about you.** A **Mine** rule (`assignee:me`) shows the cards assigned to the name in **Your name**. An **Unread** rule (`unread:comments`) shows the cards with comments you have not read, as marked in Folia's settings. If people share or sync those settings, they share the same name and read marks.
- **When no rule matches.** If a card's own column has a rule it does not match, and no other rule matches it either, the first column without a rule shows it. If every column has a rule, the card does not show on the board. A card whose note names no column at all does the same when the board's first column has a rule.

## What it writes in your note

The rule is written on the column, in the board note:

```yaml
columns:
  - todo
  - id: design
    title: Design
    filter: "tag:design"
  - doing
  - done
```

[All guides](../features.md)
