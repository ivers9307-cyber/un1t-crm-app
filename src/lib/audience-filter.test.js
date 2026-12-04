import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { applyAudienceFilter, AUDIENCE_FIELDS, InvalidAudienceFilterError, resolveTagFilters, resolveEventFilters, resolveLocationListFilters, applyAudienceFilterAsync, mergeRegistrationContactIds, LIVE_REGISTRATION_STATUSES, validateAudienceFilter, isUnsetFilterRow, stripUnsetFilterRows, AUDIENCE_ID_URL_BUDGET, MAX_UUIDS_PER_URL, idPredicateUrlLength, resolveVirtualIdSets, applyIdSets, scopedAudienceSource, describeAudienceQueryError } from './audience-filter.js'

// A deterministic fake uuid (36 chars, so it costs what a real one costs on the URL).
const fakeUuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`

// Mock Supabase query builder — every method returns `this` and records the call.
function makeMockQuery() {
  const calls = []
  const handler = {
    get: (_, prop) => function (...args) {
      calls.push([prop, ...args])
      return new Proxy({}, handler)
    },
  }
  const root = new Proxy({}, handler)
  return { query: root, calls }
}

// CONSENTLOC-FLAKE.1 (class sweep) — FREEZE THE CLOCK for the whole file.
// The `days_since_gt` / `days_since_lt` operators compute their cutoff from
// `new Date()` INSIDE the builder (audience-filter.js:381/387/584/594) and embed
// it at MILLISECOND precision, so any test that runs the builder twice and
// compares the two call logs disagrees by exactly 1ms whenever the two runs
// straddle a millisecond boundary. Measured here: 11/20,000 (0.055%) on the AND
// branch and 19/20,000 (0.095%) on the OR branch. The failure prints as two
// near-identical truncated arrays, which is what made the sibling
// marketing-consent flake so hard to read when it shipped a red build to main.
//
// Today's two-execution comparison in this file ("contains / not_contains are
// aliases", below) uses `tags`, so it is not affected yet — this freeze is the
// guard that keeps it that way when someone adds a date operator to a fixture.
// Existing days_since tests assert by regex SHAPE, never by exact timestamp, so
// they are unaffected either way; a fixed clock only makes them reproducible.
const FROZEN_NOW = new Date('2026-08-19T10:00:00.000Z')
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: FROZEN_NOW }) })
afterEach(() => { vi.useRealTimers() })

// ORGCONTACTS.4 — every expectation on the stage field names studio_stage_slug:
// the field keeps its name in filters; the query lands on the stage at the
// audience studio (AUDIENCE_FIELDS.pipeline_stage_slug.column).
describe('applyAudienceFilter', () => {
  let q

  beforeEach(() => {
    q = makeMockQuery()
  })

  it('returns the query unchanged for an empty filter', () => {
    const result = applyAudienceFilter(q.query, null)
    expect(result).toBe(q.query)
    expect(q.calls).toHaveLength(0)
  })

  it('returns the query unchanged when filters array is empty', () => {
    applyAudienceFilter(q.query, { filters: [] })
    expect(q.calls).toHaveLength(0)
  })

  it('applies a select-field eq filter', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' }] })
    expect(q.calls).toEqual([['eq', 'studio_stage_slug', 'active_member']])
  })

  // PILLAR2 — explicit recipients via { field:'id', op:'in', value:[…] }
  it('applies an id-in filter as .in(id, array) for explicit recipients', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'id', op: 'in', value: ['a', 'b', 'c'] }] })
    expect(q.calls).toEqual([['in', 'id', ['a', 'b', 'c']]])
  })

  it('forces an unsatisfiable predicate for an empty id-in array', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'id', op: 'in', value: [] }] })
    expect(q.calls).toEqual([['eq', 'id', '00000000-0000-0000-0000-000000000000']])
  })

  it('throws when an id-in value is not an array', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'id', op: 'in', value: 'x' }] }))
      .toThrow(InvalidAudienceFilterError)
  })

  it('rejects a non-in operator on id (only "in" is whitelisted)', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'id', op: 'eq', value: 'x' }] }))
      .toThrow(InvalidAudienceFilterError)
  })

  it('applies a contains filter as ilike with %wrapping%', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'email', op: 'contains', value: 'gmail' }] })
    expect(q.calls).toEqual([['ilike', 'email', '%gmail%']])
  })

  it('coerces numeric values for gt operator', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_opened', op: 'gt', value: '5' }] })
    expect(q.calls).toEqual([['gt', 'total_emails_opened', 5]])
  })

  it('rejects an unknown field', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'password', op: 'eq', value: 'x' }] }))
      .toThrow(InvalidAudienceFilterError)
  })

  it('rejects a dotted-path field (PostgREST traversal)', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'profiles.role', op: 'eq', value: 'owner' }] }))
      .toThrow(/Unknown audience field/)
  })

  it('rejects an op not on the field allowlist', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'pipeline_stage_slug', op: 'contains', value: 'mem' }] }))
      .toThrow(/not allowed on field/)
  })

  it('rejects non-numeric value on a numeric op', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_opened', op: 'gt', value: 'abc' }] }))
      .toThrow(/requires a numeric value/)
  })

  // COMMSFIX.B.2 — Number('') / Number(null) / Number(true) are 0 / 0 / 1,
  // so a blank builder row silently became "= 0" (a large real cohort) and
  // "more than [blank] days ago" meant "ever". Blank/absent/boolean values
  // on numeric ops must error, not coerce.
  it('rejects an empty-string value on a numeric op instead of coercing to 0', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_sent', op: 'eq', value: '' }] }))
      .toThrow(InvalidAudienceFilterError)
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_sent', op: 'eq', value: '' }] }))
      .toThrow(/requires a numeric value/)
  })

  it('rejects a null value on a numeric op', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_sent', op: 'gte', value: null }] }))
      .toThrow(/requires a numeric value/)
  })

  it('rejects an undefined value on a numeric op', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_sent', op: 'lt' }] }))
      .toThrow(/requires a numeric value/)
  })

  it('rejects a boolean value on a numeric op (Number(true) is 1)', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'total_emails_sent', op: 'eq', value: true }] }))
      .toThrow(/requires a numeric value/)
  })

  it('rejects a blank day-count on days_since ops instead of meaning "0 days ago"', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'last_attended_at', op: 'days_since_gt', value: '' }] }))
      .toThrow(/requires a numeric value/)
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'last_attended_at', op: 'days_since_lt', value: null }] }))
      .toThrow(/requires a numeric value/)
  })

  it('rejects when filters is not an array', () => {
    expect(() => applyAudienceFilter(q.query, { filters: 'oops' })).toThrow(/must be an array/)
  })

  it('rejects when a filter row is null', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [null] })).toThrow(/Each filter must be an object/)
  })

  // FILTER-P1.2 — "more than N days ago" compiles to a NULL-INCLUSIVE .or()
  // (see the days_since asymmetry block below for the full reasoning).
  it('handles days_since_gt by computing a cutoff and applying a NULL-inclusive or()', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'last_emailed_at', op: 'days_since_gt', value: '30' }] })
    expect(q.calls).toHaveLength(1)
    expect(q.calls[0][0]).toBe('or')
    expect(q.calls[0][1]).toMatch(/^last_emailed_at\.lt\.\d{4}-\d{2}-\d{2}T.*,last_emailed_at\.is\.null$/)
  })

  it('handles is_null and is_not_null', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_member_id', op: 'is_null' }] })
    expect(q.calls).toEqual([['is', 'glofox_member_id', null]])
  })

  // GYMPASS.1 — the Gympass audience segment: gympass_member_id not_null.
  it('builds the Gympass segment (gympass_member_id not_null)', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'gympass_member_id', op: 'not_null' }] })
    expect(q.calls).toEqual([['not', 'gympass_member_id', 'is', null]])
    expect(AUDIENCE_FIELDS.gympass_member_id).toBeDefined()
  })

  // GLOFOX2.1.8 — glofox_membership_status is the synced Glofox-side
  // Client Status. Operator filters on this to build sequences
  // targeting Credit Members, ClassPass users, ex-members etc.
  it('applies glofox_membership_status eq for the credit_member audience', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_status', op: 'eq', value: 'credit_member' }],
    })
    expect(q.calls).toEqual([['eq', 'glofox_membership_status', 'credit_member']])
  })

  it('applies glofox_membership_status eq for the classpass_payg audience', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_status', op: 'eq', value: 'classpass_payg' }],
    })
    expect(q.calls).toEqual([['eq', 'glofox_membership_status', 'classpass_payg']])
  })

  it('applies glofox_membership_status is_null to find unsynced contacts', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_status', op: 'is_null' }],
    })
    expect(q.calls).toEqual([['is', 'glofox_membership_status', null]])
  })

  // CHURN-PREP.2 — glofox_membership_plan is the synced plan name.
  it('applies glofox_membership_plan eq to target a specific plan', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_plan', op: 'eq', value: '10 Class Pack' }],
    })
    expect(q.calls).toEqual([['eq', 'glofox_membership_plan', '10 Class Pack']])
  })

  it('applies glofox_membership_plan is_null for "no membership plan applied"', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_plan', op: 'is_null' }],
    })
    expect(q.calls).toEqual([['is', 'glofox_membership_plan', null]])
  })

  it('applies glofox_membership_plan not_null for "has any membership plan"', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_plan', op: 'not_null' }],
    })
    expect(q.calls).toEqual([['not', 'glofox_membership_plan', 'is', null]])
  })

  // GLOFOX-PROFILE (mig 196) — wider member-profile campaign filters.
  it('coerces a boolean string to a real boolean — glofox_roaming_enabled eq', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_roaming_enabled', op: 'eq', value: 'true' }] })
    expect(q.calls).toEqual([['eq', 'glofox_roaming_enabled', true]])
  })

  it('coerces "false" to a real boolean — glofox_account_active eq', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_account_active', op: 'eq', value: 'false' }] })
    expect(q.calls).toEqual([['eq', 'glofox_account_active', false]])
  })

  it('rejects a non-boolean value on a boolean field', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'glofox_roaming_enabled', op: 'eq', value: 'maybe' }] }))
      .toThrow(/requires a boolean value/)
  })

  it('applies glofox_membership_type eq for class-pack targeting', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_membership_type', op: 'eq', value: 'num_classes' }] })
    expect(q.calls).toEqual([['eq', 'glofox_membership_type', 'num_classes']])
  })

  it('applies glofox_membership_state eq for an overdue (locked) segment', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_membership_state', op: 'eq', value: 'locked' }] })
    expect(q.calls).toEqual([['eq', 'glofox_membership_state', 'locked']])
  })

  it('coerces glofox_membership_price_cents gt to a number', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_membership_price_cents', op: 'gt', value: '10000' }] })
    expect(q.calls).toEqual([['gt', 'glofox_membership_price_cents', 10000]])
  })

  // A date field with a comparison op carries an ISO date STRING — it
  // must pass through untouched, NOT be Number()-coerced. This is the
  // regression that previously rejected all date before/after filters.
  it('passes an ISO date string through for glofox_membership_expiry lt', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_membership_expiry', op: 'lt', value: '2026-07-01' }] })
    expect(q.calls).toEqual([['lt', 'glofox_membership_expiry', '2026-07-01']])
  })

  it('passes an ISO date string through for created_at gt (date before/after regression)', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'gt', value: '2026-01-01' }] })
    expect(q.calls).toEqual([['gt', 'created_at', '2026-01-01']])
  })

  it('still coerces the day-count for a date field days_since op', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'glofox_membership_expiry', op: 'days_since_gt', value: '14' }] })
    expect(q.calls).toHaveLength(1)
    // FILTER-P1.2 — days_since_gt is NULL-inclusive, so the coerced cutoff
    // now rides inside an or() rather than a bare .lt().
    expect(q.calls[0][0]).toBe('or')
    expect(q.calls[0][1]).toMatch(/^glofox_membership_expiry\.lt\.\d{4}-\d{2}-\d{2}T/)
  })

  it('applies emergency_contact is_null to find members missing one', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'emergency_contact', op: 'is_null' }] })
    expect(q.calls).toEqual([['is', 'emergency_contact', null]])
  })
})

describe('applyAudienceFilter — OR logic (COMMS-AUDIT batch 6)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  it('AND remains the default — chains predicates, no .or()', () => {
    applyAudienceFilter(q.query, {
      logic: 'and',
      filters: [
        { field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' },
        { field: 'email_status', op: 'eq', value: 'active' },
      ],
    })
    expect(q.calls).toEqual([
      ['eq', 'studio_stage_slug', 'active_member'],
      ['eq', 'email_status', 'active'],
    ])
  })

  it('OR combines scalar predicates into a single .or() string', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' },
        { field: 'email_status', op: 'eq', value: 'active' },
      ],
    })
    expect(q.calls).toEqual([
      ['or', 'studio_stage_slug.eq.active_member,email_status.eq.active'],
    ])
  })

  it('OR renders contains as ilike with % wildcards', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'name', op: 'contains', value: 'jo' },
        { field: 'email', op: 'contains', value: 'gmail' },
      ],
    })
    expect(q.calls).toEqual([
      ['or', 'name.ilike.%jo%,email.ilike.%gmail%'],
    ])
  })

  it('OR quotes a value containing reserved chars (comma)', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [{ field: 'name', op: 'eq', value: 'Smith, Jr' }],
    })
    expect(q.calls).toEqual([['or', 'name.eq."Smith, Jr"']])
  })

  it('OR with a number range builds gt/lt conditions', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'total_bookings_30d', op: 'gte', value: 5 },
        { field: 'total_noshow_30d', op: 'gt', value: 2 },
      ],
    })
    expect(q.calls).toEqual([
      // STUDIOATTEND.1 — no-shows land on the studio column (mig 884); bookings stay on the contact's.
      ['or', 'total_bookings_30d.gte.5,studio_noshow_30d.gt.2'],
    ])
  })

  it('throws on OR combined with a tag virtual filter (rather than silently dropping it)', () => {
    expect(() => applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' },
        { field: 'tag', op: 'eq', value: 'vip' },
      ],
    })).toThrow(InvalidAudienceFilterError)
  })

  it('throws on OR combined with an event virtual filter', () => {
    expect(() => applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'email_status', op: 'eq', value: 'active' },
        { field: 'event_registration', op: 'eq', value: 'evt-1' },
      ],
    })).toThrow(InvalidAudienceFilterError)
  })
})

// COMMSFIX.B.1 — negative operators are NULL-inclusive. PostgREST neq /
// not.ilike / not.cs compile to SQL predicates that exclude NULL rows, so
// "membership type is not time" silently dropped every contact whose type
// was unsynced (229 live contacts; the 8-Aug sale-email incident class).
// Operator intent for "is not X" is "everyone except X", so each negative
// compiles to an OR group with `field.is.null`. Chained .or() calls AND
// together in PostgREST, so the AND branch emits one .or(neq,is.null) per
// negative filter; the OR branch nests each negative as an or(...) disjunct.
describe('applyAudienceFilter — NULL-inclusive negative operators (COMMSFIX.B.1)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  it('neq is NULL-inclusive: compiles to an or(neq, is.null) group', () => {
    applyAudienceFilter(q.query, {
      logic: 'and',
      filters: [{ field: 'glofox_membership_type', op: 'neq', value: 'time' }],
    })
    expect(q.calls).toEqual([
      ['or', 'glofox_membership_type.neq.time,glofox_membership_type.is.null'],
    ])
  })

  it('not_contains is NULL-inclusive', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'label', op: 'not_contains', value: 'x' }],
    })
    expect(q.calls).toEqual([
      ['or', 'label.not.ilike.%x%,label.is.null'],
    ])
  })

  it('numeric neq is NULL-inclusive and still coerces the value', () => {
    applyAudienceFilter(q.query, {
      filters: [{ field: 'glofox_membership_price_cents', op: 'neq', value: '10000' }],
    })
    expect(q.calls).toEqual([
      ['or', 'glofox_membership_price_cents.neq.10000,glofox_membership_price_cents.is.null'],
    ])
  })

  it('two negatives under AND emit one .or() group each (chained .or() calls AND)', () => {
    applyAudienceFilter(q.query, {
      logic: 'and',
      filters: [
        { field: 'glofox_membership_type', op: 'neq', value: 'time' },
        { field: 'glofox_membership_status', op: 'neq', value: 'member' },
      ],
    })
    expect(q.calls).toEqual([
      ['or', 'glofox_membership_type.neq.time,glofox_membership_type.is.null'],
      ['or', 'glofox_membership_status.neq.member,glofox_membership_status.is.null'],
    ])
  })

  it('tags neq / not_contains are NULL-inclusive (array branch)', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'neq', value: 'PTC' }] })
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'not_contains', value: 'PTC' }] })
    expect(q.calls).toEqual([
      ['or', 'tags.not.cs."{\\"PTC\\"}",tags.is.null'],
      ['or', 'tags.not.cs."{\\"PTC\\"}",tags.is.null'],
    ])
  })

  it('OR logic nests NULL-inclusive negatives as or() groups', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'glofox_membership_type', op: 'neq', value: 'time' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    })
    expect(q.calls).toEqual([
      ['or', 'or(glofox_membership_type.neq.time,glofox_membership_type.is.null),studio_stage_slug.eq.member'],
    ])
  })

  it('OR logic nests a NULL-inclusive not_contains disjunct', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'label', op: 'not_contains', value: 'x' },
        { field: 'email_status', op: 'eq', value: 'active' },
      ],
    })
    expect(q.calls).toEqual([
      ['or', 'or(label.not.ilike.%x%,label.is.null),email_status.eq.active'],
    ])
  })
})

// TAGFIX — contacts.tags is text[]; the scalar eq/ilike path was a
// PostgREST 400 ("Couldn't compute recipient count") for every
// Free-text tag filter. Array fields route through cs instead.
describe('applyAudienceFilter — array field (contacts.tags)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  it('eq on tags uses .contains (cs), not scalar .eq', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'eq', value: 'PTC' }] })
    expect(q.calls).toEqual([['contains', 'tags', ['PTC']]])
  })

  it('contains on tags means element membership — same cs as eq', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'contains', value: 'PTC' }] })
    expect(q.calls).toEqual([['contains', 'tags', ['PTC']]])
  })

  // COMMSFIX.B.1 — negated tag membership is now NULL-inclusive: it
  // compiles to .or(not.cs, is.null) instead of the bare .not(cs) that
  // silently dropped contacts with a NULL tags column.
  it('neq on tags negates cs NULL-inclusively via .or()', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'neq', value: 'PTC' }] })
    expect(q.calls).toEqual([['or', 'tags.not.cs."{\\"PTC\\"}",tags.is.null']])
  })

  it('not_contains mirrors neq', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'not_contains', value: 'PTC' }] })
    expect(q.calls).toEqual([['or', 'tags.not.cs."{\\"PTC\\"}",tags.is.null']])
  })

  it('escapes quotes and backslashes in the negated array literal', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'neq', value: 'a"b\\c' }] })
    // Array literal {"a\"b\\c"} then or-string quoting doubles the escapes —
    // same two-layer quoting the OR-branch test below has always locked in.
    const lit = '{"a\\"b\\\\c"}'
    const quoted = `"${lit.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    expect(q.calls).toEqual([['or', `tags.not.cs.${quoted},tags.is.null`]])
  })

  // FILTER-P1.3 — the old `.is(tags, null)` / `.not(tags,'is',null)` pair was
  // silently useless: contacts.tags is TEXT[] DEFAULT '{}' (mig 005), so
  // essentially no row is NULL. "is empty" matched nobody and "is not empty"
  // matched everybody. Emptiness is now a real containment test.
  it('is_null on tags tests real emptiness (contained-by {}), NULL-inclusively', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'is_null', value: null }] })
    expect(q.calls).toEqual([['or', 'tags.cd.{},tags.is.null']])
  })

  it('not_null on tags tests real NON-emptiness (not contained-by {})', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'not_null', value: null }] })
    applyAudienceFilter(q.query, { filters: [{ field: 'tags', op: 'is_not_null', value: null }] })
    expect(q.calls).toEqual([
      ['not', 'tags', 'cd', '{}'],
      ['not', 'tags', 'cd', '{}'],
    ])
  })

  it('OR renders the tags emptiness ops the same way', () => {
    applyAudienceFilter(q.query, { logic: 'or', filters: [{ field: 'tags', op: 'is_null' }] })
    applyAudienceFilter(q.query, { logic: 'or', filters: [{ field: 'tags', op: 'not_null' }] })
    expect(q.calls).toEqual([
      ['or', 'or(tags.cd.{},tags.is.null)'],
      ['or', 'tags.not.cd.{}'],
    ])
  })

  // The scalar text fields must keep the plain NULL check — only the array
  // field has the '{}' default that made is_null meaningless.
  it('leaves is_null / not_null on a scalar text field alone', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'label', op: 'is_null' }] })
    applyAudienceFilter(q.query, { filters: [{ field: 'label', op: 'not_null' }] })
    expect(q.calls).toEqual([
      ['is', 'label', null],
      ['not', 'label', 'is', null],
    ])
  })

  it('OR renders tags eq as a quoted cs condition', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'tags', op: 'eq', value: 'PTC' },
        { field: 'email_status', op: 'eq', value: 'active' },
      ],
    })
    expect(q.calls).toEqual([
      ['or', 'tags.cs."{\\"PTC\\"}",email_status.eq.active'],
    ])
  })

  it('OR renders tags neq as a nested NULL-inclusive or() group', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [{ field: 'tags', op: 'neq', value: 'PTC' }],
    })
    expect(q.calls).toEqual([['or', 'or(tags.not.cs."{\\"PTC\\"}",tags.is.null)']])
  })

  // FILTER-P1.3 — eq and contains are the SAME operation (exact element
  // membership). The builder no longer offers both, but the server keeps
  // accepting contains / not_contains so filters saved under the old labels
  // still resolve identically instead of 400ing.
  it('keeps contains / not_contains as server-side aliases of eq / neq', () => {
    const a = makeMockQuery(); const b = makeMockQuery()
    applyAudienceFilter(a.query, { filters: [{ field: 'tags', op: 'eq', value: 'PTC' }] })
    applyAudienceFilter(b.query, { filters: [{ field: 'tags', op: 'contains', value: 'PTC' }] })
    expect(b.calls).toEqual(a.calls)
  })

  // CONSENTLOC-FLAKE.1 (class sweep) — the hazard the file-scope clock freeze
  // exists for, pinned where the builder lives rather than left as a comment.
  // Both branches of days_since compile a wall-clock cutoff, so two builds are
  // call-for-call identical ONLY under a fixed clock. With real timers this
  // same comparison diverges ~0.1% of the time (and ~1.2-1.5% in the
  // whatsapp-reachability-send-parity path, where more work separates the two
  // builds). If this test ever goes flaky, the freeze above was removed.
  it('compiles a byte-identical days_since predicate across two builds (clock is frozen)', () => {
    for (const op of ['days_since_gt', 'days_since_lt']) {
      const a = makeMockQuery(); const b = makeMockQuery()
      const filter = { filters: [{ field: 'last_attended_at', op, value: 30 }] }
      applyAudienceFilter(a.query, filter)
      applyAudienceFilter(b.query, filter)
      expect(a.calls, `${op} must not embed a moving clock`).toEqual(b.calls)
      // ...and it really is the timestamp-bearing predicate being compared,
      // not an empty call log that would deep-equal trivially.
      expect(JSON.stringify(a.calls)).toContain(FROZEN_NOW.toISOString().slice(0, 4))
    }
  })
})

