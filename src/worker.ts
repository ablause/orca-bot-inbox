// The plugin's worker: reads every bot's open items through the `orca` CLI, since no host method
// lists them, and keeps reading them while Orca runs, to count what waits on you in the status bar
// and, with the Notifications setting on, notify what newly does. It answers, changes and closes nothing; it stores only the snoozes.
import type { OrcaWorkerApi } from 'orca/worker'
import { isSnoozed, itemKey, storedByItem, toBotItem } from './items.ts'
import { questionImages, toItemDetail, type RawShow } from './detail.ts'
import { resolveLanguage, setLanguage, t } from './i18n.ts'
import type { Board, BotGroup, BotItem, ImageSize, ItemDetail, SentImage } from './protocol.ts'
import { botAvatars } from './server/avatars.ts'
import { run } from './server/exec.ts'
import { storedGroups, type StoredGroup } from './server/groups.ts'
import { pictureSize, readPicture, type Picture } from './server/images.ts'
import { orcaCommand } from './server/orca-cli.ts'

/** Pages of 100, the CLI's maximum; a bot past this many open items is cut short. */
const PAGE = 100
const MAX_PAGES = 5
const PARALLEL = 3

type Runner = (args: string[]) => Promise<string>

// where the CLI is does not change while Orca runs: looked up once, on the first call
let orcaPath: string | undefined
const orcaCli: Runner = (args) => run((orcaPath ??= orcaCommand()), args)

type Envelope<T> = { ok?: boolean; result?: T; error?: { message?: string } }

async function cli<T>(runner: Runner, args: string[]): Promise<T> {
  const parsed = JSON.parse(await runner([...args, '--json'])) as Envelope<T>
  if (parsed.ok === false || parsed.result === undefined) throw new Error(parsed.error?.message ?? 'no result')
  return parsed.result
}

/**
 * The Orca server a command runs on: null for this computer's own Orca, else the paired server's
 * name (`--environment`), as `orca bot list` names the server a bot lives on (`server.on`).
 */
export type Environment = string | null

/**
 * `--environment <server>` for a bot on a paired server, `local` for one on this computer: without
 * it, an inherited ORCA_ENVIRONMENT would send the command to a server whose files are not here.
 */
export const onServer = (args: string[], environment: Environment): string[] => [
  ...args,
  '--environment',
  environment ?? 'local'
]

/** An item number as the CLI takes it: anything else a panel request holds could pass for a flag. */
function itemId(number: number): string {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('not an item number')
  return String(number)
}

type BotRef = { id: string; name: string; environment: Environment }

/**
 * Every bot `orca bot list` names, with its id and the server it lives on: groups name their
 * members by id, the CLI by name. On a computer paired to another Orca, the list also holds that
 * server's bots, each with `server: { name, on }`; their items are read on that server, since this
 * computer's Orca has no bot by that name.
 */
async function botRefs(runner: Runner): Promise<BotRef[]> {
  const { bots } = await cli<{ bots?: { id?: unknown; name?: unknown; server?: { on?: unknown } | null }[] }>(
    runner,
    onServer(['bot', 'list'], null)
  )
  return (bots ?? []).flatMap((bot) =>
    typeof bot.name === 'string'
      ? [
          {
            id: typeof bot.id === 'string' ? bot.id : bot.name,
            name: bot.name,
            environment: typeof bot.server?.on === 'string' && bot.server.on ? bot.server.on : null
          }
        ]
      : []
  )
}

/** The groups as the panel shows them: members by name, a group with no bot left out. */
export function boardGroups(groups: readonly StoredGroup[], names: ReadonlyMap<string, string>): BotGroup[] {
  return groups.flatMap((group) => {
    const members = group.memberIds.flatMap((id) => names.get(id) ?? [])
    return members.length ? [{ id: group.id, name: group.name, members }] : []
  })
}

/** Each item raised in a group's room, tied to that group by the chat session it lives in. */
export function withGroups(
  items: readonly BotItem[],
  groups: readonly StoredGroup[],
  shown: readonly BotGroup[]
): BotItem[] {
  // a group the panel cannot name ties no row to it: the row and its Open chat then agree
  const named = new Set(shown.map((group) => group.id))
  const roomOf = new Map(
    groups
      .filter((group) => named.has(group.id))
      .flatMap((group) => group.sessionIds.map((session) => [session, group.id] as const))
  )
  return items.map((item) => {
    const groupId = item.chatId === null ? undefined : roomOf.get(item.chatId)
    return groupId ? { ...item, groupId } : item
  })
}

