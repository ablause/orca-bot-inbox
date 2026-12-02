import { assert, test } from 'orca/testing'
import { botChatId, chatLines, composeMessage, sessionNames } from './chat'
import { inLanguage } from './test-fixtures'
import { readBotChat, sendToChat } from './worker'

const envelope = (result: unknown) => JSON.stringify({ ok: true, result })

const AGENTS = [
  {
    orcaSessionId: 'old',
    kind: 'chat',
    worktreeId: 'folder:lead',
    workspace: 'Mkt-Lead',
    updatedAt: 1,
    title: 'Mkt-Lead'
  },
  {
    orcaSessionId: 'new',
    kind: 'chat',
    worktreeId: 'folder:lead',
    workspace: 'Mkt-Lead',
    updatedAt: 3,
    title: 'Mkt-Lead'
  },
  {
    orcaSessionId: 'bot-group-member-x',
    kind: 'chat',
    worktreeId: 'folder:lead',
    workspace: 'Mkt-Lead',
    updatedAt: 9,
    title: 'Mkt-Lead'
  },
  {
    orcaSessionId: 'term',
    kind: 'terminal',
    worktreeId: 'folder:lead',
    workspace: 'Mkt-Lead',
    updatedAt: 10
  },
  {
    orcaSessionId: 'g-only',
    kind: 'chat',
    worktreeId: 'folder:x',
    workspace: 'X',
    updatedAt: 2
  },
  {
    orcaSessionId: 'bot-group-member-y',
    kind: 'chat',
    workspace: 'Solo',
    updatedAt: 5,
    title: 'Solo'
  },
  {
    orcaSessionId: 'aaaa1111-2222',
    kind: 'chat',
    workspace: 'Sales-Lead',
    title: 'Sales-Lead'
  }
]

test("a bot's chat is the newest one in its home, a group chat's copy only when it has no other", () => {
  assert.equal(botChatId(AGENTS, 'Mkt-Lead', 'folder:lead'), 'new')
  assert.equal(botChatId(AGENTS, 'Mkt-Lead', null), 'new')
  assert.equal(botChatId(AGENTS, 'Solo', null), 'bot-group-member-y')
  assert.equal(botChatId(AGENTS, 'Nobody', null), null)
})

test('the chat reads as you, the bot, mail from other bots by name, and tools run in a row as one line', () => {
  const lines = chatLines(
    [
      { kind: 'message', role: 'user', text: 'Did the list go out?' },
      { kind: 'tool', name: 'Bash', state: 'completed' },
      { kind: 'tool', name: 'Gmail', state: 'failed' },
      { kind: 'message', role: 'assistant', text: 'NO_REPLY' },
      { kind: 'message', role: 'assistant', text: 'Not yet: **sending now**.' },
      {
        kind: 'message',
        role: 'user',
        text: '──── From: ORCA_SESSION_ID:AAAA1111-2222 (orca_session_id:aaaa1111-2222) (handoff) ────\nSubject: Launch call 18:00\nDraft by 16:50.'
      },
      {
        kind: 'message',
        role: 'user',
        text: '──── From: plugin:bot-inbox ────\nYes'
      },
      { kind: 'note', text: 'ignored' }
    ],
    sessionNames(AGENTS)
  )
  assert.deepEqual(lines, [
    { role: 'you', text: 'Did the list go out?' },
    { role: 'tools', count: 2 },
    { role: 'bot', text: 'Not yet: **sending now**.' },
    {
      role: 'mail',
      from: 'Sales-Lead',
      subject: 'Launch call 18:00',
      text: 'Draft by 16:50.'
    },
    { role: 'mail', from: 'plugin:bot-inbox', subject: null, text: 'Yes' }
  ])
})

test('a message says which item it is about; a command goes as typed so the chat still reads it', async () => {
  await inLanguage('en', () => {
    const item = { number: 42, title: 'Update the pricing page' }
    assert.equal(composeMessage('  merge it\u0007 ', item), 'About item #42 "Update the pricing page":\nmerge it')
    assert.equal(composeMessage('merge it', null), 'merge it')
    assert.equal(composeMessage('/compact', item), '/compact')
    assert.equal(composeMessage('   ', item), '')
  })
})

test("reads the bot's chat by its home and sends into it with agent send, nothing else", async () => {
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'list') return envelope({ agents: AGENTS })
    if (args[1] === 'read')
      return envelope({
        state: 'working',
        entries: [{ kind: 'message', role: 'assistant', text: 'On it' }]
      })
    return envelope({ accepted: true })
  }
  assert.deepEqual(await readBotChat(runner, 'Mkt-Lead', 'folder:lead'), {
    bot: 'Mkt-Lead',
    chatId: 'new',
    state: 'working',
    lines: [{ role: 'bot', text: 'On it' }]
  })
  assert.deepEqual(await readBotChat(runner, 'Nobody', null), {
    bot: 'Nobody',
    chatId: null,
    state: null,
    lines: []
  })
  assert.deepEqual(await sendToChat(runner, 'new', ' Ship it '), {
    sent: true
  })
  assert.equal((await sendToChat(runner, 'new', '  ')).sent, false)
  assert.deepEqual(calls.at(-1), ['agent', 'send', 'new', '--text', 'Ship it', '--json'])
  assert.deepEqual(calls[1], ['agent', 'read', 'new', '--limit', '40', '--json'])
})

test("an answer goes to the item's own chat, else the bot's, never to a group chat's session", async () => {
  const { answerChatId } = await import('./chat')
  assert.equal(answerChatId(AGENTS, 'Mkt-Lead', 'old', 'folder:lead'), 'old')
  assert.equal(answerChatId(AGENTS, 'Mkt-Lead', 'bot-group-member-x', 'folder:lead'), 'new')
  assert.equal(answerChatId(AGENTS, 'Mkt-Lead', 'gone', null), 'new')
  assert.equal(answerChatId(AGENTS, 'Solo', 'bot-group-member-y', null), null)
})

test("an answer to an item in a group chat is typed into the bot's own chat, not mailed to the group", async () => {
  const { answerItem, openChat } = await import('./worker')
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'bot')
      return envelope({
        item: {
          number: 7,
          status: 'needs_you',
          title: 'Pick a title',
          owner: { name: 'Mkt-Lead' },
          question: { eventId: 'e1' },
          chat: { id: 'bot-group-member-x' }
        }
      })
    if (args[1] === 'list') return envelope({ agents: AGENTS })
    return envelope({ accepted: true })
  }
  assert.deepEqual(await answerItem(runner, 7, [{ question: 'Q', reply: 'Oui' }], null, () => 'folder:lead'), {
    sent: true,
    question: 'e1'
  })
  const send = calls.at(-1)!
  assert.deepEqual(send.slice(0, 4), ['agent', 'send', 'new', '--text'])
  assert.ok(calls.every((args) => args[0] !== 'orchestration'))
  const opened: string[] = []
  assert.deepEqual(await openChat(runner, async (id) => void opened.push(id), 'bot-group-member-gone', 'folder:lead'), {
    opened: true
  })
  assert.deepEqual(opened, ['folder:lead'])
})
