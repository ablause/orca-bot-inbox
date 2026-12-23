// The images a bot attached to its question, drawn as Orca draws an item's: one at its own size, two
// side by side, more in rows of three. A press enlarges one over the whole panel.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/preact.mjs'
import { t } from '../i18n'
import type { ImageSize, ItemDetail } from '../protocol'
import { Icon } from './icon'
import { fittedSize, opensWhole, pressedPoint, shownImages, type Point } from './view'

/** What each place holds: its data URL once read, null when the read failed, nothing before. */
type Sources = Record<number, string | null>

// The pictures of the last question drawn, so a card that moves to another group, or opens again,
// shows them at once. One question at a time: the panel can stay open for days.
type Store = { question: string; sources: Sources; reading: Record<number, Promise<string | null>>; all: boolean }
const emptyStore = (question: string): Store => ({ question, sources: {}, reading: {}, all: false })
let last = emptyStore('')

const READ_TRIES = 3
const RETRY_AFTER_MS = 2_000

/** One image from the worker. A worker that restarts drops the request: only that is tried again. */
async function readImage(input: { number: number; bot: string; questionId: string | null; index: number }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await orca.plugin.request('item.image', input)).src
    } catch {
      if (attempt === READ_TRIES) return null
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS))
    }
  }
}

/** While an image is enlarged, the keys are its own: none may answer the question or move the list behind it. */
export const isViewingImage = (): boolean => document.querySelector('dialog[open]') !== null

type Viewed = { index: number; at: Point | null; size: ImageSize }

export function QuestionImages({
  images,
  bot,
  number,
  questionId,
  onOpenChat
}: {
  images: ItemDetail['images']
  bot: string
  number: number
  questionId: string | null
  /** Null for an item with no chat to open. */
  onOpenChat: (() => void) | null
}) {
  const strings = t().panel
  const question = `${bot}:${number}:${questionId}`
  const [store] = useState(() => {
    if (last.question !== question) last = emptyStore(question)
    return last
  })
  const [sources, setSources] = useState<Sources>(store.sources)
  const [all, setAll] = useState(store.all)
  const [viewed, setViewed] = useState<Viewed | null>(null)
  const { shown, more, hidden } = shownImages(images, all)
  const wanted = shown.map(({ index }) => index).join()
  useEffect(() => {
    let stopped = false
    // one after the other: each read is a message of its own, and runs the CLI once
    void (async () => {
      for (const { index } of shown) {
        if (stopped) return
        if (store.sources[index]) continue
        // a card drawn again while an image is on its way waits for that same read
        store.sources[index] = await (store.reading[index] ??= readImage({ number, bot, questionId, index }))
        delete store.reading[index]
        if (!stopped) setSources({ ...store.sources })
      }
    })()
    return () => {
      stopped = true
    }
  }, [wanted])
  // the count pressed is gone: the keyboard goes on with the first image it stood for
  const root = useRef<HTMLDivElement | null>(null)
  const folded = useRef(0)
  useLayoutEffect(() => {
    if (all && folded.current) root.current?.querySelectorAll<HTMLButtonElement>('.picture')[folded.current]?.focus()
  }, [all])
  if (!images.length) return null
  const label = (index: number) => {
    const { name } = images[index]!
    const place = strings.image(index + 1, images.length)
    // the name Orca gives a pasted image says nothing
    return !name || name.startsWith('orca-paste-') ? place : images.length > 1 ? `${place}, ${name}` : name
  }
  const failed = (index: number) => {
    store.sources[index] = null
    setSources({ ...store.sources })
  }
  const readable = shown.filter(({ index }) => sources[index])
  const layout = shown.length === 1 ? 'one' : shown.length === 2 ? 'two' : 'many'
  return html`<div class="images" ref=${root}>
    ${
      shown.length
        ? html`<div class=${`pictures ${layout}`}>
            ${shown.map(({ index, size }) => {
              const src = sources[index]
              const place =
                layout === 'one' ? `width:${fittedSize(size).width}px;aspect-ratio:${size.width}/${size.height}` : ''
              if (src === null)
                return html`<button
                  key=${index}
                  class="picture unread"
                  style=${place}
                  disabled=${!onOpenChat}
                  onClick=${() => onOpenChat?.()}
                >
                  ${strings.imageUnread}${onOpenChat ? html`<br /><span>${strings.openChat}</span>` : null}
                </button>`
              return html`<button
                key=${index}
                class="picture"
                style=${place}
                aria-disabled=${!src}
                aria-busy=${!src}
                aria-label=${strings.enlarge(label(index))}
                title=${strings.enlarge(label(index))}
                onClick=${(event: MouseEvent) => {
                  if (!src) return
                  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
                  // a press by the keyboard names no point: the image then opens on its start
                  const at = event.detail
                    ? pressedPoint(
                        { x: event.clientX - box.left, y: event.clientY - box.top },
                        box,
                        size,
                        layout === 'one' ? 'whole' : 'start'
                      )
                    : null
                  setViewed({ index, at, size })
                }}
              >
                ${src ? html`<img src=${src} alt="" onError=${() => failed(index)} />` : null}
              </button>`
            })}
            ${
              more
                ? html`<button
                    class="picture count"
                    aria-label=${strings.moreImages(more)}
                    onClick=${() => {
                      folded.current = shown.length
                      store.all = true
                      setAll(true)
                    }}
                  >
                    +${more}
                  </button>`
                : null
            }
          </div>`
        : null
    }
    ${
      hidden
        ? html`<p class="images-note">
            <span>${strings.imagesInChat(hidden, images.length)}</span>
            ${onOpenChat ? html`<button class="link" onClick=${onOpenChat}>${strings.openChat}</button>` : null}
          </p>`
        : null
    }
    ${
      viewed && sources[viewed.index]
        ? html`<${Viewer}
            viewed=${viewed}
            src=${sources[viewed.index]!}
            size=${viewed.size}
            label=${label(viewed.index)}
            readable=${readable.map(({ index }) => index)}
            onView=${(index: number) => setViewed({ index, at: null, size: images[index]!.size! })}
            onClose=${() => setViewed(null)}
          />`
        : null
    }
  </div>`
}