async function openItems(
  runner: Runner,
  bot: string,
  environment: Environment = null
): Promise<{ items: BotItem[]; cut: boolean }> {
  const items: BotItem[] = []
  let cursor: string | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const args = ['bot', 'item', 'list', '--bot', bot, '--limit', String(PAGE)]
    if (cursor) args.push('--cursor', cursor)
    const result = await cli<{ items?: unknown[]; nextCursor?: unknown }>(runner, onServer(args, environment))
    for (const raw of result.items ?? []) {
      const item = toBotItem(bot, raw as Parameters<typeof toBotItem>[1])
      if (item) items.push({ ...item, server: environment })
    }
    cursor = typeof result.nextCursor === 'string' ? result.nextCursor : null
    if (!cursor) break
  }
  return { items, cut: cursor !== null }
}

export async function loadBoard(
  runner: Runner = orcaCli,
  groups: () => Promise<StoredGroup[]> = storedGroups
): Promise<Board> {
  const bots = await botRefs(runner)
  const byId = new Map(bots.map((bot) => [bot.id, bot.name] as const))
  const items: BotItem[] = []
  const failures: Board['failures'] = []
  for (let at = 0; at < bots.length; at += PARALLEL) {
    await Promise.all(
      bots.slice(at, at + PARALLEL).map(({ name: bot, environment }) =>
        openItems(runner, bot, environment).then(
          (found) => {
            items.push(...found.items)
            if (found.cut) failures.push({ bot, reason: t().cutAt(PAGE * MAX_PAGES) })
          },
          (error: unknown) =>
            void failures.push({ bot, reason: error instanceof Error ? error.message : String(error) })
        )
      )
    )
  }
  const stored = await groups().catch(() => [])
  const shown = boardGroups(stored, byId)
  return {
    items: withGroups(items, stored, shown),
    failures,
    loadedAt: Date.now(),
    groups: shown,
    snoozedHere: []
  }
}

/** Room left for the rest of the message under Orca's 1 MiB cap on what a panel receives. */
export const MAX_AVATAR = 768 * 1024

/** One bot's mascot, or null when it has none or it is too heavy to send: the panel then draws its initial. */
export async function avatarOf(
  bot: string,
  avatars: (names: string[]) => Promise<Record<string, string>> = botAvatars
): Promise<string | null> {
  const src = (await avatars([bot]).catch(() => ({}) as Record<string, string>))[bot]
  return src && src.length <= MAX_AVATAR ? src : null
}

/**
 * The server a panel's request names for an item, null for this computer. A request that names none
 * is refused, never taken for this computer's: another item could have the same number here.
 */
function serverOf({ bot, server }: { bot: string; server?: Environment }): Environment {
  if (server === undefined) throw new Error(t().computerUnknown(bot))
  return server
}

export async function showItem(
  runner: Runner,
  number: number,
  environment: Environment = null,
  measure: (path: string) => Promise<ImageSize | null> = pictureSize
): Promise<ItemDetail> {
  const raw = await cli<RawShow>(runner, onServer(['bot', 'item', 'show', itemId(number)], environment))
  const detail = toItemDetail(raw)
  // a paired server's paths name files of that computer: nothing is read here
  if (environment) return detail
  // the sizes come with the content, so the panel keeps each image's place before it arrives
  const images = await Promise.all(
    questionImages(raw).map(async ({ name, path }) => ({ name, size: await measure(path) }))
  )
  return { ...detail, images }
}

let lastRead: Promise<unknown> = Promise.resolve()
/** One image at a time: a large one takes hundreds of megabytes to make smaller. */
function inTurn<T>(read: () => Promise<T>): Promise<T> {
  const turn = lastRead.then(read)
  lastRead = turn.catch(() => undefined)
  return turn
}

/**
 * One image of the item's question, or null. The panel names it by its place, never by
 * a path, and says which question it shows: the item is read again, and another question's image is
 * never passed for the one asked.
 */
