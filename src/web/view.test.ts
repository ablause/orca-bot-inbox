import { assert, test } from 'orca/testing'
import type { Board, LinkedPr } from '../protocol'
import { DAY, NOW, inLanguage, item } from '../test-fixtures'
import {
  buildView,
  DEFAULT_OPEN,
  fittedSize,
  moreLabel,
  NEEDS_YOU_CAP,
  opensWhole,
  pressedPoint,
  prSummary,
  ROW_CAP,
  shownImages,
  snoozeChoices,
  type ShownBoard
} from './view'

const board = (
  items: Board['items'],
  avatars: ShownBoard['avatars'] = {},
  groups: Board['groups'] = []
): ShownBoard => ({
  loadedAt: NOW,
  failures: [],
  items,
  groups,
  avatars,
  snoozedHere: []
})
const chosen = { bot: null, group: null, open: DEFAULT_OPEN, uncapped: [] }

const sample = board(
  [
    item({ number: 81, bot: 'Release Manager', createdAt: NOW - 8 * DAY }),
    item({ number: 82, bot: 'Release Manager', createdAt: NOW - DAY }),
    item({ number: 23, bot: 'DevEx Engineer', createdAt: NOW - 2 * DAY }),
    item({ number: 88, bot: 'Bot Father', status: 'waiting' }),
    item({ number: 98, bot: 'Bot Father', status: 'in_progress' })
  ],
  { 'Release Manager': 'data:image/svg+xml;base64,AA' }
)

test('the header says how many wait, at how many bots, and since when', () => {
  const view = buildView(sample, chosen)
  assert.equal(view.headline, "3 cartes t'attendent chez 2 bots")
  assert.equal(view.since, 'La plus ancienne depuis le 17/11.')
  assert.equal(buildView(board([item({ number: 1, createdAt: NOW - 3 * DAY })]), chosen).headline, "1 carte t'attend")
  assert.equal(
    buildView(board([item({ number: 1, createdAt: NOW - 3 * DAY })]), chosen).since,
    'La plus ancienne depuis 3 j.'
  )
})

test('the bot strip puts who waits on you first, with its mascot', () => {
  assert.deepEqual(
    buildView(sample, chosen).bots.map((bot) => [bot.name, bot.needsYou, bot.open, bot.avatar !== null]),
    [
      ['Release Manager', 2, 2, true],
      ['DevEx Engineer', 1, 1, false],
      ['Bot Father', 0, 2, false]
    ]
  )
})

test('groups come in order, waiting folded, and a long group shows six rows then the rest', () => {
  const view = buildView(sample, chosen)
  assert.deepEqual(
    view.groups.map((group) => [group.label, group.count, group.open]),
    [
      ['Besoin de toi', 3, true],
      ['En cours', 1, true],
      ['En attente', 1, false]
    ]
  )
  const needs = board(Array.from({ length: NEEDS_YOU_CAP + 3 }, (_, at) => item({ number: at + 1 })))
  const [capped] = buildView(needs, chosen).groups
  assert.deepEqual([capped.rows.length, capped.hidden, capped.canCollapse], [NEEDS_YOU_CAP, 3, false])
  assert.equal(moreLabel(capped.hidden), 'Voir les 3 autres')
  assert.equal(moreLabel(1), "Voir l'autre carte")
  const [all] = buildView(needs, { ...chosen, uncapped: ['needs_you'] }).groups
  assert.deepEqual([all.rows.length, all.hidden, all.canCollapse], [NEEDS_YOU_CAP + 3, 0, true])
  const waiting = board(Array.from({ length: ROW_CAP + 2 }, (_, at) => item({ number: at + 1, status: 'waiting' })))
  const [folded] = buildView(waiting, { ...chosen, open: ['waiting'] }).groups
  assert.deepEqual([folded.rows.length, folded.hidden], [ROW_CAP, 2])
})

test('filters narrow the list, fall back when their value left, and tell a filtered list from an empty one', () => {
  assert.deepEqual(
    buildView(sample, { ...chosen, bot: 'Bot Father' }).groups.map((group) => group.label),
    ['En cours', 'En attente']
  )
  assert.equal(buildView(sample, { ...chosen, bot: 'Bot Father' }).headline, null)
  assert.equal(
    buildView(sample, { ...chosen, bot: 'Release Manager' }).headline,
    "Release Manager : 2 cartes t'attendent"
  )
  assert.equal(buildView(sample, { ...chosen, bot: 'Gone' }).bot, null)
  assert.equal(
    buildView(board(sample.items.filter((row) => row.bot !== 'DevEx Engineer')), { ...chosen, bot: 'DevEx Engineer' })
      .bot,
    null
  )
  assert.equal(buildView(board([]), chosen).empty, 'none')
})

