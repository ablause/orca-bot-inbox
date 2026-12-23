// The images a bot attached to its question, drawn as Orca draws an item's: one at its own size, two
// side by side, more in rows of three. A press enlarges one over the whole panel.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/preact.mjs'
import { t } from '../i18n'
import type { BotItem, ImageSize, ItemDetail, SentImage } from '../protocol'
import { Icon } from './icon'
import { fittedSize, shownImages } from './view'

/** What each place holds: its image once read, null when the read failed, nothing before. */
type Sources = Record<number, SentImage | null>

// The pictures of the last question drawn, so a card that moves to another group, or opens again,
// shows them at once. One question at a time: the panel can stay open for days.
type Store = { question: string; sources: Sources; reading: Record<number, Promise<SentImage | null>>; all: boolean }
const emptyStore = (question: string): Store => ({ question, sources: {}, reading: {}, all: false })
let last = emptyStore('')

const READ_TRIES = 3
const RETRY_AFTER_MS = 2_000

/** One image from the worker. A worker that restarts drops the request: only that is tried again. */
async function readImage(input: Pick<BotItem, 'number' | 'bot' | 'server' | 'questionId'> & { index: number }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await orca.plugin.request('item.image', input)).image
    } catch {
      if (attempt === READ_TRIES) return null
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS))
    }
  }
}

/** While an image is enlarged, the keys are its own: none may answer the question or move the list behind it. */
export const isViewingImage = (): boolean => document.querySelector('dialog[open]') !== null

type Point = { x: number; y: number }

