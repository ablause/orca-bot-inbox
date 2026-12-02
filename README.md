# Bot Inbox

Every item your [Orca](https://orca.dev) bots wait on you for, in one panel of the right sidebar, instead of one chat per bot. Answer a bot's question from the panel, snooze what can wait, and see the pull requests each item links to.

![Bot Inbox: four bot chats struck through down to One inbox, beside the panel showing a release question with its proposed replies](assets/cover.png)

It reads the bots of the Orca on this computer through the `orca` CLI, keeps reading them while Orca runs, and counts what needs you in the status bar.

## What you get

- **What needs you, first.** The panel opens on how many items need you, at how many bots, and how long the oldest has waited. Items are grouped by status: **Needs you** and **In progress** open, **Waiting**, **Planned** and **Snoozed** folded. Within a group, an item with a deadline comes first, the nearest first, then the oldest. A strip of the bots' mascots filters the list by bot.
- **One row, two lines.** Each row shows the bot's mascot, the item's number and title, the question the bot asked or what it waits on, the bot's name, the age, and one chip: an overdue deadline, then failing checks on a linked pull request, then a deadline, then the pull request's state. A dot marks an item that needs you and that you have not opened yet.
- **Answer from the panel.** An unfolded item shows the decision first: each question the bot asks, its proposed replies with the recommended one marked, a field for your own answer, and **Send answer**, which posts the answer to the bot in the item's chat. The explanation, the description and the history follow, folded when long. **Open chat** shows the bot's workspace in Orca.
- **Triage from the row.** On hover or keyboard focus, a row that needs you offers the recommended reply in one press when the bot asks a single question, with four seconds to undo, and a clock that snoozes it until tomorrow.
- **Snooze.** Set an item aside until tomorrow, next Monday or a week out, each at 9 AM. It leaves its group and the count, and comes back on its day with a notification.
- **Status bar and notifications.** A status bar item counts the items and the agents that need you, amber when there is one, and opens the panel. A desktop notification names each item that newly needs you.
- **Keyboard.** `J` and `K` move between items, `Enter` sends the recommended reply, the arrows unfold and fold, `R` snoozes until tomorrow, `C` opens the bot's chat, `?` lists the shortcuts.
- **Linked pull requests.** The pull requests a bot linked to an item show with the state Orca last checked (checks failing, running or passed, draft, merged), each opening on GitHub.
- **English or French.** The **Language** setting (Settings, Plugins, Bot Inbox) follows the system language by default. Deadlines are read in both languages, whatever the panel speaks.
- **Your own groups of bots.** The first time, a card suggests one group per bot name prefix (`Sales-`, `Mkt-`), each named after the group chat that starts like it: one press makes them all, or make your own. **+ New group** names a group in the chip row, then opens a checklist of bots, the likely ones first. Inside a group, press its name to rename it, **+ Add bots** to change who is in it, and the ⋯ menu to move it left or right, put it inside another group, link its chat or delete it. Drag the chips to reorder them. Every change shows **Undo** for ten seconds. A bot can be in several groups, and deleting a group lifts its nested groups up a level.
- **Filter by group.** Chips above the mascot strip pick a group, then its nested groups, with a breadcrumb back. Each chip shows its bots' faces the way Orca's sidebar draws a bot group (one face, two on a diagonal, three in a triangle, then +N) and counts what needs you inside it, nested groups included. **Not in a group** collects the other bots.
- **Agents waiting on you, in orange.** Beside the red count of items, an orange count shows the agents waiting on you right now: an agent in a bot's home workspace that is blocked or waiting, or a permission prompt there. Both roll up to the group chips, the header and the status bar item. A section lists the waiting agents, oldest first, each opening its bot's workspace. A bot's home is the folder workspace under `~/.orca/bots/` named after it; the worker reads `workspace.list` and `agents.list`, and again 600 ms after an agent's status changes.
- **Filters, kept per view.** Under the mascot strip: a search on item titles (every word, any case or accent, or an item number), and **Filter**, which opens chips for the item status (Needs you, In progress, Waiting, Planned) and the bot's agent state (Working, Waiting on you, Done). Filters combine with the picked bot, and each chip counts what it would show with the other filters kept. **Clear filters** resets them, beside how many items show of how many. Each view, All or a group, keeps its own filter.
- **Group chats.** A group can link its Orca group chat, a folder workspace under `~/.orca/bots/` that belongs to no bot: from the ⋯ menu, or matched by name when the first-run card makes the groups. The group page shows the chat, whether it has new messages, and **Open**. Writing in it stays in Orca, where you @mention the group's bots: no plugin or CLI call posts into a bot group chat yet.
- **Bolder small controls.** The group's ⋯ menu is a bordered button, and the small text controls (Open, Add bots, New group, Show more, the rename pencil) use a colour close to the text instead of the grey of labels, at 7.7:1 contrast or more on the Dark, Light and Parchment themes.
- **Chat with a bot.** Pick a bot's mascot to see its chat above its items: what you wrote, its replies, mail from other bots (folded, named by bot), and its tool runs as one line. The box under it sends a message, or a `/command` as typed, into that chat with `orca agent send`, so it arrives as a message you typed there. **About** ties the message to one of the bot's items, and each item has **Message <bot>** to start one about it. The chat is read again every few seconds while the bot works, and for two minutes after you send.

![An unfolded item: the bot's question, three proposed replies with the recommended one marked, Send answer, Open chat and Snooze](assets/screenshot-answer.png)

![First run: a card suggests one group per bot name prefix, each with its bots' faces](docs/screenshots/groups-setup.png)

![Inside a group: its nested group, and the ⋯ menu to rename, change bots, move, nest or delete it](docs/screenshots/groups-menu.png)

![Red items and orange agents on the group chips, the header, and the list of agents waiting on you](docs/screenshots/agents-waiting.png)

![The filter bar: a title search, status and agent-state chips with their counts, and Clear filters](docs/screenshots/filters.png)

![A group page: its linked group chat with Open, the bordered ⋯ button and Add bots](docs/screenshots/group-chat.png)

![A bot's chat above its items: a message, its reply, mail from another bot folded, and a message about one item](docs/screenshots/bot-chat.png)

## Install

Needs Orca 1.4.248 or newer, with at least one bot.

In Orca, open Settings, then Plugins, search for **Bot Inbox** and install it. Or from a terminal:

```sh
orca plugin install ablause/orca-bot-inbox
```

Orca shows what the plugin may do and asks you to approve it. The panel appears as **Bot Inbox** in the right sidebar.

## What it is allowed to do

The plugin runs its own code on your machine, as you, which Orca marks as **Full access**: its worker is a Node process so it can run the `orca` CLI and read the bots' mascots from disk. Here is what that code does with it.

- **Your bots.** No plugin API lists bot items, so the worker runs `orca bot list` and `orca bot item list` for each bot, and `orca bot item show` when you unfold an item. Closed and canceled items are left out. It runs `orca agent list` to find a bot's chat and `orca agent read` to show it.
- **Your answers and messages.** It sends only what you press **Send answer** (or the recommended reply) or **Send** for. An answer is typed with `orca agent send` into the item's own chat, or the bot's own chat when the item lives in a group chat; a bot with no chat Orca lists gets it through `orca orchestration send`. The item is read again first, so an answer never lands on a question already settled or answered. A message from the chat box goes with `orca agent send` into the bot's chat.
- **Orca.** `workspace:read` finds each bot's home workspace and reads its agents' status; `workspace:write` is used only to show a workspace when you press **Open chat**, **Open** on a group chat or an agent waiting on you; `agent:read` to read the bots again when an agent's status settles; `notifications:show` for what newly needs you; `settings:own` for the language.
- **Storage.** It keeps your snoozes, the answers it sent and which items you have seen in its own storage (`storage:own`), by item number, and your groups (`layout`) and each view's filter (`filters`).

It never changes, closes or reassigns an item, makes no network call and keeps no analytics.

## Limits

- Tested on macOS. The mascots are read from the Orca app's own assets; a bot whose mascot cannot be found gets its initials.
- The bots are read every 45 seconds and once an agent's status settles, so a change made elsewhere can take that long to show.
- An answer is a message in the item's chat, not a click on the bot's own reply buttons: the bot reads it as it reads anything you write there.
- A bot with more than 500 open items is cut at 500, and the panel says so.
- Orca manifests cannot be localised, so the panel's title and command stay in English.
- A bot shows agent status only when it has a home: a folder workspace under `~/.orca/bots/` with its name.
- The panel opens a group chat but cannot write in one: Orca keeps group messages behind internal methods that neither the plugin host nor the `orca` CLI exposes.

## Develop

```sh
npm install
scripts/orca-types.sh .
npm run check
npm test
orca plugin dev watch .
```

`npm install` writes no symlinks (see `.npmrc`): Orca refuses a plugin folder that holds one, and `orca plugin dev watch .` loads this folder as it is.

## License

[MIT](LICENSE). Bot Inbox is by [ablause](https://github.com/ablause); the groups, agent status, filters and chats build on it. The bundled Preact, htm and Lucide icons keep their own licenses, in `src/vendor`.
