// The panel: a header that says what waits on you, a strip of bot tiles to filter by, then the
// items grouped by status. A press unfolds an item; its bot's chat is one more press away.
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from '../vendor/preact.mjs'
import { itemKey, storedByItem, whenLabel } from '../items'
import { t } from '../i18n'
import type { Board, BotItem, FocusRequest, ItemDetail, LinkedPr } from '../protocol'
import { plainText } from '../detail'
import { Icon } from './icon'
import { isViewingImage, QuestionImages } from './images'
import { parseInline, parseMarkdown, type Inline } from './markdown'
import { holdInPlace, Reveal, REVEAL_MS, useTitleUnfold } from './reveal'
import {
  askOf,
  buildView,
  DEFAULT_OPEN,
  focusedItem,
  isSecondClick,
  isSnoozed,
  moreLabel,
  pickedReply,
  prSummary,
  shownReplies,
  snoozeChoices,
  type BotChip,
  type Choices,
  type GroupChip,
  type GroupKey,
  type GroupView,
  type Picked,
  type Press,
  type ShownBoard
} from './view'

const REFRESH_EVERY_MS = 3 * 60_000
const SEEN_KEY = 'seen'
/** How long a reply sent from a row can still be taken back. */
const UNDO_MS = 4_000
const FIRST_READ_RETRIES = 3
const RETRY_AFTER_MS = 3_000

/** Linear-style status rings: needs you is a filled amber dot, in progress half full, waiting a quarter, planned dashed. */
function StatusRing({ status }: { status: GroupKey }) {
  if (status === 'snoozed')
    return html`<svg class="icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.5" fill="none" stroke="var(--waiting)" stroke-width="1.5" />
      <path d="M7 4.2V7l1.9 1.2" fill="none" stroke="var(--waiting)" stroke-width="1.3" stroke-linecap="round" />
    </svg>`
  const color = {
    needs_you: 'var(--needs)',
    in_progress: 'var(--progress)',
    waiting: 'var(--waiting)',
    planned: 'var(--waiting)'
  }[status]
  return html`<svg class="icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <circle
      cx="7"
      cy="7"
      r="5.5"
      fill="none"
      stroke=${color}
      stroke-width="1.5"
      stroke-dasharray=${status === 'planned' ? '2 1.6' : 'none'}
    />
    ${status === 'needs_you' ? html`<circle cx="7" cy="7" r="2.6" fill=${color} />` : null}
    ${status === 'in_progress' ? html`<path d="M7 3.5 A3.5 3.5 0 0 1 7 10.5 Z" fill=${color} />` : null}
    ${status === 'waiting' ? html`<path d="M7 7 L7 3.5 A3.5 3.5 0 0 1 10.5 7 Z" fill=${color} />` : null}
  </svg>`
}

function Avatar({ name, src, size }: { name: string; src: string | null; size: number }) {
  if (src)
    return html`<img
      class="avatar"
      src=${src}
      alt=""
      width=${size}
      height=${size}
      style=${`width:${size}px;height:${size}px`}
    />`
  const initials = name
    .split(/\s+/)
    .filter((word) => /^[\p{L}\p{N}]/u.test(word))
    .map((word) => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
  return html`<span class="avatar fallback" style=${`width:${size}px;height:${size}px`} aria-hidden="true"
    >${initials}</span
  >`
}

/**
 * Where a group's faces sit in a 28px slot, back to front: Orca's filled layout, made to sit beside
 * square bot pictures, turned upside down so three members read as a triangle under the count badge.
 */
const FACE_SPOTS: Record<1 | 2 | 3, { x: number; y: number; size: number }[]> = {
  1: [{ x: 2, y: 2, size: 24 }],
  2: [
    { x: 10, y: 10, size: 18 },
    { x: 0, y: 0, size: 18 }
  ],
  3: [
    { x: 12, y: 12, size: 16 },
    { x: 0, y: 12, size: 16 },
    { x: 6, y: 0, size: 16 }
  ]
}
const FACE_SLOT = 28
const FACE_GAP = 1.5

/**
 * A group's members as overlapping circles: up to three faces, past that two and a "+N". Each face
 * is cut clear where a later one overlaps it, so the gap reads on any background, hover included.
 */
function GroupFaces({ members, size }: { members: GroupChip['members']; size: number }) {
  const scale = size / FACE_SLOT
  // the first member sits in front of the second; a fourth and beyond fold into "+N"
  const [first, second, ...rest] = members
  const shown = second ? [second, first!, ...(rest.length > 1 ? [null] : rest)] : members
  const spots = FACE_SPOTS[Math.min(shown.length, 3) as 1 | 2 | 3].map((spot) => ({
    x: spot.x * scale,
    y: spot.y * scale,
    size: spot.size * scale
  }))
  return html`<span class="faces" style=${`width:${size}px;height:${size}px`} aria-hidden="true">
    ${shown.map((member, index) => {
      const spot = spots[index]!
      const cuts = spots.slice(index + 1).map((above) => {
        const cx = above.x + above.size / 2 - spot.x
        const cy = above.y + above.size / 2 - spot.y
        const r = above.size / 2 + FACE_GAP
        return `radial-gradient(circle at ${cx}px ${cy}px, transparent ${r}px, #000 ${r + 0.5}px)`
      })
      const mask = cuts.length ? `-webkit-mask-image:${cuts.join(',')};mask-image:${cuts.join(',')};` : ''
      const place = `left:${spot.x}px;top:${spot.y}px;width:${spot.size}px;height:${spot.size}px;${mask}`
      if (member === null)
        return html`<span class="face more" style=${`${place}font-size:${Math.round(spot.size * 0.5)}px`}
          >+${members.length - 2}</span
        >`
      return member.avatar
        ? html`<img class="face" src=${member.avatar} alt="" style=${place} />`
        : html`<span class="face more" style=${`${place}font-size:${Math.round(spot.size * 0.5)}px`}
            >${member.name.charAt(0).toUpperCase()}</span
          >`
    })}
  </span>`
}

/** The list's narrowing: one bot, one group, or neither for every bot. */
type Scope = Pick<Choices, 'bot' | 'group'>
const EVERY_BOT: Scope = { bot: null, group: null }

function BotStrip({
  bots,
  teams,
  current,
  onPick
}: {
  bots: BotChip[]
  teams: GroupChip[]
  current: Scope
  onPick: (scope: Scope) => void
}) {
  const strings = t().panel
  const count = (needsYou: number) =>
    needsYou ? html`<span class="count" aria-hidden="true">${needsYou}</span>` : null
  // the strip scrolls sideways: each edge that hides tiles fades, so the strip says it holds more
  const strip = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState({ start: false, end: false })
  const measure = () => {
    const el = strip.current
    if (!el) return
    const start = el.scrollLeft > 1
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setHidden((was) => (was.start === start && was.end === end ? was : { start, end }))
  }
  // each render may change a tile's width without resizing the strip: measure again after it
  useEffect(measure)
  useEffect(() => {
    const observer = new ResizeObserver(measure)
    if (strip.current) observer.observe(strip.current)
    return () => observer.disconnect()
  }, [])
  // a mouse wheel turns vertically: the strip takes it sideways until it reaches an end, then the
  // panel scrolls on
  const onWheel = (event: WheelEvent) => {
    const el = strip.current
    if (!el || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    const before = el.scrollLeft
    el.scrollLeft += event.deltaY
    if (el.scrollLeft !== before) event.preventDefault()
  }
  const fades = [hidden.start ? 'fade-start' : '', hidden.end ? 'fade-end' : ''].join(' ').trim()
  return html`<div
    ref=${strip}
    class=${`bots ${fades}`.trim()}
    role="group"
    aria-label=${strings.filterByBot}
    onScroll=${measure}
    onWheel=${onWheel}
  >
    <button
      class="bot all"
      aria-pressed=${current.bot === null && current.group === null}
      onClick=${() => onPick(EVERY_BOT)}
    >
      ${strings.all}
    </button>
    ${teams.map(
      (team) =>
        html`<button
          class="bot"
          aria-pressed=${current.group === team.id}
          title=${strings.groupTitle(
            team.name,
            team.members.map((member) => member.name),
            team.needsYou,
            team.open
          )}
          aria-label=${strings.groupLabel(
            team.name,
            team.members.map((member) => member.name),
            team.needsYou
          )}
          onClick=${() => onPick(current.group === team.id ? EVERY_BOT : { bot: null, group: team.id })}
        >
          <${GroupFaces} members=${team.members} size=${26} />
          ${count(team.needsYou)}
        </button>`
    )}
    ${teams.length && bots.length ? html`<span class="strip-divider" aria-hidden="true"></span>` : null}
    ${bots.map(
      (bot) =>
        html`<button
          class="bot"
          aria-pressed=${current.bot === bot.name}
          title=${strings.botTitle(bot.name, bot.needsYou, bot.open)}
          aria-label=${strings.botLabel(bot.name, bot.needsYou)}
          onClick=${() => onPick(current.bot === bot.name ? EVERY_BOT : { bot: bot.name, group: null })}
        >
          <${Avatar} name=${bot.name} src=${bot.avatar} size=${26} />
          ${count(bot.needsYou)}
        </button>`
    )}
  </div>`
}

type DetailState =
  { status: 'loading' } | { status: 'ready'; detail: ItemDetail } | { status: 'failed'; reason: string }

/** Past this many characters the description folds under "Details", so the decision stays on screen. */
const LONG_DESCRIPTION = 480
const HISTORY_SHOWN = 5

function InlineText({ parts }: { parts: Inline[] }) {
  return parts.map((part) => {
    const text =
      part.kind === 'strong'
        ? html`<strong>${part.text}</strong>`
        : part.kind === 'em'
          ? html`<em>${part.text}</em>`
          : part.kind === 'code'
            ? html`<code>${part.text}</code>`
            : part.text
    return part.href ? html`<${WebLink} href=${part.href}>${text}<//>` : text
  })
}

