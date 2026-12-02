// The person's own groups of bots, and each bot's live agent status, with no DOM and no Orca calls: the
// worker and the panel both read it, and tests run it in Node. Bots are keyed by name, as items are.
import type { BotItem, BotLive, Group, GroupChat, Layout, LiveState } from './protocol'

export const EMPTY_LAYOUT: Layout = { groups: [] }

// ---------------------------------------------------------------- reading the layout

/** Whatever storage holds, as a layout that is safe to draw: no duplicates, no loops of parents. */
export function normalizeLayout(raw: unknown): Layout {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as Layout).groups)) return EMPTY_LAYOUT
  const seen = new Set<string>()
  const groups: Group[] = []
  for (const value of (raw as Layout).groups as unknown[]) {
    if (!value || typeof value !== 'object') continue
    const r = value as Record<string, unknown>
    if (typeof r.id !== 'string' || seen.has(r.id)) continue
    seen.add(r.id)
    groups.push({
      id: r.id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : 'Untitled group',
      parent: typeof r.parent === 'string' ? r.parent : null,
      bots: Array.isArray(r.bots) ? [...new Set(r.bots.filter((b): b is string => typeof b === 'string'))] : [],
      chat: typeof r.chat === 'string' ? r.chat : null
    })
  }
  return {
    groups: groups.map((g) => (g.parent && (!seen.has(g.parent) || hasLoop(groups, g.id)) ? { ...g, parent: null } : g))
  }
}

function hasLoop(groups: readonly Group[], id: string): boolean {
  const byId = new Map(groups.map((g) => [g.id, g]))
  const visited = new Set<string>()
  let at = byId.get(id)?.parent ?? null
  while (at) {
    if (at === id || visited.has(at)) return true
    visited.add(at)
    at = byId.get(at)?.parent ?? null
  }
  return false
}

export const findGroup = (layout: Layout, id: string | null): Group | undefined =>
  id === null ? undefined : layout.groups.find((g) => g.id === id)

/** The groups inside `parent` (null: the top level), in the person's order. */
export const childGroups = (layout: Layout, parent: string | null): Group[] =>
  layout.groups.filter((g) => g.parent === parent)

/** The group and every group nested in it. */
export function subtreeIds(layout: Layout, id: string): Set<string> {
  const out = new Set([id])
  for (let grew = true; grew;) {
    grew = false
    for (const g of layout.groups)
      if (g.parent && out.has(g.parent) && !out.has(g.id)) {
        out.add(g.id)
        grew = true
      }
  }
  return out
}

/** From the top level down to the group. */
export function groupPath(layout: Layout, id: string): Group[] {
  const path: Group[] = []
  const seen = new Set<string>()
  for (let g = findGroup(layout, id); g && !seen.has(g.id); g = findGroup(layout, g.parent)) {
    seen.add(g.id)
    path.unshift(g)
  }
  return path
}

/** The bots in the group and the groups nested in it, each once, in the person's order. */
export function botsIn(layout: Layout, id: string): string[] {
  const ids = subtreeIds(layout, id)
  const out: string[] = []
  for (const g of layout.groups) if (ids.has(g.id)) for (const b of g.bots) if (!out.includes(b)) out.push(b)
  return out
}

