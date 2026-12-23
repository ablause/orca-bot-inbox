// The Markdown bots write (headings, lists, bold, code, rules), parsed into blocks and drawn as
// Preact elements: no HTML string ever reaches the page, so a bot's text cannot inject markup.

import { plainText } from '../detail'

/** `href` is set on a link the panel may open: an http or https address, as `new URL` normalises it. */
export type Inline = { kind: 'text' | 'strong' | 'em' | 'code'; text: string; href?: string }
export type Block =
  | { kind: 'heading'; level: number; inline: Inline[] }
  | { kind: 'paragraph'; inline: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; inline: Inline[] }
  | { kind: 'rule' }

// a link's text may hold [brackets] and its address (parentheses), one level deep each
const LINK = /\[((?:[^[\]]|\[[^[\]]*\])+)\]\(((?:[^()]|\([^()]*\))+)\)/
// a bare address also ends at a table pipe, a dash or quote of the prose, and Korean, Chinese or Japanese text
const BARE_URL =
  /https?:\/\/[^\s<>"`|\u2013\u2014\u2018-\u201f«»\u1100-\u11ff\u3000-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]+/
const INLINE = new RegExp(
  `(\`[^\`]+\`)|(\\*\\*[^*]+\\*\\*)|(__[^_]+__)|(\\*[^*\\s][^*]*\\*)|(${LINK.source})|(${BARE_URL.source})`,
  'gi'
)

/** The address a link may open: http and https only, without a user name, which can pass for the host. */
function webAddress(target: string): string | null {
  const address = target.trim().split(/\s/)[0]!.replace(/^<|>$/g, '')
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) return null
  const url = new URL(address)
  return url.username || url.password ? null : url.href
}

/** A bare address without the punctuation of the sentence around it; a bracket it opened stays. */
function trimAddress(address: string): string {
  let end = address.length
  for (; end > 0; end--) {
    const kept = address.slice(0, end)
    const unopened = ['()', '[]'].some(
      ([open, close]) => kept.endsWith(close!) && kept.split(close!).length > kept.split(open!).length
    )
    if (!unopened && !/[.,;:!?'’»”…*]$/.test(kept)) break
  }
  return address.slice(0, end)
}

/** French puts a space before ? ! : ; and », which must not let the mark wrap alone onto the next line. */
function keepMarksAttached(text: string): string {
  return text.replace(/ (?=[?!:;»])/g, '\u00a0').replace(/« /g, '«\u00a0')
}

/** Bold, italics, code and web links; a link to anything else keeps only its text. */
export function parseInline(text: string): Inline[] {
  const parts: Inline[] = []
  const emphasis = (kind: 'strong' | 'em', inner: string) =>
    parts.push(...parseInline(inner).map((part) => (part.kind === 'text' ? { ...part, kind } : part)))
  const link = (label: string, href: string | null) =>
    parts.push({ kind: 'text', text: label, ...(href ? { href } : {}) })
  let at = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index! > at) parts.push({ kind: 'text', text: keepMarksAttached(text.slice(at, match.index)) })
    let token = match[0]
    if (match[1]) parts.push({ kind: 'code', text: token.slice(1, -1) })
    else if (match[2] || match[3]) emphasis('strong', token.slice(2, -2))
    else if (match[4]) emphasis('em', token.slice(1, -1))
    else if (match[5]) link(keepMarksAttached(plainText(match[6]!)), webAddress(match[7]!))
    else {
      token = trimAddress(token)
      // underscores that open right before the address are emphasis, so the ones closing it are too
      const marks = /_+$/.exec(text.slice(0, match.index))?.[0]
      if (marks && token.endsWith(marks)) token = trimAddress(token.slice(0, -marks.length))
      link(token, webAddress(token))
    }
    at = match.index! + token.length
  }
  if (at < text.length) parts.push({ kind: 'text', text: keepMarksAttached(text.slice(at)) })
  return parts
}

const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = []
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join(' ')) })
    paragraph = []
  }
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]
    if (/^\s*```/.test(line)) {
      flush()
      const code: string[] = []
      while (++at < lines.length && !/^\s*```/.test(lines[at])) code.push(lines[at])
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      blocks.push({ kind: 'heading', level: heading[1].length, inline: parseInline(heading[2].trim()) })
      continue
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flush()
      blocks.push({ kind: 'rule' })
      continue
    }
    if (/^\s*>/.test(line)) {
      flush()
      blocks.push({ kind: 'quote', inline: parseInline(line.replace(/^\s*>\s?/, '')) })
      continue
    }
    const item = BULLET.exec(line) ?? NUMBERED.exec(line)
    if (item) {
      flush()
      const ordered = NUMBERED.test(line)
      const last = blocks[blocks.length - 1]
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(parseInline(item[1]))
      else blocks.push({ kind: 'list', ordered, items: [parseInline(item[1])] })
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    // a line indented under a list item continues it
    const last = blocks[blocks.length - 1]
    if (!paragraph.length && /^\s{2,}\S/.test(line) && last?.kind === 'list') {
      last.items[last.items.length - 1].push(...parseInline(` ${line.trim()}`))
      continue
    }
    paragraph.push(line.trim())
  }
  flush()
  return blocks
}
