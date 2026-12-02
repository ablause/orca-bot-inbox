import { assert, test } from 'orca/testing'
import {
  addGroup,
  botsIn,
  chatOf,
  botPrefix,
  deleteGroup,
  faceMask,
  flattenGroups,
  groupFaces,
  liveOf,
  moveBefore,
  moveBy,
  needsOf,
  normalizeLayout,
  pickerOrder,
  setMember,
  setParent,
  splitWorkspaces,
  suggestChat,
  suggestLayout
} from './groups'
import type { Layout } from './protocol'
import { item, NOW } from './test-fixtures'

const ids = (layout: Layout) => layout.groups.map((g) => g.id)

const base: Layout = normalizeLayout({
  groups: [
    { id: 'sales', name: 'Sales Team', bots: ['Sales-Lead', 'Sales-Deals'] },
    { id: 'mkt', name: 'Marketing', bots: ['Mkt-Lead'] },
    {
      id: 'growth',
      name: 'Growth',
      parent: 'mkt',
      bots: ['Mkt-Search', 'Sales-Deals']
    },
    { id: 'me', name: 'Research', bots: ['scout'] }
  ]
})

test('storage junk becomes a safe layout: duplicates dropped, unknown and looping parents lifted', () => {
  assert.deepEqual(normalizeLayout(null), { groups: [] })
  const layout = normalizeLayout({
    groups: [
      { id: 'a', name: '  A ', parent: 'b', bots: ['x', 'x', 3] },
      { id: 'b', name: '', parent: 'a' },
      { id: 'a', name: 'again' },
      { id: 'c', parent: 'gone' },
      'junk'
    ]
  })
  assert.deepEqual(ids(layout), ['a', 'b', 'c'])
  assert.deepEqual(layout.groups[0], {
    id: 'a',
    name: 'A',
    parent: null,
    bots: ['x'],
    chat: null
  })
  assert.equal(layout.groups[1]?.name, 'Untitled group')
  assert.equal(layout.groups[2]?.parent, null)
})

test("a group holds its own bots and its nested groups' bots, each once, and one bot can sit in several", () => {
  assert.deepEqual(botsIn(base, 'mkt'), ['Mkt-Lead', 'Mkt-Search', 'Sales-Deals'])
  assert.deepEqual(botsIn(base, 'sales'), ['Sales-Lead', 'Sales-Deals'])
  assert.deepEqual(
    flattenGroups(base).map(({ group, depth }) => [group.id, depth]),
    [
      ['sales', 0],
      ['mkt', 0],
      ['growth', 1],
      ['me', 0]
    ]
  )
})

test('a drop moves a group before another of its siblings, or last, and never across parents', () => {
  assert.deepEqual(ids(moveBefore(base, 'me', 'sales')), ['me', 'sales', 'mkt', 'growth'])
  assert.deepEqual(ids(moveBefore(base, 'sales', null)), ['mkt', 'growth', 'me', 'sales'])
  assert.equal(moveBefore(base, 'growth', 'sales'), base)
  assert.equal(moveBefore(base, 'sales', 'sales'), base)
})

test('nesting never makes a loop; deleting lifts the nested groups to the parent', () => {
  assert.equal(setParent(base, 'mkt', 'growth'), base)
  assert.equal(setParent(base, 'sales', 'me').groups.find((g) => g.id === 'sales')?.parent, 'me')
  const gone = deleteGroup(base, 'mkt')
  assert.deepEqual(ids(gone), ['sales', 'growth', 'me'])
  assert.equal(gone.groups.find((g) => g.id === 'growth')?.parent, null)
  const added = addGroup(base, 'new', '  Ops ', 'mkt')
  assert.deepEqual(added.groups.at(-1), {
    id: 'new',
    name: 'Ops',
    parent: 'mkt',
    bots: [],
    chat: null
  })
  assert.equal(addGroup(base, 'x', '   ', null), base)
  assert.deepEqual(setMember(base, 'scout', 'sales', true).groups[0]?.bots, ['Sales-Lead', 'Sales-Deals', 'scout'])
  assert.deepEqual(setMember(base, 'Sales-Lead', 'sales', false).groups[0]?.bots, ['Sales-Deals'])
})

