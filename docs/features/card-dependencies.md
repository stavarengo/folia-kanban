# Card dependencies

Some work cannot finish until other work is done. Link the two cards, and the board shows which card is waiting and which one it is waiting on, so you can see at a glance what is held up.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-relations.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-relations.light.png">
  <img alt="Set up redirects marked Blocked and Migrate the blog posts marked Blocks 1" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-relations.dark.png">
</picture>
</p>

Above, "Set up redirects" is marked **Blocked**. "Migrate the blog posts", which holds it up, is marked **Blocks 1**.

## Link two cards

For example, if the invitations cannot be printed until the artwork is approved, open "Approve artwork" and put "Print invitations" under **Blocks**.

1. Click the card that has to finish first, to open its details.
2. Under **Blocks**, click **Link a card…**.
3. Type the first letters of the card that is waiting, and choose it from the suggestions. That finishes the link.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-blocks-link.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-blocks-link.light.png">
  <img alt="The Blocks part of a card's details, with Upd typed under Link a card and Update the privacy policy offered as a suggestion" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-blocks-link.dark.png" width="560">
</picture>
</p>

The waiting card now appears under **Blocks**. Folia fills in the other end for you: on "Print invitations", **Blocked by** now lists "Approve artwork".

## See what is blocked

While both cards are unfinished, the board marks them: the waiting card shows **Blocked**, and the card holding it up shows **Blocks** with the number of cards it holds up.

To see only the cards that are waiting, click **Blocked** above the board. Click it again to remove that filter. **Clear**, next to the count of matching cards, removes all filters and search words at once.

## Remove a link

1. Open the card that has to finish first.
2. Under **Blocks**, click the × beside the waiting card. Its label reads "Remove Blocks link to" and the card's name.

The link is gone from both cards.

## Good to know

- **A dependency never stops a move.** You can move a blocked card to an ordinary column, or to a column whose rule it matches. The marker tells you about the work; what to do about it is up to you.
- **Blocked by is filled in for you.** You cannot change it from the waiting card. To remove that link, go to the other card: click its name under **Blocked by** to open it.
- **Pick from the suggestions.** If you type a name that matches no card and press Enter, the link points at a card that does not exist.
- **Links written by hand.** If there is no × and you see "via blocked-by" under **Blocks**, the link was written by hand in the waiting card's note, as a `blocked-by` property. The waiting card then shows "from this note" under **Blocked by**. Folia cannot remove such a link for you. Open the waiting card's note (right-click the card → **Open note**) and remove the card from its `blocked-by` property, in Obsidian's **Properties** or in the note's text. When a link is written in both notes, the first card shows "also via blocked-by", and the link has to be removed from both.
- **More search words.** Besides the **Blocked** filter, `is:blocking` finds the cards holding others up, and `is:unblocked` the cards that wait on nothing. See [Search words](search-and-filter.md#search-words).

## What it writes in your note

The link is written once, in the note of the card that has to finish first:

```yaml
blocks:
  - "[[Set up redirects]]"
```

When you add the link under **Blocks**, Folia works out **Blocked by** from that one link. It also reads `blocked-by` links already written in a card's note.

You can add link types of your own, each with its own heading in the card's details and its own marker on the board. There is no button for this; it needs a small edit in the board note's text. Open the board note as Markdown (see [See the note behind the board](../markdown.md#see-the-note-behind-the-board)) and add, at the top among its properties:

```yaml
relations:
  - key: a-result-of
    inverse: results-in
```

`key` is the property a card uses to point at another card, and `inverse` names the other end, as **Blocked by** does for **Blocks**. In the card's details they read as headings: **A result of** and **Results in**.

[All guides](../features.md)
