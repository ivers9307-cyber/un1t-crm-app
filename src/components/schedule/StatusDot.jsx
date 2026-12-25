// src/components/schedule/StatusDot.jsx
// ROSTERLOOK.1 — the roster's ONE way of saying "this day is / is not staffed":
// an icon, a short count only when something is wrong ("2 short"), and the
// sentence behind it as both a tooltip and visually hidden text. Used by the
// week view's day headers and the month view's cells, so the two cannot drift
// the way the Studio Overview tile ("UNDERMANNED 4/1") and the month badges
// ("!1", "↓1") did. Takes a dayHeaderStatus() result.
//
// The pill carries its own bg-un1t-bg so its text is readable on any ground. No 'use client': it has no state.
//
// 🔴 `relative` is load-bearing. sr-only is position:absolute + nowrap; with no
// positioned ancestor inside the roster's horizontal scroller the span is not
// clipped by it and widens the whole PAGE on a phone (browser-measured: 777px
// of document at 390). Every element here that holds an sr-only child anchors it.

import { AlertTriangle, Check, UserX } from 'lucide-react'

const ICON = { ok: Check, short: AlertTriangle, empty: UserX }
const TEXT = { ok: 'text-tone-mint-ink', short: 'text-tone-apricot-ink', empty: 'text-tone-rose-ink' }

// `compact`: never show the two-problem pair. The week header has room for
// "1 no coach · 1 short" from 2xl up (about 175px a column; at 1280 a column is
// about 125px and the pair is about 126px); a month cell shares its row with
// the date and the count and never does.
export default function StatusDot({ status, compact = false }) {
  if (!status || status.tone === 'none') return null
  const Icon = ICON[status.tone]
  const pair = !compact && !!status.labelWide && status.labelWide !== status.label
  return (
    <span
      data-testid="status-dot"
      data-tone={status.tone}
      title={status.title}
      className={`relative inline-flex items-center gap-1 rounded-full bg-un1t-bg px-1.5 py-0.5 text-xs font-semibold leading-none whitespace-nowrap ${TEXT[status.tone]}`}
    >
      <Icon size={13} aria-hidden="true" className="shrink-0" />
      {status.label && (
        <span aria-hidden="true" data-visible-label className={pair ? '2xl:hidden' : undefined}>{status.label}</span>
      )}
      {pair && <span aria-hidden="true" data-visible-label-wide className="hidden 2xl:inline">{status.labelWide}</span>}
      <span className="sr-only">{status.srLabel}</span>
    </span>
  )
}
