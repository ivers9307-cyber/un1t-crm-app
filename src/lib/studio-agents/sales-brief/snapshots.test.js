// MCPAGENT.3 — the per-person snapshots, one platform at a time, on the
// schema-checked fake database. The readers it stands on are real; only the
// paid-trial product set (which reads the live /trial page) is stubbed.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/paid-trial-products', () => ({ paidTrialProductIdsFor: vi.fn() }))
// The real list reader, wrapped so one test can make that one read fail.
vi.mock('@/lib/trial-products', async (original) => {
  const actual = await original()
  return { ...actual, loadTrialProducts: vi.fn(actual.loadTrialProducts) }
})

import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'
import { loadTrialProducts } from '@/lib/trial-products'
import { loadSnapshots, readRecentTrialBuyerIds, READS, NoMembershipPlatformError } from './snapshots.js'
import { classifyTarget } from './classify.js'
import { FREE_TRIAL_RECENT_DAYS, PAID_TRIAL_LEFTOVER_DAYS, LISTED_TRIAL_UNKNOWN_END_DAYS, REASON_KEYS } from './constants.js'
import {
  GLO, UNI, NONE, ORG, ZONE, TODAY, NOW_MS, PAID_TRIAL_PRODUCT, FREE_TRIAL_PRODUCT, PACK_PRODUCT,
  at, id, studioOf, studios, noPlatformStudio, booking, contact, studioRow, un1tClient, un1tTx, un1tBooking, un1tSub, un1tProducts,
  promo, promoClaim, glofoxTrialClaim, glofoxMembership, planPurchase, makeDb,
} from './sales-brief.test-helpers.js'

// The free trial's name: none at Glofox, the product's own title at un1t.online (set per describe).
let FREE_NAME = null
const P = id(301)
const Q = id(302)

const load = (db, studioId, contactIds, roster = []) => loadSnapshots(db, {
  studio: studioOf(studioId), contactIds, today: TODAY, roster, zone: ZONE, nowMs: NOW_MS,
})
const one = async (db, studioId, contactId = P, roster = []) => {
  const out = await load(db, studioId, [contactId], roster)
  return { snapshot: out.byContact.get(contactId), ...out }
}

beforeEach(() => {
  vi.clearAllMocks()
  paidTrialProductIdsFor.mockResolvedValue(new Set([PAID_TRIAL_PRODUCT]))
})

