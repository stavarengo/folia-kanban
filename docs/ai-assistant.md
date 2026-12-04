# Connect your AI assistant

Folia Kanban can let an AI assistant help you with your boards. This is optional, and it stays off until you turn it on. Once it is on, an AI assistant that runs on this computer can read your Folia boards, add and move cards, and leave comments. The connection is between Folia and your assistant, on this computer. Folia itself sends nothing to an AI service, but your assistant may send what it reads to its online service, and any access you gave it elsewhere, such as to your files, still applies.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-agent-door.dark.svg" width="560">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-agent-door.light.svg">
  <img alt="Your vault holds your boards and their cards, and your other notes that are not on a board. Your AI assistant is outside the vault and reaches your boards and their cards through a door you open and can close. It cannot browse your other notes." src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/readme-agent-door.dark.svg" width="560">
</picture>
</p>

## What your assistant can and cannot do

Folia gives your assistant no way to browse your vault, list its folders or search it. It works on your boards and the notes they use as cards.

| Through Folia, your assistant can | Folia gives it no way to |
| --- | --- |
| Read your boards and their cards | Browse your other notes |
| Add, edit and move cards | Open attached files, such as pictures |
| Comment and tick subtasks | Delete a note |
| Work on every board in this vault | Get in while it is switched off |

These limits are about the connection itself. The experimental **Agents in columns** switch is different: with it on, moving a card can start a program that can use the same files you can, and Folia hands that program your access key without you doing anything. See [Agents in columns](#agents-in-columns) below.

Good to know before you switch it on:

- **It reaches every board in this vault**, not only the one you have open. There is no switch for a single board.
- **Every note in the folder that holds a board's cards, or in any folder inside it, counts as a card**, except the board's own note and notes named `_context.md`. Your assistant can read such a note even if you never meant it as a card. Keep private notes out of that folder and the folders inside it. On a board made with **New Folia board**, that folder is the **Cards** folder beside the board's note. See [which notes count as cards](markdown.md#the-board-is-a-note-too).
- **Folia's limit is not a lock.** Folia offers your assistant your boards and their cards, and nothing else. But an assistant that set out to get around that can, in some vaults, make a board take its cards from another folder, and then read the notes in it. Connect only an assistant you trust, and keep notes that no assistant should ever read in a different vault.
- **It can change what your cards say**, including replacing or removing their text. Folia does not ask you before each change, though your assistant may ask you itself. Connect only an assistant you trust with your cards.
- **Your assistant chooses the name shown on its comments.** The name does not prove who wrote it. Ask your assistant to use a name of its own. If it uses yours, Folia treats its comments as yours.
- **The connection is on this computer.** At the usual settings, only programs on this computer can connect to Folia, and other computers cannot. That does not keep your cards on this computer: your assistant may send what it reads to its online service to work out its answers.
- **Other access still applies.** If you have also let your assistant open files on your computer, it still can, whether this connection is on or off.

## What you need

- Obsidian on a computer. This does not work on a phone or tablet.
- An AI assistant that runs on this computer and can connect to an app such as Folia. This guide uses [Claude Code](https://code.claude.com) as the example, an assistant you install on your computer and use from a terminal. A chat on a website, such as ChatGPT or Claude in your web browser, cannot reach Folia: the assistant behind it runs on its company's computers, not on yours.

Turning Folia's switch on and off is a click. Connecting an assistant is one technical step, done once: you paste a command into a terminal, the window where you type commands to your computer. If you have never used one, someone comfortable with a terminal can do this step for you in a minute.

## Turn it on

1. Open Obsidian's **Settings** and choose **Folia Kanban** in the list on the left.
2. Under the heading **Agent access (MCP)**, switch on **Enable agent access**. The settings screen uses a few technical words here, and calls your assistant an "agent". The next two rows, **Server port** and **Bind address**, control where Folia accepts a connection. Leave them as they are.
3. Further down, click the row **Agent token**. In older versions of Obsidian, click the **Copy token** button on that row instead. This copies your access key, the private key that lets your assistant in. Keep it as safe as a password. The row works only while **Enable agent access** is on.

The switch from step 2:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-switch.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-switch.light.png">
  <img alt="Folia Kanban's settings under the heading Agent access (MCP), with Enable agent access switched on" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-switch.dark.png">
</picture>
</p>

The row from step 3, further down the same screen:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-key.dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-key.light.png">
  <img alt="The Agent token row, which copies your access key when clicked, and under it the Replace the token row" src="https://raw.githubusercontent.com/stavarengo/folia-kanban/main/images/docs-ai-key.dark.png">
</picture>
</p>

## Connect your assistant

This is the one technical step. Your assistant needs two things: the address `http://127.0.0.1:27125/mcp` and your access key.

For Claude Code, first put your key into the command below: replace `<your access key>` at the very end of the line, including the angle brackets, with the key you copied. Then open a terminal, paste the command and press Enter:

```sh
claude mcp add --scope user --transport http folia-kanban http://127.0.0.1:27125/mcp --header "Authorization: Bearer <your access key>"
```

To check that it worked, run `claude mcp get folia-kanban` in the same terminal. Then open a new Claude Code session and type `/mcp`. Look for **folia-kanban** in the list. From then on, Claude Code can reach your boards in every folder you open it in.

For any other assistant, see [connecting another assistant](mcp.md#connecting-a-client) in the technical reference.

## Try it

Ask your assistant something like this, with the names of your own cards and columns:

- "Which Folia boards do I have?"
- "Move Plan the launch to Done."
- "Add a comment to Set up redirects saying the old links are mapped."

## Turn it off

Open Settings → **Folia Kanban** and switch off **Enable agent access**. The connection closes, and no assistant can get in through Folia until you switch it on again. Your access key stays the same, so when you switch it back on, every assistant you connected before can get in again.

To lock out an assistant that still has your key, replace the key while **Enable agent access** is still on. Click the row **Replace the token**, or in older versions of Obsidian, its **Replace token** button. A box asks **Replace the agent token?**. Click **Replace token** to confirm. Folia makes a new key and copies it, and the old key stops working. You can switch access off afterwards. Then connect again each assistant you still want to use, this time with the new key. For Claude Code, the technical reference shows [how to swap in the new key](mcp.md#connecting-a-client).

The switch is saved with your vault's settings. If you copy those settings to another computer, for example with a sync service, the connection is switched on there as well. Each computer normally makes its own key, so to connect an assistant on the other computer, use that computer's key.

## Agents in columns

**Experimental**, which means it is still being tried out and may change. A separate switch, off by default, lets a column start a program you choose on this computer when a card is moved into it, by you on the board or by your assistant. Editing or syncing the card's note does not start it. By default that program is the Claude Code assistant. That program can use the same files you can, and Folia hands it your access key without you doing anything. It works on Mac and Linux, and needs **Enable agent access** switched on. [Agents in columns](agents-in-columns.md) explains it, including how it gets along with the Claude Code connection you added above.

For the full technical detail, including other assistants, the network setting and every action the connection offers, see the [technical reference](mcp.md).
