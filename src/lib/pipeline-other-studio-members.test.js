// PIPEEXCL.1 — who is an active member at ANOTHER studio of the board's
// organisation, and the pure rule that keeps them off the board.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./membership/reads/index.js', () => ({ radarReadsFor: vi.fn() }))
vi.mock('./log.js', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { radarReadsFor } from './membership/reads/index.js'
import {
  loadActiveElsewhere, leavesBoard, OWN_STUDIO_MEMBER_SLUGS,
  TRAINING_WINDOW_DAYS, TRAINING_LOOKAHEAD_DAYS, ELSEWHERE_MEMBER, ELSEWHERE_TRAINING,
} from './pipeline-other-studio-members.js'

const ORG = 'org-1'
const HATCH = 'loc-hatch'
const STILL = 'loc-still'
const TEST = 'loc-test'

// A recording supabase fake: select/eq/neq/in/order/range, per-table failure.
function makeDb(seed = {}, { fail = [] } = {}) {
  const log = []
  const builder = (table) => {
    const s = { filters: [], range: null, cols: null }
    const run = () => {
      log.push({ table, cols: s.cols, filters: s.filters })
      if (fail.includes(table)) return { data: null, error: { message: `${table} boom` } }
      let rows = (seed[table] || []).filter((r) => s.filters.every(([k, c, v]) => {
        if (k === 'eq') return r[c] === v
        if (k === 'neq') return r[c] !== v
        if (k === 'in') return v.includes(r[c])
        if (k === 'gte') return r[c] >= v
        if (k === 'lte') return r[c] <= v
        return true
      }))
      if (s.range) rows = rows.slice(s.range[0], s.range[1] + 1)
      return { data: rows.map((r) => ({ ...r })), error: null }
    }
    const api = {
      select(cols) { s.cols = cols; return api },
      eq(c, v) { s.filters.push(['eq', c, v]); return api },
      neq(c, v) { s.filters.push(['neq', c, v]); return api },
      in(c, v) { s.filters.push(['in', c, v]); return api },
      gte(c, v) { s.filters.push(['gte', c, v]); return api },
      lte(c, v) { s.filters.push(['lte', c, v]); return api },
      order() { return api },
      range(a, b) { s.range = [a, b]; return api },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej) },
    }
    return api
  }
  return { db: { from: (t) => builder(t) }, log }
}

const LOCATIONS = [
  { id: HATCH, name: 'UN1T Hatch Street', organization_id: ORG },
  { id: STILL, name: 'UN1T Stillorgan', organization_id: ORG },
  { id: TEST, name: 'Test Studio', organization_id: ORG },
  { id: 'loc-ccf', name: 'CCF Autos', organization_id: 'org-2' },
]

// The seam: Stillorgan is Glofox, Test Studio has no membership source.
function seam({ stillorgan, hatch } = {}) {
  vi.mocked(radarReadsFor).mockImplementation(async (_db, id) => {
    if (id === STILL) {
      return { source: 'glofox', providesMemberships: true, reads: stillorgan === undefined ? { activeMemberContactIds: vi.fn().mockResolvedValue({ success: true, data: { contactIds: [] } }) } : stillorgan }
    }
    if (id === HATCH) {
      return { source: 'un1t_online', providesMemberships: true, reads: hatch === undefined ? { activeMemberContactIds: vi.fn().mockResolvedValue({ success: true, data: { contactIds: [] } }) } : hatch }
    }
    return { source: 'none', providesMemberships: false, reads: {} }
  })
}
const answers = (contactIds) => ({ activeMemberContactIds: vi.fn().mockResolvedValue({ success: true, data: { contactIds } }) })

beforeEach(() => { vi.mocked(radarReadsFor).mockReset() })