describe('AUDIENCE_FIELDS allowlist', () => {
  it('is frozen so it cannot be mutated at runtime', () => {
    expect(Object.isFrozen(AUDIENCE_FIELDS)).toBe(true)
  })

  it('every field has a type and ops array', () => {
    for (const [name, cfg] of Object.entries(AUDIENCE_FIELDS)) {
      expect(cfg.type, `${name} missing type`).toBeTypeOf('string')
      expect(cfg.ops, `${name} missing ops`).toBeInstanceOf(Array)
      expect(cfg.ops.length, `${name} has empty ops`).toBeGreaterThan(0)
    }
  })

  it('does not expose obviously sensitive fields', () => {
    expect(AUDIENCE_FIELDS).not.toHaveProperty('password')
    expect(AUDIENCE_FIELDS).not.toHaveProperty('password_hash')
    expect(AUDIENCE_FIELDS).not.toHaveProperty('annual_salary')
    expect(AUDIENCE_FIELDS).not.toHaveProperty('hourly_rate')
  })

  it('exposes the tag field with eq/neq operators (Phase 3)', () => {
    expect(AUDIENCE_FIELDS).toHaveProperty('tag')
    expect(AUDIENCE_FIELDS.tag.type).toBe('tag')
    expect(AUDIENCE_FIELDS.tag.ops).toEqual(['eq', 'neq'])
  })

  it('exposes the event_registration field with eq/neq operators', () => {
    expect(AUDIENCE_FIELDS).toHaveProperty('event_registration')
    expect(AUDIENCE_FIELDS.event_registration.type).toBe('event')
    expect(AUDIENCE_FIELDS.event_registration.ops).toEqual(['eq', 'neq'])
  })

  // GAPS-P1.3 — engagement RECENCY (mig 511). The two columns the inactivity
  // cron and both win-back templates were already driving; registering them
  // here is what makes "opened in the last 30 days" buildable as an audience
  // at all. They must carry the same op set as every other date field —
  // days_since_gt / days_since_lt in particular, which is how a recency
  // segment is actually expressed.
  it.each(['last_email_open_at', 'last_email_click_at'])('exposes %s as a date field with the standard date ops', (field) => {
    expect(AUDIENCE_FIELDS).toHaveProperty(field)
    expect(AUDIENCE_FIELDS[field].type).toBe('date')
    expect(AUDIENCE_FIELDS[field].ops).toEqual(AUDIENCE_FIELDS.last_emailed_at.ops)
    expect(AUDIENCE_FIELDS[field].ops).toEqual(
      expect.arrayContaining(['days_since_gt', 'days_since_lt', 'is_null', 'is_not_null'])
    )
  })
})

