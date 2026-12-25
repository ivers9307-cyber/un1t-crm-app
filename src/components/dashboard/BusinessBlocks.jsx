// src/components/dashboard/BusinessBlocks.jsx
//
// DASH-REBUILD — presentational pieces for the rebuilt Business
// dashboard. Server-component-safe (no state). Data shapes come from
// shared/dashboard-data.js fetchers + src/lib/dashboard/business-rail.
import { chartColor } from '@/lib/chart-theme'
import Link from 'next/link'
import { Tag } from '@/components/ui'
import { Figure, Figures, Section, Rows, Row, Quiet } from '@/components/dashboard/Report'

export function BriefingLine({ text }) {
  return <p className="mb-6 max-w-3xl text-sm text-un1t-text green:text-base">{text}</p>
}

const TEXT_LINK = 'inline-flex min-h-[44px] items-center text-sm font-semibold text-un1t-accent underline underline-offset-4 hover:text-un1t-accent-hover'

const LABELS = { new_lead: 'New', first_class: 'First class', second_class: 'Second class', trial_done: 'Trial done', converted: 'Converted' }

export function FunnelMini({ funnel }) {
  const max = Math.max(1, ...funnel.stages.map(s => s.count))
  return (
    <div className="pt-4">
      <ol className="flex items-end gap-2">
        {funnel.stages.map((s, i) => (
          <li key={s.slug} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
            <span className="text-sm font-semibold tabular-nums text-un1t-text">{s.count}</span>
            <span
              aria-hidden="true"
              className="w-full rounded-t-lg"
              style={{
                height: `${Math.max(6, (s.count / max) * 96)}px`,
                background: chartColor(i === funnel.stages.length - 1 ? 'accent' : 'tone-mint'),
              }}
            />
            <span className="flex h-8 items-start text-xs leading-tight text-un1t-subtle">{LABELS[s.slug] || s.slug}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-sm text-un1t-subtle">
        {funnel.entered} entered this month, {funnel.converted} converted
        {funnel.conversionPct != null ? ` (${funnel.conversionPct}%)` : ''}
      </p>
      <Link href="/pipeline" className={TEXT_LINK}>Open pipeline</Link>
    </div>
  )
}

export function AdsSummaryPanel({ ads }) {
  return (
    <div className="pt-4">
      <Figures>
        <Figure label="Spend" value={`€${Math.round(ads.spend).toLocaleString('en-IE')}`} />
        <Figure
          label="Results"
          value={ads.results}
          hint={ads.costPerResult != null ? `€${ads.costPerResult.toFixed(2)} per result` : 'No results yet'}
        />
      </Figures>
      <p className="mt-4 text-sm text-un1t-subtle">
        {ads.attributedContacts} contact{ads.attributedContacts === 1 ? '' : 's'} came from an ad in the last 7 days
      </p>
      <Link href="/dashboard/ads" className={TEXT_LINK}>Full ads report</Link>
    </div>
  )
}

export function TodayStrip({ ops, locationName }) {
  return (
    <Section title={`Today${locationName ? ` at ${locationName}` : ''}`}>
      <Figures className="pt-4">
        <Figure label="Booked" value={ops.bookedToday} hint={`${ops.classesToday} classes`} />
        <Figure label="Staff on" value={ops.staffToday} />
        <Figure
          label="Labour this week"
          value={`€${Math.round(ops.labourWeekCents / 100).toLocaleString('en-IE')}`}
          hint={`${ops.hoursWeek} hours`}
        />
      </Figures>
    </Section>
  )
}

// The rail's own tone names (src/lib/dashboard/business-rail.js) as Tag tones.
const RAIL_TONES = { purple: 'plum', red: 'rose', amber: 'apricot', teal: 'mint' }

export function NeedsYouRail({ rows }) {
  return (
    <Section title="Needs you" count={rows.length}>
      {rows.length === 0 ? <Quiet>Nothing waiting on you.</Quiet> : (
        <Rows>
          {rows.map(row => (
            <Row
              key={row.key}
              href={row.href}
              title={row.text}
              end={<Tag tone={RAIL_TONES[row.tone] || 'plum'}>{row.chip}</Tag>}
            />
          ))}
        </Rows>
      )}
    </Section>
  )
}

export function BlockSkeleton({ lines = 3 }) {
  return (
    <div role="status" className="animate-pulse py-2 motion-reduce:animate-none">
      <span className="sr-only">Loading</span>
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="my-3 h-3 rounded bg-un1t-control" style={{ width: `${Math.max(25, 80 - i * 15)}%` }} />
      ))}
    </div>
  )
}

export function BlockError({ label }) {
  return (
    <p className="rounded-xl bg-tone-rose px-4 py-3 text-sm text-tone-rose-ink">
      {label} couldn&apos;t load. Refresh the page to try again.
    </p>
  )
}
