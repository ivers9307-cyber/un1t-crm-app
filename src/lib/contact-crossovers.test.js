import { describe, it, expect, vi } from 'vitest'
import { fetchCrossoverContext, canViewContact, fetchListMembershipFlags } from './contact-crossovers'

// Minimal chainable stub of the supabase builder. `result` is what the
// awaited query resolves to ({ data } or { data, count }).
function stubFrom(handlers) {
  return {
    from(table) {
      const calls = { table, filters: {} }
      const builder = {
        select() { return builder },
        eq(col, val) { calls.filters[col] = val; return builder },
        in(col, vals) { calls.filters[col] = vals; return builder },
        is(col, val) { calls.filters[`${col}__is`] = val; return builder },
        not() { return builder },
        order() { return builder },
        range(from, to) { calls.range = [from, to]; return builder },
        limit(n) { calls.limit = n; return builder },
        // A table no test names answers "no rows": the probes under test are
        // additive (ORGCONTACTS.0 added glofox_crossover_members), so an
        // older case that never mentions a newer table keeps its meaning.
        then(resolve) { return Promise.resolve(handlers[table] ? handlers[table](calls) : { data: [] }).then(resolve) },
      }
      return builder
    },
  }
}

describe('fetchCrossoverContext', () => {
  const active = 'hatch'
  const contacts = [
    { id: 'c1', location_id: 'hatch' },        // owned — not a crossover
    { id: 'c2', location_id: 'stillorgan' },   // crossover
  ]
  it('maps home-studio + tags for crossover contacts only', async () => {
    const db = stubFrom({
      locations: () => ({ data: [{ id: 'stillorgan', name: 'UN1T Stillorgan' }] }),
      contact_tags: () => ({ data: [{ contact_id: 'c2', tag: 'member' }, { contact_id: 'c2', tag: 'vip' }] }),
    })
    const ctx = await fetchCrossoverContext(db, contacts, active)
    expect(ctx).toEqual({ c2: { homeStudio: 'UN1T Stillorgan', tags: ['member', 'vip'] } })
    expect(ctx.c1).toBeUndefined()
  })
  it('returns {} when there are no crossovers', async () => {
    const db = stubFrom({ locations: () => ({ data: [] }), contact_tags: () => ({ data: [] }) })
    expect(await fetchCrossoverContext(db, [{ id: 'c1', location_id: 'hatch' }], active)).toEqual({})
  })
})