let showWebNote: (note: string | null) => void = () => {}
/** Only the last link pressed may write the note: an older one can be answered later. */
let lastOpen = 0

/** Opens an address through Orca, which may ask first; when nothing opened, the panel says why. */
async function openWeb(url: string): Promise<void> {
  const request = ++lastOpen
  const say = (note: string) => {
    if (request === lastOpen) showWebNote(note)
  }
  showWebNote(null)
  const strings = t().panel
  try {
    const answer = await orca.shell?.openExternal(url)
    if (!answer?.opened) say(answer?.reason === 'cancelled' ? strings.linkCancelled : strings.linkNotOpened)
  } catch (failure) {
    say(failure instanceof Error ? failure.message : String(failure))
  }
}

/** Why the last link did not open, over the foot of the panel as Orca's own toasts: never inside a bot's sentence. */
function WebNote() {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    showWebNote = setNote
  }, [])
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), 8_000)
    return () => clearTimeout(timer)
  }, [note])
  return html`<p class="web-note" role="status">${note}</p>`
}

/** A bot's link: its tooltip gives the full address, and a press opens it as a pull request does. */
function WebLink({ href, children }: { href: string; children?: unknown }) {
  const open = (event: MouseEvent) => {
    event.preventDefault()
    void openWeb(href)
  }
  return html`<a
    class="web"
    href=${href}
    title=${href}
    onClick=${open}
    onAuxClick=${(event: MouseEvent) => event.button === 1 && open(event)}
    >${children}</a
  >`
}

function Markdown({ source }: { source: string }) {
  return html`<div class="md">
    ${parseMarkdown(source).map((block) => {
      switch (block.kind) {
        case 'heading':
          return html`<p class=${`md-h md-h${Math.min(block.level, 3)}`}><${InlineText} parts=${block.inline} /></p>`
        case 'paragraph':
          return html`<p><${InlineText} parts=${block.inline} /></p>`
        case 'quote':
          return html`<blockquote><${InlineText} parts=${block.inline} /></blockquote>`
        case 'code':
          return html`<pre><code>${block.text}</code></pre>`
        case 'rule':
          return html`<hr />`
        case 'list':
          return block.ordered
            ? html`<ol>
                ${block.items.map((parts) => html`<li><${InlineText} parts=${parts} /></li>`)}
              </ol>`
            : html`<ul>
                ${block.items.map((parts) => html`<li><${InlineText} parts=${parts} /></li>`)}
              </ul>`
      }
    })}
  </div>`
}

/** A fold with its label and a count, as the groups have: closed until the person opens it. */
function Fold({
  label,
  note,
  open,
  onToggle,
  children
}: {
  label: string
  note?: string
  open: boolean
  onToggle: () => void
  children: unknown
}) {
  return html`<section class="fold">
    <button class="fold-head" aria-expanded=${open} onClick=${onToggle}>
      <span class="chevron"><${Icon} name="chevron" size=${11} /></span>
      <span class="fold-label">${label}</span>
      ${note ? html`<span class="muted tabular">${note}</span>` : null}
    </button>
    <${Reveal} open=${open}><div class="fold-body">${children}</div><//>
  </section>`
}

/** The pull requests a card lists before folding the rest behind a count. */
const PRS_SHOWN = 5
const PR_ICONS = { open: 'pr', draft: 'prDraft', merged: 'prMerged', closed: 'prClosed' } as const

/**
 * The pull requests linked to the item, as Orca lists an item's links: a state glyph, the title or
 * "PR #n", the repository named once when they share one, CI only where it can still change. What
 * needs a look comes first; past five, the rest folds behind a count. Each opens on GitHub.
 */
function PullRequests({ prs }: { prs: LinkedPr[] }) {
  const [all, setAll] = useState(false)
  if (!prs.length) return null
  const strings = t().panel
  const repos = new Set(prs.map((pr) => pr.repo))
  const oneRepo = repos.size === 1 ? prs[0]!.repo.split('/').pop()! : null
  const sorted = [...prs].sort((a, b) => prSummary(a).rank - prSummary(b).rank || a.number - b.number)
  const shown = all ? sorted : sorted.slice(0, PRS_SHOWN)
  return html`<section class="prs" aria-label=${strings.linkedPrs}>
    <p class="prs-head">${oneRepo ? strings.prsIn(oneRepo) : strings.prsHead}</p>
    ${shown.map((pr) => {
      const summary = prSummary(pr)
      const where = `${oneRepo ? '' : pr.repo}#${pr.number}`
      const stateLabel = pr.state ? t().pr[pr.state] : strings.prNotRead
      const ci = (pr.state === 'open' || pr.state === 'draft') && (pr.checks === 'success' || pr.checks === 'failure')
      return html`<button
        class="pr"
        title=${[stateLabel, pr.checks ? summary.label : null, pr.repo].filter(Boolean).join(' · ')}
        aria-label=${strings.openPr(`${pr.repo}#${pr.number}`, pr.state ? summary.label : null)}
        onClick=${() => void openWeb(pr.url)}
      >
        <span class=${`pr-state ${pr.state ?? 'unread'}`}
          ><${Icon} name=${PR_ICONS[pr.state ?? 'open']} size=${14}
        /></span>
        <span class=${`pr-title clamp1${pr.title ? '' : ' muted'}`}>${pr.title ?? strings.prNumber(pr.number)}</span>
        <span class="muted tabular">${pr.title ? where : oneRepo ? '' : pr.repo}</span>
        ${ci ? html`<span class=${`pr-ci ${pr.checks}`}><${Icon} name=${pr.checks === 'success' ? 'check' : 'cross'} size=${12} /></span>` : html`<span></span>`}
      </button>`
    })}
    ${
      sorted.length > PRS_SHOWN
        ? html`<button class="link prs-more" aria-expanded=${all} onClick=${() => setAll(!all)}>
            ${all ? strings.showLess : strings.morePrs(sorted.length - PRS_SHOWN)}
          </button>`
        : null
    }
  </section>`
}

/**
 * Sets the item aside until a later morning, or brings it back; a snooze made in Orca is only
 * shown. A quiet action beside the answer, never its equal: its menu names each day and hour.
 */
function Snooze({
  item,
  local,
  onSnooze,
  compact = false
}: {
  item: BotItem
  local: boolean
  onSnooze: (until: number | null) => void
  /** An icon in the card's corner, its words in its tooltip; the menu opens towards the card. */
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const now = Date.now()
  const strings = t().panel
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) trigger.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    anchor.current?.querySelector<HTMLButtonElement>('.menu button')?.focus()
    const outside = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) close(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  if (isSnoozed(item, now) && compact) {
    const label = local
      ? strings.snoozedBringBack(dayLabel(item.snoozedUntil!))
      : strings.snoozedInOrca(dayLabel(item.snoozedUntil!))
    return local
      ? html`<button class="icon-button small on" onClick=${() => onSnooze(null)} title=${label} aria-label=${label}>
          <${Icon} name="clock" size=${14} />
        </button>`
      : html`<span class="icon-button small on static" title=${label} role="img" aria-label=${label}
          ><${Icon} name="clock" size=${14}
        /></span>`
  }
  if (isSnoozed(item, now))
    return local
      ? html`<button class="quiet" onClick=${() => onSnooze(null)}>
          <${Icon} name="clock" size=${13} />${strings.snoozedBringBack(dayLabel(item.snoozedUntil!))}
        </button>`
      : html`<span class="quiet static"
          ><${Icon} name="clock" size=${13} />${strings.snoozedInOrca(dayLabel(item.snoozedUntil!))}</span
        >`
  return html`<span
    class="menu-anchor"
    ref=${anchor}
    onKeyDown=${(event: KeyboardEvent) => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation()
        close(true)
      }
    }}
    onFocusOut=${(event: FocusEvent) => {
      if (open && !anchor.current?.contains(event.relatedTarget as Node | null)) close(false)
    }}
  >
    <button
      class=${compact ? 'icon-button small' : 'quiet'}
      ref=${trigger}
      aria-expanded=${open}
      aria-controls=${`snooze-${domId(item)}`}
      aria-label=${compact ? strings.snooze : undefined}
      title=${compact ? strings.snooze : undefined}
      onClick=${() => setOpen(!open)}
    >
      <${Icon} name="clock" size=${compact ? 14 : 13} />${compact ? null : strings.snooze}
    </button>
    ${
      open
        ? html`<span
            class=${`menu${compact ? ' end' : ''}`}
            id=${`snooze-${domId(item)}`}
            aria-label=${strings.snoozeMenu}
          >
            ${snoozeChoices(now).map(
              (choice) =>
                html`<button
                  aria-label=${choice.name}
                  onClick=${() => {
                    setOpen(false)
                    onSnooze(choice.until)
                  }}
                >
                  <span>${choice.label[0]!.toUpperCase()}${choice.label.slice(1)}</span>
                  <span class="muted tabular">${choice.when}</span>
                </button>`
            )}
          </span>`
        : null
    }
  </span>`
}

