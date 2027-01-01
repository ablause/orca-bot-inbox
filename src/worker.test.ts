import { assert, test } from 'orca/testing'
import { avatarOf, loadBoard, MAX_AVATAR, openChat } from './worker'
import { DAY, NOW, inLanguage, item } from './test-fixtures'

const envelope = (result: unknown) => JSON.stringify({ ok: true, result })

test('reads every bot, follows cursors, and names a bot that failed', async () => {
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'list') return envelope({ bots: [{ name: 'Cofounder' }, { name: 'Broken' }, { name: 'Busy' }] })
    const bot = args[args.indexOf('--bot') + 1]
    if (bot === 'Broken') throw new Error('bot not found')
    if (bot === 'Busy') return envelope({ items: [], nextCursor: 'more' })
    if (!args.includes('--cursor'))
      return envelope({ items: [{ number: 1, status: 'needs_you', title: 'Un', createdAt: 1 }], nextCursor: 'c1' })
    return envelope({ items: [{ number: 2, status: 'done', title: 'Deux', createdAt: 2 }], nextCursor: null })
  }
  const board = await loadBoard(runner, async () => [])
  assert.deepEqual(
    board.items.map((row) => [row.bot, row.number]),
    [['Cofounder', 1]]
  )
  assert.deepEqual(board.failures, [
    { bot: 'Broken', reason: 'bot not found' },
    { bot: 'Busy', reason: 'coupé à 500 cartes' }
  ])
  // pictures travel one bot per message, never with the board
  assert.equal('avatars' in board, false)
  assert.ok(calls.every((args) => args.at(-1) === '--json'))
  assert.ok(
    calls.every((args) => ['list', 'item'].includes(args[1]) && !['set', 'done', 'cancel', 'comment'].includes(args[2]))
  )
})

test("sends one bot's avatar, and none when it is too heavy for a panel message", async () => {
  const pictures = async (names: string[]) => ({
    Light: 'data:image/png;base64,AA',
    Heavy: `data:image/png;base64,${'A'.repeat(MAX_AVATAR)}`,
    Asked: names.join()
  })
  assert.equal(await avatarOf('Light', pictures), 'data:image/png;base64,AA')
  assert.equal(await avatarOf('Asked', pictures), 'Asked')
  assert.equal(await avatarOf('Heavy', pictures), null)
  assert.equal(await avatarOf('Nobody', pictures), null)
  assert.equal(
    await avatarOf('Light', async () => {
      throw new Error('unreadable')
    }),
    null
  )
})

test("ties an item raised in a group's room to that group, and names the group's members", async () => {
  const runner = async (args: string[]) =>
    args[1] === 'list'
      ? envelope({
          bots: [
            { id: 'b1', name: 'Cofounder' },
            { id: 'b2', name: 'Release Manager' }
          ]
        })
      : envelope({
          items: [
            { number: 1, status: 'needs_you', title: 'Un', createdAt: 1, chat: { id: 'bot-group-member-1' } },
            { number: 2, status: 'needs_you', title: 'Deux', createdAt: 2, chat: { id: 'home' } }
          ]
        })
  const room = {
    id: 'g1',
    name: 'Dev Group',
    memberIds: ['b2', 'gone', 'b1'],
    workspaceId: 'w1',
    sessionIds: ['bot-group-member-1']
  }
  const empty = { ...room, id: 'g2', memberIds: ['gone'], sessionIds: [] }
  const board = await loadBoard(runner, async () => [room, empty])
  assert.deepEqual(board.groups, [{ id: 'g1', name: 'Dev Group', members: ['Release Manager', 'Cofounder'] }])
  assert.deepEqual(
    board.items.filter((row) => row.bot === 'Cofounder').map((row) => [row.number, row.groupId]),
    [
      [1, 'g1'],
      [2, null]
    ]
  )
})

