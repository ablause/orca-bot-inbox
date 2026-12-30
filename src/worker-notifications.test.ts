// The Notifications setting, seen from what Orca is asked to show: a stand-in `orca` CLI plays a bot
// here and one on a paired server, whose items the tests write.
import { afterEach, assert, beforeEach, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import activate from './worker'

const home = mkdtempSync(join(tmpdir(), 'bot-inbox-'))
process.on('exit', () => rmSync(home, { recursive: true, force: true }))
process.env.ORCA_CLI_COMMAND = join(home, 'orca')
process.env.ORCA_USER_DATA_PATH = home
writeFileSync(
  join(home, 'orca'),
  `#!/bin/sh
[ -e '${home}/down' ] && exit 1
case "$*" in
  "bot list "*) echo '{"ok":true,"result":{"bots":[{"name":"Reviewer"},{"name":"Builder","server":{"name":"build-mac","on":"build-mac"}}]}}' ;;
  *"--environment build-mac "*) cat '${home}/mac-items.json' ;;
  *)
    items=$(cat '${home}/items.json')
    : > '${home}/listed'
    while [ -e '${home}/hold' ]; do sleep 0.02; done
    printf '%s' "$items" ;;
esac
`
)
chmodSync(join(home, 'orca'), 0o755)

const waitingIn = (file: string, numbers: number[]) =>
  writeFileSync(
    join(home, file),
    JSON.stringify({
      ok: true,
      result: {
        items: numbers.map((number) => ({ number, status: 'needs_you', title: `Item ${number}`, createdAt: 1 }))
      }
    })
  )

const nowWaiting = (...numbers: number[]) => waitingIn('items.json', numbers)
const nowWaitingOnServer = (...numbers: number[]) => waitingIn('mac-items.json', numbers)

const real = { setInterval: globalThis.setInterval, now: Date.now }
let clock = 0
beforeEach(() => {
  clock = real.now()
  nowWaitingOnServer()
  Date.now = () => clock
  // the worker's own timer would keep the run alive, and read the bot in the middle of a test
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) =>
    real.setInterval(...args).unref()) as typeof setInterval
})
afterEach(() => {
  Date.now = real.now
  globalThis.setInterval = real.setInterval
})

/** Reads the bot again: a board this old is never served as it is. */
async function readAgain(mounted: TestWorker): Promise<void> {
  clock += 60_000
  await mounted.request('board.load')
}

let api: OrcaWorkerApi
/** A worker whose first read found item 1 waiting. */
async function started(settings: Record<string, string | boolean>): Promise<TestWorker> {
  nowWaiting(1)
  const main = { default: (orca: OrcaWorkerApi) => activate((api = orca)) }
  const mounted = await mountWorker(main, { host: mockHost({ settings: { language: 'en', ...settings } }) })
  await readAgain(mounted)
  return mounted
}

/** What the person does in Orca's Settings: the worker hears of it the same way. */
const switchTo = (value: boolean) => api.settings.set('notifications', value)
const shown = (mounted: TestWorker) => mounted.host.callsOf('notifications.show')
const counted = (mounted: TestWorker) => (mounted.host.callsOf('statusBar.update').at(-1) as { text: string }).text

for (const [name, settings] of [
  ['never set', {}],
  ['off', { notifications: false }]
] as const)
  test(`with the setting ${name}, a new item is counted and nothing is notified`, async () => {
    const mounted = await started(settings)
    nowWaiting(1, 2)
    await readAgain(mounted)
    assert.equal(counted(mounted), 'Bots 2')
    assert.deepEqual(shown(mounted), [])
  })

test('with the setting on, only what newly waits is notified, once', async () => {
  const mounted = await started({ notifications: true })
  assert.deepEqual(shown(mounted), [])
  nowWaiting(1, 2)
  await readAgain(mounted)
  await readAgain(mounted)
  assert.deepEqual(shown(mounted), [{ title: 'Reviewer needs you', body: '2 Item 2' }])
})

