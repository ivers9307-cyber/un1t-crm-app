import { describe, it, expect } from 'vitest'
import { findOrCreateRaceContact, findOrCreateRaceContactWithOutcome, pickEmailHolder } from './race-contact-linking'
import { ilikeMatches } from './like-escape.test-helpers'

// Minimal chainable db mock for the restrictToLocation path only (it never
// reaches the org lookup, so no `locations` rows are modelled). A contacts
// SELECT is location-scoped when .eq('location_id', …) or .in('location_id', …)
// was called on the chain; any other contacts read (awaited list, or
// .maybeSingle()) is an estate-wide lookup, which W0.6 removed —
// `globalQueried` records one. W0.6b: the lookups are `.limit(2)` lists now,
// so the awaited chain answers an array; `.maybeSingle()` stays modelled.
function makeDb({ atLocation = null, anywhere = null, insertedId = 'new-id' }) {
  const calls = { globalQueried: false, inserted: null }
  const db = {
    from() {
      let locationFiltered = false
      const answer = () => {
        if (locationFiltered) return atLocation
        calls.globalQueried = true
        return anywhere
      }
      return {
        select() { return this },
        eq(col) { if (col === 'location_id') locationFiltered = true; return this },
        in(col) { if (col === 'location_id') locationFiltered = true; return this },
        ilike() { return this },
        limit() { return this },
        maybeSingle: async () => ({ data: answer() }),
        then(resolve, reject) {
          const row = answer()
          return Promise.resolve({ data: row ? [row] : [], error: null }).then(resolve, reject)
        },
        insert(row) { calls.inserted = row; return { select: () => ({ single: async () => ({ data: { id: insertedId }, error: null }) }) } },
      }
    },
  }
  return { db, calls }
}

const base = { locationId: 'loc-1', email: 'Sam@Example.com', name: 'Sam Lee', phone: '0871234567' }

// MOBILEFUNNEL.1 — the outcome form says whether THIS call made the contact
// (the offer forms opt a contact they just made out of marketing when the box
// is unticked); findOrCreateRaceContact still returns the bare id.
describe('findOrCreateRaceContactWithOutcome', () => {
  it('created is true only when this call inserted the row', async () => {
    const fresh = makeDb({ atLocation: null, anywhere: null, insertedId: 'fresh-id' })
    expect(await findOrCreateRaceContactWithOutcome({ db: fresh.db, ...base, restrictToLocation: true })).toEqual({ contactId: 'fresh-id', created: true })
    const here = makeDb({ atLocation: { id: 'here' } })
    expect(await findOrCreateRaceContactWithOutcome({ db: here.db, ...base, restrictToLocation: true })).toEqual({ contactId: 'here', created: false })
    expect(await findOrCreateRaceContactWithOutcome({ db: here.db, ...base, email: 'not-an-email' })).toEqual({ contactId: null, created: false })
  })
  it('findOrCreateRaceContact keeps returning the bare id', async () => {
    const { db } = makeDb({ atLocation: null, anywhere: null, insertedId: 'fresh-id' })
    expect(await findOrCreateRaceContact({ db, ...base, restrictToLocation: true })).toBe('fresh-id')
  })
})

describe('findOrCreateRaceContact — restrictToLocation', () => {
  it('restrictToLocation: skips the sibling-location match and creates within the location', async () => {
    const { db, calls } = makeDb({ atLocation: null, anywhere: { id: 'other-loc-contact' }, insertedId: 'fresh-id' })
    const id = await findOrCreateRaceContact({ db, ...base, restrictToLocation: true })
    expect(id).toBe('fresh-id')
    expect(calls.globalQueried).toBe(false) // never reaches any cross-location query
    expect(calls.inserted).toMatchObject({ location_id: 'loc-1', email: 'sam@example.com' })
  })

  it('still returns a contact already at this location (either mode)', async () => {
    const { db } = makeDb({ atLocation: { id: 'here' }, anywhere: { id: 'other' } })
    expect(await findOrCreateRaceContact({ db, ...base, restrictToLocation: true })).toBe('here')
  })
})