test("a chat of a group's room opens the group's home, where Orca shows the room", async () => {
  const opened: string[] = []
  const room = { id: 'g1', name: 'Dev Group', memberIds: [], workspaceId: 'w1', sessionIds: ['bot-group-member-1'] }
  const runner = async () => envelope({ agents: [] })
  assert.deepEqual(
    await openChat(runner, async (id) => void opened.push(id), { chatId: 'bot-group-member-1', bot: 'Cofounder' }, [
      room
    ]),
    {
      opened: true
    }
  )
  assert.deepEqual(opened, ['w1'])
  // its home deleted, the chat opens where Orca still lists it
  const listed = async () => envelope({ agents: [{ orcaSessionId: 'bot-group-member-1', worktreeId: 'w2' }] })
  const refuseHome = async (id: string) => {
    if (id === 'w1') throw new Error('workspace not found')
    opened.push(id)
  }
  assert.deepEqual(await openChat(listed, refuseHome, { chatId: 'bot-group-member-1', bot: 'Cofounder' }, [room]), {
    opened: true
  })
  assert.deepEqual(opened, ['w1', 'w2'])
})

test("opens the workspace that holds the item's chat", async () => {
  const runner = async () =>
    envelope({ agents: [{ orcaSessionId: 'chat-1', worktreeId: 'folder:abc' }, { orcaSessionId: 'other' }] })
  const opened: string[] = []
  const open = async (id: string) => void opened.push(id)
  assert.deepEqual(await openChat(runner, open, { chatId: 'chat-1', bot: 'Cofounder' }), { opened: true })
  assert.deepEqual(opened, ['folder:abc'])
})

/** An Orca that shows those chats, each in its workspace, and lists these as each bot's own. */
const chatsOf =
  (shown: Record<string, string>, chats: Record<string, unknown[]>, calls: string[] = [], focus = true) =>
  async (args: string[]) => {
    calls.push(args.join(' '))
    if (args[0] === 'agent')
      return envelope({
        agents: Object.entries(shown).map(([orcaSessionId, worktreeId]) => ({ orcaSessionId, worktreeId }))
      })
    if (args[2] === 'open') {
      if (!focus) throw new Error('Unknown command: bot chats open')
      return envelope({ focused: true })
    }
    return envelope({ chats: chats[args[args.indexOf('--bot') + 1]!] ?? [] })
  }
const HOMES = {
  'Garden Helper': [
    { id: 'old-home', home: true, homeOf: 'owner', closed: true },
    { id: 'mate-home', home: true, homeOf: { person: 'p2' }, closed: false },
    { id: 'task', home: false, closed: false },
    { id: 'garden-home', home: true, homeOf: 'owner', closed: false }
  ],
  'Trip Planner': [{ id: 'trip-home', home: true, homeOf: 'owner', closed: false }]
}
const SHOWN = { 'trip-home': 'folder:trip', 'mate-home': 'folder:garden', 'garden-home': 'folder:garden' }

test("a closed chat opens its own bot's Home Chat, on the chat's tab where Orca can pick it", async () => {
  const closed = { chatId: 'closed', bot: 'Garden Helper' }
  const opened: string[] = []
  const open = async (id: string) => void opened.push(id)
  const calls: string[] = []
  assert.deepEqual(await openChat(chatsOf(SHOWN, HOMES, calls), open, closed), { opened: true })
  assert.deepEqual(opened, ['folder:garden'])
  assert.equal(calls.at(-1), 'bot chats open garden-home --bot Garden Helper --focus --environment local --json')
  // an Orca without that command still shows the bot's workspace
  assert.deepEqual(await openChat(chatsOf(SHOWN, HOMES, [], false), open, closed), { opened: true })
  // a Home Chat that runs with no tab gets one
  assert.deepEqual(await openChat(chatsOf({}, HOMES), open, closed), { opened: true })
  assert.deepEqual(opened, ['folder:garden', 'folder:garden'])
  // so does one whose workspace will not open; with no tab to pick either, Orca's refusal is passed on
  const refuse = async () => {
    throw new Error('workspace not found')
  }
  assert.deepEqual(await openChat(chatsOf(SHOWN, HOMES), refuse, closed), { opened: true })
  await assert.rejects(openChat(chatsOf(SHOWN, HOMES, [], false), refuse, closed), /workspace not found/)
  // on a paired server, its workspace is opened here and that server's own window is left alone
  const there: string[] = []
  assert.deepEqual(await openChat(chatsOf(SHOWN, HOMES, there), open, closed, [], 'build-mac'), { opened: true })
  assert.deepEqual(there, [
    'agent list --environment build-mac --json',
    'bot chats --bot Garden Helper --environment build-mac --json'
  ])
})

