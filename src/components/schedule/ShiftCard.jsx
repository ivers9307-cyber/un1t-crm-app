// src/components/schedule/ShiftCard.jsx
'use client'

// ROSTERLOOK.1 — one shift on the week view, drawn from shiftCardModel.
//
// ONE BLOCK STYLE. Never a template's colour: colour on this card means
// staffing status and nothing else, and it always comes with words:
//   apricot + "1 of 2"             below the minimum
//   rose, DASHED + "Needs coach"   nobody on it
// Dashed as well as red, so the two states differ in greyscale and for a
// red/green deficiency (ROSTER-FIX.6b). Both are manager-only, and that is
// enforced in the MODEL: a coach's model has `status: null`.
//
// TONE. `model.tone` comes from cardTone(): 'neutral' for a class shift,
// 'admin' for an admin shift (SHIFTTYPE.1) — an outline, never a status colour. An
// admin card never has a staffing badge, so the "Admin" tag takes that slot
// and the tone is never the only signal.
//
// CONTENT ORDER: time (one line) → who (body size) → what (small, muted, full
// name, with a title for when the column truncates it). The old order led with
// a template name truncated to "Morning 8…" and printed the coaches smallest.
//
// TOOLTIP. The button below is stretched OVER the card's text, so a `title`
// on the template label or a coach's name is never under the pointer. The
// container carries model.hoverTitle instead (template, range, full names,
// status in words); being an ancestor of the button it shows on hover without
// becoming part of the button's accessible name or description.
//
// 🔴 POSITIONING. The card is `relative` (the button stretches over it), and so
// is every inner element holding an sr-only span: sr-only is position:absolute
// and an unanchored one escapes the roster's horizontal scroller and widens
// the page on a phone. Do not drop those `relative`s.
//
// STRUCTURE (ROSTER-FIX.6b-7, kept): the card is a plain container; the click
// target is a real <button> stretched over it with a short name of its own, so
// the card's text stays separately browsable by a screen reader.

import { Tag } from '@/components/ui'
import { BLOCK, FOCUS } from './rota-styles'

const TONE_SURFACE = {
  neutral: BLOCK,
  admin: 'rounded-lg border border-un1t-border bg-un1t-bg',
}
const STATUS_LOOK = {
  short: 'rounded-lg border border-tone-apricot-ink/40 bg-tone-apricot',
  empty: 'rounded-lg border border-dashed border-tone-rose-ink bg-tone-rose',
}

export default function ShiftCard({ model, dayLabel, isMine = false, unpublished = false, showHint = false, selectMode = false, isSelected = false, onActivate }) {
  const look = (model.status && STATUS_LOOK[model.status.kind]) || TONE_SURFACE[model.tone] || TONE_SURFACE.neutral
  const cardLabel = `${model.shortLabel}, ${dayLabel}`

  return (
    <div
      data-testid="shift-card"
      data-tone={model.tone}
      data-status={model.status ? model.status.kind : 'ok'}
      title={model.hoverTitle}
      className={`relative group px-1.5 py-2 text-xs ${look} hover:ring-1 hover:ring-un1t-subtle/40 ${isMine ? 'ring-1 ring-un1t-accent' : ''} ${isSelected ? 'ring-2 ring-un1t-accent ring-offset-2 ring-offset-un1t-bg' : ''}`}
    >
      <button
        type="button"
        aria-pressed={selectMode ? isSelected : undefined}
        onClick={onActivate}
        className={`absolute inset-0 z-[1] w-full cursor-pointer rounded-lg ${FOCUS}`}
      >
        <span className="sr-only">{selectMode ? `Select ${cardLabel}` : `Manage ${cardLabel}`}</span>
      </button>

      {/* Line 1 — the time, never wrapping and never truncated. Browser-measured:
          "10:45am–12pm" is the longest real one-line range. Hence
          tracking-tight here, px-1.5 on the card, and a 980px floor on the
          week grid (WeekGrid). */}
      <div data-testid="shift-time" className="whitespace-nowrap font-bold tabular-nums tracking-tight text-un1t-text">
        {model.timeLabel}
      </div>

      {(isMine || unpublished || isSelected) && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {isSelected && <Tag data-testid="shift-selected" tone="mint">Selected</Tag>}
          {isMine && <Tag data-testid="shift-mine" tone="mint">You</Tag>}
          {/* !bg: a tag on a tinted block needs its own light ground. */}
          {unpublished && <Tag data-testid="shift-unpublished" className="!bg-un1t-bg">Not published</Tag>}
        </div>
      )}

      {/* Who — body size, one per line. */}
      {model.coaches.length > 0 && (
        <ul data-testid="shift-coaches" className="mt-1 space-y-0.5">
          {model.coaches.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-1 text-sm leading-snug">
              <span className={`min-w-0 break-words text-un1t-text ${c.isMe ? 'font-semibold' : ''}`} title={c.name}>{c.name}</span>
              {c.adjusted && (
                <Tag tone="apricot" data-testid="adjusted-marker" className="relative shrink-0" title={c.adjusted.title}>
                  <span aria-hidden="true">Adjusted</span>
                  <span className="sr-only"> {c.adjusted.srLabel}</span>
                </Tag>
              )}
            </li>
          ))}
        </ul>
      )}

      {model.emptyText && (
        <div className="mt-1 text-sm text-un1t-subtle">{model.emptyText}</div>
      )}

      {/* Staffing — only when something is wrong, only for a manager (the
          model decides both). */}
      {model.status?.kind === 'empty' && (
        <div data-testid="needs-coach-badge" className="mt-1 text-sm font-semibold text-tone-rose-ink" title={model.status.title}>
          {model.status.label}
        </div>
      )}
      {model.status?.kind === 'short' && (
        <div data-testid="short-staffed-badge" className="relative mt-1 text-sm font-semibold text-tone-apricot-ink" title={model.status.title}>
          <span className="sr-only">{model.status.srPrefix}</span>
          {model.status.label}
        </div>
      )}
      {/* SHIFTTYPE.1 — the admin word. An admin shift never has a staffing
          badge (no minimum). BLOCKEDIT.1 — a note for the shift's coaches
          exists; the dialog shows it. */}
      {(model.kindLabel || model.hasBriefing) && (
        <div className="mt-1 flex flex-wrap gap-1">
          {model.kindLabel && <Tag data-testid="shift-kind">{model.kindLabel}</Tag>}
          {model.hasBriefing && <Tag data-testid="shift-briefing" tone="plum">Briefing</Tag>}
        </div>
      )}

      {/* What — the FULL name, on two lines at most, with a title for the rest. */}
      <div data-testid="shift-template" className="mt-1 line-clamp-2 break-words text-xs text-un1t-subtle" title={model.templateName}>
        {model.templateName}
      </div>

      {showHint && (
        <div aria-hidden="true" className="pointer-events-none absolute bottom-1 right-1 rounded bg-un1t-bg px-1 text-xs text-un1t-text opacity-0 transition-opacity group-hover:opacity-100">
          Click to manage
        </div>
      )}
    </div>
  )
}