describe('loadSnapshots at a Glofox studio', () => {
  beforeEach(() => { FREE_NAME = null })
  const glofoxContact = (over = {}) => contact(P, 'Pat Glofox', {
    glofox_membership_status: 'lead', glofox_membership_type: null, trial_credits_remaining: null, gympass_member_id: null,
    last_attended_at: null, glofox_history_synced_at: null, ...over,
  })

  it('gives the whole shape, with every unreadable fact unknown and nothing invented', async () => {
    const { snapshot, unknownReads, aggregatorBookings } = await one(makeDb({ contacts: [glofoxContact()] }), GLO)
    expect(snapshot).toEqual({
      contact_id: P, name: 'Pat Glofox', platform: 'glofox', is_member: false, is_aggregator: false, trial: null,
      has_later_booking: false, classes_attended: { count: 0, floor: true }, never_attended: null,
      pack_credits: null, is_pack_holder: false, lapsed_member: null, past_trialist: false, promos: [], board: null, last_note: null,
      is_member_elsewhere: false, first_class_here: false, paid_trial_ended: null, trial_overrode_member: false,
      converted: null, later_bookings: 0,
    })
    expect(unknownReads).toEqual([])
    expect(aggregatorBookings.size).toBe(0)
  })

  it('a time membership is a member in any state, with or without a studio row; an unread plan type is kept off too', async () => {
    const member = (over) => glofoxContact({ glofox_membership_status: 'member', glofox_membership_type: 'time', ...over })
    const withRow = await one(makeDb({ contacts: [member({ glofox_membership_state: 'paused' })], contact_studios: [studioRow(P, GLO)] }), GLO)
    expect(withRow.snapshot.is_member).toBe(true)
    expect((await one(makeDb({ contacts: [member()] }), GLO)).snapshot.is_member).toBe(true)
    expect((await one(makeDb({ contacts: [member({ glofox_membership_type: null })] }), GLO)).snapshot.is_member).toBe(true)
    // A credit member on a class pack is not a member.
    const pack = await one(makeDb({
      contacts: [glofoxContact({ glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 })],
      contact_studios: [studioRow(P, GLO)],
    }), GLO)
    expect(pack.snapshot).toMatchObject({ is_member: false, is_pack_holder: true, pack_credits: 2 })
  })

  it('ClassPass pay-as-you-go and a Gympass id are aggregator visitors', async () => {
    expect((await one(makeDb({ contacts: [glofoxContact({ glofox_membership_status: 'classpass_payg' })] }), GLO)).snapshot.is_aggregator).toBe(true)
    expect((await one(makeDb({ contacts: [glofoxContact({ gympass_member_id: 'gp-1' })] }), GLO)).snapshot.is_aggregator).toBe(true)
  })

  it('a live paid trial comes from trial_purchases, with its end date and the Glofox balance', async () => {
    const db = makeDb({
      contacts: [glofoxContact({ glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 0 })],
      trial_purchases: [{ id: id(310), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', granted_at: at(-12), duration_days: 14, product_name: 'Two Week Reset' }],
    })
    expect((await one(db, GLO)).snapshot.trial).toEqual({
      kind: 'paid', name: 'Two Week Reset', ends_on: '2031-07-17', credits_left: 0, started_on: '2031-07-03', source: 'landing_page',
    })
  })

  describe('a paid trial that ended is not a free trial or a pack', () => {
    // Granted `daysAgo` days ago for 14 days.
    const paidTrial = (daysAgo) => ({ id: id(310), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', granted_at: at(-daysAgo), duration_days: 14, product_name: 'Two Week Reset' })
    const endedOn = (on) => ({ name: 'Two Week Reset', on })
    const of = async (row, daysAgo = 30, extra = {}) => (await one(makeDb({
      contacts: [glofoxContact(row)], contact_studios: [studioRow(P, GLO)], trial_purchases: [paidTrial(daysAgo)], ...extra,
    }), GLO)).snapshot

    it('the window is 60 days', () => {
      expect(PAID_TRIAL_LEFTOVER_DAYS).toBe(60)
    })

    it('ended 16 days ago: no trial, a past trialist, and the day it ended', async () => {
      expect(await of({})).toMatchObject({ trial: null, past_trialist: true, paid_trial_ended: endedOn('2031-06-29') })
    })

    it("leftover credits under Glofox's trial status are not a free trial", async () => {
      expect(await of({ glofox_membership_status: 'trial', trial_credits_remaining: 2 }))
        .toMatchObject({ trial: null, past_trialist: true, paid_trial_ended: endedOn('2031-06-29') })
    })

    it('leftover credits on a credit plan are not a class pack', async () => {
      const row = { glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 }
      expect(await of(row)).toMatchObject({ trial: null, past_trialist: true, is_pack_holder: false, paid_trial_ended: endedOn('2031-06-29') })
      // Without the trial the same row is a pack holder.
      expect((await one(makeDb({ contacts: [glofoxContact(row)], contact_studios: [studioRow(P, GLO)] }), GLO)).snapshot)
        .toMatchObject({ is_pack_holder: true, past_trialist: false, paid_trial_ended: null })
    })

    it('a member now is not a past trialist', async () => {
      expect(await of({ glofox_membership_status: 'member', glofox_membership_type: 'time' }))
        .toMatchObject({ is_member: true, trial: null, past_trialist: false })
    })

    it('the last day of the window still counts; the day after, the credits are judged as before', async () => {
      // Granted 74 days ago for 14: ended 60 days ago.
      const row = { glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 }
      expect(await of(row, 74)).toMatchObject({ is_pack_holder: false, past_trialist: true, paid_trial_ended: endedOn('2031-05-16') })
      expect(await of(row, 75)).toMatchObject({ is_pack_holder: true, past_trialist: false, paid_trial_ended: null })
      const free = await of({ glofox_membership_status: 'trial', trial_credits_remaining: 2 }, 75)
      expect(free).toMatchObject({ trial: { kind: 'free', name: FREE_NAME, ends_on: null, credits_left: 2, started_on: null, source: 'platform' }, paid_trial_ended: null })
    })

    it('a trial still running today is a live paid trial, not an ended one', async () => {
      expect(await of({}, 14)).toMatchObject({ trial: { kind: 'paid', ends_on: TODAY }, past_trialist: false, paid_trial_ended: null })
    })
  })

  it("a free trial has no end date unless a granted promo claim that has not expired gives one; 'no_sale_trial' is a finished trial", async () => {
    const trial = glofoxContact({ glofox_membership_status: 'trial', trial_credits_remaining: 1 })
    const live = await one(makeDb({ contacts: [trial], corp_promo_claims: [promoClaim(GLO, P, 'k', { expires_at: at(3) })] }), GLO)
    expect(live.snapshot.trial).toEqual({ kind: 'free', name: FREE_NAME, ends_on: '2031-07-18', credits_left: 1, started_on: null, source: 'platform' })
    const expired = await one(makeDb({ contacts: [trial], corp_promo_claims: [promoClaim(GLO, P, 'k', { expires_at: at(-3) })] }), GLO)
    expect(expired.snapshot.trial).toEqual({ kind: 'free', name: FREE_NAME, ends_on: null, credits_left: 1, started_on: null, source: 'platform' })
    expect((await one(makeDb({ contacts: [glofoxContact({ glofox_membership_status: 'no_sale_trial' })] }), GLO)).snapshot.trial).toBeNull()
  })

  // Glofox's `trial` status is lifetime: thousands of contacts hold it long after the trial.
  describe('a free trial must be a current one', () => {
    const MEMBER = 'gfx-member-1'
    const old = (over = {}) => glofoxContact({
      glofox_membership_status: 'trial', trial_credits_remaining: 0, glofox_member_id: MEMBER, created_at: at(-400), ...over,
    })
    const of = async (tables) => (await one(makeDb(tables), GLO)).snapshot

    it('the window is 30 days', () => {
      expect(FREE_TRIAL_RECENT_DAYS).toBe(30)
    })

    it('the status alone, long after the trial, is no trial: a past trialist', async () => {
      expect(await of({ contacts: [old()] })).toMatchObject({ trial: null, past_trialist: true })
      // No credits read, no creation date, no Glofox member id: still nothing that says "current".
      const bare = await of({ contacts: [old({ trial_credits_remaining: null, glofox_member_id: null, created_at: null })] })
      expect(bare).toMatchObject({ trial: null, past_trialist: true })
    })

    it('trial credits still held make it current', async () => {
      expect(await of({ contacts: [old({ trial_credits_remaining: 1 })] }))
        .toMatchObject({ trial: { kind: 'free', name: FREE_NAME, ends_on: null, credits_left: 1, started_on: null, source: 'platform' }, past_trialist: false })
    })

    it('a granted promo claim that has not expired makes it current; an expired or ungranted one does not', async () => {
      const live = await of({ contacts: [old()], corp_promo_claims: [promoClaim(GLO, P, 'k', { expires_at: at(3) })] })
      expect(live).toMatchObject({ trial: { kind: 'free', name: FREE_NAME, ends_on: '2031-07-18', credits_left: 0, started_on: null, source: 'platform' }, past_trialist: false })
      const expired = await of({ contacts: [old()], corp_promo_claims: [promoClaim(GLO, P, 'k', { expires_at: at(-3) })] })
      expect(expired).toMatchObject({ trial: null, past_trialist: true })
      const failed = await of({ contacts: [old()], corp_promo_claims: [promoClaim(GLO, P, 'k', { expires_at: at(3), status: 'failed' })] })
      expect(failed).toMatchObject({ trial: null, past_trialist: true })
    })

    it("a Glofox trial claim for this member at this studio in the last 30 days makes it current", async () => {
      const recent = await of({ contacts: [old()], glofox_trial_claims: [glofoxTrialClaim(GLO, MEMBER, { claimed_at: at(-30) })] })
      expect(recent).toMatchObject({ trial: { kind: 'free', name: FREE_NAME, ends_on: null, credits_left: 0, started_on: null, source: 'platform' }, past_trialist: false })

      const not = async (claim, contactOver) => expect(await of({ contacts: [old(contactOver)], glofox_trial_claims: [claim] }))
        .toMatchObject({ trial: null, past_trialist: true })
      await not(glofoxTrialClaim(GLO, MEMBER, { claimed_at: at(-31) }))
      await not(glofoxTrialClaim(UNI, MEMBER))
      await not(glofoxTrialClaim(GLO, 'gfx-somebody-else'))
      // A released claim is one where nothing was bought.
      await not(glofoxTrialClaim(GLO, MEMBER, { released_at: at(-2), release_reason: 'purchase_failed' }))
      await not(glofoxTrialClaim(GLO, MEMBER), { glofox_member_id: null })
    })

    it('a contact created in the last 30 days makes it current', async () => {
      expect(await of({ contacts: [old({ created_at: at(-30) })] }))
        .toMatchObject({ trial: { kind: 'free', name: FREE_NAME, ends_on: null, credits_left: 0, started_on: null, source: 'platform' }, past_trialist: false })
      expect(await of({ contacts: [old({ created_at: at(-31) })] })).toMatchObject({ trial: null, past_trialist: true })
    })

    it("'no_sale_trial' is a finished trial however new the contact: a past trialist, never a trial", async () => {
      const finished = old({ glofox_membership_status: 'no_sale_trial', trial_credits_remaining: 2, created_at: at(-5) })
      expect(await of({ contacts: [finished] })).toMatchObject({ trial: null, past_trialist: true })
    })

    it('neither status: not a past trialist', async () => {
      for (const status of ['lead', 'ex_member', 'credit_member', null]) {
        expect((await of({ contacts: [old({ glofox_membership_status: status })] })).past_trialist).toBe(false)
      }
    })

    it('a person on a live paid trial is not a past trialist', async () => {
      const paid = await of({
        contacts: [old()],
        trial_purchases: [{ id: id(310), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', granted_at: at(-12), duration_days: 14 }],
      })
      expect(paid).toMatchObject({ trial: { kind: 'paid', ends_on: '2031-07-17' }, past_trialist: false })
    })

    it('a read that could have said "current" failing leaves both unknown, and is named', async () => {
      const failing = (table, tables = { contacts: [old()] }) => one(makeDb(tables, { [table]: { select: { message: 'boom' } } }), GLO)
      const trialClaims = await failing('glofox_trial_claims')
      expect(trialClaims.unknownReads).toEqual([READS.GLOFOX_TRIAL_CLAIMS])
      expect(trialClaims.snapshot).toMatchObject({ trial: null, past_trialist: null })
      const promoClaims = await failing('corp_promo_claims')
      expect(promoClaims.unknownReads).toEqual([READS.PROMO_CLAIMS])
      expect(promoClaims.snapshot).toMatchObject({ trial: null, past_trialist: null })
      // The paid-trial window unread: nobody can say they are not on a paid trial today.
      const signals = await failing('whatsapp_conversations')
      expect(signals.snapshot).toMatchObject({ trial: null, past_trialist: null })
      // What is known still decides: credits held are a current trial whatever else failed.
      const held = await failing('glofox_trial_claims', { contacts: [old({ trial_credits_remaining: 2 })] })
      expect(held.snapshot).toMatchObject({ trial: { kind: 'free', credits_left: 2 }, past_trialist: false })
    })
  })

  it('never attended is certain only once the history was read; the count is a floor from attended bookings', async () => {
    const read = await one(makeDb({ contacts: [glofoxContact({ glofox_history_synced_at: at(-1) })] }), GLO)
    expect(read.snapshot).toMatchObject({ never_attended: true, classes_attended: { count: 0, floor: false } })
    const been = await one(makeDb({
      contacts: [glofoxContact({ last_attended_at: at(-3), glofox_history_synced_at: at(-1) })],
      class_bookings: [
        booking(GLO, 'e1', P, { starts_at: at(-3), status: 'BOOKED', attended: true }),
        booking(GLO, 'e2', P, { starts_at: at(-9), status: 'BOOKED', attended: true }),
        // Another studio's attended class is not this studio's.
        booking(UNI, 'un1t:e3', P, { starts_at: at(-4), status: 'ATTENDED', attended: true }),
      ],
    }), GLO)
    expect(been.snapshot).toMatchObject({ never_attended: false, first_class_here: false, classes_attended: { count: 2, floor: true } })
  })

  describe('first ever class means ever, at any studio of the organisation', () => {
    const fresh = () => glofoxContact({ glofox_history_synced_at: at(-1) })
    const elsewhere = booking(UNI, 'un1t:e3', P, { starts_at: at(-4), status: 'ATTENDED', attended: true })

    it('attended at the sister studio, never here: not a first ever class, a first class at this studio, the count left as this studio has it', async () => {
      const { snapshot, unknownReads } = await one(makeDb({ contacts: [fresh()], class_bookings: [elsewhere] }), GLO)
      expect(unknownReads).toEqual([])
      expect(snapshot).toMatchObject({ never_attended: false, first_class_here: true, classes_attended: { count: 0, floor: true } })
    })

    it('a booking elsewhere that was not attended changes nothing', async () => {
      const booked = booking(UNI, 'un1t:e3', P, { starts_at: at(-4) })
      expect((await one(makeDb({ contacts: [fresh()], class_bookings: [booked] }), GLO)).snapshot)
        .toMatchObject({ never_attended: true, first_class_here: false, classes_attended: { count: 0, floor: false } })
    })

    it("another organisation's class is not this organisation's", async () => {
      const OTHER = id(390)
      const db = makeDb({
        locations: [...studios(), { id: OTHER, name: 'Other', organization_id: id(391), membership_source: 'glofox', timezone: ZONE, settings: {} }],
        contacts: [fresh()],
        class_bookings: [booking(OTHER, 'x1', P, { starts_at: at(-4), attended: true })],
      })
      expect((await one(db, GLO)).snapshot).toMatchObject({ never_attended: true, first_class_here: false })
    })

    it('an attended class here that the contact row missed is not a first class of any kind', async () => {
      const here = booking(GLO, 'e1', P, { starts_at: at(-4), attended: true })
      expect((await one(makeDb({ contacts: [fresh()], class_bookings: [here, elsewhere] }), GLO)).snapshot)
        .toMatchObject({ never_attended: false, first_class_here: false })
    })

    it('the read failing leaves it unknown, and is named', async () => {
      const db = makeDb({ contacts: [fresh()] }, {
        class_bookings: { select: (q) => (q.filters.some((f) => f.column === 'attended') ? { message: 'boom' } : null) },
      })
      const { snapshot, unknownReads } = await one(db, GLO)
      expect(unknownReads).toEqual([READS.ATTENDED_ANYWHERE])
      expect(snapshot).toMatchObject({ never_attended: null, first_class_here: false, classes_attended: { count: 0, floor: true } })
    })

    it('is not read for a person who has been here before', async () => {
      const db = makeDb({ contacts: [glofoxContact({ last_attended_at: at(-3), glofox_history_synced_at: at(-1) })] })
      await one(db, GLO)
      expect(db.calls.some((c) => c.table === 'class_bookings' && c.filters.some((f) => f.column === 'attended'))).toBe(false)
    })
  })

  it('a current member of the sister studio is a member elsewhere, and a member here is not', async () => {
    const sister = await one(makeDb({ contacts: [glofoxContact()], contact_studios: [studioRow(P, GLO), studioRow(P, UNI, { membership_status: 'active' })] }), GLO)
    expect(sister.snapshot).toMatchObject({ is_member: false, is_member_elsewhere: true })
    const both = await one(makeDb({
      contacts: [glofoxContact({ glofox_membership_status: 'member', glofox_membership_type: 'time' })],
      contact_studios: [studioRow(P, GLO), studioRow(P, UNI, { membership_status: 'active' })],
    }), GLO)
    expect(both.snapshot).toMatchObject({ is_member: true, is_member_elsewhere: false })
    const ended = await one(makeDb({ contacts: [glofoxContact()], contact_studios: [studioRow(P, GLO), studioRow(P, UNI, { membership_status: 'ended' })] }), GLO)
    expect(ended.snapshot).toMatchObject({ is_member: false, is_member_elsewhere: false })
  })

  it('lapsed: an ex member or a recorded cancel is true, a lapsed ClassPass account is not, anything else is unknown', async () => {
    const ex = (type) => glofoxContact({ glofox_membership_status: 'ex_member', glofox_membership_type: type })
    expect((await one(makeDb({ contacts: [ex('time')] }), GLO)).snapshot.lapsed_member).toBe(true)
    expect((await one(makeDb({ contacts: [ex(null)] }), GLO)).snapshot.lapsed_member).toBe(true)
    expect((await one(makeDb({ contacts: [ex('payg')] }), GLO)).snapshot.lapsed_member).toBeNull()
    const logged = makeDb({
      contacts: [glofoxContact()],
      membership_transitions: [
        { id: id(320), contact_id: P, location_id: GLO, occurred_at: at(-60), kind: 'recurring_cancel' },
        { id: id(321), contact_id: Q, location_id: GLO, occurred_at: at(-60), kind: 'recurring_start' },
      ],
    })
    expect((await one(logged, GLO)).snapshot.lapsed_member).toBe(true)
    expect((await one(makeDb({ contacts: [glofoxContact()] }), GLO)).snapshot.lapsed_member).toBeNull()
  })

  it("reads the open deal's board and column, the newest staff note or CRM task, the later booking and the promos, at this studio", async () => {
    const db = makeDb({
      contacts: [glofoxContact()],
      pipelines: [{ id: id(330), location_id: GLO, key: 'paid_trial', name: '€39 Trial' }],
      pipeline_stages: [{ id: id(331), pipeline_id: id(330), location_id: GLO, name: 'Day 7', slug: 'paid_trial_day_7' }],
      deals: [
        { id: id(332), title: 'x', contact_id: P, location_id: GLO, status: 'open', pipeline_id: id(330), stage_id: id(331), stage_entered_at: at(-2) },
        { id: id(333), title: 'x', contact_id: P, location_id: GLO, status: 'lost', pipeline_id: id(330), stage_id: id(331), stage_entered_at: at(-1) },
        { id: id(334), title: 'x', contact_id: P, location_id: UNI, status: 'open', pipeline_id: id(330), stage_id: id(331), stage_entered_at: at(0) },
      ],
      notes: [
        { id: id(340), contact_id: P, location_id: GLO, content: 'Old note', created_at: at(-20) },
        { id: id(341), contact_id: P, location_id: UNI, content: 'Other studio note', created_at: at(-1) },
      ],
      activities: [
        { id: id(350), subject: 'Call about joining', contact_id: P, location_id: GLO, kind: 'task', source: 'crm', created_at: '2031-07-10T23:30:00.000Z' },
        { id: id(351), subject: 'Booked a class', contact_id: P, location_id: GLO, kind: 'event', source: 'crm', created_at: at(-1) },
        { id: id(352), subject: 'Glofox interaction', contact_id: P, location_id: GLO, kind: 'task', source: 'glofox', created_at: at(-1) },
      ],
      class_bookings: [booking(GLO, 'e9', P, { starts_at: at(3) })],
      corp_promos: [promo(GLO, 'k', 'Open Week')],
      corp_promo_claims: [promoClaim(GLO, P, 'k')],
    })
    const { snapshot } = await one(db, GLO)
    expect(snapshot.board).toEqual({ pipeline: '€39 Trial', stage: 'Day 7' })
    // 23:30 UTC on the 10th is the 11th in Dublin.
    expect(snapshot.last_note).toEqual({ at: '2031-07-11', text: 'Call about joining' })
    expect(snapshot.has_later_booking).toBe(true)
    expect(snapshot.promos).toEqual([{ name: 'Open Week', claimed_at: at(-10) }])
  })

  it('each failed read is named, and its facts are unknown for everyone', async () => {
    const tables = {
      contacts: [glofoxContact({ glofox_membership_status: 'trial', trial_credits_remaining: 1, glofox_history_synced_at: at(-1) })],
      corp_promos: [promo(GLO, 'k', 'Open Week')],
      corp_promo_claims: [promoClaim(GLO, P, 'k')],
    }
    const failing = async (table, where = () => true) => one(makeDb(tables, {
      [table]: { select: (q) => (where(q) ? { message: 'boom' } : null) },
    }), GLO)
    const has = (q, column) => q.filters.some((f) => f.column === column)

    const signals = await failing('whatsapp_conversations')
    expect(signals.unknownReads).toEqual([READS.GLOFOX_SIGNALS])
    expect(signals.snapshot).toMatchObject({ trial: null, never_attended: true, promos: [{ name: 'Open Week', claimed_at: at(-10) }] })

    const later = await failing('class_bookings', (q) => has(q, 'starts_at'))
    expect(later.unknownReads).toEqual([READS.LATER_BOOKINGS])
    expect(later.snapshot.has_later_booking).toBeNull()

    const claims = await failing('corp_promo_claims')
    expect(claims.unknownReads).toEqual([READS.PROMO_CLAIMS])
    expect(claims.snapshot.promos).toEqual([])

    const purchases = await failing('glofox_invoices')
    expect(purchases.unknownReads).toEqual([READS.PROMO_PURCHASES])
    expect(purchases.snapshot.promos).toEqual([])

    expect((await failing('membership_transitions')).unknownReads).toEqual([READS.GLOFOX_CANCELS])
    expect((await failing('deals')).unknownReads).toEqual([READS.BOARD])
    expect((await failing('notes')).unknownReads).toEqual([READS.LAST_NOTE])
    expect((await failing('un1t_clients')).unknownReads).toEqual([READS.PACK_HOLDERS])
  })

  it('throws when the platform, the members or the contact rows cannot be read', async () => {
    const tables = { contacts: [glofoxContact()] }
    await expect(one(makeDb(tables, { locations: { select: { message: 'boom' } } }), GLO)).rejects.toThrow(/membership source/)
    await expect(one(makeDb(tables, { contact_studios: { select: { message: 'boom' } } }), GLO)).rejects.toThrow()
    await expect(one(makeDb(tables, { contacts: { select: { message: 'boom' } } }), GLO)).rejects.toThrow()
  })
})

describe('loadSnapshots at a un1t.online studio', () => {
  // A person at both studios: every Glofox column says "Stillorgan member with credits".
  const dual = () => contact(P, 'Pat Both', {
    glofox_membership_status: 'member', glofox_membership_type: 'time', trial_credits_remaining: 9,
    gympass_member_id: 'gp-9', last_attended_at: at(-1), glofox_history_synced_at: at(-1),
  })
  const base = (tables = {}) => ({ contacts: [dual()], un1t_products: un1tProducts(), ...tables })
  beforeEach(() => { FREE_NAME = 'Free trial' })

  it("never reads a Glofox column: a member of the Glofox studio is a first-timer here on this studio's own rows", async () => {
    const db = makeDb(base({
      contact_studios: [studioRow(P, GLO), studioRow(P, UNI)],
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 2 })],
      un1t_transactions: [un1tTx(P, 'u1', FREE_TRIAL_PRODUCT, { remote_created_at: at(-2) })],
      un1t_bookings: [un1tBooking(P, 'u1', 'ev1', { remote_created_at: at(-1) })],
    }))
    const { snapshot, unknownReads } = await one(db, UNI)
    expect(unknownReads).toEqual([])
    expect(snapshot).toEqual({
      contact_id: P, name: 'Pat Both', platform: 'un1t_online', is_member: false, is_aggregator: false,
      trial: { kind: 'free', name: FREE_NAME, ends_on: '2031-07-27', credits_left: 2, started_on: '2031-07-13', source: 'platform' },
      has_later_booking: false, classes_attended: { count: 0, floor: false }, never_attended: true,
      pack_credits: 0, is_pack_holder: false, lapsed_member: false, past_trialist: false, promos: [], board: null, last_note: null,
      // A paying member of the sister studio: read from the member loader, never from a Glofox column here.
      is_member_elsewhere: true, first_class_here: false, paid_trial_ended: null, trial_overrode_member: false,
      converted: null, later_bookings: 0,
    })
    // And the reverse: the Glofox studio's brief reads its own columns and calls this person a member.
    expect((await one(db, GLO)).snapshot).toMatchObject({ platform: 'glofox', is_member: true, trial: null })
  })

  it('an active membership at this studio is a member; an ended one is a lapsed member', async () => {
    const member = await one(makeDb(base({ contact_studios: [studioRow(P, UNI, { membership_status: 'active' })] })), UNI)
    expect(member.snapshot).toMatchObject({ is_member: true, lapsed_member: false })
    const ended = await one(makeDb(base({ contact_studios: [studioRow(P, UNI, { membership_status: 'ended' })] })), UNI)
    expect(ended.snapshot).toMatchObject({ is_member: false, lapsed_member: true })
  })

  describe('a paused subscription is still a member', () => {
    // The sync writes 'ended' on the studio row for anything but active, trialing or past due.
    const endedRow = [studioRow(P, UNI, { membership_status: 'ended' })]
    const of = (subs, errors) => one(makeDb(base({ contact_studios: endedRow, un1t_subscriptions: subs }), errors), UNI)

    it('status paused, or paused and not ended: a member, never a lapsed one', async () => {
      expect((await of([un1tSub(P, 'u1', { status: 'paused' })])).snapshot).toMatchObject({ is_member: true, lapsed_member: false, past_trialist: false })
      expect((await of([un1tSub(P, 'u1', { status: 'active', paused_at: at(-5) })])).snapshot).toMatchObject({ is_member: true, lapsed_member: false })
    })

    it('a cancelled subscription that was once paused, and somebody else\'s pause, are not', async () => {
      expect((await of([un1tSub(P, 'u1', { status: 'canceled', paused_at: at(-50) })])).snapshot).toMatchObject({ is_member: false, lapsed_member: true })
      expect((await of([un1tSub(Q, 'u2', { status: 'paused' })])).snapshot).toMatchObject({ is_member: false, lapsed_member: true })
    })

    it("a paused row the latest pull did not see is stale: it holds no membership", async () => {
      const subs = [un1tSub(P, 'u1', { status: 'paused', synced_at: at(-1) }), un1tSub(Q, 'u2', { status: 'active', synced_at: at(0) })]
      expect((await of(subs)).snapshot).toMatchObject({ is_member: false, lapsed_member: true })
    })

    it("another studio's paused subscription is not this studio's membership", async () => {
      expect((await of([un1tSub(P, 'u1', { status: 'paused', location_id: GLO })])).snapshot).toMatchObject({ is_member: false, lapsed_member: true })
    })

    it('throws when the subscriptions cannot be read: a paused member must never be flagged', async () => {
      await expect(of([un1tSub(P, 'u1', { status: 'paused' })], { un1t_subscriptions: { select: { message: 'boom' } } })).rejects.toThrow()
    })

    it('is not read at a Glofox studio', async () => {
      const db = makeDb({ contacts: [contact(P, 'Pat')], un1t_subscriptions: [un1tSub(P, 'u1', { status: 'paused' })] })
      await one(db, GLO)
      expect(db.calls.some((c) => c.table === 'un1t_subscriptions')).toBe(false)
    })
  })

  it('a current member of the sister studio is a member elsewhere', async () => {
    const tables = base({ contact_studios: [studioRow(P, GLO), studioRow(P, UNI)] })
    expect((await one(makeDb(tables), UNI)).snapshot).toMatchObject({ is_member: false, is_member_elsewhere: true })
    // A member here is described by this studio, whatever the sister studio says.
    const here = base({ contact_studios: [studioRow(P, GLO), studioRow(P, UNI, { membership_status: 'active' })] })
    expect((await one(makeDb(here), UNI)).snapshot).toMatchObject({ is_member: true, is_member_elsewhere: false })
    const visitor = { contacts: [contact(P, 'Pat Visitor')], contact_studios: [studioRow(P, GLO), studioRow(P, UNI)] }
    expect((await one(makeDb(visitor), UNI)).snapshot).toMatchObject({ is_member: false, is_member_elsewhere: false })
  })

  it('first ever class is across the organisation: attended at the sister studio is a first class at this studio only', async () => {
    const tables = (bookings) => ({
      contacts: [contact(P, 'Pat Visitor')], un1t_products: un1tProducts(), un1t_clients: [un1tClient(P, 'u1')], class_bookings: bookings,
    })
    const never = await one(makeDb(tables([])), UNI)
    expect(never.snapshot).toMatchObject({ never_attended: true, first_class_here: false, classes_attended: { count: 0, floor: false } })
    const sister = await one(makeDb(tables([booking(GLO, 'e1', P, { starts_at: at(-9), attended: true })])), UNI)
    expect(sister.unknownReads).toEqual([])
    expect(sister.snapshot).toMatchObject({ never_attended: false, first_class_here: true, classes_attended: { count: 0, floor: false } })
    const failed = await one(makeDb(tables([]), {
      class_bookings: { select: (q) => (q.filters.some((f) => f.column === 'attended') ? { message: 'boom' } : null) },
    }), UNI)
    expect(failed.unknownReads).toEqual([READS.ATTENDED_ANYWHERE])
    expect(failed.snapshot).toMatchObject({ never_attended: null, first_class_here: false })
  })

  it('a paid trial is judged by the amount paid; a zero-price sale of the same product is a free trial', async () => {
    const paid = await one(makeDb(base({
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 4 })],
      un1t_transactions: [un1tTx(P, 'u1', PAID_TRIAL_PRODUCT, { amount_cents: 3900, remote_created_at: at(-12) })],
    })), UNI)
    // Sold at the desk: no landing-page purchase, so the name is the product's own title
    // and the trial began the day of its own sale (SALESBRIEF.2).
    expect(paid.snapshot.trial).toEqual({
      kind: 'paid', name: 'The Trial', ends_on: '2031-07-17', credits_left: 4, started_on: '2031-07-03', source: 'landing_page',
    })
    expect(paid.snapshot).toMatchObject({ is_pack_holder: false, pack_credits: 0 })

    const free = await one(makeDb(base({
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 0 })],
      un1t_transactions: [un1tTx(P, 'u1', PAID_TRIAL_PRODUCT, { amount_cents: 0, remote_created_at: at(-12) })],
    })), UNI)
    expect(free.snapshot.trial).toMatchObject({ kind: 'free', ends_on: '2031-07-17' })
  })

  it('trial credits are what the trial granted less the bookings charged since, never the whole balance', async () => {
    const db = makeDb(base({
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 0 })],
      un1t_transactions: [un1tTx(P, 'u1', FREE_TRIAL_PRODUCT, { remote_created_at: at(-5) })],
      un1t_bookings: ['ev1', 'ev2', 'ev3'].map((ev) => un1tBooking(P, 'u1', ev, { remote_created_at: at(-2) })),
      class_bookings: [
        booking(UNI, 'un1t:ev1', P, { starts_at: at(-2), status: 'ATTENDED', attended: true }),
        booking(UNI, 'un1t:ev2', P, { starts_at: at(-1), status: 'ATTENDED', attended: true }),
      ],
    }))
    const { snapshot } = await one(db, UNI)
    expect(snapshot.trial).toEqual({ kind: 'free', name: FREE_NAME, ends_on: '2031-07-24', credits_left: 0, started_on: '2031-07-10', source: 'platform' })
    expect(snapshot).toMatchObject({ classes_attended: { count: 2, floor: false }, never_attended: false, has_later_booking: false })
  })

  it('an old trial whose product has no expiry is a trial only while it holds credits', async () => {
    const noExpiry = un1tProducts().map((p) => (p.un1t_id === FREE_TRIAL_PRODUCT ? { ...p, raw: {} } : p))
    const tx = un1tTx(P, 'u1', FREE_TRIAL_PRODUCT, { remote_created_at: at(-300) })
    const used = await one(makeDb({ contacts: [dual()], un1t_products: noExpiry, un1t_clients: [un1tClient(P, 'u1')], un1t_transactions: [tx] }), UNI)
    expect(used.snapshot.trial).toBeNull()
    const holding = await one(makeDb({ contacts: [dual()], un1t_products: noExpiry, un1t_clients: [un1tClient(P, 'u1', { credit_balance: 3 })], un1t_transactions: [tx] }), UNI)
    expect(holding.snapshot.trial).toEqual({ kind: 'free', name: FREE_NAME, ends_on: null, credits_left: 3, started_on: '2030-09-18', source: 'platform' })
    expect(used.snapshot.past_trialist).toBe(true)
    expect(holding.snapshot.past_trialist).toBe(false)
  })

  it('a past trialist: a trial once taken that is over, at this studio, and not a member', async () => {
    const tx = (days) => un1tTx(P, 'u1', FREE_TRIAL_PRODUCT, { remote_created_at: at(days) })
    const of = async (tables, errors) => (await one(makeDb(base(tables), errors), UNI)).snapshot
    const client = [un1tClient(P, 'u1')]
    // Ended by its date 46 days ago, no credits held.
    expect(await of({ un1t_clients: client, un1t_transactions: [tx(-60)] })).toMatchObject({ past_trialist: true, is_member: false })
    // Still inside its window.
    expect((await of({ un1t_clients: client, un1t_transactions: [tx(-2)] })).past_trialist).toBe(false)
    // Never took a trial.
    expect((await of({ un1t_clients: client })).past_trialist).toBe(false)
    // A member now.
    const member = await of({ un1t_clients: client, un1t_transactions: [tx(-60)], contact_studios: [studioRow(P, UNI, { membership_status: 'active' })] })
    expect(member).toMatchObject({ is_member: true, past_trialist: false })
    // The trial readers failing: unknown, never a guess.
    expect((await of({ un1t_clients: client, un1t_transactions: [tx(-60)] }, { whatsapp_conversations: { select: { message: 'boom' } } })).past_trialist).toBeNull()
    expect((await of({ un1t_clients: client, un1t_transactions: [tx(-60)] }, { un1t_bookings: { select: { message: 'boom' } } })).past_trialist).toBeNull()
  })

  it('a paid class pack is a pack holder with its paid credits; free promo credits are never paid', async () => {
    const db = makeDb(base({
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 3, last_attended_at: at(-3) })],
      un1t_transactions: [un1tTx(P, 'u1', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-40) })],
      corp_promos: [promo(UNI, 'k', 'Three free')],
      corp_promo_claims: [promoClaim(UNI, P, 'k', { credits: 2, created_at: at(-1), expires_at: at(6) })],
    }))
    const { snapshot } = await one(db, UNI)
    expect(snapshot).toMatchObject({ is_pack_holder: true, pack_credits: 1, trial: null })
    // The account says they have trained here, the class mirror holds nothing: not a first class, and no count.
    expect(snapshot).toMatchObject({ never_attended: false, classes_attended: { count: null, floor: false } })
    // The pack was bought before the claim: still a claimer with nothing bought since.
    expect(snapshot.promos).toEqual([{ name: 'Three free', claimed_at: at(-1) }])
  })

  it('an aggregator is a fact about a booking: by its source, or by its member reference', async () => {
    const roster = [
      { id: 'c1', event_id: 'un1t:ev1', bookings: [{ contact_id: P, raw_source: 'classpass' }, { contact_id: Q, raw_source: 'direct' }] },
      { id: 'c2', event_id: 'un1t:ev2', bookings: [{ contact_id: P, raw_source: 'direct' }, { contact_id: Q, raw_source: null }] },
      { id: 'c3', event_id: 'un1t:ev3', bookings: [{ contact_id: Q, raw_source: 'wellhub' }] },
    ]
    const db = makeDb(base({
      contacts: [dual(), contact(Q, 'Quinn')],
      un1t_clients: [un1tClient(Q, 'u2')],
      un1t_bookings: [un1tBooking(Q, 'u2', 'ev2', { source: null, external_member_ref: 'ref-7' })],
    }))
    const out = await load(db, UNI, [P, Q], roster)
    expect([...out.aggregatorBookings].sort()).toEqual([`c1:${P}`, `c2:${Q}`, `c3:${Q}`])
    expect(out.byContact.get(P).is_aggregator).toBe(true)
  })

  it('each failed read is named, and its facts are unknown for everyone', async () => {
    const tables = base({
      contact_studios: [studioRow(P, UNI, { membership_status: 'ended' })],
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 1 })],
      un1t_transactions: [
        un1tTx(P, 'u1', FREE_TRIAL_PRODUCT, { remote_created_at: at(-2) }),
        un1tTx(P, 'u1', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-40) }),
      ],
    })
    const failing = (table, where = () => true) => one(makeDb(tables, {
      [table]: { select: (q) => (where(q) ? { message: 'boom' } : null) },
    }), UNI)

    const signals = await failing('whatsapp_conversations')
    expect(signals.unknownReads).toEqual([READS.UN1T_SIGNALS])
    expect(signals.snapshot).toMatchObject({ trial: null, never_attended: null, classes_attended: { count: null, floor: false }, lapsed_member: true })

    const credits = await failing('un1t_bookings')
    expect(credits.unknownReads).toEqual([READS.UN1T_CREDITS])
    expect(credits.snapshot).toMatchObject({ pack_credits: null, never_attended: null, trial: { kind: 'free', ends_on: '2031-07-27', credits_left: null } })

    const claims = await failing('corp_promo_claims')
    expect(claims.unknownReads).toEqual([READS.PROMO_CLAIMS])
    // Without the promo grants a free credit cannot be told from a paid one.
    expect(claims.snapshot).toMatchObject({ pack_credits: null, promos: [] })

    paidTrialProductIdsFor.mockRejectedValue(new Error('settings unreadable'))
    const products = await one(makeDb(tables), UNI)
    expect(products.unknownReads).toEqual([READS.UN1T_SIGNALS, READS.UN1T_CREDITS].sort())
    expect(products.snapshot).toMatchObject({ trial: null, pack_credits: null, is_member: false, lapsed_member: true })
  })

  it('throws when the members cannot be read: nobody can be safely flagged', async () => {
    await expect(one(makeDb(base(), { contact_studios: { select: { message: 'boom' } } }), UNI)).rejects.toThrow()
  })
})

