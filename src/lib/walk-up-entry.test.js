// W19b — a walk-up at the door (addWalkUpEntry). What is pinned here:
//   • on both rails (Revolut for a studio event, Stripe for a host's) the
//     walk-up writes the rows the PUBLIC register route writes for the same
//     person, time and party size, and asks the provider for the same charge;
//   • the differences are only the ones the walk-up is meant to have: no
//     marketing tick, no attribution, a `walk_up` mark on the payment;
//   • capacity (409, confirm, strict boolean, 503), a free event, the repeat
//     inside two minutes, what an event that is off or over answers;
//   • the call sends nothing and touches no consent.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb, eqOf } from '@/lib/event-waitlist.test-helpers'

const W1 = 'f0000000-0000-4000-8000-0000000000f1'
const W2 = 'f0000000-0000-4000-8000-0000000000f2'
const STAFF = 'a1000000-0000-4000-8000-0000000000a1'
const NOW = Date.parse('2026-10-24T12:00:00Z')

let db
let race
let host
let waveRows
let recentPayments
let recentReg
let standingRegs
let standingLeads
let standingPayment
let standingPaymentError
let placedCount
let placedError
let onDelete
let refreshImpl
let createPayment

vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  getClientIp: vi.fn(() => '192.0.2.4'),
  rateLimitResponse: vi.fn(),
}))
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn(async () => null) }))
vi.mock('@/lib/contact-ip-log', () => ({ recordContactIp: vi.fn(), requestAddress: vi.fn(() => ({})) }))
vi.mock('@/lib/race-payments', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, refreshRacePaymentFromProvider: (...a) => (refreshImpl ? refreshImpl(...a) : real.refreshRacePaymentFromProvider(...a)) }
})
vi.mock('@/lib/payments', () => ({ paymentsFor: vi.fn(() => ({ createPayment: (...a) => createPayment(...a) })) }))
vi.mock('@/lib/orders', () => ({ syncOrderFromRacePayment: vi.fn() }))
vi.mock('@/lib/contact-events', () => ({ emitEvent: vi.fn(), applyTagRules: vi.fn(), EVENT_TYPES: { ORDER_CREATED: 'order.created', RACE_REGISTERED: 'race.registered', ORDER_COMPLETED: 'order.completed' } }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn(), triggerSequencesForOrderStatus: vi.fn() }))
vi.mock('@/lib/host-contact-list', () => ({ addEventAttendeesToHostList: vi.fn() }))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn(), sendGapPaidEmail: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => 'c1'), findContactInOrg: vi.fn(async () => 'c1') }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn() }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTags: vi.fn() }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.example.test' }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://gym-a.example.test') }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationOrgBrandName: vi.fn(async () => 'Gym A') }))
vi.mock('@/lib/event-attribution-server', () => ({ resolveEventAttribution: vi.fn(async () => null) }))
vi.mock('@/lib/event-waitlist', () => ({
  claimWaitlistOnRegistration: vi.fn(async () => ({ claimed: false, reason: 'invalid_token' })),
  claimWaitlistByEmail: vi.fn(async () => ({ claimed: false, reason: 'not_on_list' })),
}))
vi.mock('@/lib/member-validation', async (importOriginal) => ({
  ...(await importOriginal()),
  validateTeamRoster: vi.fn(async ({ members }) => members.map((m) => ({ name: m.name, email: m.email, is_member: false, member_contact_id: null, status: 'not_found' }))),
}))

const { addWalkUpEntry, HAS_PLACEMENTS_MESSAGE, STANDING_UNKNOWN_MESSAGE, walkUpEventRefusal, eventDayOver, eventChargesSomeone, holdNote, walkUpFormOptions, findRecentWalkUp, FREE_EVENT_MESSAGE, WALK_UP_REPEAT_WINDOW_MS } = await import('./walk-up-entry.js')
const { POST: publicRegister } = await import('@/app/api/public/events/[slug]/register/route.js')
const { checkRateLimit } = await import('@/lib/rate-limit')
const { sendRaceConfirmations } = await import('@/lib/race-confirmations')
const { triggerSequencesForRaceRegistered, triggerSequencesForOrderStatus } = await import('@/lib/sequences')
const { applyFormMarketingConsent } = await import('@/lib/marketing-consent')
const { claimWaitlistByEmail } = await import('@/lib/event-waitlist')
const { findOrCreateRaceContact, findContactInOrg } = await import('@/lib/race-contact-linking')