/** Every group, depth first in the person's order, with how deep it sits. */
export function flattenGroups(layout: Layout): { group: Group; depth: number }[] {
  const out: { group: Group; depth: number }[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const group of childGroups(layout, parent)) {
      out.push({ group, depth })
      walk(group.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

export const groupsOf = (layout: Layout, bot: string): Group[] => layout.groups.filter((g) => g.bots.includes(bot))

// ---------------------------------------------------------------- changing the layout (pure)

export const newGroupId = (now: number, rand: number) => `g-${now.toString(36)}-${Math.floor(rand * 1e6).toString(36)}`

export function addGroup(layout: Layout, id: string, name: string, parent: string | null): Layout {
  const clean = name.trim()
  if (!clean || findGroup(layout, id)) return layout
  const inside = findGroup(layout, parent) ? parent : null
  return {
    groups: [...layout.groups, { id, name: clean, parent: inside, bots: [], chat: null }]
  }
}

export function renameGroup(layout: Layout, id: string, name: string): Layout {
  const clean = name.trim()
  return clean
    ? {
        groups: layout.groups.map((g) => (g.id === id ? { ...g, name: clean } : g))
      }
    : layout
}

/** Nests the group inside `parent` (null: the top level), last there; never inside itself. */
export function setParent(layout: Layout, id: string, parent: string | null): Layout {
  const g = findGroup(layout, id)
  if (!g || g.parent === parent) return layout
  if (parent !== null && (!findGroup(layout, parent) || subtreeIds(layout, id).has(parent))) return layout
  return {
    groups: [...layout.groups.filter((x) => x.id !== id), { ...g, parent }]
  }
}

/** Moves the group to just before `before` (null: last) among its siblings, as a drop does. */
export function moveBefore(layout: Layout, id: string, before: string | null): Layout {
  const g = findGroup(layout, id)
  if (!g || id === before) return layout
  const target = findGroup(layout, before)
  if (before !== null && (!target || target.parent !== g.parent)) return layout
  const rest = layout.groups.filter((x) => x.id !== id)
  if (before === null) {
    const siblings = rest.filter((x) => x.parent === g.parent)
    const last = siblings.at(-1)
    const at = last ? rest.indexOf(last) + 1 : rest.length
    return { groups: [...rest.slice(0, at), g, ...rest.slice(at)] }
  }
  const at = rest.findIndex((x) => x.id === before)
  return { groups: [...rest.slice(0, at), g, ...rest.slice(at)] }
}

/** Deletes the group: its nested groups move up to its parent, its bots stay in their other groups. */
export function deleteGroup(layout: Layout, id: string): Layout {
  const g = findGroup(layout, id)
  if (!g) return layout
  return {
    groups: layout.groups.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent: g.parent } : x))
  }
}

export function setMember(layout: Layout, bot: string, groupId: string, on: boolean): Layout {
  return {
    groups: layout.groups.map((g) => {
      if (g.id !== groupId || g.bots.includes(bot) === on) return g
      return {
        ...g,
        bots: on ? [...g.bots, bot] : g.bots.filter((b) => b !== bot)
      }
    })
  }
}

export const setGroupChat = (layout: Layout, groupId: string, chat: string | null): Layout => ({
  groups: layout.groups.map((g) => (g.id === groupId ? { ...g, chat } : g))
})

// ---------------------------------------------------------------- live status

type AgentRow = {
  agent: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done'
  stateStartedAt: number
}
type WorkspaceRow = {
  id: string
  kind: string
  name: string
  path: string
  status?: { state?: string; unread?: boolean } | undefined
}

const BOTS_DIR = '/.orca/bots/'
export const isBotsFolder = (path: string) => path.replaceAll('\\', '/').includes(BOTS_DIR)

/** A bot's live state from its home, the folder workspace under ~/.orca/bots named after it. */
export function liveOf(bot: string, workspace: WorkspaceRow | undefined, agents: readonly AgentRow[]): BotLive {
  if (!workspace)
    return {
      bot,
      state: 'off',
      asking: 0,
      agents: [],
      since: null,
      workspaceId: null
    }
  const asking = agents.filter((a) => a.state === 'blocked' || a.state === 'waiting')
  const working = agents.filter((a) => a.state === 'working')
  const count = asking.length || (workspace.status?.state === 'permission' ? 1 : 0)
  let state: LiveState = 'off'
  let pick: readonly AgentRow[] = []
  if (count) [state, pick] = ['asking', asking]
  else if (working.length) [state, pick] = ['working', working]
  else if (agents.length) [state, pick] = ['done', agents]
  const times = pick.map((a) => a.stateStartedAt)
  return {
    bot,
    state,
    asking: count,
    agents: [...new Set(pick.map((a) => a.agent ?? 'agent'))],
    since: times.length ? (state === 'done' ? Math.max(...times) : Math.min(...times)) : null,
    workspaceId: workspace.id
  }
}