describe('leavesBoard (pure) — PIPEEXCL.2 reasons', () => {
  it('training elsewhere leaves a prospect stage, unless they train here too', () => {
    expect(leavesBoard('new_lead', true, { reason: ELSEWHERE_TRAINING })).toBe(true)
    expect(leavesBoard('dormant', true, { reason: ELSEWHERE_TRAINING, trainsHere: false })).toBe(true)
    expect(leavesBoard('new_lead', true, { reason: ELSEWHERE_TRAINING, trainsHere: true })).toBe(false)
    expect(leavesBoard('trial_done', true, { reason: ELSEWHERE_TRAINING, trainsHere: true })).toBe(false)
  })
  it('a membership elsewhere leaves even when they train here; a customer stage here always keeps', () => {
    expect(leavesBoard('first_class', true, { reason: ELSEWHERE_MEMBER, trainsHere: true })).toBe(true)
    expect(leavesBoard('member', true, { reason: ELSEWHERE_MEMBER, trainsHere: true })).toBe(false)
    expect(leavesBoard('pack_member', true, { reason: ELSEWHERE_TRAINING })).toBe(false)
  })
})

describe('leavesBoard (pure)', () => {
  it('an active member elsewhere leaves a prospect stage', () => {
    for (const slug of ['new_lead', 'first_class', 'second_class', 'trial_done', 'dormant', 'cold_lead', 'classpass', 'gympass']) {
      expect(leavesBoard(slug, true)).toBe(true)
    }
  })

  it('a member of the board\'s own studio too keeps today\'s placement', () => {
    // PIPE3.3 widened the list with the two claim boards' Converted columns.
    expect(OWN_STUDIO_MEMBER_SLUGS).toEqual(['converted', 'member', 'pack_member', 'paid_trial_converted', 'programme_converted'])
    for (const slug of OWN_STUDIO_MEMBER_SLUGS) expect(leavesBoard(slug, true)).toBe(false)
  })

  it('nobody leaves who is not active elsewhere', () => {
    expect(leavesBoard('new_lead', false)).toBe(false)
    expect(leavesBoard('new_lead', undefined)).toBe(false)
  })
})

