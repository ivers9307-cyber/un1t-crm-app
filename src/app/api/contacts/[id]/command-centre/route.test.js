// Route-level tests for GET /api/contacts/[id]/command-centre.
//
// Coverage:
//   - 401 when no user
//   - 404 when the contact doesn't exist
//   - 404 when the contact is in a different location (IDOR)
//   - base scope keeps the original bundle shape (no drawer keys), plus
//     the INBOX-REDESIGN.4.1 `signals` + `latestNote` triage fields
//   - signals: 'overdue' (+ arrears) wins when the contact has an open
//     PAST_DUE invoice, proving arrears is resolved BEFORE churn classifies
//   - signals: an 'active' member tripping a churn-radar signal scores
//     as at-risk with a label + tier
//   - ?scope=drawer adds notes / sequences / wa / composer_templates /
//     permissions; wa.window_open derives from window_expires_at
//   - whatsapp_templates only queried when the caller holds `whatsapp`
//   - HATCHPIPE.2 — `un1t_billing` (loadUn1tBilling, Task 12) runs inside the
//     same Promise.all, ships EUR-only `arrears_cents` and the overdue
//     studios, and an un1t.online overdue sets churnLabel 'Payment overdue'
//   - TIMELINEZONE.1 — ?scope=drawer carries `studio_zones`: the zone of the
//     contact's studio and of every studio a note or activity was filed at
//   - MOBILE-CONTACTS.1 — the drawer's `permissions.edit` is the PUT route's
//     own decision (canEditContact), by role, relationship studio and lens

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(),
  assertLocationAccess: (user, locationId) => {
    if (!user) return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 })
    if (!locationId) return null
    const allowed = (user.locations || []).some((l) => l.id === locationId)
    if (!allowed) return new Response(JSON.stringify({ success: false, error: 'Forbidden' }), { status: 403 })
    return null
  },
}))

vi.mock('@/lib/permissions', () => {
  // ROLESWEEP.1c — the route asks the any-location pre-check and the
  // at-the-target decision; both follow this file's switch below.
  const hasPermission = vi.fn(() => false)
  return {
    hasPermission,
    hasPermissionAtAnyLocation: (u, k) => hasPermission(u, k),
    hasPermissionForLocation: (u, _loc, k) => hasPermission(u, k),
    // The drawer flags accept the web OR the mobile toggle (contact-page-gates);
    // the mobile half is off here so this file's web switch decides.
    hasMobilePermissionForLocation: () => false,
    hasMobilePermissionAtAnyLocation: () => false,
  }
})

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/contact-un1t-billing', () => ({ loadUn1tBilling: vi.fn() }))
// CARDLENS-M.1 — the crossover half of the gate (a contact_studios row at one
// of the caller's studios). Off unless a test says otherwise.
vi.mock('@/lib/contact-crossovers', () => ({ canViewContact: vi.fn() }))
// CARDLENS-M.2 / M.3 — the phone extras (own tests in contact-phone-extras.test.js).
const PHONE_EXTRAS = { glofox_card: { mode: 'linked', studio_name: 'UN1T Stillorgan' }, studio_tags: { loc1: 'Stillorgan', h: 'Hatch Street' }, glofox_note_push: true }
// The loader is mocked; the lens (CARDLENS-M.6) is the real one, fed by the
// studio rows a test puts on studioRowsForTest.
let studioRowsForTest = []
vi.mock('@/lib/contact-phone-extras', async () => {
  const actual = await vi.importActual('@/lib/contact-phone-extras')
  return {
    phoneActingLens: actual.phoneActingLens,
    loadPhoneContactExtras: vi.fn(async () => ({ ...PHONE_EXTRAS, studioRows: studioRowsForTest })),
  }
})

import { GET } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { loadUn1tBilling } from '@/lib/contact-un1t-billing'
import { canViewContact } from '@/lib/contact-crossovers'
import { resetLocationZoneCache } from '@/lib/location-time'

const NO_BILLING = { studios: [], overdue: false, arrearsCentsByCurrency: {}, amountUnreported: false, amountNotEur: false }

const USER = { id: 'u1', locations: [{ id: 'loc1' }] }
const CONTACT = { id: 'c1', location_id: 'loc1', name: 'Emma Byrne' }

