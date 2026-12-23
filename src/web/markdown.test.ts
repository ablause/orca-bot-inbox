import { assert, test } from 'orca/testing'
import { parseInline, parseMarkdown } from './markdown'

test('blocks: headings, paragraphs joined across lines, lists, code, rules and quotes', () => {
  const blocks = parseMarkdown(
    '### Détail\n\nPremière ligne\nsuite.\n\n- un\n- deux\n  suite de deux\n1. a\n2. b\n\n```\nx = 1\n```\n---\n> note'
  )
  assert.deepEqual(
    blocks.map((block) => block.kind),
    ['heading', 'paragraph', 'list', 'list', 'code', 'rule', 'quote']
  )
  assert.deepEqual(blocks[1], { kind: 'paragraph', inline: [{ kind: 'text', text: 'Première ligne suite.' }] })
  assert.deepEqual(blocks[2], {
    kind: 'list',
    ordered: false,
    items: [
      [{ kind: 'text', text: 'un' }],
      [
        { kind: 'text', text: 'deux' },
        { kind: 'text', text: ' suite de deux' }
      ]
    ]
  })
  assert.equal(blocks[3].kind === 'list' && blocks[3].ordered, true)
  assert.deepEqual(blocks[4], { kind: 'code', text: 'x = 1' })
})

test('inline: bold, italics and code, web links, no markup passed through', () => {
  assert.deepEqual(parseInline('**Le problème.** voir `cmd` et [PR 140](https://x) *vite* <b>'), [
    { kind: 'strong', text: 'Le problème.' },
    { kind: 'text', text: ' voir ' },
    { kind: 'code', text: 'cmd' },
    { kind: 'text', text: ' et ' },
    { kind: 'text', text: 'PR 140', href: 'https://x/' },
    { kind: 'text', text: ' ' },
    { kind: 'em', text: 'vite' },
    { kind: 'text', text: ' <b>' }
  ])
})

test('a French question mark stays on the line of its word, and code keeps its spaces', () => {
  assert.deepEqual(parseInline('Tu crées le jeton ? `a ? b` « oui »'), [
    { kind: 'text', text: 'Tu crées le jeton\u00a0? ' },
    { kind: 'code', text: 'a ? b' },
    { kind: 'text', text: ' «\u00a0oui\u00a0»' }
  ])
})

const links = (source: string) =>
  parseInline(source).flatMap((part) => (part.href ? [[part.text, part.href, part.kind]] : []))
const shown = (source: string) =>
  parseInline(source)
    .map((part) => part.text)
    .join('')

test('links: http and https open, any other scheme or a user name in the address stays text', () => {
  assert.deepEqual(links('[a](http://x.dev/1) [b](HTTPS://x.dev/2 "title")'), [
    ['a', 'http://x.dev/1', 'text'],
    ['b', 'https://x.dev/2', 'text']
  ])
  for (const target of [
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc/passwd',
    'mailto:a@x.dev',
    'orca://pair',
    '//x.dev',
    'docs/a.md',
    'https://',
    'https://github.com@evil.dev/'
  ]) {
    assert.deepEqual(links(`[text](${target})`), [], target)
    assert.equal(shown(`[text](${target})`), 'text', target)
  }
})

test('links: brackets in the text, parentheses in the address, code and bold around', () => {
  assert.deepEqual(links('[[ENG-12] Fix `a.ts`](https://x.dev/w/A_(b)) then [c](https://x.dev/c)'), [
    ['[ENG-12] Fix a.ts', 'https://x.dev/w/A_(b)', 'text'],
    ['c', 'https://x.dev/c', 'text']
  ])
  assert.deepEqual(links('**[PR 140](https://x.dev/140)**'), [['PR 140', 'https://x.dev/140', 'strong']])
  assert.deepEqual(links('`[a](https://x.dev)` [x] (https)'), [])
})