const home = (name: string, state?: string) => ({
  id: `folder:${name}`,
  kind: 'folder',
  name,
  path: `/home/me/.orca/bots/${name}`,
  status: state ? { state } : undefined
})

test('an agent waiting on you wins over one working; a permission prompt counts as one asking', () => {
  const agents = [
    { agent: 'claude', state: 'working' as const, stateStartedAt: NOW - 5_000 },
    { agent: 'codex', state: 'blocked' as const, stateStartedAt: NOW - 60_000 }
  ]
  assert.deepEqual(liveOf('Sales-Lead', home('Sales-Lead'), agents), {
    bot: 'Sales-Lead',
    state: 'asking',
    asking: 1,
    agents: ['codex'],
    since: NOW - 60_000,
    workspaceId: 'folder:Sales-Lead'
  })
  assert.equal(liveOf('Sales-Lead', home('Sales-Lead'), agents.slice(0, 1)).state, 'working')
  assert.equal(liveOf('Sales-Lead', home('Sales-Lead', 'permission'), []).asking, 1)
  assert.equal(liveOf('Sales-Lead', undefined, agents).state, 'off')
})

test('a bots-folder workspace named after a bot is its home; the others are group chats, matched by name', () => {
  const { homes, chats } = splitWorkspaces(
    ['Sales-Lead'],
    [
      home('Sales-Lead'),
      { ...home('Sales-Team'), status: { unread: true } },
      { id: 'wt', kind: 'worktree', name: 'Sales-Lead', path: '/repo' }
    ]
  )
  assert.deepEqual([...homes.keys()], ['Sales-Lead'])
  assert.deepEqual(chats, [{ id: 'folder:Sales-Team', name: 'Sales-Team', unread: true }])
  assert.equal(chatOf(base.groups[0]!, chats)?.id, 'folder:Sales-Team')
  assert.equal(chatOf({ ...base.groups[0]!, chat: 'folder:gone' }, chats), undefined)
})

test('red counts items that ask you, orange the agents waiting on you, each bot once', () => {
  const items = [
    item({ number: 1, bot: 'Sales-Deals' }),
    item({ number: 2, bot: 'Mkt-Lead' }),
    item({ number: 3, bot: 'Sales-Deals', status: 'waiting' })
  ]
  const live = {
    'Sales-Deals': liveOf('Sales-Deals', home('Sales-Deals'), [
      { agent: 'claude', state: 'waiting', stateStartedAt: NOW }
    ])
  }
  assert.deepEqual(
    needsOf(botsIn(base, 'mkt'), items, live, () => false),
    { red: 2, orange: 1 }
  )
  assert.deepEqual(
    needsOf(botsIn(base, 'me'), items, live, () => false),
    { red: 0, orange: 0 }
  )
  assert.deepEqual(
    needsOf(null, items, live, (i) => i.number === 1),
    { red: 1, orange: 1 }
  )
})

const BOTS = [
  'Sales-Deals',
  'scout',
  'Sales-Copy',
  'Sales Ops',
  'Sales-Lead',
  'Onboarding',
  'Mkt-Lead',
  'Mkt-Content',
  'archivist'
]
const CHATS = [
  { id: 'folder:mkt', name: 'Mkt Room', unread: false },
  { id: 'folder:sales', name: 'Sales-Team', unread: true }
]

test('a bot name prefix is what comes before its first dash, underscore or space', () => {
  assert.deepEqual(['Sales-Lead', 'Sales Ops', 'mkt_search', 'scout', 'archivist', 'X-1'].map(botPrefix), [
    'SALES',
    'SALES',
    'MKT',
    null,
    null,
    null
  ])
})

