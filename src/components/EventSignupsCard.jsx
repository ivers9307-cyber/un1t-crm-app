// HOSTSTATS.1 — the Signups card: how many saw the page, how many booked,
// where they came from, and how the waitlist is going. "People booked" is
// heads (a booking for four is four), with the number of bookings under it;
// "Visitors who booked" is the share of visitors still on record who made a
// booking, a dash when it is not known (see event-stats.js). Pure render (server
// or client); `dark` for the host portal (its theme tokens, light or dark),
// the CRM's light classes for staff.
//
// EVENTFUNNEL.1 — under the figures, the funnel: of the visitors counted
// since step tracking began at this event, how many started the form,
// submitted it, opened checkout and paid, each with its share of those
// visitors. No `funnel` = not known for this event (see event-stats.js), and
// the block is left out. An event that took no payment has no checkout line
// and its last step reads "Booked".
//
// The figures are operator-facing (a host or a staff member), so plain
// literals are fine. `stats` null = the lib could not read: say so rather
// than show zeros that look like an answer.

import { HOST_EYEBROW } from '@/components/host/host-ui'

export default function EventSignupsCard({ stats, dark = false }) {
  const shell = dark
    ? 'rounded-xl border border-host-border bg-host-panel p-4 text-host-text'
    : 'rounded-xl border border-un1t-border bg-un1t-surface p-4 text-un1t-text green:rounded-[16px] green:border-0 sm:p-5'
  const heading = dark ? HOST_EYEBROW : 'text-base font-semibold text-un1t-text'
  const muted = dark ? 'text-host-hint' : 'text-un1t-subtle'
  const figure = dark ? 'text-2xl font-semibold text-host-text' : 'text-2xl font-bold text-un1t-text'

  if (!stats) {
    return (
      <section aria-label="Signups" className={`mt-6 ${shell}`}>
        <h2 className={heading}>Signups</h2>
        <p className={`mt-2 text-sm ${muted}`}>Signup stats unavailable right now.</p>
      </section>
    )
  }

  const conversion = stats.conversion_pct === null || stats.conversion_pct === undefined ? '—' : `${stats.conversion_pct}%`
  const wl = stats.waitlist || { waiting: 0, offered: 0, claimed: 0 }
  const showWaitlist = (wl.waiting || 0) + (wl.offered || 0) + (wl.claimed || 0) > 0
  const sources = Array.isArray(stats.by_source) ? stats.by_source : []
  const funnel = stats.funnel || null
  const funnelSteps = funnel
    ? [
        ['Visitors', funnel.visitors],
        ['Started the form', funnel.started],
        ['Submitted', funnel.submitted],
        ...(funnel.took_payment ? [['Opened checkout', funnel.checkout_opened]] : []),
        [funnel.took_payment ? 'Paid' : 'Booked', funnel.paid],
      ]
    : []
  const share = (n) => (funnel && funnel.visitors > 0 ? `${Math.round((n / funnel.visitors) * 100)}%` : '')

  return (
    <section aria-label="Signups" className={`mt-6 ${shell}`}>
      <h2 className={heading}>Signups</h2>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Figure label="Page views" value={stats.views} figure={figure} muted={muted} />
        <Figure label="Visitors" value={stats.unique_visitors} figure={figure} muted={muted} />
        <Figure label="People booked" value={stats.people} sub={`in ${stats.bookings} booking${stats.bookings === 1 ? '' : 's'}`} figure={figure} muted={muted} />
        <Figure label="Visitors who booked" value={conversion} figure={figure} muted={muted} />
      </dl>
      {funnelSteps.length > 0 && (
        <div className="mt-4">
          <h3 className={`text-xs ${muted}`}>From visit to booking</h3>
          <ol className={`mt-1.5 divide-y ${dark ? 'divide-host-border' : 'divide-un1t-border'} text-sm`}>
            {funnelSteps.map(([label, n], i) => (
              <li key={label} className="flex items-center justify-between gap-3 py-1.5">
                <span className="truncate">{label}</span>
                <span className={`shrink-0 tabular-nums text-xs ${muted}`}>
                  {n}{i > 0 && share(n) ? ` · ${share(n)}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {sources.length > 0 && (
        <div className="mt-4">
          <h3 className={`text-xs ${muted}`}>Where they came from</h3>
          <ul className={`mt-1.5 divide-y ${dark ? 'divide-host-border' : 'divide-un1t-border'} text-sm`}>
            {sources.map((s) => (
              <li key={s.source} className="flex items-center justify-between gap-3 py-1.5">
                <span className="truncate">{s.label || s.source}</span>
                <span className={`shrink-0 tabular-nums text-xs ${muted}`}>
                  {s.views} view{s.views === 1 ? '' : 's'} · {s.people} {s.people === 1 ? 'person' : 'people'} booked
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {showWaitlist && (
        <p className={`mt-4 text-sm ${muted}`}>
          Waitlist: {wl.waiting} waiting · {wl.offered} offered · {wl.claimed} booked from the list
        </p>
      )}
      {stats.capped && (
        <p className={`mt-2 text-xs ${muted}`}>Counts are capped: the event has more rows than this card reads.</p>
      )}
    </section>
  )
}

function Figure({ label, value, sub = null, figure, muted }) {
  return (
    <div>
      <dt className={`text-xs ${muted}`}>{label}</dt>
      <dd className={`mt-0.5 tabular-nums ${figure}`}>{value}</dd>
      {sub && <dd className={`text-xs ${muted}`}>{sub}</dd>}
    </div>
  )
}