test("a group's tile shows its members' faces in order and narrows the list to their items", () => {
  const devGroup = { id: 'g1', name: 'Dev Group', members: ['Security Officer', 'Release Manager', 'DevEx Engineer'] }
  const idle = { id: 'g2', name: 'Idle', members: ['Daily Reporter'] }
  const grouped = board(sample.items, { 'Release Manager': 'data:image/svg+xml;base64,AA' }, [devGroup, idle])
  const all = buildView(grouped, chosen)
  assert.deepEqual(
    all.teams.map((team) => [
      team.name,
      team.members.map((m) => [m.name, m.avatar !== null]),
      team.needsYou,
      team.open
    ]),
    [
      [
        'Dev Group',
        [
          ['Security Officer', false],
          ['Release Manager', true],
          ['DevEx Engineer', false]
        ],
        3,
        3
      ]
    ]
  )
  const narrowed = buildView(grouped, { ...chosen, group: 'g1' })
  assert.equal(narrowed.team, 'g1')
  assert.deepEqual(narrowed.groups.flatMap((group) => group.rows.map((row) => row.bot)).sort(), [
    'DevEx Engineer',
    'Release Manager',
    'Release Manager'
  ])
  assert.equal(narrowed.headline, "Dev Group : 3 cartes t'attendent chez 2 bots")
  assert.equal(buildView(grouped, { ...chosen, bot: 'Bot Father', group: 'g1' }).team, null)
  assert.equal(buildView(grouped, { ...chosen, group: 'g2' }).team, null)
})

test('a snoozed item leaves its group and the count for a folded Reportées group, soonest first', () => {
  const view = buildView(
    board([
      item({ number: 1 }),
      item({ number: 2, snoozedUntil: NOW + 3 * DAY }),
      item({ number: 3, status: 'in_progress', snoozedUntil: NOW + DAY })
    ]),
    chosen
  )
  assert.equal(view.headline, "1 carte t'attend")
  assert.deepEqual(
    view.groups.map((group) => [group.status, group.open, group.rows.map((row) => row.number)]),
    [
      ['needs_you', true, [1]],
      ['snoozed', false, [3, 2]]
    ]
  )
})

test('a pull request reads worst first: failing checks, running, open, draft, unchecked, then done', () => {
  const pr = (fields: Partial<LinkedPr>): LinkedPr => ({
    repo: 'a/b',
    number: 1,
    url: 'u',
    title: null,
    state: 'open',
    checks: null,
    ...fields
  })
  const labels = [
    pr({ state: 'merged' }),
    pr({ state: null }),
    pr({ state: 'draft' }),
    pr({ checks: 'success' }),
    pr({ checks: 'pending' }),
    pr({ checks: 'failure' })
  ]
    .sort((x, y) => prSummary(x).rank - prSummary(y).rank)
    .map((one) => prSummary(one).label)
  assert.deepEqual(labels, ['checks en échec', 'checks en cours', 'checks OK', 'brouillon', '#1', 'mergée'])
})

test('a snooze ends on a later morning at nine: tomorrow, the next Monday, a week out', () => {
  // a Wednesday afternoon
  const now = new Date(2026, 10, 25, 15, 30).getTime()
  assert.deepEqual(
    snoozeChoices(now).map((choice) => [choice.label, new Date(choice.until).toString().slice(0, 21)]),
    [
      ['demain', new Date(2026, 10, 26, 9).toString().slice(0, 21)],
      ['lundi', new Date(2026, 10, 30, 9).toString().slice(0, 21)],
      ['dans une semaine', new Date(2026, 11, 2, 9).toString().slice(0, 21)]
    ]
  )
})

test('on a Sunday Monday is tomorrow, and on a Monday it is a week out: each day is offered once', () => {
  const sunday = new Date(2026, 10, 29, 15).getTime()
  const monday = new Date(2026, 10, 30, 15).getTime()
  assert.deepEqual(
    snoozeChoices(sunday).map((choice) => choice.label),
    ['demain', 'dans une semaine']
  )
  assert.deepEqual(
    snoozeChoices(monday).map((choice) => choice.label),
    ['demain', 'lundi']
  )
  assert.match(snoozeChoices(sunday)[0]!.name, /^Reporter à lundi 30 novembre, 9 h$/)
})

