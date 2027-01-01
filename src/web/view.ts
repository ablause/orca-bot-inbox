// What the panel draws, computed from the board and the person's choices, with no DOM: tested in Node.
import { ageLabel, applyFilters, choices, groupItems, isSnoozed, needsYou, whenLabel } from '../items'
import { language, t } from '../i18n'

export { isSnoozed }
import { plainText } from '../detail'
import type { Board, BotItem, Decision, FocusRequest, ImageSize, ItemDetail, ItemStatus, LinkedPr } from '../protocol'

/** Rows shown before "Show N more": more for what waits on you, so the folded headers stay near. */
export const ROW_CAP = 6
export const NEEDS_YOU_CAP = 10
export const DEFAULT_OPEN: GroupKey[] = ['needs_you', 'in_progress']

/** The item a request to show one names, if it is still open. */
export function focusedItem(items: readonly BotItem[], { number, server }: FocusRequest): BotItem | undefined {
  const numbered = items.filter((item) => item.number === number)
  return numbered.find((item) => item.server === (server ?? null)) ?? (server === undefined ? numbered[0] : undefined)
}

/** A status group, or the items set aside until a later day, whatever their status. */
export type GroupKey = ItemStatus | 'snoozed'

/** The board with each bot's mascot, a data URL keyed by bot name, as the panel fetched them one by one. */
export type ShownBoard = Board & { avatars: Record<string, string> }

export type Choices = {
  /** The bot the list is narrowed to; never set with a group. */
  bot: string | null
  /** The group, by id, whose members' items the list is narrowed to; never set with a bot. */
  group: string | null
  open: GroupKey[]
  uncapped: GroupKey[]
}

export type BotChip = { name: string; avatar: string | null; needsYou: number; open: number }

/** A group's tile: its members' faces, in the group's order, and what their items add up to. */
export type GroupChip = {
  id: string
  name: string
  members: { name: string; avatar: string | null }[]
  needsYou: number
  open: number
}

export type GroupView = {
  status: GroupKey
  label: string
  count: number
  open: boolean
  rows: BotItem[]
  hidden: number
  /** Unfolded past its cap, so "Show less" can fold it back. */
  canCollapse: boolean
}

export type View = {
  headline: string | null
  since: string | null
  bots: BotChip[]
  bot: string | null
  teams: GroupChip[]
  /** The group the list is narrowed to, by id. */
  team: string | null
  groups: GroupView[]
  empty: 'none' | 'filtered' | null
}

/** The bots in the strip: those with something waiting on you first, then by name. */
function botChips(board: ShownBoard): BotChip[] {
  return choices(board.items.map((item) => item.bot))
    .map((name) => {
      const own = board.items.filter((item) => item.bot === name)
      return {
        name,
        avatar: board.avatars[name] ?? null,
        needsYou: waitsOnYou(own, board.loadedAt),
        open: own.length
      }
    })
    .sort((a, b) => b.needsYou - a.needsYou || a.name.localeCompare(b.name, language()))
}

const waitsOnYou = (items: readonly BotItem[], now: number) =>
  items.filter((item) => item.status === 'needs_you' && !isSnoozed(item, now)).length

/** The groups in the strip, in the sidebar's order: those whose members hold an open item. */
function groupChips(board: ShownBoard): GroupChip[] {
  return board.groups.flatMap((group) => {
    const own = board.items.filter((item) => group.members.includes(item.bot))
    if (!own.length) return []
    return [
      {
        id: group.id,
        name: group.name,
        members: group.members.map((name) => ({ name, avatar: board.avatars[name] ?? null })),
        needsYou: waitsOnYou(own, board.loadedAt),
        open: own.length
      }
    ]
  })
}

export function buildView(board: ShownBoard, chosen: Choices): View {
  const bots = botChips(board)
  const teams = groupChips(board)
  // a stored choice whose bot or group left the board falls back to all, instead of hiding everything
  const bot = chosen.bot !== null && bots.some((chip) => chip.name === chosen.bot) ? chosen.bot : null
  const chosenTeam = bot === null ? teams.find((chip) => chip.id === chosen.group) : undefined
  const team = chosenTeam?.id ?? null
  const now = board.loadedAt
  const filtered = applyFilters(board.items, {
    bots: bot !== null ? [bot] : chosenTeam ? chosenTeam.members.map((member) => member.name) : null
  })
  const shown = filtered.filter((item) => !isSnoozed(item, now))
  const snoozed = filtered
    .filter((item) => isSnoozed(item, now))
    .sort((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0) || a.number - b.number)
  const { count, oldestAt } = needsYou(shown)
  const waitingBots = new Set(shown.filter((item) => item.status === 'needs_you').map((item) => item.bot)).size
  const sections: { status: GroupKey; label: string; items: BotItem[] }[] = [
    ...groupItems(shown),
    ...(snoozed.length ? [{ status: 'snoozed' as const, label: t().snoozedGroup, items: snoozed }] : [])
  ]
  const groups = sections.map((group) => {
    const uncapped = chosen.uncapped.includes(group.status)
    const cap = group.status === 'needs_you' ? NEEDS_YOU_CAP : ROW_CAP
    const rows = uncapped ? group.items : group.items.slice(0, cap)
    return {
      status: group.status,
      label: group.label,
      count: group.items.length,
      open: chosen.open.includes(group.status),
      rows,
      hidden: group.items.length - rows.length,
      canCollapse: uncapped && group.items.length > cap
    }
  })
  const strings = t()
  const everyBot = `${strings.needYou(count)}${waitingBots > 1 ? strings.acrossBots(waitingBots) : ''}`
  return {
    headline:
      count === 0
        ? null
        : bot !== null
          ? strings.forBot(bot, strings.needYou(count))
          : chosenTeam
            ? strings.forBot(chosenTeam.name, everyBot)
            : everyBot,
    since:
      oldestAt === null
        ? null
        : now - oldestAt < 7 * 86_400_000
          ? strings.oldestFor(ageLabel(oldestAt, now))
          : strings.oldestSince(whenLabel(oldestAt, now)),
    bots,
    bot,
    teams,
    team,
    groups,
    empty: groups.length ? null : board.items.length ? 'filtered' : 'none'
  }
}