test("an item of a group whose room is gone opens the chat of the bot that raised it, never another member's", async () => {
  const opened: string[] = []
  const room = { id: 'g1', name: 'Dev Group', memberIds: [], workspaceId: 'w1', sessionIds: ['bot-group-member-1'] }
  const open = async (id: string) => {
    if (id === 'w1') throw new Error('workspace not found')
    opened.push(id)
  }
  const raised = { chatId: 'bot-group-member-1', bot: 'Garden Helper' }
  assert.deepEqual(await openChat(chatsOf(SHOWN, HOMES), open, raised, [room]), { opened: true })
  assert.deepEqual(opened, ['folder:garden'])
})

test('with no chat left to open, nothing opens and the panel is told why', async () => {
  const never = async () => assert.fail('nothing should open')
  const closed = { chatId: 'closed', bot: 'Garden Helper' }
  const old = HOMES['Garden Helper'].slice(0, 3)
  for (const runner of [
    chatsOf(SHOWN, {}),
    chatsOf({ ...SHOWN, 'old-home': 'folder:garden' }, { 'Garden Helper': old }),
    chatsOf({}, HOMES, [], false)
  ])
    assert.deepEqual(await openChat(runner, never, closed), {
      opened: false,
      reason:
        "Ni ce chat ni le Home Chat de Garden Helper ne sont ouverts dans Orca. Ouvre Garden Helper depuis la barre latérale d'Orca."
    })
})

test("a snooze kept here holds until its date and wins over Orca's earlier one; an ended one is ignored", async () => {
  const { withSnoozes, waitingOnYou } = await import('./worker')
  const board = {
    loadedAt: NOW,
    failures: [],
    groups: [],
    snoozedHere: [],
    items: [item({ number: 1 }), item({ number: 2, snoozedUntil: NOW + DAY }), item({ number: 3 })]
  }
  const snoozed = withSnoozes(board, { ':1': NOW + 2 * DAY, ':2': NOW + 3 * DAY, ':3': NOW - 1 }, NOW)
  assert.deepEqual(
    snoozed.items.map((row) => row.snoozedUntil),
    [NOW + 2 * DAY, NOW + 3 * DAY, null]
  )
  assert.deepEqual(snoozed.snoozedHere, [':1', ':2'])
  assert.deepEqual(
    waitingOnYou(snoozed, NOW).map((row) => row.number),
    [3]
  )
  // the day comes: the item waits on you again
  assert.deepEqual(
    waitingOnYou(snoozed, NOW + 2 * DAY + 1).map((row) => row.number),
    [1, 3]
  )
})

test('the first read notifies nothing; later, one arrival names its bot and several are summed up', async () => {
  const { arrivals, notificationOf, attentionLine } = await import('./worker')
  const a = item({ number: 1, bot: 'Cofounder', title: 'Choisir' })
  const b = item({ number: 2, bot: 'Release Manager' })
  assert.deepEqual(arrivals(null, [a]), [])
  assert.deepEqual(arrivals(new Map([[':1', 'Cofounder']]), [a, b]), [b])
  assert.deepEqual(notificationOf([a]), { title: 'Cofounder a besoin de toi', body: '1 Choisir' })
  assert.deepEqual(notificationOf([a, b]), {
    title: "2 nouvelles cartes t'attendent",
    body: 'Cofounder, Release Manager'
  })
  assert.equal(notificationOf([]), null)
  assert.deepEqual(attentionLine([a, b]), {
    text: 'Bots 2',
    tone: 'warning',
    tooltip: "Bot Inbox : 2 cartes t'attendent chez 2 bots"
  })
  assert.equal(attentionLine([]).tone, 'neutral')
})

