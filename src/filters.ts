// The filter a view keeps: one bot, item statuses, the bots' agent states and words of the title.
// Facets combine (all must match); within a facet any picked value matches. No DOM: tested in Node.
import type { BotItem, BotLive, ItemStatus } from './protocol'

/** What a bot's agents are doing: `asking` waits on you, `done` covers idle and no agent. */
export type AgentState = 'working' | 'asking' | 'done'

export type ItemFilter = {
  bot: string | null
  statuses: ItemStatus[]
  states: AgentState[]
  text: string
}

export const STATUS_KEYS: readonly ItemStatus[] = ['needs_you', 'in_progress', 'waiting', 'planned']
export const STATE_KEYS: readonly AgentState[] = ['working', 'asking', 'done']
export const NO_FILTER: ItemFilter = {
  bot: null,
  statuses: [],
  states: [],
  text: ''
}
const MAX_TEXT = 200

/** The storage key of the filters, one per view: a group's id, or `all`. */
export const FILTERS_KEY = 'filters'
export const viewKey = (group: string | null): string => group ?? 'all'

export function agentState(live: BotLive | undefined): AgentState {
  if (live?.state === 'working') return 'working'
  if (live?.state === 'asking') return 'asking'
  return 'done'
}

/** The facets beyond the bot, which the filter bar counts and clears. */
export const activeFacets = (filter: ItemFilter): number =>
  filter.statuses.length + filter.states.length + (filter.text.trim() ? 1 : 0)

// accents and case do not count: "deploiement" finds "Déploiement"
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

/** Every word typed is in the title, or the item's number is typed (`42` or `#42`). */
export function titleMatches(item: Pick<BotItem, 'number' | 'title'>, text: string): boolean {
  const words = fold(text).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  if (words.length === 1 && words[0]?.replace(/^#/, '') === String(item.number)) return true
  const title = fold(item.title)
  return words.every((word) => title.includes(word))
}

type Facet = 'bot' | 'status' | 'state' | 'text'

function matches(
  item: BotItem,
  filter: ItemFilter,
  live: Readonly<Record<string, BotLive>>,
  skip: Facet | null = null
): boolean {
  if (skip !== 'bot' && filter.bot !== null && item.bot !== filter.bot) return false
  if (skip !== 'status' && filter.statuses.length && !filter.statuses.includes(item.status)) return false
  if (skip !== 'state' && filter.states.length && !filter.states.includes(agentState(live[item.bot]))) return false
  return skip === 'text' || titleMatches(item, filter.text)
}

export function filterItems(
  items: readonly BotItem[],
  filter: ItemFilter,
  live: Readonly<Record<string, BotLive>>
): BotItem[] {
  return items.filter((item) => matches(item, filter, live))
}

export type FacetCounts = {
  statuses: Record<ItemStatus, number>
  states: Record<AgentState, number>
}

/** What each value would show with the other facets kept: a count never hides behind its own facet. */
export function facetCounts(
  items: readonly BotItem[],
  filter: ItemFilter,
  live: Readonly<Record<string, BotLive>>
): FacetCounts {
  const statuses = { needs_you: 0, in_progress: 0, waiting: 0, planned: 0 }
  const states = { working: 0, asking: 0, done: 0 }
  for (const item of items) {
    if (matches(item, filter, live, 'status')) statuses[item.status] += 1
    if (matches(item, filter, live, 'state')) states[agentState(live[item.bot])] += 1
  }
  return { statuses, states }
}

/** Picks a value of a facet, or drops it when picked already. */
export const toggleIn = <T>(list: readonly T[], value: T): T[] =>
  list.includes(value) ? list.filter((other) => other !== value) : [...list, value]

/** A stored filter, checked: anything unknown is dropped rather than trusted. */
export function readFilter(stored: unknown): ItemFilter {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  const list = <T extends string>(value: unknown, known: readonly T[]): T[] =>
    Array.isArray(value) ? known.filter((key) => value.includes(key)) : []
  return {
    bot: typeof raw.bot === 'string' && raw.bot ? raw.bot : null,
    statuses: list(raw.statuses, STATUS_KEYS),
    states: list(raw.states, STATE_KEYS),
    text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT) : ''
  }
}

/** Every view's stored filter, checked; a view left with no filter is not kept. */
export function readFilters(stored: unknown): Record<string, ItemFilter> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  const filters: Record<string, ItemFilter> = {}
  for (const [key, value] of Object.entries(stored)) {
    const filter = readFilter(value)
    if (filter.bot !== null || activeFacets(filter)) filters[key] = filter
  }
  return filters
}