test('the English header counts with plurals, and the folds and snoozes read in English', async () => {
  await inLanguage('en', () => {
    const view = buildView(sample, chosen)
    assert.equal(view.headline, '3 items need you across 2 bots')
    assert.equal(view.since, 'Oldest one waiting since Nov 17.')
    assert.equal(buildView(board([item({ number: 1, createdAt: NOW - 3 * DAY })]), chosen).headline, '1 item needs you')
    assert.equal(buildView(sample, { ...chosen, bot: 'Release Manager' }).headline, 'Release Manager: 2 items need you')
    assert.deepEqual(
      view.groups.map((group) => group.label),
      ['Needs you', 'In progress', 'Waiting']
    )
    assert.equal(moreLabel(1), 'Show 1 more')
    assert.equal(moreLabel(3), 'Show 3 more')
    assert.equal(
      prSummary({ repo: 'a/b', number: 1, url: 'u', title: null, state: 'open', checks: 'failure' }).label,
      'checks failing'
    )
    const sunday = new Date(2026, 10, 29, 15).getTime()
    assert.deepEqual(
      snoozeChoices(sunday).map((choice) => [choice.label, choice.name, choice.when]),
      [
        ['tomorrow', 'Snooze until Monday, November 30, 9 AM', 'Mon, Nov 30, 9 AM'],
        ['in a week', 'Snooze until Sunday, December 6, 9 AM', 'Sun, Dec 6, 9 AM']
      ]
    )
  })
})

const sized = { name: 'a.png', size: { width: 1200, height: 900 } }
const chatOnly = { name: 'b.svg', size: null }

test('a question shows its images, folds past six, and counts those left to the chat', () => {
  const places = (images: Parameters<typeof shownImages>[0], all = false) => {
    const { shown, more, hidden } = shownImages(images, all)
    return [shown.map((image) => image.index), more, hidden]
  }
  assert.deepEqual(places([]), [[], 0, 0])
  assert.deepEqual(places([chatOnly, sized, chatOnly]), [[1], 0, 2])
  assert.deepEqual(places(Array(6).fill(sized)), [[0, 1, 2, 3, 4, 5], 0, 0])
  assert.deepEqual(places(Array(8).fill(sized)), [[0, 1, 2, 3, 4], 3, 0])
  assert.deepEqual(places(Array(8).fill(sized), true), [[0, 1, 2, 3, 4, 5, 6, 7], 0, 0])
})

test('a lone image keeps its own size, or its proportions under the height limit', () => {
  assert.deepEqual(fittedSize({ width: 200, height: 100 }), { width: 200, height: 100 })
  assert.deepEqual(fittedSize({ width: 1090, height: 2180 }), { width: 109, height: 218 })
})

test('a press on an image names the pixel under it, whole or cut', () => {
  const size = { width: 1200, height: 600 }
  assert.deepEqual(pressedPoint({ x: 150, y: 75 }, { width: 300, height: 150 }, size, 'whole'), { x: 600, y: 300 })
  // centred in a taller box, with 50 pixels above it
  assert.deepEqual(pressedPoint({ x: 150, y: 125 }, { width: 300, height: 250 }, size, 'whole'), { x: 600, y: 300 })
  // smaller than its box, it is drawn at its own size
  assert.deepEqual(pressedPoint({ x: 40, y: 40 }, { width: 80, height: 80 }, { width: 20, height: 20 }, 'whole'), {
    x: 10,
    y: 10
  })
  // a square tile shows the image's left half
  assert.deepEqual(pressedPoint({ x: 100, y: 100 }, { width: 100, height: 100 }, size, 'start'), { x: 600, y: 600 })
})

test('an enlarged image opens whole while it still reads, and at its actual size past that', () => {
  const stage = { width: 350, height: 860 }
  assert.equal(opensWhole({ width: 400, height: 860 }, stage), true)
  assert.equal(opensWhole({ width: 700, height: 500 }, stage), true)
  assert.equal(opensWhole({ width: 1216, height: 900 }, stage), false)
  assert.equal(opensWhole({ width: 300, height: 4000 }, stage), false)
})