describe('loadSnapshots', () => {
  it('reads nothing for nobody, and a booked contact whose row is gone has no snapshot', async () => {
    const db = makeDb({})
    expect(await load(db, GLO, [])).toEqual({ byContact: new Map(), unknownReads: [], aggregatorBookings: new Set(), platform: 'glofox' })
    // Only the studio's platform: a studio with none has no brief, on an empty day too.
    expect(db.calls.map((c) => c.table)).toEqual(['locations'])
    expect((await load(makeDb({}), GLO, [P])).byContact.size).toBe(0)
  })

  describe('a studio with no membership platform', () => {
    const bare = (source) => ({ id: NONE, name: 'Bare Studio', organization_id: ORG, timezone: ZONE, membership_source: source })
    const at3 = (source, ids = [P]) => loadSnapshots(
      makeDb({ locations: [...studios(), noPlatformStudio({ membership_source: source })], contacts: [contact(P, 'Pat', { glofox_membership_status: 'trial', trial_credits_remaining: 2 })] }),
      { studio: bare(source), contactIds: ids, today: TODAY, roster: [], zone: ZONE, nowMs: NOW_MS },
    )

    it("throws NoMembershipPlatformError: nobody is judged from another studio's Glofox columns", async () => {
      await expect(at3('none')).rejects.toBeInstanceOf(NoMembershipPlatformError)
      await expect(at3('none', [])).rejects.toBeInstanceOf(NoMembershipPlatformError)
    })

    it('a source it does not recognise is no platform either', async () => {
      await expect(at3('something_new')).rejects.toBeInstanceOf(NoMembershipPlatformError)
    })

    it("the legacy 'un1t' source is un1t.online", async () => {
      const out = await at3('un1t')
      expect(out.byContact.get(P).platform).toBe('un1t_online')
    })
  })
})

