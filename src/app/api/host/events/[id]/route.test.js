// HOSTSERIES.1 — GET/PUT /api/host/events/[id] with sessions[]: the GET
// hands the form HH:MM sessions; the PUT answers 409 when the sync refuses.
// HOSTAUTOPUB.1 — the PUT never changes the status (no re-review).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const W1 = 'f0000000-0000-4000-8000-0000000000f1'
let session
let db
let row
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/event-slug', async (importOriginal) => ({ ...(await importOriginal()), uniqueEventSlug: vi.fn(async (_db, base) => base) }))
vi.mock('@/lib/host-org-brand', () => ({ resolveHostOrgBrand: vi.fn(async () => ({ name: 'UN1T' })) }))
vi.mock('@/lib/event-sessions', async (importOriginal) => ({ ...(await importOriginal()), syncEventSessions: vi.fn(), judgeSessions: vi.fn() }))
vi.mock('@/lib/event-venue-studio', async (importOriginal) => ({ ...(await importOriginal()), judgeVenueStudio: vi.fn(async (_db, { venueLocationId }) => ({ ok: true, venueLocationId: venueLocationId ?? null })) }))

const { syncEventSessions, judgeSessions } = await import('@/lib/event-sessions')
const { GET, PUT, PATCH, DELETE } = await import('./route.js')

const props = () => ({ params: Promise.resolve({ id: E1 }) })
const BODY = {
  kind: 'workshop', name: 'Mobility', race_date: '2026-12-05', allowed_team_sizes: [1, 2],
  ticket_price_cents: 2500, venue_name: 'Studio 1',
  sessions: [{ id: W1, start_time: '10:00', capacity: 20 }],
}
const put = (body) => PUT(new Request(`https://crm.test/api/host/events/${E1}`, { method: 'PUT', body: JSON.stringify(body) }), props())

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: { id: 'h1', name: 'Run Club' } }
  row = {
    id: E1, host_id: 'h1', status: 'published', kind: 'workshop', name: 'Mobility', slug: 'studio-1-dec05-1000', race_date: '2026-12-05',
    allowed_team_sizes: [1, 2], non_member_fee_cents: 2500, venue_name: 'Studio 1', series_id: null,
    race_waves: [{ id: W1, start_time: '10:00:00', capacity: 20, label: null, display_order: 0 }],
  }
  db = fakeDb((q) => {
    if (q.table === 'race_events' && q.action === 'select') return { data: row, error: null }
    if (q.table === 'event_series') return { data: { id: q.ops.find((o) => o[0] === 'eq' && o[1] === 'id')?.[2], host_id: 'h1' }, error: null }
    return { data: null, error: null }
  })
  syncEventSessions.mockResolvedValue({ ok: true, waves: [] })
  judgeSessions.mockResolvedValue({ ok: true })
})

describe('GET /api/host/events/[id]', () => {
  it('returns sessions as HH:MM and the series id', async () => {
    const res = await GET(new Request('https://crm.test'), props())
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.data.sessions).toEqual([{ id: W1, start_time: '10:00', label: null, capacity: 20 }])
    expect(j.data.series_id).toBeNull()
  })
  it('404 for another host\'s event', async () => {
    row.host_id = 'h2'
    expect((await GET(new Request('https://crm.test'), props())).status).toBe(404)
  })
  it('returns registration_questions, and PUT writes them', async () => {
    row.registration_questions = [{ id: 'q-diet', label: 'Dietary needs', type: 'text', required: false, per: 'person' }]
    const j = await (await GET(new Request('https://crm.test'), props())).json()
    expect(j.data.registration_questions).toEqual(row.registration_questions)
    const res = await put({ ...BODY, registration_questions: [{ id: 'q-size', label: 'Size', type: 'text', required: false, per: 'entry' }] })
    expect(await res.json()).toEqual({ success: true, data: { id: E1, status: 'published' } })
    expect(db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload.registration_questions).toEqual([{ id: 'q-size', label: 'Size', type: 'text', required: false, per: 'entry' }])
  })
  it('returns duration_minutes and PUT writes it', async () => {
    row.duration_minutes = 90
    const j = await (await GET(new Request('https://crm.test'), props())).json()
    expect(j.data.duration_minutes).toBe(90)
    await put({ ...BODY, duration_minutes: 45 })
    expect(db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload.duration_minutes).toBe(45)
  })
  it('returns pricing_tiers', async () => {
    row.pricing_tiers = [{ id: 'a', name: 'Early bird', price_cents: 2500, capacity: 20 }]
    const j = await (await GET(new Request('https://crm.test'), props())).json()
    expect(j.data.pricing_tiers).toEqual(row.pricing_tiers)
  })
})