// ─── tag virtual field — applyAudienceFilter skip behaviour ──────

describe('applyAudienceFilter — tag is a virtual field', () => {
  it('skips tag clauses (resolveTagFilters does the work)', () => {
    const q = makeMockQuery()
    applyAudienceFilter(q.query, {
      filters: [
        { field: 'tag', op: 'eq', value: 'race_completed' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' },
      ],
    })
    // Tag clause did NOT call query.eq — only the pipeline_stage_slug one did.
    expect(q.calls).toEqual([['eq', 'studio_stage_slug', 'active_member']])
  })

  it('still validates the operator allowlist for tag', () => {
    const q = makeMockQuery()
    expect(() => applyAudienceFilter(q.query, {
      filters: [{ field: 'tag', op: 'contains', value: 'race' }],
    })).toThrow(/not allowed on field "tag"/)
  })
})

// ─── event_registration virtual field — applyAudienceFilter skip ─

describe('applyAudienceFilter — event_registration is a virtual field', () => {
  it('skips event_registration clauses (resolveEventFilters does the work)', () => {
    const q = makeMockQuery()
    applyAudienceFilter(q.query, {
      filters: [
        { field: 'event_registration', op: 'eq', value: 'evt-1' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' },
      ],
    })
    expect(q.calls).toEqual([['eq', 'studio_stage_slug', 'active_member']])
  })

  it('still validates the operator allowlist for event_registration', () => {
    const q = makeMockQuery()
    expect(() => applyAudienceFilter(q.query, {
      filters: [{ field: 'event_registration', op: 'contains', value: 'evt' }],
    })).toThrow(/not allowed on field "event_registration"/)
  })
})

// ─── resolveTagFilters — async tag → contact_id translation ──────

describe('resolveTagFilters — fast checks (no DB)', () => {
  // The full DB-backed behaviour (intersection, NOT IN, sentinel)
  // is exercised against real Supabase in production via the
  // /api/contacts/search + /api/segments routes. Mocking the
  // PromiseLike chain robustly inside vitest proved fragile; we
  // keep the behavioural tests at the integration layer and assert
  // only the synchronous edges here.

  it('is exported as an async function', () => {
    expect(typeof resolveTagFilters).toBe('function')
    // async functions return promises when invoked.
    const p = resolveTagFilters({ db: {}, query: {}, filter: null, locationId: null })
    expect(p).toBeInstanceOf(Promise)
  })

  it('returns { query } unchanged when filter is null', async () => {
    // Return shape is wrapped to defeat the thenable auto-unwrap —
    // see resolveTagFilters JSDoc.
    const dummyQuery = { id: 'unchanged' }
    const result = await resolveTagFilters({
      db: { from: () => { throw new Error('should not be called') } },
      query: dummyQuery,
      filter: null,
      locationId: null,
    })
    expect(result.query).toBe(dummyQuery)
  })

  it('returns { query } unchanged when no tag filters present', async () => {
    const dummyQuery = { id: 'unchanged' }
    const result = await resolveTagFilters({
      db: { from: () => { throw new Error('should not be called') } },
      query: dummyQuery,
      filter: { filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' }] },
      locationId: null,
    })
    expect(result.query).toBe(dummyQuery)
  })

  it('rejects empty / whitespace tag values without hitting the DB', async () => {
    let dbCalled = false
    const db = { from: () => { dbCalled = true; return null } }
    await expect(resolveTagFilters({
      db,
      query: {},
      filter: { filters: [{ field: 'tag', op: 'eq', value: '   ' }] },
      locationId: 'loc-1',
    })).rejects.toThrow(/non-empty string/)
    expect(dbCalled).toBe(false)
  })
})

// ─── event_registration virtual field ───────────────────────────

describe('LIVE_REGISTRATION_STATUSES', () => {
  it('is exactly pending_payment + confirmed (excludes cancelled + no_show)', () => {
    expect(LIVE_REGISTRATION_STATUSES).toEqual(['pending_payment', 'confirmed'])
  })
})

describe('mergeRegistrationContactIds', () => {
  it('unions registrants with teammates, dropping nulls and dupes', () => {
    const regs = [
      { contact_id: 'a', team_id: 't1' },
      { contact_id: null, team_id: 't2' },
      { contact_id: 'b', team_id: 't3' },
    ]
    const members = [{ contact_id: 'b' }, { contact_id: 'c' }, { contact_id: null }]
    const out = mergeRegistrationContactIds(regs, members)
    expect(new Set(out)).toEqual(new Set(['a', 'b', 'c']))
    expect(out).toHaveLength(3)
  })

  it('handles empty / null inputs', () => {
    expect(mergeRegistrationContactIds(null, null)).toEqual([])
    expect(mergeRegistrationContactIds([], [])).toEqual([])
  })
})

describe('resolveLocationListFilters — LISTFILTER.1', () => {
  // Explicit thenable chain (NOT a Proxy) for the same reason the event mock
  // above is one: the PromiseLike auto-unwrap makes Supabase-builder mocking
  // fragile. selectAll ends every chain in .order().range().
  function listDb(rowsByLocation, { onCall } = {}) {
    return {
      from(table) {
        if (table !== 'contact_location_preferences') throw new Error(`unexpected table ${table}`)
        let locId = null
        const chain = {
          select: () => chain,
          eq: (col, val) => { if (col === 'location_id') locId = val; return chain },
          order: () => chain,
          range: () => chain,
          then: (resolve) => {
            onCall?.(locId)
            return Promise.resolve({ data: rowsByLocation[locId] || [], error: null }).then(resolve)
          },
        }
        return chain
      },
    }
  }
  function captureQuery() {
    const calls = []
    const query = {
      in: (...a) => { calls.push(['in', ...a]); return query },
      eq: (...a) => { calls.push(['eq', ...a]); return query },
      not: (...a) => { calls.push(['not', ...a]); return query },
    }
    return { query, calls }
  }

  it('eq → query.in(id, everyone holding a preferences row at that studio)', async () => {
    const { query, calls } = captureQuery()
    const db = listDb({ hatch: [{ contact_id: 'a' }, { contact_id: 'b' }] })
    await resolveLocationListFilters({ db, query, filter: { filters: [{ field: 'location_list', op: 'eq', value: 'hatch' }] } })
    const inCall = calls.find(c => c[0] === 'in' && c[1] === 'id')
    expect(new Set(inCall[2])).toEqual(new Set(['a', 'b']))
  })

  it('dedupes contact_ids (a contact can hold more than one row)', async () => {
    const { query, calls } = captureQuery()
    const db = listDb({ hatch: [{ contact_id: 'a' }, { contact_id: 'a' }, { contact_id: 'b' }] })
    await resolveLocationListFilters({ db, query, filter: { filters: [{ field: 'location_list', op: 'eq', value: 'hatch' }] } })
    expect(calls.find(c => c[0] === 'in')[2].sort()).toEqual(['a', 'b'])
  })

  it('eq with nobody on the list → unsatisfiable sentinel, not "everyone"', async () => {
    const { query, calls } = captureQuery()
    const db = listDb({ hatch: [] })
    await resolveLocationListFilters({ db, query, filter: { filters: [{ field: 'location_list', op: 'eq', value: 'hatch' }] } })
    expect(calls).toEqual([['eq', 'id', '00000000-0000-0000-0000-000000000000']])
  })

  it('two eq clauses INTERSECT (on both lists), never union', async () => {
    const { query, calls } = captureQuery()
    const db = listDb({
      hatch: [{ contact_id: 'a' }, { contact_id: 'b' }],
      stillorgan: [{ contact_id: 'b' }, { contact_id: 'c' }],
    })
    await resolveLocationListFilters({ db, query, filter: { filters: [
      { field: 'location_list', op: 'eq', value: 'hatch' },
      { field: 'location_list', op: 'eq', value: 'stillorgan' },
    ] } })
    expect(calls.find(c => c[0] === 'in')[2]).toEqual(['b'])
  })

  it('neq → NOT IN', async () => {
    const { query, calls } = captureQuery()
    const db = listDb({ hatch: [{ contact_id: 'a' }] })
    await resolveLocationListFilters({ db, query, filter: { filters: [{ field: 'location_list', op: 'neq', value: 'hatch' }] } })
    expect(calls.find(c => c[0] === 'not')).toEqual(['not', 'id', 'in', '(a)'])
  })

  it('refuses an exclusion too large to ride in the GET URL', async () => {
    const many = Array.from({ length: 2001 }, (_, i) => ({ contact_id: `c${i}` }))
    const { query } = captureQuery()
    const db = listDb({ big: many })
    await expect(resolveLocationListFilters({
      db, query, filter: { filters: [{ field: 'location_list', op: 'neq', value: 'big' }] },
    })).rejects.toThrow(/too many contacts/)
  })

  it('refuses an INCLUSION too large to ride in the GET URL', async () => {
    // The likely way to blow the URI limit on this field: a whole studio's
    // roll-call. Stillorgan holds 7,444 preference rows in production.
    const many = Array.from({ length: 2001 }, (_, i) => ({ contact_id: `c${i}` }))
    const { query } = captureQuery()
    const db = listDb({ big: many })
    await expect(resolveLocationListFilters({
      db, query, filter: { filters: [{ field: 'location_list', op: 'eq', value: 'big' }] },
    })).rejects.toThrow(/too many contacts/)
  })

  it('allows an inclusion that fits the URL budget, and refuses one uuid more', async () => {
    // AUDIENCEIDS.1 — the bound is URL characters, not a row count.
    const fits = Array.from({ length: MAX_UUIDS_PER_URL }, (_, i) => ({ contact_id: fakeUuid(i) }))
    const { query, calls } = captureQuery()
    await resolveLocationListFilters({ db: listDb({ ok: fits }), query, filter: { filters: [{ field: 'location_list', op: 'eq', value: 'ok' }] } })
    expect(calls.find(c => c[0] === 'in')[2]).toHaveLength(MAX_UUIDS_PER_URL)

    const oneMore = [...fits, { contact_id: fakeUuid(MAX_UUIDS_PER_URL) }]
    await expect(resolveLocationListFilters({
      db: listDb({ big: oneMore }), query: captureQuery().query,
      filter: { filters: [{ field: 'location_list', op: 'eq', value: 'big' }] },
    })).rejects.toThrow(/too many contacts .* URL characters against a 8000-character budget/)
  })

  it('rejects an empty / whitespace location id without hitting the DB', async () => {
    let dbCalled = false
    const db = { from: () => { dbCalled = true; return null } }
    await expect(resolveLocationListFilters({
      db, query: {}, filter: { filters: [{ field: 'location_list', op: 'eq', value: '  ' }] },
    })).rejects.toThrow(/non-empty/)
    expect(dbCalled).toBe(false)
  })

  it('returns { query } untouched for a null filter or one with no list rows', async () => {
    const dummy = { id: 'unchanged' }
    const db = { from: () => { throw new Error('should not be called') } }
    expect((await resolveLocationListFilters({ db, query: dummy, filter: null })).query).toBe(dummy)
    expect((await resolveLocationListFilters({
      db, query: dummy, filter: { filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'member' }] },
    })).query).toBe(dummy)
  })

  it('filters on ROW PRESENCE, not on email_marketing', async () => {
    // The predicate is membership, not mailability: the send path gates
    // consent itself. Selecting on email_marketing here would silently answer
    // a different question than the operator asked.
    const seen = []
    const { query, calls } = captureQuery()
    const db = {
      from() {
        const chain = {
          select: (cols) => { seen.push(cols); return chain },
          eq: () => chain, order: () => chain, range: () => chain,
          then: (r) => Promise.resolve({ data: [{ contact_id: 'a' }], error: null }).then(r),
        }
        return chain
      },
    }
    await resolveLocationListFilters({ db, query, filter: { filters: [{ field: 'location_list', op: 'eq', value: 'hatch' }] } })
    expect(seen.every(c => !String(c).includes('email_marketing'))).toBe(true)
    expect(calls.find(c => c[0] === 'in')[2]).toEqual(['a'])
  })
})

describe('location_list — field wiring', () => {
  it('is a known audience field with exactly eq / neq', () => {
    expect(AUDIENCE_FIELDS.location_list).toEqual({ type: 'location_list', ops: ['eq', 'neq'] })
  })

  it('the scalar builder SKIPS it — the resolver owns it', () => {
    const q = makeMockQuery()
    applyAudienceFilter(q.query, { filters: [{ field: 'location_list', op: 'eq', value: 'hatch' }] })
    // No `eq('location_list', …)` may reach the query: that column does not exist.
    expect(q.calls.some(c => c[1] === 'location_list')).toBe(false)
  })

  it('refuses OR logic rather than silently widening the audience', () => {
    const q = makeMockQuery()
    expect(() => applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'location_list', op: 'eq', value: 'hatch' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    })).toThrow(InvalidAudienceFilterError)
  })

  it('validateAudienceFilter rejects a saved row with no studio picked', () => {
    expect(() => validateAudienceFilter({ filters: [{ field: 'location_list', op: 'eq', value: '' }] }))
      .toThrow(/non-empty/)
    expect(() => validateAudienceFilter({ filters: [{ field: 'location_list', op: 'eq', value: 'hatch' }] }))
      .not.toThrow()
  })
})

