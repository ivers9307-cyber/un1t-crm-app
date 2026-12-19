// MEMBER-MEMBERSHIP.1 — what the member app's Membership screen is told.
//
// The rule under test: unknown is unknown. A read that failed is never "no
// membership", zero credits or "nothing owed"; a pay link appears only on a
// certain overdue answer; and nothing the stored rows cannot vouch for (a
// Glofox renewal date, price, pause end or credit balance) is shown.
//
// Fictional ids and example.test addresses only (the repo is public). Nothing
// here talks to Glofox or un1t.online: the Glofox module and the membership
// reads seam are mocked at their result shapes, as the agent's own tests do.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/glofox', () => ({
  glofoxCredentialsForLocation: vi.fn(),
  getGlofoxOverdueInvoices: vi.fn(),
  GLOFOX_OVERDUE_INVOICES_PAGE_CAP: 20,
}))
// dunning-payment pulls the enrolment-status helper, which opens a service
// client. The reader never calls it (read-only); mocked so the module loads.
vi.mock('@/lib/sequences/enrollment-status', () => ({ setEnrollmentStatus: vi.fn() }))
vi.mock('@/lib/agent/un1t-member-read', () => ({ fetchLiveUn1tBookings: vi.fn() }))
vi.mock('@/lib/membership/reads', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, membershipReadsFor: vi.fn() }
})

const { glofoxCredentialsForLocation, getGlofoxOverdueInvoices } = await import('@/lib/glofox')
const { setEnrollmentStatus } = await import('@/lib/sequences/enrollment-status')
const { membershipReadsFor } = await import('@/lib/membership/reads')
const { resetLocationZoneCache } = await import('@/lib/location-time')
const {
  loadMemberMembership, holdsGlofoxMembership, glofoxStatusOf, httpsLink, MEMBERSHIP_STATUSES,
} = await import('./member-membership.js')

const NOW = Date.parse('2026-12-13T12:00:00Z')
const ORG = 'org-1'
const OTHER_ORG = 'org-2'
const STILL = 'loc-glofox' // the Glofox studio
const HATCH = 'loc-un1t' // the un1t.online studio
const CREDS = { branchId: 'b', apiKey: 'k', apiToken: 't' }
const GLOFOX_LINK = 'https://pay.example.test/i/inv-aaa'
const UN1T_LINK = 'https://hatch.example.test/pay-link/tok_abcdefghijklmnopqrstuv'

const locations = (over = {}) => [
  { id: STILL, name: 'Test Studio Still', membership_source: 'glofox', organization_id: ORG, timezone: 'Europe/Dublin', ...over[STILL] },
  { id: HATCH, name: 'Test Studio Hatch', membership_source: 'un1t_online', organization_id: ORG, timezone: 'Europe/Dublin', ...over[HATCH] },
  { id: 'loc-foreign', name: 'Elsewhere', membership_source: 'un1t_online', organization_id: OTHER_ORG, timezone: 'Europe/Dublin' },
]

const glofoxContact = (over = {}) => ({
  id: 'c-still', name: 'Test Member', email: 'member@example.test', location_id: STILL, organization_id: ORG,
  glofox_member_id: 'gx-1', glofox_membership_status: 'member', glofox_membership_state: 'active', glofox_account_active: true,
  glofox_membership_plan: 'Unlimited', glofox_membership_plan_full: 'Unlimited Monthly', glofox_user_membership_id: 'um-1',
  // Stored, and deliberately never shown at a Glofox studio:
  glofox_membership_expiry: '2027-01-10T00:00:00Z', glofox_membership_price_cents: 20900, glofox_billing_interval: '1 month',
  glofox_membership_resume_at: '2027-02-01T00:00:00Z', trial_credits_remaining: 7,
  un1t_user_id: null, updated_at: '2026-12-01T00:00:00Z', ...over,
})
const un1tContact = (over = {}) => ({
  id: 'c-hatch', name: 'Test Member', email: 'member@example.test', location_id: HATCH, organization_id: ORG,
  glofox_member_id: null, glofox_membership_status: null, glofox_membership_state: null, trial_credits_remaining: null,
  un1t_user_id: 'u-1', updated_at: '2026-12-01T00:00:00Z', ...over,
})
const studioRow = (contactId, locationId, over = {}) => ({
  contact_id: contactId, location_id: locationId, organization_id: ORG, kind: 'member', status: 'active',
  source: locationId === STILL ? 'glofox' : 'un1t_online', ...over,
})
const sub = (over = {}) => ({
  location_id: HATCH, un1t_id: 'sub-1', un1t_user_id: 'u-1', status: 'active', product_id: 'prod-1', product_title: 'Monthly Foundation',
  price_cents: 12000, currency: 'EUR', billing_interval: 'month', billing_interval_count: 1,
  current_period_end: '2027-01-01T10:00:00Z', cancel_at_period_end: false, paused_at: null, paused_until: null, past_due_at: null, ...over,
})
const client = (over = {}) => ({
  location_id: HATCH, un1t_user_id: 'u-1', contact_id: 'c-hatch', credit_balance: 6, credit_unlimited: false, last_attended_at: null, ...over,
})
const purchase = (over = {}) => ({
  location_id: STILL, contact_id: 'c-still', glofox_member_id: 'gx-1', user_membership_id: 'um-1', glofox_membership_id: 'cat-1',
  source: 'webhook', contract_end_at: '2027-03-31T23:00:00Z', contract_end_seen_at: '2026-12-12T09:00:00Z', ...over,
})
const glofoxRun = (over = {}) => ({
  id: 'e-gx', sequence_id: 'seq-1', contact_id: 'c-still', status: 'active', exit_reason: null, source_type: 'invoice_past_due',
  enrolled_at: '2026-12-10T10:00:00Z',
  metadata: { payment: { invoice_id: 'inv-aaa', link: GLOFOX_LINK, link_suffix: 'inv-aaa', amount: '€209', currency: 'EUR' } }, ...over,
})
const un1tRun = (over = {}) => ({
  id: 'e-un1t', sequence_id: 'seq-2', contact_id: 'c-hatch', status: 'active', exit_reason: null, source_type: 'invoice_past_due',
  enrolled_at: '2026-12-11T09:00:00Z',
  metadata: { payment: { invoice_id: 'inv-bbb', link: UN1T_LINK, link_suffix: 'tok_abcdefghijklmnopqrstuv', amount: '€189', platform: 'un1t_online' } }, ...over,
})
const pastDueRow = (over = {}) => ({
  contactId: 'c-hatch', un1tUserId: 'u-1', subscriptionId: 'sub-1', productTitle: 'Monthly Foundation',
  since: '2026-12-05T08:00:00Z', amountCents: 18900, currency: 'EUR', openInvoiceIds: ['inv-bbb'],
  cancelAtPeriodEnd: false, pausedUntil: null, ...over,
})

