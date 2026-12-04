# Search and filter the board

Find a card by typing part of its name, or narrow the board to the cards you care about right now with one click.

## Search

Click the box at the top of the board that says **Search cards…  (press /)**, or press <kbd>/</kbd> while the board is open, and start typing. The board shows only the matching cards as you type, and says how many match, such as "3 of 12".

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-search.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-search.light.png">
  <img alt="The board's search box, selected and still empty, with a list of search words below it, among them area, status, priority, tag and due" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-search.dark.png">
</picture>
</p>

A search looks at each card's title and file name, its priority, its tags and the people assigned to it. It does not look inside descriptions or comments, or in your other notes.

Type several words, and a card has to match all of them. Put words in double quotes to keep them together, such as `"new logo"`.

## One-click filters

Next to the search box are four buttons, plus **Mine** once you have set your name. Click one to turn it on, and again to turn it off:

- **Mine**: the cards assigned to you. It appears once you have [set your name](assignees.md#set-your-name-first).
- **Overdue**: the unfinished cards whose due date has passed.
- **Due soon**: the unfinished cards that are overdue, due today, or due in the next three days.
- **Blocked**: the cards waiting on another card. See [Card dependencies](card-dependencies.md).
- **Unread**: the cards with comments you have not read. See [Card comments](card-comments.md).

Each button puts a search word in the search box, so you can see what it does. You can turn on several buttons, or type other words alongside them.

## Search words

For a more exact search, type one of these words, followed by what you are looking for. As you type, a list below the box suggests what you can type.

| Word | Finds | Example |
| --- | --- | --- |
| `tag:` | cards with that tag | `tag:design` |
| `priority:` | cards with that priority | `priority:A` |
| `assignee:` | cards assigned to that person; `me` for you, `none` for nobody | `assignee:sam` |
| `due:` | cards due `today`, `soon` or `overdue`, on a date, or `none` for no due date | `due:soon` |
| `is:` | cards that are `blocked`, `blocking` another card, or `unblocked` | `is:blocked` |
| `unread:` | cards with unread `comments`, with a possible reply to you (`replies`), or `none` for no unread comments | `unread:replies` |
| `status:` | cards whose note names that column, by the column's id: the name the board note gives it, which stays the same when you rename the column | `status:doing` |
| `area:` | cards with that area, a property some boards give their cards | `area:marketing` |
| `context:` | cards in that folder below the card folder, or cards whose **context** property names it | `context:website` |

Put a value with a space in double quotes: `assignee:"Ana Maria"`. A date is written year-month-day: `due:2026-12-18`.

## Clear the search

Click **Clear** next to the count, or press Escape in the search box. If the list of suggestions is open, the first Escape closes it; press Escape again to clear the search.

## Keep a search as a column

A search applies to this open board tab, and is gone when you close and reopen the board. To keep one on the board for good, give a column the same words as its rule; see [Column rules](column-rules.md).

## Good to know

- **Searching changes nothing.** It only hides cards from view, and writes nothing to your notes.
- **Mine needs your name.** Set [your name](assignees.md#set-your-name-first) to use **Assign to me** and to find your cards with **Mine**. With no name, `assignee:me` finds no cards. If that filter is already on, **Mine** stays visible so you can turn it off.
- **Suggestions are not the full list.** The list offers the search words and the built-in values of `due:`, `is:`, `unread:` and `assignee:`. It does not list every tag, priority or name on the board.

[All guides](../features.md)