const RACE = {
  id: 'e1', location_id: 'L1', name: 'Winter Relay', slug: 'winter-relay', race_date: '2026-11-07', start_time: null, kind: 'race', capacity_mode: 'people',
  allowed_team_sizes: [1, 2, 4], find_team: null, entry_policy: null, registration_opens_at: null, registration_closes_at: null, active: true, status: 'published',
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 2000, members_only: false, payment_currency: 'EUR',
  create_in_glofox: false, host_id: null, pricing_tiers: null, registration_questions: null, charity_enabled: false, charity: null, phone_required: false,
  waves: [{ id: W1, start_time: '09:00:00', capacity: 10, label: null }, { id: W2, start_time: '10:00:00', capacity: 10, label: 'Late' }],
  locations: { timezone: 'Europe/Dublin' },
}
const HOST = { id: 'h1', organization_id: 'o1', anchor_location_id: 'L9', payment_provider: 'stripe_connect', charges_enabled: true, platform_fee_cents: 150, stripe_connected_account_id: 'acct_test_1' }

const has = (q, name) => q.ops.some((o) => o[0] === name)

function makeDb() {
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'event_hosts') return { data: host, error: null }
    if (q.table === 'organizations') return { data: { master_location_id: 'L1' }, error: null }
    if (q.table === 'teams') return q.action === 'insert' ? { data: { id: 't-new' }, error: null } : { data: null, error: null }
    if (q.table === 'race_payments') {
      if (q.action === 'insert') return { data: { id: 'p-new', ...q.payload }, error: null }
      if (q.action === 'select' && eqOf(q, 'id')) return { data: standingPaymentError ? null : standingPayment, error: standingPaymentError } // a standing entry's own payment
      return { data: recentPayments, error: null }
    }
    if (q.table === 'race_registrations') {
      if (q.action === 'insert') return { data: { id: 'r-new', registered_at: new Date(NOW).toISOString(), wave_id: q.payload.wave_id, contact_id: q.payload.contact_id }, error: null }
      if (q.action === 'delete') return { data: onDelete ? onDelete(q) : [{ id: eqOf(q, 'id'), promo_code_id: null }], error: null }
      if (q.action !== 'select') return { data: null, error: null }
      if (eqOf(q, 'placed_into_registration_id')) return { data: null, count: placedCount, error: placedError } // solos placed into an entry
      if (has(q, 'range')) return waveRows                    // the capacity count
      if (eqOf(q, 'id')) return { data: recentReg, error: null } // the repeat check's entry
      if (eqOf(q, 'contact_id')) return { data: standingRegs, error: null }
      return { data: null, error: null, count: 0 }
    }
    if (q.table === 'team_members') return q.action === 'select' ? { data: standingLeads, error: null } : { data: null, error: null }
    return { data: null, error: null }
  })
}

const INPUT = { name: 'Alex Example', email: 'Alex@Example.test', phone: null, party_size: 2, wave_id: W1 }
const walkUp = (input = {}) => addWalkUpEntry(db, { staffId: STAFF, race, input: { ...INPUT, ...input }, nowMs: NOW })
const inserted = (table) => db.queries.filter((q) => q.table === table && q.action === 'insert').map((q) => q.payload)

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  race = { ...RACE }
  host = null
  waveRows = { data: [], error: null }
  recentPayments = []
  recentReg = null
  standingRegs = []
  standingLeads = []
  standingPayment = null
  standingPaymentError = null
  placedCount = 0
  placedError = null
  onDelete = null
  refreshImpl = null
  findContactInOrg.mockResolvedValue('c1')
  createPayment = vi.fn(async () => ({ providerRef: 'ref-1', checkoutToken: 'tok-1', checkoutUrl: 'https://pay.example.test/x' }))
  checkRateLimit.mockResolvedValue({ allowed: true })
  findOrCreateRaceContact.mockResolvedValue('c1')
  db = makeDb()
})