// LEADCAP.1 / W0.6 — a mock that models the REAL schema, unlike makeDb above:
// `contacts_email_org_unique` (mig 712) is UNIQUE (organization_id, email)
// WHERE email IS NOT NULL — the row's organisation is its location's — so an
// email that exists anywhere in the SAME organisation makes the INSERT fail
// 23505, while another tenant's identical email does not. (Mig 008's index
// was global, which is why a known email once 500'd a sibling studio's form
// for 38 days under makeDb's always-succeeding insert.) It also counts every
// contacts lookup issued with NO location filter — the estate-wide fallback
// W0.6 removed, since a match outside the org is another tenant's person.
function makeConstrainedDb({ contacts = [], locations = [] }) {
  const state = { contacts: contacts.map((c) => ({ ...c })), insertAttempts: [], unscopedContactLookups: 0 }
  const orgOf = (row) => locations.find((l) => l.id === row.location_id)?.organization_id ?? null

  const query = (rows, { trackScope = false } = {}) => {
    let scoped = false
    let limit = null
    const q = {
      _rows: rows,
      select() { return q },
      eq(col, val) { if (col === 'location_id') scoped = true; q._rows = q._rows.filter((r) => r[col] === val); return q },
      in(col, vals) { if (col === 'location_id') scoped = true; q._rows = q._rows.filter((r) => vals.includes(r[col])); return q },
      // Real LIKE semantics, not lower(a) === lower(b): the equality form is
      // what the call site MEANS but not what Postgres does, and modelling it
      // as equality is what let the 2026-08-07 wildcard bug through a green
      // suite. See src/lib/like-escape.test-helpers.js.
      ilike(col, val) {
        q._rows = q._rows.filter((r) => ilikeMatches(val, r[col]))
        return q
      },
      limit(n) { limit = n; return q },
      maybeSingle: async () => {
        if (trackScope && !scoped) state.unscopedContactLookups += 1
        return q._rows.length > 1
          ? { data: null, error: { code: 'PGRST116' } }
          : { data: q._rows[0] || null, error: null }
      },
      then(resolve, reject) {
        if (trackScope && !scoped) state.unscopedContactLookups += 1
        const page = typeof limit === 'number' ? q._rows.slice(0, limit) : q._rows
        return Promise.resolve({ data: page, error: null }).then(resolve, reject)
      },
    }
    return q
  }

  const db = {
    from(table) {
      if (table === 'locations') return query(locations)
      const q = query(state.contacts, { trackScope: true })
      q.insert = (row) => ({
        select: () => ({
          single: async () => {
            state.insertAttempts.push(row)
            const email = String(row.email ?? '').toLowerCase()
            const org = orgOf(row)
            // The per-organisation unique index: same org AND same email
            // (a NULL organisation never collides, as in Postgres).
            if (email && org && state.contacts.some((c) => orgOf(c) === org && String(c.email ?? '').toLowerCase() === email)) {
              return {
                data: null,
                error: { code: '23505', message: 'duplicate key value violates unique constraint "contacts_email_org_unique"' },
              }
            }
            const created = { id: `new-${state.contacts.length + 1}`, ...row }
            state.contacts.push(created)
            return { data: created, error: null }
          },
        }),
      })
      return q
    },
  }
  return { db, state }
}

const ORG_UN1T = 'org-un1t'
const ORG_CCF = 'org-ccf'
const STILLORGAN = 'loc-stillorgan'
const HATCH = 'loc-hatch'
const CCF = 'loc-ccf'
const LOCATIONS = [
  { id: STILLORGAN, organization_id: ORG_UN1T },
  { id: HATCH, organization_id: ORG_UN1T },
  { id: CCF, organization_id: ORG_CCF },
]

