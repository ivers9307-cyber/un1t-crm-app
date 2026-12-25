// EVENTREPORTS.1 — the event report cards, for the staff screen and the host
// portal. Presentational only (no directive, no data fetching): it draws what
// buildEventReports returned. Every figure is a count or money; no name, email
// or contact id is ever handed in.
//
// The two screens have different colour tokens (un1t-* for staff, host-* for
// the host portal's two themes), so the classes come in as `kit` and this file
// names no colour itself.
//
// A report that is null could not be read: its card says so rather than
// showing a smaller number. A report that is ABSENT is one this person may
// not see, and its card is not drawn at all: `abandoned` and `by_source` (the
// money) for staff without an admin role at the studio, `members` for every
// host and for staff without Contacts.

import { formatRecordDay } from '@/lib/record-time'
import { formatHostMoney } from '@/lib/host-portal'

const UNAVAILABLE = 'Unavailable right now.'
// A race_date is a calendar day: it has no zone to move it.
const day = (d) => formatRecordDay(d, null) || 'No date'
const pctText = (p) => (p === null || p === undefined ? null : `${p}%`)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const BASIS = { series: 'same series', host: 'same host, same type', studio: 'same studio, same type' }

function Panel({ kit, title, hint, children }) {
  return (
    <section className={kit.panel}>
      <h3 className={kit.title}>{title}</h3>
      <div className="mt-3">{children}</div>
      {hint ? <p className={`${kit.hint} mt-3`}>{hint}</p> : null}
    </section>
  )
}

function Tiles({ kit, tiles }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {tiles.map((t) => (
        <div key={t.label} className={kit.tile}>
          <p className={kit.meta}>{t.label}</p>
          <p className={kit.figure}>{t.value}</p>
        </div>
      ))}
    </div>
  )
}

