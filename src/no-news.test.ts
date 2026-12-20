// An answer sent from the panel that nothing followed: when it comes back to the person, what it
// says, what clears it, and that it is notified once.
import { assert, test } from 'orca/testing'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Board, BotItem } from './protocol'
import { answerStore, type Answered } from './server/answers'
import { DAY, NOW, inLanguage, item } from './test-fixtures'
import { askOf, buildView, DEFAULT_OPEN, noNewsLine, rowChip } from './web/view'
import { attentionLine, notificationOf, waitingOnYou, withAnswers, withSnoozes } from './worker'

const MINUTE = 60_000
const board = (items: BotItem[]): Board => ({
  loadedAt: NOW,
  failures: [],
  groups: [],
  avatars: {},
  snoozedHere: [],
  items
})
const asked = (fields: Partial<BotItem> = {}) =>
  item({ number: 5, questionId: 'e1', lastEvent: 'e2', question: 'Publier ?', ...fields })
const answeredAgo = (minutes: number): Answered => ({
  '5': { question: 'e1', at: NOW - minutes * MINUTE, event: 'e2' }
})
const groupsOf = (shown: Board) =>
  buildView(shown, { bot: null, group: null, open: DEFAULT_OPEN, uncapped: [] }).groups.map((group) => [
    group.status,
    group.rows.map((row) => row.number)
  ])

test('an answer waits 29 minutes on its bot, then at 30 is back in Needs you at its usual place', () => {
  const older = item({ number: 1, createdAt: NOW - 3 * DAY })
  const raw = board([older, asked()])
  assert.deepEqual(groupsOf(withAnswers(raw, answeredAgo(29), NOW)), [
    ['needs_you', [1]],
    ['waiting', [5]]
  ])
  const late = withAnswers(raw, answeredAgo(30), NOW)
  // sorted like any other item: the older one stays first, nothing jumps to the top
  assert.deepEqual(groupsOf(late), [['needs_you', [1, 5]]])
  assert.equal(attentionLine(waitingOnYou(late, NOW)).text, 'Bots 2')
})

test("the row keeps the bot's question and says it with a chip, ahead of any chip but a snooze's", async () => {
  const marked = (fields: Partial<BotItem> = {}) => withAnswers(board([asked(fields)]), answeredAgo(34), NOW).items[0]!
  const overdue = { deadline: { label: 'Le 20/11', at: NOW - DAY, overdue: true } }
  const failing = {
    prs: [
      {
        repo: 'a/b',
        number: 3,
        url: 'https://github.com/a/b/pull/3',
        title: null,
        state: 'open' as const,
        checks: 'failure' as const
      }
    ]
  }
  assert.equal(askOf(marked()), 'Publier ?')
  assert.deepEqual(rowChip(marked({ ...overdue, ...failing }), NOW), {
    tone: 'no-news',
    text: 'Sans nouvelles',
    title: 'Pas de nouvelles depuis ta réponse, il y a 34 min\nLe 20/11\na/b#3 : checks en échec'
  })
  // unfolded, the card says it in full: the deadline keeps its chip
  assert.equal(rowChip(marked(overdue), NOW, true)?.text, 'Le 20/11')
  // once the bot moves, the chips come back in their usual order
  assert.equal(rowChip(asked({ ...overdue, ...failing }), NOW)?.text, 'Le 20/11')
  assert.equal(rowChip(asked(failing), NOW)?.tone, 'danger')
  await inLanguage('en', () => assert.equal(rowChip(marked(), NOW)?.text, 'No news'))
  await inLanguage('ko', () => assert.equal(rowChip(marked(), NOW)?.text, '소식 없음'))
})

test('the unfolded card and the notification say how long ago, in the three languages', async () => {
  const [marked] = withAnswers(board([asked()]), answeredAgo(34), NOW).items as [BotItem]
  assert.equal(noNewsLine(marked, NOW), 'Pas de nouvelles depuis ta réponse, il y a 34 min')
  assert.equal(notificationOf([marked])?.title, 'Cofounder : pas de nouvelles depuis ta réponse')
  assert.equal(notificationOf([marked, item({ number: 6 })])?.title, "2 cartes t'attendent")
  await inLanguage('en', () => {
    assert.equal(noNewsLine(marked, NOW), 'No news since your answer, 34m ago')
    assert.equal(notificationOf([marked])?.title, 'Cofounder: no news since your answer')
  })
  await inLanguage('ko', () => {
    assert.equal(noNewsLine(marked, NOW), '내 답변 이후 소식 없음 (34분 전)')
    assert.equal(notificationOf([marked])?.title, 'Cofounder: 내 답변 이후 소식 없음')
  })
  assert.equal(noNewsLine(asked(), NOW), null)
})

test('a status change, a new question or a comment from the bot clears it', () => {
  const after = (fields: Partial<BotItem>) =>
    withAnswers(board([asked({ lastEvent: 'e3', ...fields })]), answeredAgo(60), NOW).items[0]!
  assert.deepEqual(
    [after({ status: 'in_progress' }).status, after({ status: 'in_progress' }).answeredAt],
    ['in_progress', null]
  )
  const askedAgain = after({ questionId: 'e3' })
  assert.deepEqual([askedAgain.status, noNewsLine(askedAgain, NOW)], ['needs_you', null])
  assert.equal(after({}).status, 'waiting')
})