describe('resolveEventFilters — sync edges (no DB)', () => {
  it('is exported as an async function', () => {
    expect(typeof resolveEventFilters).toBe('function')
    expect(resolveEventFilters({ db: {}, query: {}, filter: null })).toBeInstanceOf(Promise)
  })

  it('returns { query } unchanged when filter is null', async () => {
    const dummyQuery = { id: 'unchanged' }
    const result = await resolveEventFilters({
      db: { from: () => { throw new Error('should not be called') } },
      query: dummyQuery, filter: null,
    })
    expect(result.query).toBe(dummyQuery)
  })

  it('returns { query } unchanged when no event filters present', async () => {
    const dummyQuery = { id: 'unchanged' }
    const result = await resolveEventFilters({
      db: { from: () => { throw new Error('should not be called') } },
      query: dummyQuery,
      filter: { filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'active_member' }] },
    })
    expect(result.query).toBe(dummyQuery)
  })

  it('rejects empty / whitespace event ids without hitting the DB', async () => {
    let dbCalled = false
    const db = { from: () => { dbCalled = true; return null } }
    await expect(resolveEventFilters({
      db, query: {},
      filter: { filters: [{ field: 'event_registration', op: 'eq', value: '   ' }] },
    })).rejects.toThrow(/non-empty/)
    expect(dbCalled).toBe(false)
  })
})

