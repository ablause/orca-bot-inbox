// A bot's chat inside the panel: its latest lines, and a box that sends a message or a command into
// it as if typed there, optionally about one of the bot's items.

import { type BotChat, type ChatLine, composeMessage } from '../chat'
import { t } from '../i18n'
import type { BotItem } from '../protocol'
import { html, useEffect, useRef, useState } from '../vendor/preact.mjs'
import { Avatar, Icon } from './icons'
import { Markdown } from './markdown-ui'

/** Lines shown at once; the chat in Orca holds the rest. */
const SHOWN = 16
/** How often the chat is read again while the bot works, or just after a send. */
const POLL_MS = 4_000
/** How long after a send the chat keeps being read, for the reply to show. */
const FOLLOW_MS = 120_000

type Load = { status: 'loading' } | { status: 'ready'; chat: BotChat } | { status: 'failed'; reason: string }

const reason = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

/** A long answer folds to a few lines, so the box stays on screen. */
function BotText({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 420
  const strings = t().panel.chat
  return html`<div class=${open || !long ? '' : 'clamp6'}><${Markdown} source=${text} /></div>
    ${long ? html`<button class="link" onClick=${() => setOpen(!open)}>${open ? strings.showLess : strings.readMore}</button>` : null}`
}

function Line({ line }: { line: ChatLine }) {
  const strings = t().panel.chat
  if (line.role === 'tools') return html`<li class="chat-line said-tools muted">${strings.tools(line.count)}</li>`
  if (line.role === 'you') return html`<li class="chat-line said-you"><span class="bubble">${line.text}</span></li>`
  if (line.role === 'mail')
    return html`<li class="chat-line said-mail">
      <details>
        <summary>
          <${Icon} name="message" size=${11} />
          <span class="clamp1"
            ><strong>${strings.mailFrom(line.from)}</strong>${line.subject ? ` · ${line.subject}` : ''}</span
          >
        </summary>
        <div class="mail-text">${line.text}</div>
      </details>
    </li>`
  return html`<li class="chat-line said-bot"><${BotText} text=${line.text} /></li>`
}

export function BotChatCard({
  bot,
  avatar,
  items,
  about,
  onAbout,
  focusSeq,
  onOpen
}: {
  bot: string
  avatar: string | null
  /** The bot's open items, which a message can be about. */
  items: BotItem[]
  about: number | null
  onAbout: (number: number | null) => void
  /** Changes when another part of the panel asks to write to this bot. */
  focusSeq: number
  onOpen: (chatId: string) => void
}) {
  const strings = t().panel.chat
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  const [followUntil, setFollowUntil] = useState(0)
  const list = useRef<HTMLOListElement | null>(null)
  const box = useRef<HTMLTextAreaElement | null>(null)
  const current = useRef(bot)
  current.current = bot

  async function read(): Promise<void> {
    const asked = bot
    try {
      const chat = await orca.plugin.request('chat.read', { bot: asked }, { timeoutMs: 30_000 })
      if (current.current === asked) setLoad({ status: 'ready', chat })
    } catch (failure) {
      if (current.current === asked)
        setLoad((now) => (now.status === 'ready' ? now : { status: 'failed', reason: reason(failure) }))
    }
  }

  useEffect(() => {
    setLoad({ status: 'loading' })
    setNote(null)
    setText('')
    setFollowUntil(0)
    void read()
  }, [bot])

  const chat = load.status === 'ready' ? load.chat : null
  const following = chat?.state === 'working' || followUntil > Date.now()
  useEffect(() => {
    if (!following) return
    const timer = setInterval(() => void read(), POLL_MS)
    return () => clearInterval(timer)
  }, [following, bot])

  // the newest line stays in sight, as in any chat
  const lineCount = chat?.lines.length ?? 0
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [lineCount, bot])

  useEffect(() => {
    if (!focusSeq) return
    box.current?.focus()
    box.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [focusSeq])

  const aboutItem = items.find((item) => item.number === about) ?? null
  const command = text.trim().startsWith('/')

  async function send(): Promise<void> {
    if (!chat?.chatId || sending) return
    const message = composeMessage(text, aboutItem)
    if (!message) return setNote({ text: strings.empty, error: true })
    setSending(true)
    setNote(null)
    try {
      const result = await orca.plugin.request(
        'chat.send',
        { chatId: chat.chatId, text: message },
        { timeoutMs: 30_000 }
      )
      if (result.sent) {
        setText('')
        setNote({ text: strings.sent, error: false })
        setFollowUntil(Date.now() + FOLLOW_MS)
        void read()
      } else setNote({ text: result.reason ?? t().panel.notSent, error: true })
    } catch (failure) {
      setNote({ text: reason(failure), error: true })
    } finally {
      setSending(false)
    }
  }

  const state = chat?.state === 'working' ? strings.working : chat?.state === 'done' ? strings.idle : null
  return html`<section class="chat-card" aria-label=${strings.title(bot)}>
    <div class="chat-head">
      <${Avatar} name=${bot} src=${avatar} size=${20} />
      <strong class="clamp1">${strings.title(bot)}</strong>
      ${state ? html`<span class=${`muted chat-state${chat?.state === 'working' ? ' working' : ''}`}>${state}</span>` : null}
      ${
        chat?.chatId
          ? html`<button class="quiet" onClick=${() => onOpen(chat.chatId!)}>
              <span>${strings.open}</span><${Icon} name="external" size=${11} />
            </button>`
          : null
      }
    </div>
    ${
      load.status === 'loading'
        ? html`<div class="skeleton small" role="status" aria-label=${strings.loading}></div>`
        : load.status === 'failed'
          ? html`<p class="note error" role="alert">${strings.failed(load.reason)}</p>`
          : !chat?.chatId
            ? html`<p class="muted small chat-none">${strings.none(bot)}</p>`
            : html`<ol class="chat-lines" ref=${list} aria-live="polite">
                ${chat.lines.length ? chat.lines.slice(-SHOWN).map((line) => html`<${Line} line=${line} />`) : html`<li class="muted small">${strings.nothingYet}</li>`}
              </ol>`
    }
    ${
      chat?.chatId
        ? html`<div class="composer">
            ${
              items.length
                ? html`<label class="about">
                    <span class="muted">${strings.about}</span>
                    <select
                      disabled=${command}
                      value=${about === null ? '' : String(about)}
                      onChange=${(event: Event) => {
                        const value = (event.target as HTMLSelectElement).value
                        onAbout(value ? Number(value) : null)
                      }}
                    >
                      <option value="">${strings.aboutNone}</option>
                      ${items.map((item) => html`<option value=${String(item.number)}>${strings.aboutOption(item.number, item.title)}</option>`)}
                    </select>
                  </label>`
                : null
            }
            <div class="compose-row">
              <textarea
                ref=${box}
                rows="2"
                maxlength="8000"
                aria-label=${strings.message(bot)}
                placeholder=${strings.placeholder(bot)}
                value=${text}
                onInput=${(event: Event) => setText((event.target as HTMLTextAreaElement).value)}
                onKeyDown=${(event: KeyboardEvent) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                    event.preventDefault()
                    void send()
                  }
                }}
              ></textarea>
              <button class="answer" disabled=${sending || !text.trim()} onClick=${() => void send()}>
                ${sending ? strings.sending : strings.send}
              </button>
            </div>
            ${note ? html`<p class=${note.error ? 'note error' : 'sent'} role=${note.error ? 'alert' : 'status'}>${note.error ? null : html`<${Icon} name="check" size=${12} />`}${note.text}</p>` : null}
          </div>`
        : null
    }
  </section>`
}