describe('loadActiveElsewhere', () => {
  it('Hatch board: reads every OTHER studio of the org (not itself, not another org) and returns their active members', async () => {
    const still = answers(['c-still-1', 'c-still-2'])
    seam({ stillorgan: still })
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [] })

    const out = await loadActiveElsewhere(db, HATCH)

    expect(out.ok).toBe(true)
    expect([...out.contactIds].sort()).toEqual(['c-still-1', 'c-still-2'])
    expect(vi.mocked(radarReadsFor).mock.calls.map((c) => c[1]).sort()).toEqual([STILL, TEST])
    expect(still.activeMemberContactIds).toHaveBeenCalledWith(db, STILL)
    expect(out.studios).toEqual([{ locationId: STILL, members: 2, training: 0 }])
    expect(out.reasons.get('c-still-1')).toBe(ELSEWHERE_MEMBER)
  })

  it('Stillorgan board: reads Hatch (un1t.online) the same way', async () => {
    const hatch = answers(['c-h'])
    seam({ hatch })
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [] })

    const out = await loadActiveElsewhere(db, STILL)

    expect(out.ok).toBe(true)
    expect([...out.contactIds]).toEqual(['c-h'])
    expect(hatch.activeMemberContactIds).toHaveBeenCalledWith(db, HATCH)
  })

  it('a person-group sibling of an active member is active elsewhere too (identity is per person, contacts are per studio)', async () => {
    seam({ stillorgan: answers(['c-still']) })
    const { db } = makeDb({
      locations: LOCATIONS,
      person_group_members: [
        { id: 'm1', group_id: 'g1', contact_id: 'c-still' },
        { id: 'm2', group_id: 'g1', contact_id: 'c-hatch-twin' },
        { id: 'm3', group_id: 'g2', contact_id: 'c-unrelated' },
      ],
    })

    const out = await loadActiveElsewhere(db, HATCH)

    expect([...out.contactIds].sort()).toEqual(['c-hatch-twin', 'c-still'])
  })

  it('a studio with no membership source (Test Studio, source none) is skipped, not read', async () => {
    seam()
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [] })
    const out = await loadActiveElsewhere(db, HATCH)
    expect(out.ok).toBe(true)
    expect(out.contactIds.size).toBe(0)
    expect(out.studios.map((s) => s.locationId)).toEqual([STILL])
  })

  // PIPEEXCL.2 — training at another studio (a live class booking there)
  // counts too, from either platform's class_bookings rows.
  describe('PIPEEXCL.2 — training at another studio', () => {
    const NOW = Date.parse('2026-10-22T12:00:00Z')
    const daysFromNow = (d) => new Date(NOW + d * 86_400_000).toISOString()
    const booking = (id, contact_id, days, status = 'ATTENDED', location_id = HATCH) => ({ id, location_id, contact_id, status, starts_at: daysFromNow(days) })

    it('a Stillorgan board: a Hatch trialer (attended 10 days ago) and a Hatch booker (class in 5 days) are active elsewhere, reason training', async () => {
      seam()
      const { db } = makeDb({
        locations: LOCATIONS,
        person_group_members: [],
        class_bookings: [
          booking('b1', 'c-trialer', -10, 'ATTENDED'),
          booking('b2', 'c-booker', 5, 'BOOKED'),
          booking('b3', 'c-noshow', -3, 'NO_SHOW'),
          booking('b4', 'c-waiting', 2, 'WAITING'),
        ],
      })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect(out.ok).toBe(true)
      expect([...out.contactIds].sort()).toEqual(['c-booker', 'c-noshow', 'c-trialer', 'c-waiting'])
      for (const id of out.contactIds) expect(out.reasons.get(id)).toBe(ELSEWHERE_TRAINING)
      expect(out.studios).toEqual([{ locationId: HATCH, members: 0, training: 4 }])
      expect(out.trainingHere.size).toBe(0)
    })

    it('who trains HERE is answered too (a class at each studio stays on both boards)', async () => {
      seam()
      const { db } = makeDb({
        locations: LOCATIONS,
        person_group_members: [],
        class_bookings: [booking('b1', 'c-shara', -5, 'ATTENDED', HATCH), booking('b2', 'c-shara', -12, 'BOOKED', STILL), booking('b3', 'c-gone', -40, 'CANCELLED', STILL)],
      })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect([...out.contactIds]).toEqual(['c-shara'])
      expect([...out.trainingHere]).toEqual(['c-shara'])
      expect(leavesBoard('dormant', true, { reason: out.reasons.get('c-shara'), trainsHere: out.trainingHere.has('c-shara') })).toBe(false)
    })

    it('a cancelled booking, one older than the window and one past the lookahead do not count', async () => {
      seam()
      const { db } = makeDb({
        locations: LOCATIONS,
        person_group_members: [],
        class_bookings: [
          booking('b1', 'c-cancelled', -2, 'CANCELLED'),
          booking('b2', 'c-late', -1, 'LATE_CANCELLED'),
          booking('b3', 'c-old', -(TRAINING_WINDOW_DAYS + 1), 'ATTENDED'),
          booking('b4', 'c-far', TRAINING_LOOKAHEAD_DAYS + 1, 'BOOKED'),
          booking('b5', 'c-edge', -TRAINING_WINDOW_DAYS, 'ATTENDED'),
        ],
      })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect([...out.contactIds]).toEqual(['c-edge'])
    })

    it('the booking reads are scoped per studio (this one, then each other) and to the window', async () => {
      seam()
      const { db, log } = makeDb({ locations: LOCATIONS, person_group_members: [], class_bookings: [booking('b1', 'c-here', -1, 'ATTENDED', STILL)] })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect(out.contactIds.size).toBe(0)
      expect([...out.trainingHere]).toEqual(['c-here'])
      const reads = log.filter((l) => l.table === 'class_bookings')
      expect(reads.map((r) => r.filters[0])).toEqual([['eq', 'location_id', STILL], ['eq', 'location_id', HATCH], ['eq', 'location_id', TEST]])
      for (const read of reads) {
        expect(read.cols).toBe('contact_id, status')
        expect(read.filters.slice(1)).toEqual([
          ['gte', 'starts_at', daysFromNow(-TRAINING_WINDOW_DAYS)],
          ['lte', 'starts_at', daysFromNow(TRAINING_LOOKAHEAD_DAYS)],
        ])
      }
    })

    it('a membership outranks a booking as the reason', async () => {
      seam({ hatch: answers(['c-both']) })
      const { db } = makeDb({ locations: LOCATIONS, person_group_members: [], class_bookings: [booking('b1', 'c-both', -1)] })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect([...out.contactIds]).toEqual(['c-both'])
      expect(out.reasons.get('c-both')).toBe(ELSEWHERE_MEMBER)
      expect(out.studios).toEqual([{ locationId: HATCH, members: 1, training: 1 }])
    })

    it('a person-group sibling of a trainer is training elsewhere too, and a member sibling outranks it', async () => {
      seam({ hatch: answers(['c-member']) })
      const { db } = makeDb({
        locations: LOCATIONS,
        class_bookings: [booking('b1', 'c-trainer', -1)],
        person_group_members: [
          { id: 'm1', group_id: 'g1', contact_id: 'c-trainer' },
          { id: 'm2', group_id: 'g1', contact_id: 'c-trainer-twin' },
          { id: 'm3', group_id: 'g2', contact_id: 'c-member' },
          { id: 'm4', group_id: 'g2', contact_id: 'c-member-twin' },
        ],
      })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect([...out.contactIds].sort()).toEqual(['c-member', 'c-member-twin', 'c-trainer', 'c-trainer-twin'])
      expect(out.reasons.get('c-trainer-twin')).toBe(ELSEWHERE_TRAINING)
      expect(out.reasons.get('c-member-twin')).toBe(ELSEWHERE_MEMBER)
    })

    it('the bookings read failing is never "nobody trains there"', async () => {
      seam()
      const { db } = makeDb({ locations: LOCATIONS }, { fail: ['class_bookings'] })
      const out = await loadActiveElsewhere(db, STILL, { now: NOW })
      expect(out).toMatchObject({ ok: false, reason: 'bookings_unreadable', studioId: STILL })
    })
  })

  it('a location with no organisation has no other studios: ok, nobody', async () => {
    const { db } = makeDb({ locations: [{ id: 'loc-solo', name: 'Solo', organization_id: null }] })
    const out = await loadActiveElsewhere(db, 'loc-solo')
    expect(out).toMatchObject({ ok: true, studios: [] })
    expect(out.contactIds.size).toBe(0)
    expect(radarReadsFor).not.toHaveBeenCalled()
  })

  describe('a failed read is never "nobody is a member there"', () => {
    it('the board\'s own location row unreadable', async () => {
      const { db } = makeDb({}, { fail: ['locations'] })
      const out = await loadActiveElsewhere(db, HATCH)
      expect(out).toMatchObject({ ok: false, reason: 'location_unreadable' })
    })

    it('a studio whose membership source cannot be read', async () => {
      vi.mocked(radarReadsFor).mockRejectedValue(Object.assign(new Error('membership source unreadable'), { code: 'MEMBERSHIP_SOURCE_UNREADABLE' }))
      const { db } = makeDb({ locations: LOCATIONS })
      const out = await loadActiveElsewhere(db, HATCH)
      expect(out).toMatchObject({ ok: false, reason: 'source_unreadable' })
    })

    it('a membership studio whose adapter lacks the read', async () => {
      seam({ stillorgan: {} })
      const { db } = makeDb({ locations: LOCATIONS })
      const out = await loadActiveElsewhere(db, HATCH)
      expect(out).toMatchObject({ ok: false, reason: 'read_unsupported', studioId: STILL })
    })

    it('the read answers success:false', async () => {
      seam({ stillorgan: { activeMemberContactIds: vi.fn().mockResolvedValue({ success: false, error: 'contacts boom' }) } })
      const { db } = makeDb({ locations: LOCATIONS })
      const out = await loadActiveElsewhere(db, HATCH)
      expect(out).toMatchObject({ ok: false, reason: 'read_failed', studioId: STILL, err: 'contacts boom' })
    })

    it('the read throws', async () => {
      seam({ stillorgan: { activeMemberContactIds: vi.fn().mockRejectedValue(new Error('kaboom')) } })
      const { db } = makeDb({ locations: LOCATIONS })
      const out = await loadActiveElsewhere(db, HATCH)
      expect(out).toMatchObject({ ok: false, reason: 'read_failed', studioId: STILL, err: 'kaboom' })
    })

    it('the person groups cannot be read', async () => {
      seam({ stillorgan: answers(['c-still']) })
      const { db } = makeDb({ locations: LOCATIONS }, { fail: ['person_group_members'] })
      const out = await loadActiveElsewhere(db, HATCH)
      expect(out).toMatchObject({ ok: false, reason: 'groups_unreadable' })
    })
  })
})