/** A member of the Glofox studio only. */
const glofoxWorld = (over = {}) => ({
  locations: locations(),
  contacts: [glofoxContact()],
  contact_studios: [studioRow('c-still', STILL)],
  person_group_members: [],
  ...over,
})
/** A member of the un1t.online studio only. */
const un1tWorld = (over = {}) => ({
  locations: locations(),
  contacts: [un1tContact()],
  contact_studios: [studioRow('c-hatch', HATCH)],
  person_group_members: [],
  un1t_subscriptions: [sub()],
  un1t_clients: [client()],
  ...over,
})
/** One person, a contact row at each studio, linked by a person group. */
const bothWorld = (over = {}) => ({
  locations: locations(),
  contacts: [glofoxContact(), un1tContact()],
  contact_studios: [studioRow('c-still', STILL), studioRow('c-hatch', HATCH)],
  person_group_members: [
    { group_id: 'g-1', contact_id: 'c-still', match_method: 'email', confidence: 1 },
    { group_id: 'g-1', contact_id: 'c-hatch', match_method: 'email', confidence: 1 },
  ],
  un1t_subscriptions: [sub()],
  un1t_clients: [client()],
  ...over,
})

const BOOM = { code: 'XX000', message: 'relation "secret_table" does not exist' }

/** Fail the one select on `table` whose column list contains `fragment`; its siblings still answer. */
function failSelect(db, table, fragment) {
  const from = db.from.bind(db)
  db.from = (t) => {
    const builder = from(t)
    if (t !== table) return builder
    const select = builder.select.bind(builder)
    builder.select = (columns, options) => {
      const out = select(columns, options)
      if (String(columns).includes(fragment)) builder.run = () => ({ data: null, error: BOOM, count: null })
      return out
    }
    return builder
  }
  return db
}

const pastDueFn = vi.fn()
const SEAM = { source: 'un1t_online', label: 'un1t.online', state: 'configured', error: null,
  capabilities: { memberships: true, bookings: false, credits: true, invoices: true, schedule: false } }

const load = (tables, contactId, opts = {}) => loadMemberMembership(createFakeDb({ tables, errors: opts.errors }), contactId, { nowMs: NOW })
const only = (out) => {
  expect(out.ok).toBe(true)
  expect(out.studios).toHaveLength(1)
  return out.studios[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  glofoxCredentialsForLocation.mockResolvedValue(CREDS)
  getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: [] })
  pastDueFn.mockReset().mockResolvedValue({ success: true, data: [] })
  membershipReadsFor.mockReset().mockResolvedValue({ ...SEAM, reads: { pastDue: pastDueFn } })
})

// ── pure helpers ────────────────────────────────────────────────────

describe('httpsLink', () => {
  it('keeps an https link and drops everything else', () => {
    expect(httpsLink('https://pay.example.test/i/1')).toBe('https://pay.example.test/i/1')
    expect(httpsLink('  https://pay.example.test/i/1  ')).toBe('https://pay.example.test/i/1')
    for (const bad of ['http://pay.example.test/i/1', 'javascript:alert(1)', 'un1tapp://pay', '//pay.example.test', 'pay.example.test', 'https://', '', null, undefined, 7, {}]) {
      expect(httpsLink(bad), String(bad)).toBeNull()
    }
  })
})

describe('holdsGlofoxMembership', () => {
  it('a member or a class pack holder in any state, or a trial with credits', () => {
    for (const state of ['active', 'paused', 'locked', 'cancelled', 'expired', 'future', null]) {
      expect(holdsGlofoxMembership({ glofox_membership_status: 'member', glofox_membership_state: state })).toBe(true)
      expect(holdsGlofoxMembership({ glofox_membership_status: 'credit_member', glofox_membership_state: state })).toBe(true)
    }
    expect(holdsGlofoxMembership({ glofox_membership_status: 'trial', trial_credits_remaining: 2 })).toBe(true)
  })

  it('never a lead, a ClassPass customer, a past trialist or an ex-member, whatever their state reads', () => {
    for (const status of ['lead', 'classpass_payg', 'ex_member', 'cold', 'no_sale_trial', 'tour', null]) {
      expect(holdsGlofoxMembership({ glofox_membership_status: status, glofox_membership_state: 'active', trial_credits_remaining: 3 }), String(status)).toBe(false)
    }
    expect(holdsGlofoxMembership({ glofox_membership_status: 'trial', trial_credits_remaining: 0, glofox_membership_state: 'active' })).toBe(false)
    expect(holdsGlofoxMembership({ glofox_membership_status: 'trial', trial_credits_remaining: null })).toBe(false)
    expect(holdsGlofoxMembership(null)).toBe(false)
  })
})

