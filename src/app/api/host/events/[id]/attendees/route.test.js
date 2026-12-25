// HOSTTOOLS.1 — POST /api/host/events/[id]/attendees: a host adds an attendee
// to their own event by hand. The route, the host lib, the shared manual-entry
// core and the free payment path all run for real against the schema-checked
// fake database; only the edges are mocked (the host session, the contact
// lookup, what a payment starts, and the email).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const E2 = 'e0000000-0000-4000-8000-0000000000e2'
const W1 = 'f0000000-0000-4000-8000-0000000000f1'
const W2 = 'f0000000-0000-4000-8000-0000000000f2'
const H1 = 'b0000000-0000-4000-8000-0000000000b1'
const H2 = 'b0000000-0000-4000-8000-0000000000b2'
const ORG = 'c0000000-0000-4000-8000-0000000000c1'
const ANCHOR = 'a0000000-0000-4000-8000-0000000000a1'
const MASTER = 'a0000000-0000-4000-8000-0000000000a2'
const CONTACT = 'd0000000-0000-4000-8000-0000000000d1'
let session
let db

vi.mock('@/lib/host-auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn(() => db) }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/revolut', () => ({ createOrder: vi.fn(), getOrder: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => CONTACT) }))
vi.mock('@/lib/orders', () => ({ syncOrderFromRacePayment: vi.fn(async () => {}) }))
vi.mock('@/lib/contact-events', () => ({ emitEvent: vi.fn(async () => {}), applyTagRules: vi.fn(async () => {}), EVENT_TYPES: { RACE_REGISTERED: 'race.registered', ORDER_COMPLETED: 'order.completed' } }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn(async () => {}), triggerSequencesForOrderStatus: vi.fn(async () => {}) }))
vi.mock('@/lib/host-contact-list', () => ({ addEventAttendeesToHostList: vi.fn(async () => 1) }))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn(async () => ({ sent: ['email'], skipped: [], failed: [] })) }))
vi.mock('@/lib/event-waitlist', () => ({ claimWaitlistByEmail: vi.fn(async () => ({ claimed: false, reason: 'not_on_list' })) }))
vi.mock('@/lib/sale-alert', () => ({ notifyNewSale: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn(async () => {}) }))

const { POST } = await import('./route.js')
const { findOrCreateRaceContact } = await import('@/lib/race-contact-linking')
const { triggerSequencesForRaceRegistered, triggerSequencesForOrderStatus } = await import('@/lib/sequences')
const { sendRaceConfirmations } = await import('@/lib/race-confirmations')
const { claimWaitlistByEmail } = await import('@/lib/event-waitlist')
const { notifyNewSale } = await import('@/lib/sale-alert')
const { applyFormMarketingConsent } = await import('@/lib/marketing-consent')

const BODY = { name: 'Sam Example', email: 'Sam@Example.test', reason: 'Comp' }
const add = (body = {}, eventId = E1) => POST(
  new Request(`https://crm.test/api/host/events/${eventId}/attendees`, { method: 'POST', body: JSON.stringify({ ...BODY, ...body }), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ id: eventId }) },
)
const writes = () => db.calls.filter((c) => c.op === 'insert' || c.op === 'update' || c.op === 'delete' || c.op === 'upsert')
const regs = () => db.tables.race_registrations || []
const payments = () => db.tables.race_payments || []

const event = (over = {}) => ({
  id: E1, host_id: H1, location_id: ANCHOR, status: 'published', active: true, kind: 'workshop', name: 'Mobility', slug: 'mobility',
  race_date: '2099-06-05', allowed_team_sizes: [1, 2], capacity_mode: 'people', payment_currency: 'EUR', phone_required: false, ...over,
})

function seed({ events = [event()], waves, registrations = [], teams = [] } = {}) {
  db = createFakeDb({
    tables: {
      organizations: [{ id: ORG, name: 'Org', master_location_id: MASTER }],
      locations: [
        { id: ANCHOR, name: 'Run Club (host events)', organization_id: ORG, timezone: 'Europe/Dublin', is_host_anchor: true },
        { id: MASTER, name: 'Master', organization_id: ORG, timezone: 'Europe/Dublin' },
      ],
      race_events: events,
      race_waves: waves || [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: 2, display_order: 0 }],
      teams,
      team_members: [],
      race_registrations: registrations,
      race_payments: [],
      consent_log: [],
      rate_limit_buckets: [],
    },
    rpc: {
      // Backed by the table itself, so a released lock (a delete) is really gone.
      rate_limit_hit: ({ p_key, p_window_start }) => {
        const rows = db.tables.rate_limit_buckets
        let row = rows.find((r) => r.bucket_key === p_key)
        if (!row) { row = { bucket_key: p_key, window_start: p_window_start, count: 0, expires_at: p_window_start }; rows.push(row) }
        row.count += 1
        return row.count
      },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: { id: H1, name: 'Run Club', organization_id: ORG }, authUserId: 'u1', email: 'host@example.test' }
  seed()
})

