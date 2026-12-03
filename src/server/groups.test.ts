import { assert, test } from 'orca/testing'
import { orcaUserData, storedGroups, toStoredGroup } from './groups'

const record = (fields: Record<string, unknown>) =>
  JSON.stringify({
    id: 'g1',
    name: 'Dev Group',
    hostId: 'local',
    folderWorkspaceId: 'w1',
    members: [
      { botId: 'b1', sessionId: 's1' },
      { botId: 'b2', sessionId: 's2' }
    ],
    ...fields
  })

test("reads a group's members and every session its room and threads hold, current or former", () => {
  assert.deepEqual(
    toStoredGroup(
      record({
        formerSessionIds: ['s0'],
        threads: [{ members: [{ botId: 'b1', sessionId: 't1' }], formerSessionIds: ['t0'] }]
      })
    ),
    {
      id: 'g1',
      name: 'Dev Group',
      memberIds: ['b1', 'b2'],
      workspaceId: 'w1',
      sessionIds: ['s1', 's2', 's0', 't1', 't0']
    }
  )
})

test('leaves out a group another computer hosts, and a record it cannot read', async () => {
  assert.equal(toStoredGroup(record({ hostId: 'runtime:other' })), null)
  assert.equal(toStoredGroup('{not json'), null)
  assert.equal(toStoredGroup(JSON.stringify({ id: 'g1' })), null)
  assert.deepEqual(
    (await storedGroups(async () => [record({}), '{not json'])).map((group) => group.id),
    ['g1']
  )
  assert.deepEqual(
    await storedGroups(async () => {
      throw new Error('no such table: bot_groups')
    }),
    []
  )
})

test("finds Orca's data folder on each platform, or where Orca says it is", () => {
  assert.equal(orcaUserData('darwin', {}, '/Users/me'), '/Users/me/Library/Application Support/Orca')
  assert.equal(orcaUserData('linux', {}, '/home/me'), '/home/me/.config/orca')
  assert.equal(orcaUserData('linux', { ORCA_USER_DATA_PATH: '/data/orca' }, '/home/me'), '/data/orca')
})