describe('findOrCreateRaceContact — restrictToOrg (LEADCAP.1)', () => {
  it('links an existing sibling-location contact instead of a doomed INSERT', async () => {
    // The live break: a person on file at Stillorgan signs up for the
    // Hatch Street waitlist. Under restrictToLocation this INSERTed into the
    // global unique index, 23505'd, and 500'd the form.
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'stillorgan-contact', location_id: STILLORGAN, email: 'jordan07@example.test' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: HATCH, email: 'Jordan07@example.test', name: 'Jordan Sample', restrictToOrg: true,
    })

    expect(id).toBe('stillorgan-contact')
    expect(state.insertAttempts).toHaveLength(0) // never attempt an insert we know will fail
  })

  it('never links across organisations; the same email gets its OWN contact in this org (W0.6)', async () => {
    // Same email, but the only holder belongs to a DIFFERENT tenant. We must
    // not resolve it — no consent/deal may be written against another org —
    // and under the per-org index (mig 712) nothing stops this org holding
    // its own row for that person, where mig 008's global index 500'd.
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'ccf-contact', location_id: CCF, email: 'shared@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: HATCH, email: 'shared@example.com', name: 'Someone', restrictToOrg: true,
    })

    expect(id).not.toBe('ccf-contact')
    expect(id).toBe('new-2') // the fixture's second row
    expect(state.insertAttempts).toHaveLength(1)
    expect(state.insertAttempts[0]).toMatchObject({ location_id: HATCH, email: 'shared@example.com' })
  })

  it('still creates a fresh contact for a brand-new email', async () => {
    const { db, state } = makeConstrainedDb({ contacts: [], locations: LOCATIONS })

    const id = await findOrCreateRaceContact({
      db, locationId: HATCH, email: 'brand-new@example.com', name: 'New Person', restrictToOrg: true,
    })

    expect(id).toBe('new-1')
    expect(state.insertAttempts).toHaveLength(1)
    expect(state.insertAttempts[0]).toMatchObject({ location_id: HATCH, email: 'brand-new@example.com' })
  })

  it('prefers a contact already at this location over a sibling one', async () => {
    const { db } = makeConstrainedDb({
      contacts: [{ id: 'hatch-contact', location_id: HATCH, email: 'dup@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: HATCH, email: 'dup@example.com', name: 'X', restrictToOrg: true,
    })

    expect(id).toBe('hatch-contact')
  })

  it('recovers from a concurrent insert of the same email in-org (23505 race)', async () => {
    // Two rapid submits: the org lookup misses, then the INSERT loses the race.
    // Re-checking in-org must find the winner rather than 500 the visitor.
    const { db, state } = makeConstrainedDb({ contacts: [], locations: LOCATIONS })
    const original = db.from
    let firstLook = true
    db.from = (table) => {
      const q = original(table)
      if (table === 'contacts' && firstLook) {
        // W0.6b: the lookups are awaited `.limit(2)` lists, so the race is
        // staged on the chain's settlement, not on `.maybeSingle()`.
        const realThen = q.then
        q.then = (resolve, reject) => {
          firstLook = false
          // Simulate the racing request landing between our lookup and insert.
          state.contacts.push({ id: 'race-winner', location_id: HATCH, email: 'race@example.com' })
          return realThen.call(q, resolve, reject)
        }
      }
      return q
    }

    const out = await findOrCreateRaceContactWithOutcome({
      db, locationId: HATCH, email: 'race@example.com', name: 'Racer', restrictToOrg: true,
    })

    // The concurrent request made it: this call did not (MOBILEFUNNEL.1).
    expect(out).toEqual({ contactId: 'race-winner', created: false })
  })
})

