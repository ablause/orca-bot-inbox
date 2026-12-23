// The panel's icons: Lucide's paths, drawn inline because the page may load nothing.
import { html } from '../vendor/preact.mjs'

const PATHS = {
  refresh: [
    'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
    'M21 3v5h-5',
    'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
    'M8 16H3v5'
  ],
  chevron: ['m9 18 6-6-6-6'],
  keyboard: [
    'M10 8h.01',
    'M12 12h.01',
    'M14 8h.01',
    'M16 12h.01',
    'M18 8h.01',
    'M6 8h.01',
    'M7 16h10',
    'M8 12h.01',
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z'
  ],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 7v5l3 2'],
  check: ['M20 6 9 17l-5-5'],
  star: [
    'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z'
  ],
  pr: [
    'M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    'M13 6h3a2 2 0 0 1 2 2v7',
    'M6 9v12'
  ],
  prDraft: [
    'M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    'M18 6V5',
    'M18 11v-1',
    'M6 9v12'
  ],
  prMerged: ['M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M6 21V9a9 9 0 0 0 9 9'],
  prClosed: [
    'M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    'M6 9v12',
    'm21 3-6 6',
    'm21 9-6-6',
    'M18 11.5V15'
  ],
  image: [
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
    'M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'
  ],
  zoomIn: ['M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z', 'm21 21-4.35-4.35', 'M11 8v6', 'M8 11h6'],
  zoomOut: ['M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z', 'm21 21-4.35-4.35', 'M8 11h6'],
  previous: ['m15 18-6-6 6-6'],
  cross: ['M18 6 6 18', 'm6 6 12 12'],
  chat: [
    'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z'
  ],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6']
} as const

export function Icon({ name, size = 14, spin = false }: { name: keyof typeof PATHS; size?: number; spin?: boolean }) {
  return html`<svg
    class=${`icon${spin ? ' spin' : ''}`}
    width=${size}
    height=${size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    ${PATHS[name].map((d) => html`<path d=${d} />`)}
  </svg>`
}