/**
 * One image over the whole panel. The panel is narrow, so fitting a wide image to it would hardly
 * enlarge it: such an image opens at its actual size, on the point pressed, and is dragged or
 * scrolled from there. A press goes to the whole image and back.
 */
function Viewer({
  viewed,
  src,
  size,
  label,
  readable,
  onView,
  onClose
}: {
  viewed: Viewed
  src: string
  size: ImageSize
  label: string
  readable: number[]
  onView: (index: number) => void
  onClose: () => void
}) {
  const strings = t().panel
  const dialog = useRef<HTMLDialogElement | null>(null)
  const stage = useRef<HTMLDivElement | null>(null)
  const picture = useRef<HTMLImageElement | null>(null)
  const [full, setFull] = useState(true)
  const [larger, setLarger] = useState(false)
  const target = useRef<Point | null>(viewed.at)
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
    // the stage holds the focus, so the arrows scroll the image at once
    stage.current?.focus()
  }, [])
  useLayoutEffect(() => {
    const box = stage.current!
    setFull(!opensWhole(size, { width: box.clientWidth, height: box.clientHeight }))
    const measure = () => setLarger(size.width > box.clientWidth || size.height > box.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [viewed.index])
  useLayoutEffect(() => {
    const box = stage.current
    if (!box || !full) return
    const at = target.current ?? { x: 0, y: 0 }
    box.scrollLeft = at.x - box.clientWidth / 2
    box.scrollTop = at.y - box.clientHeight / 2
  }, [full, viewed])
  const go = (step: number) => {
    const next = readable[readable.indexOf(viewed.index) + step]
    if (next === undefined) return
    target.current = null
    onView(next)
  }
  const zoom = (at: Point | null) => {
    target.current = at
    setFull(!full)
  }
  const position = readable.indexOf(viewed.index)
  const zoomLabel = full ? strings.fitImage : strings.fullSize
  return html`<dialog
    class="viewer"
    ref=${dialog}
    aria-label=${label}
    onClose=${onClose}
    onKeyDown=${(event: KeyboardEvent) => {
      const box = stage.current!
      // an image wider than the panel keeps the arrows to be scrolled
      if (box.scrollWidth > box.clientWidth || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'ArrowLeft') go(-1)
      else if (event.key === 'ArrowRight') go(1)
    }}
  >
    <div
      class=${`stage${larger ? (full ? ' full' : ' fit') : ''}`}
      ref=${stage}
      tabindex="0"
      onPointerDown=${(event: PointerEvent) => {
        drag.current = null
        const box = stage.current!
        // a press on the scrollbar scrolls; a finger already drags the image by itself
        const onBar = event.offsetX > box.clientWidth || event.offsetY > box.clientHeight
        if (event.pointerType !== 'mouse' || event.button !== 0 || (event.target === box && onBar)) return
        drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false }
        box.setPointerCapture(event.pointerId)
      }}
      onPointerMove=${(event: PointerEvent) => {
        const from = drag.current
        if (!from || !event.buttons) return
        const x = event.clientX - from.x
        const y = event.clientY - from.y
        if (Math.hypot(x, y) > 4) from.moved = true
        if (!from.moved) return
        stage.current!.scrollLeft = from.left - x
        stage.current!.scrollTop = from.top - y
      }}
      onClick=${(event: MouseEvent) => {
        if (drag.current?.moved) return
        const box = picture.current!.getBoundingClientRect()
        const at = { x: event.clientX - box.left, y: event.clientY - box.top }
        // beside the image, a press closes it
        if (at.x < 0 || at.y < 0 || at.x > box.width || at.y > box.height) return dialog.current?.close()
        if (larger) zoom(pressedPoint(at, box, size, 'whole'))
      }}
    >
      <img
        ref=${picture}
        src=${src}
        alt=${label}
        draggable=${false}
        style=${full ? `width:${size.width}px;height:${size.height}px` : ''}
      />
    </div>
    <div class="viewer-bar">
      <span class="viewer-name truncate" title=${label}>${label}</span>
      ${
        readable.length > 1
          ? html`<button
                class="icon-button"
                aria-label=${strings.previousImage}
                title=${strings.previousImage}
                aria-disabled=${position <= 0}
                onClick=${() => go(-1)}
              >
                <${Icon} name="previous" />
              </button>
              <button
                class="icon-button"
                aria-label=${strings.nextImage}
                title=${strings.nextImage}
                aria-disabled=${position >= readable.length - 1}
                onClick=${() => go(1)}
              >
                <${Icon} name="chevron" />
              </button>`
          : null
      }
      ${
        larger
          ? html`<button class="icon-button" aria-label=${zoomLabel} title=${zoomLabel} onClick=${() => zoom(null)}>
              <${Icon} name=${full ? 'zoomOut' : 'zoomIn'} />
            </button>`
          : null
      }
      <button
        class="icon-button"
        aria-label=${strings.closeImage}
        title=${`${strings.closeImage} (Esc)`}
        onClick=${() => dialog.current?.close()}
      >
        <${Icon} name="cross" />
      </button>
    </div>
  </dialog>`
}