// PIPE3.3 — the two new boards' Converted columns are customer stages here too.
describe('PIPE3 — leavesBoard keeps the €39 and Programmes converts', () => {
  it('a person converted on the €39 or Programmes board is kept here', () => {
    expect(leavesBoard('paid_trial_converted', true)).toBe(false)
    expect(leavesBoard('programme_converted', true)).toBe(false)
    expect(leavesBoard('paid_trial_day_7', true)).toBe(true)
    expect(leavesBoard('programme_lead', true)).toBe(true)
  })
})

// PIPEEXCL.3 — an old class pack with a credit left (Glofox never expires it)
// is a membership elsewhere only while the person still trains there: a class
// booked or attended there in the training window. 4 Nov 2026: a 2023
// Stillorgan 5-class pack with 1 credit took her off Hatch's board the week
// she paid for the Hatch €39 trial.
describe('loadActiveElsewhere — pack-only members (PIPEEXCL.3)', () => {
  const NOW = Date.parse('2026-11-05T12:00:00Z')
  const daysFromNow = (d) => new Date(NOW + d * 86_400_000).toISOString()
  const booking = (id, contact_id, days, status = 'ATTENDED', location_id = STILL) => ({ id, location_id, contact_id, status, starts_at: daysFromNow(days) })
  const packs = (contactIds, packOnlyContactIds) => ({ activeMemberContactIds: vi.fn().mockResolvedValue({ success: true, data: { contactIds, packOnlyContactIds } }) })

  it('a pack holder who has not trained there in the window is not active elsewhere', async () => {
    seam({ stillorgan: packs(['c-old-pack', 'c-monthly'], ['c-old-pack']) })
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [], class_bookings: [booking('b1', 'c-old-pack', -(TRAINING_WINDOW_DAYS + 5))] })
    const out = await loadActiveElsewhere(db, HATCH, { now: NOW })
    expect(out.ok).toBe(true)
    expect([...out.contactIds]).toEqual(['c-monthly'])
    expect(out.reasons.get('c-monthly')).toBe(ELSEWHERE_MEMBER)
    expect(out.studios).toEqual([{ locationId: STILL, members: 1, training: 0 }])
  })

  it('a pack holder who trains there (attended recently, or booked ahead) is a member there, as before', async () => {
    seam({ stillorgan: packs(['c-recent', 'c-ahead'], ['c-recent', 'c-ahead']) })
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [], class_bookings: [booking('b1', 'c-recent', -10), booking('b2', 'c-ahead', 4, 'BOOKED')] })
    const out = await loadActiveElsewhere(db, HATCH, { now: NOW })
    expect([...out.contactIds].sort()).toEqual(['c-ahead', 'c-recent'])
    for (const id of out.contactIds) expect(out.reasons.get(id)).toBe(ELSEWHERE_MEMBER)
  })

  it('a cancelled booking does not keep a pack alive', async () => {
    seam({ stillorgan: packs(['c-cancel'], ['c-cancel']) })
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [], class_bookings: [booking('b1', 'c-cancel', -3, 'CANCELLED')] })
    const out = await loadActiveElsewhere(db, HATCH, { now: NOW })
    expect(out.contactIds.size).toBe(0)
  })

  it('a read that names no pack-only list keeps every member (the un1t.online read counts subscriptions only)', async () => {
    seam({ hatch: answers(['c-sub']) })
    const { db } = makeDb({ locations: LOCATIONS, person_group_members: [], class_bookings: [] })
    const out = await loadActiveElsewhere(db, STILL, { now: NOW })
    expect([...out.contactIds]).toEqual(['c-sub'])
  })
})