test('the first run suggests one group per shared prefix, named and linked after the chat that starts like it', () => {
  assert.deepEqual(suggestLayout(BOTS, CHATS), {
    groups: [
      {
        id: 'g-sales',
        name: 'Sales Team',
        parent: null,
        bots: ['Sales-Deals', 'Sales-Copy', 'Sales Ops', 'Sales-Lead'],
        chat: 'folder:sales'
      },
      { id: 'g-mkt', name: 'Mkt Room', parent: null, bots: ['Mkt-Lead', 'Mkt-Content'], chat: 'folder:mkt' }
    ]
  })
  // a prefix only one bot has is no group, and with no chat the group takes the prefix
  assert.deepEqual(
    suggestLayout(['Onboarding', 'QA-1x', 'QA-2x'], []).groups.map((g) => [g.name, g.chat]),
    [['QA', null]]
  )
  assert.deepEqual(suggestLayout(['scout', 'archivist'], CHATS), { groups: [] })
})

test('a group with no chat is offered the one named like its bots, unless another group shows it', () => {
  const layout = normalizeLayout({
    groups: [
      { id: 'a', name: 'Marketing', bots: ['Mkt-Lead', 'Mkt-Content', 'scout'] },
      { id: 'g', name: 'Growth', parent: 'a', bots: ['Mkt-Search'] }
    ]
  })
  assert.equal(suggestChat(layout, 'a', CHATS)?.id, 'folder:mkt')
  const linked = { groups: layout.groups.map((g) => (g.id === 'a' ? { ...g, chat: 'folder:mkt' } : g)) }
  assert.equal(suggestChat(linked, 'a', CHATS), undefined)
  assert.equal(suggestChat(linked, 'g', CHATS), undefined)
})

test('move left and right step among siblings and stop at either end', () => {
  assert.deepEqual(ids(moveBy(base, 'mkt', -1)), ['mkt', 'sales', 'growth', 'me'])
  assert.deepEqual(ids(moveBy(base, 'sales', 1)), ['mkt', 'growth', 'sales', 'me'])
  assert.equal(moveBy(base, 'sales', -1), base)
  assert.equal(moveBy(base, 'me', 1), base)
  assert.equal(moveBy(base, 'growth', 1), base)
})

test("a group's icon is Orca's: one face, two on a diagonal, three in a triangle, then +N", () => {
  const spots = (bots: string[], slot?: number) =>
    groupFaces(bots, slot).map((f) => [f.bot ?? `+${f.more}`, f.x, f.y, f.size])
  assert.deepEqual(groupFaces([]), [])
  assert.deepEqual(spots(['a']), [['a', 4, 4, 20]])
  assert.deepEqual(spots(['a', 'b']), [
    ['b', 11, 0, 17],
    ['a', 0, 10, 18]
  ])
  assert.deepEqual(spots(['a', 'b', 'c']), [
    ['b', 14, 0, 14],
    ['a', 0, 3, 15],
    ['c', 5, 15, 13]
  ])
  assert.deepEqual(spots(['a', 'b', 'c', 'd', 'e']).at(-1), ['+3', 5, 15, 13])
  assert.deepEqual(spots(['a'], 14), [['a', 2, 2, 10]])
})

test('a face is cut where a later face overlaps it, with the gap Orca leaves', () => {
  const [top, left] = groupFaces(['a', 'b'])
  assert.equal(faceMask(left!, []), undefined)
  assert.equal(faceMask(top!, [left!]), 'radial-gradient(circle at -2px 19px, transparent 10.5px, #000 11px)')
})

test("the picker lists a group's bots, then the ones named like it, then the rest", () => {
  const layout = normalizeLayout({
    groups: [
      { id: 'a', name: 'Mkt team', bots: [] },
      { id: 'v', name: 'Team', bots: ['Sales-Lead'] }
    ]
  })
  assert.deepEqual(pickerOrder(layout, 'a', BOTS).slice(0, 3), ['Mkt-Lead', 'Mkt-Content', 'Sales-Deals'])
  assert.deepEqual(pickerOrder(layout, 'v', BOTS).slice(0, 5), [
    'Sales-Lead',
    'Sales-Deals',
    'Sales-Copy',
    'Sales Ops',
    'scout'
  ])
})
