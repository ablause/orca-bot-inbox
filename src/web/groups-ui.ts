// The person's groups in the panel, set up where the person looks: a first-run card that offers the groups
// their chats and bot names suggest, chips they drag to reorder, a "New group" chip that names one in
// place, the chosen group's header (rename on its title, everything else in one menu), a picker of
// bots, and an Undo after every change. A group's icon is its bots' faces, drawn as Orca's left
// sidebar draws a bot group.

import {
  addGroup,
  botsIn,
  chatOf,
  deleteGroup,
  faceMask,
  findGroup,
  flattenGroups,
  groupFaces,
  groupsOf,
  moveBefore,
  moveBy,
  newGroupId,
  pickerOrder,
  renameGroup,
  setGroupChat,
  setMember,
  setParent,
  subtreeIds,
  suggestChat,
  suggestLayout
} from '../groups'
import { t } from '../i18n'
import { ageLabel } from '../items'
import type { Board, BotLive, Group, GroupChat, Layout } from '../protocol'
import { html, useEffect, useRef, useState } from '../vendor/preact.mjs'
import { Icon } from './icons'
import { UNGROUPED, ungroupedBots, type View } from './view'

/** A change to the layout, with the words its Undo bar says. */
export type Save = (layout: Layout, did: string) => void

// ---------------------------------------------------------------- the group's icon

/** The group's first bots as Orca draws a bot group: one, two on a diagonal, or three with "+N". */
export function GroupFaces({ bots, avatars, slot = 28 }: { bots: string[]; avatars: Board['avatars']; slot?: number }) {
  const faces = groupFaces(bots, slot)
  if (!faces.length)
    return html`<span class="faces none" style=${`width:${slot}px;height:${slot}px`} aria-hidden="true"
      ><${Icon} name="plus" size=${Math.round(slot * 0.45)}
    /></span>`
  return html`<span class="faces" style=${`width:${slot}px;height:${slot}px`} aria-hidden="true">
    ${faces.map((face, at) => {
      const mask = faceMask(face, faces.slice(at + 1))
      const style = [
        `left:${face.x}px;top:${face.y}px;width:${face.size}px;height:${face.size}px;font-size:${face.font}px`,
        mask ? `mask-image:${mask};-webkit-mask-image:${mask};mask-composite:intersect` : ''
      ].join(';')
      const src = face.bot ? avatars[face.bot] : null
      if (src) return html`<img class="face" key=${face.key} src=${src} alt="" style=${style} />`
      const label = face.bot ? face.bot.slice(0, 1).toUpperCase() : `+${face.more}`
      return html`<span class=${`face fallback${face.bot ? '' : ' extra'}`} key=${face.key} style=${style}
        >${label}</span
      >`
    })}
  </span>`
}

const membersOf = (board: Board, id: string) => (id === UNGROUPED ? ungroupedBots(board) : botsIn(board.layout, id))

// ---------------------------------------------------------------- first run

/** The panel's first open with no groups: the groups their chats and bot names suggest, in one press. */
export function SetupCard({
  board,
  onApply,
  onOwn,
  onDismiss
}: {
  board: Board
  onApply: (layout: Layout) => void
  onOwn: () => void
  onDismiss: () => void
}) {
  const strings = t().panel.groups
  const suggestion = suggestLayout(board.bots, board.chats)
  const placed = new Set(suggestion.groups.flatMap((g) => g.bots))
  const left = board.bots.filter((bot) => !placed.has(bot)).length
  const count = suggestion.groups.length
  return html`<section class="setup" aria-labelledby="setup-title">
    <div class="setup-head">
      <strong id="setup-title">${strings.setupTitle}</strong>
      <button class="icon-button small" aria-label=${strings.notNow} title=${strings.notNow} onClick=${onDismiss}>
        <${Icon} name="x" />
      </button>
    </div>
    ${
      count
        ? html`<p class="muted setup-line">${strings.setupSuggested}</p>
            <ul class="setup-groups">
              ${suggestion.groups.map((group) => {
                const chat = board.chats.find((c) => c.id === group.chat)
                return html`<li key=${group.id}>
                  <${GroupFaces} bots=${group.bots} avatars=${board.avatars} />
                  <span class="setup-text">
                    <strong class="clamp1">${group.name}</strong>
                    <span class="muted clamp1">${group.bots.join(', ')}</span>
                  </span>
                  ${chat ? html`<span class="setup-chat muted" title=${strings.chatNamed(chat.name)}><${Icon} name="message" size=${12} /></span>` : null}
                </li>`
              })}
            </ul>
            ${left ? html`<p class="muted setup-line">${strings.setupLeft(left)}</p>` : null}`
        : html`<p class="muted setup-line">${strings.setupNone}</p>`
    }
    <div class="setup-actions">
      ${
        count
          ? html`<button class="go" onClick=${() => onApply(suggestion)}>${strings.useSuggested(count)}</button>
              <button class="lnk" onClick=${onOwn}>${strings.makeOwn}</button>`
          : html`<button class="go" onClick=${onOwn}><${Icon} name="plus" size=${12} />${strings.newGroup}</button>`
      }
    </div>
  </section>`
}

