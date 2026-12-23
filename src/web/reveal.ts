// Everything that unfolds in the panel moves the same way: its height follows its content.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/preact.mjs'

export const REVEAL_MS = 220
export const EASING = 'cubic-bezier(.2, 0, 0, 1)'

export const revealMs = (): number => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : REVEAL_MS)

/** True from the moment something opens until it has finished closing, so it can be seen leaving. */
export function useLingering(open: boolean): boolean {
  const [lingering, setLingering] = useState(open)
  useLayoutEffect(() => {
    if (open) return setLingering(true)
    const timer = setTimeout(() => setLingering(false), revealMs())
    return () => clearTimeout(timer)
  }, [open])
  return open || lingering
}

/**
 * Unfolds its content by height, and keeps following it when it changes size. Content already open
 * when it is first drawn stands there at once.
 */
export function Reveal({ open, children }: { open: boolean; children?: unknown }) {
  const shown = useLingering(open)
  const outer = useRef<HTMLDivElement | null>(null)
  const inner = useRef<HTMLDivElement | null>(null)
  const openedAtStart = useRef(open)
  const isOpen = useRef(open)
  isOpen.current = open
  useLayoutEffect(() => {
    const frame = outer.current
    const content = inner.current
    if (!shown || !frame || !content) return
    let width = content.offsetWidth
    let settled: ReturnType<typeof setTimeout> | undefined
    const follow = (instant: boolean) => {
      const height = `${content.offsetHeight}px`
      if (frame.style.height === height) return
      frame.classList.toggle('still', instant)
      frame.style.height = height
      if (instant) return
      frame.classList.add('moving')
      clearTimeout(settled)
      settled = setTimeout(() => frame.classList.remove('moving'), revealMs())
    }
    if (openedAtStart.current) follow(true)
    openedAtStart.current = false
    const observer = new ResizeObserver(() => {
      if (!isOpen.current) return
      // a resized panel, or a fold moving inside, already sets the pace: animating again would lag behind
      const instant = content.offsetWidth !== width || content.querySelector('.reveal.moving') !== null
      width = content.offsetWidth
      follow(instant)
    })
    observer.observe(content)
    return () => {
      observer.disconnect()
      clearTimeout(settled)
    }
  }, [shown])
  useLayoutEffect(() => {
    const frame = outer.current
    if (!frame) return
    if (open) {
      // reopened while it was closing: its content did not change size, so nothing else calls it back
      if (frame.classList.contains('closing') && inner.current) frame.style.height = `${inner.current.offsetHeight}px`
      frame.classList.remove('closing')
      const settled = setTimeout(() => frame.classList.remove('moving'), revealMs())
      return () => clearTimeout(settled)
    }
    frame.classList.remove('still')
    frame.classList.add('closing', 'moving')
    frame.style.height = '0px'
  }, [open])
  if (!shown) return null
  return html`<div class="reveal" ref=${outer} inert=${!open}>
    <div class="reveal-inner" ref=${inner}>${children}</div>
  </div>`
}

/** Lets a one-line title unfold to its full text: the first line never moves, the others appear under it. */
export function useTitleUnfold(open: boolean) {
  const title = useRef<HTMLSpanElement | null>(null)
  const running = useRef<Animation | null>(null)
  const drawn = useRef(false)
  useLayoutEffect(() => {
    const element = title.current
    if (!drawn.current || !element) {
      drawn.current = true
      return
    }
    const line = parseFloat(getComputedStyle(element).lineHeight)
    const full = element.scrollHeight
    const from = running.current ? element.getBoundingClientRect().height : open ? line : full
    running.current?.cancel()
    const animation = element.animate([{ height: `${from}px` }, { height: `${open ? full : line}px` }], {
      duration: revealMs(),
      easing: EASING,
      fill: open ? 'none' : 'forwards'
    })
    running.current = animation
    animation.onfinish = () => {
      if (open && running.current === animation) running.current = null
    }
  }, [open])
  const shown = useLingering(open)
  useEffect(() => {
    if (shown) return
    running.current?.cancel()
    running.current = null
  }, [shown])
  return { title, shown }
}

/** Keeps a row under the pointer while the card open above it folds. Any gesture of the person takes over at once. */
export function holdInPlace(element: Element): void {
  const top = element.getBoundingClientRect().top
  const until = performance.now() + revealMs() + 100
  const gestures = new AbortController()
  // captured, so the key press that opened the row does not release it itself
  for (const gesture of ['wheel', 'keydown', 'pointerdown', 'touchmove'])
    addEventListener(gesture, () => gestures.abort(), { capture: true, passive: true, signal: gestures.signal })
  const step = () => {
    if (gestures.signal.aborted) return
    if (!element.isConnected || performance.now() > until) return gestures.abort()
    const drift = element.getBoundingClientRect().top - top
    if (Math.abs(drift) > 0.5) scrollBy(0, drift)
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