/** The bots' homes and the group chats (folders under ~/.orca/bots that belong to no bot). */
export function splitWorkspaces(
  bots: readonly string[],
  rows: readonly WorkspaceRow[]
): { homes: Map<string, WorkspaceRow>; chats: GroupChat[] } {
  const names = new Set(bots)
  const homes = new Map<string, WorkspaceRow>()
  const chats: GroupChat[] = []
  for (const row of rows) {
    if (row.kind !== 'folder' || !isBotsFolder(row.path)) continue
    if (names.has(row.name)) {
      if (!homes.has(row.name)) homes.set(row.name, row)
    } else
      chats.push({
        id: row.id,
        name: row.name,
        unread: row.status?.unread === true
      })
  }
  return { homes, chats }
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The chat the person linked to the group, else one named like it (Sales Team ~ Sales-Team). */
export function chatOf(group: Group, chats: readonly GroupChat[]): GroupChat | undefined {
  if (group.chat) return chats.find((c) => c.id === group.chat)
  const key = squash(group.name)
  return key ? chats.find((c) => squash(c.name) === key) : undefined
}

// ---------------------------------------------------------------- counts

/** Red: items that ask you. Orange: agents waiting on you. Each bot once, whatever its groups. */
export type Needs = { red: number; orange: number }

export function needsOf(
  bots: readonly string[] | null,
  items: readonly BotItem[],
  live: Readonly<Record<string, BotLive>>,
  isAway: (item: BotItem) => boolean
): Needs {
  const inScope =
    bots === null
      ? () => true
      : (
          (set) => (bot: string) =>
            set.has(bot)
        )(new Set(bots))
  const red = items.filter((i) => inScope(i.bot) && i.status === 'needs_you' && !isAway(i)).length
  const orange = Object.values(live)
    .filter((l) => inScope(l.bot))
    .reduce((sum, l) => sum + l.asking, 0)
  return { red, orange }
}

// ---------------------------------------------------------------- first run and suggestions

/** "Sales-Lead", "Sales Ops" -> "Sales"; a name with no separator has no prefix. */
export function botPrefix(name: string): string | null {
  const match = /^([A-Za-z0-9]{2,})[-_ ]/.exec(name.trim())
  return match ? match[1]!.toUpperCase() : null
}

/**
 * A starting layout: one group per name prefix two or more bots share, named and linked after the
 * group chat whose name starts the same way (Sales-Team for Sales-*). Every other bot stays out.
 */
export function suggestLayout(bots: readonly string[], chats: readonly GroupChat[]): Layout {
  const byPrefix = new Map<string, string[]>()
  for (const bot of bots) {
    const prefix = botPrefix(bot)
    if (prefix) byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), bot])
  }
  const groups: Group[] = []
  const used = new Set<string>()
  for (const [prefix, members] of byPrefix) {
    if (members.length < 2) continue
    const key = squash(prefix)
    const chat = chats.find((c) => !used.has(c.id) && squash(c.name).startsWith(key))
    if (chat) used.add(chat.id)
    groups.push({
      id: `g-${key}`,
      name: chat ? chat.name.replace(/[-_]+/g, ' ').trim() : prefix,
      parent: null,
      bots: members,
      chat: chat?.id ?? null
    })
  }
  return { groups }
}

/**
 * A chat to offer for a group that has none: one whose name starts like most of its bots' names,
 * and that no other group already shows.
 */
export function suggestChat(layout: Layout, id: string, chats: readonly GroupChat[]): GroupChat | undefined {
  const group = findGroup(layout, id)
  if (!group || chatOf(group, chats)) return undefined
  const taken = new Set(
    layout.groups
      .filter((g) => g.id !== id)
      .map((g) => chatOf(g, chats)?.id)
      .filter(Boolean)
  )
  const counts = new Map<string, number>()
  for (const bot of botsIn(layout, id)) {
    const prefix = botPrefix(bot)
    if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]).map(([prefix]) => squash(prefix))
  for (const key of ranked) {
    const chat = chats.find((c) => !taken.has(c.id) && squash(c.name).startsWith(key))
    if (chat) return chat
  }
  return undefined
}