function DataTable({ kit, columns, rows, footer = null }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            {columns.map((c) => <th key={c.key} scope="col" className={`${kit.th} ${c.right ? 'text-right' : 'text-left'}`}>{c.header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={kit.tr}>
              {columns.map((c) => <td key={c.key} className={`${kit.td} ${c.right ? 'text-right tabular-nums' : ''}`}>{r[c.key]}</td>)}
            </tr>
          ))}
          {footer ? (
            <tr className={kit.tr}>
              {columns.map((c) => <td key={c.key} className={`${kit.td} font-semibold ${c.right ? 'text-right tabular-nums' : ''}`}>{footer[c.key]}</td>)}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  )
}

function Abandoned({ kit, report }) {
  const hint = 'Checkouts that were started and then abandoned or failed. A buyer who tried again and paid is not counted, and neither is a checkout that is still open. Ticket price only: the booking fee is not included.'
  if (!report) return <Panel kit={kit} title="Abandoned checkouts"><p className={kit.hint}>{UNAVAILABLE}</p></Panel>
  if (report.rows.length === 0) return <Panel kit={kit} title="Abandoned checkouts" hint={hint}><p className={kit.hint}>No abandoned checkouts.</p></Panel>
  const t = report.total
  return (
    <Panel kit={kit} title="Abandoned checkouts" hint={hint}>
      <p className={kit.figure}>{t.value_cents === null ? plural(t.count, 'checkout', 'checkouts') : formatHostMoney(t.value_cents, t.currency)}</p>
      <p className={`${kit.meta} mb-3`}>
        {t.value_cents === null ? 'These events use more than one currency, so the value is not added up.' : `${plural(t.count, 'checkout', 'checkouts')} never paid`}
      </p>
      <DataTable
        kit={kit}
        columns={[{ key: 'name', header: 'Event' }, { key: 'date', header: 'Date' }, { key: 'count', header: 'Checkouts', right: true }, { key: 'value', header: 'Value', right: true }]}
        rows={report.rows.map((r) => ({ key: r.event_id, name: r.name, date: day(r.race_date), count: r.count, value: formatHostMoney(r.value_cents, r.currency) }))}
      />
    </Panel>
  )
}

function BySource({ kit, report }) {
  const hint = 'Revenue is ticket sales less refunds. The booking fee is not included, and card disputes and payment processing fees are not taken off. Unknown is bookings with no recorded source: ones staff added, and ones from before sources were recorded.'
  if (!report) return <Panel kit={kit} title="Revenue by source"><p className={kit.hint}>{UNAVAILABLE}</p></Panel>
  if (report.rows.length === 0) return <Panel kit={kit} title="Revenue by source" hint={hint}><p className={kit.hint}>No bookings yet.</p></Panel>
  const money = (cents) => (cents === null ? '—' : formatHostMoney(cents, report.currency))
  return (
    <Panel kit={kit} title="Revenue by source" hint={report.currency ? hint : `${hint} These events use more than one currency, so revenue is not added up.`}>
      <DataTable
        kit={kit}
        columns={[{ key: 'label', header: 'Source' }, { key: 'bookings', header: 'Bookings', right: true }, { key: 'people', header: 'People', right: true }, { key: 'revenue', header: 'Revenue', right: true }]}
        rows={report.rows.map((r) => ({ key: r.source, label: r.label, bookings: r.bookings, people: r.people, revenue: money(r.revenue_cents) }))}
        footer={{ label: 'Total', bookings: report.total.bookings, people: report.total.people, revenue: money(report.total.revenue_cents) }}
      />
    </Panel>
  )
}

const soldText = (f) => (f.capacity
  ? `${f.sold} of ${f.capacity} ${f.unit} · ${pctText(f.pct)}`
  : `${f.sold} ${f.unit} · no capacity set`)

function previousText(p) {
  if (!p) return 'No earlier event to compare'
  const head = `${p.name} (${day(p.race_date)}, ${BASIS[p.basis]}): `
  if (!p.capacity) return `${head}${p.sold} ${p.unit}, no capacity set`
  const then = p.days_out !== null && p.pct_same_point !== null
    ? ` · ${pctText(p.pct_same_point)} at ${plural(p.days_out, 'day', 'days')} before`
    : ''
  return `${head}${pctText(p.pct)}${then}`
}

function SellThrough({ kit, report }) {
  const hint = 'Places sold out of capacity, in the unit the event caps on. Each event is compared with the latest earlier event in its series, or else the latest earlier event of the same type from the same host or studio. "At N days before" counts the earlier event\'s bookings that still stand today.'
  if (!report) return <Panel kit={kit} title="Sell-through against the last event"><p className={kit.hint}>{UNAVAILABLE}</p></Panel>
  if (report.rows.length === 0) return <Panel kit={kit} title="Sell-through against the last event" hint={hint}><p className={kit.hint}>No events in this period.</p></Panel>
  return (
    <Panel kit={kit} title="Sell-through against the last event" hint={hint}>
      <DataTable
        kit={kit}
        columns={[{ key: 'name', header: 'Event' }, { key: 'date', header: 'Date' }, { key: 'sold', header: 'Sold' }, { key: 'previous', header: 'Last event' }]}
        rows={report.rows.map((r) => ({ key: r.event_id, name: r.name, date: day(r.race_date), sold: soldText(r), previous: previousText(r.previous) }))}
      />
    </Panel>
  )
}

function NoShow({ kit, report }) {
  const hint = 'Past events only. People booked who were not checked in. An event with no check-in recorded is not counted, because check-in was not used there.'
  if (!report) return <Panel kit={kit} title="No-show rate"><p className={kit.hint}>{UNAVAILABLE}</p></Panel>
  if (report.rows.length === 0) return <Panel kit={kit} title="No-show rate" hint={hint}><p className={kit.hint}>No past events with bookings in this period.</p></Panel>
  const t = report.total
  return (
    <Panel kit={kit} title="No-show rate" hint={hint}>
      <p className={kit.figure}>{t ? pctText(t.no_show_pct) : 'Check-in not used'}</p>
      <p className={`${kit.meta} mb-3`}>
        {t ? `${t.checked_in} of ${plural(t.booked, 'person', 'people')} checked in across ${plural(t.events, 'event', 'events')}` : 'No event in this period recorded a check-in.'}
      </p>
      <DataTable
        kit={kit}
        columns={[{ key: 'name', header: 'Event' }, { key: 'date', header: 'Date' }, { key: 'booked', header: 'Booked', right: true }, { key: 'checked', header: 'Checked in', right: true }, { key: 'rate', header: 'No-show', right: true }]}
        rows={report.rows.map((r) => ({
          key: r.event_id, name: r.name, date: day(r.race_date), booked: r.booked,
          checked: r.used ? r.checked_in : '—', rate: r.used ? pctText(r.no_show_pct) : 'Check-in not used',
        }))}
      />
    </Panel>
  )
}

function Repeat({ kit, report, scope }) {
  const where = scope === 'host' ? 'across your events' : 'across the organisation\'s events'
  const hint = `Of the people booked on this period's events, how many have booked two, three or five or more different events ever, ${where}. People are matched by the email they booked with, so several places booked with one email count as one person.`
  if (!report) return <Panel kit={kit} title="Repeat attendees"><p className={kit.hint}>{UNAVAILABLE}</p></Panel>
  if (report.people === 0) return <Panel kit={kit} title="Repeat attendees" hint={hint}><p className={kit.hint}>No bookings in this period.</p></Panel>
  return (
    <Panel
      kit={kit}
      title="Repeat attendees"
      hint={report.unidentified > 0 ? `${hint} ${plural(report.unidentified, 'place was', 'places were')} booked with no email, so could not be matched.` : hint}
    >
      <Tiles kit={kit} tiles={[
        { label: 'People booked', value: report.people },
        { label: '2 or more events', value: report.two_plus },
        { label: '3 or more events', value: report.three_plus },
        { label: '5 or more events', value: report.five_plus },
      ]} />
    </Panel>
  )
}

function Members({ kit, report }) {
  const hint = 'New through an event means the person\'s record here was created by an event booking: made within 10 minutes of the booking they first appear on. Someone already known here when they booked is not counted, and neither is someone added to a team after it booked. Counted for the people booked on this period\'s events. A member today is someone with a current membership at any studio in the organisation, by the same rule the audience filter uses. A class pack or a trial is not a membership.'
  if (!report) return <Panel kit={kit} title="Event to member"><p className={kit.hint}>{UNAVAILABLE}</p></Panel>
  if (!report.known) {
    return <Panel kit={kit} title="Event to member" hint={hint}><p className={kit.hint}>Membership could not be read, so this is unknown right now.</p></Panel>
  }
  return (
    <Panel kit={kit} title="Event to member" hint={hint}>
      <Tiles kit={kit} tiles={[
        { label: 'People booked', value: report.people },
        { label: 'New through an event', value: report.brought_in },
        { label: 'Members today', value: report.members_now },
        { label: 'Became members', value: pctText(report.pct) || '—' },
      ]} />
    </Panel>
  )
}

/**
 * @param {object} props
 * @param {object} props.reports  a buildEventReports result
 * @param {object} props.kit      class strings: panel, title, hint, meta, figure, tile, th, tr, td
 * @param {'staff'|'host'} props.scope
 */
export default function EventReportsView({ reports, kit, scope }) {
  return (
    <div className="space-y-5">
      {'abandoned' in reports ? <Abandoned kit={kit} report={reports.abandoned} /> : null}
      {'by_source' in reports ? <BySource kit={kit} report={reports.by_source} /> : null}
      <SellThrough kit={kit} report={reports.sell_through} />
      <NoShow kit={kit} report={reports.no_show} />
      <Repeat kit={kit} report={reports.repeat} scope={scope} />
      {scope === 'staff' && 'members' in reports ? <Members kit={kit} report={reports.members} /> : null}
    </div>
  )
}