// W0.6 — org-wide is now the DEFAULT and the widest any caller resolves.
// Before, a caller passing neither flag (team rosters, event registration)
// fell through to an estate-wide lookup: a match at another tenant was
// linked as if it were this person.
describe('findOrCreateRaceContact — default scope is the organisation (W0.6)', () => {
  it('links a sibling-location contact through an org-scoped lookup, never an estate-wide one', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'stillorgan-contact', location_id: STILLORGAN, email: 'x@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'x@example.com', name: 'X' })

    expect(id).toBe('stillorgan-contact')
    expect(state.unscopedContactLookups).toBe(0)
    expect(state.insertAttempts).toHaveLength(0)
  })

  it('never links another organisation\'s contact: it creates this org\'s own row', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'ccf-contact', location_id: CCF, email: 'x@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'x@example.com', name: 'X' })

    expect(id).toBe('new-2') // the fixture's second row
    expect(state.unscopedContactLookups).toBe(0)
    expect(state.insertAttempts[0]).toMatchObject({ location_id: HATCH, email: 'x@example.com' })
  })

  it('a 23505 on insert re-checks in-org and adopts the concurrent winner (no flag needed)', async () => {
    const { db, state } = makeConstrainedDb({ contacts: [], locations: LOCATIONS })
    const original = db.from
    let firstLook = true
    db.from = (table) => {
      const q = original(table)
      if (table === 'contacts' && firstLook) {
        // W0.6b: the lookups are awaited `.limit(2)` lists, so the race is
        // staged on the chain's settlement, not on `.maybeSingle()`.
        const realThen = q.then
        q.then = (resolve, reject) => {
          firstLook = false
          state.contacts.push({ id: 'race-winner', location_id: STILLORGAN, email: 'race@example.com' })
          return realThen.call(q, resolve, reject)
        }
      }
      return q
    }

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'race@example.com', name: 'Racer' })

    expect(id).toBe('race-winner')
  })

  it('restrictToLocation: a sibling-location holder is adopted when the INSERT collides in-org', async () => {
    // Host-list subscribe: match is scoped to the master location, so the
    // lookup misses a Stillorgan-held email, the INSERT hits the per-org
    // index, and the re-check adopts that sibling row rather than 500ing.
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'stillorgan-contact', location_id: STILLORGAN, email: 'x@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'x@example.com', name: 'X', restrictToLocation: true })

    expect(id).toBe('stillorgan-contact')
    expect(state.insertAttempts).toHaveLength(1)
  })

  it('a 23505 with no in-org holder returns null rather than linking anywhere else', async () => {
    // The index refused the row but nothing in this org holds the email: the
    // only explanation is a row outside the organisation (or a half-applied
    // schema). Fail closed; never resolve it to another tenant's person.
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'ccf-contact', location_id: CCF, email: 'x@example.com' }],
      locations: LOCATIONS,
    })
    const original = db.from
    db.from = (table) => {
      const q = original(table)
      if (table === 'contacts') {
        q.insert = (row) => ({ select: () => ({ single: async () => {
          state.insertAttempts.push(row)
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "contacts_email_org_unique"' } }
        } }) })
      }
      return q
    }

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'x@example.com', name: 'X' })

    expect(id).toBeNull()
    expect(state.insertAttempts).toHaveLength(1)
    expect(state.unscopedContactLookups).toBe(0)
  })
})

describe('findOrCreateRaceContact — insertFields', () => {
  it('applies insertFields on create only', async () => {
    // No existing match → the contact INSERT payload must include the extras.
    const created = makeDb({ atLocation: null, anywhere: null, insertedId: 'fresh-id' })
    const id = await findOrCreateRaceContact({
      db: created.db, ...base, restrictToLocation: true,
      insertFields: { automations_exempt: true },
    })
    expect(id).toBe('fresh-id')
    expect(created.calls.inserted).toMatchObject({
      location_id: 'loc-1',
      email: 'sam@example.com',
      automations_exempt: true,
    })

    // Existing match → return its id and issue NO insert (matched contacts
    // keep their settings; the mock has no .update so any update would throw).
    const matched = makeDb({ atLocation: { id: 'existing-contact' } })
    const id2 = await findOrCreateRaceContact({
      db: matched.db, ...base, restrictToLocation: true,
      insertFields: { automations_exempt: true },
    })
    expect(id2).toBe('existing-contact')
    expect(matched.calls.inserted).toBeNull()
  })
})