describe('POST /api/host/events/[id]/attendees: who may add', () => {
  it('answers 401 without a host session', async () => {
    session = null
    expect((await add()).status).toBe(401)
    expect(writes()).toHaveLength(0)
  })

  it("another host's event is 404 and nothing is written, whatever the body says", async () => {
    seed({ events: [event({ host_id: H2 })] })
    const res = await add({ host_id: H1, confirm_over_capacity: true })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ success: false, error: 'Not found' })
    expect(writes()).toHaveLength(0)
    expect(findOrCreateRaceContact).not.toHaveBeenCalled()
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })

  it('an event that does not exist, or an id that is not an id, is 404', async () => {
    expect((await add({}, E2)).status).toBe(404)
    expect((await add({}, 'not-an-id')).status).toBe(404)
    expect(writes()).toHaveLength(0)
  })

  it('an admin viewing as the host is refused, and nothing is written', async () => {
    session = { ...session, impersonatedBy: { id: 'admin-1' } }
    const res = await add()
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('view_as')
    expect(writes()).toHaveLength(0)
  })

  it('an event that is switched off is refused', async () => {
    seed({ events: [event({ active: false })] })
    const res = await add()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('event_inactive')
    expect(regs()).toHaveLength(0)
  })

  it('a bad body is 400 and nothing is written', async () => {
    expect((await add({ email: 'nope' })).status).toBe(400)
    expect((await add({ reason: '  ' })).status).toBe(400)
    expect((await add({ name: '' })).status).toBe(400)
    expect(regs()).toHaveLength(0)
  })
})

describe('POST /api/host/events/[id]/attendees: the entry', () => {
  it('is confirmed at once with a zero-amount free payment row flagged as added by hand', async () => {
    const res = await add({ reason: 'Sponsor guest' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(regs()).toHaveLength(1)
    const reg = regs()[0]
    expect(reg).toMatchObject({ race_event_id: E1, status: 'confirmed', wave_id: W1, contact_id: CONTACT })
    expect(payments()).toHaveLength(1)
    expect(payments()[0]).toMatchObject({
      race_event_id: E1, race_registration_id: reg.id, amount_cents: 0, payment_provider: 'free', status: 'completed',
      contact_email: 'sam@example.test', contact_name: 'Sam Example', application_fee_cents: null,
      metadata: { manual_entry: { by: 'host', host_id: H1, reason: 'Sponsor guest', over_capacity: false } },
    })
    expect(reg.active_payment_id).toBe(payments()[0].id)
    expect(body.data).toEqual({
      registration_id: reg.id, registered_at: reg.registered_at, name: 'Sam Example', email: 'sam@example.test',
      party_size: 1, emailed: true, over_capacity: false, duplicate: false,
    })
  })

  it('takes no promo code, sets no marketing consent, writes no consent_log row and carries no attribution', async () => {
    await add({ promo_code: 'FREE', marketing_consent: true, attribution: { source: 'instagram' } })
    const reg = regs()[0]
    expect(reg.marketing_consent).toBeNull()
    expect(reg.attribution).toBeNull()
    expect(reg.promo_code_id).toBeNull()
    expect(reg.promo_discount_cents).toBeNull()
    expect(db.tables.consent_log).toHaveLength(0)
    expect(applyFormMarketingConsent).not.toHaveBeenCalled()
  })

  it('rings no sale alert: nothing was sold', async () => {
    await add()
    expect(notifyNewSale).not.toHaveBeenCalled()
  })

  it("links the contact as the public form does (the organisation's master studio, exempt when new) and answers only what was typed", async () => {
    const res = await add({ phone: '087 123 4567' })
    expect(findOrCreateRaceContact).toHaveBeenCalledWith(expect.objectContaining({
      locationId: MASTER, email: 'sam@example.test', name: 'Sam Example', phone: '087 123 4567', insertFields: { automations_exempt: true },
    }))
    const body = await res.json()
    expect(Object.keys(body.data).sort()).toEqual(['duplicate', 'email', 'emailed', 'name', 'over_capacity', 'party_size', 'registered_at', 'registration_id'])
    expect(payments()[0].contact_phone).toBe('087 123 4567')
  })

  it('a phone that is given must be a phone; none is fine even where the event form requires one', async () => {
    seed({ events: [event({ phone_required: true })] })
    expect((await add({ phone: '12' })).status).toBe(400)
    expect(regs()).toHaveLength(0)
    expect((await add()).status).toBe(200)
  })

  it('works at an event taken off sale after it was published, and whose booking has closed', async () => {
    seed({ events: [event({ status: 'draft', submitted_at: '2019-12-01T00:00:00Z', race_date: '2020-01-01', registration_closes_at: '2019-12-31T00:00:00Z' })] })
    expect((await add()).status).toBe(200)
    expect(regs()).toHaveLength(1)
  })

  it.each([
    ['a draft that was never published', { status: 'draft' }],
    ['an event left rejected', { status: 'rejected', reviewed_at: '2019-12-01T00:00:00Z' }],
  ])('%s takes nobody: nothing is written and nothing is sent', async (_label, over) => {
    seed({ events: [event(over)] })
    const res = await add()
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ success: false, code: 'never_published', error: 'Publish this event before adding attendees.' })
    expect(writes()).toHaveLength(0)
    expect(findOrCreateRaceContact).not.toHaveBeenCalled()
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })

  it('a party takes the sizes the event allows, with unnamed places as guests of the lead', async () => {
    expect((await add({ party_size: 3 })).status).toBe(400)
    expect(regs()).toHaveLength(0)
    const res = await add({ party_size: 2, guests: [{ name: '' }] })
    expect(res.status).toBe(200)
    expect(db.tables.team_members.map((m) => [m.name, m.role])).toEqual([['Sam Example', 'captain'], ['Guest of Sam Example', 'member']])
    expect(db.tables.teams[0]).toMatchObject({ name: 'Sam Example', size: 2, race_event_id: E1 })
  })

  it('needs a time where the event has more than one, and refuses a time of another event', async () => {
    seed({ waves: [
      { id: W1, race_event_id: E1, start_time: '10:00:00', capacity: 5, display_order: 0 },
      { id: W2, race_event_id: E1, start_time: '12:00:00', capacity: 5, display_order: 1 },
    ] })
    const none = await add()
    expect(none.status).toBe(400)
    expect((await none.json()).code).toBe('wave_required')
    const wrong = await add({ wave_id: 'f0000000-0000-4000-8000-0000000000f9' })
    expect((await wrong.json()).code).toBe('invalid_wave')
    expect(regs()).toHaveLength(0)
    expect((await add({ wave_id: W2 })).status).toBe(200)
    expect(regs()[0].wave_id).toBe(W2)
  })
})