// ── TRIALPRODUCTS.3: the studio's Trial products list ────────────────────────

/** The two studios, with `list` saved as one studio's Trial products. */
const withList = (studioId, list) => studios().map((st) => (st.id === studioId
  ? { ...st, settings: { ...st.settings, trial_products: list } } : st))
const tablesRead = (db) => db.calls.map((c) => c.table)

describe('a product on the Trial products list, at a Glofox studio', () => {
  const INTRO = 'mem-intro'
  const STARTER = 'mem-starter'
  const REAL = 'mem-real'
  const days = (n) => [{ active: true, expiry: { interval: 'day', interval_count: n } }]
  // One plan, 14 days long by the catalogue.
  const intro = () => glofoxMembership(INTRO, 'Intro Fortnight', [{ code: 'p1', name: '14 days', credits: days(14) }])
  // Two plans: only one of them is a trial.
  const starter = () => glofoxMembership(STARTER, 'Starter', [
    { code: 'p-a', name: 'Two weeks', credits: [{ active: true, expiry: { interval: 'week', interval_count: 2 } }] },
    { code: 'p-b', name: 'Monthly', credits: [{ active: true, expiry: { interval: 'month', interval_count: 1 } }] },
  ])
  const entry = (productId, over = {}) => ({ platform: 'glofox', product_id: productId, ...over })
  const person = (over = {}) => contact(P, 'Pat Glofox', {
    glofox_membership_status: 'lead', glofox_membership_type: null, trial_credits_remaining: null, gympass_member_id: null,
    last_attended_at: null, glofox_history_synced_at: null, glofox_member_id: 'gfx-1', created_at: at(-400), ...over,
  })
  const timeMember = () => person({ glofox_membership_status: 'member', glofox_membership_type: 'time' })
  const world = ({ list = [entry(INTRO)], row = person(), purchases = [], catalogue = [intro(), starter()], ...tables } = {}, errors = {}) => makeDb({
    locations: withList(GLO, list), contacts: [row], glofox_memberships: catalogue, glofox_plan_purchases: purchases, ...tables,
  }, errors)
  const snap = async (args, errors) => (await one(world(args, errors), GLO)).snapshot

  describe('a time-based membership that is a trial (Review Focus 1)', () => {
    const live = () => planPurchase(P, INTRO, { started_at: at(-5), first_seen_at: at(-5), expires_at: at(9) })

    it('its buyer is on the trial while it is live, not a member: the one override', async () => {
      const snapshot = await snap({ row: timeMember(), purchases: [live()], contact_studios: [studioRow(P, GLO)] })
      expect(snapshot).toMatchObject({
        trial: { kind: 'paid', name: 'Intro Fortnight', ends_on: '2031-07-24', credits_left: null, started_on: '2031-07-10', source: 'list' },
        is_member: false, is_member_elsewhere: false, is_pack_holder: false, lapsed_member: false, past_trialist: false,
        paid_trial_ended: null, trial_overrode_member: true,
      })
    })

    it('without the list the same person is a member, and nothing is overridden', async () => {
      const snapshot = await snap({ list: [], row: timeMember(), purchases: [live()], contact_studios: [studioRow(P, GLO)] })
      expect(snapshot).toMatchObject({ is_member: true, trial: null, trial_overrode_member: false })
    })

    it('a real membership at the sister studio still excludes them', async () => {
      const snapshot = await snap({
        row: timeMember(), purchases: [live()],
        contact_studios: [studioRow(P, GLO), studioRow(P, UNI, { membership_status: 'active' })],
      })
      expect(snapshot).toMatchObject({ is_member: false, trial_overrode_member: true, is_member_elsewhere: true })
    })

    it('once the window has passed, a member is a member again', async () => {
      // Ended 16 days ago, and Glofox still says member: no override.
      const over = planPurchase(P, INTRO, { started_at: at(-30), first_seen_at: at(-30), expires_at: at(-16) })
      const ended = await snap({ row: timeMember(), purchases: [over], contact_studios: [studioRow(P, GLO)] })
      expect(ended).toMatchObject({
        is_member: true, trial: null, trial_overrode_member: false, past_trialist: false,
        paid_trial_ended: { name: 'Intro Fortnight', on: '2031-06-29' },
      })
    })

    it('a membership bought since, mid-trial or after, ends the trial at once', async () => {
      const trial = planPurchase(P, INTRO, { started_at: at(-5), first_seen_at: at(-5), expires_at: at(9) })
      const joined = planPurchase(P, REAL, { started_at: at(-1), first_seen_at: at(-1) })
      const snapshot = await snap({ row: timeMember(), purchases: [trial, joined], contact_studios: [studioRow(P, GLO)] })
      expect(snapshot).toMatchObject({ is_member: true, trial: null, paid_trial_ended: null, trial_overrode_member: false })
      // A cancelled later purchase is not held: the trial stands.
      const cancelled = planPurchase(P, REAL, { started_at: at(-1), first_seen_at: at(-1), cancelled_at: at(0) })
      expect(await snap({ row: person(), purchases: [trial, cancelled] })).toMatchObject({ trial: { name: 'Intro Fortnight', source: 'list' } })
    })
  })

  it('a listed credit pack is a trial, not a pack: its balance is the trial\'s credits', async () => {
    const row = person({ glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 })
    const purchases = [planPurchase(P, INTRO, { started_at: at(-5), expires_at: at(9) })]
    const listed = await snap({ row, purchases, contact_studios: [studioRow(P, GLO)] })
    expect(listed).toMatchObject({ trial: { kind: 'paid', name: 'Intro Fortnight', credits_left: 2 }, is_pack_holder: false, trial_overrode_member: false })
    expect(await snap({ list: [], row, purchases, contact_studios: [studioRow(P, GLO)] })).toMatchObject({ trial: null, is_pack_holder: true })
  })

  it('bought at this studio only: another studio\'s purchase row says nothing here (Review Focus 2)', async () => {
    const elsewhere = planPurchase(P, INTRO, { location_id: UNI, started_at: at(-5), expires_at: at(9) })
    const somebodyElse = planPurchase(Q, INTRO, { started_at: at(-5), expires_at: at(9) })
    const snapshot = await snap({ purchases: [elsewhere, somebodyElse] })
    expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null, trial_overrode_member: false })
  })

  it('a cancelled purchase is not a trial (Review Focus 3)', async () => {
    const cancelled = planPurchase(P, INTRO, { started_at: at(-5), expires_at: at(9), cancelled_at: at(-2) })
    expect(await snap({ purchases: [cancelled] })).toMatchObject({ trial: null, paid_trial_ended: null })
  })

  it('an entry whose membership left the catalogue is ignored without failing, and no purchase is read (Review Focus 5)', async () => {
    const db = world({ list: [entry('mem-gone')], purchases: [planPurchase(P, 'mem-gone', { expires_at: at(9) })] })
    const { snapshot, unknownReads } = await one(db, GLO)
    expect(unknownReads).toEqual([])
    expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null })
    expect(tablesRead(db)).not.toContain('glofox_plan_purchases')
    // Beside an entry that is still there, the stale one changes nothing.
    const both = await snap({ list: [entry('mem-gone'), entry(INTRO)], purchases: [planPurchase(P, INTRO, { expires_at: at(9) })] })
    expect(both.trial).toMatchObject({ name: 'Intro Fortnight' })
  })

  it('an empty list costs the settings read and nothing else', async () => {
    const db = world({ list: [], purchases: [planPurchase(P, INTRO)] })
    const { unknownReads } = await one(db, GLO)
    expect(unknownReads).toEqual([])
    expect(tablesRead(db)).not.toContain('glofox_memberships')
    expect(tablesRead(db)).not.toContain('glofox_plan_purchases')
    // Only the other platform's products ticked: nothing to read here either.
    const other = world({ list: [{ platform: 'un1t_online', product_id: INTRO }], purchases: [planPurchase(P, INTRO)] })
    expect((await one(other, GLO)).snapshot.trial).toBeNull()
    expect(tablesRead(other)).not.toContain('glofox_plan_purchases')
  })

  describe('an entry narrowed to one plan', () => {
    const list = [entry(STARTER, { plan_code: 'p-a' })]
    const bought = (over) => snap({ list, purchases: [planPurchase(P, STARTER, { expires_at: at(9), ...over })] })

    it('takes a purchase of that plan, by its code', async () => {
      expect((await bought({ plan_code: 'p-a' })).trial).toMatchObject({ name: 'Starter: Two weeks', source: 'list' })
    })

    it("ignores the membership's other plans", async () => {
      expect((await bought({ plan_code: 'p-b' })).trial).toBeNull()
      expect((await bought({ plan_code: null, plan_name: 'Monthly' })).trial).toBeNull()
    })

    it('with no code on the row, takes it by the plan name, whatever its case and spacing', async () => {
      expect((await bought({ plan_code: null, plan_name: '  two WEEKS ' })).trial).toMatchObject({ name: 'Starter: Two weeks' })
    })

    it('a row with neither a code nor a name is never guessed among several plans', async () => {
      expect((await bought({ plan_code: null, plan_name: null })).trial).toBeNull()
    })

    it("a name two plans share is not a plan anybody can tell", async () => {
      const twins = glofoxMembership(STARTER, 'Starter', [{ code: 'p-a', name: 'Trial' }, { code: 'p-b', name: 'Trial' }])
      const snapshot = await snap({ list, catalogue: [twins], purchases: [planPurchase(P, STARTER, { plan_name: 'Trial', expires_at: at(9) })] })
      expect(snapshot.trial).toBeNull()
    })

    it("a row with neither is the membership's only plan when it has one", async () => {
      const only = [entry(INTRO, { plan_code: 'p1' })]
      const snapshot = await snap({ list: only, purchases: [planPurchase(P, INTRO, { expires_at: at(9) })] })
      // One plan: the membership's own name says it all.
      expect(snapshot.trial).toMatchObject({ name: 'Intro Fortnight', source: 'list' })
    })

    it('the plan\'s own entry wins over the membership\'s "every plan" entry', async () => {
      const both = [entry(STARTER), entry(STARTER, { plan_code: 'p-a', days: 3 })]
      const narrow = await snap({ list: both, purchases: [planPurchase(P, STARTER, { plan_code: 'p-a', started_at: at(-1), first_seen_at: at(-1) })] })
      expect(narrow.trial).toMatchObject({ ends_on: '2031-07-17' })
      // The other plan falls under the whole-membership entry: no override, so the member record's own expiry.
      const wide = await snap({ list: both, purchases: [planPurchase(P, STARTER, { plan_code: 'p-b', started_at: at(-1), first_seen_at: at(-1), expires_at: at(20) })] })
      expect(wide.trial).toMatchObject({ name: 'Starter: Monthly', ends_on: '2031-08-04' })
    })
  })

  describe('when the trial ends', () => {
    const endsOn = async (list, purchase) => (await snap({ list, purchases: [planPurchase(P, INTRO, purchase)] })).trial?.ends_on
    // Seen by a sync only: no creation time, only the day the CRM first saw it.
    const syncOnly = (over = {}) => ({ started_at: null, first_seen_at: at(-5), source: 'sync', ...over })

    it('the override in days runs from a known start, and beats the member record\'s expiry', async () => {
      expect(await endsOn([entry(INTRO, { days: 10 })], { started_at: at(-5), expires_at: at(20) })).toBe('2031-07-20')
    })

    it("no override: the member record's own expiry", async () => {
      expect(await endsOn([entry(INTRO)], { started_at: at(-5), expires_at: at(20) })).toBe('2031-08-04')
      expect(await endsOn([entry(INTRO)], syncOnly({ expires_at: at(6) }))).toBe('2031-07-21')
    })

    it("no override and no expiry: the catalogue plan's own length after a known start", async () => {
      expect(await endsOn([entry(INTRO)], { started_at: at(-5), expires_at: null })).toBe('2031-07-24')
    })

    it('an end is never computed from the day the CRM first saw the purchase', async () => {
      // Override set, start unknown, an expiry on the row: the expiry is the end, never first seen + 10.
      expect(await endsOn([entry(INTRO, { days: 10 })], syncOnly({ expires_at: at(3) }))).toBe('2031-07-18')
      // Override set, start unknown, no expiry: nothing says a trial is in progress.
      const unknown = await snap({ list: [entry(INTRO, { days: 10 })], purchases: [planPurchase(P, INTRO, syncOnly())] })
      expect(unknown).toMatchObject({ trial: null, paid_trial_ended: null, past_trialist: false })
    })

    // A plan with no length the catalogue can give (a month has no fixed number of days).
    const month = () => glofoxMembership(INTRO, 'Intro Month', [{ code: 'p1', name: 'A month', credits: [{ active: true, expiry: { interval: 'month', interval_count: 1 } }] }])

    it('nothing readable at all: unknown, a trial for 60 days from a known start', async () => {
      expect(LISTED_TRIAL_UNKNOWN_END_DAYS).toBe(60)
      const hook = (daysAgo) => planPurchase(P, INTRO, { started_at: at(-daysAgo), first_seen_at: at(-daysAgo), expires_at: null })
      const at60 = await snap({ catalogue: [month()], purchases: [hook(60)] })
      expect(at60.trial).toMatchObject({ name: 'Intro Month', ends_on: null })
      const at61 = await snap({ catalogue: [month()], purchases: [hook(61)] })
      expect(at61).toMatchObject({ trial: null, paid_trial_ended: null })
    })

    describe('a listed plan is never a trial for ever', () => {
      const memberWorld = (args) => snap({ row: timeMember(), contact_studios: [studioRow(P, GLO)], ...args })

      it('a time plan with Days empty and no catalogue length stops being a trial 60 days after it started, whatever its expiry', async () => {
        // The webhook saw it start; Glofox shows an expiry still ahead (a plan that renews).
        const renewing = (daysAgo) => planPurchase(P, INTRO, { started_at: at(-daysAgo), first_seen_at: at(-daysAgo), expires_at: at(12) })
        const still = await memberWorld({ catalogue: [month()], purchases: [renewing(60)] })
        expect(still).toMatchObject({ trial: { name: 'Intro Month', ends_on: '2031-07-27', source: 'list' }, is_member: false, trial_overrode_member: true })
        const over = await memberWorld({ catalogue: [month()], purchases: [renewing(61)] })
        expect(over).toMatchObject({ trial: null, is_member: true, trial_overrode_member: false, paid_trial_ended: null, past_trialist: false })
      })

      it('the same plan seen only by a sync: 60 days is its length too', async () => {
        // First seen with 30 days left: inside 60, a trial ending on its expiry.
        const inside = await memberWorld({ catalogue: [month()], purchases: [planPurchase(P, INTRO, syncOnly({ expires_at: at(25) }))] })
        expect(inside).toMatchObject({ trial: { ends_on: '2031-08-09' }, is_member: false })
        // First seen with 90 days left: more than any trial, not one.
        const outside = await memberWorld({ catalogue: [month()], purchases: [planPurchase(P, INTRO, syncOnly({ expires_at: at(85) }))] })
        expect(outside).toMatchObject({ trial: null, is_member: true, trial_overrode_member: false, paid_trial_ended: null })
      })

      describe('a long-standing holder first seen at rollout, on a 15-day entry', () => {
        const list = [entry(INTRO, { days: 15 })]
        // First seen yesterday by the nightly sync: no start date.
        const seenYesterday = (expires_at) => planPurchase(P, INTRO, syncOnly({ first_seen_at: at(-1), expires_at }))

        it('with 20 days left it is not a trial: a member stays a member', async () => {
          const snapshot = await memberWorld({ list, purchases: [seenYesterday(at(19))] })
          expect(snapshot).toMatchObject({ trial: null, is_member: true, trial_overrode_member: false, paid_trial_ended: null, past_trialist: false })
        })

        it('with 10 days left it is a trial in progress, ending on its expiry', async () => {
          const snapshot = await memberWorld({ list, purchases: [seenYesterday(at(9))] })
          expect(snapshot).toMatchObject({
            trial: { kind: 'paid', name: 'Intro Fortnight', ends_on: '2031-07-24', started_on: '2031-07-14', source: 'list' },
            is_member: false, trial_overrode_member: true,
          })
        })

        it('exactly one trial length left still counts; a day more does not', async () => {
          // First seen 14 Jul: one 15-day trial ends by 29 Jul.
          expect((await memberWorld({ list, purchases: [seenYesterday(at(14))] })).trial).toMatchObject({ ends_on: '2031-07-29' })
          expect((await memberWorld({ list, purchases: [seenYesterday(at(15))] })).trial).toBeNull()
        })

        it('without Days the catalogue plan\'s own length (14 days) is the measure', async () => {
          expect((await memberWorld({ purchases: [seenYesterday(at(13))] })).trial).toMatchObject({ ends_on: '2031-07-28' })
          expect((await memberWorld({ purchases: [seenYesterday(at(14))] })).trial).toBeNull()
        })

        it('once that first expiry has passed it gives no ended fact either: the pack and the membership are as Glofox says', async () => {
          const packRow = person({ glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 })
          // First seen 30 days ago with 20 days left; that expiry passed 10 days ago.
          const old = planPurchase(P, INTRO, syncOnly({ first_seen_at: at(-30), expires_at: at(-10) }))
          const snapshot = await snap({ list, row: packRow, contact_studios: [studioRow(P, GLO)], purchases: [old] })
          expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null, past_trialist: false, is_pack_holder: true })
        })
      })

      it('a purchase seen only by a sync with no expiry is not known to be a trial in progress', async () => {
        const snapshot = await memberWorld({ purchases: [planPurchase(P, INTRO, syncOnly({ first_seen_at: at(-1) }))] })
        expect(snapshot).toMatchObject({ trial: null, is_member: true, trial_overrode_member: false, paid_trial_ended: null })
      })

      it('a purchase the webhook saw behaves as before: Days from its start, else its expiry, else the plan\'s length', async () => {
        const hook = (over) => planPurchase(P, INTRO, { started_at: at(-5), first_seen_at: at(-5), source: 'webhook', ...over })
        expect((await memberWorld({ list: [entry(INTRO, { days: 15 })], purchases: [hook({ expires_at: at(40) })] })).trial).toMatchObject({ ends_on: '2031-07-25', started_on: '2031-07-10' })
        // More time left than a whole trial does not matter when the start is known.
        expect((await memberWorld({ purchases: [hook({ expires_at: at(9) })] })).trial).toMatchObject({ ends_on: '2031-07-24' })
        expect((await memberWorld({ purchases: [hook({ expires_at: null })] })).trial).toMatchObject({ ends_on: '2031-07-24' })
      })
    })

    it('a known length bounds a start that is only a floor: past it the trial is over, whatever expiry Glofox shows', async () => {
      // First seen 20 days ago, 10 days long, and the expiry has rolled on: not a trial today.
      const rolled = await snap({
        list: [entry(INTRO, { days: 10 })], row: timeMember(), contact_studios: [studioRow(P, GLO)],
        purchases: [planPurchase(P, INTRO, syncOnly({ first_seen_at: at(-20), expires_at: at(11) }))],
      })
      expect(rolled).toMatchObject({ trial: null, is_member: true, trial_overrode_member: false, paid_trial_ended: null })
    })

    it('ended within 60 days: its name and last day, a past trialist, and the leftover credits are no pack', async () => {
      const row = person({ glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 })
      const of = (endedDaysAgo) => snap({
        row, contact_studios: [studioRow(P, GLO)],
        purchases: [planPurchase(P, INTRO, { started_at: at(-endedDaysAgo - 14), first_seen_at: at(-endedDaysAgo - 14), expires_at: at(-endedDaysAgo) })],
      })
      expect(await of(16)).toMatchObject({
        trial: null, past_trialist: true, is_pack_holder: false, paid_trial_ended: { name: 'Intro Fortnight', on: '2031-06-29' },
      })
      expect(await of(60)).toMatchObject({ past_trialist: true, is_pack_holder: false, paid_trial_ended: { name: 'Intro Fortnight', on: '2031-05-16' } })
      expect(await of(61)).toMatchObject({ past_trialist: false, is_pack_holder: true, paid_trial_ended: null })
    })
  })

  it('a listed trial wins over a landing-page one, which wins over the free trial', async () => {
    const landing = { id: id(310), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', granted_at: at(-2), duration_days: 14, product_name: 'Two Week Reset' }
    const row = person({ glofox_membership_status: 'trial', trial_credits_remaining: 2 })
    const purchases = [planPurchase(P, INTRO, { started_at: at(-5), expires_at: at(9) })]
    expect((await snap({ row, purchases, trial_purchases: [landing] })).trial).toMatchObject({ name: 'Intro Fortnight', source: 'list' })
    expect((await snap({ row, trial_purchases: [landing] })).trial).toMatchObject({ name: 'Two Week Reset', source: 'landing_page' })
    expect((await snap({ row })).trial).toMatchObject({ kind: 'free', name: null, source: 'platform' })
    // A listed trial that ended, beside a live landing-page one: the live trial speaks.
    const ended = [planPurchase(P, INTRO, { started_at: at(-30), expires_at: at(-16) })]
    expect(await snap({ row, purchases: ended, trial_purchases: [landing] }))
      .toMatchObject({ trial: { name: 'Two Week Reset', source: 'landing_page' }, paid_trial_ended: null })
  })

  describe('a failed read is named, and the other kinds of trial still work', () => {
    const landing = { id: id(310), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', granted_at: at(-2), duration_days: 14, product_name: 'Two Week Reset' }
    const purchases = [planPurchase(P, INTRO, { started_at: at(-5), expires_at: at(9) })]
    const old = person({ glofox_membership_status: 'trial', trial_credits_remaining: 0 })

    it('the purchases', async () => {
      const errors = { glofox_plan_purchases: { select: { message: 'boom' } } }
      const paid = await one(world({ purchases, trial_purchases: [landing] }, errors), GLO)
      expect(paid.unknownReads).toEqual([READS.GLOFOX_PLAN_PURCHASES])
      expect(paid.snapshot.trial).toMatchObject({ name: 'Two Week Reset', source: 'landing_page' })
      const free = await one(world({ row: person({ glofox_membership_status: 'trial', trial_credits_remaining: 2 }), purchases }, errors), GLO)
      expect(free.snapshot.trial).toMatchObject({ kind: 'free', source: 'platform' })
      // "Tried a trial before" needs to know they are not on a listed one today: unknown, never a reason.
      expect((await one(world({ row: old, purchases }, errors), GLO)).snapshot).toMatchObject({ trial: null, past_trialist: null })
      expect((await one(world({ row: old }), GLO)).snapshot).toMatchObject({ trial: null, past_trialist: true })
    })

    it('the catalogue of the listed memberships', async () => {
      const out = await one(world({ purchases, trial_purchases: [landing] }, { glofox_memberships: { select: { message: 'boom' } } }), GLO)
      expect(out.unknownReads).toEqual([READS.GLOFOX_PLAN_PURCHASES])
      expect(out.snapshot.trial).toMatchObject({ source: 'landing_page' })
    })

    it('the list itself', async () => {
      loadTrialProducts.mockRejectedValueOnce(new Error('settings unreadable'))
      const db = world({ purchases, trial_purchases: [landing] })
      const out = await one(db, GLO)
      expect(out.unknownReads).toEqual([READS.TRIAL_PRODUCTS])
      expect(out.snapshot.trial).toMatchObject({ name: 'Two Week Reset', source: 'landing_page' })
      expect(tablesRead(db)).not.toContain('glofox_plan_purchases')
      loadTrialProducts.mockRejectedValueOnce(new Error('settings unreadable'))
      expect((await one(world({ row: old }), GLO)).snapshot.past_trialist).toBeNull()
    })

    it("the landing-page trial's name: the trial stays, without a name", async () => {
      // The card signals read trial_purchases first; the name read is the second query on the table.
      let reads = 0
      const errors = { trial_purchases: { select: () => { reads += 1; return reads > 1 ? { message: 'boom' } : null } } }
      const live = await one(world({ list: [], trial_purchases: [landing] }, errors), GLO)
      expect(live.unknownReads).toEqual([READS.TRIAL_NAMES])
      expect(live.snapshot.trial).toEqual({ kind: 'paid', name: null, ends_on: '2031-07-27', credits_left: null, started_on: null, source: 'landing_page' })
      reads = 0
      const over = await one(world({ list: [], trial_purchases: [{ ...landing, granted_at: at(-30) }] }, errors), GLO)
      expect(over.snapshot).toMatchObject({ trial: null, past_trialist: true, paid_trial_ended: { name: null, on: '2031-06-29' } })
    })
  })

  it("the landing-page name is the purchase behind the window's: the newest claim, never a refused one", async () => {
    const row = (n, over) => ({ id: id(310 + n), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', duration_days: 14, ...over })
    const snapshot = await snap({
      list: [],
      trial_purchases: [
        row(0, { granted_at: at(-40), product_name: 'An older trial' }),
        row(1, { granted_at: at(-3), product_name: '  Two Week Reset ' }),
        row(2, { status: 'failed', payment_status: 'failed', paid_at: at(-1), product_name: 'Never granted' }),
        { ...row(3, { granted_at: at(-1), product_name: 'Another studio' }), location_id: UNI },
      ],
    })
    expect(snapshot.trial).toMatchObject({ name: 'Two Week Reset', started_on: '2031-07-12', ends_on: '2031-07-26', source: 'landing_page' })
  })

  it('is not read for a day with no paid-trial window', async () => {
    const db = world({ list: [] })
    await one(db, GLO)
    // One read of trial_purchases: the card signals' own.
    expect(tablesRead(db).filter((t) => t === 'trial_purchases')).toHaveLength(1)
  })
})

describe('a product on the Trial products list, at a un1t.online studio', () => {
  const INTRO = 'p-intro'
  const SUB = 'p-intro-sub'
  const REAL_SUB = 'p-membership'
  const entry = (productId, over = {}) => ({ platform: 'un1t_online', product_id: productId, ...over })
  const product = (un1tId, title, over = {}) => ({
    id: id(700 + title.length), location_id: UNI, un1t_id: un1tId, title, type: 'one_time', price_cents: 2500, credits_per_period: 5,
    raw: { expire_credits_in_days: 30 }, ...over,
  })
  const products = (over = {}) => [
    ...un1tProducts(),
    product(INTRO, 'Intro Offer', over),
    product(SUB, 'Intro Month Pass', { type: 'subscription', raw: {} }),
    product(REAL_SUB, 'Membership', { type: 'subscription', raw: {} }),
  ]
  const world = ({ list = [entry(INTRO)], txs = [], catalogue = products(), ...tables } = {}, errors = {}) => makeDb({
    locations: withList(UNI, list), contacts: [contact(P, 'Pat Online')], un1t_products: catalogue,
    un1t_clients: [un1tClient(P, 'u1', { credit_balance: 3 })], un1t_transactions: txs, ...tables,
  }, errors)
  const snap = async (args, errors) => (await one(world(args, errors), UNI)).snapshot
  const bought = (productId, over = {}) => un1tTx(P, 'u1', productId, { amount_cents: 2500, remote_created_at: at(-5), ...over })

  it("the override in days beats the product's own expiry: 15 of 30", async () => {
    const snapshot = await snap({ list: [entry(INTRO, { days: 15 })], txs: [bought(INTRO)] })
    expect(snapshot.trial).toEqual({ kind: 'paid', name: 'Intro Offer', ends_on: '2031-07-25', credits_left: 3, started_on: '2031-07-10', source: 'list' })
    expect(snapshot).toMatchObject({ is_member: false, is_pack_holder: false, trial_overrode_member: false, paid_trial_ended: null })
  })

  it("no override: the product's own expiry", async () => {
    expect((await snap({ txs: [bought(INTRO)] })).trial).toMatchObject({ name: 'Intro Offer', ends_on: '2031-08-09' })
  })

  it('neither: the end is unknown, and it is a trial for 60 days from the purchase', async () => {
    const catalogue = products({ raw: {} })
    expect((await snap({ catalogue, txs: [bought(INTRO)] })).trial).toMatchObject({ name: 'Intro Offer', ends_on: null, source: 'list' })
    expect((await snap({ catalogue, txs: [bought(INTRO, { remote_created_at: at(-60) })] })).trial).toMatchObject({ ends_on: null })
    expect(await snap({ catalogue, txs: [bought(INTRO, { remote_created_at: at(-61) })] })).toMatchObject({ trial: null, paid_trial_ended: null })
  })

  it('paid by the amount paid; nothing paid is a free trial under the same name', async () => {
    expect((await snap({ txs: [bought(INTRO, { amount_cents: 0 })] })).trial).toMatchObject({ kind: 'free', name: 'Intro Offer', source: 'list' })
  })

  it('a refunded purchase is not a trial (Review Focus 3)', async () => {
    expect(await snap({ txs: [bought(INTRO, { refunded: true })] })).toMatchObject({ trial: null, paid_trial_ended: null })
    // The newest purchase that stands is the trial.
    const snapshot = await snap({ txs: [bought(INTRO, { remote_created_at: at(-20) }), bought(INTRO, { refunded: true, remote_created_at: at(-2) })] })
    expect(snapshot.trial).toMatchObject({ started_on: '2031-06-25', ends_on: '2031-07-25' })
  })

  it("bought at this studio only: the sister studio's sale of the same product id says nothing here (Review Focus 2)", async () => {
    const elsewhere = bought(INTRO, { location_id: GLO })
    const somebodyElse = un1tTx(Q, 'u2', INTRO, { amount_cents: 2500, remote_created_at: at(-5) })
    expect(await snap({ txs: [elsewhere, somebodyElse] })).toMatchObject({ trial: null, paid_trial_ended: null })
    // And the Glofox studio's brief reads nothing of a un1t.online purchase.
    const db = world({ txs: [bought(INTRO)], contacts: [contact(P, 'Pat Online', { glofox_membership_status: 'lead' })] })
    expect((await one(db, GLO)).snapshot).toMatchObject({ platform: 'glofox', trial: null })
  })

  it('an entry whose product left the catalogue is ignored without failing (Review Focus 5)', async () => {
    const db = world({ list: [entry('p-gone')], txs: [bought('p-gone')] })
    const { snapshot, unknownReads } = await one(db, UNI)
    expect(unknownReads).toEqual([])
    expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null })
  })

  it('ended within 60 days: its name and last day, and a past trialist', async () => {
    const snapshot = await snap({ list: [entry(INTRO, { days: 14 })], txs: [bought(INTRO, { remote_created_at: at(-30) })] })
    expect(snapshot).toMatchObject({ trial: null, past_trialist: true, is_pack_holder: false, paid_trial_ended: { name: 'Intro Offer', on: '2031-06-29' } })
  })

  describe('a newer purchase ends a listed trial', () => {
    const list = [entry(INTRO, { days: 15 })]
    const pack = (over = {}) => un1tTx(P, 'u1', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-5), ...over })
    const client = [un1tClient(P, 'u1', { credit_balance: 2, last_attended_at: at(-3) })]
    const holder = [studioRow(P, UNI)]

    it('the trial ended 10 days ago and a pack was bought 5 days ago: the pack holder they are, with no ended fact', async () => {
      const txs = [bought(INTRO, { remote_created_at: at(-25) }), pack()]
      const snapshot = await snap({ list, txs, un1t_clients: client, contact_studios: holder })
      expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null, past_trialist: false, is_pack_holder: true, is_member: false })
      expect(snapshot.pack_credits).toBeGreaterThan(0)
      // Without the pack the same person is a past trialist whose leftovers are no pack.
      const before = await snap({ list, txs: [txs[0]], un1t_clients: client, contact_studios: holder })
      expect(before).toMatchObject({ trial: null, is_pack_holder: false, past_trialist: true, paid_trial_ended: { name: 'Intro Offer', on: '2031-07-05' } })
    })

    it('the same while the trial would still be live: the pack decides, no trial from the list', async () => {
      const txs = [bought(INTRO, { remote_created_at: at(-8) }), pack()]
      const snapshot = await snap({ list, txs, un1t_clients: client, contact_studios: holder })
      expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null, is_pack_holder: true, trial_overrode_member: false })
      expect((await snap({ list, txs: [txs[0]], un1t_clients: client, contact_studios: holder })).trial).toMatchObject({ name: 'Intro Offer', ends_on: '2031-07-22' })
    })

    it('a membership bought since ends it too: a member, with the lapse and the pack left to the platform readers', async () => {
      const txs = [bought(INTRO, { remote_created_at: at(-8) }), bought(REAL_SUB, { type: 'sub_initial', product_type: 'subscription', remote_created_at: at(-2) })]
      const snapshot = await snap({ list, txs, contact_studios: [studioRow(P, UNI, { membership_status: 'active' })] })
      expect(snapshot).toMatchObject({ trial: null, paid_trial_ended: null, is_member: true, trial_overrode_member: false })
    })

    it('what does not end it: a refunded pack, a pack bought before, a free one, a renewal, and another listed product', async () => {
      const trial = bought(INTRO, { remote_created_at: at(-8) })
      const stands = async (other, lists = list) => (await snap({ list: lists, txs: [trial, other], un1t_clients: client, contact_studios: holder })).trial
      expect(await stands(pack({ refunded: true }))).toMatchObject({ name: 'Intro Offer' })
      expect(await stands(pack({ remote_created_at: at(-20) }))).toMatchObject({ name: 'Intro Offer' })
      expect(await stands(pack({ amount_cents: 0 }))).toMatchObject({ name: 'Intro Offer' })
      expect(await stands(bought(REAL_SUB, { type: 'sub_renewal', product_type: 'subscription', remote_created_at: at(-2) }))).toMatchObject({ name: 'Intro Offer' })
      // A later purchase of another LISTED product is the newer trial, not the end of one.
      expect(await stands(bought(SUB, { type: 'sub_initial', product_type: 'subscription', remote_created_at: at(-2) }), [...list, entry(SUB, { days: 30 })])).toMatchObject({ name: 'Intro Month Pass' })
    })
  })

  describe('the member override', () => {
    const active = [studioRow(P, UNI, { membership_status: 'active' })]

    it('a listed product sold as a membership: its buyer is on the trial, not a member', async () => {
      const snapshot = await snap({
        list: [entry(SUB, { days: 30 })], contact_studios: active,
        txs: [bought(SUB, { type: 'sub_initial', product_type: 'subscription' })],
      })
      expect(snapshot).toMatchObject({
        trial: { kind: 'paid', name: 'Intro Month Pass', ends_on: '2031-08-09', source: 'list' },
        is_member: false, lapsed_member: false, trial_overrode_member: true, is_member_elsewhere: false,
      })
    })

    it('a renewal is not a new purchase: the trial runs from the first payment and ends', async () => {
      const snapshot = await snap({
        list: [entry(SUB, { days: 30 })], contact_studios: active,
        txs: [
          bought(SUB, { type: 'sub_initial', product_type: 'subscription', remote_created_at: at(-45) }),
          bought(SUB, { type: 'sub_renewal', product_type: 'subscription', remote_created_at: at(-15) }),
        ],
      })
      // The 30 days ended 15 days ago: a member again, by the studio's own row.
      expect(snapshot).toMatchObject({ trial: null, is_member: true, trial_overrode_member: false })
    })

    it('a real membership bought since is a membership', async () => {
      const snapshot = await snap({
        list: [entry(SUB, { days: 30 })], contact_studios: active,
        txs: [
          bought(SUB, { type: 'sub_initial', product_type: 'subscription', remote_created_at: at(-5) }),
          bought(REAL_SUB, { type: 'sub_initial', product_type: 'subscription', remote_created_at: at(-1) }),
        ],
      })
      expect(snapshot).toMatchObject({ is_member: true, trial_overrode_member: false })
    })

    it('a one-off listed product is no membership: a member who buys one stays a member', async () => {
      const snapshot = await snap({ contact_studios: active, txs: [bought(INTRO)] })
      expect(snapshot).toMatchObject({ is_member: true, trial_overrode_member: false })
    })

    it('a real membership at the sister studio still excludes the buyer', async () => {
      const row = contact(P, 'Pat Online', { glofox_membership_status: 'member', glofox_membership_type: 'time' })
      const snapshot = await snap({
        list: [entry(SUB, { days: 30 })], contacts: [row], contact_studios: [...active, studioRow(P, GLO)],
        txs: [bought(SUB, { type: 'sub_initial', product_type: 'subscription' })],
      })
      expect(snapshot).toMatchObject({ is_member: false, trial_overrode_member: true, is_member_elsewhere: true })
    })
  })

  it('a failed read of the listed purchases is named, and the other kinds of trial still work', async () => {
    // The listed products are read by id: fail that one query on the table.
    const errors = { un1t_products: { select: (q) => (q.filters.some((f) => f.column === 'un1t_id') ? { message: 'boom' } : null) } }
    const txs = [bought(INTRO), un1tTx(P, 'u1', FREE_TRIAL_PRODUCT, { remote_created_at: at(-2) })]
    const out = await one(world({ txs }, errors), UNI)
    expect(out.unknownReads).toEqual([READS.UN1T_LISTED_PURCHASES])
    expect(out.snapshot.trial).toMatchObject({ kind: 'free', name: 'Free trial', source: 'platform' })
  })

  it('an empty list reads nothing more', async () => {
    const db = world({ list: [], txs: [bought(INTRO)] })
    const { snapshot, unknownReads } = await one(db, UNI)
    expect(unknownReads).toEqual([])
    expect(snapshot.trial).toBeNull()
    expect(db.calls.some((c) => c.table === 'un1t_products' && c.filters.some((f) => f.column === 'un1t_id'))).toBe(false)
  })
})