test('an unreadable bot keeps its items known, so its answer is no flood, and the count says it is a floor', async () => {
  const { nextKnown, arrivals, attentionLine } = await import('./worker')
  const a = item({ number: 1, bot: 'Cofounder' })
  const b = item({ number: 2, bot: 'Broken' })
  const known = nextKnown(
    new Map([
      [':1', 'Cofounder'],
      [':2', 'Broken']
    ]),
    [a],
    ['Broken']
  )
  assert.deepEqual([...known.keys()], [':1', ':2'])
  assert.deepEqual(arrivals(known, [a, b]), [])
  // a paired server's item of the same number is another item, and news
  const paired = item({ number: 1, bot: 'Reviewer', server: 'build-mac' })
  assert.deepEqual(arrivals(known, [a, b, paired]), [paired])
  assert.deepEqual([...nextKnown(known, [a, paired], []).keys()], [':1', 'build-mac:1'])
  assert.deepEqual(attentionLine([a], ['Broken']), {
    text: 'Bots 1+',
    tone: 'warning',
    tooltip: "Bot Inbox : 1 carte t'attend\nBroken illisible"
  })
})

test('an answer goes to the chat that owns the item, only while the item still waits on you', async () => {
  const { answerItem } = await import('./worker')
  const calls: string[][] = []
  let status = 'needs_you'
  const runner = async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'bot')
      return envelope({
        item: {
          number: 62,
          status,
          title: 'Jeton Sentry',
          owner: { name: 'Security Officer' },
          question: { eventId: 'e1066' }
        }
      })
    return envelope({ sent: true })
  }
  assert.deepEqual(
    await answerItem(runner, 62, [{ question: 'Tu les changes ?', reply: '  Oui\u0007 ' }], null, null, '', 'e1066'),
    {
      sent: true,
      question: 'e1066'
    }
  )
  const send = calls.find((args) => args[0] === 'orchestration')!
  assert.deepEqual(send.slice(0, 10), [
    'orchestration',
    'send',
    '--from',
    'plugin:bot-inbox',
    '--to',
    'bot:Security Officer',
    '--type',
    'status',
    '--item',
    '62'
  ])
  assert.match(send[send.indexOf('--body') + 1]!, /Question : Tu les changes \?\nRéponse : Oui\n/)
  calls.length = 0
  status = 'done'
  assert.deepEqual(await answerItem(runner, 62, [{ question: 'Q', reply: 'Oui' }]), {
    sent: false,
    reason: "La carte n'attend plus ta réponse"
  })
  assert.ok(calls.every((args) => args[0] !== 'orchestration'))
  assert.deepEqual(await answerItem(runner, 62, [{ question: 'Q', reply: '   ' }]), {
    sent: false,
    reason: 'Choisis ou écris une réponse'
  })
})

test('every option of a question that accepts several reaches the bot, with a long reply of your own', async () => {
  const { answerItem } = await import('./worker')
  let body = ''
  const runner = async (args: string[]) => {
    if (args[0] === 'orchestration') body = args[args.indexOf('--body') + 1]!
    return envelope({ item: { status: 'needs_you', title: 'T', owner: { name: 'Cofounder' } } })
  }
  const options = Array.from({ length: 8 }, (_, at) => `${at}${'x'.repeat(149)}`)
  const reply = [...options, 'y'.repeat(1000)].join(', ')
  assert.deepEqual(await answerItem(runner, 62, [{ question: 'Q', reply }]), { sent: true, question: '' })
  assert.ok(body.includes(reply))
})

test('a question already answered from here is not answered twice, and a new question can be', async () => {
  const { answerItem } = await import('./worker')
  let question = 'e1066'
  const runner = async (args: string[]) =>
    args[0] === 'bot'
      ? envelope({
          item: { status: 'needs_you', title: 'T', owner: { name: 'Cofounder' }, question: { eventId: question } }
        })
      : envelope({ sent: true })
  assert.deepEqual(await answerItem(runner, 5, [{ question: 'Q', reply: 'Oui' }], 'e1066', null, '', 'e1066'), {
    sent: false,
    reason: "Tu as déjà répondu ; Cofounder ne l'a pas encore lu"
  })
  question = 'e2000'
  assert.equal((await answerItem(runner, 5, [{ question: 'Q', reply: 'Oui' }], 'e1066', null, '', 'e2000')).sent, true)
})