// ---------------------------------------------------------------- the bar: header, chips, new group

/** The name field that makes a group, in place of the "New group" chip. */
function NewGroupField({
  label,
  onCreate,
  onCancel
}: {
  label: string
  onCreate: (name: string) => void
  onCancel: () => void
}) {
  const strings = t().panel.groups
  const [name, setName] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  return html`<form
    class="new-group"
    onSubmit=${(event: Event) => {
      event.preventDefault()
      if (name.trim()) onCreate(name.trim())
    }}
  >
    <input
      ref=${field}
      aria-label=${label}
      placeholder=${strings.namePlaceholder}
      value=${name}
      onInput=${(event: Event) => setName((event.target as HTMLInputElement).value)}
      onKeyDown=${(event: KeyboardEvent) => event.key === 'Escape' && onCancel()}
      onBlur=${() => !name.trim() && onCancel()}
    />
    <button class="go small" type="submit" disabled=${!name.trim()}>${strings.create}</button>
  </form>`
}

/** Everything a group can change besides its name and bots: order, where it sits, its chat, delete. */
function GroupMenu({
  board,
  group,
  onSave,
  onRename,
  onEditBots,
  onDeleted,
  onClose
}: {
  board: Board
  group: Group
  onSave: Save
  onRename: () => void
  onEditBots: () => void
  onDeleted: (parent: string | null) => void
  onClose: () => void
}) {
  const strings = t().panel.groups
  const layout = board.layout
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!box.current?.parentElement?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', away)
    box.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => document.removeEventListener('pointerdown', away)
  }, [])
  const inside = subtreeIds(layout, group.id)
  const siblings = layout.groups.filter((g) => g.parent === group.parent)
  const at = siblings.findIndex((g) => g.id === group.id)
  const current = chatOf(group, board.chats)
  const suggested = suggestChat(layout, group.id, board.chats)
  const act = (fn: () => void) => () => {
    fn()
    onClose()
  }
  return html`<div
    class="menu group-menu"
    role="menu"
    ref=${box}
    onKeyDown=${(event: KeyboardEvent) => event.key === 'Escape' && onClose()}
  >
    <button role="menuitem" onClick=${act(onRename)}><${Icon} name="pencil" size=${12} />${strings.rename}</button>
    <button role="menuitem" onClick=${act(onEditBots)}><${Icon} name="plus" size=${12} />${strings.editBots}</button>
    <div class="menu-row">
      <button
        role="menuitem"
        disabled=${at <= 0}
        onClick=${() => onSave(moveBy(layout, group.id, -1), strings.did.moved(group.name))}
      >
        ← ${strings.moveLeft}
      </button>
      <button
        role="menuitem"
        disabled=${at === siblings.length - 1}
        onClick=${() => onSave(moveBy(layout, group.id, 1), strings.did.moved(group.name))}
      >
        ${strings.moveRight} →
      </button>
    </div>
    <label class="menu-field"
      >${strings.putInside}
      <select
        value=${group.parent ?? ''}
        onChange=${(event: Event) => {
          const parent = (event.target as HTMLSelectElement).value || null
          onSave(
            setParent(layout, group.id, parent),
            strings.did.nested(group.name, findGroup(layout, parent)?.name ?? null)
          )
        }}
      >
        <option value="">${strings.topLevel}</option>
        ${flattenGroups(layout)
          .filter((other) => !inside.has(other.group.id))
          .map(
            (other) =>
              html`<option value=${other.group.id}>
                ${'\u00a0\u00a0\u00a0'.repeat(other.depth)}${other.group.name}
              </option>`
          )}
      </select></label
    >
    <label class="menu-field"
      >${strings.chatLabel}
      <select
        value=${current?.id ?? ''}
        onChange=${(event: Event) => {
          const id = (event.target as HTMLSelectElement).value || null
          const chat = board.chats.find((c) => c.id === id)
          onSave(
            setGroupChat(layout, group.id, id),
            chat ? strings.did.linked(chat.name, group.name) : strings.did.unlinked(group.name)
          )
        }}
      >
        <option value="">${strings.noChat}</option>
        ${board.chats.map(
          (chat) =>
            html`<option value=${chat.id}>
              ${chat.id === suggested?.id ? strings.suggested(chat.name) : chat.name}
            </option>`
        )}
      </select></label
    >
    <hr />
    <button
      role="menuitem"
      class="danger"
      onClick=${act(() => {
        onSave(deleteGroup(layout, group.id), strings.did.deleted(group.name))
        onDeleted(group.parent)
      })}
    >
      <${Icon} name="trash" size=${12} />${strings.remove}
    </button>
  </div>`
}

