// The answers sent from this panel, kept in the plugin's own storage so a restart forgets none.
import type { Board, BotItem } from '../protocol.ts'

/** An answer sent from this panel: the question it answered, when it left, and where its item stood. */
export type SentAnswer = {
  question: string
  at: number
  /** The newest event anyone but the person made on the item as the answer left; absent on older records. */
  event?: string | null
  /** The person was notified that nothing followed: said once per answer, whatever restarts. */
  notified?: boolean
}

/** Answers sent from this panel, by item number. */
export type Answered = Record<string, SentAnswer>

type Storage = { get: (key: string) => Promise<unknown>; set: (key: string, value: Answered) => Promise<unknown> }

const ANSWERS_KEY = 'answers'

export type AnswerStore = ReturnType<typeof answerStore>

export function answerStore(storage: Storage) {
  // a read and its write go together: an answer sent during a refresh must not undo what the refresh wrote
  let last: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = last.then(work)
    last = next.catch(() => undefined)
    return next
  }

  async function read(): Promise<Answered> {
    const stored = await storage.get(ANSWERS_KEY).catch(() => null)
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Answered) : {}
  }

  return {
    read,
    /**
     * Keeps an answer that left, and only the others still matching an open question, so the store
     * never grows. An item missing from a read that failed for some bot may still be open: kept too.
     */
    record: (number: number, answer: SentAnswer, board: Pick<Board, 'items' | 'failures'> | null) =>
      inTurn(async () => {
        const open = new Map((board?.items ?? []).map((item) => [String(item.number), item.questionId]))
        const kept = Object.fromEntries(
          Object.entries(await read()).filter(([key, entry]) =>
            open.has(key) ? open.get(key) === entry.question : !board || board.failures.length > 0
          )
        )
        await storage.set(ANSWERS_KEY, { ...kept, [String(number)]: answer })
      }),
    /**
     * Of these items left without news, those not notified yet, marked as notified before they are
     * returned: when that cannot be written nothing is, so no answer is ever notified twice.
     */
    claimNotices: (items: readonly BotItem[]): Promise<BotItem[]> =>
      items.length
        ? inTurn(async () => {
            const all = await read()
            const due = items.filter((item) => {
              const answer = all[String(item.number)]
              return answer !== undefined && answer.question === item.questionId && !answer.notified
            })
            if (!due.length) return []
            const marked = due.map(({ number }) => [String(number), { ...all[String(number)]!, notified: true }])
            await storage.set(ANSWERS_KEY, { ...all, ...Object.fromEntries(marked) })
            return due
          }).catch(() => [])
        : Promise.resolve([])
  }
}