describe('resolveEventFilters — DB-backed (explicit mock)', () => {
  // Explicit thenable chain per table (NOT a Proxy) — robust against the
  // PromiseLike auto-unwrap that makes Supabase-builder mocking fragile.
  function eventDb({ regs, members }) {
    // AUDIT P1-2 — both lookups now page through selectAll, so each chain ends
    // in .order().range(); the chain must answer those without breaking the
    // PromiseLike thenable. selectAll calls buildQuery(from,to) once and stops
    // when the page (regs/members, < pageSize) is short, so the data resolves
    // on the first page exactly as before.
    return {
      from(table) {
        if (table === 'race_registrations') {
          const chain = {
            select: () => chain, eq: () => chain, in: () => chain,
            order: () => chain, range: () => chain,
            then: (resolve) => Promise.resolve({ data: regs, error: null }).then(resolve),
          }
          return chain
        }
        if (table === 'team_members') {
          const chain = {
            select: () => chain, in: () => chain, not: () => chain,
            order: () => chain, range: () => chain,
            then: (resolve) => Promise.resolve({ data: members, error: null }).then(resolve),
          }
          return chain
        }
        throw new Error(`unexpected table ${table}`)
      },
    }
  }
  function captureQuery() {
    const calls = []
    const query = {
      in: (...a) => { calls.push(['in', ...a]); return query },
      eq: (...a) => { calls.push(['eq', ...a]); return query },
      not: (...a) => { calls.push(['not', ...a]); return query },
    }
    return { query, calls }
  }

  it('eq → query.in(id, registrants ∪ teammates)', async () => {
    const { query, calls } = captureQuery()
    const db = eventDb({ regs: [{ contact_id: 'a', team_id: 't1' }], members: [{ contact_id: 'b' }] })
    await resolveEventFilters({ db, query, filter: { filters: [{ field: 'event_registration', op: 'eq', value: 'evt-1' }] } })
    const inCall = calls.find(c => c[0] === 'in' && c[1] === 'id')
    expect(inCall).toBeTruthy()
    expect(new Set(inCall[2])).toEqual(new Set(['a', 'b']))
  })

  it('eq with no live registrations → unsatisfiable sentinel', async () => {
    const { query, calls } = captureQuery()
    const db = eventDb({ regs: [], members: [] })
    await resolveEventFilters({ db, query, filter: { filters: [{ field: 'event_registration', op: 'eq', value: 'evt-1' }] } })
    expect(calls).toContainEqual(['eq', 'id', '00000000-0000-0000-0000-000000000000'])
  })

  it('neq → query.not(id, in, (...))', async () => {
    const { query, calls } = captureQuery()
    const db = eventDb({ regs: [{ contact_id: 'a', team_id: 't1' }], members: [] })
    await resolveEventFilters({ db, query, filter: { filters: [{ field: 'event_registration', op: 'neq', value: 'evt-1' }] } })
    const notCall = calls.find(c => c[0] === 'not')
    expect(notCall).toBeTruthy()
    expect(notCall[1]).toBe('id')
    expect(notCall[2]).toBe('in')
    expect(notCall[3]).toContain('a')
  })

  it('applyAudienceFilterAsync resolves an event filter end to end', async () => {
    const { query, calls } = captureQuery()
    const db = eventDb({ regs: [{ contact_id: 'a', team_id: 't1' }], members: [] })
    await applyAudienceFilterAsync({
      db, query, locationId: 'loc-1',
      filter: { filters: [{ field: 'event_registration', op: 'eq', value: 'evt-1' }] },
    })
    expect(calls.some(c => c[0] === 'in' && c[1] === 'id')).toBe(true)
  })
})

// ─── COMMSFIX.B.7 — save-time validation without a query ─────────
// Routes that PERSIST an audience filter (email-draft, sms/wa broadcasts,
// sequences PUT) call this so an OR+tag or unknown-field filter is rejected
// with a 400 at save time instead of being parked in the DB where it can
// never populate (the campaign wedges 'queued'; the sequence enrols nobody).

describe('validateAudienceFilter (COMMSFIX.B.7)', () => {
  it('accepts null / undefined / empty filters', () => {
    expect(() => validateAudienceFilter(null)).not.toThrow()
    expect(() => validateAudienceFilter(undefined)).not.toThrow()
    expect(() => validateAudienceFilter({ logic: 'and', filters: [] })).not.toThrow()
  })

  it('accepts a valid scalar filter', () => {
    expect(() => validateAudienceFilter({
      logic: 'and',
      filters: [{ field: 'glofox_membership_type', op: 'neq', value: 'time' }],
    })).not.toThrow()
  })

  it('accepts a valid tag + scalar AND filter', () => {
    expect(() => validateAudienceFilter({
      logic: 'and',
      filters: [
        { field: 'tag', op: 'eq', value: 'vip' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    })).not.toThrow()
  })

  it('rejects an unknown field', () => {
    expect(() => validateAudienceFilter({ filters: [{ field: 'lead_status', op: 'eq', value: 'x' }] }))
      .toThrow(InvalidAudienceFilterError)
    expect(() => validateAudienceFilter({ filters: [{ field: 'lead_status', op: 'eq', value: 'x' }] }))
      .toThrow(/Unknown audience field/)
  })

  it('rejects OR combined with a tag filter (the campaign-wedging combination)', () => {
    expect(() => validateAudienceFilter({
      logic: 'or',
      filters: [
        { field: 'tag', op: 'eq', value: 'hot_lead' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'new_lead' },
      ],
    })).toThrow(/OR logic is not supported together with tag, event or studio-list filters/)
  })

  it('rejects an off-allowlist op and a blank numeric value', () => {
    expect(() => validateAudienceFilter({ filters: [{ field: 'pipeline_stage_slug', op: 'contains', value: 'mem' }] }))
      .toThrow(/not allowed on field/)
    expect(() => validateAudienceFilter({ filters: [{ field: 'total_emails_sent', op: 'eq', value: '' }] }))
      .toThrow(/requires a numeric value/)
  })

  it('rejects empty tag / event values without touching a DB', () => {
    expect(() => validateAudienceFilter({ filters: [{ field: 'tag', op: 'eq', value: '  ' }] }))
      .toThrow(/non-empty string/)
    expect(() => validateAudienceFilter({ filters: [{ field: 'event_registration', op: 'eq', value: '' }] }))
      .toThrow(/non-empty event id/)
  })
})

// ─── AUDIT P1-2 — pagination: the virtual-field resolvers must read the
// FULL match set, not the first 1000 rows. Before the retrofit, a popular
// tag / large event silently truncated the audience at the PostgREST cap.
describe('resolveTagFilters / resolveEventFilters — paginate past the 1000-row cap', () => {
  // A PostgREST-style paged table: .range(from,to) returns rows[from..to],
  // capping each page at 1000 (the real db-max-rows) so a single page can
  // never exceed it. Records every page's [from,to] so the test can assert
  // the resolver kept paging until a short page.
  function pagedTable(rows, pages) {
    let from = 0, to = 0
    const chain = {
      select: () => chain, eq: () => chain, is: () => chain, in: () => chain, not: () => chain,
      order: () => chain,
      range: (f, t) => { from = f; to = t; pages.push([f, t]); return chain },
      then: (resolve) => {
        const slice = rows.slice(from, Math.min(to + 1, from + 1000))
        return Promise.resolve({ data: slice, error: null }).then(resolve)
      },
    }
    return chain
  }
  function captureQuery() {
    const calls = []
    const query = {
      in: (...a) => { calls.push(['in', ...a]); return query },
      eq: (...a) => { calls.push(['eq', ...a]); return query },
      not: (...a) => { calls.push(['not', ...a]); return query },
    }
    return { query, calls }
  }

  it('contactIdsForTag pages through a >1000-row tag cohort (eq → the rebase gets ALL ids)', async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => fakeUuid(i))
    const rows = ids.map((id) => ({ contact_id: id }))
    const pages = []
    const db = { from: () => pagedTable(rows, pages) }
    const { query, calls } = captureQuery()
    // 2,500 uuids do not fit the GET URL, so the resolver hands the full set to
    // the caller's rebase (AUDIENCEIDS.1) instead of a truncated .in().
    const rebased = { rebased: true }
    const rebase = vi.fn(() => rebased)

    const out = await resolveTagFilters({
      db, query, locationId: 'loc-1', rebase,
      filter: { filters: [{ field: 'tag', op: 'eq', value: 'vip' }] },
    })

    // Three pages (1000 + 1000 + 500) — proves it didn't stop at the cap.
    expect(pages.length).toBe(3)
    expect(calls.find(c => c[0] === 'in')).toBeUndefined()
    expect(rebase).toHaveBeenCalledTimes(1)
    const { include, exclude } = rebase.mock.calls[0][0]
    expect(include.size).toBe(2500)
    expect(include).toEqual(new Set(ids))
    expect(exclude.size).toBe(0)
    expect(out.query).toBe(rebased)
  })

  it('contactIdsForEvent pages through a >1000-row registration list', async () => {
    const regs = Array.from({ length: 1800 }, (_, i) => ({ contact_id: `r-${i}`, team_id: null }))
    const pages = []
    const db = {
      from(table) {
        if (table === 'race_registrations') return pagedTable(regs, pages)
        if (table === 'team_members') return pagedTable([], [])
        throw new Error(`unexpected table ${table}`)
      },
    }
    const { query } = captureQuery()
    const rebase = vi.fn(() => ({}))

    await resolveEventFilters({
      db, query, rebase,
      filter: { filters: [{ field: 'event_registration', op: 'eq', value: 'evt-1' }] },
    })

    expect(pages.length).toBe(2)   // 1000 + 800
    expect(rebase).toHaveBeenCalledTimes(1)
    expect(rebase.mock.calls[0][0].include.size).toBe(1800)
  })
})

// ── FILTER-P1.1 — unset rows are inert ───────────────────────────────
//
// The builder can now hold a row the operator has not yet given a field to
// ({ field: '', op: '', value: '' }). It must produce NO predicate, NO
// validation error and NO count change anywhere — otherwise "Add filter"
// would 400 the count endpoint the moment it was clicked.
describe('unset filter rows (P1.1)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  it('applies no predicate for a row with an empty field', () => {
    applyAudienceFilter(q.query, { filters: [{ field: '', op: '', value: '' }] })
    expect(q.calls).toHaveLength(0)
  })

  it('applies no predicate for a row with a missing field', () => {
    applyAudienceFilter(q.query, { filters: [{ op: 'eq', value: 'x' }] })
    expect(q.calls).toHaveLength(0)
  })

  it('still applies the set rows alongside an unset one', () => {
    applyAudienceFilter(q.query, {
      filters: [
        { field: '', op: '', value: '' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    })
    expect(q.calls).toEqual([['eq', 'studio_stage_slug', 'member']])
  })

  it('still rejects a NON-empty unknown field (only blank fields are skipped)', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'password', op: 'eq', value: 'x' }] }))
      .toThrow(/Unknown audience field/)
  })

  it('validateAudienceFilter accepts a filter containing an unset row', () => {
    expect(() => validateAudienceFilter({ logic: 'and', filters: [{ field: '', op: '', value: '' }] })).not.toThrow()
  })

  it('isUnsetFilterRow identifies blank rows only', () => {
    expect(isUnsetFilterRow({ field: '', op: '', value: '' })).toBe(true)
    expect(isUnsetFilterRow({ op: 'eq' })).toBe(true)
    expect(isUnsetFilterRow(null)).toBe(true)
    expect(isUnsetFilterRow({ field: 'pipeline_stage_slug', op: 'eq', value: 'member' })).toBe(false)
  })

  it('stripUnsetFilterRows drops unset rows before a filter is counted or persisted', () => {
    const filter = {
      logic: 'and',
      filters: [
        { field: '', op: '', value: '' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    }
    expect(stripUnsetFilterRows(filter)).toEqual({
      logic: 'and',
      filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'member' }],
    })
  })

  it('stripUnsetFilterRows passes null / empty filters straight through', () => {
    expect(stripUnsetFilterRows(null)).toBe(null)
    expect(stripUnsetFilterRows(undefined)).toBe(undefined)
    const clean = { logic: 'and', filters: [{ field: 'gender', op: 'eq', value: 'male' }] }
    expect(stripUnsetFilterRows(clean)).toEqual(clean)
  })
})