// ── LIKE wildcards in a public-form email (2026-08-07) ──────────────
// Every caller of findOrCreateRaceContact on a public route (leads,
// class-booking, host-list subscribe, event/race register) passes an
// operator-untrusted email. The lookups used a bare .ilike(), so the pattern —
// not the address — decided which contact got linked. See src/lib/like-escape.js.
describe('findOrCreateRaceContact — LIKE wildcards cannot select a contact', () => {
  it('an address containing "_" does not link a DIFFERENT contact', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'lookalike', location_id: STILLORGAN, email: 'axb@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: STILLORGAN, email: 'a_b@example.com', name: 'Ada B', restrictToOrg: true,
    })

    expect(id).not.toBe('lookalike')
    // No match → a new contact is created for the real address.
    expect(state.insertAttempts).toHaveLength(1)
    expect(state.insertAttempts[0]).toMatchObject({ email: 'a_b@example.com' })
  })

  it('"%@domain" does not link every contact at that domain', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [
        { id: 'alice', location_id: STILLORGAN, email: 'alice@example.com' },
        { id: 'bob', location_id: STILLORGAN, email: 'bob@example.com' },
      ],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: STILLORGAN, email: '%@example.com', name: 'Nobody', restrictToOrg: true,
    })

    expect(id).not.toBe('alice')
    expect(id).not.toBe('bob')
    expect(state.insertAttempts[0]).toMatchObject({ email: '%@example.com' })
  })

  it('"%@%.%" does not reach across organisations on the default (org) path', async () => {
    // The unrestricted path used to query contacts with NO location filter, so
    // an unescaped wildcard there could link any contact in the estate; the
    // org-scoped lookup must not either.
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'ccf-contact', location_id: CCF, email: 'buyer@ccfautos.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: STILLORGAN, email: '%@%.%', name: 'Nobody',
    })

    expect(id).not.toBe('ccf-contact')
    expect(state.unscopedContactLookups).toBe(0)
  })

  it('still links a genuine mixed-case match (escaping is behaviour-preserving)', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'real', location_id: STILLORGAN, email: 'Jordan07@Example.test' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: STILLORGAN, email: 'jordan07@example.test', name: 'Jordan', restrictToOrg: true,
    })

    expect(id).toBe('real')
    expect(state.insertAttempts).toHaveLength(0)
  })

  it('still links an address that genuinely contains an underscore', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [{ id: 'underscored', location_id: STILLORGAN, email: 'a_b@example.com' }],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({
      db, locationId: STILLORGAN, email: 'a_b@example.com', name: 'Ada B', restrictToOrg: true,
    })

    expect(id).toBe('underscored')
    expect(state.insertAttempts).toHaveLength(0)
  })
})