/** The chosen group: where it sits, its faces and name (press to rename), and its menu. */
function GroupHead({
  board,
  view,
  onPick,
  onSave,
  onEditBots
}: {
  board: Board
  view: View
  onPick: (group: string | null) => void
  onSave: Save
  onEditBots: () => void
}) {
  const strings = t().panel.groups
  const [renaming, setRenaming] = useState(false)
  const [menu, setMenu] = useState(false)
  const id = view.group!
  const group = id === UNGROUPED ? null : findGroup(board.layout, id)
  const name = group?.name ?? strings.ungrouped
  const ancestors = view.groupBar.path.slice(0, -1)
  const rename = (value: string) => {
    setRenaming(false)
    if (group && value.trim() && value.trim() !== group.name)
      onSave(renameGroup(board.layout, group.id, value), strings.did.renamed(value.trim()))
  }
  return html`<div class="group-head-bar">
    <div class="crumbs">
      <button class="crumb" onClick=${() => onPick(null)}>${strings.all}</button>
      ${ancestors.map(
        (step) =>
          html`<span class="sep" aria-hidden="true">›</span
            ><button class="crumb" onClick=${() => onPick(step.id)}>${step.name}</button>`
      )}
      <span class="sep" aria-hidden="true">›</span>
    </div>
    <div class="group-title">
      <${GroupFaces} bots=${membersOf(board, id)} avatars=${board.avatars} />
      ${
        renaming && group
          ? html`<input
              class="title-field"
              aria-label=${strings.renameLabel(group.name)}
              value=${group.name}
              ref=${(field: HTMLInputElement | null) => {
                if (field && document.activeElement !== field) {
                  field.focus()
                  field.select()
                }
              }}
              onKeyDown=${(event: KeyboardEvent) => {
                if (event.key === 'Enter') rename((event.target as HTMLInputElement).value)
                if (event.key === 'Escape') setRenaming(false)
              }}
              onBlur=${(event: FocusEvent) => rename((event.target as HTMLInputElement).value)}
            />`
          : group
            ? html`<button
                class="title-button"
                title=${strings.renameLabel(group.name)}
                onClick=${() => setRenaming(true)}
              >
                <span class="clamp1">${name}</span><${Icon} name="pencil" size=${11} />
              </button>`
            : html`<strong class="title-plain">${name}</strong>`
      }
      ${
        group
          ? html`<span class="menu-anchor right">
              <button
                class="icon-button boxed"
                aria-label=${strings.options(group.name)}
                title=${strings.options(group.name)}
                aria-haspopup="menu"
                aria-expanded=${menu}
                onClick=${() => setMenu(!menu)}
              >
                <${Icon} name="dots" />
              </button>
              ${
                menu
                  ? html`<${GroupMenu}
                      board=${board}
                      group=${group}
                      onSave=${onSave}
                      onRename=${() => setRenaming(true)}
                      onEditBots=${onEditBots}
                      onDeleted=${(parent: string | null) => onPick(parent)}
                      onClose=${() => setMenu(false)}
                    />`
                  : null
              }
            </span>`
          : null
      }
    </div>
  </div>`
}