/** One step left (-1) or right (1) among its siblings; the same layout at either end. */
export function moveBy(layout: Layout, id: string, step: -1 | 1): Layout {
  const group = findGroup(layout, id)
  if (!group) return layout
  const siblings = childGroups(layout, group.parent)
  const at = siblings.findIndex((g) => g.id === id)
  if (step === -1) return at > 0 ? moveBefore(layout, id, siblings[at - 1]!.id) : layout
  if (at === siblings.length - 1) return layout
  return moveBefore(layout, id, siblings[at + 2]?.id ?? null)
}

// ---------------------------------------------------------------- the group's faces

/** One face in a group's icon, in pixels of its slot; `more` is the "+N" face. */
export type Face = { key: string; bot: string | null; more: number; x: number; y: number; size: number; font: number }

// Orca's own layout for a bot group in its left sidebar (BotGroupFaces, in a 28 px slot): one
// face centred, two offset on a diagonal, three in a triangle, the third a "+N" past three bots.
const ONE = { x: 4, y: 4, size: 20, font: 11 }
const PAIR = [
  { x: 11, y: 0, size: 17, font: 10 },
  { x: 0, y: 10, size: 18, font: 10 }
]
const TRIO = [
  { x: 14, y: 0, size: 14, font: 8 },
  { x: 0, y: 3, size: 15, font: 9 },
  { x: 5, y: 15, size: 13, font: 8 }
]
/** The ring cut around a face where a later one overlaps it, as Orca draws it. */
export const FACE_GAP = 1.5

export function groupFaces(bots: readonly string[], slot = 28): Face[] {
  const [first, second, third] = bots
  if (!first) return []
  const scale = slot / 28
  const face = (spot: { x: number; y: number; size: number; font: number }, bot: string | null, more = 0): Face => ({
    key: bot ?? 'more',
    bot,
    more,
    x: spot.x * scale,
    y: spot.y * scale,
    size: spot.size * scale,
    font: spot.font * scale
  })
  if (!second) return [face(ONE, first)]
  if (!third) return [face(PAIR[0]!, second), face(PAIR[1]!, first)]
  return [
    face(TRIO[0]!, second),
    face(TRIO[1]!, first),
    bots.length === 3 ? face(TRIO[2]!, third) : face({ ...TRIO[2]!, font: TRIO[2]!.font - 1 }, null, bots.length - 2)
  ]
}

/** The CSS mask that cuts a face where the faces drawn after it overlap it. */
export function faceMask(face: Face, later: readonly Face[]): string | undefined {
  if (!later.length) return undefined
  return later
    .map((other) => {
      const radius = other.size / 2 + FACE_GAP
      const cx = other.x + other.size / 2 - face.x
      const cy = other.y + other.size / 2 - face.y
      return `radial-gradient(circle at ${cx}px ${cy}px, transparent ${radius}px, #000 ${radius + 0.5}px)`
    })
    .join(', ')
}

/**
 * The bots in the order a picker shows them for a group: its own bots first, then the bots whose
 * name starts like its bots' or its own name (Mkt-* for Marketing), then the rest, each in Orca's order.
 */
export function pickerOrder(layout: Layout, id: string, bots: readonly string[]): string[] {
  const group = findGroup(layout, id)
  if (!group) return [...bots]
  const members = group.bots.filter((bot) => bots.includes(bot))
  const prefixes = new Set(
    members
      .map(botPrefix)
      .filter((p): p is string => p !== null)
      .map(squash)
  )
  const name = squash(group.name)
  const likely = (bot: string) => {
    const prefix = botPrefix(bot)
    return prefix !== null && (prefixes.has(squash(prefix)) || name.startsWith(squash(prefix)))
  }
  const rest = bots.filter((bot) => !members.includes(bot))
  return [...members, ...rest.filter(likely), ...rest.filter((bot) => !likely(bot))]
}
