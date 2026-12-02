// What the panel draws, computed from the board and the person's choices, with no DOM: tested in Node.
import { activeFacets, type FacetCounts, facetCounts, filterItems, type ItemFilter, NO_FILTER } from '../filters'
import { ageLabel, choices, groupItems, isSnoozed, needsYou, whenLabel } from '../items'
import { language, t } from '../i18n'

export { isSnoozed }
import type { Board, BotItem, BotLive, GroupChat, ItemStatus, LinkedPr } from '../protocol'
import { botsIn, chatOf, childGroups, findGroup, groupPath, needsOf } from '../groups'

/** Rows shown before "Show N more": more for what waits on you, so the folded headers stay near. */
export const ROW_CAP = 6
export const NEEDS_YOU_CAP = 10
export const DEFAULT_OPEN: GroupKey[] = ['needs_you', 'in_progress']

/** A status group, or the items set aside until a later day, whatever their status. */
export type GroupKey = ItemStatus | 'snoozed'

/** The group chip that shows the bots in no group. */
export const UNGROUPED = '__ungrouped'

export type Choices = {
  /** A group id, UNGROUPED, or null for every bot. */
  group?: string | null
  bot: string | null
  open: GroupKey[]
  uncapped: GroupKey[]
  /** The statuses, agent states and title words the view is filtered by; the bot is `bot`. */
  filter?: Partial<Omit<ItemFilter, 'bot'>>
}

export type FilterView = {
  counts: FacetCounts
  /** Facets set beyond the bot. */
  active: number
  shown: number
  /** The items of the chosen group, or of every bot. */
  total: number
}

export type BotChip = { name: string; avatar: string | null; needsYou: number; open: number }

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

export type GroupChip = { id: string; name: string; red: number; orange: number }

export type GroupBar = {
  /** The groups from the top level down to the chosen one. */
  path: { id: string; name: string }[]
  /** The groups to pick next: those inside the chosen group, or the top level. */
  chips: GroupChip[]
}

export type View = {
  group: string | null
  groupBar: GroupBar
  /** Agents waiting on you in what is shown, in orange. */
  asking: BotLive[]
  orange: number
  /** The chosen group's Orca chat. */
  chat: GroupChat | null
  headline: string | null
  since: string | null
  bots: BotChip[]
  bot: string | null
  groups: GroupView[]
  filter: FilterView
  empty: 'none' | 'filtered' | null
}

/** The bots in the strip: those with something waiting on you first, then by name. */
function botChips(board: Board, scope: Set<string> | null): BotChip[] {
  return choices(board.items.map((item) => item.bot))
    .filter((name) => scope === null || scope.has(name))
    .map((name) => {
      const own = board.items.filter((item) => item.bot === name)
      return {
        name,
        avatar: board.avatars[name] ?? null,
        needsYou: own.filter((item) => item.status === 'needs_you' && !isSnoozed(item, board.loadedAt)).length,
        open: own.length
      }
    })
    .sort((a, b) => b.needsYou - a.needsYou || a.name.localeCompare(b.name, language()))
}

/** The bots in no group: every bot Orca lists, less those the person grouped. */
export function ungroupedBots(board: Board): string[] {
  const grouped = new Set(board.layout.groups.flatMap((g) => g.bots))
  const all = board.bots.length ? board.bots : choices(board.items.map((item) => item.bot))
  return all.filter((bot) => !grouped.has(bot))
}

function groupBar(board: Board, group: string | null): GroupBar {
  const layout = board.layout
  const away = (item: BotItem) => isSnoozed(item, board.loadedAt)
  const chip = (id: string, name: string, bots: string[]): GroupChip => ({
    id,
    name,
    ...needsOf(bots, board.items, board.live, away)
  })
  if (group === UNGROUPED) return { path: [{ id: UNGROUPED, name: t().panel.groups.ungrouped }], chips: [] }
  const chips = childGroups(layout, group).map((g) => chip(g.id, g.name, botsIn(layout, g.id)))
  const loose = group === null && layout.groups.length ? ungroupedBots(board) : []
  return {
    path: group === null ? [] : groupPath(layout, group).map((g) => ({ id: g.id, name: g.name })),
    chips: loose.length ? [...chips, chip(UNGROUPED, t().panel.groups.ungrouped, loose)] : chips
  }
}

export function buildView(board: Board, chosen: Choices): View {
  // a stored group that was deleted falls back to every bot
  const group =
    chosen.group === UNGROUPED || findGroup(board.layout, chosen.group ?? null) ? (chosen.group ?? null) : null
  const scope =
    group === null ? null : new Set(group === UNGROUPED ? ungroupedBots(board) : botsIn(board.layout, group))
  const bots = botChips(board, scope)
  // a stored choice whose bot left the board falls back to all, instead of hiding everything
  const bot = chosen.bot !== null && bots.some((chip) => chip.name === chosen.bot) ? chosen.bot : null
  const now = board.loadedAt
  const inScope = board.items.filter((item) => scope === null || scope.has(item.bot))
  const filter: ItemFilter = { ...NO_FILTER, ...chosen.filter, bot }
  const filtered = filterItems(inScope, filter, board.live)
  // agents waiting on you are an agent state of their own: other facets hide them
  const askingShown = !activeFacets(filter) || filter.states.includes('asking')
  const asking = Object.values(board.live)
    .filter(
      (live) =>
        askingShown && live.asking > 0 && (scope === null || scope.has(live.bot)) && (bot === null || live.bot === bot)
    )
    .sort((a, b) => (a.since ?? 0) - (b.since ?? 0))
  const chosenGroup = findGroup(board.layout, group)
  const shown = filtered.filter((item) => !isSnoozed(item, now))
  const snoozed = filtered
    .filter((item) => isSnoozed(item, now))
    .sort((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0) || a.number - b.number)
  // the header counts what needs you in the group or bot, whatever the other facets narrow the list to
  const awake = filterItems(inScope, { ...NO_FILTER, bot }, board.live).filter((item) => !isSnoozed(item, now))
  const { count, oldestAt } = needsYou(awake)
  const waitingBots = new Set(awake.filter((item) => item.status === 'needs_you').map((item) => item.bot)).size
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
      // a status picked in the filter, or a search, shows its rows rather than a folded header
      open:
        chosen.open.includes(group.status) ||
        filter.statuses.includes(group.status as ItemStatus) ||
        filter.text.trim() !== '',
      rows,
      hidden: group.items.length - rows.length,
      canCollapse: uncapped && group.items.length > cap
    }
  })
  const strings = t()
  return {
    group,
    groupBar: groupBar(board, group),
    asking,
    orange: asking.reduce((sum, live) => sum + live.asking, 0),
    chat: (chosenGroup && chatOf(chosenGroup, board.chats)) ?? null,
    headline:
      count === 0
        ? null
        : bot !== null
          ? strings.forBot(bot, strings.needYou(count))
          : `${strings.needYou(count)}${waitingBots > 1 ? strings.acrossBots(waitingBots) : ''}`,
    since:
      oldestAt === null
        ? null
        : now - oldestAt < 7 * 86_400_000
          ? strings.oldestFor(ageLabel(oldestAt, now))
          : strings.oldestSince(whenLabel(oldestAt, now)),
    bots,
    bot,
    groups,
    filter: {
      counts: facetCounts(inScope, filter, board.live),
      active: activeFacets(filter),
      shown: filtered.length,
      total: inScope.length
    },
    empty: groups.length || asking.length ? null : board.items.length ? 'filtered' : 'none'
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