// Generic awaitable query-chain mock: every builder method returns the
// chain; awaiting it resolves the table's canned result.
function chain(result) {
  const c = {}
  for (const m of ['select', 'eq', 'in', 'order', 'limit', 'range']) c[m] = vi.fn(() => c)
  c.maybeSingle = vi.fn(() => Promise.resolve(result))
  c.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  return c
}

function mockDb(results) {
  const queried = []
  return {
    __queried: queried,
    from: vi.fn((table) => {
      queried.push(table)
      return chain(results[table] ?? { data: [], error: null })
    }),
  }
}

function req(query = '') {
  return new Request(`https://example.com/api/contacts/c1/command-centre${query}`)
}
const props = { params: Promise.resolve({ id: 'c1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  hasPermission.mockReturnValue(false)
  loadUn1tBilling.mockResolvedValue(NO_BILLING)
  canViewContact.mockResolvedValue(false)
  studioRowsForTest = []
  resetLocationZoneCache()
})

describe('GET /api/contacts/[id]/command-centre', () => {
  it('401 when unauthenticated', async () => {
    getCurrentUser.mockResolvedValue(null)
    const res = await GET(req(), props)
    expect(res.status).toBe(401)
  })

  it('404 when the contact does not exist', async () => {
    getCurrentUser.mockResolvedValue(USER)
    createServerClient.mockReturnValue(mockDb({ contacts: { data: null, error: null } }))
    const res = await GET(req(), props)
    expect(res.status).toBe(404)
  })

  it('404 (not 403) when the contact is in another location', async () => {
    getCurrentUser.mockResolvedValue(USER)
    createServerClient.mockReturnValue(mockDb({
      contacts: { data: { ...CONTACT, location_id: 'other' }, error: null },
    }))
    const res = await GET(req(), props)
    expect(res.status).toBe(404)
  })

  it('CARDLENS-M.1: a crossover viewer (relationship row at their studio) gets the bundle, minus the Book tab and with every flag off', async () => {
    getCurrentUser.mockResolvedValue({ id: 'u2', locations: [{ id: 'hatch' }] })
    canViewContact.mockResolvedValue(true)
    // This file's permission mock ignores the studio; the real at-the-contact
    // decision for a non-member is false, which tests/role-sweep pins.
    const db = mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [{ id: 'a1' }], error: null },
      event_types: { data: [{ id: 'et1' }], error: null },
      notes: { data: [{ id: 'n1', content: 'x', created_at: '2026-10-20T10:00:00Z' }], error: null },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req('?scope=drawer'), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(canViewContact).toHaveBeenCalledWith(db, expect.objectContaining({ id: 'u2' }), CONTACT)
    expect(j.activities).toHaveLength(1)
    expect(j.notes).toHaveLength(1)
    expect(j.event_types).toEqual([])
    expect(db.__queried).not.toContain('event_types')
    expect(j.permissions).toEqual({ whatsapp: false, email: false, kudos: false, note: false, task: false, cancel_form: false, edit: false })
    expect(j.composer_templates).toEqual([])
    expect(j.glofox_card).toEqual(PHONE_EXTRAS.glofox_card)
    expect(j.studio_tags).toEqual(PHONE_EXTRAS.studio_tags)
    expect(j.glofox_note_push).toBe(true)
  })

  it('CARDLENS-M.1: a member of the contact\'s studio never needs the crossover probe', async () => {
    getCurrentUser.mockResolvedValue(USER)
    createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
    const res = await GET(req(), props)
    expect(res.status).toBe(200)
    expect(canViewContact).not.toHaveBeenCalled()
  })

  describe('CARDLENS-M.6 — ?studio= (the staff phone\'s acting studio)', () => {
    const HATCH_ROW = { location_id: 'hatch', location: { name: 'UN1T Hatch Street', membership_source: 'un1t_online' } }
    const PRIMARY_ROW = { location_id: 'loc1', location: { name: 'UN1T Stillorgan', membership_source: 'glofox' } }
    const coach = { id: 'u3', locations: [{ id: 'hatch' }], activeLocation: { id: 'hatch' } }

    it('default lens for a Hatch coach on a Stillorgan-primary Hatch member: acts at Hatch, flags judged there', async () => {
      getCurrentUser.mockResolvedValue(coach)
      canViewContact.mockResolvedValue(true)
      hasPermission.mockReturnValue(true)
      studioRowsForTest = [PRIMARY_ROW, HATCH_ROW]
      createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
      const j = await (await GET(req('?scope=drawer&studio=default'), props)).json()
      expect(j.lens).toBe('studio')
      expect(j.acting_studio).toEqual({ location_id: 'hatch', name: 'UN1T Hatch Street', platform: 'un1t_online' })
      expect(j.studio_options).toEqual([{ location_id: 'hatch', name: 'UN1T Hatch Street', platform: 'un1t_online', primary: false }])
      expect(j.permissions.whatsapp).toBe(true)
      expect(j.permissions.note).toBe(true)
      // A note filed at Hatch is never copied into Glofox (CARDLENS.5).
      expect(j.glofox_note_push).toBe(false)
    })

    it('without a studio param the primary judges, as before (older phones, the pipeline drawer)', async () => {
      getCurrentUser.mockResolvedValue(coach)
      canViewContact.mockResolvedValue(true)
      hasPermission.mockReturnValue(true)
      studioRowsForTest = [PRIMARY_ROW, HATCH_ROW]
      createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
      const j = await (await GET(req('?scope=drawer'), props)).json()
      expect(j.lens).toBe('legacy')
      expect(j.acting_studio.location_id).toBe('loc1')
      expect(j.glofox_note_push).toBe(true)
    })

    it('studio=all acts nowhere: every studio action off', async () => {
      getCurrentUser.mockResolvedValue({ ...USER, activeLocation: { id: 'loc1' } })
      hasPermission.mockReturnValue(true)
      studioRowsForTest = [PRIMARY_ROW]
      const db = mockDb({ contacts: { data: CONTACT, error: null } })
      createServerClient.mockReturnValue(db)
      const j = await (await GET(req('?scope=drawer&studio=all'), props)).json()
      expect(j.lens).toBe('all')
      expect(j.acting_studio).toBeNull()
      expect(j.permissions).toMatchObject({ whatsapp: false, email: false, note: false, task: false, cancel_form: false })
      expect(db.__queried).not.toContain('whatsapp_conversations')
      expect(db.__queried).not.toContain('whatsapp_templates')
    })
  })

  it('base scope keeps the original bundle shape, plus triage signals', async () => {
    getCurrentUser.mockResolvedValue(USER)
    const db = mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [{ id: 'a1' }], error: null },
      event_types: { data: [{ id: 'et1' }], error: null },
      notes: {
        data: [{ content: 'Called about renewal', created_at: '2026-07-20T10:00:00.000Z' }],
        error: null,
      },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req(), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j).toMatchObject({ success: true, contact: { id: 'c1' } })
    expect(j.activities).toHaveLength(1)
    expect(j.event_types).toHaveLength(1)
    // Drawer-only keys (the full notes list, wa window) still stay off the
    // base bundle — only DRAWER.2's ?scope=drawer branch adds those.
    expect(j.notes).toBeUndefined()
    expect(j.wa).toBeUndefined()
    // INBOX-REDESIGN.4.1 — signals + latestNote DO ship in the base bundle
    // (that's the point: the inbox panel gets them without ?scope=drawer),
    // so the base path now queries `notes` too (for latestNote only — a
    // single row, distinct from the drawer's full notes list).
    expect(db.__queried).toContain('notes')
    expect(j.signals).toEqual({
      churnClass: 'out',
      churnLabel: null,
      churnTier: null,
      arrearsCents: 0,
      arrearsCount: 0,
      visits30: 0,
      lastAttendedAt: null,
    })
    // NOTEAUTHOR.1 — and whether a person left it (here: nobody recorded who).
    expect(j.latestNote).toEqual({ content: 'Called about renewal', created_at: '2026-07-20T10:00:00.000Z', leftByPerson: false })
  })

  // NOTEAUTHOR.1 — the inbox panel's Notes block highlights a note a person
  // left. The route says which by the one rule (noteLeftByPerson); the author
  // itself stays on the server. PostgREST returns only the columns a read
  // names, and so does this notes source: a read that forgets `author` fails
  // here rather than in production.
  describe('latestNote says whether a person left it', () => {
    function projectingNotes(rows) {
      let cols = '*'
      const c = {}
      for (const m of ['eq', 'order', 'limit', 'range']) c[m] = vi.fn(() => c)
      c.select = vi.fn((s) => { cols = s; return c })
      const project = (r) => (cols === '*' ? r : Object.fromEntries(
        cols.split(',').map((k) => k.trim()).filter((k) => k in r).map((k) => [k, r[k]]),
      ))
      c.then = (resolve, reject) => Promise.resolve({ data: rows.map(project), error: null }).then(resolve, reject)
      return c
    }
    async function latestNoteFor(author) {
      getCurrentUser.mockResolvedValue(USER)
      const db = mockDb({ contacts: { data: CONTACT, error: null } })
      const base = db.from
      const note = { id: 'n1', contact_id: 'c1', content: 'Rang back, booked in.', created_at: '2026-12-01T10:00:00.000Z', location_id: 'loc1', author }
      db.from = vi.fn((table) => (table === 'notes' ? projectingNotes([note]) : base(table)))
      createServerClient.mockReturnValue(db)
      return (await (await GET(req(), props)).json()).latestNote
    }

    it('a note a signed-in staff member typed: yes', async () => {
      expect(await latestNoteFor('staff')).toEqual({ content: 'Rang back, booked in.', created_at: '2026-12-01T10:00:00.000Z', leftByPerson: true })
    })

    it.each([
      ["Mia's note", 'mia'],
      ['a note code wrote', 'system'],
      ['a note with no recorded author', null],
    ])('%s: no, and nothing else about the author leaves the server', async (_name, author) => {
      expect(await latestNoteFor(author)).toEqual({ content: 'Rang back, booked in.', created_at: '2026-12-01T10:00:00.000Z', leftByPerson: false })
    })
  })

  it('signals: an open PAST_DUE invoice classifies as overdue (arrears resolved before churn)', async () => {
    getCurrentUser.mockResolvedValue(USER)
    const MEMBER = { id: 'c1', location_id: 'loc1', name: 'Jay Byrne', glofox_membership_status: 'member' }
    const db = mockDb({
      contacts: { data: MEMBER, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
      // loadContactArrears fires two glofox_invoices reads (PAST_DUE, then
      // PAID); this table-keyed mock returns the SAME canned rows for both.
      // Omitting glofox_user_id keeps nettedOutByRetry (src/lib/glofox-
      // arrears.js) from matching the row against "itself" as a settled
      // retry — see that module's member-keyed matching — so it survives
      // netting and lands in arrears as a real PAST_DUE debt.
      glofox_invoices: {
        data: [{ id: 'inv1', contact_id: 'c1', amount_cents: 6000, invoice_date: '2026-07-01' }],
        error: null,
      },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req(), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    // The route can only reach 'overdue' here because arrears (loadContactArrears)
    // was awaited to completion BEFORE churnCtx/classifyContact ran — proving
    // the arrears-before-churn ordering the route relies on actually holds.
    expect(j.signals).toMatchObject({
      churnClass: 'overdue',
      churnLabel: 'Payment overdue',
      churnTier: null,
      arrearsCents: 6000,
      arrearsCount: 1,
    })
  })

  it('signals: an active member tripping a churn-radar signal scores as at risk', async () => {
    getCurrentUser.mockResolvedValue(USER)
    const goneQuietAt = new Date(Date.now() - 20 * 86_400_000).toISOString()
    const MEMBER = {
      id: 'c1',
      location_id: 'loc1',
      name: 'Sam Byrne',
      glofox_membership_status: 'member',
      glofox_membership_type: 'time',
      last_attended_at: goneQuietAt,
      total_attended_30d: 0,
      total_attended_7d: 0,
      total_noshow_30d: 0,
    }
    const db = mockDb({
      contacts: { data: MEMBER, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req(), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.signals.churnClass).toBe('active')
    expect(j.signals.churnLabel).toBe('At risk')
    expect(j.signals.churnTier).toBe('low')
    expect(j.signals.arrearsCents).toBe(0)
    expect(j.signals.arrearsCount).toBe(0)
    expect(j.signals.lastAttendedAt).toBe(goneQuietAt)
  })

  it('loadUn1tBilling joins the Promise.all: with billing held pending, its sibling reads are already issued', async () => {
    getCurrentUser.mockResolvedValue(USER)
    const db = mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    })
    createServerClient.mockReturnValue(db)
    // Billing never settles until released. If the route awaited it before (or
    // instead of) the Promise.all, the activities / event_types reads would not
    // have been issued by now.
    let releaseBilling
    loadUn1tBilling.mockReturnValue(new Promise((resolve) => {
      releaseBilling = () => resolve({
        studios: [
          { locationId: 'loc1', locationName: 'Hatch', pastDues: [{ since: '2026-10-01', amountCents: 4500, currency: 'EUR' }] },
          { locationId: 'loc2', locationName: 'Other', pastDues: [] },
          { locationId: 'loc3', locationName: 'Third', pastDues: [{ since: '2026-09-20', amountCents: 1000, currency: 'GBP' }] },
        ],
        overdue: true,
        arrearsCentsByCurrency: { EUR: 4500, GBP: 1000 },
        amountUnreported: true,
        amountNotEur: true,
      })
    }))

    const pending = GET(req(), props)
    await new Promise((r) => setTimeout(r, 0))
    expect(loadUn1tBilling).toHaveBeenCalledTimes(1)
    expect(loadUn1tBilling).toHaveBeenCalledWith(db, USER, 'c1')
    expect(db.__queried).toContain('activities')
    expect(db.__queried).toContain('event_types')
    releaseBilling()
    const res = await pending
    const j = await res.json()

    expect(res.status).toBe(200)
    // Only studios with a past-due row, and EUR alone in arrears_cents.
    expect(j.un1t_billing).toEqual({
      overdue: true,
      arrears_cents: 4500,
      amount_unreported: true,
      amount_not_eur: true,
      studios: [
        { location_id: 'loc1', since: '2026-10-01' },
        { location_id: 'loc3', since: '2026-09-20' },
      ],
    })
    expect(j.signals.churnLabel).toBe('Payment overdue')
  })

  it('a studio with several overdue rows reports its earliest since once', async () => {
    getCurrentUser.mockResolvedValue(USER)
    createServerClient.mockReturnValue(mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    }))
    loadUn1tBilling.mockResolvedValue({
      studios: [{ locationId: 'loc1', locationName: 'Hatch', pastDues: [
        { since: '2026-10-05T09:00:00Z', amountCents: 4500, currency: 'EUR' },
        { since: null, amountCents: null, currency: null },
        { since: '2026-09-20T09:00:00Z', amountCents: 1000, currency: 'EUR' },
      ] }],
      overdue: true,
      arrearsCentsByCurrency: { EUR: 5500 },
      amountUnreported: true,
      amountNotEur: false,
    })
    const j = await (await GET(req(), props)).json()
    expect(j.un1t_billing).toEqual({
      overdue: true,
      arrears_cents: 5500,
      amount_unreported: true,
      amount_not_eur: false,
      studios: [{ location_id: 'loc1', since: '2026-09-20T09:00:00Z' }],
    })
  })

  it('overdue with null amount → churnLabel Payment overdue, arrears_cents 0', async () => {
    getCurrentUser.mockResolvedValue(USER)
    createServerClient.mockReturnValue(mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    }))
    loadUn1tBilling.mockResolvedValue({
      studios: [{ locationId: 'loc1', locationName: 'Hatch', pastDues: [{ since: '2026-10-01', amountCents: null, currency: null }] }],
      overdue: true,
      arrearsCentsByCurrency: {},
      amountUnreported: true,
      amountNotEur: false,
    })
    const res = await GET(req(), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.un1t_billing).toEqual({
      overdue: true,
      arrears_cents: 0,
      amount_unreported: true,
      amount_not_eur: false,
      studios: [{ location_id: 'loc1', since: '2026-10-01' }],
    })
    expect(j.signals.churnLabel).toBe('Payment overdue')
  })

  it('no un1t billing → un1t_billing { overdue:false, arrears_cents:0, studios:[] } and churnLabel as before', async () => {
    getCurrentUser.mockResolvedValue(USER)
    const goneQuietAt = new Date(Date.now() - 20 * 86_400_000).toISOString()
    createServerClient.mockReturnValue(mockDb({
      contacts: {
        data: {
          id: 'c1',
          location_id: 'loc1',
          name: 'Sam Byrne',
          glofox_membership_status: 'member',
          glofox_membership_type: 'time',
          last_attended_at: goneQuietAt,
          total_attended_30d: 0,
          total_attended_7d: 0,
          total_noshow_30d: 0,
        },
        error: null,
      },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    }))
    const res = await GET(req(), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.un1t_billing).toEqual({ overdue: false, arrears_cents: 0, amount_unreported: false, amount_not_eur: false, studios: [] })
    // The Glofox-side label and tier are untouched.
    expect(j.signals.churnLabel).toBe('At risk')
    expect(j.signals.churnTier).toBe('low')
  })

  it('un1t overdue on a Glofox medium-tier contact takes the Glofox overdue class, label and tier; not overdue leaves all three as before', async () => {
    getCurrentUser.mockResolvedValue(USER)
    // 35 days quiet = an escalated "gone quiet" signal = medium tier.
    const MEDIUM = {
      id: 'c1',
      location_id: 'loc1',
      name: 'Pat Byrne',
      glofox_membership_status: 'member',
      glofox_membership_type: 'time',
      last_attended_at: new Date(Date.now() - 35 * 86_400_000).toISOString(),
      total_attended_30d: 0,
      total_attended_7d: 0,
      total_noshow_30d: 0,
    }
    const seed = () => createServerClient.mockReturnValue(mockDb({
      contacts: { data: MEDIUM, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    }))

    seed()
    const before = await (await GET(req(), props)).json()
    expect(before.signals).toMatchObject({ churnClass: 'active', churnLabel: 'At risk · Medium', churnTier: 'medium' })

    seed()
    loadUn1tBilling.mockResolvedValue({
      studios: [{ locationId: 'loc1', locationName: 'Hatch', pastDues: [{ since: '2026-10-01', amountCents: 4500, currency: 'EUR' }] }],
      overdue: true,
      arrearsCentsByCurrency: { EUR: 4500 },
    })
    const overdue = await (await GET(req(), props)).json()
    // Exactly what a Glofox "Payment overdue" contact gets (see the PAST_DUE test).
    expect(overdue.signals).toMatchObject({ churnClass: 'overdue', churnLabel: 'Payment overdue', churnTier: null })
  })

  it('?scope=drawer adds notes, sequences, wa window and permissions', async () => {
    getCurrentUser.mockResolvedValue(USER)
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const db = mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
      notes: { data: [{ id: 'n1' }], error: null },
      sequence_enrollments: { data: [{ id: 's1' }], error: null },
      whatsapp_conversations: { data: [{ id: 'w1', window_expires_at: future }], error: null },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req('?scope=drawer'), props)
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.notes).toHaveLength(1)
    expect(j.sequences).toHaveLength(1)
    expect(j.wa).toMatchObject({ window_open: true, window_expires_at: future })
    expect(j.permissions).toMatchObject({ whatsapp: false, email: false, kudos: false, note: false })
    // no `whatsapp` permission → template table never touched
    expect(db.__queried).not.toContain('whatsapp_templates')
    expect(j.composer_templates).toEqual([])
  })

  // TIMELINEZONE.1 — the drawer's Timeline writes each row's time on the clock
  // of the studio the row was filed at (a row with no studio: the contact's
  // home studio). The drawer fetches its rows in the browser, so the zones come
  // with them: one map, location id → zone.
  describe('TIMELINEZONE.1 — ?scope=drawer carries the zones its Timeline is written in', () => {
    const drawerDb = (extra = {}) => mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [{ id: 'a1', location_id: 'loc-ny' }, { id: 'a2', location_id: null }], error: null },
      notes: { data: [{ id: 'n1', location_id: 'loc1' }, { id: 'n2', location_id: 'loc-tokyo' }], error: null },
      ...extra,
    })

    it("the contact's studio and every studio a note or an activity was filed at", async () => {
      // The viewer's own studio answers from the session; the rest is one read.
      getCurrentUser.mockResolvedValue({ id: 'u1', locations: [{ id: 'loc1', timezone: 'Europe/Dublin' }] })
      const db = drawerDb({
        locations: { data: [{ id: 'loc-ny', timezone: 'America/New_York' }, { id: 'loc-tokyo', timezone: 'Asia/Tokyo' }], error: null },
      })
      createServerClient.mockReturnValue(db)
      const j = await (await GET(req('?scope=drawer'), props)).json()
      expect(j.studio_zones).toEqual({ loc1: 'Europe/Dublin', 'loc-ny': 'America/New_York', 'loc-tokyo': 'Asia/Tokyo' })
    })

    it("a contact with no rows still gets its own studio's zone", async () => {
      getCurrentUser.mockResolvedValue({ id: 'u1', locations: [{ id: 'loc1', timezone: 'America/New_York' }] })
      createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
      const j = await (await GET(req('?scope=drawer'), props)).json()
      expect(j.studio_zones).toEqual({ loc1: 'America/New_York' })
    })

    it("zones that cannot be read fall back to the platform's, and the drawer still gets its bundle", async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      getCurrentUser.mockResolvedValue({ id: 'u1', locations: [{ id: 'loc1', timezone: 'America/New_York' }] })
      createServerClient.mockReturnValue(drawerDb({ locations: { data: null, error: { message: 'boom' } } }))
      const res = await GET(req('?scope=drawer'), props)
      const j = await res.json()
      expect(res.status).toBe(200)
      expect(j.notes).toHaveLength(2)
      expect(j.studio_zones).toEqual({ loc1: 'America/New_York', 'loc-ny': 'Europe/Dublin', 'loc-tokyo': 'Europe/Dublin' })
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })

    it('the base bundle (the inbox panel) carries no zones and reads none', async () => {
      getCurrentUser.mockResolvedValue(USER)
      const db = drawerDb()
      createServerClient.mockReturnValue(db)
      const j = await (await GET(req(), props)).json()
      expect(j.studio_zones).toBeUndefined()
      expect(db.__queried).not.toContain('locations')
    })
  })

  // ROLEUI.1 — the staff phone's contact screen gates Send kudos on this flag:
  // POST /api/contacts/[id]/kudos decides the web `consultations` permission
  // at the contact's location (canLoadContactConsultations).
  it('drawer permissions carry kudos: the consultations permission at the contact', async () => {
    getCurrentUser.mockResolvedValue(USER)
    hasPermission.mockImplementation((_u, perm) => perm === 'consultations')
    const db = mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req('?scope=drawer'), props)
    const j = await res.json()
    expect(j.permissions).toMatchObject({ whatsapp: false, email: false, kudos: true, note: false })
  })

  // CARDLENS-M.4 — the phone shows its note composer only on this flag:
  // POST /api/contacts/[id]/notes decides `contacts` at the contact's studio.
  it('drawer permissions carry note: the contacts permission at the contact', async () => {
    getCurrentUser.mockResolvedValue(USER)
    hasPermission.mockImplementation((_u, perm) => perm === 'contacts')
    createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
    const j = await (await GET(req('?scope=drawer'), props)).json()
    expect(j.permissions).toMatchObject({ whatsapp: false, email: false, kudos: false, note: true })
  })

  // MOBILE-CONTACTS.1 — the phone shows its Edit button only on this flag:
  // PUT /api/contacts/[id]'s own decision (canEditContact, the real function
  // here), on the contact row and the person's relationship studios.
  describe('drawer permissions carry edit: the PUT route\'s decision', () => {
    const HATCH_ROW = { location_id: 'hatch', location: { name: 'UN1T Hatch Street', membership_source: 'un1t_online' } }
    const PRIMARY_ROW = { location_id: 'loc1', location: { name: 'UN1T Stillorgan', membership_source: 'glofox' } }
    const drawerPermissions = async (user, query = '?scope=drawer') => {
      getCurrentUser.mockResolvedValue(user)
      createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
      const res = await GET(req(query), props)
      expect(res.status).toBe(200)
      return (await res.json()).permissions
    }

    it.each(['owner', 'manager', 'head_coach'])('true for a %s at the contact\'s studio', async (role) => {
      const p = await drawerPermissions({ ...USER, rolesByLocation: { loc1: role } })
      expect(p.edit).toBe(true)
    })

    it('false for staff at the contact\'s studio, whatever permissions they hold', async () => {
      hasPermission.mockReturnValue(true)
      const p = await drawerPermissions({ ...USER, rolesByLocation: { loc1: 'staff' } })
      expect(p.edit).toBe(false)
      // The other flags still follow their own keys: edit is a role, not a toggle.
      expect(p.note).toBe(true)
    })

    it('false for a manager elsewhere who is staff at the contact\'s studio', async () => {
      const p = await drawerPermissions({
        id: 'u4', locations: [{ id: 'loc1' }, { id: 'other' }], rolesByLocation: { loc1: 'staff', other: 'manager' },
      })
      expect(p.edit).toBe(false)
    })

    it('true for a master, who has no role row at any studio', async () => {
      const p = await drawerPermissions({ id: 'm1', isMaster: true, profileRole: 'master', role: 'master', locations: [{ id: 'loc1' }], rolesByLocation: {} })
      expect(p.edit).toBe(true)
    })

    it('a relationship studio: a manager there with Contacts may edit; without Contacts, or as staff, may not', async () => {
      canViewContact.mockResolvedValue(true)
      studioRowsForTest = [PRIMARY_ROW, HATCH_ROW]
      const hatchManager = { id: 'u5', locations: [{ id: 'hatch' }], rolesByLocation: { hatch: 'manager' } }

      hasPermission.mockImplementation((_u, perm) => perm === 'contacts')
      expect((await drawerPermissions(hatchManager)).edit).toBe(true)

      hasPermission.mockReturnValue(false)
      expect((await drawerPermissions(hatchManager)).edit).toBe(false)

      hasPermission.mockReturnValue(true)
      expect((await drawerPermissions({ ...hatchManager, rolesByLocation: { hatch: 'staff' } })).edit).toBe(false)
    })

    it('a relationship-studio manager gets nothing from a relationship the read did not return', async () => {
      // loadPhoneContactExtras answers no rows when contact_studios cannot be
      // read; the PUT's own fallback is the same empty list, which leaves the
      // primary-studio rule only.
      canViewContact.mockResolvedValue(true)
      hasPermission.mockReturnValue(true)
      studioRowsForTest = []
      const p = await drawerPermissions({ id: 'u5', locations: [{ id: 'hatch' }], rolesByLocation: { hatch: 'manager' } })
      expect(p.edit).toBe(false)
    })

    it('the acting studio does not change it: the PUT takes no studio', async () => {
      studioRowsForTest = [PRIMARY_ROW, HATCH_ROW]
      const manager = { id: 'u6', locations: [{ id: 'loc1' }, { id: 'hatch' }], activeLocation: { id: 'hatch' }, rolesByLocation: { loc1: 'manager', hatch: 'staff' } }
      for (const query of ['?scope=drawer', '?scope=drawer&studio=default', '?scope=drawer&studio=hatch', '?scope=drawer&studio=all']) {
        expect((await drawerPermissions(manager, query)).edit, query).toBe(true)
      }
      const staff = { ...manager, rolesByLocation: { loc1: 'staff', hatch: 'staff' } }
      for (const query of ['?scope=drawer', '?scope=drawer&studio=default', '?scope=drawer&studio=all']) {
        expect((await drawerPermissions(staff, query)).edit, query).toBe(false)
      }
    })

    it('the base bundle (no scope) carries no permissions at all', async () => {
      getCurrentUser.mockResolvedValue({ ...USER, rolesByLocation: { loc1: 'owner' } })
      createServerClient.mockReturnValue(mockDb({ contacts: { data: CONTACT, error: null } }))
      const j = await (await GET(req(), props)).json()
      expect(j.permissions).toBeUndefined()
    })
  })

  it('drawer scope loads composer templates when the caller can WhatsApp', async () => {
    getCurrentUser.mockResolvedValue(USER)
    hasPermission.mockImplementation((_u, perm) => perm === 'whatsapp')
    const db = mockDb({
      contacts: { data: CONTACT, error: null },
      activities: { data: [], error: null },
      event_types: { data: [], error: null },
      notes: { data: [], error: null },
      sequence_enrollments: { data: [], error: null },
      whatsapp_conversations: { data: [], error: null },
      whatsapp_templates: {
        data: [{
          name: 'welcome_util', language: 'en', status: 'APPROVED', category: 'UTILITY',
          components: [{ type: 'BODY', text: 'Hi there' }],
        }],
        error: null,
      },
    })
    createServerClient.mockReturnValue(db)
    const res = await GET(req('?scope=drawer'), props)
    const j = await res.json()
    expect(db.__queried).toContain('whatsapp_templates')
    expect(j.composer_templates).toEqual([
      { name: 'welcome_util', language: 'en', bodyText: 'Hi there', sendable: true },
    ])
    expect(j.wa).toEqual({ window_open: false, window_expires_at: null })
  })
})
