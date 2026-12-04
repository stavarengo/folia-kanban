# Assignees

Put a person's name on a card, and everyone looking at the board can see who is doing what. Names are plain text: there are no accounts to create and nobody to invite.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-assignee.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-assignee.light.png">
  <img alt="The board filtered to the cards assigned to alex, with the Mine filter on" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-assignee.dark.png">
</picture>
</p>

Above, **Mine** is on, so the board shows only "Plan the launch" and "Migrate the blog posts", the two cards assigned to alex.

## Set your name first

Tell Folia who you are, once. You can assign cards to other people without it, but you need it to use the one-click **Assign to me** and to find your cards with the **Mine** filter.

1. Open Settings → **Folia Kanban**.
2. Under **Comments and history**, type your name in **Your name**.
3. Close Settings.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-your-name.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-your-name.light.png">
  <img alt="Folia Kanban's settings, under Comments and history, with alex typed in Your name" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-your-name.dark.png" width="560">
</picture>
</p>

Folia also signs your comments with **Your name**. A space becomes a dash there: "Ana Maria" appears as **@Ana-Maria** on a comment.

## Assign a card

1. Click the card to open its details.
2. Click **Assignee**, and type a name or pick one from the suggestions.
3. Press Enter, or click elsewhere.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-fields.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-fields.light.png">
  <img alt="The top of a card's details: Title, Status, Priority, Due, and Assignee set to sam, with the Assign to me button beside it" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-card-fields.dark.png" width="560">
</picture>
</p>

The name now shows on the card. To take it off, empty the **Assignee** field and press Enter. If the card already has several people, the name you type replaces them all; see [Good to know](#good-to-know).

## Take a card yourself

Click **Assign to me**, next to **Assignee** in the card's details, or right-click the card and choose **Assign to me**. Once you are assigned, the same button reads **Unassign me**.

## See who has what

Each card shows the names assigned to it. To see only your own cards, click **Mine** above the board. Click it again to remove that filter. **Clear**, next to the count of matching cards, removes all filters and search words at once.

To see someone else's cards, type in the search box, for example `assignee:sam`. Put a name with a space in quotes: `assignee:"Ana Maria"`. `assignee:none` finds the cards nobody has taken. [Search and filter the board](search-and-filter.md) has more.

## Good to know

- **A name is only text.** Typing a name does not create an account or tell that person anything. **Your name** is only a Folia setting, which tells Folia which name on the board is you.
- **The field holds one name.** If a card has several people and you type a name in **Assignee**, that one name replaces them all. A comma does not split what you type into several names.
- **Assign to me keeps the others.** **Assign to me** and **Unassign me** add or remove only your name, and leave everyone else on the card.
- **Several people on one card.** The details have no way to pick several names. Right-click the card, choose **Open note**, and in Obsidian's **Properties** find the **assignee** property. If Obsidian shows it as a single line of text, first click the icon beside its name, point at **Property type**, and choose **List**. Then click in the row, type each name and press Enter after it.

## What it writes in your note

One person:

```yaml
assignee: alex
```

Several people:

```yaml
assignee:
  - alex
  - sam
```

[All guides](../features.md)
