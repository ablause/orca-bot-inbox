// Which computer the worker sends to, seen from a panel's request down to the commands it runs: a
// stand-in `orca` CLI plays two computers whose bots each have an item 7.
import {
  afterEach,
  assert,
  beforeEach,
  mockHost,
  mountWorker,
  test,
  type MockHost,
  type TestWorker
} from 'orca/testing'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as worker from './worker'
import { inLanguage } from './test-fixtures'
import { setLanguage, type Language } from './i18n'
import type { Board } from './protocol'

const home = mkdtempSync(join(tmpdir(), 'bot-inbox-'))
process.on('exit', () => rmSync(home, { recursive: true, force: true }))
const file = (name: string) => join(home, name)
// the worker looks its CLI up once, so every test here shares this one
process.env.ORCA_CLI_COMMAND = file('orca')
process.env.ORCA_USER_DATA_PATH = home

const shown = (bot: string) =>
  JSON.stringify({
    ok: true,
    result: {
      item: {
        number: 7,
        status: 'needs_you',
        title: 'T',
        owner: { name: bot },
        question: { eventId: `e-${bot}`, text: 'Ship it?', images: [{ path: '/store/a.png', name: 'a.png' }] }
      }
    }
  })
writeFileSync(file('here.json'), shown('Local'))
writeFileSync(
  file('orca'),
  `#!/bin/sh
cd '${home}'
printf '%s' "$*" | tr '\\n' ' ' >> log
echo >> log
case "$*" in
  "bot list "*) cat list.json 2>/dev/null || { echo 'Orca is not answering' >&2; exit 1; } ;;
  "bot item list "*"--environment build-mac "*) cat mac-items.json 2>/dev/null || echo '{"ok":true,"result":{"items":[]}}' ;;
  "bot item list "*) cat here-items.json 2>/dev/null || echo '{"ok":true,"result":{"items":[]}}' ;;
  "bot item show "*"--environment build-mac "*) cat mac.json 2>/dev/null || { echo 'build-mac is not reachable' >&2; exit 1; } ;;
  "bot item show "*) cat here.json ;;
  *) echo '{"ok":true,"result":{}}' ;;
esac
`
)
chmodSync(file('orca'), 0o755)

const LOCAL = { name: 'Local' }
const PAIRED = { name: 'Reviewer', server: { name: 'build-mac', on: 'build-mac' } }
const listBots = (...bots: object[]) =>
  writeFileSync(file('list.json'), JSON.stringify({ ok: true, result: { bots, unreachable: [] } }))
const listFails = () => rmSync(file('list.json'), { force: true })
const serverAway = () => rmSync(file('mac.json'), { force: true })
const serverBack = () => writeFileSync(file('mac.json'), shown('Reviewer'))
/** What `bot item list` gives for one computer's bot: its item 7 when it has one. */
const listItems = (name: 'here' | 'mac', questionId: string | null) =>
  writeFileSync(
    file(`${name}-items.json`),
    JSON.stringify({
      ok: true,
      result: {
        items: questionId
          ? [
              {
                number: 7,
                status: 'needs_you',
                title: 'T',
                createdAt: 1,
                question: { eventId: questionId, text: 'Ship it?' }
              }
            ]
          : []
      }
    })
  )
const commands = () => readFileSync(file('log'), 'utf8').split('\n').filter(Boolean)
const sends = () => commands().filter((line) => line.startsWith('orchestration send'))
const forget = () => writeFileSync(file('log'), '')

// the worker's own timers would keep the run alive, and read the bots in the middle of a test
const timers = { setInterval: globalThis.setInterval, setTimeout: globalThis.setTimeout }
beforeEach(() => {
  forget()
  serverBack()
  listItems('here', null)
  listItems('mac', null)
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) =>
    timers.setInterval(...args).unref()) as typeof setInterval
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) =>
    timers.setTimeout(...args).unref()) as typeof setTimeout
})
afterEach(() => void Object.assign(globalThis, timers))