// W0.6b — contacts_email_org_unique (mig 712) is case-SENSITIVE, so one
// organisation can hold `Sam@Example.com` and `sam@example.com` as two rows.
// Every lookup here is a case-INSENSITIVE ilike, which then matches both;
// `.maybeSingle()` turned that into PGRST116 → "no match" → an INSERT that
// 23505'd → a second PGRST116 → null. A known member at a studio with a
// case-duplicate was refused on every race signup. The lookups are `.limit(2)`
// lists now and the pick is deterministic.
describe('findOrCreateRaceContact — two in-org holders differing only by case (W0.6b)', () => {
  const UPPER = { id: 'c-upper', location_id: STILLORGAN, email: 'Sam@Example.com', created_at: '2026-02-01T00:00:00Z' }
  const LOWER = { id: 'c-lower', location_id: STILLORGAN, email: 'sam@example.com', created_at: '2026-03-01T00:00:00Z' }

  it('links the exact-case holder at this location rather than refusing', async () => {
    const { db, state } = makeConstrainedDb({ contacts: [UPPER, LOWER], locations: LOCATIONS })

    const id = await findOrCreateRaceContact({ db, locationId: STILLORGAN, email: 'Sam@Example.com', name: 'Sam' })

    // The input is normalised to lower case, so the exact-case row is LOWER.
    expect(id).toBe('c-lower')
    expect(state.insertAttempts).toHaveLength(0)
  })

  it('with no exact-case holder, picks the oldest row, then the lowest id', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [
        { id: 'c-b', location_id: STILLORGAN, email: 'SAM@example.com', created_at: '2026-02-01T00:00:00Z' },
        { id: 'c-a', location_id: STILLORGAN, email: 'Sam@Example.com', created_at: '2026-02-01T00:00:00Z' },
      ],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({ db, locationId: STILLORGAN, email: 'sam@example.com', name: 'Sam' })

    expect(id).toBe('c-a')
    expect(state.insertAttempts).toHaveLength(0)
  })

  it('resolves two sibling-location holders through the org lookup deterministically', async () => {
    const { db, state } = makeConstrainedDb({
      contacts: [
        { id: 'h-upper', location_id: STILLORGAN, email: 'Pat@Example.com', created_at: '2026-01-05T00:00:00Z' },
        { id: 'h-lower', location_id: STILLORGAN, email: 'pat@example.com', created_at: '2026-01-01T00:00:00Z' },
      ],
      locations: LOCATIONS,
    })

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'PAT@example.com', name: 'Pat' })

    expect(id).toBe('h-lower') // exact-case match on the normalised input wins over age
    expect(state.unscopedContactLookups).toBe(0)
    expect(state.insertAttempts).toHaveLength(0)
  })

  it('a 23505 with two in-org holders adopts one instead of returning null', async () => {
    const { db, state } = makeConstrainedDb({ contacts: [], locations: LOCATIONS })
    const original = db.from
    let firstLook = true
    db.from = (table) => {
      const q = original(table)
      if (table === 'contacts' && firstLook) {
        const realThen = q.then
        q.then = (resolve, reject) => {
          firstLook = false
          state.contacts.push(
            { id: 'w-upper', location_id: STILLORGAN, email: 'Race@Example.com', created_at: '2026-01-02T00:00:00Z' },
            { id: 'w-lower', location_id: STILLORGAN, email: 'race@example.com', created_at: '2026-01-03T00:00:00Z' },
          )
          return realThen.call(q, resolve, reject)
        }
      }
      return q
    }

    const id = await findOrCreateRaceContact({ db, locationId: HATCH, email: 'race@example.com', name: 'Racer' })

    expect(id).toBe('w-lower')
  })
})

describe('pickEmailHolder (W0.6b)', () => {
  it('returns null for no rows', () => {
    expect(pickEmailHolder([], 'a@x.ie')).toBeNull()
    expect(pickEmailHolder(null, 'a@x.ie')).toBeNull()
  })
  it('prefers the row whose stored email equals the normalised input exactly', () => {
    const rows = [
      { id: 'z', email: 'A@X.ie', created_at: '2020-01-01T00:00:00Z' },
      { id: 'y', email: 'a@x.ie', created_at: '2026-01-01T00:00:00Z' },
    ]
    expect(pickEmailHolder(rows, 'a@x.ie')?.id).toBe('y')
  })
  it('otherwise the oldest created_at, then the lowest id', () => {
    const rows = [
      { id: 'b', email: 'A@X.ie', created_at: '2026-01-01T00:00:00Z' },
      { id: 'a', email: 'a@X.ie', created_at: '2026-01-01T00:00:00Z' },
      { id: 'c', email: 'A@x.ie', created_at: '2025-01-01T00:00:00Z' },
    ]
    expect(pickEmailHolder(rows, 'a@x.ie')?.id).toBe('c')
    expect(pickEmailHolder(rows.slice(0, 2), 'a@x.ie')?.id).toBe('a')
  })
})