describe('PUT /api/host/events/[id]', () => {
  it('adding a session to a published event keeps it published and syncs both', async () => {
    const res = await put({ ...BODY, sessions: [...BODY.sessions, { start_time: '14:00', capacity: 10 }] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { id: E1, status: 'published' } })
    expect(syncEventSessions).toHaveBeenCalledTimes(1)
    expect(syncEventSessions.mock.calls[0][1]).toMatchObject({ eventId: E1, currentWaves: row.race_waves })
    expect(syncEventSessions.mock.calls[0][1].sessions).toHaveLength(2)
  })
  // HOSTAUTOPUB.1 — every edit that used to send a published event back to
  // review now applies straight away and leaves it published.
  const MATERIAL_EDITS = [
    ['the existing session\'s time', { sessions: [{ id: W1, start_time: '11:00', capacity: 20 }] }],
    ['the price', { ticket_price_cents: 3000 }],
    ['the date', { race_date: '2026-12-12' }],
    ['a pricing tier', { pricing_tiers: [{ id: 'a', name: 'Early bird', price_cents: 2500, capacity: 20 }] }],
    ['a longer duration', { duration_minutes: 600 }],
    ['a new session outside the old hours', { sessions: [...BODY.sessions, { start_time: '20:00', capacity: 10 }] }],
    // SHELLYEVENTS.1's studio move: now live at once (the studio's Shelly
    // timers follow the link). The org check still runs first.
    ['the studio it is held at', { venue_location_id: 'a0000000-0000-4000-8000-0000000000a1' }],
  ]
  for (const [what, patch] of MATERIAL_EDITS) {
    it(`changing ${what} on a published event keeps it published, with no review stamp`, async () => {
      const res = await put({ ...BODY, ...patch })
      expect(await res.json()).toEqual({ success: true, data: { id: E1, status: 'published' } })
      const update = db.queries.find((q) => q.table === 'race_events' && q.action === 'update')
      expect(update.payload).not.toHaveProperty('status')
      expect(update.payload).not.toHaveProperty('submitted_at')
      expect(update.payload).not.toHaveProperty('reviewed_at')
    })
  }
  it('a tier change writes the tiers', async () => {
    await put({ ...BODY, pricing_tiers: [{ id: 'a', name: 'Early bird', price_cents: 2500, capacity: 20 }] })
    const update = db.queries.find((q) => q.table === 'race_events' && q.action === 'update')
    expect(update.payload.pricing_tiers).toEqual([{ id: 'a', name: 'Early bird', price_cents: 2500, capacity: 20 }])
  })
  it('a studio move is still judged against the host\'s organisation and refused when not one of its studios', async () => {
    const { judgeVenueStudio } = await import('@/lib/event-venue-studio')
    judgeVenueStudio.mockResolvedValueOnce({ ok: false, error: 'invalid_venue_studio' })
    const res = await put({ ...BODY, venue_location_id: 'a0000000-0000-4000-8000-0000000000a9' })
    expect(res.status).toBe(400)
    expect(db.queries.some((q) => q.table === 'race_events' && q.action === 'update')).toBe(false)
  })
  it('a draft stays a draft on save (saving never publishes)', async () => {
    row.status = 'draft'
    const res = await put({ ...BODY, ticket_price_cents: 3000 })
    expect(await res.json()).toEqual({ success: true, data: { id: E1, status: 'draft' } })
    expect(db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload).not.toHaveProperty('status')
  })
  it('the host-only levers stay out of the write: the strict schema refuses them (400)', async () => {
    for (const key of ['member_pricing_enabled', 'create_in_glofox', 'shared', 'members_only', 'active', 'status']) {
      const res = await put({ ...BODY, [key]: true })
      expect(res.status, key).toBe(400)
    }
    expect(db.queries.some((q) => q.table === 'race_events' && q.action === 'update')).toBe(false)
  })
  it('writes series_id when the body carries it', async () => {
    await put({ ...BODY, series_id: 'd0000000-0000-4000-8000-0000000000d1' })
    const update = db.queries.find((q) => q.table === 'race_events' && q.action === 'update')
    expect(update.payload.series_id).toBe('d0000000-0000-4000-8000-0000000000d1')
  })
  it('refuses a series that belongs to another host (400 invalid_series), writing nothing', async () => {
    db = fakeDb((q) => {
      if (q.table === 'race_events' && q.action === 'select') return { data: row, error: null }
      if (q.table === 'event_series') return { data: { id: 'S9', host_id: 'h2' }, error: null }
      return { data: null, error: null }
    })
    const res = await put({ ...BODY, series_id: 'd0000000-0000-4000-8000-0000000000d9' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_series')
    expect(db.queries.some((q) => q.action === 'update')).toBe(false)
    expect(syncEventSessions).not.toHaveBeenCalled()
  })
  it('a refused sync is 409 with the lib\'s message, and the event row is NOT written', async () => {
    judgeSessions.mockResolvedValue({ ok: false, error: 'session_has_entries', session_time: '10:00', message: 'The 10:00 session has bookings, so it cannot be removed.' })
    const res = await put({ ...BODY, sessions: [{ start_time: '12:00', capacity: 5 }] })
    expect(res.status).toBe(409)
    const j = await res.json()
    expect(j).toMatchObject({ success: false, error: 'session_has_entries' })
    expect(j.message).toMatch(/10:00/)
    expect(db.queries.some((q) => q.table === 'race_events' && q.action === 'update')).toBe(false)
    expect(syncEventSessions).not.toHaveBeenCalled()
  })
  it('a swap refused by the judge never writes the event row', async () => {
    judgeSessions.mockResolvedValue({ ok: false, error: 'duplicate_session_time', message: 'Two sessions would share a start time.' })
    const res = await put({ ...BODY, sessions: [{ id: W1, start_time: '14:00', capacity: 20 }, { start_time: '10:00', capacity: 5 }] })
    expect(res.status).toBe(409)
    expect(db.queries.some((q) => q.table === 'race_events' && q.action === 'update')).toBe(false)
  })
  it('400 on the retired single-session keys', async () => {
    const res = await put({ ...BODY, session_capacity: 20 })
    expect(res.status).toBe(400)
  })
})

// HIREFEE.1 — once a hire fee row exists the host cannot move the event to another studio.
describe('PUT /api/host/events/[id] studio lock (HIREFEE.1)', () => {
  const S1 = 'a0000000-0000-4000-8000-0000000000a1'
  const S2 = 'a0000000-0000-4000-8000-0000000000a2'
  let fee
  beforeEach(() => {
    fee = { data: { id: 'fee1' }, error: null }
    row.venue_location_id = S1
    db = fakeDb((q) => {
      if (q.table === 'host_hire_fees') return fee
      if (q.table === 'race_events' && q.action === 'select') return { data: row, error: null }
      return { data: null, error: null }
    })
  })
  const wrote = () => db.queries.some((q) => q.table === 'race_events' && q.action === 'update')

  it('refuses a studio change with 409 studio_locked and writes nothing', async () => {
    const res = await put({ ...BODY, venue_location_id: S2 })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'studio_locked', message: 'The studio for this event is fixed. Ask the studio to change it.' })
    expect(wrote()).toBe(false)
    const read = db.queries.find((q) => q.table === 'host_hire_fees')
    expect(read.ops).toContainEqual(['eq', 'race_event_id', E1])
  })
  it('refuses clearing the studio too', async () => {
    expect((await put({ ...BODY, venue_location_id: null })).status).toBe(409)
    expect(wrote()).toBe(false)
  })
  it('accepts the stored studio repeated, and writes the other fields', async () => {
    const res = await put({ ...BODY, venue_location_id: S1, name: 'Mobility 2' })
    expect(res.status).toBe(200)
    expect(db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload.name).toBe('Mobility 2')
  })
  it('accepts a PUT that omits the studio, and writes the other fields', async () => {
    const res = await put({ ...BODY, name: 'Mobility 3' })
    expect(res.status).toBe(200)
    const payload = db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload
    expect(payload.name).toBe('Mobility 3')
    expect('venue_location_id' in payload).toBe(false)
  })
  it('allows the studio change when there is no fee row', async () => {
    fee = { data: null, error: null }
    const res = await put({ ...BODY, venue_location_id: S2 })
    expect(res.status).toBe(200)
    expect(db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload.venue_location_id).toBe(S2)
  })
  it('refuses a studio change when the fee row cannot be read, but saves other fields', async () => {
    fee = { data: null, error: { message: 'boom' } }
    const res = await put({ ...BODY, venue_location_id: S2 })
    expect(res.status).toBe(500)
    expect(wrote()).toBe(false)
    expect((await put({ ...BODY, venue_location_id: S1 })).status).toBe(200)
    expect((await put({ ...BODY, name: 'Other' })).status).toBe(200)
  })
})