describe('SALESBRIEF.2: converted, later bookings, optional people, recent trial buyers', () => {
  const online = (tables = {}) => makeDb({ contacts: [contact(P, 'Pat Online')], un1t_products: un1tProducts(), ...tables })
  const trialTx = (days) => un1tTx(P, 'u1', PAID_TRIAL_PRODUCT, { amount_cents: 3900, remote_created_at: at(days) })
  const packTx = (days, over = {}) => un1tTx(P, 'u1', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(days), ...over })

  it('a paid class pack bought since the trial began means converted, with the day it was bought', async () => {
    const { snapshot } = await one(online({
      un1t_clients: [un1tClient(P, 'u1', { credit_balance: 12 })],
      un1t_transactions: [trialTx(-9), packTx(-2)],
    }), UNI)
    expect(snapshot.trial).toMatchObject({ kind: 'paid', started_on: '2031-07-06' })
    expect(snapshot.converted).toEqual({ on: '2031-07-13' })
  })

  it('a pack bought before the trial, a refunded pack, or no pack at all is not converted', async () => {
    const of = async (transactions) => (await one(online({ un1t_clients: [un1tClient(P, 'u1', { credit_balance: 4 })], un1t_transactions: transactions }), UNI)).snapshot
    expect((await of([trialTx(-9), packTx(-40)])).converted).toBeNull()
    expect((await of([trialTx(-9), packTx(-2, { refunded: true })])).converted).toBeNull()
    expect((await of([trialTx(-9)])).converted).toBeNull()
  })

  it('a Glofox studio says converted only from a dated purchase (SALESBRIEF.6): a credit balance dates nothing', async () => {
    const row = contact(P, 'Pat Glofox', {
      glofox_membership_status: 'lead', glofox_membership_type: null, trial_credits_remaining: 3, gympass_member_id: null,
      last_attended_at: null, glofox_history_synced_at: null,
    })
    const { snapshot } = await one(makeDb({ contacts: [row] }), GLO)
    expect(snapshot.converted).toBeNull()
  })

  it('counts the classes booked after today, and says unknown when that read fails', async () => {
    const row = contact(P, 'Pat Glofox', { glofox_membership_status: 'lead' })
    const later = [booking(GLO, 'e9', P, { starts_at: at(2) }), booking(GLO, 'e10', P, { starts_at: at(3) })]
    const ok = await one(makeDb({ contacts: [row], class_bookings: later }), GLO)
    expect(ok.snapshot).toMatchObject({ has_later_booking: true, later_bookings: 2 })
    const failed = await one(makeDb({ contacts: [row], class_bookings: later }, { class_bookings: { select: { message: 'boom' } } }), GLO)
    expect(failed.snapshot.later_bookings).toBeNull()
    expect(failed.unknownReads).toContain(READS.LATER_BOOKINGS)
  })

  it('an optional person who is a member anywhere is dropped before any per-person read; a required one never is', async () => {
    const lead = contact(P, 'Pat Lead', { glofox_membership_status: 'lead' })
    const member = contact(Q, 'Quinn Member', { glofox_membership_status: 'member', glofox_membership_type: 'time' })
    const rows = [studioRow(P, GLO), studioRow(Q, GLO)]
    const db = makeDb({ contacts: [lead, member], contact_studios: rows })
    const out = await loadSnapshots(db, { studio: studioOf(GLO), contactIds: [], optionalIds: [P, Q], today: TODAY, roster: [], zone: ZONE, nowMs: NOW_MS })
    expect([...out.byContact.keys()]).toEqual([P])
    const asked = await loadSnapshots(makeDb({ contacts: [lead, member], contact_studios: rows }), { studio: studioOf(GLO), contactIds: [Q], optionalIds: [P, Q], today: TODAY, roster: [], zone: ZONE, nowMs: NOW_MS })
    expect([...asked.byContact.keys()].sort()).toEqual([P, Q].sort())
    expect(asked.byContact.get(Q).is_member).toBe(true)
  })

  it('readRecentTrialBuyerIds: who paid for a landing-page trial at this studio since the day given', async () => {
    const purchase = (n, contactId, over = {}) => ({
      id: id(700 + n), location_id: GLO, contact_id: contactId, status: 'granted', payment_status: 'paid',
      paid_at: at(-3), granted_at: at(-3), duration_days: 14, product_name: 'Two Week Reset', ...over,
    })
    const db = makeDb({
      trial_purchases: [
        purchase(1, P),
        purchase(2, Q, { paid_at: at(-40), granted_at: at(-40) }),
        purchase(3, id(303), { location_id: UNI }),
        purchase(4, id(304), { status: 'pending', payment_status: 'unpaid', paid_at: null, granted_at: null }),
      ],
    })
    expect(await readRecentTrialBuyerIds(db, GLO, Date.parse(at(-14)))).toEqual([P])
  })
})