/** After the bot's name on an unfolded row: what the bot does with the card now. */
function waitLine(item: BotItem): string {
  const line = t().panel.waitLine
  if (item.status === 'needs_you') return line.needsYou
  if (item.status === 'waiting') return item.answeredAt ? line.answered : line.waiting
  if (item.status === 'in_progress') return line.working
  return line.planned
}

const dayLabel = (at: number) => t().dayLabel(at)

function Detail({
  item,
  state,
  openNote,
  quick,
  answers,
  drafts,
  onAnswer,
  onUndo,
  onOpenChat,
  folds = []
}: {
  item: BotItem
  state: DetailState | undefined
  openNote: string | null
  /** The answer given from this panel, while it waits out its undo delay, leaves, or is refused. */
  quick: QuickState | undefined
  answers: Answer[] | undefined
  /** What was picked and not confirmed, by question: it outlives the card, which a fold takes away. */
  drafts: Record<string, Picked>
  onAnswer: (answers: Answer[]) => void
  onUndo: () => void
  onOpenChat: () => void
  folds?: FocusRequest['open']
}) {
  const strings = t().panel
  const [explained, setExplained] = useState(false)
  // "Read more" only when three lines really cut the text, measured once it is drawn
  const clampRef = useRef<HTMLDivElement | null>(null)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const element = clampRef.current
    if (!element || explained) return
    // folded again, the browser gives back the scroll that unfolded it, which would hide the start
    element.scrollTop = 0
    const measure = () => setClipped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [explained, state])
  const [descriptionOpen, setDescriptionOpen] = useState<boolean | null>(folds.includes('detail') ? true : null)
  const [historyOpen, setHistoryOpen] = useState(folds.includes('history'))
  const [historyAll, setHistoryAll] = useState(false)
  const now = Date.now()
  const decisions = state?.status === 'ready' ? state.detail.decisions : []
  // the answer, once given, belongs to the panel: it leaves after the undo delay even if this card folds
  const given = quick !== undefined && typeof quick === 'string'
  const failed = quick !== undefined && typeof quick !== 'string' ? quick.error : null
  const canAnswer = item.status === 'needs_you' && decisions.length > 0 && !given
  // per question, the reply held for it, picked or typed; the rest stays open
  const [held, setHeld] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      (answers ?? []).flatMap((answer) => {
        const at = decisions.findIndex((decision) => plainText(decision.question) === answer.question)
        return at >= 0 ? [[at, answer.reply]] : []
      })
    )
  )
  const givenFor = (at: number) =>
    answers?.find((answer) => answer.question === plainText(decisions[at]!.question))?.picked ??
    drafts[plainText(decisions[at]!.question)]
  const [typed, setTyped] = useState<Record<number, string>>(() =>
    Object.fromEntries(decisions.flatMap((_, at) => (givenFor(at) ? [[at, givenFor(at)!.own]] : [])))
  )
  // per question that accepts several replies, the ones ticked, by their place: kept once answered, to change them
  const [ticked, setTicked] = useState<Record<number, readonly number[]>>(() =>
    Object.fromEntries(decisions.flatMap((_, at) => (givenFor(at) ? [[at, givenFor(at)!.places]] : [])))
  )
  useEffect(() => {
    decisions.forEach((decision, at) => {
      if (decision.multi) drafts[plainText(decision.question)] = pickedAt(at)
    })
  }, [ticked, typed])
  const pickedAt = (index: number): Picked => ({ places: ticked[index] ?? [], own: typed[index] ?? '' })
  const [reopened, setReopened] = useState<number | null>(null)
  const replyAt = (index: number): string | undefined => {
    if (given && answers)
      return answers.find((answer) => answer.question === plainText(decisions[index]!.question))?.reply
    return held[index]
  }
  // one question at a time, as Orca steps them: the first without a reply, or the one reopened to change it
  const open = canAnswer ? (reopened ?? decisions.findIndex((_, index) => held[index] === undefined)) : -1
  const openIndex = open >= 0 ? open : null
  const answersOf = (replies: Record<number, string>): Answer[] =>
    decisions.flatMap((decision, index) =>
      replies[index]
        ? [
            {
              question: plainText(decision.question),
              reply: replies[index]!,
              ...(decision.multi ? { picked: pickedAt(index) } : {})
            }
          ]
        : []
    )
  // the open question when it accepts several replies: its picks wait for a press, which moves on or sends
  const several = openIndex !== null && decisions[openIndex]!.multi ? openIndex : null
  const severalReply = several === null ? '' : pickedReply(decisions[several]!, pickedAt(several))
  const severalSends = several !== null && decisions.every((_, at) => at === several || held[at] !== undefined)
  const othersHeld = decisions.some((_, at) => at !== several && held[at] !== undefined)
  /** What is answered so far, the open question's picks as they stand now. */
  const soFar = (): Record<number, string> => {
    if (several === null) return held
    const { [several]: _before, ...others } = held
    return severalReply ? { ...others, [several]: severalReply } : others
  }
  function sendSoFar(): void {
    movedOn.current = lastPress.current
    const replies = soFar()
    setHeld(replies)
    onAnswer(answersOf(replies))
  }
  // after a pick the keyboard lands on what comes next: the next question, or Undo once all is answered
  const rootRef = useRef<HTMLDivElement | null>(null)
  // the chat button is at the top of the card, what it could not open is said at its end
  const noteRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    if (!openNote) return
    const settled = setTimeout(() => noteRef.current?.scrollIntoView({ block: 'nearest' }), REVEAL_MS)
    return () => clearTimeout(settled)
  }, [openNote, state?.status])
  const [focusNext, setFocusNext] = useState<'open' | 'undo' | null>(null)
  useEffect(() => {
    if (!focusNext) return
    const root = rootRef.current
    const target =
      focusNext === 'undo'
        ? root?.querySelector<HTMLElement>('.pending button')
        : (root?.querySelector<HTMLElement>('.ask-block.open .reply.chosen') ??
          root?.querySelector<HTMLElement>('.ask-block.open button.reply, .ask-block.open input'))
    target?.focus()
    setFocusNext(null)
  })
  // what was pressed gives its place to what comes next: the second click of a double click is not for it
  const lastPress = useRef<Press | null>(null)
  const movedOn = useRef<Press | null>(null)
  function ignoreSecondClick(event: MouseEvent): void {
    const press = { at: performance.now(), x: event.clientX, y: event.clientY, byKey: event.detail === 0 }
    const first = movedOn.current
    if (!first || !isSecondClick(first, press)) {
      lastPress.current = press
      return
    }
    // a third click, or Enter held down, counts from this one
    first.at = press.at
    event.preventDefault()
    event.stopPropagation()
  }
  function hold(index: number, reply: string): void {
    movedOn.current = lastPress.current
    const next = { ...held, [index]: reply }
    setHeld(next)
    if (!decisions[index]!.multi) setTyped((all) => ({ ...all, [index]: '' }))
    setReopened(null)
    // the last open question answered: the whole answer leaves, with a few seconds to take it back
    if (decisions.every((_, at) => next[at] !== undefined)) {
      onAnswer(answersOf(next))
      setFocusNext('undo')
    } else setFocusNext('open')
  }
  function tick(index: number, place: number): void {
    setTicked((all) => {
      const places = all[index] ?? []
      return { ...all, [index]: places.includes(place) ? places.filter((one) => one !== place) : [...places, place] }
    })
  }
  function holdOwn(index: number): void {
    if (index === several) {
      if (severalReply) hold(index, severalReply)
      return
    }
    const words = typed[index]?.trim()
    const recommended = decisions[index]?.replies.find((reply) => reply.recommended)
    if (words) hold(index, words)
    else if (recommended) hold(index, plainText(recommended.label))
  }
  function change(index: number): void {
    movedOn.current = lastPress.current
    if (quick === 'pending') onUndo()
    // picks changed and left unconfirmed must not leave with the next answer: that question asks again
    if (several !== null && held[several] !== severalReply) setHeld(({ [several]: _unconfirmed, ...others }) => others)
    setReopened(index)
    setFocusNext('open')
  }
  function undo(): void {
    movedOn.current = lastPress.current
    onUndo()
    // all answered, the last one reopens; sent early, the first left open does
    setReopened(decisions.every((_, index) => held[index] !== undefined) ? decisions.length - 1 : null)
    setFocusNext('open')
  }
  const ownInput = (index: number, label: string, placeholder: string, className = 'own inline') =>
    html`<input
      class=${className}
      data-own=${index}
      type="text"
      maxlength="1000"
      aria-label=${label}
      placeholder=${placeholder}
      value=${typed[index] ?? ''}
      onInput=${(event: Event) => {
        const value = (event.target as HTMLInputElement).value
        setTyped((all) => ({ ...all, [index]: value }))
      }}
      onKeyDown=${(event: KeyboardEvent) => {
        if (event.key !== 'Enter' || event.isComposing) return
        event.preventDefault()
        lastPress.current = { at: performance.now(), x: 0, y: 0, byKey: true }
        holdOwn(index)
      }}
    />`
  // the digits answer the open question, as the keycaps beside its replies promise; the next digit writes your own
  const latestAsk = useRef({ decisions, openIndex, hold, tick })
  latestAsk.current = { decisions, openIndex, hold, tick }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { decisions: asked, openIndex: at, hold: answer, tick: toggleReply } = latestAsk.current
      const target = event.target as HTMLElement
      if (at === null || event.defaultPrevented || event.repeat || isViewingImage()) return
      if (rootRef.current?.closest('[inert]')) return
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !/^[1-9]$/.test(event.key)) return
      if (target.closest('input, textarea, select, [role="menu"]')) return
      const digit = Number(event.key)
      const replies = shownReplies(asked[at]!)
      if (!replies.length) return
      const reply = replies[digit - 1]
      if (reply && asked[at]!.multi) toggleReply(at, reply.place)
      else if (reply) answer(at, reply.label)
      else if (digit === replies.length + 1)
        rootRef.current?.querySelector<HTMLInputElement>(`input[data-own="${at}"]`)?.focus()
      else return
      event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const pendingLabel = (answers ?? []).map((answer) => answer.reply).join(', ')
  // several replies are already listed above it: the line only says they are leaving
  const leaves =
    (answers?.length ?? 0) > 1 || (answers?.[0]?.picked?.places.length ?? 0) > 1
      ? strings.answersLeave
      : strings.answerLeaves(pendingLabel)
  // no Send button: the last pick is the answer; Undo stands in its place while it waits
  const submit =
    quick === 'pending'
      ? html`<p class="pending">
          <span>${leaves}</span>
          <button class="quiet undo" onClick=${undo} aria-label=${strings.undoLabel(pendingLabel)}>
            ${strings.undo}
          </button>
        </p>`
      : quick === 'sending'
        ? html`<p class="pending">${strings.sending}</p>`
        : failed && canAnswer && Object.keys(soFar()).length && !severalSends
          ? html`<button class="answer" onClick=${sendSoFar}>${strings.sendAgain}</button>`
          : canAnswer &&
              decisions.length > 1 &&
              othersHeld &&
              openIndex !== null &&
              (reopened === null || several !== null) &&
              !(severalSends && severalReply)
            ? html`<button class="quiet" onClick=${sendSoFar}>${strings.sendNow}</button>`
            : null
  // opening the chat and setting the card aside live in its corner, beside its age: the row under it is the answer's
  const actions = submit ? html`<div class="actions">${submit}</div>` : null
  const sentNote =
    quick === 'sent'
      ? html`<p class="sent"><${Icon} name="check" size=${12} />${strings.sentTo(item.bot)}</p>`
      : failed
        ? html`<p class="note error" role="alert">${failed}</p>`
        : null
  const note = openNote ? html`<p class="note error" role="status" ref=${noteRef}>${openNote}</p>` : null
  if (!state || state.status === 'loading')
    return html`<div class="detail">
      <div class="skeleton small" role="status" aria-label=${strings.loadingItem}></div>
      ${actions}${note}
    </div>`
  if (state.status === 'failed')
    return html`<div class="detail">
      <p class="note error" role="alert">${strings.unreadableContent(state.reason)}</p>
      ${actions}${note}
    </div>`
  const { detail } = state
  const asks = detail.decisions.length > 0
  const longDescription = (detail.description?.length ?? 0) > LONG_DESCRIPTION
  // with an explanation above, the description folds even when short: the same facts are not shown twice
  const showDescription = descriptionOpen ?? (!longDescription && !detail.explanation)
  // a lone question reads as in Orca: the ask, its images, the replies. Several share the images, which
  // then stand above them all, so answering one never moves them.
  const images = html`<${QuestionImages}
    key=${`${itemKey(item)}:${detail.questionId}`}
    images=${detail.images}
    bot=${item.bot}
    server=${item.server}
    number=${item.number}
    questionId=${detail.questionId}
    onOpenChat=${item.chatId ? onOpenChat : null}
  />`
  const lone = detail.decisions.length === 1
  const history = historyAll ? detail.history : detail.history.slice(0, HISTORY_SHOWN)
  return html`<div class="detail" ref=${rootRef} onClickCapture=${ignoreSecondClick}>
    <p class="visually-hidden" role="status" aria-live="polite">
      ${quick === 'pending' ? leaves : quick === 'sent' ? strings.sentTo(item.bot) : ''}
    </p>
    <section class="decision" aria-label=${asks ? strings.botAsks : strings.itemStands}>
      ${lone ? null : images}
      ${
        asks
          ? detail.decisions.map((decision, index) => {
              const several = detail.decisions.length > 1
              const number = several ? html`<span class="q-n tabular">${index + 1}.</span>` : null
              const reply = replyAt(index)
              const isOpen = index === openIndex
              // an answered question folds to one line, and stays one press away from a change
              if (!isOpen && reply !== undefined)
                return html`<div class=${`answered-line${decision.multi ? ' several' : ''}`}>
                    ${
                      canAnswer || quick === 'pending'
                        ? html`<button class="answered" onClick=${() => change(index)} title=${strings.change}>
                            <${Icon} name="check" size=${13} />
                            <span class="aq">${number}${plainText(decision.question)}</span>
                            <span class="ar">${reply}</span>
                            <span class="change">${strings.change}</span>
                          </button>`
                        : html`<p class="answered">
                            <${Icon} name="check" size=${13} />
                            <span class="aq">${number}${plainText(decision.question)}</span>
                            <span class="ar">${reply}</span>
                          </p>`
                    }
                  </div>
                  ${lone ? images : null}`
              // a question still to come, or left without an answer, waits as one muted line
              if (!isOpen && (canAnswer || given))
                return html`<p class="upcoming">${number}${plainText(decision.question)}</p>`
              const keyClass = `k tabular${isOpen ? ' key' : ''}`
              const replies = shownReplies(decision)
              const boxed = isOpen && decision.multi
              const box = (on: boolean) =>
                html`<span class=${`box${on ? ' on' : ''}`} aria-hidden="true"
                  >${on ? html`<${Icon} name="check" size=${10} />` : null}</span
                >`
              return html`<div class=${`ask-block${isOpen ? ' open' : ''}`}>
                <p class="q">${number}<${InlineText} parts=${parseInline(decision.question)} /></p>
                ${lone ? images : null}
                ${boxed ? html`<p class="muted small" id=${`several-${domId(item)}`}>${strings.severalAllowed}</p>` : null}
                ${
                  replies.length
                    ? html`<ol
                          class="replies"
                          aria-label=${plainText(decision.question)}
                          aria-describedby=${boxed ? `several-${domId(item)}` : undefined}
                        >
                          ${replies.map((option, at) => {
                            const { label, place } = option
                            const chosen = boxed ? pickedAt(index).places.includes(place) : reply === label
                            const inner = html`<span class=${keyClass} aria-hidden="true">${at + 1}</span>
                              ${boxed ? box(chosen) : null}
                              <span class="label" title=${label}>${label}</span>
                              ${
                                option.recommended
                                  ? html`<span
                                      class="star"
                                      role="img"
                                      aria-label=${strings.recommended}
                                      title=${strings.recommended}
                                      ><${Icon} name="star" size=${13}
                                    /></span>`
                                  : null
                              }
                              ${chosen && !boxed ? html`<span class="picked"><${Icon} name="check" size=${13} /></span>` : null}`
                            return html`<li class=${option.recommended ? 'recommended' : ''}>
                              ${
                                isOpen
                                  ? html`<button
                                      class=${`reply${chosen ? ' chosen' : ''}${boxed ? ' boxed' : ''}`}
                                      role=${boxed ? 'checkbox' : undefined}
                                      aria-checked=${boxed ? chosen : undefined}
                                      aria-pressed=${boxed ? undefined : chosen}
                                      aria-keyshortcuts=${String(at + 1)}
                                      onClick=${() => (boxed ? tick(index, place) : hold(index, label))}
                                    >
                                      ${inner}
                                    </button>`
                                  : html`<div class=${`reply static${chosen ? ' chosen' : ''}`}>
                                      ${inner}${chosen ? html`<span class="visually-hidden">${strings.answeredMark}</span>` : null}
                                    </div>`
                              }
                            </li>`
                          })}
                          ${
                            isOpen
                              ? html`<li class="other">
                                  <label class="reply">
                                    <span class=${keyClass} aria-hidden="true">${replies.length + 1}</span>
                                    ${boxed ? html`<span class="box none"></span>` : null}
                                    ${ownInput(index, strings.ownAnswer, strings.writeOwn)}
                                    ${
                                      typed[index]?.trim() && !boxed
                                        ? html`<button
                                            class="enter"
                                            onClick=${() => holdOwn(index)}
                                            aria-label=${strings.send(null)}
                                          >
                                            <span class="k tabular key" aria-hidden="true">↵</span>
                                          </button>`
                                        : null
                                    }
                                  </label>
                                </li>`
                              : null
                          }
                        </ol>
                        ${decision.replies.length > replies.length ? html`<p class="muted small">${strings.moreReplies(decision.replies.length - replies.length)}</p>` : null}
                        ${
                          boxed
                            ? html`<button
                                class="answer confirm"
                                disabled=${!severalReply}
                                onClick=${() => hold(index, severalReply)}
                              >
                                ${severalSends ? (lone ? strings.send(null) : strings.sendAnswers) : strings.next}
                              </button>`
                            : null
                        }`
                    : isOpen
                      ? ownInput(index, strings.yourAnswer, strings.write, 'own')
                      : html`<p class="free muted">${strings.freeAnswer}</p>`
                }
              </div>`
            })
          : item.waitsOn
            ? html`<p class="q waits"><${InlineText} parts=${parseInline(item.waitsOn)} /></p>`
            : null
      }
      ${detail.moreDecisions ? html`<p class="muted small">${strings.moreQuestions(detail.moreDecisions)}</p>` : null}
      ${asks ? html`${actions} ${sentNote} ${note}` : null}
    </section>
    ${
      detail.explanation
        ? html`<div class=${`explanation${asks ? '' : ' news'}`}>
            ${/* Tab reaching a link past the cut scrolls the text: unfold it rather than hide its start */ null}
            <${Reveal} open=${true}>
              <div
                class=${explained ? '' : 'clamp3'}
                ref=${clampRef}
                onScroll=${(event: Event) => (event.currentTarget as HTMLElement).scrollTop > 0 && setExplained(true)}
              >
                <${Markdown} source=${detail.explanation} />
              </div>
            <//>
            ${
              explained || clipped
                ? html`<button class="link" aria-expanded=${explained} onClick=${() => setExplained(!explained)}>
                    ${explained ? strings.showLess : strings.readMore}
                  </button>`
                : null
            }
          </div>`
        : null
    }
    ${asks ? null : html`${actions}${note}`}
    <${PullRequests} prs=${item.prs} />
    ${
      detail.description
        ? html`<${Fold}
            label=${strings.details}
            open=${showDescription}
            onToggle=${() => setDescriptionOpen(!showDescription)}
          >
            <${Markdown} source=${detail.description} />
          <//>`
        : null
    }
    ${
      detail.history.length
        ? html`<${Fold}
            label=${strings.history}
            note=${String(detail.history.length)}
            open=${historyOpen}
            onToggle=${() => setHistoryOpen(!historyOpen)}
          >
            <ol class="events">
              ${history.map(
                (event) =>
                  html`<li title=${event.text}>
                    <span class="muted tabular when">${whenLabel(event.at, now)}</span>
                    <span class="clamp2"
                      >${event.who === 'owner' ? html`<strong>${strings.you} · </strong>` : null}${event.text}</span
                    >
                  </li>`
              )}
            </ol>
            ${
              detail.history.length > HISTORY_SHOWN
                ? html`<button class="link" onClick=${() => setHistoryAll(!historyAll)}>
                    ${historyAll ? strings.showLess : strings.older(detail.history.length - HISTORY_SHOWN)}
                  </button>`
                : null
            }
          <//>`
        : null
    }
  </div>`
}

/** An item's key as an element's id: a server's name can hold a space, which `aria-controls` splits at. */
const domId = (item: BotItem) => encodeURIComponent(itemKey(item))
const rowOf = (item: BotItem) =>
  document.querySelector<HTMLButtonElement>(`button.item[data-item="${CSS.escape(itemKey(item))}"]`)

/** Content read for an earlier question is not shown: its replies would answer the one the bot asks now. */
const currentDetail = (item: BotItem, state: DetailState | undefined): DetailState | undefined =>
  state?.status === 'ready' && state.detail.questionId !== item.questionId ? undefined : state

/** What the replies picked in a card belong to: another question, be it asked in the same words, starts over with none. */
const asksKey = (state: DetailState | undefined): string =>
  state?.status === 'ready' ? JSON.stringify([state.detail.questionId, state.detail.decisions]) : ''

function Row({
  item,
  room,
  avatar,
  now,
  showBot,
  expanded,
  detail,
  openNote,
  folds,
  snoozedHere,
  fresh,
  quick,
  answers,
  drafts,
  selected,
  onToggle,
  onOpenChat,
  onSnooze,
  onQuick,
  onAnswer,
  onUndo
}: {
  item: BotItem
  /** The group whose room the item was raised in, by name. */
  room: string | null
  avatar: string | null
  now: number
  showBot: boolean
  expanded: boolean
  detail: DetailState | undefined
  openNote: string | null
  folds: { open: FocusRequest['open']; seq: number } | null
  snoozedHere: boolean
  fresh: boolean
  quick: QuickState | undefined
  answers: Answer[] | undefined
  drafts: Record<string, Picked>
  selected: boolean
  onToggle: () => void
  onOpenChat: () => void
  onSnooze: (until: number | null) => void
  onQuick: () => void
  onAnswer: (answers: Answer[]) => void
  onUndo: () => void
}) {
  // what waits on you gets a bar under the row, shown on hover or keyboard focus: one card moves at a time
  const triage = !expanded && item.status === 'needs_you' && !isSnoozed(item, now)
  const ask = askOf(item)
  // the pull request that most needs a look stands for all of them on the row
  const lead = [...item.prs].sort((a, b) => prSummary(a).rank - prSummary(b).rank)[0]
  const leadSummary = lead ? prSummary(lead) : null
  const strings = t().panel
  const bot = room ? strings.inGroup(item.bot, room) : item.bot
  const by = showBot || !ask ? bot : room
  const { title, shown } = useTitleUnfold(expanded)
  return html`<li
    id=${`item-${domId(item)}`}
    class=${[expanded ? 'expanded' : triage ? 'triage' : '', shown && !expanded ? 'folding' : '', selected ? 'selected' : ''].filter(Boolean).join(' ')}
  >
    <button
      class="item"
      data-item=${itemKey(item)}
      aria-expanded=${expanded}
      title=${`${item.number} ${item.title}${ask ? `\n${ask}` : ''}`}
      onClick=${onToggle}
    >
      <span class="tile">
        <${Avatar} name=${item.bot} src=${avatar} size=${28} />
        <span class=${`fresh${fresh ? '' : ' read'}`} title=${fresh ? strings.newSince : undefined}></span>
      </span>
      <span class=${`title${shown ? '' : ' clamp1'}`} ref=${title}
        >${fresh ? html`<span class="visually-hidden">${strings.newPrefix}</span>` : null}<span class="number tabular"
          >${item.number}</span
        >${item.title}</span
      >
      <span class="age tabular">${whenLabel(item.createdAt, now)}</span>
      <span class="sub">
        ${
          expanded
            ? html`<span class="ask clamp1" key="stands"
                ><span class="by">${bot}</span
                ><span class="swap"> ${waitLine(item)} · ${whenLabel(item.createdAt, now)}</span></span
              >`
            : html`<span class="ask clamp1" key="asks"
                >${by ? html`<span class="by">${by}</span>` : null}<span class="swap"
                  >${by && ask ? ' · ' : ''}${ask ?? ''}</span
                ></span
              >`
        }
        ${
          // no chip: a chip is one of the states competing for the line's end, and this one must always show
          item.images && !expanded
            ? html`<span
                class="with-images tabular"
                role="img"
                aria-label=${strings.withImages(item.images)}
                title=${strings.withImages(item.images)}
                ><${Icon} name="image" size=${13} />${item.images > 1 ? item.images : null}</span
              >`
            : null
        }
        ${(() => {
          // one chip closing the second line, so the title keeps its width folded or not: the one that
          // most needs a look wins, and both stay in its tooltip and in the unfolded card
          const prChip =
            lead && leadSummary && !expanded
              ? {
                  tone: leadSummary.tone,
                  text: `PR ${leadSummary.label}${item.prs.length > 1 ? ` +${item.prs.length - 1}` : ''}`
                }
              : null
          const dueChip = item.deadline
            ? { tone: item.deadline.overdue ? 'overdue' : '', text: item.deadline.label }
            : null
          const title = [
            dueChip?.text,
            ...item.prs.map((pr) => strings.prOf(`${pr.repo}#${pr.number}`, prSummary(pr).label))
          ]
            .filter(Boolean)
            .join('\n')
          if (isSnoozed(item, now))
            return expanded
              ? null
              : html`<span class="chip">${strings.snoozedUntil(dayLabel(item.snoozedUntil!))}</span>`
          const chip = dueChip?.tone === 'overdue' ? dueChip : prChip?.tone === 'danger' ? prChip : (dueChip ?? prChip)
          return chip ? html`<span class=${`chip ${chip.tone}`.trim()} title=${title}>${chip.text}</span>` : null
        })()}
      </span>
    </button>
    ${
      expanded
        ? html`<div class="cardbar">
            ${
              item.chatId
                ? html`<button
                    class="icon-button small"
                    onClick=${onOpenChat}
                    title=${strings.openChat}
                    aria-label=${room ? strings.openGroupChat(room) : strings.openChatOf(item.bot)}
                  >
                    <${Icon} name="chat" size=${14} />
                  </button>`
                : null
            }
            ${
              // setting aside is for what waits on you, and not once it is answered
              (item.status === 'needs_you' || isSnoozed(item, now)) &&
              (quick === undefined || typeof quick !== 'string')
                ? html`<${Snooze} item=${item} local=${snoozedHere} onSnooze=${onSnooze} compact=${true} />`
                : null
            }
          </div>`
        : null
    }
    ${
      triage
        ? html`<div class=${`quickbar${quick ? ' active' : ''}`}>
            ${
              quick === 'pending'
                ? html`<button
                    class="quiet undo"
                    onClick=${onUndo}
                    title=${strings.undoTitle(answers?.map((answer) => answer.reply).join(', ') ?? '')}
                    aria-label=${strings.undoLabel(answers?.map((answer) => answer.reply).join(', ') ?? '')}
                  >
                    ${strings.undo}
                  </button>`
                : quick === 'sending'
                  ? html`<span class="quick-note" role="status" aria-label=${strings.sendingNow}>…</span>`
                  : quick === 'sent'
                    ? html`<span class="quick-note sent" role="status" aria-label=${strings.sentShort(item.bot)}
                        ><${Icon} name="check" size=${14}
                      /></span>`
                    : html`${
                          quick
                            ? html`<span
                                class="quick-note error"
                                role="alert"
                                title=${(quick as { error: string }).error}
                                >!</span
                              >`
                            : item.quickReply
                              ? html`<button
                                  class="icon-button small send"
                                  onClick=${onQuick}
                                  data-tip=${strings.replyTip(item.quickReply.label, item.bot)}
                                  aria-label=${strings.replyLabel(item.quickReply.label, item.bot)}
                                >
                                  <${Icon} name="check" size=${14} />
                                </button>`
                              : null
                        }
                        <button
                          class="icon-button small"
                          onClick=${() => onSnooze(snoozeChoices(Date.now())[0]!.until)}
                          title=${strings.snoozeTomorrowKey}
                          aria-label=${strings.snoozeTomorrow}
                        >
                          <${Icon} name="clock" size=${14} />
                        </button>`
            }
          </div>`
        : null
    }
    <${Reveal} open=${expanded}>
      <${Detail}
        key=${`${folds?.seq ?? 0}:${asksKey(detail)}`}
        item=${item}
        state=${detail}
        openNote=${openNote}
        quick=${quick}
        answers=${answers}
        drafts=${drafts}
        onAnswer=${onAnswer}
        onUndo=${onUndo}
        onOpenChat=${onOpenChat}
        folds=${folds?.open ?? []}
      />
    <//>
  </li>`
}

/** An answer given from the panel: waiting out its undo delay, under way, gone, or refused with why. */
type QuickState = 'pending' | 'sending' | 'sent' | { error: string }
/** One answer; `picked` keeps what makes up the reply to a question that accepts several, to change it. */
type Answer = { question: string; reply: string; picked?: Picked }

type RowActions = {
  fresh: (item: BotItem) => boolean
  quick: (item: BotItem) => QuickState | undefined
  answers: (item: BotItem) => Answer[] | undefined
  drafts: (item: BotItem) => Record<string, Picked>
  onQuick: (item: BotItem, answers?: Answer[]) => void
  onUndo: (item: BotItem) => void
  selected: string | null
  expanded: string | null
  details: Record<string, DetailState>
  openNote: { key: string; text: string } | null
  foldsOpen: { key: string; open: FocusRequest['open']; seq: number } | null
  onToggle: (item: BotItem) => void
  onOpenChat: (item: BotItem) => void
  onSnooze: (item: BotItem, until: number | null) => void
}

function Group({
  group,
  board,
  showBot,
  actions,
  onToggle,
  onMore
}: {
  group: GroupView
  board: ShownBoard
  showBot: boolean
  actions: RowActions
  onToggle: () => void
  onMore: () => void
}) {
  return html`<section class="group">
    <button class="group-head" aria-expanded=${group.open} onClick=${onToggle}>
      <span class="chevron"><${Icon} name="chevron" size=${12} /></span>
      <${StatusRing} status=${group.status} />
      <span class="group-label">${group.label}</span>
      <span class="group-count tabular">${group.count}</span>
    </button>
    ${
      group.open
        ? html`<ul class="rows" aria-label=${group.label}>
              ${group.rows.map(
                (item) =>
                  html`<${Row}
                    key=${itemKey(item)}
                    item=${item}
                    room=${board.groups.find((entry) => entry.id === item.groupId)?.name ?? null}
                    avatar=${board.avatars[item.bot] ?? null}
                    now=${board.loadedAt}
                    showBot=${showBot}
                    expanded=${actions.expanded === itemKey(item)}
                    detail=${currentDetail(item, actions.details[itemKey(item)])}
                    openNote=${actions.openNote?.key === itemKey(item) ? actions.openNote.text : null}
                    folds=${actions.foldsOpen?.key === itemKey(item) ? actions.foldsOpen : null}
                    snoozedHere=${board.snoozedHere.includes(itemKey(item))}
                    fresh=${actions.fresh(item)}
                    quick=${actions.quick(item)}
                    answers=${actions.answers(item)}
                    drafts=${actions.drafts(item)}
                    selected=${actions.selected === itemKey(item)}
                    onToggle=${() => actions.onToggle(item)}
                    onOpenChat=${() => actions.onOpenChat(item)}
                    onSnooze=${(until: number | null) => actions.onSnooze(item, until)}
                    onQuick=${() => actions.onQuick(item)}
                    onAnswer=${(answers: Answer[]) => actions.onQuick(item, answers)}
                    onUndo=${() => actions.onUndo(item)}
                  />`
              )}
            </ul>
            ${
              group.hidden > 0 || group.canCollapse
                ? html`<button class="more" onClick=${onMore}>
                    ${group.hidden > 0 ? moreLabel(group.hidden) : t().panel.showLess}
                  </button>`
                : null
            }`
        : null
    }
  </section>`
}
const toggle = (list: GroupKey[], status: GroupKey) =>
  list.includes(status) ? list.filter((s) => s !== status) : [...list, status]

export function App() {
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [scope, setScope] = useState<Scope>(EVERY_BOT)
  const [open, setOpen] = useState<GroupKey[]>(DEFAULT_OPEN)
  const [uncapped, setUncapped] = useState<GroupKey[]>([])
  const [expanded, setExpanded] = useState<string | null>(null)
  const [details, setDetails] = useState<Record<string, DetailState>>({})
  const [openNote, setOpenNote] = useState<{ key: string; text: string } | null>(null)

  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  /** A worker that restarts (an update, a reload) drops the first read: retried a few times, quickly. */
  async function refresh(attempt = 0): Promise<void> {
    setLoading(true)
    let retrying = false
    try {
      setBoard(await orca.plugin.request('board.load', undefined, { timeoutMs: 45_000 }))
      setError(null)
    } catch (failure) {
      if (attempt < FIRST_READ_RETRIES) {
        retrying = true
        retry.current = setTimeout(() => void refresh(attempt + 1), RETRY_AFTER_MS)
        return
      }
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      // between attempts the read is still under way, so the refresh button stays busy
      if (!retrying) setLoading(false)
    }
  }

  // unread: a card whose current question was never opened, answered or set aside here
  const [seen, setSeen] = useState<Record<string, string> | null>(null)
  const seenKey = (item: BotItem) => item.questionId ?? `${item.status}:${item.createdAt}`
  const isFresh = (item: BotItem) =>
    seen !== null &&
    item.status === 'needs_you' &&
    !isSnoozed(item, Date.now()) &&
    seen[itemKey(item)] !== seenKey(item)
  function markSeen(item: BotItem): void {
    setSeen((all) => {
      if (!all || all[itemKey(item)] === seenKey(item)) return all
      const next = { ...all, [itemKey(item)]: seenKey(item) }
      void orca.host.call('storage.set', { key: SEEN_KEY, value: next }).catch(() => undefined)
      return next
    })
  }
  // null until read; 'first' when the store never held anything, so what already waits starts read
  const [seenState, setSeenState] = useState<'loading' | 'first' | 'ready' | 'unavailable'>('loading')
  useEffect(() => {
    orca.host.call('storage.get', { key: SEEN_KEY }).then(
      (stored) => {
        const value = stored.value
        const valid = value && typeof value === 'object' && !Array.isArray(value)
        setSeen(storedByItem(value))
        setSeenState(valid ? 'ready' : 'first')
      },
      // without the store, nothing is marked unread rather than everything
      () => setSeenState('unavailable')
    )
  }, [])
  useEffect(() => {
    if (seenState !== 'first' || !board) return
    const first = Object.fromEntries(
      board.items.filter((item) => item.status === 'needs_you').map((item) => [itemKey(item), seenKey(item)])
    )
    setSeen(first)
    setSeenState('ready')
    void orca.host.call('storage.set', { key: SEEN_KEY, value: first }).catch(() => undefined)
  }, [board, seenState])

  // a reply from the row leaves after a few seconds, so a slip of the finger can still be taken back
  const [quick, setQuick] = useState<Record<string, QuickState>>({})
  const [quickAnswers, setQuickAnswers] = useState<Record<string, Answer[]>>({})
  const drafts = useRef<Record<string, Record<string, Picked>>>({})
  const quickKey = (item: BotItem) => `${itemKey(item)}:${item.questionId ?? ''}`
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const [announce, setAnnounce] = useState<{ text: string; failed: boolean } | null>(null)
  function say(text: string, failed = false): void {
    const said = { text, failed }
    setAnnounce(said)
    // a refusal stays until the next answer: its card may have left the list
    if (!failed) setTimeout(() => setAnnounce((current) => (current === said ? null : current)), 6_000)
  }
  /** The row's one gesture sends the recommended reply; the card sends what was picked for each question. */
  function quickAnswer(item: BotItem, answers?: Answer[]): void {
    const key = quickKey(item)
    const given =
      answers ?? (item.quickReply ? [{ question: item.quickReply.question, reply: item.quickReply.label }] : [])
    // a refused answer can be sent again; one waiting or gone cannot be sent twice
    if (!given.length || (quick[key] && typeof quick[key] === 'string')) return
    markSeen(item)
    setAnnounce(null)
    setOpenNote((note) => (note?.key === itemKey(item) ? null : note))
    setQuickAnswers((all) => ({ ...all, [key]: given }))
    setQuick((all) => ({ ...all, [key]: 'pending' }))
    // an unfolded card says it itself; a folded row has only this line to say so
    if (expanded !== itemKey(item)) say(t().panel.answerLeaves(given.map((answer) => answer.reply).join(', ')))
    timers.current[key] = setTimeout(() => void deliver(item, key, given), UNDO_MS)
  }
  function forget(key: string): void {
    const without = <Value>(all: Record<string, Value>) =>
      Object.fromEntries(Object.entries(all).filter(([other]) => other !== key))
    setQuick(without)
    setQuickAnswers(without)
  }
  function undoQuick(item: BotItem): void {
    const key = quickKey(item)
    clearTimeout(timers.current[key])
    delete timers.current[key]
    setAnnounce(null)
    // taken back, it must not stand as given when the card is opened again
    forget(key)
    // an unfolded card puts the keyboard back on the question itself
    if (expanded !== itemKey(item)) rowOf(item)?.focus()
  }
  async function deliver(item: BotItem, key: string, answers: Answer[]): Promise<void> {
    delete timers.current[key]
    setQuick((all) => ({ ...all, [key]: 'sending' }))
    // the card is about to leave Needs you: the keyboard goes on with the next one
    const rows = [...document.querySelectorAll<HTMLButtonElement>('button.item[data-item]')]
    const at = rows.findIndex((row) => row.dataset.item === itemKey(item))
    const hadFocus = at >= 0 && rows[at]!.closest('li')?.contains(document.activeElement)
    const refused = (error: string) => {
      setQuick((all) => ({ ...all, [key]: { error } }))
      // an unfolded card says it itself, unless the last read took it off the list
      const { board: current, expanded: unfolded } = latest.current
      const listed = current?.items.some((other) => itemKey(other) === itemKey(item))
      if (unfolded !== itemKey(item) || !listed) say(error, true)
    }
    try {
      const answer = await orca.plugin.request('item.answer', {
        number: item.number,
        bot: item.bot,
        server: item.server,
        questionId: item.questionId,
        answers: answers.map(({ question, reply }) => ({ question, reply }))
      })
      if (answer.changed) return await showNewQuestion(item, key, answer.reason ?? t().panel.notSent)
      if (!answer.sent) refused(answer.reason ?? t().panel.notSent)
      else {
        setQuick((all) => ({ ...all, [key]: 'sent' }))
        delete drafts.current[key]
        // an unfolded card says it is sent itself
        if (latest.current.expanded !== itemKey(item))
          say(
            t().panel.quickSent(
              answers.map((answer) => answer.reply).join(', '),
              item.bot,
              item.number,
              t().status.waiting
            )
          )
        if (hadFocus) (rows[at + 1] ?? rows[at - 1])?.focus()
      }
    } catch (failure) {
      refused(failure instanceof Error ? failure.message : String(failure))
    }
  }

  /** The bot asks something else than what was answered: nothing left, the new question shows and says why. */
  async function showNewQuestion(item: BotItem, key: string, reason: string): Promise<void> {
    const listed = () => latest.current.board?.items.find((other) => itemKey(other) === itemKey(item))
    // a read of the bots may have brought it already, and the person begun to answer it
    if (listed()?.questionId === item.questionId) await loadDetail(item)
    delete drafts.current[key]
    forget(key)
    // answered meanwhile, the new question has its own line to say so
    const now = listed()
    const read = now !== undefined && quickKey(now) !== key
    if (read && typeof latest.current.quick[quickKey(now)] === 'string') return
    // not read yet, the card has no place to say it
    if (read && latest.current.expanded === itemKey(item)) setOpenNote({ key: itemKey(item), text: reason })
    else say(reason, true)
  }

  async function toggleItem(item: BotItem, hold = true): Promise<void> {
    if (expanded === itemKey(item)) return setExpanded(null)
    const row = expanded === null || !hold ? null : document.getElementById(`item-${domId(item)}`)
    if (row) holdInPlace(row)
    markSeen(item)
    setExpanded(itemKey(item))
    setOpenNote(null)
    await loadDetail(item, true)
  }

  // reads of one item can overlap: one that answers after a later read did is dropped
  const reads = useRef<Record<string, { started: number; shown: number }>>({})
  /** Reads an item's content; what was read for the same question stays on screen until the new one is there. */
  async function loadDetail(item: BotItem, retry = false): Promise<void> {
    const key = itemKey(item)
    const order = (reads.current[key] ??= { started: 0, shown: 0 })
    const read = ++order.started
    setDetails((all) => {
      const known = currentDetail(item, all[key])
      const keep = known && (known.status !== 'failed' || !retry)
      return keep ? all : { ...all, [key]: { status: 'loading' } }
    })
    try {
      const detail = await orca.plugin.request('item.show', { number: item.number, bot: item.bot, server: item.server })
      if (read < order.shown) return
      order.shown = read
      setDetails((all) => ({ ...all, [key]: { status: 'ready', detail } }))
      if (detail.questionId !== item.questionId) adoptQuestion(item, detail)
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : String(failure)
      setDetails((all) => (all[key]?.status === 'ready' ? all : { ...all, [key]: { status: 'failed', reason } }))
    }
  }

  /** The content is read live, the board now and then: a question the bot changed since is taken from the content. */
  function adoptQuestion(item: BotItem, detail: ItemDetail): void {
    const question = detail.decisions.map((decision) => decision.question).join(' · ') || null
    const asked = {
      question,
      questionId: detail.questionId,
      images: detail.images.length,
      quickReply: null,
      answeredAt: null
    }
    setBoard(
      (shown) =>
        shown && {
          ...shown,
          items: shown.items.map((other) =>
            // a read of the bots may have brought the question already, with its quick reply
            itemKey(other) === itemKey(item) && other.questionId !== asked.questionId ? { ...other, ...asked } : other
          )
        }
    )
    if (latest.current.expanded === itemKey(item)) markSeen({ ...item, ...asked })
  }

  const chatPresses = useRef(0)
  const chatSaid = useRef('')
  async function openChat(item: BotItem): Promise<void> {
    if (!item.chatId) return
    // a later press has the last word
    const press = ++chatPresses.current
    setAnnounce((current) => (current && current.text === chatSaid.current ? null : current))
    try {
      const answer = await orca.plugin.request('chat.open', { chatId: item.chatId, bot: item.bot, server: item.server })
      if (press !== chatPresses.current) return
      if (answer.opened) setOpenNote(null)
      else notOpened(item, answer.reason ?? t().panel.chatNotOpened)
    } catch (failure) {
      if (press === chatPresses.current) notOpened(item, failure instanceof Error ? failure.message : String(failure))
    }
  }

  /** Said in the card, which the shortcut may have left folded: it unfolds. Under the header once the person left it. */
  function notOpened(item: BotItem, text: string): void {
    const sayChat = (said: string) => {
      chatSaid.current = said
      say(said, true)
    }
    if (!latest.current.board?.items.some((other) => itemKey(other) === itemKey(item))) return sayChat(text)
    const now = latest.current.expanded
    if (now !== itemKey(item)) {
      if (now !== expanded) return sayChat(text)
      void toggleItem(item)
    }
    setOpenNote({ key: itemKey(item), text })
  }

  async function snooze(item: BotItem, until: number | null): Promise<void> {
    if (until !== null) markSeen(item)
    try {
      setBoard(
        await orca.plugin.request('item.snooze', { number: item.number, bot: item.bot, server: item.server, until })
      )
      // set aside, it leaves its group: fold it rather than follow it to Snoozed
      if (until !== null) setExpanded(null)
    } catch (failure) {
      setOpenNote({ key: itemKey(item), text: failure instanceof Error ? failure.message : String(failure) })
    }
  }

  // an answered card moves to Waiting: its group opens so the card stays in sight, still unfolded
  useEffect(() => {
    if (expanded === null || !board) return
    const item = board.items.find((candidate) => itemKey(candidate) === expanded)
    if (!item) return
    void loadDetail(item)
    if (isSnoozed(item, board.loadedAt)) return
    setOpen((list) => (list.includes(item.status) ? list : [...list, item.status]))
  }, [board])

  // the worker reads the bots on its own and says when what they show changed
  useEffect(() => {
    const subscription = orca.plugin.on('board.changed', (next) => setBoard(next))
    return () => subscription.dispose()
  }, [])

  // an item another surface asked to show: unfolded once the board holds it
  const [focus, setFocus] = useState<FocusRequest | null>(null)
  const [foldsOpen, setFoldsOpen] = useState<{ key: string; open: FocusRequest['open']; seq: number } | null>(null)
  useEffect(() => {
    const subscription = orca.plugin.on('item.focus', (request) => setFocus(request))
    return () => subscription.dispose()
  }, [])
  useEffect(() => {
    if (focus === null || !board) return
    const item = focusedItem(board.items, focus)
    // an item no longer open is dropped rather than unfolded on a later refresh
    if (!item) return setFocus(null)
    setFoldsOpen({ key: itemKey(item), open: focus.open ?? [], seq: Date.now() })
    setFocus(null)
    setScope(EVERY_BOT)
    const key: GroupKey = isSnoozed(item, Date.now()) ? 'snoozed' : item.status
    setOpen((list) => (list.includes(key) ? list : [...list, key]))
    setUncapped((list) => (list.includes(key) ? list : [...list, key]))
    // unfold: false only selects the card, as J and K do, so its triage bar shows
    if (focus.unfold === false) {
      setSelected(itemKey(item))
      setTimeout(() => rowOf(item)?.focus(), 100)
      return
    }
    // brought to the top below, so it must not be held where it is
    if (expanded !== itemKey(item)) void toggleItem(item, false)
    setTimeout(() => document.getElementById(`item-${domId(item)}`)?.scrollIntoView({ block: 'start' }), REVEAL_MS)
  }, [focus, board])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(FIRST_READ_RETRIES)
    }, REFRESH_EVERY_MS)
    return () => {
      clearInterval(timer)
      clearTimeout(retry.current)
    }
  }, [])

  // each bot's mascot comes in its own message, once: with them all, a board outgrew Orca's 1 MiB cap
  const [avatars, setAvatars] = useState<Record<string, string>>({})
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (!board) return
    for (const bot of new Set([...board.items.map((item) => item.bot), ...board.groups.flatMap((g) => g.members)])) {
      if (asked.current.has(bot)) continue
      asked.current.add(bot)
      void orca.plugin.request('bot.avatar', { bot }).then(
        ({ src }) => src && setAvatars((known) => ({ ...known, [bot]: src })),
        // a worker that restarts drops the request: the next board asks again
        () => asked.current.delete(bot)
      )
    }
  }, [board])
  const shown = useMemo(() => (board ? { ...board, avatars } : null), [board, avatars])

  const view = useMemo(
    () => (shown ? buildView(shown, { ...scope, open, uncapped }) : null),
    [shown, scope, open, uncapped]
  )

  // the keyboard walks the rows on screen, top to bottom; a row's own keys act on the selected card
  const [keysShown, setKeysShown] = useState(false)
  // the card J and K reached: Enter sends only there, never on a card focused by a click or Tab
  const [selected, setSelected] = useState<string | null>(null)
  const latest = useRef({ view, board, expanded, selected, quick })
  latest.current = { view, board, expanded, selected, quick }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (isViewingImage()) return
      if (event.metaKey || event.ctrlKey || event.altKey || target.closest('input, textarea, select, [role="menu"]'))
        return
      const rows = [...document.querySelectorAll<HTMLButtonElement>('button.item[data-item]')]
      const own = target.closest('li')?.querySelector<HTMLButtonElement>('button.item[data-item]')
      const at = own ? rows.indexOf(own) : -1
      const { board: current, expanded: open, selected: picked } = latest.current
      const item = at >= 0 ? current?.items.find((one) => itemKey(one) === rows[at]!.dataset.item) : undefined
      const move = (step: number) => {
        const next = rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, at + step))]
        if (!next) return
        next.focus()
        next.scrollIntoView({ block: 'nearest' })
        setSelected(next.dataset.item ?? null)
      }
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      // arrows scroll the panel as usual until a card has the focus; J and K start from the top
      if (key === 'j' || (key === 'ArrowDown' && at >= 0)) move(1)
      else if (key === 'k' || (key === 'ArrowUp' && at >= 0)) move(-1)
      else if (key === '?') setKeysShown((shown) => !shown)
      else if (key === 'Escape' && keysShown) setKeysShown(false)
      else if (!item) return
      else if (
        key === 'Enter' &&
        !event.repeat &&
        picked === itemKey(item) &&
        open !== itemKey(item) &&
        item.quickReply
      )
        quickAnswer(item)
      else if (key === 'ArrowRight' && open !== itemKey(item)) void toggleItem(item)
      else if ((key === 'ArrowLeft' || key === 'Escape') && open === itemKey(item)) void toggleItem(item)
      else if (key === 'r' && item.status === 'needs_you') void snooze(item, snoozeChoices(Date.now())[0]!.until)
      else if (key === 'c' && item.chatId) {
        if (!event.repeat) void openChat(item)
      } else return
      event.preventDefault()
    }
    // a click elsewhere ends the keyboard selection, so Enter goes back to unfolding
    const onPointer = () => setSelected(null)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  })

  const strings = t().panel
  const refreshButton = html`<button
    class="icon-button"
    aria-label=${strings.refresh}
    title=${strings.refresh}
    aria-disabled=${loading}
    aria-busy=${loading}
    onClick=${() => !loading && void refresh(FIRST_READ_RETRIES)}
  >
    <${Icon} name="refresh" spin=${loading} />
  </button>`

  if (!board || !view) {
    return html`<main>
      <div class="header">
        <div style="flex:1">
          <p class="headline">${strings.title}</p>
          <p class="since">${error ? strings.readFailed : strings.reading}</p>
        </div>
        ${refreshButton}
      </div>
      ${
        error
          ? html`<div class="notice danger" role="alert"><strong>${strings.cannotRead}</strong>${error}</div>`
          : html`<div class="skeleton"></div>
              <div class="skeleton"></div>
              <div class="skeleton"></div>`
      }
    </main>`
  }

  const fresh = board.items.filter((item) => isFresh(item) && !isSnoozed(item, board.loadedAt))
  const scopeName = view.bot ?? view.teams.find((team) => team.id === view.team)?.name ?? null
  return html`<main>
    <div class="header">
      <div style="flex:1;min-width:0">
        <p class="headline">${view.headline ?? (scopeName ? strings.nothingFor(scopeName) : strings.nothing)}</p>
        <p class="since">
          ${fresh.length ? html`<strong class="fresh-count">${strings.unread(fresh.length)}</strong>${view.since ? ' · ' : ''}` : null}${view.since ? (fresh.length ? view.since.charAt(0).toLowerCase() + view.since.slice(1) : view.since) : fresh.length ? null : strings.carryOn}
        </p>
      </div>
      <button
        class="icon-button"
        aria-label=${strings.keysTitle}
        title=${`${strings.keysTitle} (?)`}
        aria-expanded=${keysShown}
        onClick=${() => setKeysShown(!keysShown)}
      >
        <${Icon} name="keyboard" />
      </button>
      ${refreshButton}
    </div>
    ${
      keysShown
        ? html`<dl class="keys" aria-label=${strings.keysTitle}>
            <dt><kbd>J</kbd> <kbd>K</kbd></dt>
            <dd>${strings.keys.move}</dd>
            <dt><kbd>↵</kbd></dt>
            <dd>${strings.keys.send}</dd>
            <dt><kbd>1</kbd>…<kbd>9</kbd></dt>
            <dd>${strings.keys.pick}</dd>
            <dt><kbd>→</kbd> <kbd>←</kbd></dt>
            <dd>${strings.keys.fold}</dd>
            <dt><kbd>R</kbd></dt>
            <dd>${strings.keys.snooze}</dd>
            <dt><kbd>C</kbd></dt>
            <dd>${strings.keys.chat}</dd>
            <dt><kbd>?</kbd></dt>
            <dd>${strings.keys.help}</dd>
          </dl>`
        : null
    }
    <p class=${announce?.failed ? 'announce error' : 'announce'} role="status" aria-live="polite">
      ${announce?.text ?? ''}
    </p>
    <${BotStrip}
      bots=${view.bots}
      teams=${view.teams}
      current=${{ bot: view.bot, group: view.team }}
      onPick=${setScope}
    />
    ${
      board.failures.length
        ? html`<div class="notice" role="status">
            <strong>${strings.partial}</strong
            >${board.failures.map((failure) => html`<div>${strings.failure(failure.bot, failure.reason)}</div>`)}
          </div>`
        : null
    }
    ${error ? html`<div class="notice danger" role="alert"><strong>${strings.refreshFailed}</strong>${error}</div>` : null}
    ${
      view.empty
        ? html`<div class="empty">
            <strong>${view.empty === 'filtered' ? strings.noneFiltered : strings.nothing}</strong>
            <span class="muted">${view.empty === 'filtered' ? strings.pickOther : strings.carryOn}</span>
          </div>`
        : view.groups.map(
            (group) =>
              html`<${Group}
                key=${group.status}
                group=${group}
                board=${shown}
                showBot=${view.bot === null}
                actions=${{
                  expanded,
                  details,
                  openNote,
                  foldsOpen,
                  fresh: isFresh,
                  quick: (item: BotItem) => quick[quickKey(item)],
                  answers: (item: BotItem) => quickAnswers[quickKey(item)],
                  drafts: (item: BotItem) => (drafts.current[quickKey(item)] ??= {}),
                  onQuick: quickAnswer,
                  onUndo: undoQuick,
                  selected,
                  onToggle: toggleItem,
                  onOpenChat: openChat,
                  onSnooze: snooze
                }}
                onToggle=${() => setOpen((list) => toggle(list, group.status))}
                onMore=${() => setUncapped((list) => toggle(list, group.status))}
              />`
          )
    }
    <${WebNote} />
  </main>`
}
