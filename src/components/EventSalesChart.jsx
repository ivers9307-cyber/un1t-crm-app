// HOSTTOOLS.1 — "Bookings over time": people booked per day as bars, and the
// running total as a line, from the first booking to the event's day. Counts
// only. Pure render with no hooks and no clock (server or client): every date
// on it is a calendar day printed from its digits (shortDayLabel), so the
// server and the browser always agree.
//
// No charting library: one inline SVG. The picture is described twice for
// anyone who cannot see it: a sentence above it, and a table (screen readers
// only) of each day that had a booking.
//
// `series` is buildSalesSeries' answer (src/lib/event-sales-series.js); null =
// the read failed or was capped: say so rather than draw a part of it.
// `dark` for the host portal (its theme tokens, light or dark), the CRM's
// light classes for staff: the same switch EventSignupsCard uses.

import { HOST_EYEBROW } from '@/components/host/host-ui'
import { shortDayLabel } from '@/lib/event-sales-series'

const W = 300
const H = 80
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** The sentence that says what the chart shows. Exported for the tests. */
export function salesSummary(series) {
  const head = `${plural(series.total_people, 'person', 'people')} in ${plural(series.total_bookings, 'booking', 'bookings')} since ${shortDayLabel(series.first_day)}.`
  const busiest = series.busiest && series.days.length > 1
    ? ` Busiest day: ${shortDayLabel(series.busiest.day)} (${plural(series.busiest.people, 'person', 'people')}).`
    : ''
  return head + busiest
}

export default function EventSalesChart({ series, dark = false }) {
  const shell = dark
    ? 'rounded-xl border border-host-border bg-host-panel p-4 text-host-text'
    : 'rounded-xl border border-un1t-border bg-un1t-surface p-4 text-un1t-text green:rounded-[16px] green:border-0 sm:p-5'
  const heading = dark ? HOST_EYEBROW : 'text-base font-semibold text-un1t-text'
  const muted = dark ? 'text-host-hint' : 'text-un1t-subtle'
  const barTone = dark ? 'text-host-hint' : 'text-un1t-subtle'
  const lineTone = dark ? 'text-host-accent' : 'text-un1t-accent'
  const title = 'Bookings over time'

  if (!series) {
    return (
      <section aria-label={title} className={shell}>
        <h2 className={heading}>{title}</h2>
        <p className={`mt-2 text-sm ${muted}`}>Bookings over time unavailable right now.</p>
      </section>
    )
  }
  const days = Array.isArray(series.days) ? series.days : []
  if (days.length === 0) {
    return (
      <section aria-label={title} className={shell}>
        <h2 className={heading}>{title}</h2>
        <p className={`mt-2 text-sm ${muted}`}>No bookings yet.</p>
      </section>
    )
  }

  const summary = salesSummary(series)
  const n = days.length
  const slot = W / n
  const maxDay = Math.max(1, ...days.map((d) => d.people))
  const maxTotal = Math.max(1, series.total_people)
  const gap = slot > 3 ? Math.min(2, slot * 0.2) : 0
  const yTotal = (v) => H - (v / maxTotal) * (H - 2) - 1
  const line = n === 1
    ? `0,${yTotal(days[0].total_people)} ${W},${yTotal(days[0].total_people)}`
    : days.map((d, i) => `${(i + 0.5) * slot},${yTotal(d.total_people)}`).join(' ')
  const booked = days.filter((d) => d.bookings > 0)
  const eventOnChart = series.event_day && series.event_day === series.last_day

  return (
    <section aria-label={title} className={shell}>
      <h2 className={heading}>{title}</h2>
      <p className="mt-2 text-sm">{summary}</p>
      <svg
        role="img"
        aria-label={summary}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="mt-3 block h-28 w-full"
      >
        <g className={barTone} fill="currentColor" opacity="0.45">
          {days.map((d, i) => {
            if (d.people === 0) return null
            const h = Math.max(1.5, (d.people / maxDay) * (H - 2))
            return <rect key={d.day} data-day={d.day} x={i * slot + gap / 2} y={H - h} width={Math.max(0.5, slot - gap)} height={h} />
          })}
        </g>
        <polyline className={lineTone} points={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={`mt-1 flex justify-between gap-3 text-xs tabular-nums ${muted}`}>
        <span>{shortDayLabel(days[0].day)}</span>
        {n > 1 && <span>{shortDayLabel(days[n - 1].day)}{eventOnChart ? ' (event day)' : ''}</span>}
      </div>
      <p className={`mt-2 text-xs ${muted}`}>
        Bars: people booked each day (most in a day: {maxDay}). Line: total so far ({series.total_people}).
      </p>
      {series.clipped && <p className={`mt-1 text-xs ${muted}`}>Showing the last {n} days. The totals count every booking.</p>}
      <table className="sr-only">
        <caption>Bookings by day</caption>
        <thead>
          <tr><th scope="col">Day</th><th scope="col">Bookings</th><th scope="col">People</th><th scope="col">Total people so far</th></tr>
        </thead>
        <tbody>
          {booked.map((d) => (
            <tr key={d.day}><th scope="row">{shortDayLabel(d.day)}</th><td>{d.bookings}</td><td>{d.people}</td><td>{d.total_people}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