describe('fetchListMembershipFlags', () => {
  const active = 'stillorgan'
  // Richard's actual shape: a Stillorgan-owned contact who registered
  // interest in Hatch Street. `crossover_contact_ids` cannot see this
  // person at all (they hold no deal at Hatch) — a preferences row is the
  // only trace, which is exactly why this helper exists.
  const contacts = [
    { id: 'c1', location_id: 'stillorgan' },
    { id: 'c2', location_id: 'stillorgan' },
  ]
  const activeStudios = [
    { id: 'hatch', name: 'UN1T Hatch Street' },
    { id: 'stillorgan', name: 'UN1T Stillorgan' },
  ]

  it('flags another studio the contact holds a preferences row at', async () => {
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c1', location_id: 'stillorgan', email_marketing: true }, // home — uninformative
        { contact_id: 'c1', location_id: 'hatch', email_marketing: true },
      ] }),
      locations: () => ({ data: activeStudios }),
    })
    expect(await fetchListMembershipFlags(db, contacts, active)).toEqual({
      c1: [{ id: 'hatch', name: 'UN1T Hatch Street', emailMarketing: true }],
    })
  })

  it('drops the home studio and the studio being viewed', async () => {
    // Viewing Hatch, contact owned by Stillorgan: the purple crossover pill
    // already says "Stillorgan", and "Hatch" is where we are. Nothing to add.
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c2', location_id: 'stillorgan', email_marketing: true },
        { contact_id: 'c2', location_id: 'hatch', email_marketing: true },
      ] }),
      locations: () => ({ data: activeStudios }),
    })
    expect(await fetchListMembershipFlags(db, [{ id: 'c2', location_id: 'stillorgan' }], 'hatch')).toEqual({})
  })

  it('carries email_marketing through so opted-out never looks like opted-in', async () => {
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c1', location_id: 'hatch', email_marketing: false },
      ] }),
      locations: () => ({ data: activeStudios }),
    })
    const flags = await fetchListMembershipFlags(db, contacts, active)
    expect(flags.c1[0].emailMarketing).toBe(false)
  })

  it('treats a missing/null email_marketing as opted out, never as opted in', async () => {
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c1', location_id: 'hatch', email_marketing: null },
      ] }),
      locations: () => ({ data: activeStudios }),
    })
    expect((await fetchListMembershipFlags(db, contacts, active)).c1[0].emailMarketing).toBe(false)
  })

  it('only names active, non-host-anchor studios', async () => {
    let locFilters = null
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c1', location_id: 'ghost', email_marketing: true },
      ] }),
      locations: (calls) => { locFilters = calls.filters; return { data: [] } },
    })
    // 'ghost' resolves to no active studio → no pill rather than a blank one.
    expect(await fetchListMembershipFlags(db, contacts, active)).toEqual({})
    expect(locFilters.active).toBe(true)
    expect(locFilters.is_host_anchor).toBe(false)
  })

  it('sorts pills by studio name so they do not reshuffle between renders', async () => {
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c1', location_id: 'zed', email_marketing: true },
        { contact_id: 'c1', location_id: 'hatch', email_marketing: true },
      ] }),
      locations: () => ({ data: [
        { id: 'zed', name: 'UN1T Zed' },
        { id: 'hatch', name: 'UN1T Hatch Street' },
      ] }),
    })
    const flags = await fetchListMembershipFlags(db, contacts, active)
    expect(flags.c1.map((f) => f.name)).toEqual(['UN1T Hatch Street', 'UN1T Zed'])
  })

  it('chunks the id list so the .in() URL cannot 414', async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `c${i}`, location_id: 'stillorgan' }))
    const chunkSizes = []
    const db = stubFrom({
      contact_location_preferences: (calls) => { chunkSizes.push(calls.filters.contact_id.length); return { data: [] } },
      locations: () => ({ data: activeStudios }),
    })
    await fetchListMembershipFlags(db, many, active)
    expect(chunkSizes).toEqual([120, 120, 10])
  })

  it('range-paginates within a chunk so the 1000-row select cap cannot truncate', async () => {
    const ranges = []
    const page1 = Array.from({ length: 1000 }, (_, i) => ({ contact_id: `c${i}`, location_id: 'hatch', email_marketing: true }))
    const db = stubFrom({
      contact_location_preferences: (calls) => {
        ranges.push(calls.range)
        return { data: calls.range[0] === 0
          ? page1
          : [{ contact_id: 'tail', location_id: 'hatch', email_marketing: true }] }
      },
      locations: () => ({ data: activeStudios }),
    })
    const flags = await fetchListMembershipFlags(db, [{ id: 'c0', location_id: 'stillorgan' }], active)
    expect(ranges).toEqual([[0, 999], [1000, 1999]])
    // The row on page 2 is only reachable if pagination actually happened.
    expect(flags.tail).toEqual([{ id: 'hatch', name: 'UN1T Hatch Street', emailMarketing: true }])
  })

  it('skips a contact whose home studio is unknown rather than flagging their own studio', async () => {
    // If either caller's field list ever drops location_id, the failure must
    // be a missing pill, not a pill naming the studio they already belong to.
    const db = stubFrom({
      contact_location_preferences: () => ({ data: [
        { contact_id: 'c9', location_id: 'hatch', email_marketing: true },
      ] }),
      locations: () => ({ data: activeStudios }),
    })
    expect(await fetchListMembershipFlags(db, [{ id: 'c9' }], active)).toEqual({})
  })

  it('is best-effort: {} on no contacts, a preferences error, or a locations error', async () => {
    expect(await fetchListMembershipFlags(stubFrom({}), [], active)).toEqual({})
    expect(await fetchListMembershipFlags(stubFrom({}), null, active)).toEqual({})
    const prefErr = stubFrom({ contact_location_preferences: () => ({ data: null, error: { message: 'boom' } }) })
    expect(await fetchListMembershipFlags(prefErr, contacts, active)).toEqual({})
    const locErr = stubFrom({
      contact_location_preferences: () => ({ data: [{ contact_id: 'c1', location_id: 'hatch', email_marketing: true }] }),
      locations: () => ({ data: null, error: { message: 'boom' } }),
    })
    expect(await fetchListMembershipFlags(locErr, contacts, active)).toEqual({})
  })
})