// ── FILTER-P1.2 — the days_since NULL asymmetry ──────────────────────
//
// THE ASYMMETRY IS DELIBERATE. Do not "fix" it into symmetry:
//
//   days_since_gt = "more than N days ago"  → NULL-INCLUSIVE.
//     A contact who has NEVER attended has not attended in 30 days. Dropping
//     them removes exactly the cohort a re-engagement send exists for.
//
//   days_since_lt = "less than N days ago"  → NULL-EXCLUSIVE.
//     A contact who has NEVER attended did NOT attend in the last 30 days.
//     Including them would silently widen a "recently active" audience to
//     the entire list.
//
// Same bug class as the neq NULL-drop that #1310 fixed; it was never
// extended to the date ops, and there is no operator workaround because the
// AND/OR toggle is global.
describe('days_since NULL semantics (P1.2)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  // ── PROOF: days_since_gt is NULL-INCLUSIVE ──
  it('days_since_gt (AND) matches never-happened: emits or(field.lt.cutoff, field.is.null)', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'last_attended_at', op: 'days_since_gt', value: 30 }] })
    expect(q.calls).toHaveLength(1)
    const [method, cond] = q.calls[0]
    expect(method).toBe('or')
    // STUDIOATTEND.1 — the field lands on the studio column (mig 884).
    expect(cond).toContain('studio_last_attended_at.is.null')
    expect(cond).toMatch(/^studio_last_attended_at\.lt\.\d{4}-\d{2}-\d{2}T/)
  })

  it('days_since_gt (OR) matches never-happened: nested or(...) disjunct carries is.null', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'last_attended_at', op: 'days_since_gt', value: 30 },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    })
    expect(q.calls).toHaveLength(1)
    const [method, cond] = q.calls[0]
    expect(method).toBe('or')
    expect(cond).toMatch(/^or\(studio_last_attended_at\.lt\.[^,]+,studio_last_attended_at\.is\.null\),studio_stage_slug\.eq\.member$/)
  })

  // ── PROOF: days_since_lt stayed NULL-EXCLUSIVE ──
  it('days_since_lt (AND) stays NULL-EXCLUSIVE: a bare .gte, never an or() with is.null', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'last_attended_at', op: 'days_since_lt', value: 30 }] })
    expect(q.calls).toHaveLength(1)
    expect(q.calls[0][0]).toBe('gte')
    expect(q.calls[0][1]).toBe('studio_last_attended_at')
    expect(q.calls[0][2]).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(JSON.stringify(q.calls)).not.toContain('is.null')
  })

  it('days_since_lt (OR) stays NULL-EXCLUSIVE: a bare field.gte.cutoff disjunct', () => {
    applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [
        { field: 'last_attended_at', op: 'days_since_lt', value: 30 },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      ],
    })
    expect(q.calls).toHaveLength(1)
    const [, cond] = q.calls[0]
    expect(cond).toMatch(/^studio_last_attended_at\.gte\.[^,]+,studio_stage_slug\.eq\.member$/)
    expect(cond).not.toContain('is.null')
  })

  it('the two directions compile differently — the asymmetry is the point', () => {
    const gt = makeMockQuery()
    const lt = makeMockQuery()
    applyAudienceFilter(gt.query, { filters: [{ field: 'last_emailed_at', op: 'days_since_gt', value: 60 }] })
    applyAudienceFilter(lt.query, { filters: [{ field: 'last_emailed_at', op: 'days_since_lt', value: 60 }] })
    expect(gt.calls[0][0]).toBe('or')
    expect(lt.calls[0][0]).toBe('gte')
  })

  it('still chains as AND alongside another predicate (chained .or() calls AND in PostgREST)', () => {
    applyAudienceFilter(q.query, {
      filters: [
        { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
        { field: 'last_attended_at', op: 'days_since_gt', value: 30 },
      ],
    })
    expect(q.calls).toHaveLength(2)
    expect(q.calls[0][0]).toBe('eq')
    expect(q.calls[1][0]).toBe('or')
  })
})

// ── FILTER-P1.4 — a blank date value must not be saveable ────────────
//
// gt/lt on a date field with value '' passed validation, persisted onto a
// campaign, and only blew up at SEND time as a raw Postgres
// `invalid input syntax for type timestamp`. Switching a row to a date field
// CREATED that state, because the default op is 'after' with an empty value.
describe('date comparison values must be parseable (P1.4)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  for (const op of ['gt', 'lt', 'gte', 'lte', 'eq', 'neq']) {
    it(`rejects an empty value on a date ${op}`, () => {
      expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op, value: '' }] }))
        .toThrow(InvalidAudienceFilterError)
      expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op, value: '' }] }))
        .toThrow(/requires a date/)
    })
  }

  it('rejects null / undefined / an unparseable date string', () => {
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'gt', value: null }] }))
      .toThrow(/requires a date/)
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'gt' }] }))
      .toThrow(/requires a date/)
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'gt', value: 'not-a-date' }] }))
      .toThrow(/requires a date/)
    // A day-count left behind by switching op away from "more than X days ago".
    expect(() => applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'gt', value: '30' }] }))
      .toThrow(/requires a date/)
  })

  it('still accepts a plain YYYY-MM-DD and a full ISO timestamp', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'gt', value: '2026-01-01' }] })
    applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'lte', value: '2026-01-01T10:30:00.000Z' }] })
    expect(q.calls).toEqual([
      ['gt', 'created_at', '2026-01-01'],
      ['lte', 'created_at', '2026-01-01T10:30:00.000Z'],
    ])
  })

  it('does not touch value-less date ops or the numeric days_since ops', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'is_null' }] })
    applyAudienceFilter(q.query, { filters: [{ field: 'created_at', op: 'days_since_gt', value: 30 }] })
    expect(q.calls).toHaveLength(2)
  })

  it('leaves NON-date fields free to compare against non-date strings', () => {
    applyAudienceFilter(q.query, { filters: [{ field: 'label', op: 'eq', value: '' }] })
    expect(q.calls).toEqual([['eq', 'label', '']])
  })

  it('validateAudienceFilter rejects the blank-date filter at SAVE time', () => {
    expect(() => validateAudienceFilter({
      logic: 'and',
      filters: [{ field: 'last_attended_at', op: 'gt', value: '' }],
    })).toThrow(InvalidAudienceFilterError)
  })

  it('rejects a blank date inside an OR filter too', () => {
    expect(() => applyAudienceFilter(q.query, {
      logic: 'or',
      filters: [{ field: 'created_at', op: 'gt', value: '' }, { field: 'gender', op: 'eq', value: 'male' }],
    })).toThrow(/requires a date/)
  })
})

// FILTER-A.5 / FILTER-FOUND row 4 — `filter.logic` was never validated.
// Anything that was not exactly the string 'or' silently meant AND: 'OR',
// 'any', a typo, a number. A saved filter meaning ANY that arrived as 'OR'
// became ALL, quietly, and nothing anywhere reported it — the audience simply
// came back smaller than the operator built.
describe('applyAudienceFilter — logic is validated, not assumed (FILTER-A.5)', () => {
  let q
  beforeEach(() => { q = makeMockQuery() })

  it.each(['and', 'or'])('accepts the two real values (%s)', (logic) => {
    expect(() => applyAudienceFilter(q.query, {
      logic, filters: [{ field: 'gender', op: 'eq', value: 'male' }],
    })).not.toThrow()
  })

  it.each([undefined, null])('treats a missing logic as AND, as it always has (%s)', (logic) => {
    expect(() => applyAudienceFilter(q.query, {
      logic, filters: [{ field: 'gender', op: 'eq', value: 'male' }],
    })).not.toThrow()
  })

  it.each([
    ['OR', 'the uppercase that silently flipped ANY to ALL'],
    ['Or', 'mixed case'],
    ['any', 'the word an operator would guess'],
    ['all', 'its counterpart'],
    ['', 'empty string'],
    [1, 'a number'],
    [true, 'a boolean'],
  ])('rejects %s (%s) instead of silently meaning AND', (logic) => {
    expect(() => applyAudienceFilter(q.query, {
      logic, filters: [{ field: 'gender', op: 'eq', value: 'male' }],
    })).toThrow(InvalidAudienceFilterError)
  })

  it('names the offending value so the operator can see what happened', () => {
    expect(() => applyAudienceFilter(q.query, {
      logic: 'OR', filters: [{ field: 'gender', op: 'eq', value: 'male' }],
    })).toThrow(/OR/)
  })

  it('catches it even when there are no filter rows to apply', () => {
    // The early "nothing to do" return used to skip every check, so a filter
    // could be SAVED with a broken logic and only misbehave once rows were
    // added to it later.
    expect(() => applyAudienceFilter(q.query, { logic: 'any', filters: [] }))
      .toThrow(InvalidAudienceFilterError)
  })

  it('validateAudienceFilter refuses to persist it', () => {
    expect(() => validateAudienceFilter({
      logic: 'OR', filters: [{ field: 'gender', op: 'eq', value: 'male' }],
    })).toThrow(InvalidAudienceFilterError)
  })

  it('leaves a null filter alone (still means "everyone")', () => {
    expect(() => validateAudienceFilter(null)).not.toThrow()
    expect(applyAudienceFilter(q.query, null)).toBe(q.query)
  })
})

