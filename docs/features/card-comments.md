# Card comments

Talk about the work right on the card it is about. Each comment carries the time it was written and, if the writer set one, a name, and the board marks the cards that have comments you have not read yet.

## Set your name first

Folia signs your comments with **Your name**. A space becomes a dash there: "Ana Maria" appears as **@Ana-Maria** on a comment. The board compares that name with the names on other comments to tell which ones are yours, so it can show you what is new. Anyone who types the same name counts as you.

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

With the name empty, your comments are unsigned.

## Write a comment

1. Click the card to open its details.
2. Under **Comments**, click the box that says **Write a comment…**.
3. Type your comment and press Enter. For a new line inside the comment, press Shift+Enter.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-comments-section.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-comments-section.light.png">
  <img alt="The Comments part of a card's details: a New divider, a comment from another person marked NEW, and the Write a comment box below" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-comments-section.dark.png" width="560">
</picture>
</p>

The comment appears with the time and, if you have set it, your name.

## Edit or delete a comment

Beside each comment are two small buttons. The pencil, **Edit comment**, lets you change the text; press Enter or click elsewhere to save. The bin, **Delete comment**, removes it.

## See what is new

On the board, a card with comments shows a speech bubble with the number of comments. A dot on it means someone else has written a comment there that you have not read yet. An arrow (↩) instead means someone may have replied to you: one of those comments was written in the same minute as your latest comment on that card, or later.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-unread.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-unread.light.png">
  <img alt="Two cards whose comment badges show a dot for unread comments and an arrow for a possible reply" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/feature-unread.dark.png" width="320">
</picture>
</p>

Above, "Redesign the homepage" has a dot, and "Migrate the blog posts" has an arrow.

When you open a card, Folia marks its comments as read. While you have it open, a **New** line sits above the comments that were unread when you opened it, and each of them is marked **NEW**, or **REPLY** for the one that earned the arrow. At most one comment is marked **REPLY**.

To see only the cards with comments you have not read, click **Unread** above the board. In the search box, `unread:comments` does the same, and `unread:replies` finds only the cards with an arrow.

## Good to know

- **The number counts every comment**, read or not.
- **Only other people's comments count as new**, and only those that carry a time. A comment signed with your own name is never new to you.
- **The first time.** Until you open a card, the comments it already had when Folia started tracking what you read count as read.
- **What you have read is kept in Folia's own settings**, never in your notes, so it does not change your cards. If you share or sync Folia's settings, what you have read goes with them.
- **Time zones.** The time on a comment carries no time zone, so the board reads it as being on your own clock. The board, and an AI assistant working through Folia, write the time in the local time of the computer Obsidian runs on. A program that writes comments straight into a note should write the time in your local time too. Otherwise new comments can go unnoticed, and ones you have read can show as new again.

## What it writes in your note

Comments are a list under `## Comments` in the card's note. Each one starts with the date, the time and, if there is one, the name it was signed with:

```md
## Comments
- _2026-12-03 16:20 @sam:_ The newsletter can fit us in on the 17th.
- _2026-12-03 17:05 @alex:_ Great, let's take it.
```

[All guides](../features.md)