describe('glofoxStatusOf', () => {
  it('reads Glofox\'s state in the screen\'s words; locked is a payment issue', () => {
    const of = (raw_state, account_active = true) => glofoxStatusOf({ found: true, raw_state, account_active })
    expect(of('active')).toBe('active')
    expect(of('paused')).toBe('paused')
    expect(of('locked')).toBe('payment_issue')
    expect(of('cancelled')).toBe('cancelled')
    expect(of('canceled')).toBe('cancelled')
    expect(of('expired')).toBe('ended')
    expect(of('future')).toBe('starting_soon')
    expect(of('inactive')).toBe('not_active')
  })

  it('a state it does not know, or no state at all, is unknown: never a guess', () => {
    expect(glofoxStatusOf({ found: true, raw_state: 'frozen', account_active: true })).toBe('unknown')
    expect(glofoxStatusOf({ found: false })).toBe('unknown')
    expect(glofoxStatusOf(null)).toBe('unknown')
    expect(glofoxStatusOf({ found: true, raw_state: null, account_active: null })).toBe('unknown')
  })

  it('with no state, the account flag decides', () => {
    expect(glofoxStatusOf({ found: true, raw_state: null, account_active: true })).toBe('active')
    expect(glofoxStatusOf({ found: true, raw_state: null, account_active: false })).toBe('not_active')
  })

  it('every answer is one of MEMBERSHIP_STATUSES', () => {
    for (const s of ['active', 'paused', 'locked', 'cancelled', 'expired', 'future', 'inactive', 'weird', null]) {
      expect(MEMBERSHIP_STATUSES).toContain(glofoxStatusOf({ found: true, raw_state: s, account_active: null }))
    }
  })
})

// ── a Glofox studio ─────────────────────────────────────────────────

describe('loadMemberMembership: a Glofox studio', () => {
  it('an active member: the plan and the status, and nothing the stored row cannot vouch for', async () => {
    const entry = only(await load(glofoxWorld(), 'c-still'))
    expect(entry).toEqual({
      location_id: STILL,
      studio_name: 'Test Studio Still',
      status: 'active',
      plan: 'Unlimited Monthly',
      // Left off at Glofox on purpose, though each has a stored column:
      price_label: null, // glofox_membership_price_cents
      renews_on: null, // glofox_membership_expiry
      paused_until: null, // glofox_membership_resume_at
      credits: null, // trial_credits_remaining
      ends_on: null,
      unreadable: [],
      payment: { overdue: 'unknown', amount_label: null, pay_link: null },
    })
  })

  it('falls back to the short plan name when there is no full one', async () => {
    const entry = only(await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_plan_full: null })] }), 'c-still'))
    expect(entry.plan).toBe('Unlimited')
  })

  it('a paused member: paused, with no resume date (the stored one is inferred)', async () => {
    const entry = only(await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_state: 'paused' })] }), 'c-still'))
    expect(entry).toMatchObject({ status: 'paused', paused_until: null, renews_on: null, payment: { overdue: 'unknown' } })
  })

  it('a locked member is behind on payment: overdue, with no link when no reminder run holds one', async () => {
    const entry = only(await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_state: 'locked' })] }), 'c-still'))
    expect(entry).toMatchObject({ status: 'payment_issue', payment: { overdue: true, amount_label: null, pay_link: null } })
    expect(getGlofoxOverdueInvoices).not.toHaveBeenCalled()
  })

  it('cancelled, ended and not yet started are said plainly', async () => {
    for (const [state, status] of [['cancelled', 'cancelled'], ['expired', 'ended'], ['future', 'starting_soon']]) {
      const entry = only(await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_state: state })] }), 'c-still'))
      expect(entry.status, state).toBe(status)
      expect(entry.ends_on, state).toBeNull()
    }
  })

  it('a class pack holder shows the pack and no credit count', async () => {
    const entry = only(await load(glofoxWorld({
      contacts: [glofoxContact({ glofox_membership_status: 'credit_member', glofox_membership_plan: '10 Class Pack', glofox_membership_plan_full: null, trial_credits_remaining: 4 })],
    }), 'c-still'))
    expect(entry).toMatchObject({ status: 'active', plan: '10 Class Pack', credits: null })
  })

  it('a member whose membership state was never read is unknown, not active', async () => {
    const entry = only(await load(glofoxWorld({
      contacts: [glofoxContact({ glofox_membership_state: null, glofox_account_active: null })],
    }), 'c-still'))
    expect(entry.status).toBe('unknown')
  })

  it('a state this screen has no word for is unknown', async () => {
    const entry = only(await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_state: 'frozen' })] }), 'c-still'))
    expect(entry.status).toBe('unknown')
  })

  it('a lead or a ClassPass customer holds no membership, though their state reads active', async () => {
    for (const status of ['lead', 'classpass_payg', 'ex_member']) {
      const out = await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_status: status })] }), 'c-still')
      expect(out, status).toEqual({ ok: true, studios: [] })
    }
  })

  it('a trial with credits is shown; a past trialist is not', async () => {
    const live = only(await load(glofoxWorld({
      contacts: [glofoxContact({ glofox_membership_status: 'trial', glofox_membership_plan: 'Trial', glofox_membership_plan_full: null, trial_credits_remaining: 2 })],
    }), 'c-still'))
    expect(live).toMatchObject({ status: 'active', plan: 'Trial', credits: null })
    const past = await load(glofoxWorld({ contacts: [glofoxContact({ glofox_membership_status: 'trial', trial_credits_remaining: 0 })] }), 'c-still')
    expect(past).toEqual({ ok: true, studios: [] })
  })

  it('the membership can sit on a sibling contact row of the person group', async () => {
    // The signed-in row is a lead at the un1t.online studio; the membership is on its sibling.
    const tables = {
      locations: locations(),
      contacts: [
        glofoxContact(),
        un1tContact({ un1t_user_id: null, glofox_membership_status: 'lead' }),
      ],
      contact_studios: [studioRow('c-still', STILL), studioRow('c-hatch', HATCH, { kind: 'lead' })],
      person_group_members: [
        { group_id: 'g-1', contact_id: 'c-still', match_method: 'email', confidence: 1 },
        { group_id: 'g-1', contact_id: 'c-hatch', match_method: 'email', confidence: 1 },
      ],
    }
    const entry = only(await load(tables, 'c-hatch'))
    expect(entry).toMatchObject({ location_id: STILL, status: 'active', plan: 'Unlimited Monthly' })
  })

  it('two rows at the studio: the bookable one is the one shown', async () => {
    const tables = glofoxWorld({
      contacts: [
        glofoxContact({ id: 'c-old', glofox_member_id: 'gx-0', glofox_membership_state: 'cancelled', glofox_membership_plan_full: 'Old Plan', glofox_user_membership_id: 'um-0', updated_at: '2026-12-12T00:00:00Z' }),
        glofoxContact(),
      ],
      contact_studios: [studioRow('c-old', STILL), studioRow('c-still', STILL)],
      person_group_members: [
        { group_id: 'g-1', contact_id: 'c-old', match_method: 'email', confidence: 1 },
        { group_id: 'g-1', contact_id: 'c-still', match_method: 'email', confidence: 1 },
      ],
    })
    expect(only(await load(tables, 'c-old'))).toMatchObject({ status: 'active', plan: 'Unlimited Monthly' })
  })

  it('a stranger at the same studio is never read as this member', async () => {
    const tables = glofoxWorld({
      contacts: [glofoxContact({ glofox_membership_status: 'lead' }), glofoxContact({ id: 'c-stranger', glofox_member_id: 'gx-9', email: 'stranger@example.test', glofox_membership_plan_full: 'Stranger Plan' })],
      contact_studios: [studioRow('c-still', STILL), studioRow('c-stranger', STILL)],
    })
    expect(await load(tables, 'c-still')).toEqual({ ok: true, studios: [] })
  })
})