test('links: a bare address opens without the punctuation around it, also on a continued list line', () => {
  const source = 'Voir (https://x.dev/a_b__c?d=1), puis https://x.dev/A_(b).'
  assert.deepEqual(
    links(source).map(([, href]) => href),
    ['https://x.dev/a_b__c?d=1', 'https://x.dev/A_(b)']
  )
  assert.equal(shown(source), source)
  assert.deepEqual(
    links('[voir https://x.dev/i?f[state]=open&q=a:*&p=2] **https://x.dev/b**').map(([text]) => text),
    ['https://x.dev/i?f[state]=open&q=a:*&p=2', 'https://x.dev/b']
  )
  for (const [text, href] of [
    ['https://x.dev/a를 확인하세요', 'https://x.dev/a'],
    ['링크(https://x.dev/a)를 보세요', 'https://x.dev/a'],
    ['https://x.dev/a。次', 'https://x.dev/a'],
    ['https://x.dev/a—voir', 'https://x.dev/a'],
    ['«https://x.dev/a»', 'https://x.dev/a'],
    ['|https://x.dev/a|open|', 'https://x.dev/a'],
    ['_https://x.dev/a_.', 'https://x.dev/a'],
    ['see __https://x.dev/a_b__', 'https://x.dev/a_b'],
    ['https://x.dev/a_', 'https://x.dev/a_'],
    ['https://ko.wikipedia.org/wiki/서울', 'https://ko.wikipedia.org/wiki/%EC%84%9C%EC%9A%B8'],
    ['https://x.dev를 보세요', 'https://x.dev/'],
    ['https://x.dev/를 보세요', 'https://x.dev/'],
    ['https://x.dev:3000에서', 'https://x.dev:3000/'],
    ['링크(https://x.dev)를 보세요', 'https://x.dev/'],
    ['https://x.dev(참고)', 'https://x.dev/'],
    ['_https://x.dev_를', 'https://x.dev/'],
    ['(http://localhost:3000)에서', 'http://localhost:3000/'],
    ['http://nas:8080에서 확인하세요', 'http://nas:8080/'],
    ['https://x.dev/에서도 볼 수 있습니다', 'https://x.dev/'],
    ['https://x.dev/docs/から始めて', 'https://x.dev/docs/'],
    ['(https://x.dev/12)(참고)', 'https://x.dev/12'],
    ['https://github.com/orca/にアクセスしてください', 'https://github.com/orca/'],
    ['_https://x.dev/a_를 보세요', 'https://x.dev/a'],
    ['https://x.dev/a(참고)', 'https://x.dev/a'],
    ['https://ko.wikipedia.org/wiki/서울_(동음이의)', new URL('https://ko.wikipedia.org/wiki/서울_(동음이의)').href],
    ['https://ko.wikipedia.org/wiki/파일:서울.jpg', new URL('https://ko.wikipedia.org/wiki/파일:서울.jpg').href],
    ['https://ja.wikipedia.org/wiki/人々', new URL('https://ja.wikipedia.org/wiki/人々').href],
    ['https://example.한국/a', new URL('https://example.한국/a').href],
    ['https://example한국.com/a', new URL('https://example한국.com/a').href],
    ['https://v.dev/?urls=https://a.dev,https://b.dev', 'https://v.dev/?urls=https://a.dev,https://b.dev'],
    ['~~https://x.dev/a~~', 'https://x.dev/a'],
    ['https://x.dev/a\\_b', 'https://x.dev/a_b'],
    [`https://x.dev/a${')'.repeat(20_000)}`, 'https://x.dev/a'],
    ['https://x.dev/été', 'https://x.dev/%C3%A9t%C3%A9']
  ])
    assert.deepEqual(
      links(text!).map(([, address]) => address),
      [href],
      text
    )
  for (const text of [
    'https://a.dev,https://b.dev',
    '(https://a.dev),(https://b.dev)',
    '~~https://a.dev~~,~~https://b.dev~~',
    '~~https://a.dev~~(https://b.dev)'
  ])
    assert.deepEqual(
      links(text).map(([, address]) => address),
      ['https://a.dev/', 'https://b.dev/'],
      text
    )
  assert.deepEqual(
    links('https://x.dev/1#c-1,https://x.dev/2').map(([, address]) => address),
    ['https://x.dev/1#c-1', 'https://x.dev/2']
  )
  assert.deepEqual(links('https://로 시작하는 주소만'), [])
  // the marks closing an address do not open the next emphasis
  for (const text of ['__https://x.dev/a_b__ and __c__', '__https://x.dev/a_b.__ and __c__'])
    assert.deepEqual(
      parseInline(text).map((part) => part.kind),
      ['text', 'text', 'text', 'strong'],
      text
    )
  assert.deepEqual(
    parseInline('https://x.dev/a **b**').map((part) => part.kind),
    ['text', 'text', 'strong']
  )
  assert.deepEqual(parseMarkdown('- un\n  https://x.dev/a')[0], {
    kind: 'list',
    ordered: false,
    items: [
      [
        { kind: 'text', text: 'un' },
        { kind: 'text', text: ' ' },
        { kind: 'text', text: 'https://x.dev/a', href: 'https://x.dev/a' }
      ]
    ]
  })
})