describe('canViewContact', () => {
  // ORGCONTACTS.2 — one probe: contact_studios at the caller's Contacts
  // studios (hasRelationshipAt). Any row, ended included (decision 2).
  const rel = (rows, { fail = false } = {}) => stubFrom({
    contact_studios: (calls) => (fail
      ? { data: null, error: { code: '42501', message: 'boom' } }
      : { data: rows.filter((r) => (calls.filters.location_id || []).includes(r.location_id)) }),
  })
  const contact = { id: 'c1', location_id: 'L2' }

  it('master sees any contact without a db probe', async () => {
    expect(await canViewContact(null, { isMaster: true }, contact)).toBe(true)
  })
  it('a member of the contact\'s primary studio sees it without a probe', async () => {
    const user = { isMaster: false, locations: [{ id: 'L1' }, { id: 'L2' }] }
    expect(await canViewContact(rel([], { fail: true }), user, contact)).toBe(true)
  })
  it('any contact_studios row at one of the caller\'s Contacts studios opens the contact, an ENDED one included', async () => {
    const user = { isMaster: false, locations: [{ id: 'L1', role: 'reception' }] }
    expect(await canViewContact(rel([{ location_id: 'L1', status: 'active' }]), user, contact)).toBe(true)
    expect(await canViewContact(rel([{ location_id: 'L1', status: 'ended' }]), user, contact)).toBe(true)
  })
  it('a row at a studio where the caller lacks Contacts grants nothing; no row anywhere denies', async () => {
    const noContactsAtL3 = {
      isMaster: false,
      locations: [{ id: 'L1', role: 'reception' }, { id: 'L3', role: 'manager' }],
      assignmentsByLocation: { L3: { role: 'manager', permissions: { contacts: false, mobile: { contacts: false } } } },
    }
    let seen = null
    const db = stubFrom({ contact_studios: (calls) => { seen = calls; return { data: calls.filters.location_id.includes('L3') ? [{ location_id: 'L3' }] : [] } } })
    expect(await canViewContact(db, noContactsAtL3, contact)).toBe(false)
    expect(seen.filters).toEqual({ contact_id: 'c1', location_id: ['L1'] })
    expect(await canViewContact(rel([]), { isMaster: false, locations: [{ id: 'L1', role: 'reception' }] }, contact)).toBe(false)
  })
  it('phone-only or web-only Contacts at the studio both open it (mig 690\'s rule)', async () => {
    const hatch = (permissions) => ({ isMaster: false, locations: [{ id: 'L1', role: 'reception' }], assignmentsByLocation: { L1: { role: 'reception', permissions } } })
    const row = rel([{ location_id: 'L1', status: 'active' }])
    expect(await canViewContact(row, hatch({ contacts: false, mobile: { contacts: true } }), contact)).toBe(true)
    expect(await canViewContact(row, hatch({ contacts: true, mobile: { contacts: false } }), contact)).toBe(true)
    expect(await canViewContact(row, hatch({ contacts: false, mobile: { contacts: false } }), contact)).toBe(false)
  })
  it('a failed read denies and is logged; null user / contact / no studios deny without a probe', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const user = { isMaster: false, locations: [{ id: 'L1', role: 'reception' }] }
      expect(await canViewContact(rel([], { fail: true }), user, contact)).toBe(false)
      expect(error).toHaveBeenCalledTimes(1)
      expect(await canViewContact(stubFrom({ contact_studios: () => { throw new Error('down') } }), user, contact)).toBe(false)
    } finally {
      error.mockRestore()
    }
    const probing = stubFrom({ contact_studios: () => { throw new Error('should not be probed') } })
    expect(await canViewContact(probing, null, contact)).toBe(false)
    expect(await canViewContact(probing, { isMaster: false, locations: [{ id: 'L1' }] }, null)).toBe(false)
    expect(await canViewContact(probing, { isMaster: false, locations: [] }, contact)).toBe(false)
  })
})