describe('loadMemberMembership: the date a Glofox membership ends', () => {
  const withPurchase = (row, contactOver = {}) => glofoxWorld({ contacts: [glofoxContact(contactOver)], glofox_plan_purchases: row ? [row] : [] })

  it('Glofox gave a date: shown, in the studio\'s zone', async () => {
    // 23:00 UTC on 31 March is already 1 April in Dublin (summer time).
    expect(only(await load(withPurchase(purchase()), 'c-still')).ends_on).toBe('Thu 1 Apr 2027')
    // The zone is cached per instance for a minute: this is another studio clock, so start clean.
    resetLocationZoneCache()
    const tables = { ...withPurchase(purchase()), locations: locations({ [STILL]: { timezone: 'America/New_York' } }) }
    expect(only(await load(tables, 'c-still')).ends_on).toBe('Wed 31 Mar 2027')
  })

  it('status stays what Glofox says: the date is an extra fact, not a new status', async () => {
    expect(only(await load(withPurchase(purchase()), 'c-still'))).toMatchObject({ status: 'active', ends_on: 'Thu 1 Apr 2027', unreadable: [] })
  })

  it('never seen is unknown, and seen with no date is "no end date": neither is a date', async () => {
    expect(only(await load(withPurchase(purchase({ contract_end_seen_at: null })), 'c-still'))).toMatchObject({ ends_on: null, unreadable: [] })
    expect(only(await load(withPurchase(purchase({ contract_end_at: null })), 'c-still'))).toMatchObject({ ends_on: null, unreadable: [] })
    expect(only(await load(withPurchase(null), 'c-still'))).toMatchObject({ ends_on: null, unreadable: [] })
  })

  it('a date already past on a running membership is not shown', async () => {
    expect(only(await load(withPurchase(purchase({ contract_end_at: '2026-12-01T12:00:00Z' })), 'c-still')).ends_on).toBeNull()
  })

  it('today counts as not yet past', async () => {
    expect(only(await load(withPurchase(purchase({ contract_end_at: '2026-12-13T08:00:00Z' })), 'c-still')).ends_on).toBe('Sun 13 Dec 2026')
  })

  it('a paused or a locked membership shows it too; an ended one does not', async () => {
    expect(only(await load(withPurchase(purchase(), { glofox_membership_state: 'paused' }), 'c-still')).ends_on).toBe('Thu 1 Apr 2027')
    expect(only(await load(withPurchase(purchase(), { glofox_membership_state: 'locked' }), 'c-still')).ends_on).toBe('Thu 1 Apr 2027')
    expect(only(await load(withPurchase(purchase(), { glofox_membership_state: 'cancelled' }), 'c-still')).ends_on).toBeNull()
  })

  it('another studio\'s row, or another member\'s, is not this member\'s end date', async () => {
    expect(only(await load(withPurchase(purchase({ location_id: HATCH })), 'c-still')).ends_on).toBeNull()
    expect(only(await load(withPurchase(purchase({ glofox_member_id: 'gx-other' })), 'c-still')).ends_on).toBeNull()
    expect(only(await load(withPurchase(purchase({ user_membership_id: 'um-other' })), 'c-still')).ends_on).toBeNull()
  })

  it('no membership instance id on the contact: nothing is read and nothing is shown', async () => {
    const db = createFakeDb({ tables: withPurchase(purchase(), { glofox_user_membership_id: null }) })
    const entry = only(await loadMemberMembership(db, 'c-still', { nowMs: NOW }))
    expect(entry).toMatchObject({ ends_on: null, unreadable: [] })
    expect(db.calls.some((c) => c.table === 'glofox_plan_purchases')).toBe(false)
  })

  it('a failed read says the end date could not be read, and keeps the rest', async () => {
    const entry = only(await load(withPurchase(purchase()), 'c-still', { errors: { glofox_plan_purchases: { select: BOOM } } }))
    expect(entry).toMatchObject({ status: 'active', plan: 'Unlimited Monthly', ends_on: null, unreadable: ['ends_on'] })
  })
})

