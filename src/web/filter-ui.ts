// The filter bar under the bot strip: a search on titles, and a Filter button that opens the status
// and agent-state chips, each with what it would show. One press clears them all.

import { type AgentState, type ItemFilter, STATE_KEYS, STATUS_KEYS, toggleIn } from '../filters'
import { t } from '../i18n'
import type { ItemStatus } from '../protocol'
import { html, useState } from '../vendor/preact.mjs'
import { Icon, StatusRing } from './icons'
import type { FilterView } from './view'

const STATE_COLOR: Record<AgentState, string> = {
  working: 'var(--progress)',
  asking: 'var(--asking)',
  done: 'var(--success)'
}

function Chip({
  label,
  count,
  on,
  mark,
  onToggle
}: {
  label: string
  count: number
  on: boolean
  mark: unknown
  onToggle: () => void
}) {
  return html`<button
    class="facet-chip"
    aria-pressed=${on}
    aria-label=${t().panel.filter.option(label, count)}
    disabled=${!on && count === 0}
    onClick=${onToggle}
  >
    ${mark}<span>${label}</span><span class="facet-count tabular">${count}</span>
  </button>`
}

export function FilterBar({
  filter,
  view,
  onChange
}: {
  filter: ItemFilter
  view: FilterView
  onChange: (next: ItemFilter) => void
}) {
  const strings = t().panel.filter
  const chips = view.active - (filter.text.trim() ? 1 : 0)
  const [opened, setOpened] = useState(chips > 0)
  // a chip that is on keeps its row in sight
  const open = opened || chips > 0
  const clear = () => {
    onChange({ ...filter, statuses: [], states: [], text: '' })
    setOpened(false)
  }
  return html`<div class="filter-bar">
    <div class="filter-row">
      <label class="search">
        <${Icon} name="search" size=${13} />
        <input
          type="text"
          placeholder=${strings.search}
          aria-label=${strings.search}
          value=${filter.text}
          maxlength="200"
          onInput=${(event: Event) => onChange({ ...filter, text: (event.target as HTMLInputElement).value })}
          onKeyDown=${(event: KeyboardEvent) => {
            // J, K and the other shortcuts stay with the list
            event.stopPropagation()
            if (event.key === 'Escape') onChange({ ...filter, text: '' })
          }}
        />
        ${
          filter.text
            ? html`<button
                class="icon-button small"
                aria-label=${strings.clearSearch}
                title=${strings.clearSearch}
                onClick=${() => onChange({ ...filter, text: '' })}
              >
                <${Icon} name="x" size=${12} />
              </button>`
            : null
        }
      </label>
      <button
        class="filter-toggle"
        aria-expanded=${open}
        aria-label=${strings.toggleLabel(chips)}
        onClick=${() => setOpened(!open)}
      >
        <${Icon} name="filter" size=${13} /><span>${strings.toggle}</span>
        ${chips ? html`<span class="facet-badge tabular">${chips}</span>` : null}
      </button>
    </div>
    ${
      open
        ? html`<div class="facets">
            <div class="facet" role="group" aria-label=${strings.status}>
              ${STATUS_KEYS.map(
                (status: ItemStatus) =>
                  html`<${Chip}
                    label=${t().status[status]}
                    count=${view.counts.statuses[status]}
                    on=${filter.statuses.includes(status)}
                    mark=${html`<${StatusRing} status=${status} />`}
                    onToggle=${() => onChange({ ...filter, statuses: toggleIn(filter.statuses, status) })}
                  />`
              )}
            </div>
            <div class="facet" role="group" aria-label=${strings.agent}>
              ${STATE_KEYS.map(
                (state) =>
                  html`<${Chip}
                    label=${strings.states[state]}
                    count=${view.counts.states[state]}
                    on=${filter.states.includes(state)}
                    mark=${html`<span class="state-dot" style=${`background:${STATE_COLOR[state]}`}></span>`}
                    onToggle=${() => onChange({ ...filter, states: toggleIn(filter.states, state) })}
                  />`
              )}
            </div>
          </div>`
        : null
    }
    ${
      view.active
        ? html`<div class="filter-summary" role="status">
            <span class="muted tabular">${strings.showing(view.shown, view.total)}</span>
            <button class="text-button" onClick=${clear}><${Icon} name="x" size=${12} />${strings.clear}</button>
          </div>`
        : null
    }
  </div>`
}