// ORGCONTACTS.2 — the radar write routes accept a contact with ANY
// contact_studios row at the ACTIVE studio (the routes check the primary
// studio first), and fail closed.
describe('isCrossoverAt / crossoverIdsAt', () => {
  function probeDb(tables, { fail = [] } = {}) {
    const log = []
    return {
      log,
      from(table) {
        const s = { table, filters: [] }
        const b = {
          select: () => b,
          eq(c, v) { s.filters.push(['eq', c, v]); return b },
          in(c, v) { s.filters.push(['in', c, v]); return b },
          order: () => b,
          range: () => b,
          limit: () => b,
          then(res, rej) {
            log.push(s)
            if (fail.includes(table)) return Promise.resolve({ data: null, error: { code: 'X', message: 'boom' } }).then(res, rej)
            const rows = (tables[table] || []).filter((r) => s.filters.every(([k, c, v]) => (k === 'eq' ? r[c] === v : v.includes(r[c]))))
            return Promise.resolve({ data: rows, error: null }).then(res, rej)
          },
        }
        return b
      },
    }
  }
  const HATCH = 'loc-hatch'
  const STILL = 'loc-still'
  const tables = {
    contact_studios: [
      { contact_id: 'c-mem', location_id: HATCH, kind: 'member', status: 'active' },
      { contact_id: 'c-ended', location_id: HATCH, kind: 'lead', status: 'ended' },
      { contact_id: 'c-client', location_id: HATCH, kind: 'client', status: 'active' },
    ],
  }

  it('any relationship at the active studio is accepted, an ENDED one included (decision 2)', async () => {
    const { isCrossoverAt } = await import('./contact-crossovers')
    expect(await isCrossoverAt(probeDb(tables), 'c-mem', HATCH)).toBe(true)
    expect(await isCrossoverAt(probeDb(tables), 'c-ended', HATCH)).toBe(true)
    expect(await isCrossoverAt(probeDb(tables), 'c-client', HATCH)).toBe(true)
  })
  it('refused at any other studio', async () => {
    const { isCrossoverAt } = await import('./contact-crossovers')
    expect(await isCrossoverAt(probeDb(tables), 'c-mem', STILL)).toBe(false)
  })
  it('probe error fails closed', async () => {
    const { isCrossoverAt } = await import('./contact-crossovers')
    expect(await isCrossoverAt(probeDb(tables, { fail: ['contact_studios'] }), 'c-mem', HATCH)).toBe(false)
    expect(await isCrossoverAt({ from() { throw new Error('down') } }, 'c-mem', HATCH)).toBe(false)
    expect(await isCrossoverAt(probeDb(tables), null, HATCH)).toBe(false)
  })
  it('crossoverIdsAt: one read of contact_studios at the active studio; any error → empty set', async () => {
    const { crossoverIdsAt } = await import('./contact-crossovers')
    const db = probeDb(tables)
    expect(await crossoverIdsAt(db, ['c-mem', 'c-client', 'c-ended', 'c-none'], HATCH)).toEqual(new Set(['c-mem', 'c-client', 'c-ended']))
    for (const q of db.log) { expect(q.table).toBe('contact_studios'); expect(q.filters).toContainEqual(['eq', 'location_id', HATCH]) }
    expect(await crossoverIdsAt(probeDb(tables), ['c-mem'], STILL)).toEqual(new Set())
    expect(await crossoverIdsAt(probeDb(tables, { fail: ['contact_studios'] }), ['c-mem', 'c-client'], HATCH)).toEqual(new Set())
    expect(await crossoverIdsAt(probeDb(tables), [], HATCH)).toEqual(new Set())
  })
})
