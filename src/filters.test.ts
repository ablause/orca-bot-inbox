import { assert, test } from 'orca/testing'
import { facetCounts, filterItems, NO_FILTER, readFilters, titleMatches, toggleIn, viewKey } from './filters'
import type { BotLive } from './protocol'
import { item } from './test-fixtures'

const live = (bot: string, state: BotLive['state']): BotLive => ({
  bot,
  state,
  asking: state === 'asking' ? 1 : 0,
  agents: ['claude'],
  since: null,
  workspaceId: null
})
const LIVE = {
  'Sales-Lead': live('Sales-Lead', 'working'),
  'Sales-Support': live('Sales-Support', 'asking'),
  'Mkt-Lead': live('Mkt-Lead', 'off')
}
const ITEMS = [
  item({ number: 1, bot: 'Sales-Lead', title: 'Déploiement du site', status: 'needs_you' }),
  item({ number: 2, bot: 'Sales-Lead', title: 'Launch brief', status: 'in_progress' }),
  item({ number: 3, bot: 'Sales-Support', title: 'Invoice for the launch', status: 'needs_you' }),
  item({ number: 42, bot: 'Mkt-Lead', title: 'Update the pricing page', status: 'planned' })
]
const numbers = (filter: Partial<typeof NO_FILTER>) =>
  filterItems(ITEMS, { ...NO_FILTER, ...filter }, LIVE).map((row) => row.number)

test('the title search takes every word, any case or accent, or the item number', () => {
  assert.ok(titleMatches(ITEMS[0]!, 'deploiement SITE'))
  assert.ok(!titleMatches(ITEMS[0]!, 'deploiement launch'))
  assert.ok(titleMatches(ITEMS[3]!, '#42'))
  assert.ok(titleMatches(ITEMS[3]!, '42'))
  assert.ok(titleMatches(ITEMS[3]!, '   '))
})

test('facets combine: bot, status, agent state and words must all match; values of one facet add up', () => {
  assert.deepEqual(numbers({}), [1, 2, 3, 42])
  assert.deepEqual(numbers({ statuses: ['needs_you'] }), [1, 3])
  assert.deepEqual(numbers({ statuses: ['needs_you'], states: ['asking'] }), [3])
  assert.deepEqual(numbers({ states: ['working', 'done'] }), [1, 2, 42])
  assert.deepEqual(numbers({ bot: 'Sales-Lead', text: 'launch' }), [2])
  assert.deepEqual(numbers({ text: 'launch', statuses: ['planned'] }), [])
})

test('each count says what its value would show with the other facets kept, not its own', () => {
  const counts = facetCounts(ITEMS, { ...NO_FILTER, statuses: ['needs_you'], text: 'launch' }, LIVE)
  assert.deepEqual(counts.statuses, { needs_you: 1, in_progress: 1, waiting: 0, planned: 0 })
  assert.deepEqual(counts.states, { working: 0, asking: 1, done: 0 })
})

test('a stored filter is checked: unknown values go, an empty one is not kept, each view keeps its own', () => {
  assert.equal(viewKey(null), 'all')
  assert.equal(viewKey('g1'), 'g1')
  assert.deepEqual(toggleIn(['a'], 'b'), ['a', 'b'])
  assert.deepEqual(toggleIn(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(
    readFilters({
      all: { bot: 'Sales-Lead', statuses: ['needs_you', 'bogus'], states: 'working', text: 7 },
      g1: { statuses: [], states: ['done'], text: 'launch' },
      g2: { bot: '', statuses: [] },
      g3: 'nonsense'
    }),
    {
      all: { bot: 'Sales-Lead', statuses: ['needs_you'], states: [], text: '' },
      g1: { bot: null, statuses: [], states: ['done'], text: 'launch' }
    }
  )
  assert.deepEqual(readFilters(['x']), {})
  assert.deepEqual(readFilters(null), {})
})