// ORGCONTACTS.4 — the segment change report evaluates one filter against two
// registries (the contact-wide stage and the stage at the studio), so the
// registry is an option; the default is AUDIENCE_FIELDS and nothing else changes.
describe('applyAudienceFilter — a fields override', () => {
  it('accepts a registry the caller passes and still refuses a field outside it', () => {
    const { query, calls } = makeMockQuery()
    const fields = { ...AUDIENCE_FIELDS, studio_stage_slug: AUDIENCE_FIELDS.pipeline_stage_slug }
    applyAudienceFilter(query, { logic: 'and', filters: [{ field: 'studio_stage_slug', op: 'eq', value: 'dormant' }] }, { fields })
    expect(calls).toEqual([['eq', 'studio_stage_slug', 'dormant']])
    expect(() => applyAudienceFilter(makeMockQuery().query, { logic: 'and', filters: [{ field: 'studio_stage_slug', op: 'eq', value: 'dormant' }] }))
      .toThrow(InvalidAudienceFilterError)
    expect(() => applyAudienceFilter(makeMockQuery().query, { logic: 'and', filters: [{ field: 'email', op: 'eq', value: 'x' }] }, { fields: { studio_stage_slug: fields.studio_stage_slug } }))
      .toThrow(/Unknown audience field: email/)
  })
})

// ORGCONTACTS.4 (decision 3) — the stage audience field reads the stage AT the
// audience studio: AUDIENCE_FIELDS.pipeline_stage_slug carries
// `column: 'studio_stage_slug'` (contact_location_audience, mig 766) and every
// op lands on that column, under AND and OR logic; the filter JSON keeps the
// field name, so saved audiences need no rewrite.
describe('applyAudienceFilter — pipeline_stage_slug filters query studio_stage_slug', () => {
  it('the registry says so', () => {
    expect(AUDIENCE_FIELDS.pipeline_stage_slug.column).toBe('studio_stage_slug')
  })

  it('every op, AND logic', () => {
    const cases = [
      [{ op: 'eq', value: 'dormant' }, ['eq', 'studio_stage_slug', 'dormant']],
      [{ op: 'neq', value: 'member' }, ['or', 'studio_stage_slug.neq.member,studio_stage_slug.is.null']],
      [{ op: 'is_null', value: '' }, ['is', 'studio_stage_slug', null]],
      [{ op: 'is_not_null', value: '' }, ['not', 'studio_stage_slug', 'is', null]],
      [{ op: 'not_null', value: '' }, ['not', 'studio_stage_slug', 'is', null]],
    ]
    for (const [f, expected] of cases) {
      const { query, calls } = makeMockQuery()
      applyAudienceFilter(query, { logic: 'and', filters: [{ field: 'pipeline_stage_slug', ...f }] })
      expect(calls, f.op).toEqual([expected])
    }
  })

  it('OR logic builds the disjunction on the studio column', () => {
    const { query, calls } = makeMockQuery()
    applyAudienceFilter(query, { logic: 'or', filters: [
      { field: 'pipeline_stage_slug', op: 'eq', value: 'member' },
      { field: 'pipeline_stage_slug', op: 'eq', value: 'pack_member' },
      { field: 'pipeline_stage_slug', op: 'neq', value: 'dormant' },
    ] })
    expect(calls).toEqual([['or', 'studio_stage_slug.eq.member,studio_stage_slug.eq.pack_member,or(studio_stage_slug.neq.dormant,studio_stage_slug.is.null)']])
  })

  it('a field without `column` still queries its own name', () => {
    const { query, calls } = makeMockQuery()
    applyAudienceFilter(query, { logic: 'and', filters: [{ field: 'email_status', op: 'eq', value: 'active' }] })
    expect(calls).toEqual([['eq', 'email_status', 'active']])
  })
})