export async function imageOf(
  runner: Runner,
  number: number,
  questionId: string | null,
  index: number,
  environment: Environment = null,
  read: (path: string) => Promise<Picture | null> = readPicture
): Promise<SentImage | null> {
  if (environment) return null
  const raw = await cli<RawShow>(runner, onServer(['bot', 'item', 'show', itemId(number)], null))
  const asked = toItemDetail(raw).questionId === questionId ? questionImages(raw) : []
  const image = asked.find((_, place) => place === index)
  const picture = image ? await inTurn(() => read(image.path)) : null
  if (!picture) return null
  const { type, data, width, height } = picture
  return { src: `data:${type};base64,${data.toString('base64')}`, width, height }
}

/** One question of the item and the reply the person chose or wrote for it. */
export type Answer = { question: string; reply: string }

/** Room for every option of a question that accepts several (8 of 150 characters in Orca) and 1000 of the person's words. */
const MAX_REPLY = 2500
// control characters would break the bot's reading of the message, or pass for a new line of it
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()

/** The message the bot reads in the item's chat: whose answer it is, to what, and what to do with it. */
export function answerBody(number: number, title: string, answers: readonly Answer[]): string {
  return t().answerBody(number, title, answers)
}

/**
 * Sends the person's answer into the chat that owns the item, as Orca's mail between bots does: no
 * host or CLI call answers a question as the owner, so the bot reads it as a message and goes on.
 * The item is read again first, so an answer never lands on a question already settled, nor on
 * another one than `questionId`, the question the person had in front of them.
 */
export async function answerItem(
  runner: Runner,
  number: number,
  answers: readonly Answer[],
  alreadyAnswered: string | null = null,
  environment: Environment = null,
  asked = '',
  questionId: string | null = null
): Promise<{ sent: boolean; reason?: string; question?: string; changed?: true }> {
  const given = answers
    .map((answer) => ({ question: clean(answer.question), reply: clean(answer.reply).slice(0, MAX_REPLY) }))
    .filter((answer) => answer.reply)
  if (!given.length) return { sent: false, reason: t().pickAnAnswer }
  const { item } = await cli<{
    item?: { status?: unknown; title?: unknown; owner?: { name?: unknown }; question?: { eventId?: unknown } | null }
  }>(runner, onServer(['bot', 'item', 'show', itemId(number)], environment)).catch((error: unknown) => {
    if (environment === null) throw error
    throw new Error(t().notSentTo(asked, environment, error instanceof Error ? error.message : String(error)))
  })
  const bot = item?.owner?.name
  if (item?.status !== 'needs_you' || typeof bot !== 'string') return { sent: false, reason: t().noLongerNeedsYou }
  const question = typeof item.question?.eventId === 'string' ? item.question.eventId : ''
  if (question !== (questionId ?? '')) return { sent: false, reason: t().questionChanged(bot), changed: true }
  if (question && question === alreadyAnswered) return { sent: false, reason: t().alreadyAnswered(bot) }
  const title = typeof item.title === 'string' ? item.title : ''
  // on a paired server the item and its bot live there: the mail is sent there, as by a bot of it
  await cli(
    runner,
    onServer(
      [
        'orchestration',
        'send',
        '--from',
        'plugin:bot-inbox',
        '--to',
        `bot:${bot}`,
        '--type',
        'status',
        '--item',
        itemId(number),
        '--subject',
        t().answerSubject(number),
        '--body',
        answerBody(number, title, given)
      ],
      environment
    )
  )
  return { sent: true, question }
}

type OpenWorkspace = (workspaceId: string) => Promise<unknown>

/** The rows of `workspace.list` this plugin reads: every workspace on every host Orca reaches. */
type ListWorkspaces = () => Promise<{ id: string; path: string; hostId: string | null; kind?: string }[]>

/**
 * The id this Orca opens a paired server's workspace by. A folder workspace keeps its id
 * (`folder:<id>`) on every host Orca lists. A Git worktree's id (`<repo>::<path>`) is that
 * server's own; this Orca names it by the host-qualified id `workspace.list` gives, found by the
 * worktree's path on a `runtime:` host. When none matches, the server's own id is tried.
 */