describe('loadMemberMembership: an overdue payment at a Glofox studio', () => {
  const locked = (over = {}) => glofoxWorld({ contacts: [glofoxContact({ glofox_membership_state: 'locked' })], sequence_enrollments: [glofoxRun()], ...over })

  it('Glofox still lists the reminder\'s invoice: overdue, the amount the reminder named, and its pay link', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    const entry = only(await load(locked(), 'c-still'))
    expect(entry.payment).toEqual({ overdue: true, amount_label: '€209', pay_link: GLOFOX_LINK })
    // The live check is asked about this member at this studio, and nobody else.
    expect(glofoxCredentialsForLocation).toHaveBeenCalledWith(expect.anything(), STILL)
    expect(getGlofoxOverdueInvoices).toHaveBeenCalledWith(CREDS, { memberId: 'gx-1' })
  })

  it('a member who is not locked but whose invoice Glofox still lists is overdue too', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    const entry = only(await load(glofoxWorld({ sequence_enrollments: [glofoxRun()] }), 'c-still'))
    expect(entry).toMatchObject({ status: 'active', payment: { overdue: true, amount_label: '€209', pay_link: GLOFOX_LINK } })
  })

  it('a pay link that is not https is dropped; the overdue answer stays', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    for (const link of ['http://pay.example.test/i/inv-aaa', 'javascript:alert(1)', 'un1tapp://pay', '', null]) {
      const run = glofoxRun({ metadata: { payment: { invoice_id: 'inv-aaa', link, amount: '€209', currency: 'EUR' } } })
      const entry = only(await load(locked({ sequence_enrollments: [run] }), 'c-still'))
      expect(entry.payment, String(link)).toEqual({ overdue: true, amount_label: '€209', pay_link: null })
    }
  })

  it('a run with no amount gives a link and no amount', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    const run = glofoxRun({ metadata: { payment: { invoice_id: 'inv-aaa', link: GLOFOX_LINK, amount: '', currency: null } } })
    expect(only(await load(locked({ sequence_enrollments: [run] }), 'c-still')).payment).toEqual({ overdue: true, amount_label: null, pay_link: GLOFOX_LINK })
  })

  it('Glofox could not be asked: a locked member is still overdue, with no link and no amount', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: false, status: 502, error: 'bad gateway' })
    expect(only(await load(locked(), 'c-still')).payment).toEqual({ overdue: true, amount_label: null, pay_link: null })
    glofoxCredentialsForLocation.mockResolvedValue(null)
    expect(only(await load(locked(), 'c-still')).payment).toEqual({ overdue: true, amount_label: null, pay_link: null })
  })

  it('Glofox could not be asked and the member is not locked: unknown, never "nothing owed"', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: false, status: 502, error: 'bad gateway' })
    const entry = only(await load(glofoxWorld({ sequence_enrollments: [glofoxRun()] }), 'c-still'))
    expect(entry.payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
  })

  it('a full page from Glofox proves nothing: unknown', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: Array.from({ length: 20 }, (_, i) => `other-${i}`) })
    const entry = only(await load(glofoxWorld({ sequence_enrollments: [glofoxRun()] }), 'c-still'))
    expect(entry.payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
  })

  it('Glofox no longer lists the invoice: not overdue, and the old link is gone', async () => {
    const entry = only(await load(glofoxWorld({ sequence_enrollments: [glofoxRun()] }), 'c-still'))
    expect(entry.payment).toEqual({ overdue: false, amount_label: null, pay_link: null })
  })

  it('the invoice is settled but the membership is still locked: still overdue, with no link to a paid invoice', async () => {
    expect(only(await load(locked(), 'c-still')).payment).toEqual({ overdue: true, amount_label: null, pay_link: null })
  })

  it('no reminder run and not locked: unknown, and Glofox is not asked', async () => {
    const entry = only(await load(glofoxWorld(), 'c-still'))
    expect(entry.payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
    expect(getGlofoxOverdueInvoices).not.toHaveBeenCalled()
  })

  it('the reminder run could not be read: unknown (overdue only if locked), never "nothing owed"', async () => {
    const errors = { sequence_enrollments: { select: BOOM } }
    expect(only(await load(glofoxWorld({ sequence_enrollments: [glofoxRun()] }), 'c-still', { errors })).payment)
      .toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
    expect(only(await load(locked(), 'c-still', { errors })).payment).toEqual({ overdue: true, amount_label: null, pay_link: null })
  })

  it('a run on another person is never this member\'s', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    const tables = glofoxWorld({
      contacts: [glofoxContact(), glofoxContact({ id: 'c-stranger', glofox_member_id: 'gx-9', email: 'stranger@example.test' })],
      sequence_enrollments: [glofoxRun({ contact_id: 'c-stranger' })],
    })
    expect(only(await load(tables, 'c-still')).payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
    expect(getGlofoxOverdueInvoices).not.toHaveBeenCalled()
  })

  it('never ends or edits the reminder run', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: [] })
    const db = createFakeDb({ tables: locked() })
    await loadMemberMembership(db, 'c-still', { nowMs: NOW })
    expect(setEnrollmentStatus).not.toHaveBeenCalled()
    expect(db.calls.every((c) => c.op === 'select')).toBe(true)
  })
})

// ── a un1t.online studio ────────────────────────────────────────────