describe('POST /api/host/events/[id]/attendees: capacity', () => {
  const T = 'aa000000-0000-4000-8000-0000000000a1'
  const full = () => seed({
    teams: [{ id: T, location_id: ANCHOR, race_event_id: E1, name: 'Booked Pair', size: 2 }],
    registrations: [{ id: 'bb000000-0000-4000-8000-0000000000b1', race_event_id: E1, team_id: T, wave_id: W1, status: 'confirmed', looking_for_team: false, team_composition: 'all_non_members', registered_at: '2026-01-01T10:00:00Z' }],
  })

  it('a full event refuses, says so, and writes nothing', async () => {
    full()
    const res = await add()
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ success: false, code: 'over_capacity', spots_left: 0 })
    expect(body.error).toBe('This event is full. Adding this person puts it over its limit.')
    expect(regs()).toHaveLength(1)
    expect(payments()).toHaveLength(0)
    expect(findOrCreateRaceContact).not.toHaveBeenCalled()
  })

  it('a party too big for the places left is refused with the places left', async () => {
    seed({ waves: [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: 1, display_order: 0 }] })
    const res = await add({ party_size: 2 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.spots_left).toBe(1)
    expect(body.error).toBe('This event has 1 place left. Adding these 2 puts it over its limit.')
  })

  it('the host\'s explicit yes adds them anyway, and the payment row says the event went over', async () => {
    full()
    const res = await add({ confirm_over_capacity: true })
    expect(res.status).toBe(200)
    expect((await res.json()).data.over_capacity).toBe(true)
    expect(regs()).toHaveLength(2)
    expect(payments()[0].metadata.manual_entry.over_capacity).toBe(true)
  })

  it('`confirm_over_capacity: false` is not a yes', async () => {
    full()
    expect((await add({ confirm_over_capacity: false })).status).toBe(409)
  })

  it('a count that cannot be read is a refusal, never a silent pass', async () => {
    seed()
    db.errors.race_registrations = { select: { message: 'boom' } }
    const res = await add()
    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe('capacity_unknown')
    expect(payments()).toHaveLength(0)
  })

  it('an uncapped time takes anyone', async () => {
    seed({ waves: [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: null, display_order: 0 }] })
    expect((await add()).status).toBe(200)
  })
})

