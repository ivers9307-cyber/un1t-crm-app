// EVENTREPORTS.1 — the report cards: what each says when it has figures, when
// it has none, and when its read failed.
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import EventReportsView from './EventReportsView.jsx'

const KIT = { panel: 'panel', title: 'title', hint: 'hint', meta: 'meta', figure: 'figure', tile: 'tile', th: 'th', tr: 'tr', td: 'td' }
const text = (reports, scope = 'staff') => renderToStaticMarkup(<EventReportsView reports={reports} kit={KIT} scope={scope} />)
  .replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')

const full = {
  abandoned: { rows: [{ event_id: 'e1', name: 'Autumn Run', race_date: '2026-10-01', currency: 'EUR', count: 2, value_cents: 6500 }], total: { count: 2, value_cents: 6500, currency: 'EUR' } },
  by_source: {
    currency: 'EUR',
    rows: [{ source: 'instagram', label: 'Instagram', bookings: 2, people: 3, revenue_cents: 13000 }, { source: 'unknown', label: 'Unknown', bookings: 1, people: 1, revenue_cents: 3700 }],
    total: { bookings: 3, people: 4, revenue_cents: 16700 },
  },
  sell_through: { rows: [
    { event_id: 'e1', name: 'Autumn Run', race_date: '2026-10-24', unit: 'people', sold: 30, capacity: 40, pct: 75,
      previous: { event_id: 'e0', name: 'Summer Run', race_date: '2026-06-20', basis: 'series', unit: 'people', sold: 32, capacity: 40, pct: 80, days_out: 14, sold_same_point: 24, pct_same_point: 60 } },
    { event_id: 'e2', name: 'Open Day', race_date: '2026-10-02', unit: 'entries', sold: 5, capacity: null, pct: null, previous: null },
  ] },
  no_show: {
    rows: [
      { event_id: 'e1', name: 'Autumn Run', race_date: '2026-10-01', booked: 10, used: true, checked_in: 8, no_show_pct: 20 },
      { event_id: 'e2', name: 'Open Day', race_date: '2026-10-02', booked: 5, used: false, checked_in: null, no_show_pct: null },
    ],
    total: { events: 1, booked: 10, checked_in: 8, no_show_pct: 20 },
  },
  repeat: { people: 40, two_plus: 12, three_plus: 5, five_plus: 1, unidentified: 2 },
  members: { known: true, people: 38, brought_in: 20, members_now: 4, pct: 20, no_contact: 2 },
}

describe('EventReportsView', () => {
  it('draws the six reports for staff', () => {
    const t = text(full)
    expect(t).toContain('Abandoned checkouts €65.00 2 checkouts never paid')
    expect(t).toContain('Autumn Run 1 Oct 2026 2 €65.00')
    expect(t).toContain('Instagram 2 3 €130.00')
    expect(t).toContain('Total 3 4 €167.00')
    expect(t).toContain('The booking fee is not included')
    expect(t).toContain('ones staff added, and ones from before sources were recorded')
    expect(t).toContain('30 of 40 people · 75%')
    expect(t).toContain('Summer Run (20 Jun 2026, same series): 80% · 60% at 14 days before')
    expect(t).toContain('5 entries · no capacity set')
    expect(t).toContain('No earlier event to compare')
    expect(t).toContain('8 of 10 people checked in across 1 event')
    expect(t).toContain('Check-in not used')
    expect(t).toContain("across the organisation's events")
    expect(t).toContain('2 places were booked with no email')
    expect(t).toContain('Event to member')
    expect(t).toContain('Became members 20%')
  })

  it('never draws event-to-member for a host, whatever it is handed', () => {
    const t = text(full, 'host')
    expect(t).not.toContain('Event to member')
    expect(t).not.toContain('Members today')
    expect(t).toContain('across your events')
  })

  it('draws no money card for someone who was handed no money report', () => {
    const { abandoned: _a, by_source: _b, ...rest } = full
    const t = text(rest)
    expect(t).not.toContain('Abandoned checkouts')
    expect(t).not.toContain('Revenue')
    expect(t).not.toContain('€')
    expect(t).not.toContain('Unavailable')
    expect(t).toContain('Sell-through against the last event')
    expect(t).toContain('No-show rate')
    expect(t).toContain('Repeat attendees')
  })

  it('states the event-to-member and shared-email rules plainly', () => {
    const t = text(full)
    expect(t).toContain('made within 10 minutes of the booking they first appear on')
    expect(t).toContain('neither is someone added to a team after it booked')
    expect(t).toContain('several places booked with one email count as one person')
  })

  it('leaves event-to-member out for staff without Contacts', () => {
    const { members: _members, ...rest } = full
    expect(text(rest)).not.toContain('Event to member')
  })

  it('says unavailable for a report whose read failed, and unknown for membership', () => {
    const t = text({ abandoned: null, by_source: null, sell_through: null, no_show: null, repeat: null, members: { known: false } })
    expect(t.match(/Unavailable right now\./g)).toHaveLength(5)
    expect(t).toContain('Membership could not be read, so this is unknown right now.')
    expect(text({ ...full, members: null })).toContain('Event to member Unavailable right now.')
  })

  it('says so when there is nothing to show, and never a 100% no-show', () => {
    const t = text({
      abandoned: { rows: [], total: { count: 0, value_cents: 0, currency: 'EUR' } },
      by_source: { rows: [], currency: 'EUR', total: { bookings: 0, people: 0, revenue_cents: 0 } },
      sell_through: { rows: [] },
      no_show: { rows: [{ event_id: 'e2', name: 'Open Day', race_date: '2026-10-02', booked: 5, used: false, checked_in: null, no_show_pct: null }], total: null },
      repeat: { people: 0, two_plus: 0, three_plus: 0, five_plus: 0, unidentified: 0 },
    })
    expect(t).toContain('No abandoned checkouts.')
    expect(t).toContain('No bookings yet.')
    expect(t).toContain('No events in this period.')
    expect(t).toContain('No event in this period recorded a check-in.')
    expect(t).not.toContain('100%')
  })

  it('does not add up two currencies', () => {
    const t = text({
      ...full,
      abandoned: { rows: full.abandoned.rows, total: { count: 2, value_cents: null, currency: null } },
      by_source: { ...full.by_source, currency: null, rows: full.by_source.rows.map((r) => ({ ...r, revenue_cents: null })), total: { bookings: 3, people: 4, revenue_cents: null } },
    })
    expect(t).toContain('more than one currency, so the value is not added up')
    expect(t).toContain('Instagram 2 3 —')
  })
})