describe('loadMemberMembership: a un1t.online studio', () => {
  it('an active member: plan, price, renewal date and credits, as Mia reads them', async () => {
    const entry = only(await load(un1tWorld(), 'c-hatch'))
    expect(entry).toEqual({
      location_id: HATCH,
      studio_name: 'Test Studio Hatch',
      status: 'active',
      plan: 'Monthly Foundation',
      price_label: '€120 a month',
      renews_on: 'Fri 1 Jan 2027',
      ends_on: null,
      paused_until: null,
      credits: 6,
      unreadable: [],
      payment: { overdue: false, amount_label: null, pay_link: null },
    })
  })

  it('dates are written in the studio\'s own zone', async () => {
    const tables = un1tWorld({
      un1t_subscriptions: [sub({ current_period_end: '2027-01-01T02:00:00Z' })],
      locations: locations({ [HATCH]: { timezone: 'America/New_York' } }),
    })
    expect(only(await load(tables, 'c-hatch')).renews_on).toBe('Thu 31 Dec 2026')
  })

  it('unlimited credits, a zero balance and no balance are three different answers', async () => {
    expect(only(await load(un1tWorld({ un1t_clients: [client({ credit_unlimited: true, credit_balance: 0 })] }), 'c-hatch')).credits).toBe('unlimited')
    expect(only(await load(un1tWorld({ un1t_clients: [client({ credit_balance: 0 })] }), 'c-hatch'))).toMatchObject({ credits: 0, unreadable: [] })
    expect(only(await load(un1tWorld({ un1t_clients: [client({ credit_balance: null })] }), 'c-hatch'))).toMatchObject({ credits: null, unreadable: [] })
  })

  it('a paused member: paused until the date, and no renewal promised', async () => {
    const entry = only(await load(un1tWorld({ un1t_subscriptions: [sub({ paused_at: '2026-12-01T00:00:00Z', paused_until: '2027-01-15T10:00:00Z' })] }), 'c-hatch'))
    expect(entry).toMatchObject({ status: 'paused', paused_until: 'Fri 15 Jan 2027', renews_on: null, ends_on: null })
  })

  it('an open-ended pause is paused with no date', async () => {
    const entry = only(await load(un1tWorld({ un1t_subscriptions: [sub({ paused_at: '2026-12-01T00:00:00Z' })] }), 'c-hatch'))
    expect(entry).toMatchObject({ status: 'paused', paused_until: null, renews_on: null })
  })

  it('a membership set to end: ending on the date, and no renewal promised', async () => {
    const entry = only(await load(un1tWorld({ un1t_subscriptions: [sub({ cancel_at_period_end: true })] }), 'c-hatch'))
    expect(entry).toMatchObject({ status: 'ending', ends_on: 'Fri 1 Jan 2027', renews_on: null })
  })

  it('a payment issue: overdue even when the reminder read is unknown, and no renewal promised', async () => {
    membershipReadsFor.mockRejectedValue(new Error('seam down'))
    const entry = only(await load(un1tWorld({ un1t_subscriptions: [sub({ status: 'past_due', past_due_at: '2026-12-05T08:00:00Z' })] }), 'c-hatch'))
    expect(entry).toMatchObject({ status: 'payment_issue', renews_on: null, payment: { overdue: true, amount_label: null, pay_link: null } })
  })

  it('no live subscription and no credits: no entry, and the list is empty', async () => {
    expect(await load(un1tWorld({ un1t_subscriptions: [sub({ status: 'canceled' })], un1t_clients: [client({ credit_balance: 0 })] }), 'c-hatch')).toEqual({ ok: true, studios: [] })
    expect(await load(un1tWorld({ un1t_subscriptions: [], un1t_clients: [client({ credit_balance: 0 })] }), 'c-hatch')).toEqual({ ok: true, studios: [] })
  })

  it('credits with no subscription are still something held', async () => {
    const entry = only(await load(un1tWorld({ un1t_subscriptions: [] }), 'c-hatch'))
    expect(entry).toMatchObject({ status: 'credits_only', plan: null, price_label: null, renews_on: null, credits: 6 })
    const unlimited = only(await load(un1tWorld({ un1t_subscriptions: [], un1t_clients: [client({ credit_unlimited: true, credit_balance: null })] }), 'c-hatch'))
    expect(unlimited).toMatchObject({ status: 'credits_only', credits: 'unlimited' })
  })

  it('a contact with no un1t.online account at the studio has nothing to show', async () => {
    const out = await load(un1tWorld({ contacts: [un1tContact({ un1t_user_id: null })], un1t_subscriptions: [], un1t_clients: [] }), 'c-hatch')
    expect(out).toEqual({ ok: true, studios: [] })
  })

  it('another account\'s subscription at the studio is never this member\'s', async () => {
    const tables = un1tWorld({
      un1t_subscriptions: [sub({ un1t_id: 'sub-9', un1t_user_id: 'u-9', product_title: 'Stranger Plan' })],
      un1t_clients: [client({ un1t_user_id: 'u-9', contact_id: 'c-other', credit_balance: 50 }), client({ credit_balance: 0 })],
    })
    expect(await load(tables, 'c-hatch')).toEqual({ ok: true, studios: [] })
  })
})

describe('loadMemberMembership: an overdue payment at a un1t.online studio', () => {
  const pastDue = (over = {}) => un1tWorld({ un1t_subscriptions: [sub({ status: 'past_due', past_due_at: '2026-12-05T08:00:00Z' })], ...over })

  it('the mirror says nothing is overdue: false', async () => {
    expect(only(await load(un1tWorld(), 'c-hatch')).payment).toEqual({ overdue: false, amount_label: null, pay_link: null })
  })

  it('overdue with the studio\'s reminder run open on that invoice: the amount and our pay link', async () => {
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    const entry = only(await load(pastDue({ sequence_enrollments: [un1tRun()] }), 'c-hatch'))
    expect(entry.payment).toEqual({ overdue: true, amount_label: '€189', pay_link: UN1T_LINK })
    expect(pastDueFn).toHaveBeenCalledWith(expect.anything(), HATCH, { contactIds: ['c-hatch'] })
  })

  it('overdue with no reminder run: the amount, and no link', async () => {
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    expect(only(await load(pastDue(), 'c-hatch')).payment).toEqual({ overdue: true, amount_label: '€189', pay_link: null })
  })

  it('a run that has ended, or one on an invoice that is no longer open, gives no link', async () => {
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    expect(only(await load(pastDue({ sequence_enrollments: [un1tRun({ status: 'exited' })] }), 'c-hatch')).payment.pay_link).toBeNull()
    const stale = un1tRun({ metadata: { payment: { invoice_id: 'inv-old', link: UN1T_LINK, platform: 'un1t_online' } } })
    expect(only(await load(pastDue({ sequence_enrollments: [stale] }), 'c-hatch')).payment.pay_link).toBeNull()
  })

  it('a pay link that is not https is dropped; the overdue answer stays', async () => {
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    const run = un1tRun({ metadata: { payment: { invoice_id: 'inv-bbb', link: 'http://hatch.example.test/pay-link/tok', platform: 'un1t_online' } } })
    expect(only(await load(pastDue({ sequence_enrollments: [run] }), 'c-hatch')).payment).toEqual({ overdue: true, amount_label: '€189', pay_link: null })
  })

  it('an amount is shown only when every open invoice has one, in one currency', async () => {
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow(), pastDueRow({ subscriptionId: 'sub-2', amountCents: null })] })
    expect(only(await load(pastDue(), 'c-hatch')).payment).toEqual({ overdue: true, amount_label: null, pay_link: null })
  })

  it('the overdue read failed: unknown on a healthy subscription, never "nothing owed"', async () => {
    for (const arrange of [
      () => pastDueFn.mockResolvedValue({ success: false, error: 'relation does not exist' }),
      () => pastDueFn.mockRejectedValue(new TypeError('boom')),
      () => membershipReadsFor.mockRejectedValue(new Error('seam down')),
      () => membershipReadsFor.mockResolvedValue({ ...SEAM, capabilities: { ...SEAM.capabilities, invoices: false }, reads: { pastDue: pastDueFn } }),
    ]) {
      arrange()
      expect(only(await load(un1tWorld(), 'c-hatch')).payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
    }
  })

  it('a row of another account makes the answer unknown, never a mix', async () => {
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow({ un1tUserId: 'u-9' })] })
    expect(only(await load(un1tWorld({ sequence_enrollments: [un1tRun()] }), 'c-hatch')).payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
  })
})