// Glofox goes on calling a person `trial` after a class pack bought on the
// offers page is added to their plan. So their balance read as a free trial,
// or for 60 days after a landing-page trial as that trial's leftovers, and the
// brief chased a sale from someone who had just paid for a pack. The offers
// page's own paid purchase is the dated record that says otherwise.
describe('SALESBRIEF.6: a class pack bought on the offers page, at a Glofox studio', () => {
  const OFFER = id(900)
  const MEMBER = 'gfx-member-1'
  const offer = (over = {}) => ({ id: OFFER, location_id: GLO, slug: 'pack', category: 'class_pack', name: 'Class pack', ...over })
  /** A purchase of that offer paid for `days` days from now (negative: ago). */
  const bought = (days, over = {}) => ({ id: id(901), offer_id: OFFER, location_id: GLO, contact_id: P, state: 'paid', paid_at: at(days), ...over })
  const buyer = (over = {}) => contact(P, 'Pat Glofox', {
    glofox_membership_status: 'trial', glofox_membership_type: 'num_classes', trial_credits_remaining: 18, gympass_member_id: null,
    last_attended_at: at(-20), glofox_history_synced_at: at(-1), glofox_member_id: MEMBER, created_at: at(-400), ...over,
  })
  // A landing-page trial granted `daysAgo` days ago for 14 days.
  const paidTrial = (daysAgo) => ({ id: id(310), location_id: GLO, contact_id: P, status: 'granted', payment_status: 'paid', granted_at: at(-daysAgo), duration_days: 14, product_name: 'Two Week Reset' })
  const out = (tables = {}, errors = {}) => one(makeDb({
    contacts: [buyer()], contact_studios: [studioRow(P, GLO)], sale_offers: [offer()], ...tables,
  }, errors), GLO)
  const snap = async (tables, errors) => (await out(tables, errors)).snapshot
  /** What the brief makes of the snapshot: null is "on no part of it". */
  const listed = (snapshot) => classifyTarget(snapshot, { today: TODAY })
  const reasonsOf = (snapshot) => listed(snapshot).reasons.map((reason) => reason.key)

  it("under Glofox's trial status with a balance and nothing that dates a trial, a pack bought at any time makes them a pack holder: off the brief", async () => {
    // Without the purchase the balance reads as a free trial, and they are listed.
    const before = await snap()
    expect(before).toMatchObject({ trial: { kind: 'free', source: 'platform' }, converted: null, is_pack_holder: false })
    expect(reasonsOf(before)).toContain(REASON_KEYS.TRIAL_FREE)

    const after = await snap({ offer_purchases: [bought(-40)] })
    expect(after).toMatchObject({ converted: { on: '2031-06-05' }, is_pack_holder: true, pack_credits: 18 })
    expect(listed(after)).toBeNull()
  })

  it('down to their last credits they are a pack running low, never a free trial', async () => {
    const low = await snap({ contacts: [buyer({ trial_credits_remaining: 2 })], offer_purchases: [bought(-40)] })
    expect(reasonsOf(low)).toEqual([REASON_KEYS.PACK_LOW])
  })

  it('a landing-page trial that ended lately, and a pack bought since it began: no leftovers, a pack holder, off the brief', async () => {
    // The trial ran from 27 days ago to 13 days ago; the pack was paid for the day after it ended.
    const contacts = [buyer({ trial_credits_remaining: 24 })]
    const before = await snap({ contacts, trial_purchases: [paidTrial(27)] })
    expect(before).toMatchObject({
      trial: null, past_trialist: true, is_pack_holder: false, paid_trial_ended: { name: 'Two Week Reset', on: '2031-07-02' }, converted: null,
    })
    expect(reasonsOf(before)).toEqual([REASON_KEYS.PAST_TRIALIST])

    const after = await snap({ contacts, trial_purchases: [paidTrial(27)], offer_purchases: [bought(-12)] })
    expect(after).toMatchObject({ trial: null, paid_trial_ended: null, converted: { on: '2031-07-03' }, is_pack_holder: true, pack_credits: 24 })
    expect(listed(after)).toBeNull()
  })

  it('a pack bought before that trial began is no conversion: its leftovers are still leftovers', async () => {
    const snapshot = await snap({ trial_purchases: [paidTrial(27)], offer_purchases: [bought(-40)] })
    expect(snapshot).toMatchObject({
      trial: null, past_trialist: true, is_pack_holder: false, paid_trial_ended: { name: 'Two Week Reset', on: '2031-07-02' }, converted: null,
    })
  })

  it('a live landing-page trial: converted by a pack bought since it started, not by one bought before', async () => {
    const trial_purchases = [paidTrial(5)]
    const since = await snap({ trial_purchases, offer_purchases: [bought(-2)] })
    expect(since).toMatchObject({
      trial: { kind: 'paid', source: 'landing_page', started_on: '2031-07-10' }, converted: { on: '2031-07-13' }, is_pack_holder: true,
    })
    expect(listed(since)).toBeNull()

    const earlier = await snap({ trial_purchases, offer_purchases: [bought(-40)] })
    expect(earlier).toMatchObject({ trial: { kind: 'paid', source: 'landing_page' }, converted: null, is_pack_holder: false })
    expect(reasonsOf(earlier)).toContain(REASON_KEYS.TRIAL_PAID)
  })

  it('the day is the newest pack\'s', async () => {
    const snapshot = await snap({ offer_purchases: [bought(-40), bought(-3, { id: id(902) })] })
    expect(snapshot.converted).toEqual({ on: '2031-07-12' })
  })

  describe('a free trial the CRM can date', () => {
    // Each of these says the trial is current, and when it began: a pack bought before that is not a pack bought since.
    const signs = [
      ['a promo claim still running', () => ({ corp_promo_claims: [promoClaim(GLO, P, 'k', { created_at: at(-10), expires_at: at(3) })] })],
      ['a Glofox trial claim in the window', () => ({ glofox_trial_claims: [glofoxTrialClaim(GLO, MEMBER, { claimed_at: at(-10) })] })],
      ['a contact row made in the window', () => ({ contacts: [buyer({ created_at: at(-10) })] })],
    ]

    it.each(signs)('%s: a pack bought before it is no conversion, one bought since is', async (_name, tables) => {
      const earlier = await snap({ ...tables(), offer_purchases: [bought(-40)] })
      expect(earlier).toMatchObject({ trial: { kind: 'free', source: 'platform' }, converted: null, is_pack_holder: false })
      expect(reasonsOf(earlier)).toContain(REASON_KEYS.TRIAL_FREE)

      const since = await snap({ ...tables(), offer_purchases: [bought(-2)] })
      expect(since).toMatchObject({ trial: { kind: 'free', source: 'platform' }, converted: { on: '2031-07-13' }, is_pack_holder: true })
      expect(listed(since)).toBeNull()
    })

    it('the newest of them is when it began: a pack between two is still before the trial', async () => {
      const promoThenPack = { corp_promo_claims: [promoClaim(GLO, P, 'k', { created_at: at(-30), expires_at: at(3) })], offer_purchases: [bought(-20)] }
      expect(await snap(promoThenPack)).toMatchObject({ converted: { on: '2031-06-25' }, is_pack_holder: true })
      const thenATrialClaim = { ...promoThenPack, glofox_trial_claims: [glofoxTrialClaim(GLO, MEMBER, { claimed_at: at(-10) })] }
      expect(await snap(thenATrialClaim)).toMatchObject({ trial: { kind: 'free' }, converted: null, is_pack_holder: false })
    })

    // A sign dates the trial only while it is what makes the trial current. A
    // promo's credits end with the promo, so a balance that outlives every such
    // sign is the pack's: a pack holder who later took a free promo is not
    // chased for good as a free trial (decided against dating by any claim on file).
    it('a sign that no longer makes the trial current dates nothing: a pack bought before it still counts', async () => {
      const counts = async (tables) => {
        const snapshot = await snap({ offer_purchases: [bought(-60)], ...tables })
        expect(snapshot).toMatchObject({ converted: { on: '2031-05-16' }, is_pack_holder: true })
        expect(listed(snapshot)).toBeNull()
      }
      // Bought a pack 60 days ago, then claimed a promo that has since run out.
      await counts({ corp_promo_claims: [promoClaim(GLO, P, 'k', { created_at: at(-45), expires_at: at(-31) })] })
      // A trial claim from before the 30 days, and a contact row older than them.
      await counts({ glofox_trial_claims: [glofoxTrialClaim(GLO, MEMBER, { claimed_at: at(-31) })] })
      await counts({ contacts: [buyer({ created_at: at(-31) })] })
    })

    it('what was never a sign of a free trial here dates nothing either', async () => {
      const counts = async (tables) => expect(await snap({ offer_purchases: [bought(-40)], ...tables }))
        .toMatchObject({ converted: { on: '2031-06-05' }, is_pack_holder: true })
      // A released claim is one where nothing was bought.
      await counts({ glofox_trial_claims: [glofoxTrialClaim(GLO, MEMBER, { claimed_at: at(-10), released_at: at(-9), release_reason: 'purchase_failed' })] })
      await counts({ glofox_trial_claims: [glofoxTrialClaim(UNI, MEMBER, { claimed_at: at(-10) })] })
      await counts({ glofox_trial_claims: [glofoxTrialClaim(GLO, 'gfx-somebody-else', { claimed_at: at(-10) })] })
      // A claim that gave nothing, and one staff handled: neither makes a trial current, so neither dates one.
      await counts({ corp_promo_claims: [promoClaim(GLO, P, 'k', { status: 'failed', created_at: at(-10), expires_at: at(3) })] })
      await counts({ corp_promo_claims: [promoClaim(GLO, P, 'k', { status: 'handled', created_at: at(-10), expires_at: at(3) })] })
    })

    it('a read that could have dated it failing: nothing is said of the pack, and the read is named', async () => {
      const failing = (table, tables = {}) => out({ offer_purchases: [bought(-40)], ...tables }, { [table]: { select: { message: 'boom' } } })
      const trialClaims = await failing('glofox_trial_claims')
      expect(trialClaims.unknownReads).toEqual([READS.GLOFOX_TRIAL_CLAIMS])
      expect(trialClaims.snapshot).toMatchObject({ trial: { kind: 'free' }, converted: null, is_pack_holder: false })
      const promoClaims = await failing('corp_promo_claims')
      expect(promoClaims.unknownReads).toEqual([READS.PROMO_CLAIMS])
      expect(promoClaims.snapshot).toMatchObject({ trial: { kind: 'free' }, converted: null, is_pack_holder: false })
      // A person with no Glofox member id has no trial claim to find: that read is not missed.
      const noMemberId = await failing('glofox_trial_claims', { contacts: [buyer({ glofox_member_id: null })] })
      expect(noMemberId.snapshot).toMatchObject({ converted: { on: '2031-06-05' }, is_pack_holder: true })
    })
  })

  describe('a trial from the Trial products list', () => {
    const INTRO = 'mem-intro'
    const intro = () => glofoxMembership(INTRO, 'Intro Fortnight', [
      { code: 'p1', name: '14 days', credits: [{ active: true, expiry: { interval: 'day', interval_count: 14 } }] },
    ])
    const onList = (purchase, tables = {}) => snap({
      locations: withList(GLO, [{ platform: 'glofox', product_id: INTRO }]), glofox_memberships: [intro()], glofox_plan_purchases: [purchase], ...tables,
    })

    it('live: converted by a pack bought on or after the day it started, not by one bought before', async () => {
      const live = planPurchase(P, INTRO, { started_at: at(-5), first_seen_at: at(-5), expires_at: at(9) })
      expect(await onList(live, { offer_purchases: [bought(-2)] })).toMatchObject({
        trial: { kind: 'paid', source: 'list', started_on: '2031-07-10' }, converted: { on: '2031-07-13' }, is_pack_holder: true,
      })
      expect(await onList(live, { offer_purchases: [bought(-9)] })).toMatchObject({ trial: { source: 'list' }, converted: null, is_pack_holder: false })
    })

    it('ended lately: a pack bought since it started ends the leftover rule', async () => {
      const over = planPurchase(P, INTRO, { started_at: at(-30), first_seen_at: at(-30), expires_at: at(-16) })
      expect(await onList(over)).toMatchObject({
        trial: null, past_trialist: true, is_pack_holder: false, paid_trial_ended: { name: 'Intro Fortnight', on: '2031-06-29' }, converted: null,
      })
      const after = await onList(over, { offer_purchases: [bought(-12)] })
      expect(after).toMatchObject({ trial: null, paid_trial_ended: null, converted: { on: '2031-07-03' }, is_pack_holder: true })
      expect(listed(after)).toBeNull()
    })
  })

  it('only a class pack, paid for, by this person at this studio counts', async () => {
    const not = async (tables) => expect(await snap(tables)).toMatchObject({ trial: { kind: 'free' }, converted: null, is_pack_holder: false })
    await not({ offer_purchases: [bought(-40, { state: 'created', paid_at: null })] })
    await not({ offer_purchases: [bought(-40, { state: 'failed' })] })
    await not({ sale_offers: [offer({ category: 'membership' })], offer_purchases: [bought(-40)] })
    await not({ sale_offers: [offer({ category: 'gift_card' })], offer_purchases: [bought(-40)] })
    await not({ sale_offers: [offer({ location_id: UNI })], offer_purchases: [bought(-40, { location_id: UNI })] })
    await not({ offer_purchases: [bought(-40, { contact_id: Q })] })
  })

  it('the balance unread: converted, but nobody can say they hold credits', async () => {
    const snapshot = await snap({ contacts: [buyer({ trial_credits_remaining: null, created_at: at(-10) })], offer_purchases: [bought(-2)] })
    expect(snapshot).toMatchObject({ converted: { on: '2031-07-13' }, is_pack_holder: false, pack_credits: null })
  })

  it('the purchases unread: the read is named, nothing is said, and the trial stands as before', async () => {
    const failed = await out({ offer_purchases: [bought(-40)] }, { offer_purchases: { select: { message: 'boom' } } })
    expect(failed.unknownReads).toEqual([READS.PACK_PURCHASES])
    expect(failed.snapshot).toMatchObject({ trial: { kind: 'free' }, converted: null, is_pack_holder: false })
  })

  it('is one read for the whole studio, and none at a un1t.online studio, which dates its own packs', async () => {
    const other = contact(Q, 'Quinn Glofox', { glofox_membership_status: 'lead' })
    const db = makeDb({
      contacts: [buyer(), other], contact_studios: [studioRow(P, GLO), studioRow(Q, GLO)], sale_offers: [offer()], offer_purchases: [bought(-40)],
    })
    await load(db, GLO, [P, Q])
    expect(db.calls.filter((call) => call.table === 'offer_purchases')).toHaveLength(1)

    const online = makeDb({ contacts: [contact(P, 'Pat Online')], un1t_products: un1tProducts() })
    await one(online, UNI)
    expect(tablesRead(online)).not.toContain('offer_purchases')
  })
})

