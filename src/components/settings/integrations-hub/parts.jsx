'use client'
// The pieces every card of the Integrations hub is built from.
import { createContext, useContext } from 'react'
import clsx from 'clsx'
import { Button, buttonClasses, Tag } from '@/components/ui'
import { TOUCH } from '../../staff-form/parts'

// The word always goes with the colour.
const CHIP_TONES = {
  connected: 'mint',
  action_needed: 'apricot',
  error: 'rose',
  not_connected: 'neutral',
  unknown: 'apricot',
  platform: 'plum',
  coming_soon: 'neutral',
}

export const CHIP_LABELS = {
  connected: 'Connected',
  action_needed: 'Action needed',
  error: 'Error',
  not_connected: 'Not connected',
  unknown: 'Could not load',
  platform: 'Platform-managed',
  coming_soon: 'Coming soon',
}

export function StatusChip({ status, label }) {
  return <Tag tone={CHIP_TONES[status] || 'neutral'} className="whitespace-nowrap">{label || CHIP_LABELS[status] || status}</Tag>
}

// Card-level aggregation of visible row statuses (scope-aware, so it
// lives client-side). Mirrors worstStatus() in src/lib/integrations-hub.js —
// kept local so this client bundle doesn't pull in server-side libs.
const STATUS_RANK = { error: 4, unknown: 3, action_needed: 2, connected: 1, not_connected: 0 }
export function worstOf(statuses) {
  let best = null
  for (const s of statuses) {
    if (!(s in STATUS_RANK)) continue
    if (best === null || STATUS_RANK[s] > STATUS_RANK[best]) best = s
  }
  return best === null ? 'not_connected' : best
}

// HUBREAD.1 — a card whose read failed ('unknown' rows; mirrors HUB_UNKNOWN
// in src/lib/integrations-hub.js, kept local like worstOf). It gets no
// Connect/Manage/Disconnect: acting on a state we could not read is how a
// working connection gets overwritten. Only "Try again", which re-fetches.
export const isUnread = (rows) => rows.some((r) => r.status === 'unknown')

// Every "Try again" shares one re-fetch: while it runs they all show a
// pending state, and when the button that asked is still on screen after
// it (the read failed again) it says so, instead of silently doing nothing.
export const RetryContext = createContext({ retry: () => {}, pending: false, failedId: null })

export function RetryButton({ id }) {
  const { retry, pending, failedId } = useContext(RetryContext)
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="sm" onClick={() => retry(id)} disabled={pending} aria-busy={pending} className={TOUCH}>
        {pending ? 'Trying…' : 'Try again'}
      </Button>
      {!pending && failedId === id && (
        <span role="status" className="text-sm text-tone-apricot-ink">Still couldn&apos;t load. Try again in a minute.</span>
      )}
    </span>
  )
}

export function UnreadableNote({ what }) {
  return (
    <div className="space-y-2">
      <p className="rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">
        {`Could not load ${what} just now, so nothing is shown and nothing can be changed here until it loads.`}
      </p>
      <RetryButton id={`card-${what}`} />
    </div>
  )
}

export function fmtDate(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function Meter({ label, value, max, warn }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-sm text-un1t-subtle tabular-nums gap-2">
        <span>{label}</span>
        <span>{value.toLocaleString()} / {max.toLocaleString()}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-un1t-control-hover">
        <div
          className={`h-full rounded-full ${warn ? 'bg-tone-apricot-ink' : 'bg-un1t-accent'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

export const linkBtn = (primary = false) =>
  buttonClasses({ variant: primary ? 'primary' : 'secondary', size: 'sm', className: `shrink-0 ${TOUCH}` })

/** One integration: what it is, how it stands, then its studios or its actions. */
export function HubCard({ icon: Icon, title, locTag, provider, chip, action, children }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-un1t-border bg-un1t-bg p-4 green:rounded-[16px]">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-un1t-control text-un1t-text" aria-hidden="true">
          <Icon size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 break-words text-base font-semibold text-un1t-text green:text-[17px] green:font-bold">{title}</h3>
            {chip}
          </div>
          {(provider || locTag) && (
            <p className="mt-0.5 break-words text-sm text-un1t-subtle">
              {provider}
              {provider && locTag ? ' · ' : null}
              {locTag && <span className="whitespace-nowrap font-medium text-un1t-text">{locTag}</span>}
            </p>
          )}
        </div>
      </div>
      {action}
      {children}
    </section>
  )
}

/** The studios (or organisations) of one card, parted by thin lines. */
export function HubRows({ children }) {
  return <div className="divide-y divide-un1t-border border-t border-un1t-border text-sm">{children}</div>
}

/** One of them: its name, one line on how it stands and its button. */
export function HubRow({ name, detail, tone, children, below, ...rest }) {
  return (
    <div className="space-y-2 py-2.5 last:pb-0" {...rest}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-[1_1_170px]">
          <p className="break-words font-semibold text-un1t-text">{name}</p>
          <p className={clsx('break-words', tone === 'bad' ? 'text-un1t-danger' : tone === 'look' ? 'text-tone-apricot-ink' : 'text-un1t-subtle')}>{detail}</p>
        </div>
        {children}
      </div>
      {below}
    </div>
  )
}

/** Something a service said went wrong. */
export function HubProblem({ children }) {
  return <p className="break-words rounded-lg bg-tone-rose px-3 py-2 text-sm text-tone-rose-ink">{children}</p>
}

/** The buttons at the foot of a card. */
export function HubActions({ children }) {
  return <div className="mt-auto flex flex-wrap gap-2 pt-1">{children}</div>
}

/** A card's quiet facts. */
export const FACTS = 'space-y-0.5 break-words text-sm text-un1t-subtle'

/** Cards side by side where there is room. */
export const CARD_GRID = 'grid grid-cols-1 items-start gap-4 lg:grid-cols-2'

export function SectionHead({ title, sub, hidden }) {
  return (
    <div className="mb-3 mt-9">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold text-un1t-text green:text-xl">{title}</h2>
        {hidden && <Tag>Only you see this section</Tag>}
      </div>
      {sub && <p className="mt-0.5 max-w-prose text-sm text-un1t-subtle">{sub}</p>}
    </div>
  )
}