// ── both studios, and the reads that can fail ───────────────────────

describe('loadMemberMembership: a person at both studios', () => {
  it('one entry per studio, the signed-in row\'s home studio first, whichever row is signed in', async () => {
    const fromStill = await load(bothWorld(), 'c-still')
    expect(fromStill.ok).toBe(true)
    expect(fromStill.studios.map((s) => [s.location_id, s.status, s.plan])).toEqual([
      [STILL, 'active', 'Unlimited Monthly'],
      [HATCH, 'active', 'Monthly Foundation'],
    ])
    const fromHatch = await load(bothWorld(), 'c-hatch')
    expect(fromHatch.studios.map((s) => s.location_id)).toEqual([HATCH, STILL])
    // Each platform keeps its own facts.
    expect(fromHatch.studios[0]).toMatchObject({ credits: 6, renews_on: 'Fri 1 Jan 2027', price_label: '€120 a month' })
    expect(fromHatch.studios[1]).toMatchObject({ credits: null, renews_on: null, price_label: null })
  })

  it('a studio of another organisation is never listed', async () => {
    const tables = bothWorld({
      un1t_subscriptions: [sub(), sub({ location_id: 'loc-foreign', un1t_id: 'sub-f', product_title: 'Foreign Plan' })],
      un1t_clients: [client(), client({ location_id: 'loc-foreign', credit_balance: 99 })],
    })
    const out = await load(tables, 'c-still')
    expect(out.studios.map((s) => s.location_id)).toEqual([STILL, HATCH])
    expect(JSON.stringify(out)).not.toContain('Foreign Plan')
  })

  it('the un1t.online reminder run of a two-studio member never puts a link on the Glofox card', async () => {
    // The newest run is the un1t.online one; the Glofox row is locked.
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    const tables = bothWorld({
      contacts: [glofoxContact({ glofox_membership_state: 'locked' }), un1tContact()],
      un1t_subscriptions: [sub({ status: 'past_due', past_due_at: '2026-12-05T08:00:00Z' })],
      sequence_enrollments: [un1tRun()],
    })
    const out = await load(tables, 'c-still')
    const [still, hatch] = out.studios
    expect(still.payment).toEqual({ overdue: true, amount_label: null, pay_link: null })
    expect(hatch.payment).toEqual({ overdue: true, amount_label: '€189', pay_link: UN1T_LINK })
  })

  it('a un1t.online run is never read as "Glofox says it is settled"', async () => {
    // The run's owner also carries a Glofox id, so the agent's read does ask Glofox; a un1t invoice is never on that list.
    const tables = bothWorld({
      contacts: [glofoxContact(), un1tContact({ glofox_member_id: 'gx-1' })],
      sequence_enrollments: [un1tRun()],
    })
    const still = (await load(tables, 'c-still')).studios.find((s) => s.location_id === STILL)
    expect(still.payment).toEqual({ overdue: 'unknown', amount_label: null, pay_link: null })
  })

  it('one studio unreadable: it is listed as unknown, and the other is still answered', async () => {
    const out = await load(bothWorld(), 'c-still', { errors: { un1t_subscriptions: { select: ({ filters }) => (filters.some((f) => f.op === 'eq' && f.column === 'un1t_user_id') ? BOOM : undefined) } } })
    expect(out.ok).toBe(true)
    expect(out.studios).toHaveLength(2)
    expect(out.studios[0]).toMatchObject({ location_id: STILL, status: 'active', plan: 'Unlimited Monthly' })
    expect(out.studios[1]).toEqual({
      location_id: HATCH, studio_name: 'Test Studio Hatch', status: 'unknown', plan: null, price_label: null, renews_on: null,
      ends_on: null, paused_until: null, credits: null, unreadable: ['membership'],
      payment: { overdue: 'unknown', amount_label: null, pay_link: null },
    })
  })
})