/** A worker that has just started, once its first read of the bots is over. */
async function started(host?: MockHost): Promise<TestWorker> {
  const mounted = await mountWorker(worker, { host })
  await mounted.request('board.load').catch(() => undefined)
  setLanguage('fr')
  forget()
  return mounted
}

type Asked = { bot: string; server: string | null }
const PAIRED_ITEM: Asked = { bot: 'Reviewer', server: 'build-mac' }
/** Why an answer did not leave, as the panel shows it, or null when it left. */
const refusal = (mounted: TestWorker, asked: Asked, questionId = `e-${asked.bot}`) =>
  mounted
    .request('item.answer', { ...asked, number: 7, questionId, answers: [{ question: 'Ship it?', reply: 'Yes' }] })
    .then(
      (answer) => (answer.sent ? null : (answer.reason ?? '')),
      (error: Error) => error.message
    )
const toPaired = /--to bot:Reviewer .*--environment build-mac --json/

test("an answer goes to its item's server, even when no read has said yet where the bots live", async () => {
  listFails()
  const mounted = await started()
  assert.equal(await refusal(mounted, PAIRED_ITEM), null)
  assert.equal(sends().length, 1)
  assert.match(sends()[0]!, toPaired)
})

test('a server out of reach gets no answer, nor does a bot here; back, it gets the same one', async () => {
  // the last read left its bot out, and kept one of the same name here
  listBots({ name: 'Reviewer' })
  serverAway()
  const mounted = await started()
  const said: Partial<Record<Language, string>> = {}
  for (const next of ['en', 'fr', 'ko', 'zh-TW'] as const)
    await inLanguage(next, async () => void (said[next] = (await refusal(mounted, PAIRED_ITEM)) ?? ''))
  assert.deepEqual(sends(), [])
  assert.match(said.en!, /^Nothing was sent: .*build-mac, the computer Reviewer is on \(build-mac is not reachable\)/)
  assert.match(said.fr!, /^Rien n'a été envoyé : .*build-mac/)
  assert.match(said.ko!, /^답변을 보내지 않았습니다.*build-mac/)
  serverBack()
  assert.equal(await refusal(mounted, PAIRED_ITEM), null)
  assert.match(sends()[0]!, toPaired)
})

test('two bots of one name are each answered on their own computer', async () => {
  listBots(PAIRED, { name: 'Reviewer' })
  const mounted = await started()
  await refusal(mounted, PAIRED_ITEM)
  await refusal(mounted, { bot: 'Reviewer', server: null }, 'e-Local')
  assert.deepEqual(
    sends().map((line) => line.split('--environment ')[1]),
    ['build-mac --json', 'local --json']
  )
})

test("a bot of this computer is answered with the item's reading and the sending as only commands", async () => {
  listBots(LOCAL, PAIRED)
  const mounted = await started()
  assert.equal(await refusal(mounted, { bot: 'Local', server: null }), null)
  assert.deepEqual(
    commands().map((line) => line.split(' ').slice(0, 3).join(' ')),
    ['bot item show', 'orchestration send --from']
  )
  assert.match(sends()[0]!, /--to bot:Local .*--environment local --json/)
})

test('an answer to a question the bot has replaced is refused, and the new question still needs you', async () => {
  listBots(LOCAL)
  listItems('here', 'e-Local')
  const mounted = await started()
  const answer = {
    bot: 'Local',
    server: null,
    number: 7,
    questionId: 'e-old',
    answers: [{ question: 'Q', reply: 'A' }]
  }
  assert.deepEqual(await mounted.request('item.answer', answer), {
    sent: false,
    reason: "Rien n'a été envoyé : Local a changé sa question. Réponds à la nouvelle.",
    changed: true
  })
  assert.deepEqual(sends(), [])
  assert.equal((await mounted.request('board.load')).items[0]?.status, 'needs_you')
  // the one it asks now takes an answer
  assert.equal((await mounted.request('item.answer', { ...answer, questionId: 'e-Local' })).sent, true)
})

test('a request that does not say which computer it is about runs no command', async () => {
  listBots(LOCAL, PAIRED)
  const mounted = await started()
  const unsaid = { bot: 'Reviewer' } as Asked
  assert.match((await refusal(mounted, unsaid)) ?? '', /sur quel ordinateur se trouve Reviewer/)
  await assert.rejects(mounted.request('item.show', { ...unsaid, number: 7 }), /Reviewer/)
  await assert.rejects(mounted.request('item.image', { ...unsaid, number: 7, questionId: 'e-Local', index: 0 }))
  await assert.rejects(mounted.request('item.snooze', { ...unsaid, number: 7, until: null }), /Reviewer/)
  await assert.rejects(mounted.request('chat.open', { ...unsaid, chatId: 'chat-7' }), /Reviewer/)
  assert.deepEqual(commands(), [])
  assert.equal((await mounted.request('item.show', { ...PAIRED_ITEM, number: 7 })).questionId, 'e-Reviewer')
})

const LOCAL_ITEM: Asked = { bot: 'Local', server: null }
/** Two computers whose bots each wait on you for their own item 7. */
function bothWait(): void {
  listBots(LOCAL, PAIRED)
  listItems('here', 'e-Local')
  listItems('mac', 'e-Reviewer')
}
/** What each bot's item 7 shows: set aside, answered, or waiting on you. */
const states = (board: Board) =>
  Object.fromEntries(
    board.items.map((one) => [one.bot, one.snoozedUntil ? 'snoozed' : one.answeredAt ? 'answered' : 'waits on you'])
  )
const LATER = Date.now() + 86_400_000

test("setting one computer's item aside, or bringing it back, leaves the other's of the same number alone", async () => {
  bothWait()
  const mounted = await started()
  const snooze = (asked: Asked, until: number | null) =>
    mounted.request('item.snooze', { ...asked, number: 7, until }).then(states)
  assert.deepEqual(await snooze(PAIRED_ITEM, LATER), { Local: 'waits on you', Reviewer: 'snoozed' })
  assert.deepEqual(await snooze(LOCAL_ITEM, LATER), { Local: 'snoozed', Reviewer: 'snoozed' })
  assert.deepEqual(await snooze(PAIRED_ITEM, null), { Local: 'snoozed', Reviewer: 'waits on you' })
})

test("an answer to one computer's item leaves the record of the other's of the same number", async () => {
  bothWait()
  const mounted = await started()
  assert.equal(await refusal(mounted, PAIRED_ITEM), null)
  assert.deepEqual(states(await mounted.request('board.load')), { Local: 'waits on you', Reviewer: 'answered' })
  assert.equal(await refusal(mounted, LOCAL_ITEM), null)
  assert.deepEqual(states(await mounted.request('board.load')), { Local: 'answered', Reviewer: 'answered' })
  assert.match((await refusal(mounted, PAIRED_ITEM)) ?? '', /Reviewer/)
  assert.equal(sends().length, 2)
})

test("what 0.4.0 stored by number alone still holds, for this computer's items, and is written back by computer", async () => {
  bothWait()
  const host = mockHost({
    storage: {
      snoozes: { '7': LATER, '8': 1 },
      answers: { '7': { question: 'e-Local', at: 5 }, '9': { question: 'x', at: 5 } }
    }
  })
  const mounted = await started(host)
  assert.deepEqual(states(await mounted.request('board.load')), { Local: 'snoozed', Reviewer: 'waits on you' })
  await mounted.request('item.snooze', { ...PAIRED_ITEM, number: 7, until: LATER })
  assert.deepEqual(host.data().storage.snoozes, { ':7': LATER, 'build-mac:7': LATER })
  // the answer kept from before holds too, once the item is back
  const back = await mounted.request('item.snooze', { ...LOCAL_ITEM, number: 7, until: null })
  assert.deepEqual(states(back), { Local: 'answered', Reviewer: 'snoozed' })
  assert.deepEqual(host.data().storage.snoozes, { 'build-mac:7': LATER })
  assert.equal(await refusal(mounted, PAIRED_ITEM), null)
  assert.deepEqual(Object.keys(host.data().storage.answers as object), [':7', 'build-mac:7'])
})