test('an answered card waits on its bot until the bot asks something else or moves it', async () => {
  const { withAnswers, waitingOnYou } = await import('./worker')
  const at = NOW - 60_000
  const board = {
    loadedAt: NOW,
    failures: [],
    groups: [],
    snoozedHere: [],
    items: [
      item({ number: 1, questionId: 'e1' }),
      item({ number: 2, questionId: 'e9' }),
      item({ number: 3, questionId: 'e3' })
    ]
  }
  const shown = withAnswers(board, { ':1': { question: 'e1', at }, ':2': { question: 'e2', at } })
  assert.deepEqual(
    shown.items.map((row) => [row.number, row.status, row.answeredAt]),
    [
      [1, 'waiting', at],
      [2, 'needs_you', null],
      [3, 'needs_you', null]
    ]
  )
  assert.match(shown.items[0]!.waitsOn!, /^que Cofounder lise ta réponse, envoyée à/)
  assert.deepEqual(
    waitingOnYou(shown, NOW).map((row) => row.number),
    [2, 3]
  )
})

test('on an English machine the bot gets its answer in English, and the status bar and notifications speak it', async () => {
  const { answerBody, answerItem, attentionLine, notificationOf, failedLine } = await import('./worker')
  await inLanguage('en', async () => {
    assert.equal(
      answerBody(62, 'Sentry token', [{ question: 'Rotate them?', reply: 'Yes' }]),
      [
        'Answer from your owner to item 62 "Sentry token", sent from the Bot Inbox panel.',
        '',
        'Question: Rotate them?\nAnswer: Yes',
        '',
        'Carry on accordingly, then reply in this chat or update item 62 with orca bot item comment or set.'
      ].join('\n')
    )
    assert.match(
      answerBody(5, 'T', [
        { question: 'A?', reply: 'x' },
        { question: 'B?', reply: 'y' }
      ]),
      /\n- A\?\n {2}Answer: x\n- B\?\n {2}Answer: y\n/
    )
    const calls: string[][] = []
    const runner = async (args: string[]) => {
      calls.push(args)
      return args[0] === 'bot'
        ? envelope({
            item: { status: 'needs_you', title: 'T', owner: { name: 'Cofounder' }, question: { eventId: 'e1' } }
          })
        : envelope({ sent: true })
    }
    await answerItem(runner, 5, [{ question: 'Q', reply: 'Yes' }], null, null, '', 'e1')
    const send = calls.find((args) => args[0] === 'orchestration')!
    assert.equal(send[send.indexOf('--subject') + 1], 'Your answer to item 5')
    assert.deepEqual(await answerItem(runner, 5, [{ question: 'Q', reply: ' ' }]), {
      sent: false,
      reason: 'Pick or write an answer'
    })
    const a = item({ number: 1, bot: 'Cofounder', title: 'Pick' })
    const b = item({ number: 2, bot: 'Release Manager' })
    assert.deepEqual(attentionLine([a, b], ['Broken']), {
      text: 'Bots 2+',
      tone: 'warning',
      tooltip: 'Bot Inbox: 2 items need you across 2 bots\nBroken unreadable'
    })
    assert.equal(attentionLine([a]).tooltip, 'Bot Inbox: 1 item needs you')
    assert.equal(attentionLine([]).tooltip, 'Bot Inbox: nothing needs you')
    assert.equal(failedLine('timeout').tooltip, 'Bot Inbox: could not read the bots (timeout)')
    assert.deepEqual(notificationOf([a]), { title: 'Cofounder needs you', body: '1 Pick' })
    assert.equal(notificationOf([a, b])?.title, '2 new items need you')
  })
})