test('a snoozed item stays snoozed, and an answer kept by an older version is left in Waiting', () => {
  const snoozed = withAnswers(withSnoozes(board([asked()]), { '5': NOW + DAY }, NOW), answeredAgo(60), NOW)
  assert.deepEqual(groupsOf(snoozed), [['snoozed', [5]]])
  assert.deepEqual(waitingOnYou(snoozed, NOW), [])
  const older = withAnswers(board([asked()]), { '5': { question: 'e1', at: NOW - DAY } }, NOW)
  assert.equal(older.items[0]!.status, 'waiting')
})

/** The plugin's storage as Orca keeps it: what a restarted worker finds again. */
function storageOf(answers: Answered) {
  const kept = new Map<string, unknown>([['answers', answers]])
  return {
    kept,
    get: async (key: string) => structuredClone(kept.get(key) ?? null),
    set: async (key: string, value: unknown) => void kept.set(key, structuredClone(value))
  }
}

test('an answer sent while a notice is being written loses neither, and a failed write notifies nothing', async () => {
  const storage = storageOf(answeredAgo(60))
  const store = answerStore(storage)
  const sent = { question: 'e9', at: NOW, event: 'e9' }
  const items = [asked(), item({ number: 6, questionId: 'e9' })]
  const [due] = await Promise.all([store.claimNotices([items[0]!]), store.record(6, sent, board(items))])
  assert.deepEqual(
    due.map((row) => row.number),
    [5]
  )
  assert.deepEqual(await store.read(), { '5': { ...answeredAgo(60)['5'], notified: true }, '6': sent })

  // a bot that could not be read keeps its answers; one read without the item has closed it
  const unread = { ...board([items[1]!]), failures: [{ bot: 'Cofounder', reason: 'timeout' }] }
  await store.record(6, sent, unread)
  assert.deepEqual(Object.keys(await store.read()), ['5', '6'])
  await store.record(6, sent, board([items[1]!]))
  assert.deepEqual(Object.keys(await store.read()), ['6'])

  const full = { ...storageOf(answeredAgo(60)), set: () => Promise.reject(new Error('disk full')) }
  assert.deepEqual(await answerStore(full).claimNotices([asked()]), [])
})

test('the worker notifies an answer left without news once, across refreshes and a restart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bot-inbox-'))
  const cli = join(folder, 'orca')
  const list = join(folder, 'items.json')
  const row = { number: 5, status: 'needs_you', title: 'Publier', createdAt: 1, othersLastEventId: 'e2' }
  const show = (question: string) =>
    writeFileSync(list, JSON.stringify({ ok: true, result: { items: [{ ...row, question: { eventId: question } }] } }))
  show('e1')
  writeFileSync(
    cli,
    `#!/bin/sh\nif [ "$2" = list ]; then echo '{"ok":true,"result":{"bots":[{"name":"Cofounder"}]}}'; else cat '${list}'; fi\n`
  )
  chmodSync(cli, 0o755)
  const before = { cli: process.env.ORCA_CLI_COMMAND, data: process.env.ORCA_USER_DATA_PATH, every: setInterval }
  process.env.ORCA_CLI_COMMAND = cli
  process.env.ORCA_USER_DATA_PATH = folder
  // the 45-second read would keep the test running: the settings handler asks for each read instead
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval
  const storage = storageOf({ '5': { question: 'e1', at: Date.now() - 31 * MINUTE, event: 'e2' } })
  const notes: string[] = []
  const bars: string[] = []
  const { default: activate } = await import('./worker')
  async function start() {
    let refresh = () => {}
    const read = async (from: number) => {
      while (bars.length === from) await new Promise((done) => setTimeout(done, 5))
      // the notification follows the status bar in the same read, with no timer or disk in between
      await new Promise((done) => setTimeout(done, 50))
    }
    const from = bars.length
    activate({
      storage,
      settings: { get: async () => 'fr', onDidChange: (then: () => void) => void (refresh = then) },
      host: {
        call: async (name: string, value: { title: string; text: string }) =>
          void (name === 'notifications.show' ? notes.push(value.title) : bars.push(value.text))
      },
      panels: { handle: () => {}, post: () => {} },
      commands: { register: () => {} },
      events: { on: () => {} },
      log: () => {}
    } as unknown as Parameters<typeof activate>[0])
    await read(from)
    return async () => {
      const at = bars.length
      refresh()
      await read(at)
    }
  }
  try {
    const again = await start()
    await again()
    await (
      await start()
    )()
    assert.deepEqual(notes, ['Cofounder : pas de nouvelles depuis ta réponse'])
    assert.deepEqual([...new Set(bars)], ['Bots 1'])
    // the bot asks something else on the same item: that is news
    const next = await start()
    show('e3')
    await next()
    assert.deepEqual(notes.slice(1), ['Cofounder a besoin de toi'])
  } finally {
    globalThis.setInterval = before.every
    for (const [name, value] of [
      ['ORCA_CLI_COMMAND', before.cli],
      ['ORCA_USER_DATA_PATH', before.data]
    ] as const)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    rmSync(folder, { recursive: true })
  }
})