// HIREFEE.1 — a fee row that records money (anything but pending or skipped)
// must outlive its event, so the delete is refused here (and by mig 896/900).
describe('DELETE /api/host/events/[id] keeps a venue hire fee on record (HIREFEE.1)', () => {
  let fees
  beforeEach(() => {
    row.status = 'draft'
    fees = { data: [], error: null }
    db = fakeDb((q) => {
      if (q.table === 'host_hire_fees') return fees
      if (q.table === 'race_registrations') return { count: 0, error: null }
      if (q.table === 'race_events' && q.action === 'select') return { data: row, error: null }
      return { data: null, error: null }
    })
  })
  const del = () => DELETE(new Request(`https://crm.test/api/host/events/${E1}`, { method: 'DELETE' }), props())
  const deleted = () => db.queries.some((q) => q.table === 'race_events' && q.action === 'delete')

  it('409s and deletes nothing when the event has a charged fee', async () => {
    fees = { data: [{ id: 'fee1', status: 'charged' }], error: null }
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This event has a venue hire fee on record and cannot be deleted.' })
    expect(deleted()).toBe(false)
    const read = db.queries.find((q) => q.table === 'host_hire_fees')
    expect(read.ops).toContainEqual(['eq', 'race_event_id', E1])
    expect(read.ops).toContainEqual(['or', 'status.not.in.(pending,skipped),attempts.neq.0,stripe_payment_intent_id.not.is.null'])
  })
  it.each([
    ['a skipped row that was attempted', { id: 'fee1', status: 'skipped', attempts: 2, stripe_payment_intent_id: null }],
    ['a pending row with a payment recorded', { id: 'fee1', status: 'pending', attempts: 0, stripe_payment_intent_id: 'pi_x' }],
  ])('409s up front, removes nothing and deletes nothing for %s', async (_, fee) => {
    fees = { data: [fee], error: null }
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This event has a venue hire fee on record and cannot be deleted.' })
    expect(db.queries.some((q) => q.table === 'host_hire_fees' && q.action === 'delete')).toBe(false)
    expect(deleted()).toBe(false)
  })
  it('deletes as before when the only fee row is pending', async () => {
    fees = { data: [{ id: 'fee1', status: 'pending', attempts: 0, stripe_payment_intent_id: null }], error: null }
    const res = await del()
    expect(res.status).toBe(200)
    expect(deleted()).toBe(true)
  })
  it('refuses the delete when the fee rows cannot be read', async () => {
    fees = { data: null, error: { message: 'boom' } }
    const res = await del()
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toMatch(/boom/)
    expect(deleted()).toBe(false)
  })
  it('a charge landing after the check: the database refuses the delete (HF001) and the answer is the same 409', async () => {
    db = fakeDb((q) => {
      if (q.table === 'host_hire_fees') return fees
      if (q.table === 'race_registrations') return { count: 0, error: null }
      if (q.table === 'race_events' && q.action === 'delete') return { data: null, error: { code: 'HF001', message: 'host_hire_fees: a venue hire fee with money recorded (status charging) cannot be deleted' } }
      if (q.table === 'race_events') return { data: row, error: null }
      return { data: null, error: null }
    })
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This event has a venue hire fee on record and cannot be deleted.' })
  })

  // HIREFEE.2 — mig 900: the fee key is RESTRICT, so the route removes the
  // event's rows that record nothing (pending, skipped) itself, then the event.
  it("removes the event's pending and skipped fee rows, then deletes the event", async () => {
    expect((await del()).status).toBe(200)
    const removal = db.queries.find((q) => q.table === 'host_hire_fees' && q.action === 'delete')
    expect(removal).toBeTruthy()
    expect(removal.ops).toContainEqual(['eq', 'race_event_id', E1])
    expect(removal.ops).toContainEqual(['in', 'status', ['pending', 'skipped']])
    expect(removal.ops).toContainEqual(['eq', 'attempts', 0])
    expect(removal.ops).toContainEqual(['is', 'stripe_payment_intent_id', null])
    const eventDelete = db.queries.findIndex((q) => q.table === 'race_events' && q.action === 'delete')
    expect(db.queries.indexOf(removal)).toBeLessThan(eventDelete)
  })
  it('a failed fee row removal fails the request and deletes no event', async () => {
    db = fakeDb((q) => {
      if (q.table === 'host_hire_fees' && q.action === 'delete') return { data: null, error: { message: 'boom', code: 'XX000' } }
      if (q.table === 'host_hire_fees') return fees
      if (q.table === 'race_registrations') return { count: 0, error: null }
      if (q.table === 'race_events' && q.action === 'select') return { data: row, error: null }
      return { data: null, error: null }
    })
    const res = await del()
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toMatch(/boom/)
    expect(deleted()).toBe(false)
  })
  it('a fee row made after the removal: the foreign key refuses (23503) and the answer is the same 409', async () => {
    db = fakeDb((q) => {
      if (q.table === 'host_hire_fees') return fees
      if (q.table === 'race_registrations') return { count: 0, error: null }
      if (q.table === 'race_events' && q.action === 'delete') return { data: null, error: { code: '23503', message: 'update or delete on table "race_events" violates foreign key constraint "host_hire_fees_race_event_id_fkey" on table "host_hire_fees"' } }
      if (q.table === 'race_events') return { data: row, error: null }
      return { data: null, error: null }
    })
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This event has a venue hire fee on record and cannot be deleted.' })
  })
})