// ORGCONTACTS.1 (plan Task 10) — a sibling-studio contact registering at this
// studio's event has joined this studio: a contact_studios lead row here
// (mig 764; src/lib/contact-studios.js). A contact AT this studio needs none
// (its primary row is the contacts trigger's).
describe('findOrCreateRaceContact — contact_studios lead row (ORGCONTACTS.1)', () => {
  function makeOrgDb({ atLocation = null, sibling = null } = {}) {
    const upserts = []
    const db = {
      from(table) {
        let scope = null   // 'here' (.eq location_id) | 'org' (.in location_id)
        let single = false
        let write = null
        const b = {
          select() { return b },
          eq(col) { if (col === 'location_id') scope = 'here'; return b },
          in(col) { if (col === 'location_id') scope = 'org'; return b },
          ilike() { return b }, limit() { return b }, gt() { return b }, order() { return b },
          maybeSingle() { single = true; return b },
          upsert(p, o) { write = { table, payload: p, onConflict: o?.onConflict }; upserts.push(write); return b },
          update() { write = { table, op: 'update' }; return b },
          insert() { return { select: () => ({ single: async () => ({ data: { id: 'new-id' }, error: null }) }) } },
          then(res, rej) {
            let out
            if (write) out = { data: write.payload ? [write.payload] : [], error: null }
            else if (table === 'locations') out = single ? { data: { organization_id: 'org-1' }, error: null } : { data: [{ id: 'loc-1' }, { id: 'loc-2' }], error: null }
            else if (table === 'contacts') { const row = scope === 'here' ? atLocation : scope === 'org' ? sibling : null; out = { data: row ? [row] : [], error: null } }
            else out = { data: [], error: null }
            return Promise.resolve(out).then(res, rej)
          },
        }
        return b
      },
    }
    return { db, upserts }
  }

  it("a sibling-studio contact gets a lead row at this studio (source lead_form)", async () => {
    const { db, upserts } = makeOrgDb({ sibling: { id: 'c-sib', email: 'sam@example.com', created_at: '2026-01-01' } })
    const id = await findOrCreateRaceContact({ db, ...base })
    expect(id).toBe('c-sib')
    const row = upserts.find((u) => u.table === 'contact_studios')
    expect(row.payload).toMatchObject({ contact_id: 'c-sib', location_id: 'loc-1', kind: 'lead', status: 'active', source: 'lead_form' })
    expect(row.onConflict).toBe('contact_id,location_id')
  })

  it('a contact at this studio gets no upsert (the contacts trigger made its row)', async () => {
    const { db, upserts } = makeOrgDb({ atLocation: { id: 'c-here', email: 'sam@example.com', created_at: '2026-01-01' } })
    expect(await findOrCreateRaceContact({ db, ...base })).toBe('c-here')
    expect(upserts).toEqual([])
  })
})

// EVENTFORM.1 — an event may not require a phone (race_events.phone_required,
// mig 920), so an entrant can arrive with none. The contact is found by email
// alone and made with a null phone: a missing phone never matches, collides
// with or duplicates anyone.
describe('findOrCreateRaceContact — no phone', () => {
  it('creates the contact with a null phone', async () => {
    for (const phone of [null, undefined, '']) {
      const { db, calls } = makeDb({ atLocation: null, anywhere: null, insertedId: 'fresh-id' })
      expect(await findOrCreateRaceContact({ db, ...base, phone, restrictToLocation: true })).toBe('fresh-id')
      expect(calls.inserted).toMatchObject({ email: 'sam@example.com', phone: null })
    }
  })
  it('the same email with no phone is the same contact, never a second one', async () => {
    const { db, calls } = makeDb({ atLocation: { id: 'here' } })
    expect(await findOrCreateRaceContact({ db, ...base, phone: null, restrictToLocation: true })).toBe('here')
    expect(calls.inserted).toBeNull()
  })
  it('never looks a person up by phone', async () => {
    const cols = []
    const { db } = makeDb({ atLocation: null, anywhere: null })
    const from = db.from.bind(db)
    db.from = (...a) => {
      const b = from(...a)
      for (const m of ['eq', 'in', 'ilike']) {
        const orig = b[m]
        b[m] = function (col, ...rest) { cols.push(col); return orig.call(this, col, ...rest) }
      }
      return b
    }
    await findOrCreateRaceContact({ db, ...base, phone: '0871234567', restrictToLocation: true })
    expect(cols.length).toBeGreaterThan(0)
    expect(cols.some((c) => /phone/.test(String(c)))).toBe(false)
  })
})