/** What a row says it waits on: the bot's question, else its waits-on note. */
export function askOf(item: BotItem): string | null {
  return item.question ?? (item.waitsOn ? t().waitsOn(item.waitsOn) : null)
}

export const moreLabel = (hidden: number) => t().more(hidden)

/** What a linked pull request needs, worst first: `rank` orders them, `tone` colours the chip. */
export function prSummary(pr: LinkedPr): { label: string; tone: '' | 'danger' | 'success' | 'muted'; rank: number } {
  const labels = t().pr
  if (pr.state === 'open' && pr.checks === 'failure') return { label: labels.failing, tone: 'danger', rank: 0 }
  if (pr.state === 'open' && pr.checks === 'pending') return { label: labels.running, tone: '', rank: 1 }
  if (pr.state === 'open')
    return { label: pr.checks === 'success' ? labels.passed : labels.open, tone: 'success', rank: 2 }
  if (pr.state === 'draft') return { label: labels.draft, tone: '', rank: 3 }
  if (pr.state === null) return { label: `#${pr.number}`, tone: '', rank: 4 }
  return { label: pr.state === 'merged' ? labels.merged : labels.closed, tone: 'muted', rank: 5 }
}

const MORNING_HOUR = 9

function morning(from: number, days: number): number {
  const date = new Date(from)
  date.setDate(date.getDate() + days)
  date.setHours(MORNING_HOUR, 0, 0, 0)
  return date.getTime()
}

/** Tomorrow, next Monday and a week from now, each at nine in the morning, local time. */
export function snoozeChoices(now: number): { label: string; until: number; name: string; when: string }[] {
  const weekday = new Date(now).getDay()
  const toMonday = (8 - weekday) % 7 || 7
  const strings = t().snooze
  const choices = [
    { label: strings.tomorrow, until: morning(now, 1) },
    { label: strings.monday, until: morning(now, toMonday) },
    { label: strings.week, until: morning(now, 7) }
  ]
  // on a Sunday Monday is tomorrow, on a Monday it is a week out: the first name of a day wins
  return choices
    .filter((choice, index) => choices.findIndex((other) => other.until === choice.until) === index)
    .map((choice) => ({ ...choice, name: strings.name(choice.until), when: strings.when(choice.until) }))
}

/** The images a question shows before the rest fold behind a count, as in Orca. */
const IMAGES_SHOWN = 5
/** The tallest a lone image stands in a card, Orca's own limit. */
export const IMAGE_HEIGHT = 218

/**
 * Which of a question's images the card draws, each with its place in the question, how many more
 * wait behind "+N", and how many can only be seen in the chat.
 */
export function shownImages(
  images: ItemDetail['images'],
  all: boolean
): { shown: { index: number; size: ImageSize }[]; more: number; hidden: number } {
  const readable = images.flatMap(({ size }, index) => (size ? [{ index, size }] : []))
  // a count standing for a single image would take the place of that image
  const shown = all || readable.length <= IMAGES_SHOWN + 1 ? readable : readable.slice(0, IMAGES_SHOWN)
  return { shown, more: readable.length - shown.length, hidden: images.length - readable.length }
}

/** The size a lone image is drawn at in a wide card: its own, or less to stay under the limit. */
export function fittedSize(size: ImageSize): ImageSize {
  const scale = Math.min(1, IMAGE_HEIGHT / size.height)
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) }
}

/** The replies a question lists before it points to the chat for the rest. */
const MAX_REPLIES = 5

/** A reply as the panel lists it, with its place among the ones the bot offered. */
export type ShownReply = { label: string; recommended: boolean; place: number }

/**
 * The replies a question shows, the recommended first, as Orca orders them; the others keep the bot's
 * order. All of them when it accepts several: one left to the chat could not be sent with the others.
 */
export function shownReplies({ replies, multi }: Decision): ShownReply[] {
  const placed = replies.map(({ label, recommended }, place) => ({ label: plainText(label), recommended, place }))
  const ordered = [...placed.filter((reply) => reply.recommended), ...placed.filter((reply) => !reply.recommended)]
  return multi ? ordered : ordered.slice(0, MAX_REPLIES)
}

/** What was picked for a question that accepts several replies, by their place, and the person's own words. */
export type Picked = { places: readonly number[]; own: string }

/** Every pick in the bot's order, then the person's words, joined as Orca writes such an answer; empty with neither. */
export function pickedReply({ replies }: Decision, { places, own }: Picked): string {
  const labels = replies.flatMap((reply, place) => (places.includes(place) ? [plainText(reply.label)] : []))
  return [...labels, own.trim()].filter(Boolean).join(', ')
}

/** A press in a card: when, where, and whether the keyboard made it. */
export type Press = { at: number; x: number; y: number; byKey: boolean }

/** Whether a press is the second click of a double click begun by the first: same hand, same spot, at once. */
export function isSecondClick(first: Press, press: Press): boolean {
  return (
    press.at - first.at <= 500 &&
    press.byKey === first.byKey &&
    (press.byKey || Math.hypot(press.x - first.x, press.y - first.y) < 10)
  )
}