/**
 * The groups to pick next, each with its faces and what needs you, dragged to reorder; then the
 * "New group" chip, which names a group in place, inside the chosen one.
 */
export function GroupBar({
  board,
  view,
  creating,
  onCreating,
  onPick,
  onSave,
  onCreated,
  onEditBots
}: {
  board: Board
  view: View
  creating: boolean
  onCreating: (on: boolean) => void
  onPick: (group: string | null) => void
  onSave: Save
  onCreated: (id: string) => void
  onEditBots: () => void
}) {
  const strings = t().panel.groups
  const layout = board.layout
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const parent = view.group === null || view.group === UNGROUPED ? null : view.group
  const parentName = parent ? findGroup(layout, parent)?.name : undefined
  const end = () => {
    setDragging(null)
    setOver(null)
  }
  const drop = (before: string | null) => {
    const moving = findGroup(layout, dragging)
    if (moving && moving.id !== before) onSave(moveBefore(layout, moving.id, before), strings.did.moved(moving.name))
    end()
  }
  const target = (id: string | null) => ({
    onDragOver: (event: DragEvent) => {
      if (!dragging || dragging === id) return
      event.preventDefault()
      setOver(id ?? '__end')
    },
    onDragLeave: () => setOver((now: string | null) => (now === (id ?? '__end') ? null : now)),
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      drop(id)
    }
  })
  const create = (name: string) => {
    const id = newGroupId(Date.now(), Math.random())
    onSave(addGroup(layout, id, name, parent), strings.did.created(name))
    onCreating(false)
    onCreated(id)
  }
  const newLabel = parentName ? strings.newGroupIn(parentName) : strings.newGroup
  return html`<nav class="groups" aria-label=${strings.label}>
    ${view.group !== null ? html`<${GroupHead} board=${board} view=${view} onPick=${onPick} onSave=${onSave} onEditBots=${onEditBots} />` : null}
    ${
      view.group === UNGROUPED
        ? null
        : html`<div class="group-chips">
            ${view.groupBar.chips.map((chip) => {
              const real = chip.id !== UNGROUPED
              return html`<button
                key=${chip.id}
                class=${`group-chip${over === chip.id ? ' over' : ''}${dragging === chip.id ? ' dragging' : ''}${real ? '' : ' loose'}`}
                draggable=${real ? 'true' : 'false'}
                title=${`${strings.chipTitle(chip.name, chip.red, chip.orange)}${real ? `\n${strings.drag}` : ''}`}
                onClick=${() => onPick(chip.id)}
                onDragStart=${(event: DragEvent) => {
                  if (!real) return event.preventDefault()
                  event.dataTransfer?.setData('text/plain', chip.id)
                  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
                  setDragging(chip.id)
                }}
                onDragEnd=${end}
                ...${real ? target(chip.id) : {}}
              >
                <${GroupFaces} bots=${membersOf(board, chip.id)} avatars=${board.avatars} slot=${18} />
                <span class="clamp1">${chip.name}</span>
                ${chip.red ? html`<span class="n red" aria-hidden="true">${chip.red}</span>` : null}
                ${chip.orange ? html`<span class="n orange" aria-hidden="true">${chip.orange}</span>` : null}
              </button>`
            })}
            ${
              creating
                ? html`<${NewGroupField} label=${newLabel} onCreate=${create} onCancel=${() => onCreating(false)} />`
                : html`<button
                    class=${`group-chip add${over === '__end' ? ' over' : ''}`}
                    title=${newLabel}
                    onClick=${() => onCreating(true)}
                    ...${target(null)}
                  >
                    <${Icon} name="plus" size=${12} />${strings.newGroup}
                  </button>`
            }
          </div>`
    }
  </nav>`
}

// ---------------------------------------------------------------- bots in a group

