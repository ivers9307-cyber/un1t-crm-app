// HIREFEE.1 — shared fixtures for the /api/host/billing route tests: two
// hosts, each with an event and a fee, in a schema-checked fake database.
// Fictional ids and names only.

import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { PLATFORM_TZ } from '@/lib/location-time'

export const ORG = '00000000-0000-4000-8000-00000000000a'
export const VENUE = '00000000-0000-4000-8000-0000000000b1'
export const HOST = '00000000-0000-4000-8000-0000000000c1'
export const HOST2 = '00000000-0000-4000-8000-0000000000c2'
export const EV = '00000000-0000-4000-8000-0000000000d1'
export const EV_OLD = '00000000-0000-4000-8000-0000000000d2'
export const EV2 = '00000000-0000-4000-8000-0000000000d3'
export const FEE = '00000000-0000-4000-8000-0000000000e1'
export const FEE_OLD = '00000000-0000-4000-8000-0000000000e2'
export const FEE2 = '00000000-0000-4000-8000-0000000000e3'

export const hostRow = (over = {}) => ({
  id: HOST, organization_id: ORG, name: 'A host', email: 'host@example.test', venue_hire_fee_cents: 15000,
  stripe_customer_id: 'cus_1', hire_payment_method_id: 'pm_1', hire_card_brand: 'visa', hire_card_last4: '4242',
  hire_card_exp_month: 12, hire_card_exp_year: 2030, hire_consent_at: '2026-11-01T10:00:00.000Z',
  hire_consent_version: '2026-12-v1', hire_consent_by: '00000000-0000-4000-8000-0000000000f1',
  ...over,
})
export const eventRow = (over = {}) => ({
  id: EV, name: 'Winter Throwdown', race_date: '2026-12-12', active: true, status: 'published',
  host_id: HOST, venue_location_id: VENUE, held_offsite: false, venue_hire_fee_cents: null,
  ...over,
})
export const feeRow = (over = {}) => ({
  id: FEE, race_event_id: EV, host_id: HOST, organization_id: ORG, venue_location_id: VENUE,
  amount_cents: 15000, currency: 'EUR', status: 'outstanding', charge_due_at: '2026-12-10T09:00:00.000Z', attempts: 4,
  next_attempt_at: null, charge_started_at: null, charged_at: null, payment_method_id: 'pm_1',
  stripe_payment_intent_id: 'pi_declined', paid_via: null, failure_code: 'card_declined', failure_message: 'declined',
  updated_at: '2026-12-10T12:00:00.000Z',
  ...over,
})

/** Host 1 with one outstanding fee; host 2 with its own outstanding fee. */
export function makeBillingDb({ hosts, events, fees, errors } = {}) {
  return createFakeDb({
    tables: {
      locations: [{ id: VENUE, organization_id: ORG, timezone: PLATFORM_TZ }],
      event_hosts: hosts ?? [hostRow(), hostRow({ id: HOST2, name: 'Another host', email: 'other@example.test', stripe_customer_id: 'cus_2' })],
      race_events: events ?? [eventRow(), eventRow({ id: EV2, name: 'Other Event', host_id: HOST2 })],
      host_hire_fees: fees ?? [feeRow(), feeRow({ id: FEE2, race_event_id: EV2, host_id: HOST2 })],
    },
    errors,
  })
}

export const hostSession = (over = {}) => ({ host: { id: HOST, name: 'A host' }, authUserId: '00000000-0000-4000-8000-0000000000f9', email: 'host@example.test', ...over })
export const viewAsSession = () => hostSession({ impersonatedBy: { id: '00000000-0000-4000-8000-0000000000aa' } })

export const jsonPost = (url, body) => new Request(`http://localhost${url}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
})
export const params = (id) => ({ params: Promise.resolve({ id }) })
export const feeOf = (db, id = FEE) => db.tables.host_hire_fees.find((f) => f.id === id)