export function QuestionImages({
  images,
  bot,
  server,
  number,
  questionId,
  onOpenChat
}: {
  images: ItemDetail['images']
  bot: string
  server: string | null
  number: number
  questionId: string | null
  /** Null for an item with no chat to open. */
  onOpenChat: (() => void) | null
}) {
  const strings = t().panel
  const question = `${server ?? ''}:${bot}:${number}:${questionId}`
  const [store] = useState(() => {
    if (last.question !== question) last = emptyStore(question)
    return last
  })
  const [sources, setSources] = useState<Sources>(store.sources)
  const [all, setAll] = useState(store.all)
  const [viewed, setViewed] = useState<number | null>(null)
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
        store.sources[index] = await (store.reading[index] ??= readImage({ number, bot, server, questionId, index }))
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
  const readable = shown.flatMap(({ index }) => (sources[index] ? [index] : []))
  const viewedImage = viewed === null ? null : sources[viewed]
  const layout = shown.length === 1 ? 'one' : shown.length === 2 ? 'two' : 'many'
  return html`<div class="images" ref=${root}>
    ${
      shown.length
        ? html`<div class=${`pictures ${layout}`}>
            ${shown.map(({ index, size }) => {
              const image = sources[index]
              const place =
                layout === 'one' ? `width:${fittedSize(size).width}px;aspect-ratio:${size.width}/${size.height}` : ''
              if (image === null)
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
                aria-disabled=${!image}
                aria-busy=${!image}
                aria-label=${strings.enlarge(label(index))}
                title=${strings.enlarge(label(index))}
                onClick=${() => image && setViewed(index)}
              >
                ${image ? html`<img src=${image.src} alt="" onError=${() => failed(index)} />` : null}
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
      viewed !== null && viewedImage
        ? html`<${Viewer}
            image=${viewedImage}
            label=${label(viewed)}
            index=${viewed}
            total=${images.length}
            many=${readable.length > 1}
            onMove=${(step: number) =>
              setViewed(readable[(readable.indexOf(viewed) + step + readable.length) % readable.length]!)}
            onClose=${() => setViewed(null)}
          />`
        : null
    }
  </div>`
}

const MAX_SCALE = 8
const STEP = 1.5
const DRAG_THRESHOLD = 4
const PAN_STEP = 60
/** A trackpad keeps sending events after the fingers lift; they belong to the gesture that started them. */
const GESTURE_GAP_MS = 250
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1]
}

/**
 * Browsers do not say which device scrolled. A trackpad scrolls in fine pixel steps, often sideways
 * too, and Chromium reports its legacy `wheelDeltaY` as exactly -3 times `deltaY`; a mouse wheel
 * moves in whole notches. On macOS a mouse wheel reads the same as a trackpad, so there it scrolls too.
 */
function fromTrackpad(event: WheelEvent): boolean {
  if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return false
  if (event.deltaX !== 0 || !Number.isInteger(event.deltaY)) return true
  const legacy = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY
  return legacy !== undefined && legacy !== 0 && legacy === -3 * event.deltaY
}

/** A press on the stage's scrollbars lands on the stage itself and must not close the viewer. */
function onScrollbar(event: MouseEvent): boolean {
  const stage = event.currentTarget as HTMLElement
  const box = stage.getBoundingClientRect()
  return event.clientX - box.left >= stage.clientWidth || event.clientY - box.top >= stage.clientHeight
}

/** A press under way: where it began, on the image or beside it, and whether it moved since. */
type Drag = Point & { left: number; top: number; onImage: boolean; moved: boolean }

/** A point of the image, as fractions of its size, to keep under a point of the stage. */
type Anchor = { fx: number; fy: number; sx: number; sy: number }

/**
 * One image over the whole panel, as in the author's GitHub Pull Requests plugin. It opens whole; a
 * press toggles its actual size at the point pressed, a pinch or Cmd or Ctrl with the wheel zooms
 * around the pointer, and a drag, a scroll or the arrow keys pan the zoomed image. Off macOS, a mouse
 * wheel zooms on its own.
 */
function Viewer({
  image,
  label,
  index,
  total,
  many,
  onMove,
  onClose
}: {
  image: SentImage
  label: string
  /** Its place among all the question's images, those folded or left to the chat included. */
  index: number
  total: number
  /** Whether another image can be enlarged too. */
  many: boolean
  onMove: (step: number) => void
  onClose: () => void
}) {
  const strings = t().panel
  const dialog = useRef<HTMLDialogElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [stage, setStage] = useState<ImageSize | null>(null)
  /** Null while the image stands whole, whatever the panel's size. */
  const [zoom, setZoom] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const anchor = useRef<Anchor | null>(null)
  const drag = useRef<Drag | null>(null)
  const trackpadUntil = useRef(0)

  const fit = stage ? Math.min(1, stage.width / image.width, stage.height / image.height) : 1
  const scale = zoom ?? fit
  const zoomed = zoom !== null
  // several wheel events can come before the next draw: each goes on from the last
  const current = useRef({ fit, scale })
  current.current = { fit, scale }

  useLayoutEffect(() => {
    dialog.current?.showModal()
    const element = stageRef.current!
    element.focus()
    const measure = () => setStage({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (zoom !== null && zoom <= fit * 1.001) setZoom(null)
  }, [fit])

  useLayoutEffect(() => {
    const element = stageRef.current
    const picture = imageRef.current
    const target = anchor.current
    anchor.current = null
    if (!element || !picture || !target) return
    element.scrollLeft = picture.offsetLeft + target.fx * picture.offsetWidth - target.sx
    element.scrollTop = picture.offsetTop + target.fy * picture.offsetHeight - target.sy
  }, [scale])

  /** Zooms to `next`, keeping the image point under the client point (the stage's centre by default) in place. */
  const zoomTo = (next: number, client?: Point) => {
    const element = stageRef.current
    const picture = imageRef.current?.getBoundingClientRect()
    if (!element || !picture) return
    const { fit } = current.current
    const clamped = Math.min(Math.max(next, fit), MAX_SCALE)
    const box = element.getBoundingClientRect()
    const x = client?.x ?? box.left + box.width / 2
    const y = client?.y ?? box.top + box.height / 2
    anchor.current = {
      fx: Math.min(Math.max((x - picture.left) / picture.width, 0), 1),
      fy: Math.min(Math.max((y - picture.top) / picture.height, 0), 1),
      sx: x - box.left,
      sy: y - box.top
    }
    current.current = { fit, scale: clamped }
    setZoom(clamped <= fit * 1.001 ? null : clamped)
  }
  const move = (step: number) => {
    if (!many) return
    setZoom(null)
    onMove(step)
  }

  // on the window: a press on the bar leaves the focus on no element of the viewer
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const element = stageRef.current!
      const arrow = ARROWS[event.key]
      // a zoomed image that still fits leaves the arrows to the other images
      const pans = arrow?.[0] ? element.scrollWidth > element.clientWidth : element.scrollHeight > element.clientHeight
      if (arrow && pans) {
        event.preventDefault()
        element.scrollBy(arrow[0] * PAN_STEP, arrow[1] * PAN_STEP)
      } else if (event.key === 'ArrowRight') move(1)
      else if (event.key === 'ArrowLeft') move(-1)
      else if (event.key === '+' || event.key === '=') zoomTo(current.current.scale * STEP)
      else if (event.key === '-') zoomTo(current.current.scale / STEP)
      else if (event.key === '0') zoomTo(0)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const onPointerDown = (event: PointerEvent) => {
    const element = stageRef.current
    drag.current = null
    if (event.button !== 0 || !element || onScrollbar(event)) return
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: element.scrollLeft,
      top: element.scrollTop,
      onImage: event.target === imageRef.current,
      moved: false
    }
  }
  const onPointerMove = (event: PointerEvent) => {
    const element = stageRef.current
    const start = drag.current
    if (!element || !start || !event.buttons) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    // an image standing whole has nowhere to go, but the drag is still no press
    if (!start.moved && zoomed) {
      element.setPointerCapture(event.pointerId)
      setDragging(true)
    }
    start.moved = true
    element.scrollLeft = start.left - dx
    element.scrollTop = start.top - dy
  }
  const onClick = (event: MouseEvent) => {
    const press = drag.current
    drag.current = null
    if (!press || press.moved) return
    if (!press.onImage) return dialog.current?.close()
    if (zoomed) return zoomTo(0)
    zoomTo(fit < 1 ? 1 : 2, { x: event.clientX, y: event.clientY })
  }
  const onWheel = (event: WheelEvent) => {
    const pinch = event.ctrlKey || event.metaKey
    if (!pinch && (event.timeStamp < trackpadUntil.current || fromTrackpad(event))) {
      trackpadUntil.current = event.timeStamp + GESTURE_GAP_MS
      return
    }
    event.preventDefault()
    const delta = Math.min(Math.max(event.deltaY, -50), 50)
    zoomTo(current.current.scale * Math.exp(-delta * 0.01), { x: event.clientX, y: event.clientY })
  }

  const percent = `${Math.round(scale * 100)}%`
  // aria-disabled rather than disabled, which would drop the keyboard's focus at the last step
  const button = (
    icon: 'zoomIn' | 'zoomOut' | 'previous' | 'chevron' | 'cross',
    name: string,
    key: string,
    press: () => void,
    off = false
  ) =>
    html`<button
      class="icon-button"
      aria-label=${name}
      title=${`${name} (${key})`}
      aria-disabled=${off}
      onClick=${() => off || press()}
    >
      <${Icon} name=${icon} />
    </button>`
  return html`<dialog class="viewer" ref=${dialog} aria-label=${label} onClose=${onClose}>
    <div
      class=${`stage${zoomed ? ' zoomed' : ''}${dragging ? ' dragging' : ''}`}
      ref=${stageRef}
      tabindex="0"
      onPointerDown=${onPointerDown}
      onPointerMove=${onPointerMove}
      onPointerUp=${() => setDragging(false)}
      onPointerCancel=${() => setDragging(false)}
      onClick=${onClick}
      onWheel=${onWheel}
    >
      <img
        ref=${imageRef}
        src=${image.src}
        alt=${label}
        draggable=${false}
        style=${`width:${image.width * scale}px;height:${image.height * scale}px`}
      />
    </div>
    <div class="viewer-bar">
      <span class=${`viewer-name tabular${total > 1 ? '' : ' truncate'}`} title=${label}
        >${total > 1 ? `${index + 1} / ${total}` : label}</span
      >
      ${button('zoomOut', strings.zoomOut, '-', () => zoomTo(scale / STEP), !zoomed)}
      <button
        class="zoom-level tabular"
        aria-label=${strings.fitImage(percent)}
        title=${`${strings.fitImage(percent)} (0)`}
        aria-disabled=${!zoomed}
        onClick=${() => zoomTo(0)}
      >
        ${percent}
      </button>
      ${button('zoomIn', strings.zoomIn, '+', () => zoomTo(scale * STEP), scale >= MAX_SCALE)}
      <span class="viewer-gap"></span>
      ${many ? html`${button('previous', strings.previousImage, '←', () => move(-1))} ${button('chevron', strings.nextImage, '→', () => move(1))}` : null}
      ${button('cross', strings.closeImage, 'Esc', () => dialog.current?.close())}
    </div>
  </dialog>`
}