test('on a Korean machine the bot gets its answer in Korean, and the status bar and notifications speak it', async () => {
  const { answerBody, answerItem, attentionLine, notificationOf, failedLine, withAnswers } = await import('./worker')
  await inLanguage('ko', async () => {
    assert.equal(
      answerBody(62, 'Sentry token', [{ question: '교체할까요?', reply: '네' }]),
      [
        '항목 62 「Sentry token」에 대한 소유자의 답변입니다. 봇 받은편지함 패널에서 보냈습니다.',
        '',
        '질문: 교체할까요?\n답변: 네',
        '',
        '답변에 따라 진행한 뒤 이 채팅에 회신하거나 orca bot item comment 또는 set 명령으로 62번 항목을 업데이트하세요.'
      ].join('\n')
    )
    const waitingBoard = withAnswers(
      {
        loadedAt: NOW,
        failures: [],
        groups: [],
        snoozedHere: [],
        items: [item({ number: 1, bot: '매니저', questionId: 'e1' })]
      },
      { ':1': { question: 'e1', at: NOW - 60_000 } }
    )
    assert.match(waitingBoard.items[0]!.waitsOn!, /^매니저의 내 답변 확인 \(.+ 전송\)$/)
    assert.match(
      answerBody(5, 'T', [
        { question: 'A?', reply: 'x' },
        { question: 'B?', reply: 'y' }
      ]),
      /\n- A\?\n {2}답변: x\n- B\?\n {2}답변: y\n/
    )
    const calls: string[][] = []
    const runner = async (args: string[]) => {
      calls.push(args)
      return args[0] === 'bot'
        ? envelope({
            item: { status: 'needs_you', title: 'T', owner: { name: '매니저' }, question: { eventId: 'e1' } }
          })
        : envelope({ sent: true })
    }
    await answerItem(runner, 5, [{ question: 'Q', reply: '네' }], null, null, '', 'e1')
    const send = calls.find((args) => args[0] === 'orchestration')!
    assert.equal(send[send.indexOf('--subject') + 1], '항목 5에 대한 답변')
    assert.deepEqual(await answerItem(runner, 5, [{ question: 'Q', reply: ' ' }]), {
      sent: false,
      reason: '답변을 선택하거나 입력하세요.'
    })
    const a = item({ number: 1, bot: '매니저', title: 'Pick' })
    const b = item({ number: 2, bot: 'QA' })
    assert.deepEqual(attentionLine([a, b], ['Broken']), {
      text: 'Bots 2+',
      tone: 'warning',
      tooltip: '봇 받은편지함 · 답변이 필요한 항목 2개 · 봇 2개\n읽지 못한 봇: Broken'
    })
    assert.equal(attentionLine([a]).tooltip, '봇 받은편지함 · 답변이 필요한 항목 1개')
    assert.equal(attentionLine([]).tooltip, '봇 받은편지함 · 답변할 항목 없음')
    assert.equal(failedLine('timeout').tooltip, '봇 받은편지함 · 봇을 읽지 못했습니다 (timeout)')
    assert.deepEqual(notificationOf([a]), { title: '매니저에게 답변이 필요합니다', body: '1 Pick' })
    assert.equal(notificationOf([a, b])?.title, '답변할 새 항목 2개')
  })
})

test("a paired server's bots are read on that server, this computer's bots here", async () => {
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'list')
      return envelope({
        bots: [{ name: 'Local' }, { name: 'Reviewer', server: { name: 'build-mac', on: 'build-mac' } }],
        unreachable: []
      })
    const bot = args[args.indexOf('--bot') + 1]
    const remote = args.includes('build-mac')
    // as Orca answers: a server's bot is unknown to the other computer
    if ((bot === 'Reviewer') !== remote) throw new Error(`No bot named ${bot}`)
    return envelope({ items: [{ number: bot === 'Reviewer' ? 76 : 3, status: 'needs_you', title: 'T', createdAt: 1 }] })
  }
  const board = await loadBoard(runner, async () => [])
  assert.deepEqual(board.failures, [])
  assert.deepEqual(
    board.items.map((row) => [row.bot, row.number, row.server]),
    [
      ['Local', 3, null],
      ['Reviewer', 76, 'build-mac']
    ]
  )
  const list = calls.find((args) => args.includes('Reviewer'))!
  assert.deepEqual(list.slice(-3), ['--environment', 'build-mac', '--json'])
  // said outright, so an inherited ORCA_ENVIRONMENT sends none of this computer's reads elsewhere
  assert.deepEqual(calls.find((args) => args.includes('Local'))!.slice(-3), ['--environment', 'local', '--json'])
  assert.deepEqual(calls[0], ['bot', 'list', '--environment', 'local', '--json'])
})

