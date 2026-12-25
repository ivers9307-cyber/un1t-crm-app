// PUBLISHCHECK.1 — one test per blocker and per exemption.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  publishChecks, publishBlockers, publishBlockedBody, eventTakesMoney, hostStripeReady,
  readHostForPublish, runPublishChecks, loadHostPublishBlockers, saveMakesChargeable, TIME_BLOCKERS, PUBLISH_BLOCKER as C, PUBLISH_CHECK_COLS,
} from './event-publish-checks'

// Noon UTC on 1 June 2026: 13:00 in Dublin (summer time).
const NOW = Date.parse('2026-06-01T12:00:00Z')
const ZONE = 'Europe/Dublin'
const H1 = 'b0000000-0000-4000-8000-0000000000b1'

const event = (over = {}) => ({
  kind: 'workshop', host_id: null, race_date: '2026-06-20',
  registration_opens_at: null, registration_closes_at: null,
  allowed_team_sizes: [1, 2], non_member_fee_cents: 2500,
  member_pricing_enabled: false, member_fee_cents: null, pricing_tiers: null,
  charity_enabled: false, charity: null,
  waves: [{ start_time: '10:00:00' }],
  ...over,
})
const stripeHost = (over = {}) => ({ id: H1, payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_test', charges_enabled: true, ...over })
const codes = (e, opts = {}) => publishBlockers(e, { now: NOW, zone: ZONE, ...opts }).map((b) => b.code)

describe('publishBlockers: an event that can take a booking', () => {
  it('a studio\'s own paid event with a date to come has no blockers', () => {
    expect(codes(event())).toEqual([])
  })
  it('every blocker is a code, a message and where to fix it', () => {
    const [b] = publishBlockers(event({ race_date: null }), { now: NOW, zone: ZONE })
    expect(b).toEqual({ code: C.NO_DATE, message: 'Set the date of the event.', fix: 'event' })
  })
  it('a blocked answer is in the house shape', () => {
    const issues = publishBlockers(event({ race_date: null }), { now: NOW, zone: ZONE })
    expect(publishBlockedBody(issues)).toEqual({ success: false, error: 'This event cannot go on sale yet: Set the date of the event.', code: 'publish_blocked', issues })
    // The error itself carries every reason, for a client that shows nothing else.
    const two = publishBlockers(event({ race_date: null, waves: [] }), { now: NOW, zone: ZONE })
    expect(publishBlockedBody(two).error).toBe('This event cannot go on sale yet: Set the date of the event. Add at least one session with a start time.')
  })
})

describe('publishBlockers: the date and the sessions', () => {
  it('no date', () => {
    expect(codes(event({ race_date: null }))).toEqual([C.NO_DATE])
  })
  it('no session with a start time', () => {
    expect(codes(event({ waves: [] }))).toEqual([C.NO_SESSIONS])
    expect(codes(event({ waves: [{ start_time: null }] }))).toEqual([C.NO_SESSIONS])
  })
  it('reads sessions under either name, and the event\'s own start time when it has no sessions', () => {
    expect(codes(event({ waves: undefined, race_waves: [{ start_time: '10:00' }] }))).toEqual([])
    expect(codes(event({ waves: [], start_time: '10:00:00' }))).toEqual([])
  })
  it('no group size to book', () => {
    expect(codes(event({ allowed_team_sizes: [] }))).toEqual([C.NO_GROUP_SIZE])
    // Not read (a create that leaves the default to the database) is not "none".
    expect(codes(event({ allowed_team_sizes: undefined }))).toEqual([])
  })
  it('a lead-gen form has no date and no session by design', () => {
    expect(codes(event({ kind: 'lead_gen', race_date: null, waves: [], allowed_team_sizes: [] }))).toEqual([])
  })
  it('a date in the past', () => {
    expect(codes(event({ race_date: '2026-05-31' }))).toEqual([C.DATE_PASSED])
  })
  it('"past" is the STUDIO\'s day, not UTC\'s', () => {
    // 22:30 UTC on 1 June: 23:30 the same day in Dublin, 10:30 on 2 June in Auckland.
    const late = Date.parse('2026-06-01T22:30:00Z')
    const e = event({ race_date: '2026-06-01', waves: [{ start_time: '23:59:00' }] })
    expect(codes(e, { now: late, zone: 'Pacific/Auckland' })).toEqual([C.DATE_PASSED])
    expect(codes(e, { now: late, zone: 'Europe/Dublin' })).toEqual([])
  })
  it('takes the zone from the row\'s own studio when none is passed', () => {
    const late = Date.parse('2026-06-01T22:30:00Z')
    const e = event({ race_date: '2026-06-01', waves: [{ start_time: '23:59:00' }] })
    expect(publishBlockers({ ...e, locations: { timezone: 'Pacific/Auckland' } }, { now: late }).map((b) => b.code)).toEqual([C.DATE_PASSED])
    expect(publishBlockers({ ...e, locations: { timezone: 'Europe/Dublin' } }, { now: late })).toEqual([])
  })
  it('today, after the last session has started', () => {
    // 13:00 in Dublin; the only session was at 10:00.
    expect(codes(event({ race_date: '2026-06-01' }))).toEqual([C.ALREADY_STARTED])
  })
  it('today, with a session still to start, is fine', () => {
    expect(codes(event({ race_date: '2026-06-01', waves: [{ start_time: '10:00:00' }, { start_time: '18:00:00' }] }))).toEqual([])
  })
})

describe('publishBlockers: the booking window (event-booking-window.js)', () => {
  it('a closing time that has already passed', () => {
    expect(codes(event({ registration_closes_at: '2026-05-30T09:00:00Z' }))).toEqual([C.BOOKING_CLOSED])
  })
  it('a past date AND a passed closing time are both named: fixing one is not enough', () => {
    expect(codes(event({ race_date: '2026-05-31', registration_closes_at: '2026-05-30T09:00:00Z' }))).toEqual([C.DATE_PASSED, C.BOOKING_CLOSED])
  })
  it('booking that opens after it closes', () => {
    expect(codes(event({ registration_opens_at: '2026-06-18T09:00:00Z', registration_closes_at: '2026-06-17T09:00:00Z' }))).toEqual([C.BOOKING_NEVER_OPENS])
    // No closing time: booking closes when the event starts (20 June, 10:00 Dublin).
    expect(codes(event({ registration_opens_at: '2026-06-21T09:00:00Z' }))).toEqual([C.BOOKING_NEVER_OPENS])
  })
  it('booking that has not opened yet is not a blocker', () => {
    expect(codes(event({ registration_opens_at: '2026-06-10T09:00:00Z' }))).toEqual([])
  })
})

// The time findings stop only a host's FIRST publish. `active` and `published`
// gate far more than signup, so an event that has been on sale can always
// come back, and staff are never stopped by the clock.
describe('publishChecks: the time findings', () => {
  const PAST = event({ race_date: '2026-05-31', registration_closes_at: '2026-05-30T09:00:00Z' })
  const STARTED = event({ race_date: '2026-06-01' })
  const split = (e, opts) => {
    const { blockers, warnings } = publishChecks(e, { now: NOW, zone: ZONE, ...opts })
    return { blockers: blockers.map((b) => b.code), warnings: warnings.map((w) => w.code) }
  }

  it('are exactly these three', () => {
    expect([...TIME_BLOCKERS].sort()).toEqual([C.ALREADY_STARTED, C.BOOKING_CLOSED, C.DATE_PASSED].sort())
  })
  it('block a host\'s first publish', () => {
    expect(split(PAST, { audience: 'host' })).toEqual({ blockers: [C.DATE_PASSED, C.BOOKING_CLOSED], warnings: [] })
    expect(split(STARTED, { audience: 'host' })).toEqual({ blockers: [C.ALREADY_STARTED], warnings: [] })
  })
  it('are warnings on a host\'s re-publish of an event that has been on sale', () => {
    expect(split(PAST, { audience: 'host', republish: true })).toEqual({ blockers: [], warnings: [C.DATE_PASSED, C.BOOKING_CLOSED] })
    expect(split(STARTED, { audience: 'host', republish: true })).toEqual({ blockers: [], warnings: [C.ALREADY_STARTED] })
  })
  it('are always warnings for staff', () => {
    expect(split(PAST, { audience: 'staff' })).toEqual({ blockers: [], warnings: [C.DATE_PASSED, C.BOOKING_CLOSED] })
    expect(split(STARTED, { audience: 'staff' })).toEqual({ blockers: [], warnings: [C.ALREADY_STARTED] })
  })
  it('everything else blocks whoever asks, re-publish or not', () => {
    const broken = event({ race_date: null, waves: [], allowed_team_sizes: [] })
    for (const opts of [{ audience: 'staff' }, { audience: 'host', republish: true }]) {
      expect(split(broken, opts)).toEqual({ blockers: [C.NO_DATE, C.NO_SESSIONS, C.NO_GROUP_SIZE], warnings: [] })
      expect(split(event({ registration_opens_at: '2026-06-21T09:00:00Z' }), opts).blockers).toEqual([C.BOOKING_NEVER_OPENS])
      expect(split(event({ host_id: H1 }), { ...opts, host: stripeHost({ charges_enabled: false }) }).blockers).toEqual([C.STRIPE_NOT_READY])
    }
  })
})

describe('publishChecks: the Stripe part alone (only: "stripe")', () => {
  it('names no date, session or window finding, as a blocker or a warning', () => {
    const e = event({ host_id: H1, race_date: '2026-05-31', waves: [], allowed_team_sizes: [] })
    expect(publishChecks(e, { now: NOW, zone: ZONE, host: stripeHost(), only: 'stripe' })).toEqual({ blockers: [], warnings: [] })
    expect(codes(e, { host: stripeHost({ charges_enabled: false }), only: 'stripe' })).toEqual([C.STRIPE_NOT_READY])
  })
})

describe('saveMakesChargeable', () => {
  const live = (over = {}) => event({ status: 'published', active: true, host_id: H1, ...over })
  it('a free event on sale given a price', () => {
    expect(saveMakesChargeable(live({ non_member_fee_cents: 0 }), live())).toBe(true)
    expect(saveMakesChargeable(live({ non_member_fee_cents: 0 }), live({ non_member_fee_cents: 0, pricing_tiers: [{ id: 'a', name: 'Early', price_cents: 900 }] }))).toBe(true)
  })
  it('a paid event on sale given another host', () => {
    expect(saveMakesChargeable(live({ host_id: null }), live())).toBe(true)
    expect(saveMakesChargeable(live(), live({ host_id: 'b0000000-0000-4000-8000-0000000000b2' }))).toBe(true)
  })
  it('NOT a paid event left paid with the same host, whatever else changed', () => {
    expect(saveMakesChargeable(live(), live({ non_member_fee_cents: 9900, race_date: '2026-07-01' }))).toBe(false)
  })
  it('NOT an event made free, nor one that is not on sale before and after', () => {
    expect(saveMakesChargeable(live(), live({ non_member_fee_cents: 0 }))).toBe(false)
    expect(saveMakesChargeable(live({ non_member_fee_cents: 0, status: 'draft' }), live({ status: 'draft' }))).toBe(false)
    expect(saveMakesChargeable(live({ non_member_fee_cents: 0, active: false }), live({ active: false }))).toBe(false)
    expect(saveMakesChargeable(live({ non_member_fee_cents: 0 }), live({ active: false }))).toBe(false)
  })
})

describe('publishBlockers: Stripe', () => {
  const hosted = (over = {}) => event({ host_id: H1, ...over })

  it('a paid hosted event whose host has no Stripe account', () => {
    const [b] = publishBlockers(hosted(), { now: NOW, zone: ZONE, host: stripeHost({ stripe_connected_account_id: null, charges_enabled: false }) })
    expect(b).toMatchObject({ code: C.STRIPE_NOT_CONNECTED, fix: 'payments' })
  })
  it('a paid hosted event whose host\'s account cannot take charges yet', () => {
    expect(codes(hosted(), { host: stripeHost({ charges_enabled: false }) })).toEqual([C.STRIPE_NOT_READY])
  })
  it('charges enabled with no account id on the row is not ready either (checkout needs the id)', () => {
    expect(codes(hosted(), { host: stripeHost({ stripe_connected_account_id: null }) })).toEqual([C.STRIPE_NOT_CONNECTED])
  })
  it('a host that can take charges has no blocker', () => {
    expect(codes(hosted(), { host: stripeHost() })).toEqual([])
  })
  it('EXEMPT: a free hosted event needs no Stripe', () => {
    const notReady = stripeHost({ stripe_connected_account_id: null, charges_enabled: false })
    expect(codes(hosted({ non_member_fee_cents: 0 }), { host: notReady })).toEqual([])
    expect(codes(hosted({ non_member_fee_cents: null }), { host: notReady })).toEqual([])
  })
  it('EXEMPT: a studio\'s own event (no host, Revolut) needs no Stripe, whatever is passed', () => {
    expect(codes(event(), { host: null })).toEqual([])
    expect(codes(event(), { stripeReady: false })).toEqual([])
    expect(codes(event(), { stripeReady: null })).toEqual([])
  })
  it('EXEMPT: a host on the Revolut rail needs no Stripe', () => {
    expect(codes(hosted(), { host: { id: H1, payment_provider: 'revolut', stripe_connected_account_id: null, charges_enabled: false } })).toEqual([])
  })
  it('the host and staff are told in their own words', () => {
    const host = stripeHost({ charges_enabled: false })
    const forHost = publishBlockers(hosted(), { now: NOW, zone: ZONE, host, audience: 'host' })[0].message
    const forStaff = publishBlockers(hosted(), { now: NOW, zone: ZONE, host, audience: 'staff' })[0].message
    expect(forHost).toMatch(/^Your Stripe account/)
    expect(forStaff).toMatch(/^The host's Stripe account/)
  })
  it('could not check: blocks a host, with a "try again"', () => {
    const { blockers, warnings } = publishChecks(hosted(), { now: NOW, zone: ZONE, host: null, audience: 'host' })
    expect(blockers).toEqual([expect.objectContaining({ code: C.STRIPE_UNCHECKED, message: expect.stringMatching(/Try again/) })])
    expect(warnings).toEqual([])
  })
  it('could not check: never blocks staff, who get a warning', () => {
    const { blockers, warnings } = publishChecks(hosted(), { now: NOW, zone: ZONE, host: null, audience: 'staff' })
    expect(blockers).toEqual([])
    expect(warnings).toEqual([expect.objectContaining({ code: C.STRIPE_UNCHECKED })])
  })
  it('a KNOWN "not ready" blocks staff too', () => {
    expect(codes(hosted(), { host: stripeHost({ charges_enabled: false }), audience: 'staff' })).toEqual([C.STRIPE_NOT_READY])
  })
  it('an explicit stripeReady overrides the host row', () => {
    expect(codes(hosted(), { host: stripeHost(), stripeReady: false })).toEqual([C.STRIPE_NOT_READY])
    expect(codes(hosted(), { host: stripeHost({ charges_enabled: false }), stripeReady: true })).toEqual([])
  })
})

describe('eventTakesMoney', () => {
  it('a price, a member price that is switched on, a tier, or a choose-your-amount day', () => {
    expect(eventTakesMoney(event())).toBe(true)
    expect(eventTakesMoney(event({ non_member_fee_cents: 0 }))).toBe(false)
    expect(eventTakesMoney(event({ non_member_fee_cents: null }))).toBe(false)
    expect(eventTakesMoney(event({ non_member_fee_cents: 0, member_pricing_enabled: true, member_fee_cents: 500 }))).toBe(true)
    expect(eventTakesMoney(event({ non_member_fee_cents: 0, member_pricing_enabled: false, member_fee_cents: 500 }))).toBe(false)
    expect(eventTakesMoney(event({ non_member_fee_cents: 0, pricing_tiers: [{ id: 'a', name: 'Early', price_cents: 1500 }] }))).toBe(true)
    expect(eventTakesMoney(event({ non_member_fee_cents: 0, pricing_tiers: [{ id: 'a', name: 'Free', price_cents: 0 }] }))).toBe(false)
    expect(eventTakesMoney(event({ non_member_fee_cents: 0, charity_enabled: true, charity: { entry_choose_amount: true } }))).toBe(true)
    // An optional donation on a free event does not make the booking paid.
    expect(eventTakesMoney(event({ non_member_fee_cents: 0, charity_enabled: true, charity: { name: 'A charity' } }))).toBe(false)
    expect(eventTakesMoney(null)).toBe(false)
  })
})

describe('hostStripeReady', () => {
  it('reads the two stored facts checkout reads', () => {
    expect(hostStripeReady(stripeHost())).toBe(true)
    expect(hostStripeReady(stripeHost({ charges_enabled: false }))).toBe(false)
    expect(hostStripeReady(stripeHost({ stripe_connected_account_id: null }))).toBe(false)
    expect(hostStripeReady({ payment_provider: 'revolut' })).toBe(true)
    expect(hostStripeReady(null)).toBeNull()
  })
})

describe('the readers', () => {
  const E1 = 'e0000000-0000-4000-8000-0000000000e1'
  const E2 = 'e0000000-0000-4000-8000-0000000000e2'
  const H2 = 'b0000000-0000-4000-8000-0000000000b2'
  const ORG = 'c0000000-0000-4000-8000-0000000000c1'
  const LOC = 'a0000000-0000-4000-8000-0000000000a1'
  const seed = (errors) => createFakeDb({
    tables: {
      locations: [{ id: LOC, name: 'Anchor', timezone: 'Europe/Dublin' }],
      event_hosts: [
        { id: H1, organization_id: ORG, name: 'One', payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false },
        { id: H2, organization_id: ORG, name: 'Two', payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_test', charges_enabled: true },
      ],
      race_events: [
        { id: E1, host_id: H1, location_id: LOC, kind: 'workshop', status: 'draft', active: true, name: 'A', slug: 'a', race_date: '2026-06-20', allowed_team_sizes: [1], non_member_fee_cents: 2500 },
        { id: E2, host_id: H2, location_id: LOC, kind: 'workshop', status: 'draft', active: true, name: 'B', slug: 'b', race_date: '2026-06-20', allowed_team_sizes: [1], non_member_fee_cents: 2500 },
      ],
      race_waves: [
        { id: 'f0000000-0000-4000-8000-0000000000f1', race_event_id: E1, start_time: '10:00:00' },
        { id: 'f0000000-0000-4000-8000-0000000000f2', race_event_id: E2, start_time: '10:00:00' },
      ],
    },
    ...(errors ? { errors } : {}),
  })

  it('PUBLISH_CHECK_COLS reads a stored event the checks can judge', async () => {
    const db = seed()
    const { data } = await db.from('race_events').select(PUBLISH_CHECK_COLS).eq('id', E2).maybeSingle()
    expect(publishBlockers(data, { now: NOW, host: stripeHost() })).toEqual([])
    expect(data.waves).toEqual([{ start_time: '10:00:00' }])
    expect(data.locations).toMatchObject({ timezone: 'Europe/Dublin' })
  })

  it('readHostForPublish returns the Stripe facts, and null when the read fails', async () => {
    expect(await readHostForPublish(seed(), H2)).toEqual({ id: H2, payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_test', charges_enabled: true })
    expect(await readHostForPublish(seed({ event_hosts: { select: { message: 'boom' } } }), H2)).toBeNull()
    expect(await readHostForPublish(seed(), null)).toBeNull()
  })

  it('runPublishChecks reads the host for a paid hosted event', async () => {
    const db = seed()
    const { data } = await db.from('race_events').select(PUBLISH_CHECK_COLS).eq('id', E1).maybeSingle()
    const checks = await runPublishChecks(db, data, { audience: 'staff', now: NOW })
    expect(checks.blockers.map((b) => b.code)).toEqual([C.STRIPE_NOT_CONNECTED])
  })

  it('runPublishChecks: a failed host read warns staff and does not block them', async () => {
    const db = seed({ event_hosts: { select: { message: 'boom' } } })
    const checks = await runPublishChecks(db, event({ host_id: H1 }), { audience: 'staff', now: NOW, zone: ZONE })
    expect(checks.blockers).toEqual([])
    expect(checks.warnings.map((w) => w.code)).toEqual([C.STRIPE_UNCHECKED])
  })

  it('runPublishChecks reads no host for a free event or a studio\'s own', async () => {
    const db = seed()
    await runPublishChecks(db, event({ host_id: H1, non_member_fee_cents: 0 }), { now: NOW, zone: ZONE })
    await runPublishChecks(db, event(), { now: NOW, zone: ZONE })
    expect(db.calls.some((c) => c.table === 'event_hosts')).toBe(false)
  })

  it('loadHostPublishBlockers answers only for the host\'s own events', async () => {
    const db = seed()
    const host = db.tables.event_hosts[0]
    const map = await loadHostPublishBlockers(db, host, [E1, E2], { now: NOW })
    expect([...map.keys()]).toEqual([E1])
    expect(map.get(E1).map((b) => b.code)).toEqual([C.STRIPE_NOT_CONNECTED])
  })

  it('loadHostPublishBlockers shows nothing when the read fails', async () => {
    const db = seed({ race_events: { select: { message: 'boom' } } })
    expect((await loadHostPublishBlockers(db, db.tables.event_hosts[0], [E1])).size).toBe(0)
    expect((await loadHostPublishBlockers(seed(), null, [E1])).size).toBe(0)
  })
})