describe('the walk-up writes what the public booking writes', () => {
  async function bothDoors() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    db = makeDb()
    const res = await publicRegister(new Request('https://gym-a.example.test/api/public/events/winter-relay/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        team_name: 'Alex Example', team_size: 2, wave_id: W1,
        captain_name: 'Alex Example', captain_email: 'Alex@Example.test',
        members: [{ name: 'Guest of Alex Example', email: null }],
      }),
    }), { params: Promise.resolve({ slug: 'winter-relay' }) })
    expect(res.status).toBe(200)
    const online = { reg: inserted('race_registrations'), pay: inserted('race_payments'), team: inserted('teams'), members: inserted('team_members'), charge: createPayment.mock.calls.map((c) => c[0]) }

    createPayment.mockClear()
    db = makeDb()
    const out = await walkUp()
    expect(out.ok).toBe(true)
    const door = { reg: inserted('race_registrations'), pay: inserted('race_payments'), team: inserted('teams'), members: inserted('team_members'), charge: createPayment.mock.calls.map((c) => c[0]) }
    vi.useRealTimers()
    return { online, door, out }
  }

  for (const [rail, makeHost, provider, amount] of [['Revolut (a studio event)', () => null, 'revolut', 4000], ['Stripe (a host event)', () => HOST, 'stripe_connect', 4300]]) {
    it(`${rail}: the same entry, roster, payment row and charge`, async () => {
      host = makeHost()
      if (host) race.host_id = host.id
      const { online, door, out } = await bothDoors()

      expect(online.reg).toHaveLength(1)
      expect(door.reg).toHaveLength(1)
      // The public form's own three columns are the only difference.
      const { attribution, marketing_consent, looking_for_team, ...onlineReg } = online.reg[0]
      expect(attribution).toBe(null)
      expect(marketing_consent).toBe(true)
      expect(looking_for_team).toBe(false)
      expect(door.reg[0]).toEqual(onlineReg)
      expect(door.reg[0].status).toBe('pending_payment')

      expect(door.team).toEqual(online.team)
      expect(door.members).toEqual(online.members)

      expect(online.pay).toHaveLength(1)
      const { metadata, ...doorPay } = door.pay[0]
      expect(doorPay).toEqual(online.pay[0])
      expect(metadata).toEqual({ walk_up: true, created_by: STAFF, over_capacity: false })
      expect(doorPay.payment_provider).toBe(provider)
      expect(doorPay.amount_cents).toBe(amount)
      expect(doorPay.status).toBe('pending')
      expect(doorPay.application_fee_cents).toBe(host ? 300 : null)
      expect(doorPay.net_to_host_cents).toBe(host ? 4000 : null)
      expect(doorPay.connected_account_id).toBe(host ? 'acct_test_1' : null)

      // The provider is asked for the same charge, fee and all.
      expect(door.charge).toEqual(online.charge)
      expect(door.charge[0].amountCents).toBe(amount)
      expect(door.charge[0].applicationFeeCents).toBe(host ? 300 : 0)

      expect(out.data.amount_label).toBe(host ? '€43' : '€40')
    })
  }
})