describe('POST /api/host/events/[id]/attendees: a double press', () => {
  it('returns the first entry and makes no second one', async () => {
    const first = await (await add()).json()
    const second = await add({ email: 'SAM@example.test ' })
    expect(second.status).toBe(200)
    const body = await second.json()
    expect(body.data).toMatchObject({ registration_id: first.data.registration_id, duplicate: true })
    expect(regs()).toHaveLength(1)
    expect(payments()).toHaveLength(1)
    expect(sendRaceConfirmations).toHaveBeenCalledTimes(1)
  })

  it('another email at the same event is a new entry', async () => {
    await add()
    const res = await add({ name: 'Alex Example', email: 'alex@example.test' })
    expect(res.status).toBe(200)
    expect((await res.json()).data.duplicate).toBe(false)
    expect(regs()).toHaveLength(2)
  })

  it('an identical press gets the first entry back under the name the first press stored', async () => {
    const first = await (await add({ name: 'Sam Example' })).json()
    const res = await add({ name: '  sam   EXAMPLE ' })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ registration_id: first.data.registration_id, duplicate: true, name: 'Sam Example', party_size: 1 })
    expect(regs()).toHaveLength(1)
  })

  it('the same email under a different name inside the window is a NEW entry (a parent adding two children)', async () => {
    const one = await (await add({ name: 'Kit Example', email: 'parent@example.test' })).json()
    const res = await add({ name: 'Robin Example', email: 'parent@example.test' })
    expect(res.status).toBe(200)
    const two = (await res.json()).data
    expect(two).toMatchObject({ duplicate: false, name: 'Robin Example' })
    expect(two.registration_id).not.toBe(one.data.registration_id)
    expect(regs()).toHaveLength(2)
    expect(payments().map((p) => p.contact_name)).toEqual(['Kit Example', 'Robin Example'])
    expect(sendRaceConfirmations).toHaveBeenCalledTimes(2)
  })

  it('the same person with another party size is not the same press', async () => {
    seed({ waves: [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: null, display_order: 0 }] })
    await add({ name: 'Kit Example', team_name: 'Kit and guest', party_size: 2 })
    const res = await add({ name: 'Robin Example', team_name: 'Kit and guest', party_size: 1 })
    expect((await res.json()).data.duplicate).toBe(false)
    expect(regs()).toHaveLength(2)
  })

  const outsideWindow = () => {
    payments()[0].created_at = new Date(Date.now() - 10 * 60_000).toISOString()
    db.tables.rate_limit_buckets.length = 0
  }

  it('a repeat of a STANDING entry (same email and name) after the window is refused in plain words', async () => {
    await add()
    outsideWindow()
    const res = await add()
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'already_registered', error: "Sam Example is already on this event's list with this email. Nobody was added." })
    expect(regs()).toHaveLength(1)
    expect(payments()).toHaveLength(1)
  })
})