// STUDIOATTEND.1 (mig 884) — the attendance fields read attendance AT the
// audience studio. contacts.last_attended_at / total_attended_30d /
// total_noshow_30d are one value per person from the Glofox sync, so at a
// studio on un1t.online they were empty or another studio's visits (Hatch
// Street, 1 Dec 2026: 88 people answered "Last Attended" of 216 who had
// attended). Each field carries `column`, as the stage does, and every op
// lands on that column under AND and OR; the filter JSON keeps the field
// name, so saved audiences need no rewrite.
describe('applyAudienceFilter — the attendance fields query the studio columns', () => {
  const STUDIO = { last_attended_at: 'studio_last_attended_at', total_attended_30d: 'studio_attended_30d', total_noshow_30d: 'studio_noshow_30d' }

  it('the registry says so, and only for the three un1t.online reports', () => {
    for (const [field, column] of Object.entries(STUDIO)) expect(AUDIENCE_FIELDS[field].column, field).toBe(column)
    // No un1t.online equivalent: these stay the contact's own columns.
    expect(AUDIENCE_FIELDS.last_booked_at.column).toBeUndefined()
    expect(AUDIENCE_FIELDS.total_bookings_30d.column).toBeUndefined()
  })

  it('the counters stay never-NULL: no null operator is offered', () => {
    for (const field of ['total_attended_30d', 'total_noshow_30d']) {
      expect(AUDIENCE_FIELDS[field].notNull, field).toBe(true)
      expect(AUDIENCE_FIELDS[field].ops, field).not.toContain('is_null')
    }
  })

  it('"never attended here" and "has attended here" land on the studio date', () => {
    const cases = [
      [{ op: 'is_null', value: '' }, ['is', 'studio_last_attended_at', null]],
      [{ op: 'is_not_null', value: '' }, ['not', 'studio_last_attended_at', 'is', null]],
      [{ op: 'gte', value: '2026-11-01' }, ['gte', 'studio_last_attended_at', '2026-11-01']],
    ]
    for (const [f, expected] of cases) {
      const { query, calls } = makeMockQuery()
      applyAudienceFilter(query, { logic: 'and', filters: [{ field: 'last_attended_at', ...f }] })
      expect(calls, f.op).toEqual([expected])
    }
  })

  it('the counters compare on the studio columns', () => {
    const { query, calls } = makeMockQuery()
    applyAudienceFilter(query, { logic: 'and', filters: [
      { field: 'total_attended_30d', op: 'gte', value: 4 },
      { field: 'total_noshow_30d', op: 'eq', value: 0 },
    ] })
    expect(calls).toEqual([['gte', 'studio_attended_30d', 4], ['eq', 'studio_noshow_30d', 0]])
  })

  it('OR logic and a nested group build on the studio columns too', () => {
    const { query, calls } = makeMockQuery()
    applyAudienceFilter(query, { logic: 'or', filters: [
      { field: 'total_attended_30d', op: 'eq', value: 0 },
      { field: 'last_attended_at', op: 'is_null', value: '' },
    ] })
    expect(calls).toEqual([['or', 'studio_attended_30d.eq.0,studio_last_attended_at.is.null']])
    expect(JSON.stringify(calls)).not.toMatch(/[,(]last_attended_at|total_attended_30d/)
  })
})

// ── AUDIENCEIDS.1 — id lists beyond the URL budget ───────────────────
//
// 31 Oct 2026: a Stillorgan campaign with two `tag neq` filters resolving to
// 148 + 1,754 contact ids failed every tick. The ids rode the GET URL as
// `id=not.in.(…)` (~74 KB), the request failed before PostgREST answered, and
// supabase-js resolved `{ error }` with an EMPTY message, so last_error read
// "audience load failed: " and the cron marked the campaign failed. The old
// MAX_EXCLUSION_IDS = 2000 was a row count; the limit is URL bytes.
describe('AUDIENCEIDS.1 — virtual-field id sets beyond the URL budget', () => {
  // contact_tags rows per tag, paged like PostgREST (≤1000 a page).
  function tagDb(idsByTag) {
    return {
      from(table) {
        if (table !== 'contact_tags') throw new Error(`unexpected table ${table}`)
        let tag = null, from = 0, to = 0
        const chain = {
          select: () => chain, is: () => chain,
          eq: (col, val) => { if (col === 'tag') tag = val; return chain },
          order: () => chain,
          range: (f, t) => { from = f; to = t; return chain },
          then: (resolve) => {
            const all = (idsByTag[tag] || []).map(id => ({ contact_id: id }))
            return Promise.resolve({ data: all.slice(from, Math.min(to + 1, from + 1000)), error: null }).then(resolve)
          },
        }
        return chain
      },
    }
  }
  function captureQuery() {
    const calls = []
    const query = {
      in: (...a) => { calls.push(['in', ...a]); return query },
      eq: (...a) => { calls.push(['eq', ...a]); return query },
      not: (...a) => { calls.push(['not', ...a]); return query },
    }
    return { query, calls }
  }
  const uuids = (n, offset = 0) => Array.from({ length: n }, (_, i) => fakeUuid(i + offset))

  it('measures the id predicate exactly as postgrest-js encodes it', () => {
    expect(new URLSearchParams([['id', 'in.(a,b)']]).toString()).toBe('id=in.%28a%2Cb%29')
    expect(idPredicateUrlLength(['a', 'b'])).toBe('id=in.%28a%2Cb%29'.length)
    expect(idPredicateUrlLength(['a'], { negate: true })).toBe('id=not.in.%28a%29'.length)
    // A uuid costs 39 characters; the budget is 8,000 of them.
    expect(idPredicateUrlLength(uuids(100))).toBe(9 + 100 * 36 + 99 * 3 + 3)
    expect(idPredicateUrlLength(uuids(MAX_UUIDS_PER_URL))).toBeLessThanOrEqual(AUDIENCE_ID_URL_BUDGET)
    expect(idPredicateUrlLength(uuids(MAX_UUIDS_PER_URL + 1))).toBeGreaterThan(AUDIENCE_ID_URL_BUDGET)
  })

  it('a 3,000-member tag INCLUDE goes to the rebase with every id, and the scalar filters still apply after it', async () => {
    const members = uuids(3000)
    const { query, calls } = captureQuery()
    const rebased = captureQuery()
    const rebase = vi.fn(() => rebased.query)

    const out = await applyAudienceFilterAsync({
      db: tagDb({ 'reset-b1-sent': members }), query, locationId: 'loc-1', rebase,
      filter: { filters: [
        { field: 'tag', op: 'eq', value: 'reset-b1-sent' },
        { field: 'pipeline_stage_slug', op: 'eq', value: 'lead' },
      ] },
    })

    expect(calls).toEqual([])                       // nothing on the GET URL
    expect(rebase).toHaveBeenCalledTimes(1)
    const sets = rebase.mock.calls[0][0]
    expect(sets.include).toEqual(new Set(members))
    expect(sets.exclude.size).toBe(0)
    expect(out.query).toBe(rebased.query)
    expect(rebased.calls).toEqual([['eq', 'studio_stage_slug', 'lead']])
  })

  it('a 3,000-member tag EXCLUDE goes to the rebase as the exclusion set', async () => {
    const members = uuids(3000)
    const { query, calls } = captureQuery()
    const rebase = vi.fn(() => ({}))

    await applyAudienceFilterAsync({
      db: tagDb({ big: members }), query, locationId: 'loc-1', rebase,
      filter: { filters: [{ field: 'tag', op: 'neq', value: 'big' }] },
    })

    expect(calls).toEqual([])
    expect(rebase).toHaveBeenCalledTimes(1)
    const sets = rebase.mock.calls[0][0]
    expect(sets.include).toBeNull()
    expect(sets.exclude).toEqual(new Set(members))
  })

  it('the live case: two neq tags (148 + 1,754 ids) resolve to ONE 1,902-id exclusion on the rebase', async () => {
    const a = uuids(148), b = uuids(1754, 148)
    const rebase = vi.fn(() => ({}))
    await applyAudienceFilterAsync({
      db: tagDb({ 'reset-a-sent': a, 'reset-b1-sent': b }), query: captureQuery().query, locationId: 'loc-1', rebase,
      filter: { filters: [
        { field: 'tag', op: 'neq', value: 'reset-a-sent' },
        { field: 'tag', op: 'neq', value: 'reset-b1-sent' },
      ] },
    })
    expect(rebase).toHaveBeenCalledTimes(1)
    expect(rebase.mock.calls[0][0].exclude.size).toBe(1902)
  })

  it('a small list keeps the GET path and never calls the rebase', async () => {
    const { query, calls } = captureQuery()
    const rebase = vi.fn()
    await applyAudienceFilterAsync({
      db: tagDb({ vip: uuids(50), lapsed: uuids(10, 25) }), query, locationId: 'loc-1', rebase,
      filter: { filters: [{ field: 'tag', op: 'eq', value: 'vip' }, { field: 'tag', op: 'neq', value: 'lapsed' }] },
    })
    expect(rebase).not.toHaveBeenCalled()
    // The exclusion is subtracted in JS: one IN of 40, no NOT IN.
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('in')
    expect(calls[0][2]).toHaveLength(40)
  })

  it('an exclusion that empties the inclusion is the unsatisfiable sentinel, not "everyone"', async () => {
    const same = uuids(3000)
    const { query, calls } = captureQuery()
    const rebase = vi.fn()
    await applyAudienceFilterAsync({
      db: tagDb({ a: same, b: same }), query, locationId: 'loc-1', rebase,
      filter: { filters: [{ field: 'tag', op: 'eq', value: 'a' }, { field: 'tag', op: 'neq', value: 'b' }] },
    })
    expect(rebase).not.toHaveBeenCalled()
    expect(calls).toEqual([['eq', 'id', '00000000-0000-0000-0000-000000000000']])
  })

  it('with no rebase an over-budget list is a loud InvalidAudienceFilterError naming the URL length, never an empty-message failure', async () => {
    const members = uuids(3000)
    const err = await applyAudienceFilterAsync({
      db: tagDb({ big: members }), query: captureQuery().query, locationId: 'loc-1',
      filter: { filters: [{ field: 'tag', op: 'neq', value: 'big' }] },
    }).catch(e => e)
    expect(err).toBeInstanceOf(InvalidAudienceFilterError)
    expect(err.message).toMatch(/too many contacts \(3000\)/)
    expect(err.message).toMatch(new RegExp(`${idPredicateUrlLength(members, { negate: true })} URL characters against a 8000-character budget`))
  })

  it('resolveVirtualIdSets merges the three fields: positives intersect, negatives union, exclusion subtracted from a known inclusion', async () => {
    const db = {
      from(table) {
        const data = {
          contact_tags: [{ contact_id: 'a' }, { contact_id: 'b' }, { contact_id: 'c' }],
          race_registrations: [{ contact_id: 'b', team_id: null }, { contact_id: 'c', team_id: null }, { contact_id: 'd', team_id: null }],
          contact_location_preferences: [{ contact_id: 'c' }],
        }[table]
        if (!data) throw new Error(`unexpected table ${table}`)
        const chain = {
          select: () => chain, eq: () => chain, is: () => chain, in: () => chain, not: () => chain, order: () => chain, range: () => chain,
          then: (r) => Promise.resolve({ data, error: null }).then(r),
        }
        return chain
      },
    }
    const sets = await resolveVirtualIdSets({ db, locationId: 'loc-1', filter: { filters: [
      { field: 'tag', op: 'eq', value: 'vip' },                 // {a,b,c}
      { field: 'event_registration', op: 'eq', value: 'evt' }, // ∩ {b,c,d} = {b,c}
      { field: 'location_list', op: 'neq', value: 'hatch' },   // − {c}
    ] } })
    expect(sets.present).toBe(true)
    expect(sets.include).toEqual(new Set(['b']))
    expect(sets.exclude.size).toBe(0)
    expect(await resolveVirtualIdSets({ db, filter: { filters: [{ field: 'email', op: 'contains', value: 'x' }] } }))
      .toEqual({ include: null, exclude: new Set(), present: false })
  })

  it('applyIdSets: a null include and empty exclude leave the query untouched', () => {
    const { query, calls } = captureQuery()
    expect(applyIdSets(query, { include: null, exclude: new Set() })).toBe(query)
    expect(calls).toEqual([])
  })

  describe('pinnedId — a query already pinned to one contact never carries the cohort', () => {
    it('member of the include → no id predicate at all', async () => {
      const { query, calls } = captureQuery()
      const rebase = vi.fn()
      const members = uuids(3000)
      await applyAudienceFilterAsync({
        db: tagDb({ big: members }), query, locationId: 'loc-1', rebase, pinnedId: members[1234],
        filter: { filters: [{ field: 'tag', op: 'eq', value: 'big' }] },
      })
      expect(calls).toEqual([])
      expect(rebase).not.toHaveBeenCalled()
    })
    it('outside the include, or inside the exclude → the unsatisfiable sentinel', async () => {
      const members = uuids(3000)
      const outside = captureQuery()
      await applyAudienceFilterAsync({
        db: tagDb({ big: members }), query: outside.query, locationId: 'loc-1', pinnedId: fakeUuid(999_999),
        filter: { filters: [{ field: 'tag', op: 'eq', value: 'big' }] },
      })
      expect(outside.calls).toEqual([['eq', 'id', '00000000-0000-0000-0000-000000000000']])
      const excluded = captureQuery()
      await applyAudienceFilterAsync({
        db: tagDb({ big: members }), query: excluded.query, locationId: 'loc-1', pinnedId: members[7],
        filter: { filters: [{ field: 'tag', op: 'neq', value: 'big' }] },
      })
      expect(excluded.calls).toEqual([['eq', 'id', '00000000-0000-0000-0000-000000000000']])
    })
  })

  describe('scopedAudienceSource — the rpc twin of the base relation (mig 795)', () => {
    function rpcDb() {
      const rpcCalls = []
      const chainCalls = []
      const chain = {
        select: (...a) => { chainCalls.push(['select', ...a]); return chain },
        limit: (...a) => { chainCalls.push(['limit', ...a]); return chain },
      }
      return { db: { rpc: (...a) => { rpcCalls.push(a); return chain } }, rpcCalls, chainCalls, chain }
    }

    it('contact_location_audience → contact_location_audience_scoped with the ids in the ARGS (the POST body), null for an absent side', () => {
      const { db, rpcCalls, chainCalls, chain } = rpcDb()
      const include = new Set(uuids(3))
      const q = scopedAudienceSource(db, 'contact_location_audience', { locationId: 'loc-1', include, exclude: new Set(), columns: '*' })
      expect(q).toBe(chain)
      expect(rpcCalls).toEqual([['contact_location_audience_scoped', { p_location_id: 'loc-1', p_include: uuids(3), p_exclude: null }, undefined]])
      expect(chainCalls).toEqual([['select', '*']])
    })

    it('studio_contacts → studio_contacts_scoped; an exclusion-only set sends p_include null', () => {
      const { db, rpcCalls } = rpcDb()
      scopedAudienceSource(db, 'studio_contacts', { locationId: 'loc-1', include: null, exclude: new Set(['x']), columns: 'id' })
      expect(rpcCalls[0][0]).toBe('studio_contacts_scoped')
      expect(rpcCalls[0][1]).toEqual({ p_location_id: 'loc-1', p_include: null, p_exclude: ['x'] })
    })

    it('a head:true count becomes POST + count + limit(1): postgrest-js would put rpc args on a HEAD URL', () => {
      const { db, rpcCalls, chainCalls } = rpcDb()
      scopedAudienceSource(db, 'contact_location_audience', {
        locationId: 'loc-1', include: new Set(['a']), exclude: new Set(), columns: 'id', selectOpts: { count: 'exact', head: true },
      })
      expect(rpcCalls[0][2]).toEqual({ count: 'exact' })
      expect(chainCalls).toEqual([['select', 'id'], ['limit', 1]])
    })

    it('refuses an unknown relation and a missing studio', () => {
      const { db } = rpcDb()
      expect(() => scopedAudienceSource(db, 'contacts', { locationId: 'loc-1', include: new Set(['a']) })).toThrow(InvalidAudienceFilterError)
      expect(() => scopedAudienceSource(db, 'contact_location_audience', { include: new Set(['a']) })).toThrow(/locationId/)
    })
  })

  describe('describeAudienceQueryError — the message a failed audience query leaves behind', () => {
    it('states an empty message and adds the status, code and URL length', () => {
      const query = { url: new URL(`https://x.supabase.co/rest/v1/contact_location_audience?id=not.in.(${uuids(1902).join(',')})`), method: 'GET' }
      const msg = describeAudienceQueryError('audience load failed', { error: { message: '' }, status: 414, statusText: 'URI Too Long' }, query)
      expect(msg).toMatch(/^audience load failed: \(empty message\) \[status=414 URI Too Long, url_length=\d+, method=GET\]$/)
      expect(Number(msg.match(/url_length=(\d+)/)[1])).toBeGreaterThan(70_000)
    })
    it('is exactly "<prefix>: <message>" when there is nothing more to say', () => {
      expect(describeAudienceQueryError('audience load failed', { error: { message: 'connection reset' } })).toBe('audience load failed: connection reset')
      expect(describeAudienceQueryError('audience load failed', { error: { message: 'x', code: 'PGRST100' }, status: 400 }, {}))
        .toBe('audience load failed: x [status=400, code=PGRST100]')
    })
  })
})