describe('loadMemberMembership: each read failing in turn says unknown, never none', () => {
  const NOT_OK = { ok: false, reason: 'read_failed' }

  it('no contact id, or no db', async () => {
    expect(await loadMemberMembership(createFakeDb({ tables: glofoxWorld() }), null)).toEqual({ ok: false, reason: 'no_contact' })
    expect(await loadMemberMembership(null, 'c-still')).toEqual({ ok: false, reason: 'no_contact' })
  })

  it('the member\'s own row: unreadable, or gone since the sign-in check', async () => {
    const db = failSelect(createFakeDb({ tables: glofoxWorld() }), 'contacts', 'organization_id')
    expect(await loadMemberMembership(db, 'c-still', { nowMs: NOW })).toEqual(NOT_OK)
    expect(await load(glofoxWorld(), 'c-nobody')).toEqual({ ok: false, reason: 'contact_unreadable' })
  })

  it('the person group', async () => {
    expect(await load(bothWorld(), 'c-still', { errors: { person_group_members: { select: BOOM } } })).toEqual({ ok: false, reason: 'group_unreadable' })
  })

  it('the group\'s contact rows', async () => {
    const db = failSelect(createFakeDb({ tables: bothWorld() }), 'contacts', 'glofox_membership_status')
    expect(await loadMemberMembership(db, 'c-still', { nowMs: NOW })).toEqual({ ok: false, reason: 'group_unreadable' })
  })

  it('the studio relationship rows', async () => {
    expect(await load(bothWorld(), 'c-still', { errors: { contact_studios: { select: BOOM } } })).toEqual({ ok: false, reason: 'group_unreadable' })
  })

  it('the un1t.online account links', async () => {
    const db = failSelect(createFakeDb({ tables: bothWorld() }), 'contacts', 'id, un1t_user_id')
    expect(await loadMemberMembership(db, 'c-still', { nowMs: NOW })).toEqual(NOT_OK)
  })

  it('the organisation\'s studios', async () => {
    const errors = { locations: { select: ({ filters }) => (filters.some((f) => f.column === 'organization_id') ? BOOM : undefined) } }
    expect(await load(bothWorld(), 'c-still', { errors })).toEqual(NOT_OK)
  })

  it('the un1t.online mirror: clients, then subscriptions', async () => {
    const inRead = ({ filters }) => (filters.some((f) => f.op === 'in' && f.column === 'un1t_user_id') ? BOOM : undefined)
    expect(await load(bothWorld(), 'c-still', { errors: { un1t_clients: { select: inRead } } })).toEqual(NOT_OK)
    expect(await load(bothWorld(), 'c-still', { errors: { un1t_subscriptions: { select: inRead } } })).toEqual(NOT_OK)
  })

  it('the home studio\'s organisation, when the contact row names none', async () => {
    const tables = glofoxWorld({ contacts: [glofoxContact({ organization_id: null })] })
    // Readable: the organisation comes from the home studio.
    expect(only(await load(tables, 'c-still'))).toMatchObject({ location_id: STILL, status: 'active' })
    const db = failSelect(createFakeDb({ tables }), 'locations', 'id, organization_id')
    expect(await loadMemberMembership(db, 'c-still', { nowMs: NOW })).toEqual(NOT_OK)
  })

  it('a studio\'s zone: that studio is unknown, never dated on a guessed clock', async () => {
    const db = failSelect(createFakeDb({ tables: bothWorld() }), 'locations', 'id, timezone')
    const out = await loadMemberMembership(db, 'c-still', { nowMs: NOW })
    expect(out.ok).toBe(true)
    expect(out.studios.map((s) => [s.location_id, s.status, s.unreadable])).toEqual([
      [STILL, 'unknown', ['membership']],
      [HATCH, 'unknown', ['membership']],
    ])
  })

  it('the Glofox membership columns: the studio is listed as unknown', async () => {
    const db = failSelect(createFakeDb({ tables: glofoxWorld() }), 'contacts', 'glofox_account_active')
    const entry = only(await loadMemberMembership(db, 'c-still', { nowMs: NOW }))
    expect(entry).toMatchObject({ location_id: STILL, status: 'unknown', plan: null, unreadable: ['membership'], payment: { overdue: 'unknown', pay_link: null } })
  })

  it('the un1t.online subscriptions: the studio is listed as unknown', async () => {
    const eqRead = ({ filters }) => (filters.some((f) => f.op === 'eq' && f.column === 'un1t_user_id') ? BOOM : undefined)
    const entry = only(await load(un1tWorld(), 'c-hatch', { errors: { un1t_subscriptions: { select: eqRead } } }))
    expect(entry).toMatchObject({ location_id: HATCH, status: 'unknown', unreadable: ['membership'], credits: null })
  })

  it('the un1t.online credit balance: the membership is shown and the credits are marked unreadable, never zero', async () => {
    const eqRead = ({ filters }) => (filters.some((f) => f.op === 'eq' && f.column === 'un1t_user_id') ? BOOM : undefined)
    const entry = only(await load(un1tWorld(), 'c-hatch', { errors: { un1t_clients: { select: eqRead } } }))
    expect(entry).toMatchObject({ status: 'active', plan: 'Monthly Foundation', credits: null, unreadable: ['credits'] })
  })

  it('the un1t.online credit balance with no live subscription: unknown, since "none" could hide a credit pack', async () => {
    const eqRead = ({ filters }) => (filters.some((f) => f.op === 'eq' && f.column === 'un1t_user_id') ? BOOM : undefined)
    const entry = only(await load(un1tWorld({ un1t_subscriptions: [sub({ status: 'canceled' })] }), 'c-hatch', { errors: { un1t_clients: { select: eqRead } } }))
    expect(entry).toMatchObject({ status: 'unknown', unreadable: ['membership'] })
  })

  it('the product catalogue is not needed: the subscription carries its own name and price', async () => {
    const entry = only(await load(un1tWorld(), 'c-hatch', { errors: { un1t_products: { select: BOOM } } }))
    expect(entry).toMatchObject({ status: 'active', plan: 'Monthly Foundation', price_label: '€120 a month' })
  })
})

describe('loadMemberMembership: what never leaves', () => {
  it('no platform id, no contact id, no address and no database text', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    const tables = bothWorld({
      contacts: [glofoxContact({ glofox_membership_state: 'locked' }), un1tContact()],
      un1t_subscriptions: [sub({ status: 'past_due', past_due_at: '2026-12-05T08:00:00Z' })],
      glofox_plan_purchases: [purchase()],
      sequence_enrollments: [glofoxRun()],
    })
    const json = JSON.stringify(await load(tables, 'c-still'))
    for (const secret of ['gx-1', 'um-1', 'u-1', 'c-still', 'c-hatch', 'g-1', 'sub-1', 'prod-1', 'cat-1', 'e-gx', 'seq-1', 'member@example.test', 'Test Member', ORG]) {
      expect(json, secret).not.toContain(secret)
    }
    const failedJson = JSON.stringify(await load(bothWorld(), 'c-still', { errors: { contact_studios: { select: BOOM } } }))
    expect(failedJson).not.toContain('secret_table')
  })

  it('carries no word about making or changing a reservation (pulse-scope-no-booking)', async () => {
    const json = JSON.stringify([await load(bothWorld(), 'c-still'), await load(glofoxWorld(), 'c-nobody')])
    expect(json).not.toMatch(/book|cancel_url|pause_url|upgrade/i)
  })

  it('reads only: every query is a select', async () => {
    getGlofoxOverdueInvoices.mockResolvedValue({ ok: true, invoiceIds: ['inv-aaa'] })
    pastDueFn.mockResolvedValue({ success: true, data: [pastDueRow()] })
    const db = createFakeDb({ tables: bothWorld({ sequence_enrollments: [glofoxRun(), un1tRun()], glofox_plan_purchases: [purchase()] }) })
    await loadMemberMembership(db, 'c-still', { nowMs: NOW })
    expect(db.calls.length).toBeGreaterThan(5)
    expect(db.calls.filter((c) => c.op !== 'select')).toEqual([])
  })
})