// EVENTFORM.1 — whether signup requires a phone (race_events.phone_required, mig 920).
describe('host event: the phone setting', () => {
  const updated = () => db.queries.find((q) => q.table === 'race_events' && q.action === 'update').payload
  it('GET reads the column by name and returns it', async () => {
    row.phone_required = true
    const res = await GET(new Request('https://crm.test'), props())
    expect((await res.json()).data.phone_required).toBe(true)
    const read = db.queries.find((q) => q.table === 'race_events' && q.action === 'select')
    expect(read.ops.find((o) => o[0] === 'select')[1]).toMatch(/\bphone_required\b/)
  })
  it('PUT writes the switch either way', async () => {
    expect((await put({ ...BODY, phone_required: false })).status).toBe(200)
    expect(updated().phone_required).toBe(false)
    db.queries.length = 0
    expect((await put({ ...BODY, phone_required: true })).status).toBe(200)
    expect(updated().phone_required).toBe(true)
  })
  it('a body that does not state it leaves the stored setting alone', async () => {
    expect((await put(BODY)).status).toBe(200)
    expect(updated()).not.toHaveProperty('phone_required')
  })
})

// HOSTAPP.1 — the staff app sends only what changed.
describe('PATCH /api/host/events/[id]', () => {
  const patch = (body) => PATCH(new Request(`https://crm.test/api/host/events/${E1}`, { method: 'PATCH', body: JSON.stringify(body) }), props())
  const saved = () => db.queries.find((q) => q.table === 'race_events' && q.action === 'update')?.payload

  it('keeps everything the body does not name', async () => {
    Object.assign(row, {
      description: 'Two hours.', registration_opens_at: '2026-11-01T09:00:00+00:00', registration_closes_at: null, duration_minutes: 90, phone_required: true, accent_hex: '#112233',
      hero_image_url: 'https://files.example.test/hero.jpg', venue_address: 'Main Street', venue_location_id: 'a0000000-0000-4000-8000-0000000000a1', series_id: 'a0000000-0000-4000-8000-0000000000a9',
      pricing_tiers: [{ id: 'a', name: 'Early bird', price_cents: 1500, capacity: 20 }],
      registration_questions: [{ id: 'q-diet', label: 'Dietary needs', type: 'text', required: false, per: 'person' }],
      reminder_email_subject: 'See you soon', rating_email_intro: 'How was it?',
    })
    const res = await patch({ name: 'Mobility for runners' })
    expect(res.status).toBe(200)
    expect(saved()).toMatchObject({
      name: 'Mobility for runners', kind: 'workshop', description: 'Two hours.', race_date: '2026-12-05', non_member_fee_cents: 2500, duration_minutes: 90,
      registration_opens_at: '2026-11-01T09:00:00.000Z', registration_closes_at: null, accent_hex: '#112233', hero_image_url: row.hero_image_url,
      pricing_tiers: [{ id: 'a', name: 'Early bird', price_cents: 1500, capacity: 20 }],
      registration_questions: [{ id: 'q-diet', label: 'Dietary needs', type: 'text', required: false, per: 'person' }],
      venue_name: 'Studio 1', venue_address: 'Main Street', reminder_email_subject: 'See you soon', rating_email_intro: 'How was it?',
    })
    for (const key of ['venue_location_id', 'series_id', 'phone_required']) expect(saved()).not.toHaveProperty(key)
    expect(syncEventSessions.mock.calls[0][1].sessions).toEqual([{ id: W1, start_time: '10:00', label: null, capacity: 20 }])
  })
  it('writes what it does name, a cleared field included', async () => {
    row.description = 'Old'
    await patch({ description: null, ticket_price_cents: 0, sessions: [{ id: W1, start_time: '11:00', capacity: 5 }] })
    expect(saved()).toMatchObject({ description: null, non_member_fee_cents: 0 })
    expect(syncEventSessions.mock.calls[0][1].sessions).toEqual([{ id: W1, start_time: '11:00', capacity: 5 }])
  })
  it.each([['a studio-only field', { member_pricing_enabled: true }], ['the status', { status: 'published' }], ['a list', []]])('refuses %s and writes nothing', async (_n, body) => {
    expect((await patch(body)).status).toBe(400)
    expect(saved()).toBeUndefined()
  })
  it('404 for another host\'s event, 401 signed out', async () => {
    row.host_id = 'h2'
    expect((await patch({ name: 'x' })).status).toBe(404)
    session = null
    expect((await patch({ name: 'x' })).status).toBe(401)
    expect(saved()).toBeUndefined()
  })
})
