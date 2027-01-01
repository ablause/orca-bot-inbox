// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export type ItemStatus = 'needs_you' | 'in_progress' | 'waiting' | 'planned'

/** One open item of one bot, reduced to what the item itself already shows. */
export type BotItem = {
  bot: string
  /**
   * The paired Orca server the item was read on, null for this computer. Sent back with every
   * request about the item: its number, and its bot's name, can exist on two computers.
   */
  server: string | null
  number: number
  status: ItemStatus
  title: string
  /** The question the bot asked, when it asked one. */
  question: string | null
  /** What the item waits on, when it waits. */
  waitsOn: string | null
  /** The event of the question the bot asks now: an answer is tied to it, a new question is not. */
  questionId: string | null
  /** How many images the bot attached to that question: the row says so before it is answered. */
  images: number
  /**
   * The reply the bot recommends when it asks one question: what the row offers in one gesture. Null
   * for a question that accepts several replies, which one reply would only answer in part.
   */
  quickReply: { question: string; label: string } | null
  /** When an answer to that question left this panel, while the bot has not taken it yet. */
  answeredAt: number | null
  createdAt: number
  /** The chat the item belongs to, whose workspace a press opens. */
  chatId: string | null
  /** The bot group whose room the item was raised in, by id; null for one of the bot's own chats. */
  groupId: string | null
  /** The first deadline the title, question or waits-on note names, or null. */
  deadline: Deadline | null
  /** The pull requests the bot linked to the item, as Orca last checked them. */
  prs: LinkedPr[]
  /** Set aside until then, in Orca or in this panel; null when it is not. */
  snoozedUntil: number | null
}

/** A pull request linked to an item; Orca fills its state when it has checked it, else only the ref. */
export type LinkedPr = {
  repo: string
  number: number
  url: string
  title: string | null
  state: 'open' | 'draft' | 'merged' | 'closed' | null
  checks: 'success' | 'failure' | 'pending' | null
}

export type Deadline = {
  /** As the row shows it, in the panel's language: `Dec 1`, `Friday`, or `Le 27/11`, `Vendredi`. */
  label: string
  /** The day it names, or null for a word such as "échéance" that names none. */
  at: number | null
  /** Announced as a deadline ("avant le 20/11") and already past. */
  overdue: boolean
}

/**
 * One item to unfold, optionally with its description or history folds open. Without a server, the
 * number is this computer's item, else the first one a paired server has.
 */
export type FocusRequest = { number: number; server?: string | null; open?: ('detail' | 'history')[]; unfold?: boolean }

/** An image's size in pixels, as a browser draws it. */
export type ImageSize = { width: number; height: number }

/** An image as the panel receives it: a data URL, and the size of what it holds, smaller than the file's once shrunk. */
export type SentImage = ImageSize & { src: string }

/** One question the bot asks, with the replies it offers; `multi` when it accepts several of them. */
export type Decision = { question: string; replies: { label: string; recommended: boolean }[]; multi?: true }

export type ItemDetail = {
  /** The event of the question this was read with, null without one: replies answer that question only. */
  questionId: string | null
  /** What the bot asks, at most five, each with the replies it offers (the recommended one marked). */
  decisions: Decision[]
  /** Questions past the fifth, left to the chat. */
  moreDecisions: number
  /**
   * The images attached to the question, in order. The size is null for one the panel cannot show
   * (too large, neither PNG nor JPEG, gone, or on a paired server): it is seen in the chat.
   */
  images: { name: string; size: ImageSize | null }[]
  /** The text that explains the ask: the question's own prose, else the bot's latest comment. Markdown. */
  explanation: string | null
  /** The item's description, Markdown as the bot wrote it. */
  description: string | null
  /** The activity, newest first, without what the explanation already shows. */
  history: { at: number; who: 'owner' | 'bot'; text: string }[]
}

/** A bot group, as Orca's Bots sidebar lists it: its name and its members, by bot name, in order. */
export type BotGroup = { id: string; name: string; members: string[] }

export type Board = {
  items: BotItem[]
  /** Bots whose items could not be read, with why. */
  failures: { bot: string; reason: string }[]
  loadedAt: number
  /** The bot groups on this computer, in the sidebar's order. */
  groups: BotGroup[]
  /** Items this panel set aside, by key, which it can bring back; one set aside in Orca is only shown. */
  snoozedHere: string[]
}

declare module 'orca' {
  interface PluginRequests {
    /** Every open item of every bot on this computer, read through the `orca` CLI. */
    'board.load': { output: Board }
    /**
     * One bot's mascot as Orca draws it, as a data URL, or null for a bot without one. Each bot comes
     * in its own message: uploaded pictures weigh hundreds of kilobytes, and a panel message is capped at 1 MiB.
     */
    'bot.avatar': { input: { bot: string }; output: { src: string | null } }
    /** One item's full content, as `orca bot item show` gives it. */
    'item.show': { input: { number: number; bot: string; server: string | null }; output: ItemDetail }
    /**
     * One image of the question the panel shows, by its place in `ItemDetail.images`.
     * Null when it cannot be read, or when the bot has asked something else since. One per message,
     * for the same 1 MiB cap as the mascots.
     */
    'item.image': {
      input: { number: number; bot: string; server: string | null; questionId: string | null; index: number }
      output: { image: SentImage | null }
    }
    /** Shows the bot's workspace holding this chat, or the bot's Home Chat once this one is closed. */
    'chat.open': {
      input: { chatId: string; bot: string; server: string | null }
      output: { opened: boolean; reason?: string }
    }
    /** Unfolds one item in every open panel: what a command or `orca plugin dev request` uses to show it. */
    'item.focus': { input: FocusRequest; output: { posted: boolean } }
    /**
     * Sends the person's answers into the chat that owns the item, if the bot still asks `questionId`,
     * the question they were given to. `changed` when it asks another one: nothing was sent.
     */
    'item.answer': {
      input: {
        number: number
        answers: { question: string; reply: string }[]
        bot: string
        server: string | null
        questionId: string | null
      }
      output: { sent: boolean; reason?: string; changed?: true }
    }
    /** Sets an item aside until a time, or brings it back with null; kept in the plugin's own store. */
    'item.snooze': {
      input: { number: number; bot: string; server: string | null; until: number | null }
      output: Board
    }
  }
  interface PluginPanelEvents {
    'item.focus': FocusRequest
    /** What the bots show changed since the panel last heard. */
    'board.changed': Board
  }
}