test("an item of a paired server's bot is shown and answered on that server", async () => {
  const { answerItem, imageOf, showItem } = await import('./worker')
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'bot')
      return envelope({
        item: { number: 76, status: 'needs_you', title: 'T', owner: { name: 'Reviewer' }, question: { eventId: 'e7' } }
      })
    return envelope({ sent: true })
  }
  await showItem(runner, 76, 'build-mac')
  assert.deepEqual(calls[0], ['bot', 'item', 'show', '76', '--environment', 'build-mac', '--json'])
  calls.length = 0
  assert.deepEqual(await answerItem(runner, 76, [{ question: 'Q', reply: 'Oui' }], null, 'build-mac', '', 'e7'), {
    sent: true,
    question: 'e7'
  })
  assert.deepEqual(calls[0], ['bot', 'item', 'show', '76', '--environment', 'build-mac', '--json'])
  const send = calls.find((args) => args[0] === 'orchestration')!
  assert.equal(send[send.indexOf('--to') + 1], 'bot:Reviewer')
  assert.deepEqual(send.slice(-3), ['--environment', 'build-mac', '--json'])
  // this computer's bot: this computer's Orca, whatever the worker inherited
  calls.length = 0
  await answerItem(runner, 76, [{ question: 'Q', reply: 'Oui' }], null, null, '', 'e7')
  await showItem(runner, 3)
  await imageOf(runner, 3, 'e1', 0)
  assert.equal(calls.length, 4)
  assert.ok(calls.every((args) => args.slice(-3).join(' ') === '--environment local --json'))
})

test("a paired server's chat is found on that server and opened here, a Git worktree by this Orca's id for it", async () => {
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    return envelope({
      agents: [
        { orcaSessionId: 'bot-chat', worktreeId: 'folder:4034f436' },
        { orcaSessionId: 'worker-chat', worktreeId: 'repo-1::/Users/alice/projects/demo-app' }
      ]
    })
  }
  const opened: string[] = []
  const open = async (id: string) => void opened.push(id)
  const list = async () => [
    {
      id: 'identity:local|repo-9::/Users/alice/projects/demo-app',
      path: '/Users/alice/projects/demo-app',
      hostId: 'local'
    },
    {
      id: 'identity:runtime:470a|repo-1::/Users/alice/projects/demo-app',
      path: '/Users/alice/projects/demo-app',
      hostId: 'runtime:470a'
    }
  ]
  assert.deepEqual(await openChat(runner, open, { chatId: 'bot-chat', bot: 'Cofounder' }, [], 'build-mac', list), {
    opened: true
  })
  assert.deepEqual(calls[0], ['agent', 'list', '--environment', 'build-mac', '--json'])
  assert.deepEqual(await openChat(runner, open, { chatId: 'worker-chat', bot: 'Cofounder' }, [], 'build-mac', list), {
    opened: true
  })
  assert.deepEqual(opened, ['folder:4034f436', 'identity:runtime:470a|repo-1::/Users/alice/projects/demo-app'])
  // a worktree this Orca does not list is tried by the server's own id
  opened.length = 0
  await openChat(runner, open, { chatId: 'worker-chat', bot: 'Cofounder' }, [], 'build-mac', async () => [])
  assert.deepEqual(opened, ['repo-1::/Users/alice/projects/demo-app'])
})

const illustrated = (images: { path: string; name: string }[]) => async () =>
  envelope({ item: { number: 12, status: 'needs_you', question: { eventId: 'e1', text: 'Laquelle ?', images } } })
const picture = (bytes = 3) => ({ type: 'image/png' as const, width: 1200, height: 900, data: Buffer.alloc(bytes) })

test('an unfolded item says the size of each image, and which ones the panel cannot show', async () => {
  const { showItem } = await import('./worker')
  const runner = illustrated([
    { path: '/store/une.png', name: 'une.png' },
    { path: '/store/lourde.png', name: 'lourde.png' }
  ])
  const detail = await showItem(runner, 12, null, async (path) =>
    path === '/store/une.png' ? { width: 1200, height: 900 } : null
  )
  assert.deepEqual(detail.images, [
    { name: 'une.png', size: { width: 1200, height: 900 } },
    { name: 'lourde.png', size: null }
  ])
  // no path ever reaches the panel
  assert.equal(JSON.stringify(detail).includes('/store'), false)
})