test('with the setting on, a notification speaks Traditional Chinese when the panel does', async () => {
  const mounted = await started({ language: 'zh-TW', notifications: true })
  nowWaiting(1, 2)
  await readAgain(mounted)
  nowWaiting(1, 2, 3, 4)
  await readAgain(mounted)
  assert.deepEqual(
    shown(mounted).map((note) => (note as { title: string }).title),
    ['Reviewer 等你回答', '有 2 件新的事等你回答']
  )
})

test("with the setting on, a paired server's item is news even when one here has its number", async () => {
  const mounted = await started({ notifications: true })
  nowWaitingOnServer(1)
  await readAgain(mounted)
  assert.equal(counted(mounted), 'Bots 2')
  assert.deepEqual(shown(mounted), [{ title: 'Builder needs you', body: '1 Item 1' }])
})

test('switched on, it says nothing of what already waits, then notifies the next item', async () => {
  const mounted = await started({})
  // item 2 waits before the switch, and no read has seen it yet
  nowWaiting(1, 2)
  await switchTo(true)
  await readAgain(mounted)
  assert.equal(counted(mounted), 'Bots 2')
  assert.deepEqual(shown(mounted), [])
  nowWaiting(1, 2, 3)
  await readAgain(mounted)
  assert.deepEqual(shown(mounted), [{ title: 'Reviewer needs you', body: '3 Item 3' }])
})

test('switched on during a read, it says nothing of what came after that read looked', async () => {
  const mounted = await started({})
  writeFileSync(join(home, 'hold'), '')
  rmSync(join(home, 'listed'))
  const reading = readAgain(mounted)
  while (!existsSync(join(home, 'listed'))) await new Promise((resolve) => setTimeout(resolve, 5))
  nowWaiting(1, 2)
  await switchTo(true)
  rmSync(join(home, 'hold'))
  await reading
  await readAgain(mounted)
  assert.equal(counted(mounted), 'Bots 2')
  assert.deepEqual(shown(mounted), [])
  nowWaiting(1, 2, 3)
  await readAgain(mounted)
  assert.deepEqual(shown(mounted), [{ title: 'Reviewer needs you', body: '3 Item 3' }])
})

test('switched on during a read, it notifies the next item without waiting for another read', async () => {
  const mounted = await started({})
  writeFileSync(join(home, 'hold'), '')
  rmSync(join(home, 'listed'))
  const reads = () => mounted.host.callsOf('statusBar.update').length
  const before = reads()
  const reading = readAgain(mounted)
  while (!existsSync(join(home, 'listed'))) await new Promise((resolve) => setTimeout(resolve, 5))
  await switchTo(true)
  rmSync(join(home, 'hold'))
  await reading
  // the switch asks for a second read, well before the worker's own timer would
  const deadline = performance.now() + 10_000
  while (reads() < before + 2) {
    assert.ok(performance.now() < deadline, 'no read followed the switch')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  nowWaiting(1, 2)
  await readAgain(mounted)
  assert.deepEqual(shown(mounted), [{ title: 'Reviewer needs you', body: '2 Item 2' }])
})

test('switched off while the bots cannot be read, then on, it says nothing of what came meanwhile', async () => {
  const mounted = await started({ notifications: true })
  writeFileSync(join(home, 'down'), '')
  await switchTo(false)
  await readAgain(mounted).catch(() => undefined)
  nowWaiting(1, 2)
  await switchTo(true)
  await readAgain(mounted).catch(() => undefined)
  rmSync(join(home, 'down'))
  await readAgain(mounted)
  assert.equal(counted(mounted), 'Bots 2')
  assert.deepEqual(shown(mounted), [])
})

test('switched off, it notifies nothing more', async () => {
  const mounted = await started({ notifications: true })
  await switchTo(false)
  nowWaiting(1, 2)
  await readAgain(mounted)
  assert.equal(counted(mounted), 'Bots 2')
  assert.deepEqual(shown(mounted), [])
})