export async function localWorkspaceId(workspaceId: string, list?: ListWorkspaces): Promise<string> {
  const at = workspaceId.indexOf('::')
  if (workspaceId.startsWith('folder:') || at < 0 || !list) return workspaceId
  const path = workspaceId.slice(at + 2)
  const rows = await list().catch(() => [])
  const row = rows.find((row) => row.kind !== 'folder' && row.path === path && row.hostId?.startsWith('runtime:'))
  return row?.id ?? workspaceId
}

/** How long a chat may take to show: under the 20 s a command may run, and the 30 s a panel waits. */
const OPEN_WITHIN_MS = 15_000

type ChatRow = { id?: unknown; home?: unknown; homeOf?: unknown; closed?: unknown }
type AgentRow = { orcaSessionId?: unknown; worktreeId?: unknown }

/**
 * The item's chat brought up in Orca, where the person answers. A chat of a group's room opens the
 * group's home, where Orca opens the room. Any other is asked of Orca by its id and its bot, which
 * brings it back whether it has a tab, runs without one or was closed, and refuses another bot's.
 * Once Orca has said yes, nothing else is opened. Once it has refused, as one older than 1.4.287
 * does, the workspace of a chat that runs opens, else the Home Chat of the bot that raised the item.
 *
 * A paired server's own window is left alone: the chat is only given its tab there, and the bot's
 * workspace opens here.
 *
 * An Orca that takes too long is told to the person, and nothing more is opened then, nor once
 * `superseded` by a later press: the chat already asked for may still show, and another would hide it.
 */