test("a paired server's images are counted, and never read on this computer", async () => {
  const { imageOf, showItem } = await import('./worker')
  const runner = illustrated([{ path: '/store/une.png', name: 'une.png' }])
  const read = async () => assert.fail('read a path of another computer')
  assert.deepEqual((await showItem(runner, 12, 'build-mac', read)).images, [{ name: 'une.png', size: null }])
  assert.equal(await imageOf(runner, 12, 'e1', 0, 'build-mac', read), null)
})

test('what is no item number never reaches the CLI', async () => {
  const { answerItem, imageOf, showItem } = await import('./worker')
  const calls: string[][] = []
  const runner = async (args: string[]) => {
    calls.push(args)
    return envelope({})
  }
  for (const sent of ['--environment=x', '12', 0, -1, 1.5, NaN, null, undefined]) {
    const number = sent as number
    await assert.rejects(showItem(runner, number), /not an item number/)
    await assert.rejects(imageOf(runner, number, 'e1', 0), /not an item number/)
    await assert.rejects(answerItem(runner, number, [{ question: 'Q', reply: 'Oui' }]), /not an item number/)
  }
  assert.deepEqual(calls, [])
})

test('an image is asked for by its place in the question shown, and no other question gives one', async () => {
  const { imageOf } = await import('./worker')
  const runner = illustrated([
    { path: '/store/une.png', name: 'une.png' },
    { path: '/store/deux.png', name: 'deux.png' }
  ])
  const paths: string[] = []
  const read = async (path: string) => {
    paths.push(path)
    return picture()
  }
  assert.deepEqual(await imageOf(runner, 12, 'e1', 1, null, read), {
    src: 'data:image/png;base64,AAAA',
    width: 1200,
    height: 900
  })
  assert.deepEqual(paths, ['/store/deux.png'])
  assert.equal(await imageOf(runner, 12, 'e0', 1, null, read), null)
  assert.equal(await imageOf(runner, 12, 'e1', 2, null, read), null)
  assert.equal(await imageOf(runner, 12, 'e1', -1, null, read), null)
  assert.equal(await imageOf(runner, 12, 'e1', '__proto__' as unknown as number, null, read), null)
  assert.equal(paths.length, 1)
})

test('images asked for together are read one at a time, and one that fails holds none of the others', async () => {
  const { imageOf } = await import('./worker')
  const runner = illustrated(['/a/un.png', '/a/deux.png', '/a/trois.png'].map((path) => ({ path, name: 'x' })))
  let reading = 0
  const read = async (path: string) => {
    assert.equal(++reading, 1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    reading--
    if (path === '/a/un.png') throw new Error('unreadable')
    return { type: 'image/png' as const, data: Buffer.from(path), width: 1, height: 1 }
  }
  const [first, ...others] = await Promise.allSettled([0, 1, 2].map((at) => imageOf(runner, 12, 'e1', at, null, read)))
  assert.equal(first!.status === 'rejected' && first!.reason.message, 'unreadable')
  assert.deepEqual(
    others.map((other) => other.status === 'fulfilled' && other.value?.src),
    ['/a/deux.png', '/a/trois.png'].map((path) => `data:image/png;base64,${Buffer.from(path).toString('base64')}`)
  )
})

test('the largest image and the fullest item each fit in one panel message', async () => {
  const { imageOf, showItem } = await import('./worker')
  const { MAX_IMAGE_BYTES } = await import('./server/images')
  const cap = 1024 * 1024
  const room = 64 * 1024
  const read = async () => picture(MAX_IMAGE_BYTES)
  // Orca attaches twenty images at most, with names of 200 bytes at most
  const full = Array.from({ length: 20 }, () => ({ path: '/store/une.png', name: 'n'.repeat(200) }))
  const image = await imageOf(illustrated(full), 12, 'e1', 0, null, read)
  assert.ok(image)
  assert.ok(Buffer.byteLength(JSON.stringify({ image })) < cap - room)
  // the content carries sizes, never the images themselves
  assert.ok(Buffer.byteLength(JSON.stringify(await showItem(illustrated(full), 12))) < room)
})
