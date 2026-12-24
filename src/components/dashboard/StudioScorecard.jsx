// STUDIO-KPI.1 — presentational pieces for the Studio scorecard.
// Server-component-safe (no state, no effects); data shaping happens in
// shared/studio-kpi-math.js + the page's per-location loader.

import { formatCurrency } from '@/components/dashboard/Cards'
import { EmptyState, Table } from '@/components/ui'
import { Figure, Figures, Section, Quiet } from '@/components/dashboard/Report'

// Movement against the preceding window of the same width. `higherIsBetter`
// flips the tone for cells where up is bad (churn). A zero delta reads
// "level" rather than "+0": in a review meeting "no change" is the
// meaning, not the arithmetic.
function trendOf({ delta, higherIsBetter, format, windowDays }) {
  if (delta == null) return undefined
  const fmt = format || (n => `${n}`)
  const before = windowDays ? ` on the previous ${windowDays} days` : ''
  if (delta === 0) return { direction: 'flat', tone: 'neutral', label: windowDays ? `Level with the previous ${windowDays} days` : 'Level' }
  const good = higherIsBetter ? delta > 0 : delta < 0
  return {
    direction: delta > 0 ? 'up' : 'down',
    tone: good ? 'good' : 'bad',
    label: `${delta > 0 ? '+' : '−'}${fmt(Math.abs(delta))}${before}`,
  }
}

// One figure of the scorecard, linked only when it has a page of its own.
// `target` says in words whether the figure meets its target.
export function ScoreCell({
  label, value, sublabel, danger, target, estimated, href,
  delta, deltaHigherIsBetter = true, deltaFormat, windowDays,
}) {
  return (
    <Figure
      label={label}
      value={value}
      hint={sublabel}
      danger={danger}
      estimated={estimated}
      href={href}
      tag={target}
      trend={trendOf({ delta, higherIsBetter: deltaHigherIsBetter, format: deltaFormat, windowDays })}
    />
  )
}

export function ScoreGrid({ children }) {
  return <Figures className="pt-4">{children}</Figures>
}

export function RoleSection({ title, hint, children }) {
  return <Section as="h3" title={title} hint={hint} className="mt-8">{children}</Section>
}

// `bookingKpis` is false for a non-Glofox source, where the Glofox trainer-name
// note would be wrong (UN1TCLASS.5).
// Floor breakdown table (by coach when Glofox sends instructor names,
// else by class) — staff-facing raw counts are fine here (the
// no-capacity-to-customers rule binds customer surfaces, not the CRM).
export function FloorTable({ rows, groupedBy, bookingKpis = true }) {
  if (!rows || rows.length === 0) return <Quiet>No class data in the last 28 days.</Quiet>
  const columns = [
    { key: 'label', header: groupedBy === 'coach' ? 'Coach' : 'Class', accessor: 'label' },
    { key: 'classes', header: 'Classes', align: 'right', className: 'tabular-nums', accessor: 'classes' },
    { key: 'fill', header: 'Fill', align: 'right', className: 'tabular-nums', render: (g) => (g.fillPct != null ? `${g.fillPct}%` : '–') },
    { key: 'noShow', header: 'No-show', align: 'right', className: 'tabular-nums', render: (g) => (g.noShowPct != null ? `${g.noShowPct}%` : '–') },
  ]
  return (
    <>
      <Table className="overflow-x-auto" columns={columns} rows={rows} rowKey={(g) => g.label} />
      {groupedBy === 'class' ? (
        <p className="pt-2 text-xs text-un1t-subtle">
          {bookingKpis
            ? 'Split by class. Per-coach figures arrive once Glofox trainer names are mapped.'
            : 'Split by class.'}
        </p>
      ) : null}
    </>
  )
}

export function LocationEmptyState({ name }) {
  return (
    <EmptyState
      padding="md"
      title={`No membership data has synced yet for ${name}`}
      description="The scorecard fills in automatically once the membership source's first sync completes."
    />
  )
}

// The KPIs the framework calls for that have no instrumentation yet —
// rendered as one line, never as zeros.
export function NotTrackedYet() {
  return (
    <p className="mt-10 border-t border-un1t-border pt-3 text-sm text-un1t-subtle">
      Not tracked yet: referral rate, speed to lead, cancellation save rate and
      arrears recovered within 14 days.
    </p>
  )
}

export function euros(cents) {
  return cents == null ? null : formatCurrency(cents / 100)
}
