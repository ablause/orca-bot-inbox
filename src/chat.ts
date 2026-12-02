// A bot's own chat, as `orca agent read` gives it, reduced to what the panel shows, and the message
// the person sends into it with `orca agent send`. No DOM and no CLI here: tested in Node.
import { t } from './i18n'

/** One line of the chat: what you wrote, what the bot answered, mail from another agent, or tools it ran. */
export type ChatLine =
  | { role: 'you' | 'bot'; text: string }
  | { role: 'mail'; from: string; subject: string | null; text: string }
  | { role: 'tools'; count: number }

/** The chat the panel shows for a bot: null `chatId` when the bot has none open in Orca. */
export type BotChat = {
  bot: string
  chatId: string | null
  /** `working` while a turn runs, `done` when it ended, null when Orca does not say. */
  state: 'working' | 'done' | null
  lines: ChatLine[]
}

/** A row of `orca agent list`, as far as the panel reads it. */
export type AgentRow = {
  orcaSessionId?: unknown
  kind?: unknown
  workspace?: unknown
  worktreeId?: unknown
  updatedAt?: unknown
  title?: unknown
}

const GROUP_MEMBER = 'bot-group-member-'
const MAX_TEXT = 6000
/** What a bot writes when a message needs no reply: nothing to show. */
const SILENT = 'NO_REPLY'

/**
 * The bot's own chat: the newest chat in its home workspace, a group chat's copy of the bot only when
 * it has no other. Matched by the home's id, else by the workspace's name, which is the bot's.
 */
export function botChatId(agents: readonly AgentRow[], bot: string, homeId: string | null): string | null {
  const chats = agents
    .filter(
      (agent) =>
        agent.kind === 'chat' &&
        typeof agent.orcaSessionId === 'string' &&
        ((homeId !== null && agent.worktreeId === homeId) || agent.workspace === bot)
    )
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
  const own = chats.find((agent) => !(agent.orcaSessionId as string).startsWith(GROUP_MEMBER))
  return ((own ?? chats[0])?.orcaSessionId as string | undefined) ?? null
}

/**
 * Where an answer to an item goes: the item's own chat when it is a plain chat Orca lists, else the
 * bot's own chat. A group chat's session takes mail only from the group's members, so never that.
 */
export function answerChatId(
  agents: readonly AgentRow[],
  bot: string,
  itemChat: string | null,
  homeId: string | null
): string | null {
  const listed = agents.some((agent) => agent.kind === 'chat' && agent.orcaSessionId === itemChat)
  if (itemChat && listed && !itemChat.startsWith(GROUP_MEMBER)) return itemChat
  const own = botChatId(agents, bot, homeId)
  return own && !own.startsWith(GROUP_MEMBER) ? own : null
}

/** Session ids to the names Orca shows for them, so mail says which bot sent it. */
export function sessionNames(agents: readonly AgentRow[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const agent of agents)
    if (typeof agent.orcaSessionId === 'string' && typeof agent.title === 'string')
      names.set(agent.orcaSessionId.toLowerCase(), agent.title)
  return names
}

const cut = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text)

/** Mail between agents opens with a `──── From: … ────` line and a `Subject:` line. */
function mailOf(text: string, names: ReadonlyMap<string, string>): ChatLine | null {
  const head = /^─+\s*From:\s*(.*?)\s*─+\s*(?:\n|$)/.exec(text)
  if (!head) return null
  const sender = head[1] ?? ''
  const session = /orca_session_id:([0-9a-z-]+)/i.exec(sender)?.[1]?.toLowerCase()
  const from = (session && names.get(session)) || sender.split(/\s+\(/)[0] || '?'
  let rest = text.slice(head[0].length)
  const subject = /^Subject:\s*(.*)(?:\n|$)/.exec(rest)
  if (subject) rest = rest.slice(subject[0].length)
  return {
    role: 'mail',
    from,
    subject: subject?.[1]?.trim() || null,
    text: cut(rest.trim())
  }
}

/** The chat's entries in order, tools run in a row counted as one line. */
export function chatLines(entries: readonly unknown[], names: ReadonlyMap<string, string> = new Map()): ChatLine[] {
  const lines: ChatLine[] = []
  for (const raw of entries) {
    const entry = (raw ?? {}) as {
      kind?: unknown
      role?: unknown
      text?: unknown
    }
    if (entry.kind === 'tool') {
      const last = lines.at(-1)
      if (last?.role === 'tools') lines[lines.length - 1] = { role: 'tools', count: last.count + 1 }
      else lines.push({ role: 'tools', count: 1 })
      continue
    }
    if (entry.kind !== 'message' || typeof entry.text !== 'string') continue
    const text = entry.text.trim()
    if (!text || text === SILENT) continue
    if (entry.role === 'assistant') lines.push({ role: 'bot', text: cut(text) })
    else if (entry.role === 'user') lines.push(mailOf(text, names) ?? { role: 'you', text: cut(text) })
  }
  return lines
}

export const MAX_MESSAGE = 8000
// control characters would break the chat's reading of the message; new lines and tabs stay
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()

/**
 * What goes into the chat: the person's text, said to be about an item when one is picked. A command
 * (`/compact`) goes as typed, since a prefix would stop the chat reading it as one.
 */
export function composeMessage(text: string, item: { number: number; title: string } | null): string {
  const body = clean(text).slice(0, MAX_MESSAGE)
  if (!body || !item || body.startsWith('/')) return body
  return `${t().panel.chat.aboutItem(item.number, item.title)}\n${body}`
}