export async function openChat(
  runner: Runner,
  open: OpenWorkspace,
  { chatId, bot }: { chatId: string; bot: string },
  groups: readonly StoredGroup[] = [],
  environment: Environment = null,
  list?: ListWorkspaces,
  { withinMs = OPEN_WITHIN_MS, superseded }: { withinMs?: number; superseded?: () => boolean } = {}
): Promise<{ opened: boolean; reason?: string }> {
  // the CLI would take it for a flag
  if (chatId.startsWith('-')) throw new Error('not a chat id')
  let late = false
  const stillWanted = () => {
    if (late || superseded?.()) throw new Error('nothing more to open')
  }
  const ask: Runner = async (args) => {
    stillWanted()
    return runner(args)
  }
  const show = async (workspaceId: string | null | undefined): Promise<boolean> => {
    if (!workspaceId) return false
    const id = environment ? await localWorkspaceId(workspaceId, list) : workspaceId
    stillWanted()
    return open(id).then(
      () => true,
      () => false
    )
  }
  const bringUp = (id: string): Promise<boolean> =>
    cli(
      ask,
      onServer(['bot', 'chats', 'open', id, '--bot', bot, ...(environment ? [] : ['--focus'])], environment)
    ).then(
      () => true,
      () => false
    )
  let cause: unknown
  const opening = async (): Promise<boolean> => {
    // a group whose home is gone falls back to the chat itself
    if (await show(groups.find((group) => group.sessionIds.includes(chatId))?.workspaceId)) return true
    const broughtUp = await bringUp(chatId)
    if (broughtUp && !environment) return true
    // either list can be enough on its own: why one failed is told only when nothing opened
    const unread = (error: unknown) => {
      cause ??= error
      return []
    }
    const [agents, chats] = await Promise.all([
      cli<{ agents?: AgentRow[] }>(ask, onServer(['agent', 'list'], environment)).then(
        ({ agents }) => agents ?? [],
        unread
      ),
      cli<{ chats?: ChatRow[] }>(ask, onServer(['bot', 'chats', '--bot', bot], environment)).then(
        ({ chats }) => chats ?? [],
        unread
      )
    ])
    const workspaceOf = (id: unknown): string | undefined => {
      const workspaceId = agents.find((agent) => agent.orcaSessionId === id)?.worktreeId
      return typeof workspaceId === 'string' ? workspaceId : undefined
    }
    // a bot shared with a team has a Home Chat per person: only the owner's is theirs
    const home = chats.find(
      (chat) => chat.home === true && chat.closed !== true && (chat.homeOf === undefined || chat.homeOf === 'owner')
    )?.id
    const own = workspaceOf(chatId)
    // its tab is in the bot's home, the same workspace as the Home Chat's
    if (broughtUp) return show(own ?? workspaceOf(home))
    // a folder can be another bot's home; a Git worktree is where a bot's helper works
    const ofThisBot = !own?.startsWith('folder:') || chats.some((chat) => chat.id === chatId)
    if (ofThisBot && (await show(own))) return true
    if (typeof home !== 'string' || home === chatId) return false
    return (!environment && (await bringUp(home))) || show(workspaceOf(home))
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<{ opened: boolean; reason: string }>((resolve) => {
    timer = setTimeout(() => {
      late = true
      resolve({ opened: false, reason: t().chatSlow })
    }, withinMs)
  })
  const answer = opening().then((opened) => {
    if (opened) return { opened }
    if (cause) throw cause
    return { opened, reason: t().noChatToOpen(bot) }
  })
  return Promise.race([answer, tooLong]).finally(() => clearTimeout(timer))
}

/** Snoozes kept by this plugin, by item key, with the time each one ends. */
export type Snoozes = Record<string, number>

/** This panel's snoozes on top of Orca's: the later date holds, an ended one is ignored. */
export function withSnoozes(board: Board, snoozes: Snoozes, now: number): Board {
  const snoozedHere: string[] = []
  const items = board.items.map((item) => {
    const until = snoozes[itemKey(item)]
    if (typeof until !== 'number' || until <= now) return item
    snoozedHere.push(itemKey(item))
    return { ...item, snoozedUntil: Math.max(until, item.snoozedUntil ?? 0) }
  })
  return { ...board, items, snoozedHere }
}

/** Answers sent from this panel, by item key: the question they answered and when they left. */
export type Answered = Record<string, { question: string; at: number }>

/**
 * An item whose current question this panel already answered waits on its bot, not on you, until
 * the bot moves it or asks something else; then the record no longer matches and is ignored.
 */
export function withAnswers(board: Board, answered: Answered): Board {
  const items = board.items.map((item) => {
    const sent = answered[itemKey(item)]
    if (!sent || item.status !== 'needs_you' || item.questionId === null || sent.question !== item.questionId)
      return item
    return {
      ...item,
      status: 'waiting' as const,
      answeredAt: sent.at,
      waitsOn: t().readingYourAnswer(item.bot, t().time(sent.at))
    }
  })
  return { ...board, items }
}

/** What waits on you now: the items that ask for you, less those set aside. */
export function waitingOnYou(board: Board, now: number): BotItem[] {
  return board.items.filter((item) => item.status === 'needs_you' && !isSnoozed(item, now))
}

/** The status bar item: a count you can read at a glance, coloured only when something waits. */
export function attentionLine(
  waiting: readonly BotItem[],
  unread: readonly string[] = []
): {
  text: string
  tone: 'neutral' | 'warning'
  tooltip: string
} {
  const bots = new Set(waiting.map((item) => item.bot)).size
  // a bot that could not be read may hold more: the count says it is a floor
  const partial = unread.length ? '+' : ''
  const missing = unread.length ? `\n${t().unreadable(unread)}` : ''
  if (!waiting.length) return { text: `Bots 0${partial}`, tone: 'neutral', tooltip: t().tooltipNothing(missing) }
  return {
    text: `Bots ${waiting.length}${partial}`,
    tone: 'warning',
    tooltip: t().tooltipWaiting(t().needYou(waiting.length), bots > 1 ? t().acrossBots(bots) : '', missing)
  }
}

/** The status bar item when no read succeeds: it says so instead of keeping a count it cannot vouch for. */
export const failedLine = (reason: string) => ({
  text: 'Bots !',
  tone: 'neutral' as const,
  tooltip: t().tooltipFailed(reason)
})

/** What newly waits on you since the last read; the first read only sets what is already known. */
export function arrivals(known: ReadonlyMap<string, string> | null, waiting: readonly BotItem[]): BotItem[] {
  return known === null ? [] : waiting.filter((item) => !known.has(itemKey(item)))
}

/**
 * What the next read compares against: what waits now, plus what an unreadable bot had, so its
 * items do not all read as new once it answers again.
 */
export function nextKnown(
  known: ReadonlyMap<string, string> | null,
  waiting: readonly BotItem[],
  unread: readonly string[]
): Map<string, string> {
  const next = new Map(waiting.map((item) => [itemKey(item), item.bot] as const))
  for (const [key, bot] of known ?? []) if (unread.includes(bot)) next.set(key, bot)
  return next
}

/** One notification for one arrival, a single summary for several. */
export function notificationOf(items: readonly BotItem[]): { title: string; body: string } | null {
  if (!items.length) return null
  if (items.length === 1) return { title: t().notifyOne(items[0]!.bot), body: `${items[0]!.number} ${items[0]!.title}` }
  const bots = [...new Set(items.map((item) => item.bot))]
  return { title: t().notifyMany(items.length), body: bots.join(', ') }
}

/** What a read changed, without the time it was made: a panel hears of a change, not of every read. */
const fingerprint = (board: Board) => JSON.stringify([board.items, board.failures, board.snoozedHere, board.groups])

/** Shows this plugin's panel: no host method does, so the CLI opens it by the key Orca gave the plugin. */
async function openPanel(runner: Runner): Promise<void> {
  const { plugins } = await cli<{ plugins?: { pluginKey?: unknown }[] }>(runner, onServer(['plugin', 'list'], null))
  const key = plugins?.map((plugin) => plugin.pluginKey).find((k) => typeof k === 'string' && k.endsWith('.bot-inbox'))
  if (typeof key === 'string')
    await runner([...onServer(['plugin', 'open', key, '--panel', 'bot-inbox'], null), '--json'])
}

const POLL_MS = 45_000
/** An agent's status moves in bursts: one read once the burst settles. */
const SETTLE_MS = 3_000
const FRESH_MS = 15_000
const SNOOZES_KEY = 'snoozes'
const ANSWERS_KEY = 'answers'
const STATUS_ITEM = 'needs-you'

export default function activate(orca: OrcaWorkerApi): void {
  let latest: Board | null = null
  // as the CLI read it: a snooze removed must not keep the date it put on the item
  let latestRead: Board | null = null
  let shown = ''
  let known: Map<string, string> | null = null
  // true once a read begun with the setting on has learned what already waits
  let notifying = false
  // two panels, the timer, or a timed-out request retried, share the read already running
  let inFlight: Promise<Board> | null = null
  // as the last read found them: where a group's room opens is never sent to the panel
  let groups: StoredGroup[] = []

  async function answered(): Promise<Answered> {
    return storedByItem(await orca.storage.get(ANSWERS_KEY).catch(() => null))
  }

  async function snoozes(): Promise<Snoozes> {
    return storedByItem(await orca.storage.get(SNOOZES_KEY).catch(() => null))
  }

  const wantsNotifications = async () => (await orca.settings.get('notifications').catch(() => undefined)) === true

  /** Applies the snoozes, updates the count, notifies what is new when asked to, and tells the panels of a change. */
  async function publish(raw: Board): Promise<Board> {
    const now = Date.now()
    latestRead = raw
    const board = withAnswers(withSnoozes(raw, await snoozes(), now), await answered())
    latest = board
    const waiting = waitingOnYou(board, now)
    const unread = board.failures.map((failure) => failure.bot)
    await orca.host
      .call('statusBar.update', { id: STATUS_ITEM, ...attentionLine(waiting, unread) })
      .catch(() => undefined)
    const note = notificationOf(arrivals(known, waiting))
    known = nextKnown(known, waiting, unread)
    if (note && notifying && (await wantsNotifications()))
      await orca.host.call('notifications.show', note).catch(() => undefined)
    const print = fingerprint(board)
    if (print !== shown) {
      shown = print
      orca.panels.post('board.changed', board)
    }
    return board
  }

  function read(): Promise<Board> {
    // a read of the groups that fails keeps the last ones, so a moment's lock does not clear the filter
    inFlight ??= wantsNotifications()
      .then(async (wanted) => {
        // even if this read fails: what comes while the setting is off is no news once it is back on
        notifying &&= wanted
        const raw = await loadBoard(orcaCli, () =>
          storedGroups().then(
            (found) => (groups = found),
            () => groups
          )
        )
        const board = await publish(raw)
        notifying = wanted
        return board
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  const log = (error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    orca.log(`read failed: ${reason}`)
    void orca.host.call('statusBar.update', { id: STATUS_ITEM, ...failedLine(reason) }).catch(() => undefined)
  }
  // the Language setting picks the strings the worker writes (deadlines, status bar, notifications,
  // answers to bots): read it before the first read, and read the bots again when it changes
  const applyLanguage = async () =>
    setLanguage(resolveLanguage(await orca.settings.get('language').catch(() => undefined)))
  void applyLanguage()
    .then(() => read())
    .catch(log)
  orca.settings.onDidChange(() => {
    void applyLanguage()
      // a read already running began with the old settings: joining it would leave the new ones unread
      .then(() => inFlight?.catch(() => undefined))
      .then(() => read())
      .catch(log)
  })
  setInterval(() => void read().catch(log), POLL_MS)
  let settle: ReturnType<typeof setTimeout> | undefined
  orca.events.on('agent.status.changed', () => {
    clearTimeout(settle)
    settle = setTimeout(() => void read().catch(log), SETTLE_MS)
  })

  orca.commands.register('bot-inbox.open', () => openPanel(orcaCli))
  orca.panels.handle('board.load', () => (latest && Date.now() - latest.loadedAt < FRESH_MS ? latest : read()))
  orca.panels.handle('item.answer', async ({ number, answers, questionId, ...at }) => {
    const environment = serverOf(at)
    const key = itemKey({ server: environment, number })
    const sent = await answered()
    const result = await answerItem(
      orcaCli,
      number,
      answers,
      sent[key]?.question ?? null,
      environment,
      at.bot,
      questionId
    )
    if (result.sent && result.question) {
      // only what still matches an open question is kept, so the store never grows
      const open = new Map((latestRead?.items ?? []).map((item) => [itemKey(item), item.questionId]))
      const kept = Object.fromEntries(
        Object.entries(sent).filter(([other, entry]) => open.get(other) === entry.question)
      )
      kept[key] = { question: result.question, at: Date.now() }
      await orca.storage.set(ANSWERS_KEY, kept)
      if (latestRead) await publish(latestRead)
    }
    // the panels still show the question it replaced: a read already running may have begun before the change
    if (result.changed)
      void Promise.resolve(inFlight?.catch(() => undefined))
        .then(() => read())
        .catch(log)
    // the bot picks it up within seconds: read again soon so the card leaves Needs you
    if (result.sent) setTimeout(() => void read().catch(log), SETTLE_MS)
    return result
  })
  orca.panels.handle('item.snooze', async ({ number, until, ...at }) => {
    const key = itemKey({ server: serverOf(at), number })
    const now = Date.now()
    // ended snoozes are dropped as the next one is written, so the store never grows
    const kept = Object.fromEntries(Object.entries(await snoozes()).filter(([, end]) => end > now))
    if (until === null || until <= now) {
      delete kept[key]
      // brought back by hand, it is no news: only a snooze reaching its day notifies
      known?.set(key, at.bot)
    } else kept[key] = until
    await orca.storage.set(SNOOZES_KEY, kept)
    return latestRead ? publish(latestRead) : read()
  })
  orca.panels.handle('bot.avatar', async ({ bot }) => ({ src: await avatarOf(bot) }))
  orca.panels.handle('item.show', async ({ number, ...at }) => showItem(orcaCli, number, serverOf(at)))
  orca.panels.handle('item.image', async ({ number, questionId, index, ...at }) => ({
    // refused rather than failed: the panel asks again only when the worker itself went away
    image: await imageOf(orcaCli, number, questionId, index, serverOf(at)).catch(() => null)
  }))
  let presses = 0
  orca.panels.handle('chat.open', async ({ chatId, ...at }) => {
    const press = ++presses
    return openChat(
      orcaCli,
      (workspaceId) => orca.host.call('workspace.open', { workspaceId }),
      { chatId, bot: at.bot },
      groups,
      serverOf(at),
      async () => (await orca.host.call('workspace.list', undefined)).workspaces,
      { superseded: () => press !== presses }
    )
  })
  orca.panels.handle('item.focus', (request) => {
    const { number, server, open = [], unfold } = request
    orca.panels.post('item.focus', { number, server, open, unfold })
    return { posted: true }
  })
}