/** Every bot with a check for this group: its members first, then the rest, each with its other groups. */
export function BotPicker({
  board,
  groupId,
  onSave,
  onDone
}: {
  board: Board
  groupId: string
  onSave: Save
  onDone: () => void
}) {
  const strings = t().panel.groups
  const group = findGroup(board.layout, groupId)
  if (!group) return null
  const ordered = pickerOrder(board.layout, group.id, board.bots)
  return html`<section class="picker" aria-label=${strings.botsIn(group.name)}>
    <div class="picker-head">
      <strong>${strings.botsIn(group.name)}</strong>
      <button class="go small" onClick=${onDone}>${strings.done}</button>
    </div>
    <ul>
      ${ordered.map((bot) => {
        const on = group.bots.includes(bot)
        const others = groupsOf(board.layout, bot)
          .filter((g) => g.id !== group.id)
          .map((g) => g.name)
        return html`<li key=${bot}>
          <button
            class="pick"
            role="checkbox"
            aria-checked=${on}
            onClick=${() =>
              onSave(
                setMember(board.layout, bot, group.id, !on),
                on ? strings.did.removed(bot, group.name) : strings.did.added(bot, group.name)
              )}
          >
            <span class="box" aria-hidden="true">${on ? html`<${Icon} name="check" size=${11} />` : null}</span>
            <${GroupFaces} bots=${[bot]} avatars=${board.avatars} slot=${24} />
            <span class="pick-text">
              <span class="clamp1">${bot}</span>
              ${others.length ? html`<span class="muted clamp1">${strings.alsoIn(others.join(', '))}</span>` : null}
            </span>
          </button>
        </li>`
      })}
    </ul>
  </section>`
}

// ---------------------------------------------------------------- the group's chat

/** The chosen group's Orca chat, one press from the panel. */
export function GroupChatRow({ chat, onOpen }: { chat: GroupChat; onOpen: (chat: GroupChat) => void }) {
  const strings = t().panel.groups
  return html`<button class="chat-row" onClick=${() => onOpen(chat)} aria-label=${strings.openChat(chat.name)}>
    <${Icon} name="message" />
    <span class="agent-text">
      <strong class="clamp1">${chat.name}</strong>
      <span class="muted"
        >${strings.groupChat}${chat.unread ? html` · <span class="fresh-count">${strings.newMessages}</span>` : ''}</span
      >
      <span class="muted small mention-hint">${strings.mentionThere}</span>
    </span>
    <span class="open-label">${strings.open}</span>
  </button>`
}

/** A group with no chat yet, and a chat named like its bots: linked in one press. */
export function ChatSuggestion({ chat, onLink }: { chat: GroupChat; onLink: () => void }) {
  const strings = t().panel.groups
  return html`<div class="chat-row suggest">
    <${Icon} name="message" />
    <span class="agent-text">
      <strong class="clamp1">${chat.name}</strong>
      <span class="muted">${strings.suggestChat}</span>
    </span>
    <button class="go small" onClick=${onLink}>${strings.link}</button>
  </div>`
}

// ---------------------------------------------------------------- undo

/** What the last change did, with Undo, until the next change or a few seconds pass. */
export function UndoBar({ label, onUndo }: { label: string; onUndo: () => void }) {
  return html`<div class="undo-bar" role="status">
    <${Icon} name="check" size=${12} />
    <span class="clamp1">${label}</span>
    <button class="text-button" onClick=${onUndo}>${t().panel.groups.undo}</button>
  </div>`
}

// ---------------------------------------------------------------- agents waiting on you

/** Agents waiting on the person, oldest first: the orange part of what needs them. */
export function AskingAgents({
  asking,
  avatars,
  now,
  onOpen
}: {
  asking: BotLive[]
  avatars: Board['avatars']
  now: number
  onOpen: (live: BotLive) => void
}) {
  const strings = t().panel.groups
  if (!asking.length) return null
  const total = asking.reduce((sum, live) => sum + live.asking, 0)
  return html`<section class="asking" aria-label=${strings.asking}>
    <div class="asking-head">
      <span class="dot orange" aria-hidden="true"></span>
      <span>${strings.asking}</span>
      <span class="muted tabular">${total}</span>
    </div>
    <ul>
      ${asking.map(
        (live) =>
          html`<li>
            <button class="agent-row" onClick=${() => onOpen(live)} title=${t().panel.openChatOf(live.bot)}>
              <${GroupFaces} bots=${[live.bot]} avatars=${avatars} slot=${22} />
              <span class="agent-text">
                <span class="clamp1"><strong>${live.bot}</strong></span>
                <span class="muted clamp1">${strings.askingLine(live.agents.join(', ') || 'agent', live.bot)}</span>
              </span>
              ${live.since ? html`<span class="age muted">${ageLabel(live.since, now)}</span>` : null}
            </button>
          </li>`
      )}
    </ul>
  </section>`
}
