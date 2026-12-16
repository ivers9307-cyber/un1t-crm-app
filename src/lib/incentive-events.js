// INCPLAN.2 — event margins for the staff incentive plans' events KPI. Reads only.
//
// A counted event is a UN1T event: no outside host, published. Its sales are what the studio kept
// from ticket buyers: gross collected less refunds and money a Stripe dispute took off, which is
// what aggregateHostRevenue already works out per event. The cost of an event is typed in by a
// person (the caller passes it in a map); an event with no cost entered is unknown, never a zero,
// so its studio gets a null level.
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { aggregateHostRevenue } from '@/lib/host-revenue'
import { DEDUCTING_DISPUTE_STATUSES } from '@/lib/stripe-disputes'
import { eventsLevel } from '../../shared/incentive-scoring.js'

/** A UN1T event: no outside host, and published. */
export function isCountedEvent(event) {
  return !!event && (event.host_id === null || event.host_id === undefined) && event.status === 'published'
}

/**
 * The studio's counted events whose race_date falls in the quarter, each with its sales in euro.
 * `from` and `to` are studio days ('YYYY-MM-DD'), both included.
 */
export async function quarterEvents(db, locationId, { from, to }) {
  const events = await selectAll((a, b) => db
    .from('race_events')
    .select('id, name, race_date, host_id, status')
    .eq('location_id', locationId)
    .is('host_id', null)
    .eq('status', 'published')
    .gte('race_date', from)
    .lte('race_date', to)
    .order('id', { ascending: true })
    .range(a, b))
  const counted = events.filter(isCountedEvent)
  if (counted.length === 0) return []
  const ids = counted.map((e) => e.id)

  const payments = await selectAllByKeys(ids, (keys, a, b) => db
    .from('race_payments')
    .select('id, race_event_id, amount_cents, application_fee_cents, net_to_host_cents, refunded_amount_cents, status, currency')
    .in('race_event_id', keys)
    .in('status', ['completed', 'refunded'])
    .order('id', { ascending: true })
    .range(a, b))

  const disputes = payments.length === 0 ? [] : await selectAllByKeys(payments.map((p) => p.id), (keys, a, b) => db
    .from('stripe_disputes')
    .select('source_id, amount_cents, status')
    .eq('source_type', 'race_registration')
    .in('status', [...DEDUCTING_DISPUTE_STATUSES])
    .in('source_id', keys)
    .order('id', { ascending: true })
    .range(a, b))

  const perEvent = new Map(aggregateHostRevenue(payments, counted, disputes).perEvent.map((r) => [r.event_id, r]))
  return counted.map((e) => {
    const row = perEvent.get(e.id)
    const cents = row ? row.gross_cents - row.refunded_cents - row.disputed_cents : 0
    return { id: e.id, name: e.name, race_date: e.race_date, sales: cents / 100 }
  })
}

const withCosts = (events, costByEvent) => events.map((e) => ({
  sales: e.sales,
  cost: costByEvent.has(e.id) ? costByEvent.get(e.id) : null,
}))

/**
 * The value kpiEarned takes for the events KPI. per_studio_half: a key per studio that had events;
 * combined: one level over all events, or undefined when there were none.
 */
export function eventMarginValues(kpi, eventsByLocation, costByEvent, scope) {
  if (scope === 'combined') {
    const all = Object.values(eventsByLocation || {}).flat()
    return all.length === 0 ? undefined : eventsLevel(kpi, withCosts(all, costByEvent))
  }
  const out = {}
  for (const [loc, list] of Object.entries(eventsByLocation || {})) {
    if (!list || list.length === 0) continue
    out[loc] = eventsLevel(kpi, withCosts(list, costByEvent))
  }
  return out
}