describe('POST /api/host/events/[id]/attendees: a name that is taken never ends the add', () => {
  const open = () => seed({ waves: [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: null, display_order: 0 }] })
  const outsideWindow = () => {
    for (const p of payments()) p.created_at = new Date(Date.now() - 10 * 60_000).toISOString()
    db.tables.rate_limit_buckets.length = 0
  }

  it('someone whose entry was cancelled is added again, under the next free name, and the old entry is left alone', async () => {
    open()
    await add()
    const old = regs()[0]
    old.status = 'cancelled'
    const oldRoster = db.tables.team_members.filter((m) => m.team_id === old.team_id).map((m) => m.id)
    outsideWindow()
    const res = await add()
    expect(res.status).toBe(200)
    expect((await res.json()).data.duplicate).toBe(false)
    expect(regs()).toHaveLength(2)
    const fresh = regs()[1]
    expect(fresh).toMatchObject({ status: 'confirmed' })
    expect(fresh.team_id).not.toBe(old.team_id)
    expect(db.tables.teams.map((t) => t.name)).toEqual(['Sam Example', 'Sam Example 2'])
    expect(db.tables.team_members.filter((m) => m.team_id === old.team_id).map((m) => m.id)).toEqual(oldRoster)
    expect(old.status).toBe('cancelled')
  })

  it('a name held by a standing entry for a different person is not a refusal: the new entry gets a distinct name', async () => {
    open()
    await add({ name: 'Kit Example', email: 'parent@example.test', team_name: 'The Examples' })
    const first = regs()[0]
    const res = await add({ name: 'Robin Example', email: 'parent@example.test', team_name: 'The Examples' })
    expect(res.status).toBe(200)
    expect(regs()).toHaveLength(2)
    expect(regs()[1].team_id).not.toBe(first.team_id)
    expect(db.tables.teams.map((t) => t.name)).toEqual(['The Examples', 'The Examples 2'])
    // The first entry's roster is untouched.
    expect(db.tables.team_members.filter((m) => m.team_id === first.team_id).map((m) => m.name)).toEqual(['Kit Example'])
  })

  it('an add that fails gives its press lock back, so the corrected retry goes straight through', async () => {
    open()
    db.errors.race_payments = { insert: { message: 'boom' } }
    expect((await add()).status).toBe(500)
    expect(db.tables.rate_limit_buckets.filter((r) => r.bucket_key.startsWith('host-manual-entry-once:'))).toHaveLength(0)
    delete db.errors.race_payments
    const res = await add()
    expect(res.status).toBe(200)
    expect((await res.json()).data.duplicate).toBe(false)
    expect(regs()).toHaveLength(1)
  })

  it('a refused repeat gives its lock back too', async () => {
    open()
    await add()
    outsideWindow()
    expect((await add()).status).toBe(409)
    expect(db.tables.rate_limit_buckets.filter((r) => r.bucket_key.startsWith('host-manual-entry-once:'))).toHaveLength(0)
  })

  it('a roster that cannot be written leaves no entry, no payment row and no email, and frees the lock', async () => {
    open()
    db.errors.team_members = { insert: { message: 'boom' } }
    const res = await add()
    expect(res.status).toBe(500)
    expect((await res.json()).code).toBe('not_added')
    expect(regs()).toHaveLength(0)
    expect(payments()).toHaveLength(0)
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
    expect(db.tables.rate_limit_buckets.filter((r) => r.bucket_key.startsWith('host-manual-entry-once:'))).toHaveLength(0)
  })

  it('a press that arrives while the first is still being written is held, not written twice', async () => {
    // The first press has taken the claim but its payment row is not there yet.
    const realRpc = db.rpc
    db.rpc = async (name, args) => (name === 'rate_limit_hit' && args.p_key.startsWith('host-manual-entry-once:') ? { data: 2, error: null } : realRpc.call(db, name, args))
    const res = await add()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('in_progress')
    expect(regs()).toHaveLength(0)
  })

  it('is limited per host', async () => {
    const realRpc = db.rpc
    db.rpc = async (name, args) => (name === 'rate_limit_hit' && args.p_key === `host-manual-entry:${H1}` ? { data: 101, error: null } : realRpc.call(db, name, args))
    expect((await add()).status).toBe(429)
    expect(regs()).toHaveLength(0)
  })
})

describe('POST /api/host/events/[id]/attendees: "Email them their ticket"', () => {
  it('is on by default: the confirmation email goes, and the sequences a free booking starts are started', async () => {
    const res = await add()
    expect(sendRaceConfirmations).toHaveBeenCalledWith({ db, paymentId: payments()[0].id })
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledWith(regs()[0].id)
    expect(triggerSequencesForOrderStatus).toHaveBeenCalledTimes(1)
    expect((await res.json()).data.emailed).toBe(true)
  })

  it('unticked: no email and no sequence, and the entry is still made', async () => {
    const res = await add({ send_email: false })
    expect(res.status).toBe(200)
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
    expect(triggerSequencesForOrderStatus).not.toHaveBeenCalled()
    expect((await res.json()).data.emailed).toBe(false)
    expect(regs()).toHaveLength(1)
  })

  it('an email that did not go is reported, not hidden', async () => {
    sendRaceConfirmations.mockResolvedValueOnce({ sent: [], skipped: ['email:no_consent'], failed: [] })
    expect((await (await add()).json()).data.emailed).toBe(false)
    expect(regs()).toHaveLength(1)
  })

  it('takes them off the waitlist for this event', async () => {
    await add()
    expect(claimWaitlistByEmail).toHaveBeenCalledWith(db, { raceEventId: E1, email: 'sam@example.test', registrationId: regs()[0].id })
  })
})

describe('POST /api/host/events/[id]/attendees: a payment row that cannot be written', () => {
  it('takes the entry back out and says it was not added', async () => {
    db.errors.race_payments = { insert: { message: 'boom' } }
    const res = await add()
    expect(res.status).toBe(500)
    expect(regs()).toHaveLength(0)
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })
})
