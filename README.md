# Bot Inbox

Every item your [Orca](https://orca.dev) bots wait on you for, in one panel of the right sidebar, instead of one chat per bot. Answer a bot's question from the panel, snooze what can wait, and see the pull requests each item links to.

![Bot Inbox: four bot chats struck through down to One inbox, beside the panel showing a release question with its proposed replies](assets/cover.png)

It reads the bots of the Orca on this computer through the `orca` CLI, keeps reading them while Orca runs, and counts what needs you in the status bar.

## What you get

- **What needs you, first.** The panel opens on how many items need you, at how many bots, and how long the oldest has waited. Items are grouped by status: **Needs you** and **In progress** open, **Waiting**, **Planned** and **Snoozed** folded. Within a group, an item with a deadline comes first, the nearest first, then the oldest. A strip of the bots' mascots filters the list by bot, and each bot group leads it with its members' faces, as Orca's Bots sidebar draws it, to show its members' items together.
- **One row, two lines.** Each row shows the bot's mascot, the item's number and title, the question the bot asked or what it waits on, the bot's name, the age, and one chip: an overdue deadline, then failing checks on a linked pull request, then a deadline, then the pull request's state. A dot marks an item that needs you and that you have not opened yet.
- **Answer from the panel.** An unfolded item shows the decision first: each question the bot asks over one card of proposed replies, the recommended one first and starred, then **Other…** for your own words. With one question, picking a reply (a click or its digit key) is the answer: it posts to the bot in the item's chat after four seconds to undo. With several, they come one at a time: an answered one folds to a line you can change, the last pick sends them all with the same four seconds, and **Send now** sends what is answered so far. A question that accepts several replies lists all of them with a box each: tick any, add your own words if you like, and nothing leaves until you press **Send answer** (**Next** when other questions remain). The bot gets every pick in one answer, joined by commas as Orca writes it. The explanation, the linked pull requests, the description and the history follow, folded when long. In the card's corner, beside its age, the chat icon shows the item's own chat in Orca, opened again if it was closed, or the bot's Home Chat when Orca cannot open that one, and the clock snoozes it.
- **Images.** A row whose question comes with images says so with a mark, and how many. Unfolded, they show above the replies; press one to see it over the whole panel, press again or pinch to zoom, drag to move, `Esc` to close. One the panel cannot show is counted in a line that opens the chat.
- **Triage from the row.** On hover or keyboard focus, a row that needs you offers the recommended reply in one press when the bot asks a single question that takes one reply, with four seconds to undo, and a clock that snoozes it until tomorrow.
- **Snooze.** Set an item aside until tomorrow, next Monday or a week out, each at 9 AM. It leaves its group and the count, and comes back on its day, with a notification if you turned them on.
- **Status bar and notifications.** A status bar item counts the items that need you, amber when there is one, and opens the panel. Notifications are off by default, because Orca already sends its own when a bot on this computer asks you a question. To get one from Bot Inbox too, for each item that newly needs you or comes back from a snooze, turn on **Notifications** (Settings, Plugins, Bot Inbox): Orca shows it on this computer and also sends it to your paired phones. Turn it on if your Orca is older than 1.4.272, which has no notification of its own for a bot's question, or if your bots are on a paired server, whose questions Orca does not announce on this computer.
- **Keyboard.** `J` and `K` move between items, `1` to `9` answer the open question or tick its replies, `Enter` sends the recommended reply, the arrows unfold and fold, `R` snoozes until tomorrow, `C` opens the item's chat as the chat icon does, `?` lists the shortcuts.
- **Bot groups.** An item a bot raised in a group's conversation says so on its row (`Release Manager in Dev Group`), and **Open chat** shows that group's conversation.
- **Linked pull requests.** The pull requests a bot linked to an item show with the state Orca last checked (checks failing, running or passed, draft, merged), each opening on GitHub.
- **Links.** A web link (`http` or `https`) in a bot's open question, explanation, waiting note or details opens when you click it; its tooltip gives the full address. Orca asks before opening a site for the first time; tick **Always allow** and it opens at once from then on.
- **English, French, Korean or Traditional Chinese.** The **Language** setting (Settings, Plugins, Bot Inbox) follows the system language by default. Deadlines are read in English and French, whatever the panel speaks.

![An unfolded item: the bot's question over a card of three proposed replies, the suggested one starred, Other... for your own words, and the chat and snooze icons beside the item's age](assets/screenshot-answer.png)

## Install

Needs Orca 1.4.265 or newer, with at least one bot.

In Orca, open Settings, then Plugins, search for **Bot Inbox** and install it. Or from a terminal:

```sh
orca plugin install ablause/orca-bot-inbox
```

Orca shows what the plugin may do and asks you to approve it. The panel appears as **Bot Inbox** in the right sidebar.

## What it is allowed to do

The plugin runs its own code on your machine, as you, which Orca marks as **Full access**: its worker is a Node process so it can run the `orca` CLI and read the bots' mascots from disk. Here is what that code does with it.

- **Your bots.** No plugin API lists bot items, so the worker runs `orca bot list` and `orca bot item list` for each bot, and `orca bot item show` when you unfold an item. Closed and canceled items are left out.
- **Your bot groups.** No CLI command or plugin API lists them either, so the worker reads them from Orca's own database (`orchestration.db` in Orca's data folder), opened read-only for one query and closed at once. It never writes there; if the database cannot be read, the panel shows bots alone.
- **Your bots' images.** When you unfold an item, the worker reads the images attached to its current question from disk, only PNG or JPEG files of 25 MB at most inside Orca's own attachments folder (`agent-session-attachments`), and never those of a paired server. On macOS, one over 576 KB is made smaller with `sips` in a temporary folder deleted right after, unless the worker is killed meanwhile; elsewhere it stays in the chat.
- **Your answers.** The only thing it ever sends is the answer you pick or press **Send answer** for, through `orca orchestration send` to the bot that owns the item, as a message in the item's chat. The item is read again first, so an answer never lands on a question already settled or answered, nor on another one than you answered: when the bot has changed its question meanwhile, nothing is sent and the panel shows the new one. A paired server's bot is answered on that server only: while it is out of reach, nothing is sent and the panel says so.
- **Orca.** When you press **Open chat**, the worker runs `orca bot chats open --focus` to show the item's chat, which gives it its tab back if it had none, and when Orca refuses, `orca bot chats` to find the bot's Home Chat and show that one. On a paired server the command runs without `--focus`, so that server's window does not move. `workspace:write` is used only to show a group's or a chat's workspace then; `workspace:read` to list workspace entries (ID, path, host, and kind) so **Open chat** can match a paired server's Git worktree to its local workspace ID; `agent:read` to read the bots again when an agent's status settles; `notifications:show` for what newly needs you, only when you turn on **Notifications**; `settings:own` for the language and that switch.
- **Storage.** It keeps your snoozes, the answers it sent and which items you have seen in its own storage (`storage:own`), by computer and item number.

It never changes, closes or reassigns an item, makes no network call and keeps no analytics.

## Limits

- Tested on macOS. The mascots are read from the Orca app's own assets; a bot whose mascot cannot be found gets its initials.
- The bots are read every 45 seconds and once an agent's status settles, so a change made elsewhere can take that long to show.
- An answer is a message in the item's chat, not a click on the bot's own reply buttons: the bot reads it as it reads anything you write there.
- Before Orca 1.4.287, **Open chat** cannot bring back a chat that has no tab: the bot's Home Chat opens instead. There, and for a bot on a paired server, the chat's workspace opens on the tab last used in it.
- A bot with more than 500 open items is cut at 500, and the panel says so.
- Orca manifests cannot be localised, so the panel's title and command stay in English.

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

[MIT](LICENSE). The bundled Preact, htm and Lucide icons keep their own licenses, in `src/vendor`.