describe('addWalkUpEntry', () => {
  it('answers the pay link on the event studio\'s customer host, a QR of it, the amount and the hold', async () => {
    const out = await walkUp()
    expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-new', payment_id: 'p-new', pay_url: 'https://gym-a.example.test/event-pay/p-new', amount_label: '€40', over_capacity: false, duplicate: false } })
    expect(out.data.qr_data_url).toMatch(/^data:image\/png;base64,/)
    expect(out.data.hold_note).toBe('Their place is held for 48 hours. If it is not paid by then, the place is released.')
  })

  describe('the hold sentence never promises longer than the link lives', () => {
    const H = 3_600_000
    it('a studio event (Revolut): the order lives as long as the hold', () => {
      expect(holdNote({ entry_policy: null }, { provider: 'revolut', nowMs: NOW })).toBe('Their place is held for 48 hours. If it is not paid by then, the place is released.')
      expect(holdNote({ entry_policy: { unpaid_hold_hours: 1 } }, { provider: 'revolut', nowMs: NOW })).toBe('Their place is held for 1 hour. If it is not paid by then, the place is released.')
      expect(holdNote({ entry_policy: { unpaid_hold_hours: 6 } }, { nowMs: NOW })).toContain('6 hours')
    })

    it('a host event (Stripe): the checkout dies first, and the sentence says so', () => {
      expect(holdNote({ entry_policy: null }, { provider: 'stripe_connect', nowMs: NOW }))
        .toBe('Their place is held for 48 hours. The link works for 23 hours; make a new one here if it runs out.')
      // A hold inside Stripe's own limit: one sentence, no second promise.
      expect(holdNote({ entry_policy: { unpaid_hold_hours: 6 } }, { provider: 'stripe_connect', nowMs: NOW }))
        .toBe('Their place is held for 6 hours. If it is not paid by then, the place is released.')
    })

    it('an entry found again has what is left, rounded down', () => {
      const made = NOW - 40 * H - 60_000
      expect(holdNote({ entry_policy: null }, { provider: 'revolut', registeredAtMs: made, paymentAtMs: made, nowMs: NOW }))
        .toBe('Their place is held for 7 hours. If it is not paid by then, the place is released.')
      expect(holdNote({ entry_policy: null }, { provider: 'stripe_connect', registeredAtMs: NOW - 20 * H, paymentAtMs: NOW - 20 * H, nowMs: NOW }))
        .toBe('Their place is held for 28 hours. The link works for 3 hours; make a new one here if it runs out.')
      expect(holdNote({ entry_policy: null }, { provider: 'stripe_connect', registeredAtMs: NOW - 30 * H, paymentAtMs: NOW - 30 * H, nowMs: NOW }))
        .toBe('Their place is held for 18 hours. The link may no longer work; make a new one here if it does not.')
      expect(holdNote({ entry_policy: { unpaid_hold_hours: 1 } }, { provider: 'revolut', registeredAtMs: NOW - 45 * 60_000, paymentAtMs: NOW - 45 * 60_000, nowMs: NOW }))
        .toBe('Their place is held for 15 minutes. If it is not paid by then, the place is released.')
      expect(holdNote({ entry_policy: null }, { registeredAtMs: NOW - 49 * H, nowMs: NOW })).toBe('Their hold has run out. The place is no longer kept for them.')
    })

    it('the answer carries it for the rail the payment is on', async () => {
      host = HOST
      race.host_id = HOST.id
      const out = await walkUp()
      expect(out.data.hold_note).toBe('Their place is held for 48 hours. The link works for 23 hours; make a new one here if it runs out.')
    })
  })

  it('sends nothing, starts no sequence and touches no consent', async () => {
    const out = await walkUp()
    expect(out.ok).toBe(true)
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
    expect(triggerSequencesForOrderStatus).not.toHaveBeenCalled()
    expect(applyFormMarketingConsent).not.toHaveBeenCalled()
    expect(inserted('race_registrations')[0]).not.toHaveProperty('marketing_consent')
    expect(inserted('race_registrations')[0]).not.toHaveProperty('attribution')
    const touched = new Set(db.queries.map((q) => q.table))
    for (const t of ['consent_log', 'contact_preferences', 'contact_studio_preferences', 'email_sends', 'whatsapp_messages', 'promo_codes']) expect(touched.has(t), t).toBe(false)
  })

  it('claims the person\'s own waitlist row, as a booking does', async () => {
    await walkUp()
    expect(claimWaitlistByEmail).toHaveBeenCalledWith(db, { raceEventId: 'e1', email: 'alex@example.test', registrationId: 'r-new' })
  })

  it('does not apply the booking window or the members-only gate', async () => {
    race.registration_closes_at = '2026-10-01T00:00:00Z'
    race.registration_opens_at = '2026-09-01T00:00:00Z'
    race.members_only = true
    const out = await walkUp()
    expect(out.ok).toBe(true)
  })

  it('refuses an event that is off, unpublished, cancelled or over, before anything is read', async () => {
    for (const patch of [{ active: false }, { status: 'draft' }, { status: 'cancelled' }]) {
      race = { ...RACE, ...patch }
      db = makeDb()
      const out = await walkUp()
      expect(out).toMatchObject({ ok: false, status: 409, code: 'event_not_live' })
      expect(db.queries).toHaveLength(0)
    }
    race = { ...RACE, race_date: '2026-10-23' }
    expect(await walkUp()).toMatchObject({ ok: false, status: 409, code: 'event_over' })
  })

  it('the event is over only once its day has ended on the studio\'s clock', () => {
    const day = { race_date: '2026-10-24', locations: { timezone: 'Europe/Dublin' } }
    expect(eventDayOver(day, Date.parse('2026-10-24T22:30:00Z'))).toBe(false) // 23:30 in Dublin
    expect(eventDayOver(day, Date.parse('2026-10-24T23:00:00Z'))).toBe(true)  // midnight in Dublin
    expect(eventDayOver({ race_date: null }, NOW)).toBe(false)
    expect(walkUpEventRefusal({ ...RACE }, NOW)).toBe(null)
  })

  it('refuses a free event in the agreed words, before anything is read', async () => {
    race.non_member_fee_cents = 0
    const out = await walkUp()
    expect(out).toEqual({ ok: false, status: 409, code: 'free_event', message: 'This event is free. Add them from Teams on the web.' })
    expect(FREE_EVENT_MESSAGE).toBe(out.message)
    expect(db.queries).toHaveLength(0)
    race = { ...RACE, non_member_fee_cents: null }
    expect((await walkUp()).code).toBe('free_event')
    race = { ...RACE, kind: 'lead_gen' }
    expect((await walkUp()).code).toBe('free_event')
    expect(walkUpEventRefusal({ ...RACE, non_member_fee_cents: 0 }, NOW)).toMatchObject({ status: 409, code: 'free_event' })
  })

  it('a paid event where THIS person has nothing to pay is not called free', async () => {
    // A members' price and no other: the party prices to nothing.
    race = { ...RACE, non_member_fee_cents: 0, member_pricing_enabled: true, member_fee_cents: 1500 }
    const out = await walkUp()
    expect(out).toEqual({ ok: false, status: 409, code: 'nothing_to_pay', message: 'There is nothing to pay for this person. Add them from Teams on the web.' })
    expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
  })

  it('an event charges someone when any price exists', () => {
    expect(eventChargesSomeone({ non_member_fee_cents: 2000 })).toBe(true)
    expect(eventChargesSomeone({ non_member_fee_cents: 0, member_pricing_enabled: true, member_fee_cents: 500 })).toBe(true)
    expect(eventChargesSomeone({ non_member_fee_cents: 0, member_pricing_enabled: false, member_fee_cents: 500 })).toBe(false)
    expect(eventChargesSomeone({ non_member_fee_cents: 0, pricing_tiers: [{ id: 't', price_cents: 1000 }] })).toBe(true)
    expect(eventChargesSomeone({ non_member_fee_cents: null, charity_enabled: true, charity: { entry_choose_amount: true } })).toBe(true)
    expect(eventChargesSomeone({ non_member_fee_cents: null, pricing_tiers: [{ id: 't', price_cents: 0 }] })).toBe(false)
    expect(eventChargesSomeone(null)).toBe(false)
  })

  it('refuses a charity day that takes no entries', async () => {
    race.charity_enabled = true
    race.charity = { signup_off: true }
    expect(await walkUp()).toMatchObject({ ok: false, status: 409, code: 'signup_off' })
    expect(db.queries).toHaveLength(0)
  })

  it('where entrants choose their amount, the walk-up pays the suggested amount (the ticket price)', async () => {
    race.charity_enabled = true
    race.charity = { entry_choose_amount: true }
    const out = await walkUp({ party_size: 1 })
    expect(out.ok).toBe(true)
    expect(inserted('race_payments')[0].amount_cents).toBe(2000)
  })

  it('a party size or a time the event does not have is refused', async () => {
    expect(await walkUp({ party_size: 3 })).toMatchObject({ ok: false, status: 400, code: 'invalid_party_size' })
    expect(await walkUp({ wave_id: 'f0000000-0000-4000-8000-0000000000ff' })).toMatchObject({ ok: false, status: 400, code: 'invalid_wave' })
    expect(await walkUp({ wave_id: undefined })).toMatchObject({ ok: false, status: 400, code: 'wave_required', message: 'Choose a time.' })
    expect(await walkUp({ phone: '12' })).toMatchObject({ ok: false, status: 400, code: 'invalid_phone' })
  })

  describe('capacity', () => {
    const full = () => ({ data: Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, status: 'confirmed', registered_at: '2026-10-20T10:00:00Z', looking_for_team: false, team: { size: 2 } })), error: null })

    it('over the limit answers 409 with the places left, and adds nobody', async () => {
      waveRows = { data: full().data.slice(0, 4).concat([{ id: 'x', status: 'confirmed', registered_at: '2026-10-20T10:00:00Z', looking_for_team: false, team: { size: 1 } }]), error: null }
      const out = await walkUp()
      expect(out).toMatchObject({ ok: false, status: 409, code: 'over_capacity', spots_left: 1 })
      expect(out.message).toBe('09:00 has 1 place left. Adding these 2 puts it over its limit.')
      expect(inserted('race_registrations')).toHaveLength(0)
    })

    it('a full time says so', async () => {
      waveRows = full()
      const out = await walkUp({ party_size: 1 })
      expect(out).toMatchObject({ ok: false, status: 409, code: 'over_capacity', spots_left: 0, message: '09:00 is full. Adding this person puts it over its limit.' })
    })

    it('only confirm_over_capacity: true adds anyway, and the payment says so', async () => {
      waveRows = full()
      for (const notYes of ['true', 1, 'yes', {}]) {
        expect((await walkUp({ confirm_over_capacity: notYes })).code).toBe('over_capacity')
      }
      const out = await walkUp({ confirm_over_capacity: true })
      expect(out).toMatchObject({ ok: true, data: { over_capacity: true } })
      expect(inserted('race_payments')[0].metadata).toEqual({ walk_up: true, created_by: STAFF, over_capacity: true })
    })

    it('a count that could not be read is 503, unless already confirmed', async () => {
      waveRows = { data: null, error: { message: 'boom' } }
      expect(await walkUp()).toMatchObject({ ok: false, status: 503, code: 'capacity_unknown' })
      const out = await walkUp({ confirm_over_capacity: true })
      expect(out.ok).toBe(true)
      expect(inserted('race_payments')[0].metadata.over_capacity).toBe(null)
    })
  })

  describe('a repeat inside two minutes', () => {
    const first = (over = {}) => ({
      id: 'p-first', race_registration_id: 'r-first', contact_name: 'alex  EXAMPLE', member_count: 0, non_member_count: 2,
      amount_cents: 4000, currency: 'EUR', status: 'pending', metadata: { walk_up: true, created_by: STAFF, over_capacity: false },
      created_at: new Date(NOW - 30_000).toISOString(), ...over,
    })

    it('answers the first entry and its link, and writes nothing', async () => {
      recentPayments = [first()]
      recentReg = { id: 'r-first', status: 'pending_payment', wave_id: W1, active_payment_id: 'p-first' }
      const out = await walkUp()
      expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-first', payment_id: 'p-first', pay_url: 'https://gym-a.example.test/event-pay/p-first', amount_label: '€40', duplicate: true } })
      expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
      expect(createPayment).not.toHaveBeenCalled()
      // The window is the lookup's own floor.
      const q = db.queries.find((x) => x.table === 'race_payments')
      expect(q.ops.find((o) => o[0] === 'gte')).toEqual(['gte', 'created_at', new Date(NOW - WALK_UP_REPEAT_WINDOW_MS).toISOString()])
      expect(eqOf(q, 'contact_email')).toBe('alex@example.test')
    })

    it('is not a repeat for another staff member, name, party size or time, or an online booking', async () => {
      recentReg = { id: 'r-first', status: 'pending_payment', wave_id: W1, active_payment_id: 'p-first' }
      const same = { raceId: 'e1', staffId: STAFF, email: 'alex@example.test', name: 'Alex Example', partySize: 2, waveId: W1, nowMs: NOW }
      recentPayments = [first()]
      expect(await findRecentWalkUp(db, same)).toMatchObject({ registrationId: 'r-first' })
      expect(await findRecentWalkUp(db, { ...same, staffId: 'someone-else' })).toBe(null)
      expect(await findRecentWalkUp(db, { ...same, name: 'Sam Example' })).toBe(null)
      expect(await findRecentWalkUp(db, { ...same, partySize: 1 })).toBe(null)
      expect(await findRecentWalkUp(db, { ...same, waveId: W2 })).toBe(null)
      recentPayments = [first({ metadata: null })]
      expect(await findRecentWalkUp(db, same)).toBe(null)
      recentPayments = [first()]
      recentReg = { id: 'r-first', status: 'cancelled', wave_id: W1 }
      expect(await findRecentWalkUp(db, same)).toBe(null)
    })

    it('two presses that arrive together: the second gets the first one\'s entry, or is told to check', async () => {
      checkRateLimit.mockResolvedValue({ allowed: false })
      expect(await walkUp()).toMatchObject({ ok: false, status: 409, code: 'in_progress' })
      expect(inserted('race_registrations')).toHaveLength(0)
    })
  })

  describe('someone who already has an entry here in that name', () => {
    const unpaid = (over = {}) => ({ id: 'r-old', status: 'pending_payment', registered_at: new Date(NOW - 3_600_000).toISOString(), team_id: 't-old', wave_id: W2, team: { size: 4 }, active_payment_id: 'p-old', promo_code_id: null, ...over })
    const deletes = () => db.queries.filter((q) => q.table === 'race_registrations' && q.action === 'delete')
    const payment = (over = {}) => ({ id: 'p-old', status: 'pending', amount_cents: 4000, currency: 'EUR', payment_provider: 'revolut', payment_provider_ref: null, connected_account_id: null, metadata: null, created_at: new Date(NOW - 3_600_000).toISOString(), ...over })
    beforeEach(() => {
      standingLeads = [{ team_id: 't-old', name: 'alex  EXAMPLE' }]
      // The public rebook rule reads the clock itself.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(NOW)
    })

    it('a live unpaid entry answers ITS link, whoever made it and whenever, and makes nothing', async () => {
      // Booked online an hour ago (no walk-up mark, another person's doing).
      standingRegs = [unpaid()]
      standingPayment = payment()
      const out = await walkUp()
      expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-old', payment_id: 'p-old', pay_url: 'https://gym-a.example.test/event-pay/p-old', amount_label: '€40', duplicate: true, over_capacity: false } })
      // What THAT entry holds, not what was typed (2 people at 09:00).
      expect(out.data).toMatchObject({ party_size: 4, wave_id: W2, time_label: 'Late' })
      expect(out.data.qr_data_url).toMatch(/^data:image\/png;base64,/)
      expect(out.data.hold_note).toBe('Their place is held for 47 hours. If it is not paid by then, the place is released.')
      expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
      expect(createPayment).not.toHaveBeenCalled()
      expect(findOrCreateRaceContact).not.toHaveBeenCalled()
    })

    it('it is asked before the places are counted: a full time does not stop them getting their link', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment()
      waveRows = { data: null, error: { message: 'boom' } }
      expect((await walkUp()).ok).toBe(true)
      expect(db.queries.some((q) => q.ops.some((o) => o[0] === 'range'))).toBe(false)
    })

    it('a paid place answers 409 in the agreed words', async () => {
      standingRegs = [unpaid({ status: 'confirmed', active_payment_id: null })]
      expect(await walkUp()).toEqual({ ok: false, status: 409, code: 'already_registered', message: 'They already have a place under that name. To add another party, use a different name.' })
      // Paid in the meantime: the payment says completed though the entry still reads unpaid.
      standingRegs = [unpaid()]
      standingPayment = payment({ status: 'completed' })
      expect(await walkUp()).toMatchObject({ ok: false, status: 409, code: 'already_registered' })
      expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
    })

    it('an unpaid entry whose checkout has died is cleared, as the public form clears it, and a new one is made', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment({ status: 'abandoned' })
      const out = await walkUp()
      expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-new', payment_id: 'p-new', duplicate: false } })
      expect(out.data).toMatchObject({ party_size: 2, wave_id: W1, time_label: '09:00' })
      expect(deletes()).toHaveLength(1)
      // Held to this contact's row while it is still unpaid.
      expect(eqOf(deletes()[0], 'id')).toBe('r-old')
      expect(eqOf(deletes()[0], 'contact_id')).toBe('c1')
      expect(eqOf(deletes()[0], 'status')).toBe('pending_payment')
    })

    it('their own dead entry is cleared BEFORE the places are counted, so it is never counted against them', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment({ status: 'abandoned' })
      const out = await walkUp()
      expect(out).toMatchObject({ ok: true, data: { over_capacity: false, duplicate: false } })
      const at = (pred) => db.queries.findIndex(pred)
      const cleared = at((q) => q.table === 'race_registrations' && q.action === 'delete')
      const counted = at((q) => q.table === 'race_registrations' && q.ops.some((o) => o[0] === 'range'))
      expect(cleared).toBeGreaterThan(-1)
      expect(counted).toBeGreaterThan(cleared)
      // Nothing but that delete is written before the count.
      expect(db.queries.slice(0, counted).filter((q) => q.action !== 'select')).toHaveLength(1)
      expect(inserted('race_payments')[0].metadata.over_capacity).toBe(false)
    })

    it('an entry whose payment cannot be READ is unknown: nothing is deleted, 503', async () => {
      standingRegs = [unpaid()]
      standingPaymentError = { message: 'connection reset' }
      const out = await walkUp()
      expect(out).toEqual({ ok: false, status: 503, code: 'standing_unknown', message: 'Could not check their existing entry. Try again.' })
      expect(STANDING_UNKNOWN_MESSAGE).toBe(out.message)
      expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
    })

    it('a provider that cannot be reached is trusted as live: the link is answered and nothing is deleted', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment({ payment_provider_ref: 'ref-old' })
      for (const impl of [async () => { throw new Error('provider timeout') }, async () => null]) {
        refreshImpl = vi.fn(impl)
        db = makeDb()
        const out = await walkUp()
        expect(refreshImpl).toHaveBeenCalledTimes(1)
        expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-old', payment_id: 'p-old', duplicate: true } })
        expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
      }
    })

    it('the rule is judged on the walk-up\'s own clock, not the machine\'s', async () => {
      // The machine's clock is months past NOW: by it this entry's hold is long over.
      vi.useRealTimers()
      standingRegs = [unpaid()]
      standingPayment = payment()
      const out = await walkUp()
      expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-old', duplicate: true } })
      expect(deletes()).toHaveLength(0)
    })

    it('a dead entry that solos were placed into is never cleared; an unreadable count refuses too', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment({ status: 'abandoned' })
      placedCount = 2
      expect(await walkUp()).toEqual({ ok: false, status: 409, code: 'entry_has_placements', message: 'That entry has people placed into it and cannot be replaced here. Use Teams on the web.' })
      expect(HAS_PLACEMENTS_MESSAGE).toMatch(/Use Teams on the web/)
      placedCount = null
      placedError = { message: 'boom' }
      expect(await walkUp()).toMatchObject({ ok: false, status: 503, code: 'standing_unknown' })
      expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
    })

    it('an entry paid in the gap is not deleted: the delete matches nothing, it is judged again and answers 409', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment({ status: 'abandoned' })
      onDelete = () => {
        // The webhook landed between the read and the delete.
        standingRegs = [unpaid({ status: 'confirmed' })]
        return []
      }
      const out = await walkUp()
      expect(out).toEqual({ ok: false, status: 409, code: 'already_registered', message: 'They already have a place under that name. To add another party, use a different name.' })
      expect(deletes()).toHaveLength(1)
      expect(inserted('race_registrations')).toHaveLength(0)
    })

    it('a delete that matches nothing while the entry still reads dead stops the walk-up; one that is simply gone lets it go on', async () => {
      standingRegs = [unpaid()]
      standingPayment = payment({ status: 'abandoned' })
      onDelete = () => []
      expect(await walkUp()).toMatchObject({ ok: false, status: 503, code: 'standing_unknown' })
      expect(inserted('race_registrations')).toHaveLength(0)
      db = makeDb()
      onDelete = () => { standingRegs = []; return [] }
      expect((await walkUp()).data).toMatchObject({ registration_id: 'r-new', duplicate: false })
    })

    it('a solo placed in a team under that name already has their entry: 409, never a second one', async () => {
      standingRegs = [unpaid({ status: 'placed', active_payment_id: null })]
      expect(await walkUp()).toEqual({ ok: false, status: 409, code: 'already_registered', message: 'They already have a place under that name. To add another party, use a different name.' })
      const read = db.queries.find((q) => q.table === 'race_registrations' && eqOf(q, 'contact_id'))
      expect(read.ops.find((o) => o[0] === 'in' && o[1] === 'status')[2]).toEqual(['pending_payment', 'confirmed', 'placed'])
      expect(db.queries.filter((q) => q.action !== 'select')).toHaveLength(0)
    })

    it('a lapsed unpaid entry, or another person on the same email, is not theirs: the walk-up goes ahead and deletes nothing', async () => {
      // Past the 48 h hold: not a place.
      standingRegs = [unpaid({ registered_at: '2026-10-01T10:00:00Z' })]
      standingPayment = payment()
      expect((await walkUp()).data).toMatchObject({ registration_id: 'r-new', duplicate: false })
      // A parent adding a child on their own email.
      standingRegs = [unpaid({ status: 'confirmed' })]
      standingLeads = [{ team_id: 't-old', name: 'Sam Example' }]
      expect((await walkUp()).data).toMatchObject({ registration_id: 'r-new', duplicate: false })
      expect(deletes()).toHaveLength(0)
    })

    it('someone the CRM does not know has no entry to find: nobody is looked up twice', async () => {
      findContactInOrg.mockResolvedValue(null)
      standingRegs = [unpaid()]
      standingPayment = payment()
      // The contact made for them is c1, who does hold one: judged then.
      const out = await walkUp()
      expect(out).toMatchObject({ ok: true, data: { registration_id: 'r-old', duplicate: true } })
      expect(inserted('race_registrations')).toHaveLength(0)
      // The press lock is given back: nothing new was made.
      expect(db.queries.some((q) => q.table === 'rate_limit_buckets' && q.action === 'delete')).toBe(true)
    })

    it('an entry whose payment cannot be found is dead by the public rule, and is cleared', async () => {
      standingRegs = [unpaid()]
      standingPayment = null
      // The entry names a payment that cannot be read: the public rule calls it dead, and it is cleared.
      expect((await walkUp()).data).toMatchObject({ registration_id: 'r-new' })
    })
  })

  it('a payment that cannot start takes the entry back out and answers fixed words', async () => {
    createPayment = vi.fn(async () => { throw new Error('provider said: secret detail') })
    const out = await walkUp()
    expect(out).toEqual({ ok: false, status: 502, code: 'payment_init_failed', message: 'The payment link could not be made. Nobody was added. Try again.' })
    expect(db.queries.filter((q) => q.table === 'race_registrations' && q.action === 'delete')).toHaveLength(1)
    // The press lock is given back, so a retry is not held.
    expect(db.queries.some((q) => q.table === 'rate_limit_buckets' && q.action === 'delete')).toBe(true)
  })

  it('never answers database text', async () => {
    findOrCreateRaceContact.mockResolvedValue(null)
    expect(await walkUp()).toMatchObject({ ok: false, status: 500, code: 'not_added', message: 'The entry could not be made. Nobody was added. Try again.' })
  })

  it('the form options: times in order and the party sizes, nothing else', () => {
    expect(walkUpFormOptions(race)).toEqual({
      event: { id: 'e1', name: 'Winter Relay' },
      times: [{ id: W1, label: null, start_time: '09:00:00' }, { id: W2, label: 'Late', start_time: '10:00:00' }],
      party_sizes: [1, 2, 4],
    })
    expect(walkUpFormOptions({ id: 'e2', name: 'Talk', allowed_team_sizes: null, waves: [] })).toEqual({ event: { id: 'e2', name: 'Talk' }, times: [], party_sizes: [1] })
  })
})
