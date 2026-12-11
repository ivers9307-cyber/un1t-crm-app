// PIPELINE5.6 — orchestrator tests for reclassifyAllContacts.
// (FUNNEL.1: fixtures use the acquisition-funnel taxonomy and the
// recent_bookings / converted_at classifier inputs.)
//
// Covers the four shapes that matter for the cron:
//   1. Empty location (no contacts) → ok with zero counts
//   2. Dry-run produces movement_matrix + samples without writes
//   3. Real run groups moves by target stage and bulk-UPDATEs once
//   4. Contacts with no open deal land in createsToApply
//
// fakeDb fluent shim mirrors the one in glofox-sync.test.js — each
// db.from('table').select().eq()...  is a chainable proxy that
// records the read + records writes for assertion.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { reclassifyAllContacts } from './pipeline-reclassify.js'
import { membershipReadsFor } from './membership/reads/index.js'
import { logWarn, logError } from './log.js'
import { loadActiveElsewhere } from './pipeline-other-studio-members.js'
import { triggerSequencesForPipelineStageChange } from './sequences/triggers.js'

beforeEach(() => {
  vi.mocked(loadActiveElsewhere).mockReset()
  vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(), reasons: new Map(), studios: [] })
})

// HATCHPIPE.2 — the membership read seam is mocked: the un1t.online boards ask
// it for their inputs, and the contacts-input (Stillorgan) path must never ask
// it at all. supportsRead is the real one-liner.
vi.mock('./membership/reads/index.js', () => ({
  membershipReadsFor: vi.fn(),
  supportsRead: (r, key) => typeof r?.reads?.[key] === 'function',
}))
vi.mock('./log.js', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
// TDSEQ.1 — the sequence trigger a un1t board move fires (triggers.test.js covers it).
vi.mock('./sequences/triggers.js', () => ({ triggerSequencesForPipelineStageChange: vi.fn() }))
vi.mock('./pipeline-rebook-notes.js', () => ({ writeRebookNotes: vi.fn().mockResolvedValue({ written: 0 }) }))
// PIPEEXCL.1 — who is an active member at another studio is its own module
// (pipeline-other-studio-members.test.js); here it answers "nobody" unless a
// test says otherwise, so every fixture below keeps describing today's board.
vi.mock('./pipeline-other-studio-members.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadActiveElsewhere: vi.fn(),
}))

const isoDaysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString()

// recent_bookings entry for an attended class `d` days ago.
// time_start is unix SECONDS (Glofox payload convention) and must be
// in the PAST for an attended booking.
const attendedBooking = (d) => ({
  status: 'BOOKED',
  attended: true,
  time_start: Math.floor((Date.now() - d * 86_400_000) / 1000),
})

// Minimal stage set covering every classifier output (FUNNEL.1
// acquisition-funnel taxonomy). PIPELINES.5 — each stage carries the board it
// belongs to (the DEFAULT_PIPELINES acquisition board below), because the
// create path stamps deals.pipeline_id from the stage it places the deal in.
const STAGES = [
  { id: 'stage-new', slug: 'new_lead', pipeline_id: 'p-acq' },
  { id: 'stage-first', slug: 'first_class', pipeline_id: 'p-acq' },
  { id: 'stage-second', slug: 'second_class', pipeline_id: 'p-acq' },
  { id: 'stage-trial-done', slug: 'trial_done', pipeline_id: 'p-acq' },
  { id: 'stage-converted', slug: 'converted', pipeline_id: 'p-acq' },
  { id: 'stage-member', slug: 'member', pipeline_id: 'p-acq' },
  { id: 'stage-cp', slug: 'classpass', pipeline_id: 'p-acq' },
  { id: 'stage-dormant', slug: 'dormant', pipeline_id: 'p-acq' },
]

// PIPELINES.3 — the location's boards. The default is the single enabled
// derived acquisition board every location in production runs today, so the
// fixtures below (all of which predate the pipelines table) keep describing a
// real location and their assertions are unchanged.
const DEFAULT_PIPELINES = [
  { id: 'p-acq', location_id: 'loc-1', key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
]

/**
 * @param {object} args
 * @param {object[]} [args.contacts]
 * @param {object[]} [args.deals]
 * @param {object[]} [args.stages]
 * @param {object[]} [args.pipelines]
 * @param {object} [args.runRow]   { id } returned for the audit insert
 * @returns {{ db, writes }}  writes captures every update / insert
 */
function fakeDb({
  contacts = [], deals = [], stages = STAGES,
  pipelines = DEFAULT_PIPELINES, runRow = { id: 'run-1' },
  contactStudios = [], contactStudiosError = null,
} = {}) {
  const writes = {
    runInsert: null,
    runUpdates: [],
    dealUpdates: [],
    dealInserts: [],
    // PIPELINES.3 — a flat { table, payload } log alongside the typed buckets,
    // so a test can assert a table was never written AT ALL rather than that
    // one shape of write didn't happen. That is the manual-board guarantee.
    all: [],
  }

  function chain(table, op) {
    const c = {}
    let pendingInsert = null
    let inIds = null
    let updateFields = null
    // Filters recorded for SELECTs. A filter on a column the fixture row does
    // not carry is IGNORED — most fixtures here describe only the columns
    // their own test is about (no location_id, no status, no pipeline_id) and
    // filtering them out would break every one of them.
    const filters = []
    c.select = () => c
    c.single = () => c
    c.eq = (col, val) => { filters.push({ op: 'eq', col, val }); return c }
    c.limit = () => c
    c.order = () => c
    // .range(start, end) — no-op for the shim; the .then below returns
    // the full fixture array regardless. Tests use < PAGE_SIZE rows so
    // the orchestrator's pagination loop breaks after one iteration.
    c.range = () => c
    c.in = (col, ids) => { inIds = ids; filters.push({ op: 'in', col, vals: ids }); return c }
    c.update = (fields) => { updateFields = fields; op = 'update'; return c }
    c.insert = (row) => { pendingInsert = row; op = 'insert'; return c }
    const applyFilters = (rows) => (rows || []).filter((row) => filters.every((f) => {
      if (!row || !Object.prototype.hasOwnProperty.call(row, f.col)) return true
      return f.op === 'in' ? (f.vals || []).includes(row[f.col]) : row[f.col] === f.val
    }))
    c.then = (resolve) => {
      // INSERT branch
      if (op === 'insert') {
        writes.all.push({ table, payload: pendingInsert })
        if (table === 'pipeline_classification_runs') {
          writes.runInsert = pendingInsert
          return resolve({ data: runRow, error: null })
        }
        if (table === 'deals') {
          writes.dealInserts.push(pendingInsert)
          return resolve({ data: null, error: null })
        }
      }
      // UPDATE branch
      if (op === 'update') {
        writes.all.push({ table, payload: updateFields })
        if (table === 'pipeline_classification_runs') {
          writes.runUpdates.push(updateFields)
          return resolve({ data: null, error: null })
        }
        if (table === 'deals') {
          writes.dealUpdates.push({ fields: updateFields, ids: inIds })
          return resolve({ data: null, error: null })
        }
      }
      // SELECT branch
      if (table === 'pipelines')       return resolve({ data: applyFilters(pipelines), error: null })
      if (table === 'pipeline_stages') return resolve({ data: applyFilters(stages), error: null })
      if (table === 'contacts')        return resolve({ data: applyFilters(contacts), error: null })
      if (table === 'deals')           return resolve({ data: applyFilters(deals), error: null })
      // STUDIOLINKED.1 — the links that bring in contacts filed at another studio.
      if (table === 'contact_studios') {
        return resolve(contactStudiosError ? { data: null, error: contactStudiosError } : { data: applyFilters(contactStudios), error: null })
      }
      return resolve({ data: [], error: null })
    }
    return c
  }
  return {
    db: { from: (table) => chain(table, 'select') },
    writes,
  }
}

// PIPELINES.3 — the same fake, flattened: the db with its write log attached
// as db.writes ([{ table, payload }]).
function makeDb(fixtures = {}) {
  const { db, writes } = fakeDb(fixtures)
  db.writes = writes.all
  return db
}

describe('reclassifyAllContacts', () => {
  it('rejects when locationId missing', async () => {
    const { db } = fakeDb()
    const out = await reclassifyAllContacts(db, {})
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/locationId/)
  })

  it('handles a location with zero contacts', async () => {
    const { db, writes } = fakeDb({ contacts: [], deals: [] })
    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.ok).toBe(true)
    expect(out.contacts_seen).toBe(0)
    expect(out.deals_moved).toBe(0)
    expect(writes.dealUpdates).toHaveLength(0)
    // Audit row opened + closed (status=success).
    expect(writes.runInsert).toMatchObject({ source: 'cron', dry_run: false })
    expect(writes.runUpdates.at(-1)).toMatchObject({ status: 'success', contacts_seen: 0 })
  })

  it('dry-run computes moves but writes nothing', async () => {
    // Freshly-converted member whose deal is still parked in new_lead
    // should move to 'converted' (converted_at 10d ago, inside the
    // 60d window). Exercises the FUNNEL.1 converted_at read — without
    // it the classifier would say 'member' instead.
    const contacts = [{
      id: 'c1', name: 'Member A', email: 'a@x.com',
      glofox_membership_status: 'member',
      converted_at: isoDaysAgo(10),
      recent_bookings: [attendedBooking(12), attendedBooking(5)],
      last_attended_at: isoDaysAgo(5),
      joined_at: isoDaysAgo(40), created_at: isoDaysAgo(40),
      trial_credits_remaining: null,
    }]
    const deals = [{ id: 'd1', contact_id: 'c1', stage_id: 'stage-new' }]
    const { db, writes } = fakeDb({ contacts, deals })

    const out = await reclassifyAllContacts(db, { locationId: 'loc-1', dryRun: true })
    expect(out.ok).toBe(true)
    expect(out.deals_moved).toBe(1)
    expect(out.movement_matrix).toHaveProperty('new_lead')
    expect(out.movement_matrix.new_lead).toEqual({ converted: 1 })
    expect(out.samples).toHaveLength(1)
    // No DB writes on dry-run — not even the audit row.
    expect(writes.runInsert).toBeNull()
    expect(writes.dealUpdates).toHaveLength(0)
  })

  it('groups moves by target stage and bulk-UPDATEs once per stage', async () => {
    // Three contacts: two long-since-converted members should land in
    // 'member' (converted_at outside / never inside the 60d window),
    // one ex_member in 'dormant'. Both member deals are currently
    // parked in 'converted'.
    const contacts = [
      {
        id: 'c1', name: 'A', email: 'a@x.com',
        glofox_membership_status: 'member',
        converted_at: isoDaysAgo(120), // aged past the 60d Converted window
        recent_bookings: [attendedBooking(3)],
        last_attended_at: isoDaysAgo(3),
        joined_at: isoDaysAgo(180), created_at: isoDaysAgo(180),
      },
      {
        id: 'c2', name: 'B', email: 'b@x.com',
        glofox_membership_status: 'member',
        converted_at: null, // pre-existing member, never stamped
        recent_bookings: [attendedBooking(5)],
        last_attended_at: isoDaysAgo(5),
        joined_at: isoDaysAgo(200), created_at: isoDaysAgo(200),
      },
      {
        id: 'c3', name: 'C', email: 'c@x.com',
        glofox_membership_status: 'ex_member',
        converted_at: isoDaysAgo(700),
        recent_bookings: [attendedBooking(400)],
        last_attended_at: isoDaysAgo(400),
        joined_at: isoDaysAgo(800), created_at: isoDaysAgo(800),
      },
    ]
    const deals = [
      { id: 'd1', contact_id: 'c1', stage_id: 'stage-converted' },
      { id: 'd2', contact_id: 'c2', stage_id: 'stage-converted' },
      { id: 'd3', contact_id: 'c3', stage_id: 'stage-member' }, // wrong: should be dormant
    ]
    const { db, writes } = fakeDb({ contacts, deals })

    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.ok).toBe(true)
    expect(out.contacts_seen).toBe(3)
    expect(out.deals_moved).toBe(3)
    // Two bulk UPDATEs — one for stage-member (2 deals), one for stage-dormant (1).
    expect(writes.dealUpdates).toHaveLength(2)
    const memberUpdate = writes.dealUpdates.find((u) => u.fields.stage_id === 'stage-member')
    const dormantUpdate = writes.dealUpdates.find((u) => u.fields.stage_id === 'stage-dormant')
    expect(memberUpdate.ids.sort()).toEqual(['d1', 'd2'])
    expect(dormantUpdate.ids).toEqual(['d3'])
    // Audit closed with success.
    expect(writes.runUpdates.at(-1)).toMatchObject({
      status: 'success', contacts_seen: 3, deals_moved: 3, deals_unchanged: 0,
    })
  })

  it('creates a deal for a contact with no open deal', async () => {
    // Fresh lead (joined 5d ago, 0 classes attended) with no deal row
    // yet → orchestrator creates one in new_lead.
    const contacts = [{
      id: 'c1', name: 'New Lead', email: 'nl@x.com',
      glofox_membership_status: null,
      converted_at: null, recent_bookings: [],
      last_attended_at: null,
      joined_at: isoDaysAgo(5), created_at: isoDaysAgo(5),
      trial_credits_remaining: null,
    }]
    const { db, writes } = fakeDb({ contacts, deals: [] })
    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.ok).toBe(true)
    expect(out.deals_created).toBe(1)
    expect(writes.dealInserts).toHaveLength(1)
    expect(writes.dealInserts[0]).toMatchObject({
      contact_id: 'c1', location_id: 'loc-1', status: 'open',
      stage_id: 'stage-new',
      // PIPELINES.5 — the create path is the DANGEROUS one. Step 4 above reads
      // deals with `.in('pipeline_id', …)` and SQL IN never matches NULL, so a
      // deal created here without a board is invisible to the next run, which
      // sees this contact as deal-less and creates ANOTHER — every night, for
      // every new lead.
      pipeline_id: 'p-acq',
    })
  })

  it('counts unchanged when classifier matches current stage', async () => {
    // Mid-trial lead (2 classes attended, active) already in
    // second_class, classifier agrees → unchanged. Exercises the
    // FUNNEL.1 recent_bookings attended count — without it the
    // nightly run would see attended≈0 and drag the deal back.
    const contacts = [{
      id: 'c1', name: 'Trial Lead', email: 'tl@x.com',
      glofox_membership_status: null,
      converted_at: null,
      recent_bookings: [attendedBooking(10), attendedBooking(3)],
      last_attended_at: isoDaysAgo(3),
      joined_at: isoDaysAgo(20), created_at: isoDaysAgo(20),
    }]
    const deals = [{ id: 'd1', contact_id: 'c1', stage_id: 'stage-second' }]
    const { db, writes } = fakeDb({ contacts, deals })

    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.ok).toBe(true)
    expect(out.deals_unchanged).toBe(1)
    expect(out.deals_moved).toBe(0)
    expect(writes.dealUpdates).toHaveLength(0) // no UPDATE issued
  })
})

describe('PIPELINES.3 — per-pipeline orchestration', () => {
  // THE test of this whole change. A manual board the classifier can see is a
  // board whose every staff move is reverted overnight — the exact failure
  // FUNNEL.1 removed drag-drop to prevent.
  it('never reads or writes a manual pipeline', async () => {
    const db = makeDb({
      pipelines: [
        { id: 'p-manual', location_id: 'loc-1', key: 'waitlist', module: null, mode: 'manual', enabled: true, is_primary: true },
      ],
      stages: [{ id: 's-1', slug: 'waitlist_new_enquiry', pipeline_id: 'p-manual' }],
      contacts: [{ id: 'c-1', name: 'Ada', glofox_membership_status: null }],
      deals: [{ id: 'd-1', contact_id: 'c-1', stage_id: 's-1', pipeline_id: 'p-manual', status: 'open' }],
    })

    const res = await reclassifyAllContacts(db, { locationId: 'loc-1', dryRun: true })

    expect(res.ok).toBe(true)
    expect(res.deals_moved).toBe(0)
    expect(res.pipelines_skipped).toContain('waitlist')
    expect(db.writes.filter((w) => w.table === 'deals')).toHaveLength(0)
  })

  it('skips a derived pipeline whose module is not registered, and reports it', async () => {
    const db = makeDb({
      pipelines: [
        { id: 'p-ret', location_id: 'loc-1', key: 'returning', module: 'returning', mode: 'derived', enabled: true, is_primary: false },
      ],
      stages: [{ id: 's-r', slug: 'returning_booked', pipeline_id: 'p-ret' }],
      contacts: [{ id: 'c-1', name: 'Ada' }],
      deals: [],
    })

    const res = await reclassifyAllContacts(db, { locationId: 'loc-1', dryRun: true })

    expect(res.ok).toBe(true)
    expect(res.pipelines_skipped).toContain('returning')
  })

  it('skips a disabled pipeline', async () => {
    const db = makeDb({
      pipelines: [
        { id: 'p-off', location_id: 'loc-1', key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: false, is_primary: true },
      ],
      stages: [{ id: 's-1', slug: 'new_lead', pipeline_id: 'p-off' }],
      contacts: [{ id: 'c-1', name: 'Ada' }],
      deals: [],
    })

    const res = await reclassifyAllContacts(db, { locationId: 'loc-1', dryRun: true })

    expect(res.contacts_seen).toBe(0)
    expect(res.deals_created).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// HATCHPIPE.2 — un1t.online-input boards (Hatch) and the dry run of a
// disabled board.
// ---------------------------------------------------------------------------

/**
 * A fake that records EVERY call: one entry per db.from(table), holding the
 * table and each chained method with its arguments. Run timestamps in the
 * audit close are replaced so the log is deterministic. SELECT filters apply
 * as in fakeDb (a filter on a column a fixture row lacks is ignored).
 */
function recordingDb(fixtures = {}, { errors = {}, insertErrors = {}, updateErrors = {}, matchUpdates = [] } = {}) {
  const calls = []
  const norm = (v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = { ...v }
      if ('finished_at' in o) o.finished_at = '<iso>'
      if ('duration_ms' in o) o.duration_ms = '<ms>'
      return o
    }
    return v
  }
  function chain(table) {
    const entry = [table]
    calls.push(entry)
    let op = 'select'
    const filters = []
    const isFilters = [] // PIPEBUILD.5c: read only by matchUpdates
    const c = {}
    for (const m of ['select', 'eq', 'in', 'is', 'order', 'range', 'single', 'maybeSingle', 'limit', 'gte', 'update', 'insert', 'upsert']) {
      c[m] = (...args) => {
        entry.push([m, ...args.map(norm)])
        if (m === 'update' || m === 'insert' || m === 'upsert') op = m
        if ((m === 'single' || m === 'maybeSingle') && op === 'select') op = 'single'
        if (m === 'eq') filters.push({ op: 'eq', col: args[0], val: args[1] })
        if (m === 'in') filters.push({ op: 'in', col: args[0], vals: args[1] })
        if (m === 'is') isFilters.push({ col: args[0], val: args[1] })
        return c
      }
    }
    const applyFilters = (rows) => rows.filter((row) => filters.every((f) => {
      if (!Object.prototype.hasOwnProperty.call(row, f.col)) return true
      return f.op === 'in' ? f.vals.includes(row[f.col]) : row[f.col] === f.val
    }))
    c.then = (resolve) => {
      // PIPE3 — a table named in `errors` fails every read, like a 500.
      if (errors[table] && op !== 'insert' && op !== 'update' && op !== 'upsert') {
        return resolve({ data: null, error: { message: errors[table] } })
      }
      if (op === 'insert') {
        // PIPEBUILD.3d — insertErrors[table](row) answers a message to fail that insert.
        const insertArg = entry.find((x) => Array.isArray(x) && x[0] === 'insert')?.[1]
        const insertFail = typeof insertErrors[table] === 'function' ? insertErrors[table](insertArg) : null
        if (insertFail) return resolve({ data: null, error: { message: insertFail } })
        return resolve({ data: table === 'pipeline_classification_runs' ? { id: 'run-1' } : null, error: null })
      }
      // PIPEBUILD.5c — updateErrors[table] (a message) fails every UPDATE on it.
      if (op === 'update' && updateErrors[table]) return resolve({ data: null, error: { message: updateErrors[table] } })
      // PIPEBUILD.5c — a table in matchUpdates answers an UPDATE … .select('id')
      // with the fixture rows EVERY filter matches (a column the row lacks
      // matches nothing), as a guarded write against the live row would.
      if (op === 'update' && matchUpdates.includes(table) && entry.some((x) => Array.isArray(x) && x[0] === 'select')) {
        const hit = (fixtures[table] || []).filter((row) => filters.every((f) => Object.prototype.hasOwnProperty.call(row, f.col)
          && (f.op === 'in' ? f.vals.includes(row[f.col]) : row[f.col] === f.val))
          && isFilters.every((f) => (row[f.col] ?? null) === f.val))
        return resolve({ data: hit.map((row) => ({ id: row.id })), error: null })
      }
      // An UPDATE … .select('id') answers the ids it matched, as PostgREST does
      // (PIPE3: the duplicate-deal and leave-board closes count those rows).
      if (op === 'update' && entry.some((x) => Array.isArray(x) && x[0] === 'select')) {
        const inF = filters.find((f) => f.op === 'in' && f.col === 'id')
        const eqF = filters.find((f) => f.op === 'eq' && f.col === 'id')
        const ids = inF ? inF.vals : (eqF ? [eqF.val] : [])
        return resolve({ data: ids.map((id) => ({ id })), error: null })
      }
      if (op === 'update' || op === 'upsert') return resolve({ data: null, error: null })
      const rows = applyFilters(fixtures[table] || [])
      if (op === 'single') return resolve({ data: rows[0] ?? null, error: null })
      return resolve({ data: rows, error: null })
    }
    return c
  }
  const db = { from: (t) => chain(t) }
  const tables = () => calls.map((e) => e[0])
  const writesTo = (table) => calls.filter((e) => e[0] === table && e.some((x) => Array.isArray(x) && (x[0] === 'update' || x[0] === 'insert' || x[0] === 'upsert')))
  const argOf = (entry, method) => entry.find((x) => Array.isArray(x) && x[0] === method)
  return { db, calls, tables, writesTo, argOf }
}

const ISO_BASE = Date.parse('2026-10-01T00:00:00Z')
const isoBefore = (d) => new Date(ISO_BASE - d * 86_400_000).toISOString()

describe('HATCHPIPE.2 — contacts-input path is unchanged', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  it('Stillorgan (contacts-input board): exact from() call sequence and writes unchanged; membershipReadsFor never called; result has input_source "contacts"', async () => {
    // Recorded against the orchestrator BEFORE HATCHPIPE.2 (b31dd1fd): the
    // same fixture, the same calls in the same order, the same payloads
    // (PACKCONVERT.1 added the one offer_purchases read after the contacts).
    const { db, calls } = recordingDb({
      pipelines: [
        { id: 'p-acq', location_id: 'loc-st', key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
        { id: 'p-ret', location_id: 'loc-st', key: 'returning', module: 'returning', mode: 'derived', enabled: true, is_primary: false },
      ],
      pipeline_stages: [
        { id: 's-new', slug: 'new_lead', pipeline_id: 'p-acq' },
        { id: 's-dormant', slug: 'dormant', pipeline_id: 'p-acq' },
        { id: 's-member', slug: 'member', pipeline_id: 'p-acq' },
      ],
      contacts: [
        { id: 'c-1', name: 'A', email: null, glofox_membership_status: 'ex_member', last_attended_at: isoBefore(400), joined_at: isoBefore(800), created_at: isoBefore(800), recent_bookings: [] },
        { id: 'c-2', name: null, email: null, glofox_membership_status: null, joined_at: new Date().toISOString(), created_at: new Date().toISOString(), recent_bookings: [] },
      ],
      deals: [{ id: 'd-1', contact_id: 'c-1', stage_id: 's-member', pipeline_id: 'p-acq', status: 'open' }],
    })

    const out = await reclassifyAllContacts(db, { locationId: 'loc-st', source: 'cron', userId: 'u-1' })

    expect(calls).toEqual([
      ['pipeline_classification_runs',
        ['insert', { location_id: 'loc-st', source: 'cron', dry_run: false, status: 'running', created_by: 'u-1' }],
        ['select', 'id'], ['single']],
      ['pipelines',
        ['select', 'id, key, module, mode, enabled, is_primary, board_type, config, priority, baseline_at, updated_at'], // PIPEBUILD.3d: the board settings ride along
        ['eq', 'location_id', 'loc-st']], // PIPEBUILD.5o: every board is read; the switched-on ones run (in memory)
      ['pipeline_stages',
        ['select', 'id, slug, pipeline_id'],
        ['eq', 'location_id', 'loc-st'], ['in', 'pipeline_id', ['p-acq']]],
      ['contacts',
        ['select', 'id, name, email, glofox_membership_status, glofox_membership_state, glofox_membership_expiry, last_attended_at, total_attended_7d, total_attended_30d, last_payment_at, joined_at, created_at, trial_credits_remaining, recent_bookings, converted_at, pack_customer_at, pipeline_dismissed_at, gympass_member_id, last_lead_source_at'],
        ['eq', 'location_id', 'loc-st'], ['order', 'id', { ascending: true }], ['range', 0, 999]],
      // STUDIOLINKED.1 — the links that bring in contacts filed at another studio (none here).
      ['contact_studios', ['select', 'contact_id'], ['eq', 'location_id', 'loc-st'], ['eq', 'status', 'active'], ['order', 'contact_id', { ascending: true }], ['range', 0, 999]],
      // PACKCONVERT.1 — the class packs bought here, one read per run (none here).
      ['offer_purchases', ['select', 'id, contact_id, paid_at, sale_offers!inner(category)'], ['eq', 'location_id', 'loc-st'], ['eq', 'state', 'paid'], ['order', 'id', { ascending: true }], ['range', 0, 999]],
      ['deals',
        // PIPE3 — pipeline_id joined the read (a cross-board move must know the board it leaves).
        ['select', 'id, contact_id, stage_id, pipeline_id'],
        ['eq', 'location_id', 'loc-st'], ['eq', 'status', 'open'], ['in', 'pipeline_id', ['p-acq']],
        ['order', 'id', { ascending: true }], ['range', 0, 999]],
      ['deals', ['update', { stage_id: 's-dormant' }], ['in', 'id', ['d-1']]],
      ['deals', ['insert', { title: 'Glofox member', contact_id: 'c-2', stage_id: 's-new', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' }]],
      ['pipeline_classification_runs',
        ['update', {
          status: 'success', contacts_seen: 2, deals_moved: 1, deals_unchanged: 0, deals_created: 1, errors: 0,
          movement_matrix: { member: { dormant: 1 }, '': { new_lead: 1 } },
          samples: [{ contact_id: 'c-1', contact_name: 'A', from_slug: 'member', to_slug: 'dormant' }],
          finished_at: '<iso>', duration_ms: '<ms>',
        }],
        ['eq', 'id', 'run-1']],
    ])
    expect(membershipReadsFor).not.toHaveBeenCalled()
    expect(loadActiveElsewhere).toHaveBeenCalledWith(db, 'loc-st') // PIPEEXCL.2: the Glofox board reads the rule too
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', deals_moved: 1, deals_created: 1, pipelines_skipped: ['returning'], deals_left_board: 0, creates_withheld: 0, other_studio_check: 'ok' })
    expect(out).not.toHaveProperty('unlinked')
    expect(out).not.toHaveProperty('stage_histogram') // dry runs only
  })
})

// Hatch: an enabled acquisition board on the un1t.online module, and the
// manual waitlist board beside it.
const HATCH = 'loc-hatch'
const HATCH_PIPELINES = [
  { id: 'p-h-acq', location_id: HATCH, key: 'acquisition', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: false },
  { id: 'p-h-wait', location_id: HATCH, key: 'waitlist', module: null, mode: 'manual', enabled: true, is_primary: true },
]
const HATCH_STAGES = [
  { id: 'h-new', slug: 'new_lead', pipeline_id: 'p-h-acq', location_id: HATCH },
  { id: 'h-first', slug: 'first_class', pipeline_id: 'p-h-acq', location_id: HATCH },
  { id: 'h-member', slug: 'member', pipeline_id: 'p-h-acq', location_id: HATCH },
  { id: 'h-dormant', slug: 'dormant', pipeline_id: 'p-h-acq', location_id: HATCH },
  { id: 'h-wait-new', slug: 'waitlist_new_enquiry', pipeline_id: 'p-h-wait', location_id: HATCH },
]
// Classifier inputs as pipelineInputs shapes them (field names are the
// classifier's vocabulary, not contacts columns).
const leadSnap = () => ({ glofox_membership_status: 'lead', recent_bookings: [], joined_at: new Date(Date.now() - 2 * 86_400_000).toISOString() })
const memberSnap = () => ({ glofox_membership_status: 'member', converted_at: isoBefore(200), recent_bookings: [attendedBooking(3)], last_attended_at: isoBefore(3), joined_at: isoBefore(300) })

function hatchInputs({ contacts, snapshots, evidence, unlinked = 2, skipped = 1 }) {
  return {
    success: true,
    data: { contacts, snapshots: new Map(snapshots), ...(evidence ? { evidence: new Map(evidence) } : {}), unlinked, skipped_no_contact: skipped },
  }
}

function seamWith(pipelineInputs, over = {}) {
  vi.mocked(membershipReadsFor).mockResolvedValue({
    source: 'un1t_online', label: 'un1t.online', state: 'configured', reads: { pipelineInputs }, error: null, capabilities: {}, ...over,
  })
}

describe('HATCHPIPE.2 — un1t.online-input boards', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  it('un1t location: uses pipelineInputs, never selects from contacts, issues no contacts write, creates deals titled from name or "Member"', async () => {
    const pipelineInputs = vi.fn().mockResolvedValue(hatchInputs({
      contacts: [
        { id: 'c-bea', name: 'Bea', email: 'bea@example.test', location_id: HATCH },
        { id: 'c-anon', name: null, email: null, location_id: HATCH },
        { id: 'c-mail', name: null, email: 'mail@example.test', location_id: HATCH },
      ],
      snapshots: [['c-bea', memberSnap()], ['c-anon', leadSnap()], ['c-mail', leadSnap()]],
    }))
    seamWith(pipelineInputs)
    const { db, tables, writesTo, argOf } = recordingDb({
      pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [],
    })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    expect(membershipReadsFor).toHaveBeenCalledWith(db, HATCH)
    expect(pipelineInputs).toHaveBeenCalledTimes(1)
    expect(pipelineInputs.mock.calls[0][0]).toBe(db)
    expect(pipelineInputs.mock.calls[0][1]).toBe(HATCH)
    expect(typeof pipelineInputs.mock.calls[0][2].now).toBe('number')
    expect(tables()).not.toContain('contacts')
    expect(writesTo('contacts')).toHaveLength(0)

    const inserts = writesTo('deals').map((e) => argOf(e, 'insert')[1])
    expect(inserts.map((r) => [r.contact_id, r.title, r.stage_id])).toEqual([
      ['c-bea', 'Bea', 'h-member'],
      ['c-anon', 'Member', 'h-new'],
      ['c-mail', 'mail@example.test', 'h-new'],
    ])
    expect(out).toMatchObject({
      ok: true, input_source: 'un1t_online', contacts_seen: 3, deals_created: 3, errors: 0,
      unlinked: 2, skipped_no_contact: 1,
    })
  })

  it('un1t location: dual-studio contact gets a deal with location_id = Hatch and pipeline_id = Hatch acquisition', async () => {
    // The contact lives at Stillorgan and already holds a Stillorgan
    // acquisition deal; Hatch gets its own deal, and Stillorgan's is untouched.
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-dual', name: 'Dual', email: null, location_id: 'loc-st' }],
      snapshots: [['c-dual', leadSnap()]],
    })))
    const { db, writesTo, argOf } = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: HATCH_STAGES,
      deals: [{ id: 'd-st', contact_id: 'c-dual', stage_id: 's-st-member', pipeline_id: 'p-st-acq', location_id: 'loc-st', status: 'open' }],
    })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    const dealWrites = writesTo('deals')
    expect(dealWrites).toHaveLength(1)
    expect(argOf(dealWrites[0], 'insert')[1]).toEqual({
      title: 'Dual', contact_id: 'c-dual', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open',
    })
    expect(out.deals_created).toBe(1)
  })

  // REBOOK.1 — a lead who booked and never came moves to Rebook, and the card
  // gets its timeline note (landed moves and creates only, never a dry run).
  it('a cancelled-and-never-came lead moves to Rebook and gets a note; a new one is created there with one', async () => {
    const { writeRebookNotes } = await import('./pipeline-rebook-notes.js')
    vi.mocked(writeRebookNotes).mockClear()
    const cancelled = () => ({ ...leadSnap(), recent_bookings: [{ attended: false, status: 'CANCELLED', time_start: Math.floor((Date.now() - 3600_000) / 1000) }] })
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [
        { id: 'c-conall', name: 'Conall', email: null, location_id: HATCH },
        { id: 'c-new', name: 'New', email: null, location_id: HATCH },
      ],
      snapshots: [['c-conall', cancelled()], ['c-new', cancelled()]],
    })))
    const { db, writesTo, argOf } = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: [...HATCH_STAGES, { id: 'h-rebook', slug: 'rebook', pipeline_id: 'p-h-acq', location_id: HATCH }],
      deals: [{ id: 'd-conall', contact_id: 'c-conall', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
    })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    const patches = writesTo('deals').map((e) => argOf(e, 'update')?.[1]).filter(Boolean)
    expect(patches).toContainEqual({ stage_id: 'h-rebook' })
    const inserts = writesTo('deals').map((e) => argOf(e, 'insert')?.[1]).filter(Boolean)
    expect(inserts.map((r) => [r.contact_id, r.stage_id])).toEqual([['c-new', 'h-rebook']])
    expect(out).toMatchObject({ ok: true, errors: 0 })
    expect(writeRebookNotes).toHaveBeenCalledTimes(1)
    const [, args] = vi.mocked(writeRebookNotes).mock.calls[0]
    expect(args.locationId).toBe(HATCH)
    expect(args.landed).toEqual(expect.arrayContaining([{ contact_id: 'c-conall', deal_id: 'd-conall' }, { contact_id: 'c-new' }]))
  })

  it('a dry run writes no Rebook note', async () => {
    const { writeRebookNotes } = await import('./pipeline-rebook-notes.js')
    vi.mocked(writeRebookNotes).mockClear()
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-new', name: 'New', email: null, location_id: HATCH }],
      snapshots: [['c-new', { ...leadSnap(), recent_bookings: [{ attended: false, status: 'NO_SHOW', time_start: Math.floor((Date.now() - 86_400_000) / 1000) }] }]],
    })))
    const { db } = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: [...HATCH_STAGES, { id: 'h-rebook', slug: 'rebook', pipeline_id: 'p-h-acq', location_id: HATCH }],
      deals: [],
    })
    await reclassifyAllContacts(db, { locationId: HATCH, dryRun: true })
    expect(writeRebookNotes).not.toHaveBeenCalled()
  })

  it('a contact with no snapshot is counted as an error, not classified', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-x', name: 'X', email: null, location_id: HATCH }],
      snapshots: [],
    })))
    const { db, writesTo } = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    expect(out).toMatchObject({ ok: true, errors: 1, deals_created: 0 })
    expect(writesTo('deals')).toHaveLength(0)
  })

  const expectSkipped = (out, { db: rec, reason, state, source = 'un1t_online', err }) => {
    expect(out.ok).toBe(false)
    expect(out.error).toBe(`un1t inputs unavailable: ${reason}`)
    expect(out.input_source).toBe('un1t_online')
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(rec.tables()).not.toContain('contacts')
    const close = rec.calls.filter((e) => e[0] === 'pipeline_classification_runs').at(-1)
    expect(rec.argOf(close, 'update')[1]).toMatchObject({ status: 'failed', error_message: `un1t inputs unavailable: ${reason}` })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'inputs unavailable', { locationId: HATCH, source, state, reason, ...(err ? { err } : {}) })
  }

  it('state unknown → audit row failed "un1t inputs unavailable: unknown", no deal write', async () => {
    seamWith(undefined, { state: 'unknown', reads: null })
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expectSkipped(out, { db: rec, reason: 'unknown', state: 'unknown' })
  })

  it('unconfigured un1t → skipped the same way', async () => {
    seamWith(undefined, { state: 'unconfigured', reads: null })
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expectSkipped(out, { db: rec, reason: 'unconfigured', state: 'unconfigured' })
  })

  it('pipelineInputs { success:false } → skipped the same way', async () => {
    seamWith(vi.fn().mockResolvedValue({ success: false, error: 'boom' }))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expectSkipped(out, { db: rec, reason: 'read_failed', state: 'configured', err: 'boom' })
  })

  it('a pipelineInputs that throws is skipped the same way', async () => {
    seamWith(vi.fn().mockRejectedValue(new Error('socket hang up')))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expectSkipped(out, { db: rec, reason: 'read_failed', state: 'configured', err: 'socket hang up' })
  })

  it('a long adapter error is cut to 200 characters in the log', async () => {
    seamWith(vi.fn().mockResolvedValue({ success: false, error: 'x'.repeat(5000) }))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    await reclassifyAllContacts(rec.db, { locationId: HATCH })
    const call = vi.mocked(logWarn).mock.calls.find((c) => c[1] === 'inputs unavailable')
    expect(call[2].err).toBe('x'.repeat(200))
  })

  it('a membershipReadsFor that throws logs a bounded cause and skips the run', async () => {
    vi.mocked(membershipReadsFor).mockRejectedValue(new Error('y'.repeat(5000)))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: false, error: 'un1t inputs unavailable: unknown' })
    const call = vi.mocked(logWarn).mock.calls.find((c) => c[1] === 'inputs unavailable')
    expect(call[2]).toMatchObject({ locationId: HATCH, state: 'unknown', reason: 'unknown', err: 'y'.repeat(200) })
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('a configured seam on another source is skipped too, never read from contacts', async () => {
    seamWith(vi.fn(), { source: 'glofox' })
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expectSkipped(out, { db: rec, reason: 'source_mismatch', state: 'configured', source: 'glofox' })
  })

  it('a location with a contacts board and a un1t board refuses the un1t board (mixed_input_sources) and runs the contacts board', async () => {
    const { db, tables, argOf, calls } = recordingDb({
      pipelines: [
        { id: 'p-acq', location_id: 'loc-1', key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
        { id: 'p-un1t', location_id: 'loc-1', key: 'acquisition_hatch', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: false },
      ],
      pipeline_stages: STAGES,
      contacts: [{ id: 'c1', name: 'L', email: null, glofox_membership_status: null, joined_at: isoDaysAgo(2), created_at: isoDaysAgo(2), recent_bookings: [] }],
      deals: [],
    })

    const out = await reclassifyAllContacts(db, { locationId: 'loc-1', dryRun: true })

    expect(membershipReadsFor).not.toHaveBeenCalled()
    expect(tables()).toContain('contacts')
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', deals_created: 1 })
    expect(out.pipelines_skipped).toContain('acquisition_hatch')
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({
      key: 'acquisition_hatch', locationId: 'loc-1', reason: 'mixed_input_sources',
    }))
    // The un1t board's stages and deals are not read either.
    const stagesCall = calls.find((e) => e[0] === 'pipeline_stages')
    expect(argOf(stagesCall, 'in')).toEqual(['in', 'pipeline_id', ['p-acq']])
  })

  it('a pipelines row naming an unregistered module is skipped and reported', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-bea', name: 'Bea', email: null, location_id: HATCH }],
      snapshots: [['c-bea', leadSnap()]],
    })))
    const { db } = recordingDb({
      pipelines: [...HATCH_PIPELINES, { id: 'p-h-x', location_id: HATCH, key: 'mystery', module: 'acquisition_v9', mode: 'derived', enabled: true, is_primary: false }],
      pipeline_stages: HATCH_STAGES,
      deals: [],
    })

    const out = await reclassifyAllContacts(db, { locationId: HATCH, dryRun: true })

    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', deals_created: 1 })
    expect(out.pipelines_skipped).toEqual(expect.arrayContaining(['waitlist', 'mystery']))
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'no board module registered', { key: 'mystery', module: 'acquisition_v9', locationId: HATCH })
  })

  it('the manual waitlist board is never read or written on the un1t path', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-bea', name: 'Bea', email: null, location_id: HATCH }],
      snapshots: [['c-bea', memberSnap()]],
    })))
    const { db, calls, writesTo, argOf } = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: HATCH_STAGES,
      deals: [
        { id: 'd-wait', contact_id: 'c-bea', stage_id: 'h-wait-new', pipeline_id: 'p-h-wait', location_id: HATCH, status: 'open' },
        { id: 'd-acq', contact_id: 'c-bea', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
      ],
    })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    const stagesCall = calls.find((e) => e[0] === 'pipeline_stages')
    expect(argOf(stagesCall, 'in')).toEqual(['in', 'pipeline_id', ['p-h-acq']])
    const dealsRead = calls.find((e) => e[0] === 'deals' && argOf(e, 'select'))
    expect(argOf(dealsRead, 'in')).toEqual(['in', 'pipeline_id', ['p-h-acq']])
    const dealWrites = writesTo('deals')
    expect(dealWrites).toHaveLength(1)
    expect(argOf(dealWrites[0], 'update')[1]).toEqual({ stage_id: 'h-member' })
    expect(argOf(dealWrites[0], 'in')).toEqual(['in', 'id', ['d-acq']])
    expect(out).toMatchObject({ ok: true, deals_moved: 1, deals_created: 0 })
    expect(out.pipelines_skipped).toContain('waitlist')
  })
})

// OPENCARD.1 — every open card on a un1t.online studio's running boards is
// placed. The pass reads the open deals FIRST and tells the read who holds a
// card, so the people it answers include them all (the read's half is in
// un1t-online.test.js; both halves together in pipeline-reclassify.open-cards.test.js).
describe('OPENCARD.1 — the un1t.online pass names its card holders', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  const robin = () => hatchInputs({
    contacts: [{ id: 'c-robin', name: 'Robin', email: null, location_id: HATCH }],
    snapshots: [['c-robin', leadSnap()]],
  })
  const card = (id, contactId, over = {}) => ({
    id, contact_id: contactId, stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open',
    created_at: '2026-12-01T10:00:00.000Z', ...over,
  })
  const dealReads = (rec) => rec.calls.filter((e) => e[0] === 'deals' && !e.some((x) => Array.isArray(x) && (x[0] === 'update' || x[0] === 'insert')))

  it('reads the open deals once, before the inputs, and hands the read every holder with their newest card\'s opening', async () => {
    const pipelineInputs = vi.fn().mockResolvedValue(robin())
    seamWith(pipelineInputs)
    const rec = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: HATCH_STAGES,
      deals: [
        card('d-robin', 'c-robin'),
        // two open cards of one person: the newest opening is the one handed over
        card('d-casey-old', 'c-casey', { created_at: '2026-11-01T10:00:00.000Z' }),
        card('d-casey-new', 'c-casey', { created_at: '2026-12-07T10:00:00.000Z' }),
        card('d-morgan', 'c-morgan', { created_at: null }),
        // no contact on the card: nobody to name
        card('d-nobody', null),
        // a manual board's card is never read, so its holder is never named
        card('d-kit', 'c-kit', { stage_id: 'h-wait-new', pipeline_id: 'p-h-wait' }),
      ],
    })

    await reclassifyAllContacts(rec.db, { locationId: HATCH })

    expect(pipelineInputs).toHaveBeenCalledTimes(1)
    const { cardHolders } = pipelineInputs.mock.calls[0][2]
    expect(cardHolders).toBeInstanceOf(Map)
    expect([...cardHolders]).toEqual([
      ['c-robin', '2026-12-01T10:00:00.000Z'],
      ['c-casey', '2026-12-07T10:00:00.000Z'],
      ['c-morgan', null],
    ])
    // ONE read of deals: the rows that named the holders are the rows that place
    // the cards, so a card closed in between can never come back as a new deal.
    const reads = dealReads(rec)
    expect(reads).toHaveLength(1)
    expect(rec.argOf(reads[0], 'select')).toEqual(['select', 'id, contact_id, stage_id, pipeline_id, created_at'])
    expect(rec.argOf(reads[0], 'in')).toEqual(['in', 'pipeline_id', ['p-h-acq']])
    expect(rec.tables().indexOf('deals')).toBeLessThan(rec.tables().indexOf('pipeline_stages'))
  })

  it('a dry run names them too', async () => {
    const pipelineInputs = vi.fn().mockResolvedValue(robin())
    seamWith(pipelineInputs)
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [card('d-robin', 'c-robin'), card('d-casey', 'c-casey')] })
    await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect([...pipelineInputs.mock.calls[0][2].cardHolders.keys()]).toEqual(['c-robin', 'c-casey'])
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('a card holder the read answers is placed like anyone else, and is never given a second deal', async () => {
    // The read answers whoever it was told holds a card (here: both), Casey Cold.
    seamWith(vi.fn().mockImplementation(async (_db, _loc, { cardHolders }) => hatchInputs({
      contacts: [...cardHolders.keys()].map((id) => ({ id, name: id, email: null, location_id: id === 'c-casey' ? 'loc-st' : HATCH })),
      snapshots: [...cardHolders.keys()].map((id) => [id, id === 'c-casey' ? { ...leadSnap(), pipeline_dismissed_at: new Date().toISOString() } : leadSnap()]),
    })))
    const rec = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: [...HATCH_STAGES, { id: 'h-cold', slug: 'cold_lead', pipeline_id: 'p-h-acq', location_id: HATCH }],
      deals: [card('d-robin', 'c-robin'), card('d-casey', 'c-casey')],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, errors: 0, contacts_seen: 2, deals_moved: 1, deals_unchanged: 1, deals_created: 0 })
    expect(out.deals_unplaced).toBeUndefined()
    const writes = rec.writesTo('deals')
    expect(writes).toHaveLength(1)
    expect(rec.argOf(writes[0], 'update')[1]).toEqual({ stage_id: 'h-cold' })
    expect(rec.argOf(writes[0], 'in')).toEqual(['in', 'id', ['d-casey']])
    expect(logWarn).not.toHaveBeenCalledWith('pipeline-reclassify', 'open deals outside the pass', expect.anything())
  })

  it('a move of someone answered from a gone account starts no follow-up; the same move by anyone else does', async () => {
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    seamWith(vi.fn().mockResolvedValue({
      success: true,
      data: {
        contacts: [
          { id: 'c-jamie', name: 'Jamie', email: null, location_id: HATCH },
          { id: 'c-alex', name: 'Alex', email: null, location_id: HATCH },
        ],
        snapshots: new Map([['c-jamie', memberSnap()], ['c-alex', memberSnap()]]),
        unlinked: 0,
        skipped_no_contact: 0,
        // un1t.online no longer returns Jamie's account
        account_gone: new Set(['c-jamie']),
      },
    }))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [card('d-jamie', 'c-jamie'), card('d-alex', 'c-alex')] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    // both cards are placed (one write, both ids)
    expect(out).toMatchObject({ ok: true, errors: 0, deals_moved: 2 })
    const writes = rec.writesTo('deals')
    expect(writes).toHaveLength(1)
    expect(rec.argOf(writes[0], 'in')).toEqual(['in', 'id', ['d-jamie', 'd-alex']])
    // one follow-up starts
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([['c-alex', 'new_lead', 'member', { locationId: HATCH }]])
  })

  it('an answer that names nobody in account_gone (or carries none) fires as before', async () => {
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-alex', name: 'Alex', email: null, location_id: HATCH }],
      snapshots: [['c-alex', memberSnap()]],
    })))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [card('d-alex', 'c-alex')] })
    await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([['c-alex', 'new_lead', 'member', { locationId: HATCH }]])
  })

  it('a failed deal read fails the run before the inputs are read: nobody is placed from half a list', async () => {
    const pipelineInputs = vi.fn().mockResolvedValue(robin())
    seamWith(pipelineInputs)
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] }, { errors: { deals: 'deals boom' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: false, error: 'deal load: deals boom' })
    expect(pipelineInputs).not.toHaveBeenCalled()
    expect(rec.writesTo('deals')).toHaveLength(0)
    const close = rec.calls.filter((e) => e[0] === 'pipeline_classification_runs').at(-1)
    expect(rec.argOf(close, 'update')[1]).toMatchObject({ status: 'failed', error_message: 'deal load: deals boom' })
  })

  it('a card whose holder the read still could not answer stays where it is, counted and logged by count alone', async () => {
    seamWith(vi.fn().mockResolvedValue(robin()))
    const rec = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: HATCH_STAGES,
      deals: [card('d-robin', 'c-robin'), card('d-unreadable', 'c-unreadable'), card('d-nobody', null)],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, errors: 0, deals_unchanged: 1, deals_created: 0, deals_unplaced: 2 })
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'open deals outside the pass', { locationId: HATCH, count: 2 })
  })

  it('a card the read left for a later pass (card_waiting) is counted as waiting: not unplaced, not logged, not touched', async () => {
    seamWith(vi.fn().mockResolvedValue({
      success: true,
      data: {
        contacts: [{ id: 'c-robin', name: 'Robin', email: null, location_id: HATCH }],
        snapshots: new Map([['c-robin', leadSnap()]]),
        unlinked: 0,
        skipped_no_contact: 0,
        // an account missing from the latest pull, or unlinked for one pull: the read is not sure yet
        card_waiting: new Set(['c-quinn', 'c-ash']),
      },
    }))
    const rec = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: HATCH_STAGES,
      deals: [card('d-robin', 'c-robin'), card('d-quinn', 'c-quinn'), card('d-ash', 'c-ash'), card('d-unreadable', 'c-unreadable')],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, errors: 0, deals_unchanged: 1, deals_created: 0, deals_waiting: 2, deals_unplaced: 1 })
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'open deals outside the pass', { locationId: HATCH, count: 1 })
  })

  it('with nobody waiting there is no deals_waiting on the result', async () => {
    seamWith(vi.fn().mockResolvedValue(robin()))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [card('d-robin', 'c-robin')] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out.deals_waiting).toBeUndefined()
    expect(out.deals_unplaced).toBeUndefined()
  })

  it('counts them when the read answers nobody at all', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({ contacts: [], snapshots: [] })))
    const rec = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [card('d-unreadable', 'c-unreadable')] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, contacts_seen: 0, deals_unplaced: 1 })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'open deals outside the pass', { locationId: HATCH, count: 1 })
  })

  it('the contacts (Glofox) path reads its deals where and as it always did, and names nobody', async () => {
    const rec = recordingDb({
      pipelines: DEFAULT_PIPELINES,
      pipeline_stages: STAGES,
      contacts: [{ id: 'c-1', name: 'Robin', email: null, glofox_membership_status: 'lead', recent_bookings: [], joined_at: isoDaysAgo(2) }],
      deals: [
        { id: 'd-1', contact_id: 'c-1', stage_id: 'stage-new', pipeline_id: 'p-acq' },
        { id: 'd-2', contact_id: 'c-not-read', stage_id: 'stage-new', pipeline_id: 'p-acq' },
      ],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: 'loc-1' })
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', deals_unchanged: 1 })
    expect(out.deals_unplaced).toBeUndefined()
    expect(membershipReadsFor).not.toHaveBeenCalled()
    const reads = dealReads(rec)
    expect(reads).toHaveLength(1)
    expect(rec.argOf(reads[0], 'select')).toEqual(['select', 'id, contact_id, stage_id, pipeline_id'])
    expect(rec.tables().indexOf('deals')).toBeGreaterThan(rec.tables().indexOf('contacts'))
    expect(logWarn).not.toHaveBeenCalledWith('pipeline-reclassify', 'open deals outside the pass', expect.anything())
  })
})

describe('HATCHPIPE.2 — dry run of a disabled board (includeDisabled)', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  // Hatch before A2: the acquisition row is disabled and still names the
  // Glofox module. The dry run treats it as acquisition_un1t.
  const DISABLED_HATCH = [
    { id: 'p-h-acq', location_id: HATCH, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: false, is_primary: false },
    { id: 'p-h-wait', location_id: HATCH, key: 'waitlist', module: null, mode: 'manual', enabled: true, is_primary: true },
  ]
  const inputs = () => hatchInputs({
    contacts: [
      { id: 'c-bea', name: 'Bea', email: null, location_id: HATCH },
      { id: 'c-cal', name: 'Cal', email: null, location_id: HATCH },
      { id: 'c-dee', name: 'Dee', email: null, location_id: 'loc-st' },
    ],
    snapshots: [['c-bea', memberSnap()], ['c-cal', leadSnap()], ['c-dee', leadSnap()]],
  })

  it('includeDisabled is ignored without dryRun; with dryRun it classifies the disabled acquisition row as acquisition_un1t and returns stage_histogram', async () => {
    // Without dryRun: one pipelines query, the disabled board stays off.
    seamWith(vi.fn().mockResolvedValue(inputs()))
    const live = recordingDb({ pipelines: DISABLED_HATCH, pipeline_stages: HATCH_STAGES, deals: [] })
    const liveOut = await reclassifyAllContacts(live.db, { locationId: HATCH, includeDisabled: ['acquisition'] })
    expect(live.tables().filter((t) => t === 'pipelines')).toHaveLength(1)
    expect(membershipReadsFor).not.toHaveBeenCalled()
    expect(live.writesTo('deals')).toHaveLength(0)
    expect(liveOut).toMatchObject({ ok: true, contacts_seen: 0, deals_created: 0 })
    expect(liveOut).not.toHaveProperty('stage_histogram')

    // With dryRun: one extra query for the disabled rows with those keys.
    const pipelineInputs = vi.fn().mockResolvedValue(inputs())
    seamWith(pipelineInputs)
    const dry = recordingDb({
      pipelines: DISABLED_HATCH,
      pipeline_stages: HATCH_STAGES,
      deals: [{ id: 'd-bea', contact_id: 'c-bea', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
    })
    const out = await reclassifyAllContacts(dry.db, { locationId: HATCH, dryRun: true, includeDisabled: ['acquisition'] })

    const pipelineCalls = dry.calls.filter((e) => e[0] === 'pipelines')
    expect(pipelineCalls).toHaveLength(2)
    expect(pipelineCalls[1].slice(1)).toEqual([
      ['select', 'id, key, module, mode, enabled, is_primary, board_type, config, priority, baseline_at, updated_at'], // PIPEBUILD.3d: the board settings ride along
      ['eq', 'location_id', HATCH], ['eq', 'enabled', false], ['in', 'key', ['acquisition']],
    ])
    expect(pipelineInputs).toHaveBeenCalledTimes(1)
    expect(dry.tables()).not.toContain('contacts')
    // Dry run: nothing written anywhere, the audit row included.
    expect(dry.calls.filter((e) => e.some((x) => Array.isArray(x) && (x[0] === 'update' || x[0] === 'insert')))).toHaveLength(0)
    expect(out).toMatchObject({
      ok: true, input_source: 'un1t_online', contacts_seen: 3, deals_moved: 1, deals_created: 2,
      stage_histogram: { member: 1, new_lead: 2 },
      movement_matrix: { new_lead: { member: 1 } },
    })
    expect(out.pipelines_skipped).toEqual(['waitlist'])
  })
})

// HATCHPIPE.5 — a deal the un1t path CREATES carries the real dates; a MOVE
// leaves them to the mig 458 trigger (now, when the CRM saw the move).
describe('HATCHPIPE.5 — un1t create dates', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  const daysAgoIso = (d) => new Date(Date.now() - d * 86_400_000).toISOString()
  const leadEvidence = (createdDaysAgo) => ({
    client_created_at: daysAgoIso(createdDaysAgo), attended_starts: [], last_attended_at: null,
    joined_at: daysAgoIso(createdDaysAgo), membership_status: 'lead',
  })
  const firstClassSnap = (attendedDaysAgo) => ({
    glofox_membership_status: 'lead', recent_bookings: [attendedBooking(attendedDaysAgo)],
    last_attended_at: daysAgoIso(attendedDaysAgo), joined_at: daysAgoIso(30),
  })
  const firstClassEvidence = (attendedDaysAgo) => ({
    ...leadEvidence(30), attended_starts: [daysAgoIso(attendedDaysAgo)], last_attended_at: daysAgoIso(attendedDaysAgo),
  })

  it('a create sets created_at (client creation) and stage_entered_at (the stage evidence)', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [
        { id: 'c-lead', name: 'Lead', email: null, location_id: HATCH },
        { id: 'c-first', name: 'First', email: null, location_id: HATCH },
      ],
      snapshots: [['c-lead', leadSnap()], ['c-first', firstClassSnap(4)]],
      evidence: [['c-lead', leadEvidence(2)], ['c-first', firstClassEvidence(4)]],
    })))
    const { db, writesTo, argOf } = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    const inserts = writesTo('deals').map((e) => argOf(e, 'insert')[1])
    expect(inserts).toHaveLength(2)
    const lead = inserts.find((r) => r.contact_id === 'c-lead')
    const first = inserts.find((r) => r.contact_id === 'c-first')
    expect(lead.stage_id).toBe('h-new')
    expect(Math.abs(Date.parse(lead.created_at) - (Date.now() - 2 * 86_400_000))).toBeLessThan(5_000)
    // Both come from "2 days ago" fixtures built a moment apart, so they can
    // differ by a millisecond: same instant within the tolerance used above.
    expect(Math.abs(Date.parse(lead.stage_entered_at) - Date.parse(lead.created_at))).toBeLessThan(5_000)
    expect(first.stage_id).toBe('h-first')
    expect(Math.abs(Date.parse(first.created_at) - (Date.now() - 30 * 86_400_000))).toBeLessThan(5_000)
    expect(Math.abs(Date.parse(first.stage_entered_at) - (Date.now() - 4 * 86_400_000))).toBeLessThan(5_000)
    expect(out).toMatchObject({ ok: true, deals_created: 2, errors: 0 })
  })

  it('missing stage evidence: created_at is still set, stage_entered_at is left to the column default (now)', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-first', name: 'First', email: null, location_id: HATCH }],
      snapshots: [['c-first', firstClassSnap(4)]],
      // the evidence knows the client but no attendance at all
      evidence: [['c-first', leadEvidence(30)]],
    })))
    const { db, writesTo, argOf } = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })

    await reclassifyAllContacts(db, { locationId: HATCH })

    const row = argOf(writesTo('deals')[0], 'insert')[1]
    expect(row.stage_id).toBe('h-first')
    expect(Math.abs(Date.parse(row.created_at) - (Date.now() - 30 * 86_400_000))).toBeLessThan(5_000)
    expect(row).not.toHaveProperty('stage_entered_at')
  })

  it('no evidence for the contact: the insert is exactly today\'s (both columns default to now)', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-lead', name: 'Lead', email: null, location_id: HATCH }],
      snapshots: [['c-lead', leadSnap()]],
      evidence: [],
    })))
    const { db, writesTo, argOf } = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })

    await reclassifyAllContacts(db, { locationId: HATCH })

    expect(argOf(writesTo('deals')[0], 'insert')[1]).toEqual({
      title: 'Lead', contact_id: 'c-lead', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open',
    })
  })

  it('a move does NOT set either date: the update is stage_id only (the trigger stamps now)', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-first', name: 'First', email: null, location_id: HATCH }],
      snapshots: [['c-first', firstClassSnap(4)]],
      evidence: [['c-first', firstClassEvidence(4)]],
    })))
    const { db, writesTo, argOf } = recordingDb({
      pipelines: HATCH_PIPELINES,
      pipeline_stages: HATCH_STAGES,
      deals: [{ id: 'd-1', contact_id: 'c-first', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
    })

    const out = await reclassifyAllContacts(db, { locationId: HATCH })

    const writes = writesTo('deals')
    expect(writes).toHaveLength(1)
    expect(argOf(writes[0], 'update')[1]).toEqual({ stage_id: 'h-first' })
    expect(argOf(writes[0], 'insert')).toBeUndefined()
    expect(out).toMatchObject({ ok: true, deals_moved: 1, deals_created: 0 })
  })

  it('the contacts (Stillorgan) path never sets dates, whatever a contact carries', async () => {
    const { db, writesTo, argOf } = recordingDb({
      pipelines: DEFAULT_PIPELINES,
      pipeline_stages: STAGES,
      contacts: [{ id: 'c-2', name: 'N', email: null, glofox_membership_status: null, joined_at: isoDaysAgo(40), created_at: isoDaysAgo(40), recent_bookings: [] }],
      deals: [],
    })
    await reclassifyAllContacts(db, { locationId: 'loc-1' })
    const row = argOf(writesTo('deals')[0], 'insert')[1]
    expect(Object.keys(row).sort()).toEqual(['contact_id', 'location_id', 'pipeline_id', 'stage_id', 'status', 'title'])
  })
})

// ---------------------------------------------------------------------------
// PIPEEXCL.1 — a studio's acquisition board leaves out people who are active
// members at another studio of the organisation.
// ---------------------------------------------------------------------------
describe('PIPEEXCL.1 — active members at another studio leave Hatch\'s (acquisition_un1t) board', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  // Records every call; a deals UPDATE answers the ids it matched (so the
  // orchestrator can count what really closed), or `closeError`.
  function exclDb(fixtures = {}, { closeError = null } = {}) {
    const calls = []
    function chain(table) {
      const entry = [table]
      calls.push(entry)
      let op = 'select'
      let inIds = null
      const filters = []
      const c = {}
      for (const m of ['select', 'eq', 'in', 'order', 'range', 'single', 'limit', 'update', 'insert']) {
        c[m] = (...args) => {
          entry.push([m, ...args])
          if (m === 'update' || m === 'insert') op = m
          if (m === 'eq') filters.push({ op: 'eq', col: args[0], val: args[1] })
          if (m === 'in') { filters.push({ op: 'in', col: args[0], vals: args[1] }); inIds = args[1] }
          return c
        }
      }
      const applyFilters = (rows) => rows.filter((row) => filters.every((f) => {
        if (!Object.prototype.hasOwnProperty.call(row, f.col)) return true
        return f.op === 'in' ? f.vals.includes(row[f.col]) : row[f.col] === f.val
      }))
      c.then = (resolve) => {
        if (op === 'insert') return resolve({ data: table === 'pipeline_classification_runs' ? { id: 'run-1' } : null, error: null })
        if (op === 'update') {
          if (table === 'deals' && entry.some((x) => x[0] === 'update' && x[1]?.status === 'lost')) {
            if (closeError) return resolve({ data: null, error: closeError })
            return resolve({ data: (inIds || []).map((id) => ({ id })), error: null })
          }
          return resolve({ data: null, error: null })
        }
        return resolve({ data: applyFilters(fixtures[table] || []), error: null })
      }
      return c
    }
    const writes = (table, method) => calls.filter((e) => e[0] === table && e.some((x) => x[0] === method))
    const arg = (entry, method) => entry.find((x) => x[0] === method)
    return { db: { from: (t) => chain(t) }, calls, writes, arg }
  }
  const elsewhere = (...ids) => vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(ids), studios: [{ locationId: 'loc-st', members: ids.length }] })
  const closesIn = (rec) => rec.writes('deals', 'update').filter((e) => rec.arg(e, 'update')[1]?.status === 'lost')

  describe('Hatch (un1t.online board)', () => {
    const hatch = (contacts, snapshots, deals, opts) => {
      seamWith(vi.fn().mockResolvedValue(hatchInputs({ contacts, snapshots, unlinked: 0, skipped: 0 })))
      return exclDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals }, opts)
    }

    it('an active Stillorgan member\'s open Hatch deal is closed (status lost, guarded open, at this studio): never moved, never deleted', async () => {
      elsewhere('c-still')
      const rec = hatch(
        [{ id: 'c-still', name: 'Sam', email: null, location_id: 'loc-st' }],
        [['c-still', leadSnap()]],
        [{ id: 'd-h', contact_id: 'c-still', stage_id: 'h-first', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
      )

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })

      expect(loadActiveElsewhere).toHaveBeenCalledWith(rec.db, HATCH)
      const closes = closesIn(rec)
      expect(closes).toHaveLength(1)
      expect(closes[0]).toEqual(['deals',
        ['update', { status: 'lost' }], ['in', 'id', ['d-h']], ['eq', 'location_id', HATCH], ['eq', 'status', 'open'], ['select', 'id']])
      // no stage move for it, no insert, and no delete anywhere
      expect(rec.writes('deals', 'update')).toHaveLength(1)
      expect(rec.writes('deals', 'insert')).toHaveLength(0)
      expect(rec.calls.some((e) => e.some((x) => x[0] === 'delete'))).toBe(false)
      // the contact's timeline says why
      const acts = rec.writes('activities', 'insert')
      expect(acts).toHaveLength(1)
      expect(rec.arg(acts[0], 'insert')[1]).toEqual([expect.objectContaining({
        type: 'pipeline', contact_id: 'c-still', deal_id: 'd-h', location_id: HATCH, done: true,
        subject: 'Pipeline: left the board (active member at another studio)',
      })])
      expect(out).toMatchObject({ ok: true, deals_left_board: 1, creates_withheld: 0, deals_moved: 0, deals_unchanged: 0, errors: 0, other_studio_check: 'ok' })
      expect(out.movement_matrix).toEqual({ first_class: { '(left board)': 1 } })
    })

    it('an active member elsewhere with no deal here gets none', async () => {
      elsewhere('c-still')
      const rec = hatch([{ id: 'c-still', name: 'Sam', email: null, location_id: 'loc-st' }], [['c-still', leadSnap()]], [])

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })

      expect(rec.writes('deals', 'insert')).toHaveLength(0)
      expect(closesIn(rec)).toHaveLength(0)
      expect(out).toMatchObject({ deals_created: 0, creates_withheld: 1, deals_left_board: 0 })
    })

    it('a lapsed member elsewhere (not in the active set) is still a prospect: created and moved as today', async () => {
      elsewhere() // nobody active elsewhere
      const rec = hatch(
        [
          { id: 'c-lapsed-new', name: 'New', email: null, location_id: 'loc-st' },
          { id: 'c-lapsed-old', name: 'Old', email: null, location_id: 'loc-st' },
        ],
        [['c-lapsed-new', leadSnap()], ['c-lapsed-old', leadSnap()]],
        [{ id: 'd-old', contact_id: 'c-lapsed-old', stage_id: 'h-dormant', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
      )

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })

      expect(closesIn(rec)).toHaveLength(0)
      expect(rec.writes('deals', 'insert')).toHaveLength(1)
      expect(out).toMatchObject({ deals_created: 1, deals_moved: 1, deals_left_board: 0, creates_withheld: 0 })
    })

    it('a member of BOTH studios keeps today\'s placement (member here)', async () => {
      elsewhere('c-both', 'c-both-new')
      const rec = hatch(
        [
          { id: 'c-both', name: 'Both', email: null, location_id: 'loc-st' },
          { id: 'c-both-new', name: 'Both new', email: null, location_id: 'loc-st' },
        ],
        [['c-both', memberSnap()], ['c-both-new', memberSnap()]],
        [{ id: 'd-both', contact_id: 'c-both', stage_id: 'h-member', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
      )

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })

      expect(closesIn(rec)).toHaveLength(0)
      expect(rec.writes('deals', 'insert').map((e) => rec.arg(e, 'insert')[1].contact_id)).toEqual(['c-both-new'])
      expect(out).toMatchObject({ deals_unchanged: 1, deals_created: 1, deals_left_board: 0, creates_withheld: 0 })
    })

    it('the other-studio read FAILS: nothing leaves and nothing is created (the board stays as it is); moves still run; logged structurally', async () => {
      vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: false, reason: 'read_failed', studioId: 'loc-st', err: 'contacts boom' })
      const rec = hatch(
        [
          { id: 'c-a', name: 'A', email: null, location_id: 'loc-st' },
          { id: 'c-b', name: 'B', email: null, location_id: 'loc-st' },
        ],
        [['c-a', leadSnap()], ['c-b', leadSnap()]],
        [{ id: 'd-a', contact_id: 'c-a', stage_id: 'h-dormant', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
      )

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })

      expect(closesIn(rec)).toHaveLength(0)
      expect(rec.writes('deals', 'insert')).toHaveLength(0)
      // the stage move is not about membership elsewhere, so decay keeps working
      expect(rec.writes('deals', 'update')).toHaveLength(1)
      expect(rec.arg(rec.writes('deals', 'update')[0], 'update')[1]).toEqual({ stage_id: 'h-new' })
      expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'other-studio members unavailable', {
        locationId: HATCH, reason: 'read_failed', studioId: 'loc-st', err: 'contacts boom', creates_held: 1,
      })
      expect(out).toMatchObject({ ok: true, other_studio_check: 'unavailable', deals_left_board: 0, deals_created: 0, creates_withheld: 0, deals_moved: 1 })
      const close = rec.calls.filter((e) => e[0] === 'pipeline_classification_runs').at(-1)
      expect(rec.arg(close, 'update')[1]).toMatchObject({ error_message: 'other-studio members unavailable: read_failed' })
    })

    it('a failed close is an error, logged, and the deal stays (no activity written)', async () => {
      elsewhere('c-still')
      const rec = hatch(
        [{ id: 'c-still', name: 'Sam', email: null, location_id: 'loc-st' }],
        [['c-still', leadSnap()]],
        [{ id: 'd-h', contact_id: 'c-still', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
        { closeError: { message: 'deals boom' } },
      )

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })

      expect(out).toMatchObject({ deals_left_board: 0, errors: 1 })
      expect(rec.writes('activities', 'insert')).toHaveLength(0)
      expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'leave-board chunk failed', expect.objectContaining({ err: 'deals boom', chunk_size: 1 }))
    })

    it('dry run: counts who would leave, writes nothing', async () => {
      elsewhere('c-still')
      const rec = hatch(
        [{ id: 'c-still', name: 'Sam', email: null, location_id: 'loc-st' }, { id: 'c-new', name: 'New', email: null, location_id: 'loc-st' }],
        [['c-still', leadSnap()], ['c-new', leadSnap()]],
        [{ id: 'd-h', contact_id: 'c-still', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' }],
      )
      vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(['c-still', 'c-new']), studios: [] })

      const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })

      expect(rec.calls.filter((e) => e.some((x) => x[0] === 'update' || x[0] === 'insert'))).toHaveLength(0)
      expect(out).toMatchObject({ deals_left_board: 1, creates_withheld: 1, deals_created: 0 })
      expect(out.movement_matrix).toEqual({ new_lead: { '(left board)': 1 } })
    })

    it('the manual waitlist board is never touched, even for an active member elsewhere', async () => {
      elsewhere('c-still')
      const rec = hatch(
        [{ id: 'c-still', name: 'Sam', email: null, location_id: 'loc-st' }],
        [['c-still', leadSnap()]],
        [{ id: 'd-wait', contact_id: 'c-still', stage_id: 'h-wait-new', pipeline_id: 'p-h-wait', location_id: HATCH, status: 'open' }],
      )

      await reclassifyAllContacts(rec.db, { locationId: HATCH })

      // the deals read is scoped to the derived board, so the waitlist deal is never seen
      const dealRead = rec.calls.find((e) => e[0] === 'deals' && e.some((x) => x[0] === 'select'))
      expect(dealRead).toContainEqual(['in', 'pipeline_id', ['p-h-acq']])
      expect(closesIn(rec)).toHaveLength(0)
    })
  })

  // PIPEEXCL.2 — the rule runs on the Glofox board too (Richard, 22 Oct 2026:
  // Hatch customers and trialers were Stillorgan's New Leads), and someone
  // TRAINING elsewhere leaves with their own timeline note.
  describe('Stillorgan (Glofox board): PIPEEXCL.2 applies the rule here too', () => {
    const ST_PIPELINES = [{ id: 'p-acq', location_id: 'loc-st', key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true }]
    const ST_STAGES = [
      { id: 's-new', slug: 'new_lead', pipeline_id: 'p-acq' },
      { id: 's-dormant', slug: 'dormant', pipeline_id: 'p-acq' },
      { id: 's-member', slug: 'member', pipeline_id: 'p-acq' },
    ]
    const lead = (id) => ({ id, name: id, email: null, glofox_membership_status: 'lead', joined_at: new Date().toISOString(), created_at: new Date().toISOString(), recent_bookings: [] })
    const member = (id) => ({ id, name: id, email: null, glofox_membership_status: 'member', converted_at: isoBefore(300), joined_at: isoBefore(400), created_at: isoBefore(400), recent_bookings: [] })

    it('a Hatch member and a Hatch trialer leave Stillorgan\'s board (lost + a timeline note per reason); one with no deal gets none; a member of both keeps member', async () => {
      vi.mocked(loadActiveElsewhere).mockResolvedValue({
        ok: true,
        contactIds: new Set(['c-hatch-member', 'c-hatch-trialer', 'c-hatch-new', 'c-both']),
        reasons: new Map([['c-hatch-member', 'member'], ['c-hatch-trialer', 'training'], ['c-hatch-new', 'training'], ['c-both', 'member']]),
        studios: [{ locationId: HATCH, members: 2, training: 2 }],
      })
      const rec = exclDb({
        pipelines: ST_PIPELINES, pipeline_stages: ST_STAGES,
        contacts: [lead('c-hatch-member'), lead('c-hatch-trialer'), lead('c-hatch-new'), member('c-both')],
        deals: [
          { id: 'd-1', contact_id: 'c-hatch-member', stage_id: 's-dormant', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' },
          { id: 'd-2', contact_id: 'c-hatch-trialer', stage_id: 's-new', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' },
          { id: 'd-3', contact_id: 'c-both', stage_id: 's-member', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' },
        ],
      })

      const out = await reclassifyAllContacts(rec.db, { locationId: 'loc-st' })

      expect(loadActiveElsewhere).toHaveBeenCalledWith(rec.db, 'loc-st')
      const closes = closesIn(rec)
      expect(closes).toHaveLength(1)
      expect(closes[0]).toContainEqual(['in', 'id', ['d-1', 'd-2']])
      expect(rec.writes('deals', 'insert')).toHaveLength(0)
      expect(rec.calls.some((e) => e.some((x) => x[0] === 'delete'))).toBe(false)
      const acts = rec.arg(rec.writes('activities', 'insert')[0], 'insert')[1]
      expect(acts.map((a) => [a.deal_id, a.subject])).toEqual([
        ['d-1', 'Pipeline: left the board (active member at another studio)'],
        ['d-2', 'Pipeline: left the board (training at another studio)'],
      ])
      expect(acts[1].note).toMatch(/Booked or attended classes at another studio/)
      expect(acts[1]).toMatchObject({ type: 'pipeline', contact_id: 'c-hatch-trialer', location_id: 'loc-st', done: true })
      expect(out).toMatchObject({ deals_left_board: 2, creates_withheld: 1, deals_unchanged: 1, deals_created: 0, deals_moved: 0, other_studio_check: 'ok', input_source: 'contacts' })
      expect(out.movement_matrix).toEqual({ dormant: { '(left board)': 1 }, new_lead: { '(left board)': 1 } })
    })

    it('a Hatch trialer who also trains at Stillorgan stays (a prospect at both); a Hatch MEMBER who trains here still leaves', async () => {
      vi.mocked(loadActiveElsewhere).mockResolvedValue({
        ok: true,
        contactIds: new Set(['c-shara', 'c-member-here']),
        reasons: new Map([['c-shara', 'training'], ['c-member-here', 'member']]),
        trainingHere: new Set(['c-shara', 'c-member-here']),
        studios: [],
      })
      const rec = exclDb({
        pipelines: ST_PIPELINES, pipeline_stages: ST_STAGES, contacts: [lead('c-shara'), lead('c-member-here')],
        deals: [
          { id: 'd-shara', contact_id: 'c-shara', stage_id: 's-dormant', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' },
          { id: 'd-m', contact_id: 'c-member-here', stage_id: 's-dormant', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' },
        ],
      })
      const out = await reclassifyAllContacts(rec.db, { locationId: 'loc-st' })
      const closes = closesIn(rec)
      expect(closes).toHaveLength(1)
      expect(closes[0]).toContainEqual(['in', 'id', ['d-m']])
      // That member's deal is classified as usual (lead → new_lead): a move, not a close
      expect(rec.writes('deals', 'update').filter((e) => rec.arg(e, 'update')[1]?.stage_id === 's-new')).toHaveLength(1)
      expect(out).toMatchObject({ deals_left_board: 1, deals_moved: 1, creates_withheld: 0 })
    })

    it('an answer without reasons (an older shape) reads as member', async () => {
      vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(['c-hatch-lead']), studios: [] })
      const rec = exclDb({
        pipelines: ST_PIPELINES, pipeline_stages: ST_STAGES, contacts: [lead('c-hatch-lead')],
        deals: [{ id: 'd-1', contact_id: 'c-hatch-lead', stage_id: 's-dormant', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' }],
      })
      await reclassifyAllContacts(rec.db, { locationId: 'loc-st' })
      const acts = rec.arg(rec.writes('activities', 'insert')[0], 'insert')[1]
      expect(acts[0].subject).toBe('Pipeline: left the board (active member at another studio)')
    })

    it('a failing other-studio read holds every create on the Glofox board too, and moves still run', async () => {
      vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: false, reason: 'read_failed', studioId: HATCH, err: 'bookings boom' })
      const rec = exclDb({
        pipelines: ST_PIPELINES, pipeline_stages: ST_STAGES, contacts: [lead('c-new'), member('c-old')],
        deals: [{ id: 'd-old', contact_id: 'c-old', stage_id: 's-dormant', pipeline_id: 'p-acq', location_id: 'loc-st', status: 'open' }],
      })
      const out = await reclassifyAllContacts(rec.db, { locationId: 'loc-st' })
      expect(rec.writes('deals', 'insert')).toHaveLength(0)
      expect(closesIn(rec)).toHaveLength(0)
      expect(rec.arg(rec.writes('deals', 'update')[0], 'update')[1]).toEqual({ stage_id: 's-member' })
      expect(out).toMatchObject({ deals_created: 0, creates_held: 1, deals_moved: 1, other_studio_check: 'unavailable' })
      expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'other-studio members unavailable', expect.objectContaining({ reason: 'read_failed', creates_held: 1 }))
    })
  })
})

// ---------------------------------------------------------------------------
// TDSEQ.1 — a MOVE on a un1t.online board starts the board studio's
// pipeline_stage_change sequences (Hatch's "Trial done" outreach).
// ---------------------------------------------------------------------------
describe('TDSEQ.1 — un1t board moves fire the stage-change trigger at the board\'s studio', () => {
  beforeEach(() => {
    vi.mocked(membershipReadsFor).mockReset()
    vi.mocked(logWarn).mockClear()
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    vi.mocked(triggerSequencesForPipelineStageChange).mockResolvedValue(undefined)
  })

  const TD_STAGES = [
    ...HATCH_STAGES,
    { id: 'h-second', slug: 'second_class', pipeline_id: 'p-h-acq', location_id: HATCH },
    { id: 'h-td', slug: 'trial_done', pipeline_id: 'p-h-acq', location_id: HATCH },
  ]
  const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString()
  // 2 attended + an expired trial = trial_done on the un1t board (TRIALDONE.2).
  const trialDoneSnap = () => ({
    glofox_membership_status: 'lead', recent_bookings: [attendedBooking(9), attendedBooking(4)],
    last_attended_at: daysAgo(4), joined_at: daysAgo(30), trial_expires_at: daysAgo(1),
  })
  const firstSnap = () => ({
    glofox_membership_status: 'lead', recent_bookings: [attendedBooking(4)], last_attended_at: daysAgo(4), joined_at: daysAgo(30),
  })

  // Records every call; a deals stage UPDATE answers `moveError` when given.
  function moveDb(fixtures, { moveError = null, closedBeforeWrite = [] } = {}) {
    const calls = []
    function chain(table) {
      const entry = [table]
      calls.push(entry)
      let op = 'select'
      const filters = []
      const c = {}
      for (const m of ['select', 'eq', 'in', 'order', 'range', 'single', 'limit', 'update', 'insert']) {
        c[m] = (...args) => {
          entry.push([m, ...args])
          if (m === 'update' || m === 'insert') op = m
          if (m === 'eq') filters.push({ op: 'eq', col: args[0], val: args[1] })
          if (m === 'in') filters.push({ op: 'in', col: args[0], vals: args[1] })
          return c
        }
      }
      c.then = (resolve) => {
        if (op === 'insert') return resolve({ data: table === 'pipeline_classification_runs' ? { id: 'run-1' } : null, error: null })
        if (op === 'update') {
          const isMove = table === 'deals' && entry.some((x) => x[0] === 'update' && 'stage_id' in (x[1] || {}))
          if (isMove && moveError) return resolve({ data: null, error: moveError })
          // An update answers the ids it matched (a deal closed since the read
          // no longer matches status 'open').
          const ids = (filters.find((f) => f.op === 'in' && f.col === 'id')?.vals || [])
            .filter((id) => !closedBeforeWrite.includes(id))
          return resolve({ data: ids.map((id) => ({ id })), error: null })
        }
        const rows = (fixtures[table] || []).filter((row) => filters.every((f) => {
          if (!Object.prototype.hasOwnProperty.call(row, f.col)) return true
          return f.op === 'in' ? f.vals.includes(row[f.col]) : row[f.col] === f.val
        }))
        return resolve({ data: rows, error: null })
      }
      return c
    }
    return { db: { from: (t) => chain(t) }, calls }
  }
  const hatchRun = (people, deals, opts) => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: people.map(([id]) => ({ id, name: id, email: null, location_id: 'loc-st' })),
      snapshots: people,
      unlinked: 0, skipped: 0,
    })))
    return moveDb({ pipelines: HATCH_PIPELINES, pipeline_stages: TD_STAGES, deals }, opts)
  }
  const deal = (id, contactId, stageId) => ({ id, contact_id: contactId, stage_id: stageId, pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' })

  it('a move fires once, from the old slug to the new one, with the BOARD\'s studio (a Stillorgan-home contact)', async () => {
    const rec = hatchRun([['c-td', trialDoneSnap()]], [deal('d-1', 'c-td', 'h-second')])
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, deals_moved: 1 })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-td', 'second_class', 'trial_done', { locationId: HATCH })
  })

  it('fires after the moves are written (the deal update precedes it)', async () => {
    const order = []
    vi.mocked(triggerSequencesForPipelineStageChange).mockImplementation(async () => { order.push('trigger') })
    const rec = hatchRun([['c-td', trialDoneSnap()]], [deal('d-1', 'c-td', 'h-second')])
    const origFrom = rec.db.from
    rec.db.from = (t) => { const b = origFrom(t); const u = b.update; b.update = (...a) => { order.push(`update:${t}`); return u(...a) }; return b }
    await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(order.indexOf('update:deals')).toBeGreaterThan(-1)
    expect(order.indexOf('trigger')).toBeGreaterThan(order.indexOf('update:deals'))
  })

  it('a create, an unchanged deal and a leave fire nothing', async () => {
    vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(['c-leaver']), studios: [] })
    const rec = hatchRun(
      [['c-new', trialDoneSnap()], ['c-same', trialDoneSnap()], ['c-leaver', firstSnap()]],
      [deal('d-same', 'c-same', 'h-td'), deal('d-leave', 'c-leaver', 'h-new')],
    )
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, deals_created: 1, deals_unchanged: 1, deals_left_board: 1, deals_moved: 0 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('a move whose write failed fires nothing', async () => {
    const rec = hatchRun([['c-td', trialDoneSnap()]], [deal('d-1', 'c-td', 'h-second')], { moveError: { message: 'nope' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, deals_moved: 0, errors: 1 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('a move from a stage id the run cannot name (from_slug "unknown") fires nothing: stage-id churn, not progress', async () => {
    const rec = hatchRun([['c-td', trialDoneSnap()]], [deal('d-1', 'c-td', 'h-gone')])
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, deals_moved: 1 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('the un1t move is guarded on status open and fires only for the rows it changed (a deal closed between read and write does not fire)', async () => {
    const rec = hatchRun(
      [['c-a', trialDoneSnap()], ['c-b', trialDoneSnap()]],
      [deal('d-a', 'c-a', 'h-second'), deal('d-b', 'c-b', 'h-second')],
      { closedBeforeWrite: ['d-a'] },
    )
    await reclassifyAllContacts(rec.db, { locationId: HATCH })
    const move = rec.calls.find((e) => e[0] === 'deals' && e.some((x) => x[0] === 'update' && 'stage_id' in (x[1] || {})))
    expect(move).toEqual(['deals', ['update', { stage_id: 'h-td' }], ['in', 'id', ['d-a', 'd-b']], ['eq', 'status', 'open'], ['select', 'id']])
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-b', 'second_class', 'trial_done', { locationId: HATCH })
  })

  it('a dry run fires nothing', async () => {
    const rec = hatchRun([['c-td', trialDoneSnap()]], [deal('d-1', 'c-td', 'h-second')])
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, deals_moved: 1 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('more than 50 moves into one stage in a run fire none for that stage (a rule change), with a warning; other stages still fire', async () => {
    const people = []
    const deals = []
    for (let i = 0; i < 51; i++) { people.push([`c-${i}`, trialDoneSnap()]); deals.push(deal(`d-${i}`, `c-${i}`, 'h-second')) }
    people.push(['c-first', firstSnap()]); deals.push(deal('d-first', 'c-first', 'h-new'))
    const rec = hatchRun(people, deals)
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, deals_moved: 52 })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-first', 'new_lead', 'first_class', { locationId: HATCH })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'stage trigger held: mass move', expect.objectContaining({ locationId: HATCH, to_slug: 'trial_done', moves: 51 }))
  })

  it('exactly 50 into one stage still fire', async () => {
    const people = []
    const deals = []
    for (let i = 0; i < 50; i++) { people.push([`c-${i}`, trialDoneSnap()]); deals.push(deal(`d-${i}`, `c-${i}`, 'h-second')) }
    const rec = hatchRun(people, deals)
    await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(50)
  })

  it('a trigger that throws never fails the run, and the rest still fire', async () => {
    vi.mocked(triggerSequencesForPipelineStageChange)
      .mockRejectedValueOnce(new Error('enrol boom'))
      .mockResolvedValue(undefined)
    const rec = hatchRun([['c-a', trialDoneSnap()], ['c-b', trialDoneSnap()]], [deal('d-a', 'c-a', 'h-second'), deal('d-b', 'c-b', 'h-second')])
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, deals_moved: 2, errors: 0 })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(2)
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'stage trigger failed', expect.objectContaining({ locationId: HATCH, contactId: 'c-a' }))
  })

  it('a Glofox (contacts-input) board never fires it: that board fires through ensureDealForContact', async () => {
    const rec = moveDb({
      pipelines: DEFAULT_PIPELINES,
      pipeline_stages: STAGES,
      contacts: [{ id: 'c-1', name: 'A', email: null, glofox_membership_status: 'ex_member', last_attended_at: isoDaysAgo(400), joined_at: isoDaysAgo(800), created_at: isoDaysAgo(800), recent_bookings: [] }],
      deals: [{ id: 'd-1', contact_id: 'c-1', stage_id: 'stage-member', pipeline_id: 'p-acq', status: 'open' }],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: 'loc-1' })
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', deals_moved: 1 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })
})


// ---------------------------------------------------------------------------
// PIPE3 — three boards at one location (Stillorgan): the router places each
// contact on ONE of acquisition / paid_trial / programmes, a deal follows the
// person across boards, claims are recorded on real runs, and an unreadable
// claims read stops the run instead of moving every buyer back.
// ---------------------------------------------------------------------------
describe('PIPE3 — three boards at one location', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })

  const STILL = 'loc-st'
  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const RULES = { lead_sources: ['meta_50plus'], glofox_plan_patterns: ['elites trial'] }
  const THREE = [
    { id: 'p-acq', location_id: STILL, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
    { id: 'p-paid', location_id: STILL, key: 'paid_trial', module: 'paid_trial', mode: 'derived', enabled: true, is_primary: false },
    { id: 'p-prog', location_id: STILL, key: 'programmes', module: 'programmes', mode: 'derived', enabled: true, is_primary: false },
  ]
  const STAGES3 = [
    ...['new_lead', 'first_class', 'second_class', 'trial_done', 'converted', 'member', 'pack_member', 'classpass', 'gympass', 'cold_lead', 'dormant']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-acq', location_id: STILL })),
    ...['paid_trial_new_lead', 'paid_trial_first_class', 'paid_trial_day_7', 'paid_trial_done', 'paid_trial_converted']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-paid', location_id: STILL })),
    ...['programme_lead', 'programme_first_class', 'programme_converted']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-prog', location_id: STILL })),
  ]
  // The €39 buyer as prod held them on 2026-10-31: trial status, 10 credits,
  // pack-stamped minutes after the grant, filed in pack_member.
  const CONTACTS3 = [
    { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', trial_credits_remaining: 10, pack_customer_at: ago(2), joined_at: ago(2), created_at: ago(2), recent_bookings: [], last_lead_source: 'meta_trial', last_lead_source_at: ago(2) },
    { id: 'c-fifty', name: 'Fifty', email: null, glofox_membership_status: 'lead', joined_at: ago(1), created_at: ago(1), recent_bookings: [], last_lead_source: 'meta_50plus', last_lead_source_at: ago(1), glofox_membership_plan: 'The Elites Trial' },
    { id: 'c-plain', name: 'Plain', email: null, glofox_membership_status: 'lead', joined_at: ago(2), created_at: ago(2), recent_bookings: [] },
  ]
  const DEALS3 = [
    { id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-pack_member', pipeline_id: 'p-acq', location_id: STILL, status: 'open' },
    { id: 'd-plain', contact_id: 'c-plain', stage_id: 's-new_lead', pipeline_id: 'p-acq', location_id: STILL, status: 'open' },
  ]
  const PURCHASES = [
    { id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(2), granted_at: ago(2), duration_days: 14 },
  ]
  const LOCATIONS = [{ id: STILL, settings: { pipelines: { programmes: RULES } } }]
  const fixtures = (over = {}) => ({
    pipelines: THREE, pipeline_stages: STAGES3, contacts: CONTACTS3, deals: DEALS3,
    trial_purchases: PURCHASES, pipeline_board_claims: [], locations: LOCATIONS, ...over,
  })

  it('a real run: the buyer\'s deal moves to the €39 board (stage AND pipeline in one update), the 50+ lead gets a recorded claim and a Programmes deal, the plain lead is unchanged', async () => {
    const { db, calls, writesTo, argOf } = recordingDb(fixtures())
    const out = await reclassifyAllContacts(db, { locationId: STILL, source: 'cron' })

    // The deals read carries pipeline_id (a cross-board move must know the board it leaves).
    const dealsRead = calls.find((e) => e[0] === 'deals' && argOf(e, 'select'))
    expect(argOf(dealsRead, 'select')[1]).toBe('id, contact_id, stage_id, pipeline_id')

    // Claim recorded BEFORE the deal writes.
    const claimWrites = writesTo('pipeline_board_claims')
    expect(claimWrites).toHaveLength(1)
    const upsert = argOf(claimWrites[0], 'upsert')
    expect(upsert[1]).toHaveLength(1)
    expect(upsert[1][0]).toMatchObject({ contact_id: 'c-fifty', location_id: STILL, board_key: 'programmes', source: 'lead_source' })
    expect(upsert[2]).toEqual({ onConflict: 'contact_id,location_id,board_key' })
    const firstDealWrite = calls.findIndex((e) => e[0] === 'deals' && (argOf(e, 'update') || argOf(e, 'insert')))
    expect(calls.indexOf(claimWrites[0])).toBeLessThan(firstDealWrite)

    const updates = writesTo('deals').filter((e) => argOf(e, 'update'))
    expect(updates).toHaveLength(1)
    expect(argOf(updates[0], 'update')[1]).toEqual({ stage_id: 's-paid_trial_new_lead', pipeline_id: 'p-paid' })
    expect(argOf(updates[0], 'in')).toEqual(['in', 'id', ['d-buyer']])

    const inserts = writesTo('deals').filter((e) => argOf(e, 'insert'))
    expect(inserts).toHaveLength(1)
    expect(argOf(inserts[0], 'insert')[1]).toMatchObject({ contact_id: 'c-fifty', stage_id: 's-programme_lead', pipeline_id: 'p-prog', location_id: STILL, status: 'open' })

    expect(out).toMatchObject({
      ok: true, input_source: 'contacts', contacts_seen: 3, deals_moved: 1, deals_created: 1, deals_unchanged: 1, boards_moved: 1, errors: 0,
      movement_matrix: { pack_member: { paid_trial_new_lead: 1 }, '': { programme_lead: 1 } },
    })
    expect(out.pipelines_skipped).toEqual([])
  })

  it('a dry run writes nothing and reports the board histogram and the pending claims', async () => {
    const { db, calls } = recordingDb(fixtures())
    const out = await reclassifyAllContacts(db, { locationId: STILL, dryRun: true })
    expect(calls.filter((e) => e.some((x) => Array.isArray(x) && ['update', 'insert', 'upsert'].includes(x[0])))).toHaveLength(0)
    expect(out).toMatchObject({
      ok: true, deals_moved: 1, deals_created: 1, deals_unchanged: 1, boards_moved: 1, claims_pending: 1,
      board_histogram: { acquisition: 1, paid_trial: 1, programmes: 1 },
      stage_histogram: { new_lead: 1, paid_trial_new_lead: 1, programme_lead: 1 },
    })
  })

  it('a same-board move still writes stage_id alone (today\'s payload), and a stored claim is not re-written', async () => {
    const { db, writesTo, argOf } = recordingDb(fixtures({
      deals: [{ id: 'd-fifty', contact_id: 'c-fifty', stage_id: 's-programme_first_class', pipeline_id: 'p-prog', location_id: STILL, status: 'open' }],
      contacts: [CONTACTS3[1]],
      pipeline_board_claims: [{ contact_id: 'c-fifty', location_id: STILL, board_key: 'programmes', claimed_at: ago(1), source: 'lead_source' }],
      trial_purchases: [],
    }))
    const out = await reclassifyAllContacts(db, { locationId: STILL })
    expect(writesTo('pipeline_board_claims')).toHaveLength(0)
    const updates = writesTo('deals').filter((e) => argOf(e, 'update'))
    expect(updates).toHaveLength(1)
    expect(argOf(updates[0], 'update')[1]).toEqual({ stage_id: 's-programme_lead' })
    expect(out).toMatchObject({ deals_moved: 1, boards_moved: 0 })
  })

  it('an unreadable trial_purchases read fails the run: audit row failed, no deal written, nobody moved back', async () => {
    const { db, writesTo, argOf } = recordingDb(fixtures(), { errors: { trial_purchases: 'tp down' } })
    const out = await reclassifyAllContacts(db, { locationId: STILL })
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/claims unavailable: purchases_unreadable/)
    expect(writesTo('deals')).toHaveLength(0)
    expect(writesTo('pipeline_board_claims')).toHaveLength(0)
    const close = writesTo('pipeline_classification_runs').find((e) => argOf(e, 'update'))
    expect(argOf(close, 'update')[1]).toMatchObject({ status: 'failed', error_message: 'claims unavailable: purchases_unreadable' })
  })

  it('an unreadable settings read fails the run the same way', async () => {
    const { db, writesTo } = recordingDb(fixtures(), { errors: { locations: 'settings down' } })
    const out = await reclassifyAllContacts(db, { locationId: STILL })
    expect(out).toMatchObject({ ok: false, error: 'claims unavailable: settings_unreadable' })
    expect(writesTo('deals')).toHaveLength(0)
  })

  it('a location with the acquisition board alone never reads trial_purchases, claims or settings', async () => {
    const { db, tables } = recordingDb(fixtures({ pipelines: [THREE[0]], deals: DEALS3 }))
    await reclassifyAllContacts(db, { locationId: STILL })
    expect(tables()).not.toContain('trial_purchases')
    expect(tables()).not.toContain('pipeline_board_claims')
    expect(tables()).not.toContain('locations')
  })

  it('includeDisabled dry-runs a disabled claim board as its OWN module (paid_trial), not acquisition_un1t', async () => {
    const disabled = THREE.map((p) => (p.key === 'paid_trial' ? { ...p, enabled: false } : p))
    const { db, calls, argOf } = recordingDb(fixtures({ pipelines: disabled }))
    const out = await reclassifyAllContacts(db, { locationId: STILL, dryRun: true, includeDisabled: ['paid_trial'] })
    const pipelineCalls = calls.filter((e) => e[0] === 'pipelines')
    expect(pipelineCalls).toHaveLength(2)
    expect(argOf(pipelineCalls[1], 'in')).toEqual(['in', 'key', ['paid_trial']])
    expect(membershipReadsFor).not.toHaveBeenCalled()
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', board_histogram: { acquisition: 1, paid_trial: 1, programmes: 1 } })
  })
})


// PIPE3 fix pass (review #1, #4) — a contact holding two open deals at the
// studio: the deal on the target board is the one moved, the surplus is closed
// 'lost' and counted, so a person is never on two boards.
describe('PIPE3 — a contact with two open deals', () => {
  const STILL = 'loc-st'
  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const THREE = [
    { id: 'p-acq', location_id: STILL, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
    { id: 'p-paid', location_id: STILL, key: 'paid_trial', module: 'paid_trial', mode: 'derived', enabled: true, is_primary: false },
    { id: 'p-prog', location_id: STILL, key: 'programmes', module: 'programmes', mode: 'derived', enabled: true, is_primary: false },
  ]
  const STAGES3 = [
    ...['new_lead', 'pack_member', 'dormant'].map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-acq', location_id: STILL })),
    ...['paid_trial_new_lead', 'paid_trial_day_7'].map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-paid', location_id: STILL })),
    ...['programme_lead'].map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-prog', location_id: STILL })),
  ]
  it('keeps the target-board deal, moves it stage-only, closes the surplus lost, and counts it', async () => {
    const { db, writesTo, argOf } = recordingDb({
      pipelines: THREE, pipeline_stages: STAGES3,
      contacts: [{ id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', trial_credits_remaining: 10, joined_at: ago(2), created_at: ago(2), recent_bookings: [] }],
      deals: [
        { id: 'd-acq', contact_id: 'c-buyer', stage_id: 's-pack_member', pipeline_id: 'p-acq', location_id: STILL, status: 'open' },
        { id: 'd-paid', contact_id: 'c-buyer', stage_id: 's-paid_trial_day_7', pipeline_id: 'p-paid', location_id: STILL, status: 'open' },
      ],
      trial_purchases: [{ id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(2), granted_at: ago(2), duration_days: 14 }],
      pipeline_board_claims: [], locations: [{ id: STILL, settings: {} }],
    })
    const out = await reclassifyAllContacts(db, { locationId: STILL })
    const updates = writesTo('deals').filter((e) => argOf(e, 'update'))
    const move = updates.find((e) => argOf(e, 'update')[1].stage_id)
    expect(argOf(move, 'update')[1]).toEqual({ stage_id: 's-paid_trial_new_lead' })
    expect(argOf(move, 'in')).toEqual(['in', 'id', ['d-paid']])
    const close = updates.find((e) => argOf(e, 'update')[1].status === 'lost')
    expect(argOf(close, 'in')).toEqual(['in', 'id', ['d-acq']])
    expect(out).toMatchObject({ deals_moved: 1, boards_moved: 0, duplicate_deals_closed: 1 })
  })
})


// ---------------------------------------------------------------------------
// HATCH39 — the un1t path routes each person to Acquisition or the €39 board.
// ---------------------------------------------------------------------------
describe('HATCH39 — un1t path: Acquisition + €39 Trial boards', () => {
  beforeEach(() => { vi.mocked(membershipReadsFor).mockReset(); vi.mocked(logWarn).mockClear() })
  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const PIPES = [
    { id: 'p-h-acq', location_id: HATCH, key: 'acquisition', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: true },
    { id: 'p-h-paid', location_id: HATCH, key: 'paid_trial', module: 'paid_trial_un1t', mode: 'derived', enabled: true, is_primary: false },
  ]
  const STAGES = [
    ...HATCH_STAGES.filter((s) => s.pipeline_id === 'p-h-acq'),
    { id: 'h-cold', slug: 'cold_lead', pipeline_id: 'p-h-acq', location_id: HATCH },
    ...['paid_trial_new_lead', 'paid_trial_first_class', 'paid_trial_day_7', 'paid_trial_done', 'paid_trial_converted']
      .map((slug) => ({ id: `h-${slug}`, slug, pipeline_id: 'p-h-paid', location_id: HATCH })),
  ]
  // A €39 buyer two days in, no class yet; a member; a Cold €39 buyer.
  const paidSnap = (over = {}) => ({ ...leadSnap(), paid_trial_at: ago(2), paid_trial_expires_at: ago(-12), ...over })
  const inputs = () => hatchInputs({
    contacts: [
      { id: 'c-buy', name: 'Buyer', email: null, location_id: HATCH },
      { id: 'c-mem', name: 'Mem', email: null, location_id: HATCH },
      { id: 'c-cold', name: 'Cold', email: null, location_id: HATCH },
    ],
    snapshots: [['c-buy', paidSnap()], ['c-mem', memberSnap()], ['c-cold', paidSnap({ pipeline_dismissed_at: ago(1) })]],
  })

  it('a live €39 claim moves the person\'s acquisition deal onto the €39 board (stage AND pipeline); a member stays; Cold beats the claim', async () => {
    seamWith(vi.fn().mockResolvedValue(inputs()))
    const { db, writesTo, argOf } = recordingDb({
      pipelines: PIPES, pipeline_stages: STAGES,
      deals: [
        { id: 'd-buy', contact_id: 'c-buy', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
        { id: 'd-mem', contact_id: 'c-mem', stage_id: 'h-member', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
        { id: 'd-cold', contact_id: 'c-cold', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
      ],
    })
    const out = await reclassifyAllContacts(db, { locationId: HATCH })
    const updates = writesTo('deals').filter((e) => argOf(e, 'update'))
    const toPaid = updates.find((e) => argOf(e, 'update')[1].stage_id === 'h-paid_trial_new_lead')
    expect(argOf(toPaid, 'update')[1]).toEqual({ stage_id: 'h-paid_trial_new_lead', pipeline_id: 'p-h-paid' })
    expect(argOf(toPaid, 'in')).toEqual(['in', 'id', ['d-buy']])
    const toCold = updates.find((e) => argOf(e, 'update')[1].stage_id === 'h-cold')
    expect(argOf(toCold, 'in')).toEqual(['in', 'id', ['d-cold']])
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', deals_moved: 2, deals_unchanged: 1, boards_moved: 1, errors: 0 })
  })

  it('a dry run reports the board histogram on the un1t path', async () => {
    seamWith(vi.fn().mockResolvedValue(inputs()))
    const { db, calls } = recordingDb({ pipelines: PIPES, pipeline_stages: STAGES, deals: [] })
    const out = await reclassifyAllContacts(db, { locationId: HATCH, dryRun: true })
    expect(calls.filter((e) => e.some((x) => Array.isArray(x) && ['update', 'insert', 'upsert'].includes(x[0])))).toHaveLength(0)
    expect(out).toMatchObject({ ok: true, board_histogram: { acquisition: 2, paid_trial: 1 }, stage_histogram: { paid_trial_new_lead: 1, member: 1, cold_lead: 1 } })
  })

  it('includeDisabled dry-runs a disabled paid_trial row as paid_trial_un1t', async () => {
    seamWith(vi.fn().mockResolvedValue(inputs()))
    const disabled = PIPES.map((p) => (p.key === 'paid_trial' ? { ...p, enabled: false } : p))
    const { db } = recordingDb({ pipelines: disabled, pipeline_stages: STAGES, deals: [] })
    const out = await reclassifyAllContacts(db, { locationId: HATCH, dryRun: true, includeDisabled: ['paid_trial'] })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', board_histogram: { acquisition: 2, paid_trial: 1 } })
  })

  it('the acquisition classify is the un1t one (TRIALDONE.2): two attended and an expired free trial is trial_done', async () => {
    // Relative to NOW, like attendedBooking: isoBefore counts back from a fixed
    // 1 Oct 2026, so from late Nov 2026 "last attended 3 days ago" read as
    // ~60 days and the contact classified dormant.
    const ago = (d) => new Date(Date.now() - d * 86_400_000).toISOString()
    const twoDone = { ...leadSnap(), recent_bookings: [attendedBooking(5), attendedBooking(3)], last_attended_at: ago(3), joined_at: ago(20), trial_expires_at: ago(1) }
    seamWith(vi.fn().mockResolvedValue(hatchInputs({ contacts: [{ id: 'c-two', name: 'Two', email: null, location_id: HATCH }], snapshots: [['c-two', twoDone]] })))
    const { db } = recordingDb({ pipelines: PIPES, pipeline_stages: [...STAGES, { id: 'h-trial-done', slug: 'trial_done', pipeline_id: 'p-h-acq', location_id: HATCH }], deals: [] })
    const out = await reclassifyAllContacts(db, { locationId: HATCH, dryRun: true })
    expect(out.stage_histogram).toEqual({ trial_done: 1 })
  })
})


// STILL39SEQ.1 — Stillorgan's €39 board is a contacts-input (Glofox) board, and
// its Day 7 and Trial Done columns are reached by TIME: the nightly pass makes
// those moves, so a move on the €39 board starts the studio's
// pipeline_stage_change sequences, guarded like the un1t path. Every other
// contacts-input board (Acquisition moves thousands a night) still fires
// nothing here.
describe('STILL39SEQ.1 — €39 board moves on the contacts path fire the stage-change trigger', () => {
  beforeEach(() => {
    vi.mocked(membershipReadsFor).mockReset()
    vi.mocked(logWarn).mockClear()
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    vi.mocked(triggerSequencesForPipelineStageChange).mockResolvedValue(undefined)
  })

  const STILL = 'loc-st'
  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const BOARDS = [
    { id: 'p-acq', location_id: STILL, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
    { id: 'p-paid', location_id: STILL, key: 'paid_trial', module: 'paid_trial', mode: 'derived', enabled: true, is_primary: false },
  ]
  const STAGES2 = [
    ...['new_lead', 'first_class', 'second_class', 'trial_done', 'converted', 'member', 'pack_member', 'classpass', 'gympass', 'cold_lead', 'dormant']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-acq', location_id: STILL })),
    ...['paid_trial_new_lead', 'paid_trial_first_class', 'paid_trial_day_7', 'paid_trial_done', 'paid_trial_converted']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-paid', location_id: STILL })),
  ]
  // Paid 8 days ago, one class since: Day 7 on the €39 board.
  const buyer = { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', joined_at: ago(8), created_at: ago(8), last_attended_at: ago(6), recent_bookings: [attendedBooking(6)] }
  const purchase = { id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(8), granted_at: ago(8), duration_days: 14 }
  // A long-gone ex-member: Dormant on Acquisition.
  const lapsed = { id: 'c-lapsed', name: 'Lapsed', email: null, glofox_membership_status: 'ex_member', last_attended_at: ago(400), joined_at: ago(800), created_at: ago(800), recent_bookings: [] }
  const fixtures = (over = {}) => ({
    pipelines: BOARDS, pipeline_stages: STAGES2, contacts: [buyer], trial_purchases: [purchase],
    pipeline_board_claims: [], locations: [{ id: STILL, settings: {} }],
    deals: [{ id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-paid_trial_first_class', pipeline_id: 'p-paid', location_id: STILL, status: 'open' }],
    ...over,
  })
  const moveOf = (rec, stageId) => rec.writesTo('deals').find((e) => rec.argOf(e, 'update')?.[1]?.stage_id === stageId)

  it('a move to Day 7 on the €39 board fires once with the studio, and the write is guarded on status open', async () => {
    const rec = recordingDb(fixtures())
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', deals_moved: 1 })
    const move = moveOf(rec, 's-paid_trial_day_7')
    expect(rec.argOf(move, 'eq')).toEqual(['eq', 'status', 'open'])
    expect(rec.argOf(move, 'select')).toEqual(['select', 'id'])
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-buyer', 'paid_trial_first_class', 'paid_trial_day_7', { locationId: STILL })
  })

  it('a move onto the €39 board from Acquisition fires too (the deal landed in a €39 column)', async () => {
    const rec = recordingDb(fixtures({ deals: [{ id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-pack_member', pipeline_id: 'p-acq', location_id: STILL, status: 'open' }] }))
    await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-buyer', 'pack_member', 'paid_trial_day_7', { locationId: STILL })
  })

  it('an Acquisition move at the same studio fires nothing and keeps the unguarded write', async () => {
    const rec = recordingDb(fixtures({
      contacts: [lapsed], trial_purchases: [],
      deals: [{ id: 'd-lapsed', contact_id: 'c-lapsed', stage_id: 's-member', pipeline_id: 'p-acq', location_id: STILL, status: 'open' }],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, deals_moved: 1 })
    const move = moveOf(rec, 's-dormant')
    expect(rec.argOf(move, 'eq')).toBeUndefined()
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('a dry run fires nothing', async () => {
    const rec = recordingDb(fixtures())
    await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })
})


// ---------------------------------------------------------------------------
// PACKCONVERT.1 (Richard, 9 Dec 2026) — someone who buys a class pack moves to
// Converted, as someone who buys a membership does. On the contacts path the
// purchases are the studio's own offer_purchases rows, read once per run and
// attached to every row before a claim or a placement is judged. A run that
// cannot read them places nobody.
// ---------------------------------------------------------------------------
describe('PACKCONVERT.1 — class packs bought, on the nightly pass (contacts path)', () => {
  beforeEach(() => {
    vi.mocked(membershipReadsFor).mockReset()
    vi.mocked(logWarn).mockClear()
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    vi.mocked(triggerSequencesForPipelineStageChange).mockResolvedValue(undefined)
  })

  const STILL = 'loc-st'
  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const BOARDS = [
    { id: 'p-acq', location_id: STILL, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true },
    { id: 'p-paid', location_id: STILL, key: 'paid_trial', module: 'paid_trial', mode: 'derived', enabled: true, is_primary: false },
    { id: 'p-prog', location_id: STILL, key: 'programmes', module: 'programmes', mode: 'derived', enabled: true, is_primary: false },
  ]
  const STAGES_ALL = [
    ...['new_lead', 'first_class', 'second_class', 'trial_done', 'converted', 'member', 'pack_member', 'classpass', 'gympass', 'cold_lead', 'dormant']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-acq', location_id: STILL })),
    ...['paid_trial_new_lead', 'paid_trial_first_class', 'paid_trial_day_7', 'paid_trial_done', 'paid_trial_converted']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-paid', location_id: STILL })),
    ...['programme_lead', 'programme_first_class', 'programme_converted']
      .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-prog', location_id: STILL })),
  ]
  const threeClasses = [attendedBooking(3), attendedBooking(6), attendedBooking(9)]
  // The €39 trial bought 20 days ago (its 14 days ended 6 days ago), three classes done.
  const paidTrialist = {
    id: 'c-paid', name: 'Paid Trialist', email: null, glofox_membership_status: 'trial', trial_credits_remaining: 0,
    joined_at: ago(20), created_at: ago(20), last_attended_at: ago(3), recent_bookings: threeClasses,
  }
  const paidTrial = { id: 'tp-1', location_id: STILL, contact_id: 'c-paid', status: 'granted', payment_status: 'paid', paid_at: ago(20), granted_at: ago(20), duration_days: 14 }
  // A free trialist with three classes done and no credits left.
  const freeTrialist = { ...paidTrialist, id: 'c-free', name: 'Free Trialist' }
  const packBought = (contactId, over = {}) => ({
    id: `op-${contactId}`, location_id: STILL, contact_id: contactId, state: 'paid', paid_at: ago(1), sale_offers: { category: 'class_pack' }, ...over,
  })
  const dealAt = (contactId, stage, pipeline) => ({ id: `d-${contactId}`, contact_id: contactId, stage_id: `s-${stage}`, pipeline_id: pipeline, location_id: STILL, status: 'open' })
  const fixtures = (over = {}) => ({
    pipelines: BOARDS, pipeline_stages: STAGES_ALL,
    contacts: [paidTrialist, freeTrialist],
    deals: [dealAt('c-paid', 'paid_trial_done', 'p-paid'), dealAt('c-free', 'trial_done', 'p-acq')],
    trial_purchases: [paidTrial], pipeline_board_claims: [],
    locations: [{ id: STILL, settings: { pipelines: { programmes: { lead_sources: ['meta_50plus'], glofox_plan_patterns: [] } } } }],
    offer_purchases: [], ...over,
  })
  const stageMoves = (rec) => rec.writesTo('deals').filter((e) => rec.argOf(e, 'update')).map((e) => [rec.argOf(e, 'in')?.[2], rec.argOf(e, 'update')[1]])

  it('nothing bought: both trialists stay in Trial Done', async () => {
    const rec = recordingDb(fixtures())
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', contacts_seen: 2, deals_moved: 0, deals_unchanged: 2, errors: 0 })
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('a class pack bought: the €39 trialist moves to that board\'s Converted and the free trialist to the funnel\'s', async () => {
    const rec = recordingDb(fixtures({ offer_purchases: [packBought('c-paid'), packBought('c-free')] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({
      ok: true, deals_moved: 2, deals_unchanged: 0, boards_moved: 0, errors: 0,
      movement_matrix: { paid_trial_done: { paid_trial_converted: 1 }, trial_done: { converted: 1 } },
    })
    expect(stageMoves(rec)).toEqual(expect.arrayContaining([
      [['d-c-paid'], { stage_id: 's-paid_trial_converted' }],
      [['d-c-free'], { stage_id: 's-converted' }],
    ]))
    expect(stageMoves(rec)).toHaveLength(2)
  })

  it('the €39 board\'s Converted move fires its follow-up once; the funnel\'s nightly move fires none, as a new member\'s does not', async () => {
    const rec = recordingDb(fixtures({ offer_purchases: [packBought('c-paid'), packBought('c-free')] }))
    await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([
      ['c-paid', 'paid_trial_done', 'paid_trial_converted', { locationId: STILL }],
    ])
  })

  it('reads offer_purchases once per run, scoped to the studio and to paid rows', async () => {
    const rec = recordingDb(fixtures({ offer_purchases: [packBought('c-paid')] }))
    await reclassifyAllContacts(rec.db, { locationId: STILL })
    const reads = rec.calls.filter((e) => e[0] === 'offer_purchases')
    expect(reads).toHaveLength(1)
    expect(reads[0]).toEqual(expect.arrayContaining([['eq', 'location_id', STILL], ['eq', 'state', 'paid']]))
  })

  it('a membership offer, a gift card, an unpaid checkout or another studio\'s pack moves nobody', async () => {
    const rec = recordingDb(fixtures({
      offer_purchases: [
        packBought('c-paid', { sale_offers: { category: 'membership' } }),
        packBought('c-free', { sale_offers: { category: 'gift_card' } }),
        packBought('c-free', { id: 'op-unpaid', state: 'created', paid_at: null }),
        packBought('c-free', { id: 'op-elsewhere', location_id: 'loc-other' }),
      ],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, deals_moved: 0, deals_unchanged: 2 })
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('purchases that could not be read fail the run: audit row failed, no claim, no deal, nobody moved', async () => {
    const rec = recordingDb(fixtures({ offer_purchases: [packBought('c-paid')] }), { errors: { offer_purchases: 'op down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: false, error: 'pack purchases unavailable: pack_purchases_unreadable', run_id: 'run-1' })
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(rec.writesTo('pipeline_board_claims')).toHaveLength(0)
    const close = rec.writesTo('pipeline_classification_runs').find((e) => rec.argOf(e, 'update'))
    expect(rec.argOf(close, 'update')[1]).toMatchObject({ status: 'failed', error_message: 'pack purchases unavailable: pack_purchases_unreadable' })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('a studio with the funnel alone fails the same way: a pack buyer is never put back in Trial Done on a guess', async () => {
    const rec = recordingDb(
      fixtures({ pipelines: [BOARDS[0]], contacts: [freeTrialist], deals: [dealAt('c-free', 'converted', 'p-acq')], trial_purchases: [], offer_purchases: [packBought('c-free')] }),
      { errors: { offer_purchases: 'op down' } },
    )
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: false, error: 'pack purchases unavailable: pack_purchases_unreadable' })
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('already in Converted: left there, nothing written, nothing fired', async () => {
    const rec = recordingDb(fixtures({
      deals: [dealAt('c-paid', 'paid_trial_converted', 'p-paid'), dealAt('c-free', 'converted', 'p-acq')],
      offer_purchases: [packBought('c-paid'), packBought('c-free')],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, deals_moved: 0, deals_unchanged: 2 })
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('a dry run shows the pack buyers in Converted and writes nothing', async () => {
    const rec = recordingDb(fixtures({ offer_purchases: [packBought('c-paid'), packBought('c-free')] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
    expect(out).toMatchObject({ ok: true, deals_moved: 2, stage_histogram: { paid_trial_converted: 1, converted: 1 } })
    expect(rec.calls.filter((e) => e.some((x) => Array.isArray(x) && ['update', 'insert', 'upsert'].includes(x[0])))).toHaveLength(0)
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  // The claims are judged with the purchases attached. A programme lead whose
  // claim is 80 days old and who never trained would be quiet (60 days), but a
  // pack bought 30 days ago puts them inside their Converted window: the claim
  // is live, so enquiring again must not start a new claim (dated after the
  // purchase, it would put them back in the Lead column).
  it('a pack buyer who enquires again inside the Converted window keeps their programme claim', async () => {
    const lead = {
      id: 'c-prog', name: 'Programme Lead', email: null, glofox_membership_status: 'lead', joined_at: ago(90), created_at: ago(90),
      recent_bookings: [], last_lead_source: 'meta_50plus', last_lead_source_at: ago(1),
    }
    const run = async (offerPurchases) => {
      const rec = recordingDb(fixtures({
        contacts: [lead], deals: [dealAt('c-prog', 'programme_converted', 'p-prog')], trial_purchases: [],
        pipeline_board_claims: [{ contact_id: 'c-prog', location_id: STILL, board_key: 'programmes', claimed_at: ago(80), source: 'lead_source' }],
        offer_purchases: offerPurchases,
      }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      return { out, rec }
    }
    const bought = await run([packBought('c-prog', { paid_at: ago(30) })])
    expect(bought.rec.writesTo('pipeline_board_claims')).toHaveLength(0)
    expect(bought.out).toMatchObject({ ok: true, deals_moved: 0, deals_unchanged: 1 })
    // with nothing bought the same enquiry does renew the quiet claim, as before
    const nothing = await run([])
    expect(nothing.rec.writesTo('pipeline_board_claims')).toHaveLength(1)
    expect(nothing.out).toMatchObject({ ok: true, movement_matrix: { programme_converted: { programme_lead: 1 } } })
  })

  it('a un1t.online studio reads no offer_purchases: its snapshot carries the purchases', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-bea', name: 'Bea', email: null, location_id: HATCH }],
      snapshots: [['c-bea', leadSnap()]],
    })))
    const { db, tables } = recordingDb({ pipelines: HATCH_PIPELINES, pipeline_stages: HATCH_STAGES, deals: [] })
    const out = await reclassifyAllContacts(db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online' })
    expect(tables()).not.toContain('offer_purchases')
  })
})


// ---------------------------------------------------------------------------
// PIPEBUILD.3d — configured offer boards (module `offer`) on the nightly pass:
// their config and claims are loaded, the router places by descriptor, their
// moves AND creates fire the stage follow-ups (one mass guard per stage), a
// silent board places without firing, an unreadable claim fails the run, and a
// studio with no offer board runs exactly as before.
// ---------------------------------------------------------------------------
describe('PIPEBUILD.3d — offer boards on the nightly pass', () => {
  beforeEach(() => {
    vi.mocked(membershipReadsFor).mockReset()
    vi.mocked(logWarn).mockClear()
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    vi.mocked(triggerSequencesForPipelineStageChange).mockResolvedValue(undefined)
  })

  const STILL = 'loc-st'
  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const ACQ = { id: 'p-acq', location_id: STILL, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true, board_type: null, config: {}, priority: 100 }
  const PAID = { id: 'p-paid', location_id: STILL, key: 'paid_trial', module: 'paid_trial', mode: 'derived', enabled: true, is_primary: false, board_type: null, config: {}, priority: 100 }
  const CORP_CONFIG = {
    entry: { type: 'lead_source', values: ['corp_x'] },
    stages: [
      { role: 'new', slug: 'o_corp_new', name: 'New' },
      { role: 'first_class', slug: 'o_corp_first_class', name: 'First class' },
      { role: 'done', slug: 'o_corp_done', name: 'Done' },
      { role: 'converted', slug: 'o_corp_converted', name: 'Converted' },
    ],
    duration_days: 14,
  }
  const CORP = { id: 'p-corp', location_id: STILL, key: 'o_corp', module: 'offer', mode: 'derived', enabled: true, is_primary: false, board_type: 'offer', config: CORP_CONFIG, priority: 10, baseline_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00.123456+00:00' } // PIPEBUILD.5c: baselined, so it places and fires as in PR 3
  const ACQ_STAGES = ['new_lead', 'first_class', 'second_class', 'trial_done', 'converted', 'member', 'pack_member', 'classpass', 'gympass', 'cold_lead', 'dormant']
    .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-acq', location_id: STILL }))
  const PAID_STAGES = ['paid_trial_new_lead', 'paid_trial_first_class', 'paid_trial_day_7', 'paid_trial_done', 'paid_trial_converted']
    .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-paid', location_id: STILL }))
  const CORP_STAGES = ['o_corp_new', 'o_corp_first_class', 'o_corp_done', 'o_corp_converted']
    .map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-corp', location_id: STILL }))

  // A corp lead from yesterday, no class yet: Corp New.
  const corpNew = (id, over = {}) => ({ id, name: id, email: null, glofox_membership_status: 'lead', joined_at: ago(1), created_at: ago(1), recent_bookings: [], last_lead_source: 'corp_x', last_lead_source_at: ago(1), ...over })
  // A corp lead from 3 days ago who came to a class yesterday: Corp First class.
  const corpAttended = (id) => corpNew(id, { last_lead_source_at: ago(3), recent_bookings: [attendedBooking(1)], last_attended_at: ago(1) })
  const acqDeal = (id, contactId, slug = 'new_lead') => ({ id, contact_id: contactId, stage_id: `s-${slug}`, pipeline_id: 'p-acq', location_id: STILL, status: 'open' })

  const corpFixtures = (over = {}) => ({
    pipelines: [ACQ, CORP], pipeline_stages: [...ACQ_STAGES, ...CORP_STAGES],
    contacts: [corpNew('c-new'), corpAttended('c-move')],
    deals: [acqDeal('d-move', 'c-move')],
    pipeline_board_claims: [], locations: [{ id: STILL, settings: {}, membership_source: 'glofox' }],
    ...over,
  })

  it('noOfferBoardIdenticalToday: acquisition + €39 board, no offer board → the recorded calls of today (only the pipelines select grew)', async () => {
    const buyer = { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', joined_at: ago(8), created_at: ago(8), last_attended_at: ago(6), recent_bookings: [attendedBooking(6)] }
    const lapsed = { id: 'c-lapsed', name: 'Lapsed', email: null, glofox_membership_status: 'ex_member', last_attended_at: ago(400), joined_at: ago(800), created_at: ago(800), recent_bookings: [] }
    const fresh = { id: 'c-fresh', name: 'Fresh', email: null, glofox_membership_status: 'lead', joined_at: ago(1), created_at: ago(1), recent_bookings: [] }
    const rec = recordingDb({
      pipelines: [ACQ, PAID], pipeline_stages: [...ACQ_STAGES, ...PAID_STAGES],
      contacts: [buyer, lapsed, fresh],
      trial_purchases: [{ id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(8), granted_at: ago(8), duration_days: 14 }],
      pipeline_board_claims: [], locations: [{ id: STILL, settings: {} }],
      deals: [
        { id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-paid_trial_first_class', pipeline_id: 'p-paid', location_id: STILL, status: 'open' },
        acqDeal('d-lapsed', 'c-lapsed', 'member'),
      ],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, source: 'cron', userId: 'u-1' })
    // Recorded against the orchestrator BEFORE PIPEBUILD.3d (ff83a44e1), same
    // fixture: identical calls, order and payloads, except that the pipelines
    // select names the three board-settings columns and (PIPEBUILD.5o) reads
    // every board at the studio, the switched-on ones kept in memory; and
    // (PACKCONVERT.1) the one offer_purchases read after the contacts.
    expect(rec.calls).toEqual([
      ['pipeline_classification_runs',
        ['insert', { location_id: STILL, source: 'cron', dry_run: false, status: 'running', created_by: 'u-1' }],
        ['select', 'id'], ['single']],
      ['pipelines',
        ['select', 'id, key, module, mode, enabled, is_primary, board_type, config, priority, baseline_at, updated_at'],
        ['eq', 'location_id', STILL]],
      ['pipeline_stages', ['select', 'id, slug, pipeline_id'], ['eq', 'location_id', STILL], ['in', 'pipeline_id', ['p-acq', 'p-paid']]],
      ['contacts',
        ['select', 'id, name, email, glofox_membership_status, glofox_membership_state, glofox_membership_expiry, last_attended_at, total_attended_7d, total_attended_30d, last_payment_at, joined_at, created_at, trial_credits_remaining, recent_bookings, converted_at, pack_customer_at, pipeline_dismissed_at, gympass_member_id, last_lead_source_at'],
        ['eq', 'location_id', STILL], ['order', 'id', { ascending: true }], ['range', 0, 999]],
      // STUDIOLINKED.1 — the links that bring in contacts filed at another studio (none here).
      ['contact_studios', ['select', 'contact_id'], ['eq', 'location_id', STILL], ['eq', 'status', 'active'], ['order', 'contact_id', { ascending: true }], ['range', 0, 999]],
      // PACKCONVERT.1 — the class packs bought here, one read per run, before any claim is judged (none here).
      ['offer_purchases', ['select', 'id, contact_id, paid_at, sale_offers!inner(category)'], ['eq', 'location_id', STILL], ['eq', 'state', 'paid'], ['order', 'id', { ascending: true }], ['range', 0, 999]],
      ['locations', ['select', 'settings'], ['eq', 'id', STILL], ['maybeSingle']],
      ['trial_purchases',
        ['select', 'id, contact_id, status, payment_status, paid_at, granted_at, duration_days, plan_code, landing_path, page_id'],
        ['eq', 'location_id', STILL], ['order', 'id', { ascending: true }], ['range', 0, 999]],
      ['pipeline_board_claims',
        ['select', 'contact_id, claimed_at, source'],
        ['eq', 'location_id', STILL], ['eq', 'board_key', 'programmes'], ['order', 'contact_id', { ascending: true }], ['range', 0, 999]],
      ['deals',
        ['select', 'id, contact_id, stage_id, pipeline_id'],
        ['eq', 'location_id', STILL], ['eq', 'status', 'open'], ['in', 'pipeline_id', ['p-acq', 'p-paid']],
        ['order', 'id', { ascending: true }], ['range', 0, 999]],
      ['deals', ['update', { stage_id: 's-paid_trial_day_7' }], ['in', 'id', ['d-buyer']], ['eq', 'status', 'open'], ['select', 'id']],
      ['deals', ['update', { stage_id: 's-dormant' }], ['in', 'id', ['d-lapsed']]],
      ['deals', ['insert', { title: 'Fresh', contact_id: 'c-fresh', stage_id: 's-new_lead', pipeline_id: 'p-acq', location_id: STILL, status: 'open' }]],
      ['pipeline_classification_runs',
        ['update', {
          status: 'success', contacts_seen: 3, deals_moved: 2, deals_unchanged: 0, deals_created: 1, errors: 0,
          movement_matrix: { paid_trial_first_class: { paid_trial_day_7: 1 }, member: { dormant: 1 }, '': { new_lead: 1 } },
          samples: [
            { contact_id: 'c-buyer', contact_name: 'Buyer', from_slug: 'paid_trial_first_class', to_slug: 'paid_trial_day_7' },
            { contact_id: 'c-lapsed', contact_name: 'Lapsed', from_slug: 'member', to_slug: 'dormant' },
          ],
          finished_at: '<iso>', duration_ms: '<ms>',
        }],
        ['eq', 'id', 'run-1']],
    ])
    // The one trigger of today: the €39 move. The acquisition create fires nothing.
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([
      ['c-buyer', 'paid_trial_first_class', 'paid_trial_day_7', { locationId: STILL }],
    ])
    expect(out).toEqual({
      ok: true, run_id: 'run-1', contacts_seen: 3, deals_moved: 2, deals_unchanged: 0, deals_created: 1, errors: 0,
      movement_matrix: { paid_trial_first_class: { paid_trial_day_7: 1 }, member: { dormant: 1 }, '': { new_lead: 1 } },
      samples: [
        { contact_id: 'c-buyer', contact_name: 'Buyer', from_slug: 'paid_trial_first_class', to_slug: 'paid_trial_day_7' },
        { contact_id: 'c-lapsed', contact_name: 'Lapsed', from_slug: 'member', to_slug: 'dormant' },
      ],
      pipelines_skipped: [], deals_left_board: 0, creates_withheld: 0, other_studio_check: 'ok',
      input_source: 'contacts', boards_moved: 0, duplicate_deals_closed: 0, claims_pending: 0,
    })
  })

  it('placesIntoOfferBoard: a new corp lead gets a Corp deal, an acquisition deal moves onto the Corp board (stage AND pipeline), claims recorded first', async () => {
    const rec = recordingDb(corpFixtures())
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })

    // The offer board's fields are read (offer requiredFields), and its stages and deals.
    const contactsRead = rec.calls.find((e) => e[0] === 'contacts')
    expect(rec.argOf(contactsRead, 'select')[1]).toMatch(/last_lead_source, /)
    expect(rec.argOf(contactsRead, 'select')[1]).toMatch(/glofox_membership_plan/)
    const stagesRead = rec.calls.find((e) => e[0] === 'pipeline_stages')
    expect(rec.argOf(stagesRead, 'in')).toEqual(['in', 'pipeline_id', ['p-acq', 'p-corp']])

    // The recorded offer claims (both people, board_key = the board's key) land before any deal write.
    const claimWrites = rec.writesTo('pipeline_board_claims')
    expect(claimWrites).toHaveLength(1)
    const upsert = rec.argOf(claimWrites[0], 'upsert')
    expect(upsert[1].map((r) => [r.contact_id, r.board_key, r.source]).sort()).toEqual([['c-move', 'o_corp', 'lead_source'], ['c-new', 'o_corp', 'lead_source']])
    const firstDealWrite = rec.calls.findIndex((e) => e[0] === 'deals' && (rec.argOf(e, 'update') || rec.argOf(e, 'insert')))
    expect(rec.calls.indexOf(claimWrites[0])).toBeLessThan(firstDealWrite)

    const updates = rec.writesTo('deals').filter((e) => rec.argOf(e, 'update'))
    expect(updates).toHaveLength(1)
    expect(rec.argOf(updates[0], 'update')[1]).toEqual({ stage_id: 's-o_corp_first_class', pipeline_id: 'p-corp' })
    expect(rec.argOf(updates[0], 'in')).toEqual(['in', 'id', ['d-move']])
    // A firing board: the move is guarded on open and returns the ids it changed.
    expect(rec.argOf(updates[0], 'eq')).toEqual(['eq', 'status', 'open'])

    const inserts = rec.writesTo('deals').filter((e) => rec.argOf(e, 'insert'))
    expect(inserts).toHaveLength(1)
    expect(rec.argOf(inserts[0], 'insert')[1]).toMatchObject({ contact_id: 'c-new', stage_id: 's-o_corp_new', pipeline_id: 'p-corp', location_id: STILL, status: 'open' })

    // The legacy claim tables are not read for an offer-only studio.
    expect(rec.tables()).not.toContain('trial_purchases')
    expect(out).toMatchObject({
      ok: true, input_source: 'contacts', deals_moved: 1, deals_created: 1, boards_moved: 1, errors: 0, claims_pending: 2,
      movement_matrix: { new_lead: { o_corp_first_class: 1 }, '': { o_corp_new: 1 } },
    })
  })

  it('offerCreatesFireNullToSlug: a Corp create fires null → o_corp_new after the insert, the move fires from its old stage; a failed insert fires nothing', async () => {
    const rec = recordingDb(corpFixtures())
    await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual(expect.arrayContaining([
      ['c-new', null, 'o_corp_new', { locationId: STILL }],
      ['c-move', 'new_lead', 'o_corp_first_class', { locationId: STILL }],
    ]))
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(2)

    vi.mocked(triggerSequencesForPipelineStageChange).mockClear()
    const failing = recordingDb(corpFixtures(), { insertErrors: { deals: (row) => (row?.contact_id === 'c-new' ? 'insert refused' : null) } })
    const out = await reclassifyAllContacts(failing.db, { locationId: STILL })
    expect(out).toMatchObject({ deals_created: 0, errors: 1 })
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([
      ['c-move', 'new_lead', 'o_corp_first_class', { locationId: STILL }],
    ])
  })

  it('an acquisition create at an offer studio still fires nothing (only offer boards fire their creates)', async () => {
    const fresh = { id: 'c-fresh', name: 'Fresh', email: null, glofox_membership_status: 'lead', joined_at: ago(1), created_at: ago(1), recent_bookings: [] }
    const rec = recordingDb(corpFixtures({ contacts: [fresh], deals: [] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, deals_created: 1 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('massGuardHoldsCreates: creates and moves into one Corp stage count together; 51 holds the whole stage, 50 fires every one', async () => {
    const build = (creates, moves) => {
      const contacts = []
      const deals = []
      for (let i = 0; i < creates; i++) contacts.push(corpNew(`c-cr-${String(i).padStart(2, '0')}`))
      for (let i = 0; i < moves; i++) {
        const id = `c-mv-${String(i).padStart(2, '0')}`
        contacts.push(corpNew(id))
        deals.push(acqDeal(`d-mv-${String(i).padStart(2, '0')}`, id))
      }
      return corpFixtures({ contacts, deals })
    }
    const held = recordingDb(build(30, 21))
    const heldOut = await reclassifyAllContacts(held.db, { locationId: STILL })
    expect(heldOut).toMatchObject({ ok: true, deals_created: 30, deals_moved: 21 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'stage trigger held: mass move', expect.objectContaining({ to_slug: 'o_corp_new', moves: 51, limit: 50 }))

    vi.mocked(triggerSequencesForPipelineStageChange).mockClear()
    const fires = recordingDb(build(30, 20))
    await reclassifyAllContacts(fires.db, { locationId: STILL })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledTimes(50)
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-cr-00', null, 'o_corp_new', { locationId: STILL })
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-mv-00', 'new_lead', 'o_corp_new', { locationId: STILL })
  })

  it('silentBoardFiresNothing: a silent board still places (create + move) but no follow-up starts; the €39 board beside it still fires', async () => {
    const buyer = { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', joined_at: ago(8), created_at: ago(8), last_attended_at: ago(6), recent_bookings: [attendedBooking(6)] }
    const rec = recordingDb(corpFixtures({
      pipelines: [ACQ, PAID, CORP], pipeline_stages: [...ACQ_STAGES, ...PAID_STAGES, ...CORP_STAGES],
      contacts: [corpNew('c-new'), corpAttended('c-move'), buyer],
      deals: [acqDeal('d-move', 'c-move'), { id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-paid_trial_first_class', pipeline_id: 'p-paid', location_id: STILL, status: 'open' }],
      trial_purchases: [{ id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(8), granted_at: ago(8), duration_days: 14 }],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, silentBoardIds: ['p-corp'] })
    expect(out).toMatchObject({ ok: true, deals_created: 1, deals_moved: 2, boards_moved: 1 })
    const inserts = rec.writesTo('deals').filter((e) => rec.argOf(e, 'insert'))
    expect(rec.argOf(inserts[0], 'insert')[1]).toMatchObject({ contact_id: 'c-new', stage_id: 's-o_corp_new', pipeline_id: 'p-corp' })
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([
      ['c-buyer', 'paid_trial_first_class', 'paid_trial_day_7', { locationId: STILL }],
    ])
  })

  it('offerMatchedPurchaseNotAPaidClaim (nightly): a trial_purchase offer board\'s buyer is never placed on the €39 board', async () => {
    // The offer board sorts AFTER the €39 board (250 > 200): were the purchase
    // also a €39 paid claim, the buyer would land on the €39 board.
    const RESET = { ...CORP, id: 'p-reset', key: 'o_reset', priority: 250, config: { ...CORP_CONFIG, entry: { type: 'trial_purchase', match: 'plan_code', values: ['RESET14'] }, stages: CORP_CONFIG.stages.map((st) => ({ ...st, slug: st.slug.replace('corp_', 'reset_') })) } }
    const RESET_STAGES = ['o_reset_new', 'o_reset_first_class', 'o_reset_done', 'o_reset_converted'].map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-reset', location_id: STILL }))
    const buyer = { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', joined_at: ago(2), created_at: ago(2), recent_bookings: [] }
    const eur39 = { id: 'c-39', name: 'Buyer39', email: null, glofox_membership_status: 'trial', joined_at: ago(2), created_at: ago(2), recent_bookings: [] }
    const rec = recordingDb(corpFixtures({
      pipelines: [ACQ, PAID, RESET], pipeline_stages: [...ACQ_STAGES, ...PAID_STAGES, ...RESET_STAGES],
      contacts: [buyer, eur39], deals: [],
      trial_purchases: [
        { id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(2), granted_at: ago(2), duration_days: 14, plan_code: 'RESET14', landing_path: null, page_id: null },
        { id: 'tp-2', location_id: STILL, contact_id: 'c-39', status: 'granted', payment_status: 'paid', paid_at: ago(2), granted_at: ago(2), duration_days: 14, plan_code: 'EUR39', landing_path: null, page_id: null },
      ],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
    expect(out).toMatchObject({ ok: true, board_histogram: { o_reset: 1, paid_trial: 1 } })
  })

  it('offerClaimReadFailureFailsRun: an unreadable pipeline_board_claims read fails the run before any write', async () => {
    const rec = recordingDb(corpFixtures(), { errors: { pipeline_board_claims: 'claims down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: false, error: 'claims unavailable: claims_unreadable' })
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(rec.writesTo('pipeline_board_claims')).toHaveLength(0)
    const close = rec.writesTo('pipeline_classification_runs').find((e) => rec.argOf(e, 'update'))
    expect(rec.argOf(close, 'update')[1]).toMatchObject({ status: 'failed', error_message: 'claims unavailable: claims_unreadable' })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('an offer claim read failure also stops a run whose €39 claims read fine (nothing written, programme claims included)', async () => {
    const fifty = { id: 'c-fifty', name: 'Fifty', email: null, glofox_membership_status: 'lead', joined_at: ago(1), created_at: ago(1), recent_bookings: [], last_lead_source: 'meta_50plus', last_lead_source_at: ago(1) }
    const PROG = { id: 'p-prog', location_id: STILL, key: 'programmes', module: 'programmes', mode: 'derived', enabled: true, is_primary: false, board_type: null, config: {}, priority: 100 }
    const TAGGED = { ...CORP, config: { ...CORP_CONFIG, entry: { type: 'tag', values: ['corp'] } } }
    const rec = recordingDb(corpFixtures({
      pipelines: [ACQ, PROG, TAGGED], contacts: [fifty], deals: [], trial_purchases: [],
      locations: [{ id: STILL, settings: { pipelines: { programmes: { lead_sources: ['meta_50plus'] } } }, membership_source: 'glofox' }],
    }), { errors: { contact_tags: 'tags down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: false, error: 'claims unavailable: tags_unreadable' })
    expect(rec.writesTo('pipeline_board_claims')).toHaveLength(0)
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('dryRunIncludesDisabledOfferBoard: includeDisabledBoardIds previews a disabled offer board by id; a real run never reads it', async () => {
    const off = { ...CORP, enabled: false }
    const rec = recordingDb(corpFixtures({ pipelines: [ACQ, off] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true, includeDisabledBoardIds: ['p-corp'] })
    const pipelineCalls = rec.calls.filter((e) => e[0] === 'pipelines')
    expect(pipelineCalls).toHaveLength(2)
    expect(rec.argOf(pipelineCalls[1], 'select')).toEqual(['select', 'id, key, module, mode, enabled, is_primary, board_type, config, priority, baseline_at, updated_at'])
    expect(pipelineCalls[1]).toContainEqual(['eq', 'enabled', false])
    expect(pipelineCalls[1]).toContainEqual(['in', 'id', ['p-corp']])
    expect(rec.calls.filter((e) => e.some((x) => Array.isArray(x) && ['update', 'insert', 'upsert'].includes(x[0])))).toHaveLength(0)
    expect(out).toMatchObject({
      ok: true, deals_moved: 1, deals_created: 1, claims_pending: 2,
      board_histogram: { o_corp: 2 }, stage_histogram: { o_corp_new: 1, o_corp_first_class: 1 },
    })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()

    const real = recordingDb(corpFixtures({ pipelines: [ACQ, off] }))
    await reclassifyAllContacts(real.db, { locationId: STILL, includeDisabledBoardIds: ['p-corp'] })
    expect(real.calls.filter((e) => e[0] === 'pipelines')).toHaveLength(1)
    expect(real.writesTo('pipeline_board_claims')).toHaveLength(0)
  })

  it('includeDisabledBoardIds ignores a disabled row that is not an offer board', async () => {
    const offPaid = { ...PAID, enabled: false }
    const rec = recordingDb(corpFixtures({ pipelines: [ACQ, offPaid] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true, includeDisabledBoardIds: ['p-paid'] })
    expect(out.ok).toBe(true)
    expect(out.pipelines_skipped).toEqual(['paid_trial'])
    expect(rec.tables()).not.toContain('trial_purchases')
  })

  it('an offer board whose config will not parse is held: skipped, its deals neither moved nor duplicated', async () => {
    const broken = { ...CORP, config: { entry: { type: 'nope' } } }
    const rec = recordingDb(corpFixtures({
      pipelines: [ACQ, broken],
      deals: [{ id: 'd-new', contact_id: 'c-new', stage_id: 's-o_corp_new', pipeline_id: 'p-corp', location_id: STILL, status: 'open' }],
      contacts: [corpNew('c-new')],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, deals_moved: 0, deals_created: 0, deals_held: 1, pipelines_skipped: ['o_corp'] })
    // Its deals are read (so its people are recognised), its stages are not targets.
    const dealsRead = rec.calls.find((e) => e[0] === 'deals' && rec.argOf(e, 'select'))
    expect(rec.argOf(dealsRead, 'in')).toEqual(['in', 'pipeline_id', ['p-acq', 'p-corp']])
    const stagesRead = rec.calls.find((e) => e[0] === 'pipeline_stages')
    expect(rec.argOf(stagesRead, 'in')).toEqual(['in', 'pipeline_id', ['p-acq']])
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  // PIPEBUILD.5o — an owner switches an offer board off to edit it: its people
  // stay where they are (no move, no second deal on another board, so no
  // other board's follow-up starts). A switched-off built-in board is today.
  it('a switched-off offer board holds its people: no move, no deal elsewhere, nothing fired', async () => {
    const off = { ...CORP, enabled: false }
    const rec = recordingDb(corpFixtures({
      pipelines: [ACQ, off, { ...PAID, enabled: false }],
      contacts: [corpAttended('c-held'), corpNew('c-fresh')],
      deals: [{ id: 'd-held', contact_id: 'c-held', stage_id: 's-o_corp_new', pipeline_id: 'p-corp', location_id: STILL, status: 'open' }],
    }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, deals_held: 1, deals_moved: 0, deals_created: 1, pipelines_skipped: [] })
    // The switched-off offer board's deals are read; the built-in one's are not.
    const dealsRead = rec.calls.find((e) => e[0] === 'deals' && rec.argOf(e, 'select'))
    expect(rec.argOf(dealsRead, 'in')).toEqual(['in', 'pipeline_id', ['p-acq', 'p-corp']])
    const stagesRead = rec.calls.find((e) => e[0] === 'pipeline_stages')
    expect(rec.argOf(stagesRead, 'in')).toEqual(['in', 'pipeline_id', ['p-acq']])
    // Only the deal-less contact is created (on acquisition); c-held is untouched.
    const dealWrites = rec.writesTo('deals')
    expect(dealWrites).toHaveLength(1)
    expect(rec.argOf(dealWrites[0], 'insert')[1]).toMatchObject({ contact_id: 'c-fresh', pipeline_id: 'p-acq' })
    expect(JSON.stringify(dealWrites)).not.toContain('c-held')
    expect(JSON.stringify(dealWrites)).not.toContain('d-held')
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('a failed boards read places nobody (the switched-off boards come from the same read)', async () => {
    const rec = recordingDb(corpFixtures({ pipelines: [ACQ, { ...CORP, enabled: false }] }), { errors: { pipelines: 'down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: false, error: 'pipeline load: down' })
    expect(rec.writesTo('deals')).toHaveLength(0)
  })

  it('a dry run previewing the switched-off board runs it, not holds it', async () => {
    const off = { ...CORP, enabled: false }
    const rec = recordingDb(corpFixtures({ pipelines: [ACQ, off] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true, includeDisabledBoardIds: ['p-corp'] })
    expect(out.deals_held).toBeUndefined()
    expect(out).toMatchObject({ ok: true, board_histogram: { o_corp: 2 } })
  })

  it('an offer board at a un1t.online studio is refused (un1t_online_studio); the un1t boards run as before', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-l', name: 'L', email: null, location_id: HATCH }],
      snapshots: [['c-l', leadSnap()]],
    })))
    const offerAtHatch = { ...CORP, location_id: HATCH }
    const rec = recordingDb({
      pipelines: [HATCH_PIPELINES[0], offerAtHatch], pipeline_stages: HATCH_STAGES, deals: [],
      locations: [{ id: HATCH, membership_source: 'un1t_online' }],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', pipelines_skipped: ['o_corp'], board_histogram: { acquisition: 1 } })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_corp', reason: 'un1t_online_studio' }))
  })

  it('an offer board beside a un1t board at a studio not labelled un1t.online is still refused (mixed_input_sources)', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-l', name: 'L', email: null, location_id: HATCH }],
      snapshots: [['c-l', leadSnap()]],
    })))
    const rec = recordingDb({
      pipelines: [HATCH_PIPELINES[0], { ...CORP, location_id: HATCH }], pipeline_stages: HATCH_STAGES, deals: [],
      locations: [{ id: HATCH, membership_source: 'none' }],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', pipelines_skipped: ['o_corp'] })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_corp', reason: 'mixed_input_sources' }))
  })

  it('unreadableSourceWithTrialPurchaseOffer at a un1t-boards studio keeps its answer: the offer board is refused, the un1t boards still run', async () => {
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-l', name: 'L', email: null, location_id: HATCH }],
      snapshots: [['c-l', leadSnap()]],
    })))
    const RESET = { ...CORP, location_id: HATCH, id: 'p-reset', key: 'o_reset', config: { ...CORP_CONFIG, entry: { type: 'trial_purchase', match: 'plan_code', values: ['RESET14'] } } }
    const rec = recordingDb({
      pipelines: [HATCH_PIPELINES[0], RESET], pipeline_stages: HATCH_STAGES, deals: [],
    }, { errors: { locations: 'locations down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', pipelines_skipped: ['o_reset'] })
  })

  it('offerBoardRefusedAtUn1tStudioAlone: a un1t.online studio with ONLY an offer board enabled reads no contacts, writes nothing, fires nothing', async () => {
    const offerAtHatch = { ...CORP, location_id: HATCH }
    const rec = recordingDb({
      pipelines: [offerAtHatch], pipeline_stages: CORP_STAGES.map((st) => ({ ...st, location_id: HATCH })),
      contacts: [corpNew('c-new')], deals: [], pipeline_board_claims: [],
      locations: [{ id: HATCH, membership_source: 'un1t_online' }],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, contacts_seen: 0, deals_created: 0, pipelines_skipped: ['o_corp'] })
    expect(rec.tables()).not.toContain('contacts')
    expect(rec.tables()).not.toContain('pipeline_board_claims')
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    expect(membershipReadsFor).not.toHaveBeenCalled()
    const locRead = rec.calls.find((e) => e[0] === 'locations')
    expect(locRead).toEqual(['locations', ['select', 'membership_source'], ['eq', 'id', HATCH], ['maybeSingle']])
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_corp', reason: 'un1t_online_studio' }))
  })

  it('unreadableSourceWithTrialPurchaseOfferPlacesNobody (nightly): an unreadable membership_source beside a trial_purchase offer board fails the run before any claim, contact or deal is touched', async () => {
    // Held, the offer board would leave the buyer's purchase in the €39 claim
    // and the €39 board (sorted ahead at 200) would take them.
    const RESET = { ...CORP, id: 'p-reset', key: 'o_reset', priority: 250, config: { ...CORP_CONFIG, entry: { type: 'trial_purchase', match: 'plan_code', values: ['RESET14'] }, stages: CORP_CONFIG.stages.map((st) => ({ ...st, slug: st.slug.replace('corp_', 'reset_') })) } }
    const RESET_STAGES = ['o_reset_new', 'o_reset_first_class', 'o_reset_done', 'o_reset_converted'].map((slug) => ({ id: `s-${slug}`, slug, pipeline_id: 'p-reset', location_id: STILL }))
    const buyer = { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', joined_at: ago(2), created_at: ago(2), recent_bookings: [] }
    for (const pipelines of [[ACQ, PAID, RESET], [ACQ, RESET]]) {
      vi.mocked(triggerSequencesForPipelineStageChange).mockClear()
      const rec = recordingDb(corpFixtures({
        pipelines, pipeline_stages: [...ACQ_STAGES, ...PAID_STAGES, ...RESET_STAGES],
        contacts: [buyer, corpAttended('c-move')], deals: [acqDeal('d-move', 'c-move')],
        trial_purchases: [{ id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(2), granted_at: ago(2), duration_days: 14, plan_code: 'RESET14', landing_path: null, page_id: null }],
      }), { errors: { locations: 'locations down' } })
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: false, error: 'claims unavailable: membership_source_unreadable', pipelines_skipped: ['o_reset'] })
      expect(rec.tables()).not.toContain('contacts')
      expect(rec.tables()).not.toContain('trial_purchases')
      expect(rec.writesTo('deals')).toHaveLength(0)
      expect(rec.writesTo('pipeline_board_claims')).toHaveLength(0)
      const close = rec.writesTo('pipeline_classification_runs').find((e) => rec.argOf(e, 'update'))
      expect(rec.argOf(close, 'update')[1]).toMatchObject({ status: 'failed', error_message: 'claims unavailable: membership_source_unreadable' })
      expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    }
  })

  it('membershipSourceReadFailureHoldsOffer / unreadableSourceWithoutTrialPurchaseOfferHoldsOnly (nightly): an unreadable membership_source holds the offer board (never guesses contacts); the acquisition board still runs', async () => {
    const rec = recordingDb(corpFixtures({
      contacts: [corpNew('c-new'), corpAttended('c-move')],
      deals: [acqDeal('d-move', 'c-move'), { id: 'd-held', contact_id: 'c-new', stage_id: 's-o_corp_new', pipeline_id: 'p-corp', location_id: STILL, status: 'open' }],
    }), { errors: { locations: 'locations down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
    expect(out).toMatchObject({ ok: true, pipelines_skipped: ['o_corp'], deals_held: 1, deals_created: 0 })
    // c-move (no deal on the held board) is placed by acquisition alone: the corp claim is not read.
    expect(rec.tables()).not.toContain('pipeline_board_claims')
    expect(rec.writesTo('deals').some((e) => JSON.stringify(e).includes('p-corp'))).toBe(false)
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_corp', reason: 'membership_source_unreadable' }))
  })

  it('an active member at another studio leaves the Corp board unless they are in its Converted column', async () => {
    vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(['c-new', 'c-conv']), reasons: new Map(), studios: [] })
    const conv = corpNew('c-conv', { glofox_membership_status: 'member', converted_at: ago(1) })
    const rec = recordingDb(corpFixtures({ contacts: [corpNew('c-new'), conv], deals: [] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
    expect(out).toMatchObject({ ok: true, creates_withheld: 1, stage_histogram: { o_corp_converted: 1 } })
  })

  // PIPEBUILD.5c — the first pass after an offer board is switched on places
  // the people who already qualify silently, then stamps baseline_at.
  describe('silent baseline on switch-on (PIPEBUILD.5c)', () => {
    const UNBASED = { ...CORP, baseline_at: null }
    const stampWrites = (rec) => rec.writesTo('pipelines')

    it('nightlyPlacesUnbaselinedSilentlyAndStamps: places (create + cross-board move), fires nothing, then stamps baseline_at on the board', async () => {
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, deals_created: 1, deals_moved: 1, boards_moved: 1, boards_baselined: ['o_corp'] })
      const inserts = rec.writesTo('deals').filter((e) => rec.argOf(e, 'insert'))
      expect(rec.argOf(inserts[0], 'insert')[1]).toMatchObject({ contact_id: 'c-new', pipeline_id: 'p-corp', stage_id: 's-o_corp_new' })
      expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
      const stamps = stampWrites(rec)
      expect(stamps).toHaveLength(1)
      const patch = rec.argOf(stamps[0], 'update')[1]
      expect(Object.keys(patch).sort()).toEqual(['baseline_at', 'updated_at'])
      expect(patch.baseline_at).toBe(patch.updated_at)
      expect(Number.isFinite(Date.parse(patch.baseline_at))).toBe(true)
      expect(stamps[0]).toContainEqual(['eq', 'id', 'p-corp'])
      expect(stamps[0]).toContainEqual(['eq', 'location_id', STILL])
      expect(stamps[0]).toContainEqual(['is', 'baseline_at', null])
      expect(stamps[0]).toContainEqual(['eq', 'updated_at', '2026-10-01T00:00:00.123456+00:00'])
      // Stamped after every deal write.
      const lastDealWrite = Math.max(...rec.writesTo('deals').map((e) => rec.calls.indexOf(e)))
      expect(rec.calls.indexOf(stamps[0])).toBeGreaterThan(lastDealWrite)
    })

    // AUDIT.1 — a studio whose only enabled board is the offer board (its
    // Acquisition board off: Test Studio, 7 Nov 2026). The router files a
    // person with no live claim on the acquisition board, which has no stage
    // here: that is a skip, never an error, so the run stays clean and the
    // baseline is stamped. A slug missing on a board that IS running is still
    // an error.
    it('offerOnlyStudioSkipsClaimlessPeopleAndStamps: no acquisition board → the plain contact is skipped_no_board, errors 0, baseline stamped', async () => {
      const plain = { id: 'c-plain', name: 'Plain', email: null, glofox_membership_status: 'lead', joined_at: ago(1), created_at: ago(1), recent_bookings: [] }
      const rec = recordingDb(corpFixtures({ pipelines: [UNBASED], pipeline_stages: [...CORP_STAGES], contacts: [corpNew('c-new'), plain], deals: [] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, deals_created: 1, skipped_no_board: 1, boards_baselined: ['o_corp'] })
      const inserts = rec.writesTo('deals').filter((e) => rec.argOf(e, 'insert'))
      expect(inserts).toHaveLength(1)
      expect(rec.argOf(inserts[0], 'insert')[1]).toMatchObject({ contact_id: 'c-new', pipeline_id: 'p-corp' })
      expect(stampWrites(rec)).toHaveLength(1)
    })

    it('the silent set is the union: silentBoardIds still silences a baselined board beside the unbaselined one', async () => {
      const buyer = { id: 'c-buyer', name: 'Buyer', email: null, glofox_membership_status: 'trial', joined_at: ago(8), created_at: ago(8), last_attended_at: ago(6), recent_bookings: [attendedBooking(6)] }
      const rec = recordingDb(corpFixtures({
        pipelines: [ACQ, PAID, UNBASED], pipeline_stages: [...ACQ_STAGES, ...PAID_STAGES, ...CORP_STAGES],
        contacts: [corpNew('c-new'), buyer],
        deals: [{ id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-paid_trial_first_class', pipeline_id: 'p-paid', location_id: STILL, status: 'open' }],
        trial_purchases: [{ id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(8), granted_at: ago(8), duration_days: 14 }],
      }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL, silentBoardIds: ['p-paid'] })
      // Both boards were placed: the Corp create and the €39 Day 7 move landed.
      expect(out).toMatchObject({ ok: true, errors: 0, deals_created: 1, deals_moved: 1, boards_baselined: ['o_corp'] })
      const inserts = rec.writesTo('deals').filter((e) => rec.argOf(e, 'insert'))
      expect(rec.argOf(inserts[0], 'insert')[1]).toMatchObject({ contact_id: 'c-new', pipeline_id: 'p-corp' })
      const updates = rec.writesTo('deals').filter((e) => rec.argOf(e, 'update'))
      expect(rec.argOf(updates[0], 'update')[1]).toEqual({ stage_id: 's-paid_trial_day_7' })
      expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    })

    it('secondNightFires: once baseline_at is set, a new qualifier\'s create fires as in PR 3 and nothing is stamped', async () => {
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, { ...UNBASED, baseline_at: ago(1) }], contacts: [corpNew('c-late')], deals: [] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, deals_created: 1 })
      expect(out).not.toHaveProperty('boards_baselined')
      expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([
        ['c-late', null, 'o_corp_new', { locationId: STILL }],
      ])
      expect(stampWrites(rec)).toHaveLength(0)
    })

    it('dryRunNeverStamps', async () => {
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
      expect(out).toMatchObject({ ok: true, deals_created: 1, deals_moved: 1 })
      expect(out).not.toHaveProperty('boards_baselined')
      expect(stampWrites(rec)).toHaveLength(0)
      expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    })

    it('runWithErrorsDoesNotStamp: a failed create leaves the board unbaselined (and still silent)', async () => {
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED] }), { insertErrors: { deals: (row) => (row?.contact_id === 'c-new' ? 'insert refused' : null) } })
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 1 })
      expect(out).not.toHaveProperty('boards_baselined')
      expect(stampWrites(rec)).toHaveLength(0)
      expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    })

    it('an unavailable other-studio check (every create held) does not stamp: the held qualifiers are still to be placed silently', async () => {
      vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: false, reason: 'read_failed', studioId: 'loc-h', err: 'boom' })
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, other_studio_check: 'unavailable', creates_held: 1 })
      expect(stampWrites(rec)).toHaveLength(0)
    })

    it('heldBoardNotStamped: a bad config, or a un1t.online refusal, is held or refused and never stamped', async () => {
      const broken = recordingDb(corpFixtures({ pipelines: [ACQ, { ...UNBASED, config: { entry: { type: 'nope' } } }] }))
      const brokenOut = await reclassifyAllContacts(broken.db, { locationId: STILL })
      expect(brokenOut).toMatchObject({ ok: true, errors: 0, pipelines_skipped: ['o_corp'] })
      expect(brokenOut).not.toHaveProperty('boards_baselined')
      expect(stampWrites(broken)).toHaveLength(0)

      const refused = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED], locations: [{ id: STILL, settings: {}, membership_source: 'un1t_online' }] }))
      const refusedOut = await reclassifyAllContacts(refused.db, { locationId: STILL })
      expect(refusedOut).toMatchObject({ ok: true, pipelines_skipped: ['o_corp'] })
      expect(stampWrites(refused)).toHaveLength(0)
    })

    it('a failed stamp is logged and never fails the run; the board stays silent for another pass', async () => {
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED] }), { updateErrors: { pipelines: 'stamp refused' } })
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, deals_created: 1, boards_baselined: [] })
      expect(logError).toHaveBeenCalledWith('pipeline-reclassify', 'offer board baseline not stamped', expect.objectContaining({ locationId: STILL, pipelineId: 'p-corp', err: 'stamp refused' }))
      const close = rec.writesTo('pipeline_classification_runs').find((e) => rec.argOf(e, 'update'))
      expect(rec.argOf(close, 'update')[1]).toMatchObject({ status: 'success' })
    })

    it('a studio with no contacts still stamps the switched-on board (it was classified, nobody qualified)', async () => {
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED], contacts: [], deals: [] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, contacts_seen: 0, boards_baselined: ['o_corp'] })
    })

    it('a run whose contacts read stops at HARD_LIMIT does not stamp (people past the cap were never classified)', async () => {
      const contacts = Array.from({ length: 20_000 }, (_, i) => corpNew(`c-${String(i).padStart(5, '0')}`))
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED], contacts, deals: [] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, contacts_seen: 20_000, baseline_held: 'read_truncated' })
      expect(out).not.toHaveProperty('boards_baselined')
      expect(stampWrites(rec)).toHaveLength(0)
      expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'offer board baseline held: read truncated', expect.objectContaining({ contacts: 20_000, limit: 20_000 }))
    })

    it('a run whose deals read stops at HARD_LIMIT does not stamp', async () => {
      const deals = Array.from({ length: 20_000 }, (_, i) => ({ id: `d-x-${i}`, contact_id: `c-gone-${i}`, stage_id: 's-new_lead', pipeline_id: 'p-acq', location_id: STILL, status: 'open' }))
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED], deals }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, baseline_held: 'read_truncated' })
      expect(stampWrites(rec)).toHaveLength(0)
    })

    it('a board changed mid-run (switched off and on, renamed) is not stamped: its updated_at no longer matches, 0 rows, it stays unbaselined', async () => {
      const board = { ...UNBASED }
      const fixtures = corpFixtures({ pipelines: [ACQ, board] })
      // The owner touches the board while the run is placing people: after the
      // pipelines read, before the stamp (the deal insert is in between).
      const rec = recordingDb(fixtures, {
        matchUpdates: ['pipelines'],
        insertErrors: { deals: () => { board.updated_at = '2026-11-06T22:00:00.000001+00:00'; return null } },
      })
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, errors: 0, deals_created: 1, boards_baselined: [] })
      const stamps = stampWrites(rec)
      expect(stamps).toHaveLength(1)
      expect(stamps[0]).toContainEqual(['eq', 'updated_at', '2026-10-01T00:00:00.123456+00:00'])
      expect(board.baseline_at).toBeNull()

      // Untouched, the same guarded write matches the row and lands.
      const calm = recordingDb(corpFixtures({ pipelines: [ACQ, { ...UNBASED }] }), { matchUpdates: ['pipelines'] })
      expect(await reclassifyAllContacts(calm.db, { locationId: STILL })).toMatchObject({ boards_baselined: ['o_corp'] })
    })

    it('a board row read without updated_at cannot be guarded and is not stamped', async () => {
      const { updated_at: _drop, ...noStamp } = UNBASED
      const rec = recordingDb(corpFixtures({ pipelines: [ACQ, noStamp] }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL })
      expect(out).toMatchObject({ ok: true, boards_baselined: [] })
      expect(stampWrites(rec)).toHaveLength(0)
    })

    it('dryRunReportsBoardOverlap: a €39 buyer who routes to a higher-priority offer board counts under board_overlap[o_corp][paid_trial]', async () => {
      const buyer = { ...corpNew('c-buyer'), glofox_membership_status: 'trial', joined_at: ago(2), created_at: ago(2) }
      const rec = recordingDb(corpFixtures({
        pipelines: [ACQ, PAID, UNBASED], pipeline_stages: [...ACQ_STAGES, ...PAID_STAGES, ...CORP_STAGES],
        contacts: [buyer, corpAttended('c-move')],
        deals: [
          { id: 'd-buyer', contact_id: 'c-buyer', stage_id: 's-paid_trial_new_lead', pipeline_id: 'p-paid', location_id: STILL, status: 'open' },
          acqDeal('d-move', 'c-move'),
        ],
        trial_purchases: [{ id: 'tp-1', location_id: STILL, contact_id: 'c-buyer', status: 'granted', payment_status: 'paid', paid_at: ago(2), granted_at: ago(2), duration_days: 14, plan_code: 'EUR39', landing_path: null, page_id: null }],
      }))
      const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
      expect(out.board_overlap).toEqual({ o_corp: { paid_trial: 1, acquisition: 1 } })
      expect(out.board_overlap.o_corp.paid_trial).toBe(1)
    })

    it('board_overlap is {} on a dry run with no cross-board move into an offer board, and absent on a real run', async () => {
      const dry = await reclassifyAllContacts(recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED], deals: [] })).db, { locationId: STILL, dryRun: true })
      expect(dry.board_overlap).toEqual({})
      const real = await reclassifyAllContacts(recordingDb(corpFixtures({ pipelines: [ACQ, UNBASED] })).db, { locationId: STILL })
      expect(real).not.toHaveProperty('board_overlap')
    })
  })
})

// PIPEBUILD.3b — offer_un1t boards ride the hourly un1t pass at a un1t.online
// studio (their claims come from un1t_transactions / the trial and promo
// tables via loadUn1tOfferClaims), are refused at any other studio, and leave
// Hatch's existing boards exactly as they were.
describe('offer_un1t on the un1t path (PIPEBUILD.3b)', () => {
  beforeEach(() => {
    vi.mocked(membershipReadsFor).mockReset()
    vi.mocked(logWarn).mockClear()
    vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
    vi.mocked(triggerSequencesForPipelineStageChange).mockResolvedValue(undefined)
  })

  const NOW = Date.now()
  const ago = (d) => new Date(NOW - d * 86_400_000).toISOString()
  const ACQ_U = { id: 'p-h-acq', location_id: HATCH, key: 'acquisition', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: true }
  const PAID_U = { id: 'p-h-paid', location_id: HATCH, key: 'paid_trial', module: 'paid_trial_un1t', mode: 'derived', enabled: true, is_primary: false }
  const U_STAGES = [
    ...HATCH_STAGES.filter((s) => s.pipeline_id === 'p-h-acq'),
    { id: 'h-cold', slug: 'cold_lead', pipeline_id: 'p-h-acq', location_id: HATCH },
    { id: 'h-second', slug: 'second_class', pipeline_id: 'p-h-acq', location_id: HATCH },
    { id: 'h-td', slug: 'trial_done', pipeline_id: 'p-h-acq', location_id: HATCH },
    ...['paid_trial_new_lead', 'paid_trial_first_class', 'paid_trial_day_7', 'paid_trial_done', 'paid_trial_converted']
      .map((slug) => ({ id: `h-${slug}`, slug, pipeline_id: 'p-h-paid', location_id: HATCH })),
  ]
  const paidSnap = (over = {}) => ({ ...leadSnap(), paid_trial_at: ago(2), paid_trial_expires_at: ago(-12), ...over })
  const trialDoneSnap = () => ({
    glofox_membership_status: 'lead', recent_bookings: [attendedBooking(9), attendedBooking(4)],
    last_attended_at: ago(4), joined_at: ago(30), trial_expires_at: ago(1),
  })

  // The Hatch-like fixture with NO offer_un1t board: a €39 buyer moving off
  // acquisition, a member staying, a trial-done move, a fresh lead created.
  const hatchFixture = () => ({
    inputs: hatchInputs({
      contacts: [
        { id: 'c-buy', name: 'Buyer', email: null, location_id: HATCH },
        { id: 'c-mem', name: 'Mem', email: null, location_id: HATCH },
        { id: 'c-td', name: 'Td', email: null, location_id: HATCH },
        { id: 'c-fresh', name: 'Fresh', email: null, location_id: HATCH },
      ],
      snapshots: [['c-buy', paidSnap()], ['c-mem', memberSnap()], ['c-td', trialDoneSnap()], ['c-fresh', leadSnap()]],
    }),
    deals: [
      { id: 'd-buy', contact_id: 'c-buy', stage_id: 'h-new', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
      { id: 'd-mem', contact_id: 'c-mem', stage_id: 'h-member', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
      { id: 'd-td', contact_id: 'c-td', stage_id: 'h-first', pipeline_id: 'p-h-acq', location_id: HATCH, status: 'open' },
    ],
  })

  // OPENCARD.1 re-captured the calls with ONE deliberate difference: the deals
  // read now comes before the stages read (it names the card holders for the
  // inputs) and selects created_at too. The result, every other call and the
  // fires are as captured before PIPEBUILD.3b.
  it('existingUn1tBoardsUnchanged: the Hatch fixture with no offer_un1t board gives the result, calls and fires captured before PIPEBUILD.3b', async () => {
    const fx = hatchFixture()
    seamWith(vi.fn().mockResolvedValue(fx.inputs))
    const rec = recordingDb({ pipelines: [ACQ_U, PAID_U], pipeline_stages: U_STAGES, deals: fx.deals })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect({ out, calls: rec.calls, fired: vi.mocked(triggerSequencesForPipelineStageChange).mock.calls }).toMatchInlineSnapshot(`
      {
        "calls": [
          [
            "pipeline_classification_runs",
            [
              "insert",
              {
                "created_by": null,
                "dry_run": false,
                "location_id": "loc-hatch",
                "source": "cron",
                "status": "running",
              },
            ],
            [
              "select",
              "id",
            ],
            [
              "single",
            ],
          ],
          [
            "pipelines",
            [
              "select",
              "id, key, module, mode, enabled, is_primary, board_type, config, priority, baseline_at, updated_at",
            ],
            [
              "eq",
              "location_id",
              "loc-hatch",
            ],
          ],
          [
            "deals",
            [
              "select",
              "id, contact_id, stage_id, pipeline_id, created_at",
            ],
            [
              "eq",
              "location_id",
              "loc-hatch",
            ],
            [
              "eq",
              "status",
              "open",
            ],
            [
              "in",
              "pipeline_id",
              [
                "p-h-acq",
                "p-h-paid",
              ],
            ],
            [
              "order",
              "id",
              {
                "ascending": true,
              },
            ],
            [
              "range",
              0,
              999,
            ],
          ],
          [
            "pipeline_stages",
            [
              "select",
              "id, slug, pipeline_id",
            ],
            [
              "eq",
              "location_id",
              "loc-hatch",
            ],
            [
              "in",
              "pipeline_id",
              [
                "p-h-acq",
                "p-h-paid",
              ],
            ],
          ],
          [
            "deals",
            [
              "update",
              {
                "pipeline_id": "p-h-paid",
                "stage_id": "h-paid_trial_new_lead",
              },
            ],
            [
              "in",
              "id",
              [
                "d-buy",
              ],
            ],
            [
              "eq",
              "status",
              "open",
            ],
            [
              "select",
              "id",
            ],
          ],
          [
            "deals",
            [
              "update",
              {
                "stage_id": "h-td",
              },
            ],
            [
              "in",
              "id",
              [
                "d-td",
              ],
            ],
            [
              "eq",
              "status",
              "open",
            ],
            [
              "select",
              "id",
            ],
          ],
          [
            "deals",
            [
              "insert",
              {
                "contact_id": "c-fresh",
                "location_id": "loc-hatch",
                "pipeline_id": "p-h-acq",
                "stage_id": "h-new",
                "status": "open",
                "title": "Fresh",
              },
            ],
          ],
          [
            "pipeline_classification_runs",
            [
              "update",
              {
                "contacts_seen": 4,
                "deals_created": 1,
                "deals_moved": 2,
                "deals_unchanged": 1,
                "duration_ms": "<ms>",
                "errors": 0,
                "finished_at": "<iso>",
                "movement_matrix": {
                  "": {
                    "new_lead": 1,
                  },
                  "first_class": {
                    "trial_done": 1,
                  },
                  "new_lead": {
                    "paid_trial_new_lead": 1,
                  },
                },
                "samples": [
                  {
                    "contact_id": "c-buy",
                    "contact_name": "Buyer",
                    "from_slug": "new_lead",
                    "to_slug": "paid_trial_new_lead",
                  },
                  {
                    "contact_id": "c-td",
                    "contact_name": "Td",
                    "from_slug": "first_class",
                    "to_slug": "trial_done",
                  },
                ],
                "status": "success",
              },
            ],
            [
              "eq",
              "id",
              "run-1",
            ],
          ],
        ],
        "fired": [
          [
            "c-buy",
            "new_lead",
            "paid_trial_new_lead",
            {
              "locationId": "loc-hatch",
            },
          ],
          [
            "c-td",
            "first_class",
            "trial_done",
            {
              "locationId": "loc-hatch",
            },
          ],
        ],
        "out": {
          "boards_moved": 1,
          "contacts_seen": 4,
          "creates_withheld": 0,
          "deals_created": 1,
          "deals_left_board": 0,
          "deals_moved": 2,
          "deals_unchanged": 1,
          "duplicate_deals_closed": 0,
          "errors": 0,
          "input_source": "un1t_online",
          "movement_matrix": {
            "": {
              "new_lead": 1,
            },
            "first_class": {
              "trial_done": 1,
            },
            "new_lead": {
              "paid_trial_new_lead": 1,
            },
          },
          "ok": true,
          "other_studio_check": "ok",
          "pipelines_skipped": [],
          "run_id": "run-1",
          "samples": [
            {
              "contact_id": "c-buy",
              "contact_name": "Buyer",
              "from_slug": "new_lead",
              "to_slug": "paid_trial_new_lead",
            },
            {
              "contact_id": "c-td",
              "contact_name": "Td",
              "from_slug": "first_class",
              "to_slug": "trial_done",
            },
          ],
          "skipped_no_contact": 1,
          "unlinked": 2,
        },
      }
    `)
  })
  // An offer_un1t board whose way in is a un1t.online product (case kept).
  const OX_CONFIG = {
    entry: { type: 'un1t_product', values: ['ProdX'] },
    stages: [
      { role: 'new', slug: 'o_x_new', name: 'New' },
      { role: 'first_class', slug: 'o_x_first_class', name: 'First class' },
      { role: 'done', slug: 'o_x_done', name: 'Done' },
      { role: 'converted', slug: 'o_x_converted', name: 'Converted' },
    ],
    duration_days: 14,
  }
  const OX = {
    id: 'p-ox', location_id: HATCH, key: 'o_x', module: 'offer_un1t', mode: 'derived', enabled: true, is_primary: false,
    board_type: 'offer', config: OX_CONFIG, priority: 10, baseline_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00.123456+00:00',
  }
  const OX_STAGES = ['o_x_new', 'o_x_first_class', 'o_x_done', 'o_x_converted']
    .map((slug) => ({ id: `h-${slug}`, slug, pipeline_id: 'p-ox', location_id: HATCH }))
  const txn = (id, userId, over = {}) => ({
    un1t_id: id, location_id: HATCH, un1t_user_id: userId, contact_id: null, product_id: 'ProdX', refunded: false, remote_created_at: ago(2), ...over,
  })
  const client = (userId, contactId) => ({ id: `cl-${userId}`, location_id: HATCH, un1t_user_id: userId, contact_id: contactId })
  const twoLeads = () => hatchInputs({
    contacts: [
      { id: 'c-buy', name: 'Buyer', email: null, location_id: HATCH },
      { id: 'c-ref', name: 'Refunded', email: null, location_id: HATCH },
    ],
    snapshots: [['c-buy', leadSnap()], ['c-ref', leadSnap()]],
  })
  const oxFixtures = (over = {}) => ({
    pipelines: [ACQ_U, OX], pipeline_stages: [...U_STAGES.filter((s) => s.pipeline_id === 'p-h-acq'), ...OX_STAGES], deals: [],
    locations: [{ id: HATCH, membership_source: 'un1t_online' }],
    un1t_transactions: [txn('t-1', 'u-buy'), txn('t-2', 'u-ref', { refunded: true })],
    un1t_clients: [client('u-buy', 'c-buy'), client('u-ref', 'c-ref')],
    ...over,
  })

  it('admitsOfferUn1tBesideUn1tBoards: acquisition_un1t + offer_un1t at a un1t.online studio, no mixed_input_sources, the offer board runs', async () => {
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const rec = recordingDb(oxFixtures())
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', pipelines_skipped: [] })
    expect(out.board_histogram).toEqual({ acquisition: 1, o_x: 1 })
    expect(logWarn).not.toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.anything())
    expect(rec.tables()).not.toContain('contacts')
  })

  it('placesFromUn1tProductClaim: a matching transaction lands on o_x_new (dry run reports the create); a refunded-only one stays where the router put it', async () => {
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const out = await reclassifyAllContacts(recordingDb(oxFixtures()).db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, deals_created: 2, errors: 0, stage_histogram: { o_x_new: 1, new_lead: 1 } })
    // Without the offer board the refunded buyer is a new lead exactly as here.
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const before = await reclassifyAllContacts(recordingDb(oxFixtures({ pipelines: [ACQ_U] })).db, { locationId: HATCH, dryRun: true })
    expect(before.stage_histogram).toEqual({ new_lead: 2 })
    // A real run writes the create on the offer board.
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const rec = recordingDb(oxFixtures())
    await reclassifyAllContacts(rec.db, { locationId: HATCH })
    const inserts = rec.writesTo('deals').filter((e) => rec.argOf(e, 'insert')).map((e) => rec.argOf(e, 'insert')[1])
    expect(inserts).toEqual(expect.arrayContaining([
      expect.objectContaining({ contact_id: 'c-buy', pipeline_id: 'p-ox', stage_id: 'h-o_x_new' }),
      expect.objectContaining({ contact_id: 'c-ref', pipeline_id: 'p-h-acq', stage_id: 'h-new' }),
    ]))
  })

  it('unbaselinedOfferUn1tIsSilentThenStamped: the first real pass creates silently and stamps baseline_at; the next pass fires a new claimant', async () => {
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const unbased = { ...OX, baseline_at: null }
    const rec = recordingDb(oxFixtures({ pipelines: [ACQ_U, unbased] }), { matchUpdates: ['pipelines'] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, errors: 0, deals_created: 2, boards_baselined: ['o_x'] })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
    const stamps = rec.writesTo('pipelines')
    expect(stamps).toHaveLength(1)
    expect(stamps[0]).toContainEqual(['eq', 'id', 'p-ox'])
    expect(stamps[0]).toContainEqual(['is', 'baseline_at', null])

    // Second pass: baselined, a new claimant's create fires null → o_x_new.
    seamWith(vi.fn().mockResolvedValue(hatchInputs({
      contacts: [{ id: 'c-late', name: 'Late', email: null, location_id: HATCH }],
      snapshots: [['c-late', leadSnap()]],
    })))
    const second = recordingDb(oxFixtures({
      pipelines: [ACQ_U, { ...OX, baseline_at: ago(1) }],
      un1t_transactions: [txn('t-9', 'u-late')], un1t_clients: [client('u-late', 'c-late')],
    }))
    const out2 = await reclassifyAllContacts(second.db, { locationId: HATCH })
    expect(out2).toMatchObject({ ok: true, deals_created: 1 })
    expect(out2).not.toHaveProperty('boards_baselined')
    expect(vi.mocked(triggerSequencesForPipelineStageChange).mock.calls).toEqual([
      ['c-late', null, 'o_x_new', { locationId: HATCH }],
    ])
    expect(second.writesTo('pipelines')).toHaveLength(0)
  })

  it('claimsReadFailureHoldsOnlyOfferUn1t: a failed un1t_transactions read holds the offer board; its deals are untouched and the un1t boards place exactly as without it', async () => {
    const fx = hatchFixture()
    const withHeld = hatchInputs({
      contacts: [...fx.inputs.data.contacts, { id: 'c-held', name: 'Held', email: null, location_id: HATCH }],
      snapshots: [...fx.inputs.data.snapshots, ['c-held', leadSnap()]],
    })
    const heldDeal = { id: 'd-held', contact_id: 'c-held', stage_id: 'h-o_x_new', pipeline_id: 'p-ox', location_id: HATCH, status: 'open' }
    seamWith(vi.fn().mockResolvedValue(withHeld))
    const rec = recordingDb({
      pipelines: [ACQ_U, PAID_U, { ...OX, baseline_at: null }], pipeline_stages: [...U_STAGES, ...OX_STAGES],
      deals: [...fx.deals, heldDeal], locations: [{ id: HATCH, membership_source: 'un1t_online' }],
      un1t_transactions: [txn('t-1', 'u-buy')], un1t_clients: [client('u-buy', 'c-buy')],
    }, { errors: { un1t_transactions: 'transactions down' }, matchUpdates: ['pipelines'] })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, errors: 0, deals_held: 1 })
    expect(out.pipelines_skipped).toContain('o_x')
    expect(out).not.toHaveProperty('boards_baselined')
    expect(rec.writesTo('pipelines')).toHaveLength(0)
    const dealWrites = rec.writesTo('deals')
    expect(dealWrites.some((e) => JSON.stringify(e).includes('d-held') || JSON.stringify(e).includes('c-held') || JSON.stringify(e).includes('p-ox'))).toBe(false)

    // The same studio without the offer board (and without the held person).
    vi.mocked(triggerSequencesForPipelineStageChange).mockClear()
    const firedWith = []
    seamWith(vi.fn().mockResolvedValue(fx.inputs))
    const plain = recordingDb({ pipelines: [ACQ_U, PAID_U], pipeline_stages: U_STAGES, deals: fx.deals })
    const outPlain = await reclassifyAllContacts(plain.db, { locationId: HATCH })
    firedWith.push(...vi.mocked(triggerSequencesForPipelineStageChange).mock.calls)
    expect(dealWrites).toEqual(plain.writesTo('deals'))
    for (const k of ['deals_moved', 'deals_created', 'deals_unchanged', 'movement_matrix', 'boards_moved']) expect(out[k]).toEqual(outPlain[k])
    expect(firedWith.map((c) => c[0]).sort()).toEqual(['c-buy', 'c-td'])
  })

  it('offerUn1tRefusedAtGlofoxStudio: an offer_un1t board at a Glofox studio is refused (contacts_input_studio) and held; the contacts board runs', async () => {
    const STILL = 'loc-st'
    const ACQ = { id: 'p-acq', location_id: STILL, key: 'acquisition', module: 'acquisition', mode: 'derived', enabled: true, is_primary: true }
    const oxAtStill = { ...OX, location_id: STILL }
    const rec = recordingDb({
      pipelines: [ACQ, oxAtStill], pipeline_stages: STAGES,
      contacts: [{ id: 'c1', name: 'L', email: null, glofox_membership_status: null, joined_at: isoDaysAgo(2), created_at: isoDaysAgo(2), recent_bookings: [] }],
      deals: [], locations: [{ id: STILL, membership_source: 'glofox' }],
    })
    const out = await reclassifyAllContacts(rec.db, { locationId: STILL, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'contacts', pipelines_skipped: ['o_x'], deals_created: 1 })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_x', locationId: STILL, reason: 'contacts_input_studio' }))
    expect(membershipReadsFor).not.toHaveBeenCalled()
    expect(rec.tables()).not.toContain('un1t_transactions')
    // Held: the board's open deals are read so its people stay put.
    const dealRead = rec.calls.find((e) => e[0] === 'deals')
    expect(dealRead).toContainEqual(['in', 'pipeline_id', ['p-acq', 'p-ox']])
  })

  it('an offer_un1t board at a un1t.online studio whose source cannot be read is held (membership_source_unreadable); the un1t boards run', async () => {
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const rec = recordingDb(oxFixtures(), { errors: { locations: 'locations down' } })
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', pipelines_skipped: ['o_x'], stage_histogram: { new_lead: 2 } })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_x', reason: 'membership_source_unreadable' }))
    expect(rec.tables()).not.toContain('un1t_transactions')
  })

  it('an offer_un1t board with no un1t board beside it is held (no_un1t_board), never classified with the offer classify', async () => {
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const rec = recordingDb(oxFixtures({ pipelines: [OX] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH })
    expect(out).toMatchObject({ ok: true, contacts_seen: 0, pipelines_skipped: ['o_x'] })
    expect(rec.writesTo('deals')).toHaveLength(0)
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_x', reason: 'no_un1t_board' }))
  })

  it('an offer board (module offer) beside an offer_un1t board at a un1t.online studio: the offer board is refused, the offer_un1t board runs', async () => {
    seamWith(vi.fn().mockResolvedValue(twoLeads()))
    const contactsOffer = {
      ...OX, id: 'p-oc', key: 'o_c', module: 'offer',
      config: { ...OX_CONFIG, entry: { type: 'corp_promo', values: ['acme'] }, stages: OX_CONFIG.stages.map((st) => ({ ...st, slug: st.slug.replace('o_x_', 'o_c_') })) },
    }
    const rec = recordingDb(oxFixtures({ pipelines: [ACQ_U, OX, contactsOffer] }))
    const out = await reclassifyAllContacts(rec.db, { locationId: HATCH, dryRun: true })
    expect(out).toMatchObject({ ok: true, input_source: 'un1t_online', pipelines_skipped: ['o_c'], board_histogram: { acquisition: 1, o_x: 1 } })
    expect(logWarn).toHaveBeenCalledWith('pipeline-reclassify', 'board refused', expect.objectContaining({ key: 'o_c', reason: 'un1t_online_studio' }))
  })
})

describe('STUDIOLINKED.1 — contacts linked to the studio but filed at another', () => {
  const lead = (id, location_id) => ({
    id, name: `Lead ${id}`, email: `${id}@x.com`, location_id,
    glofox_membership_status: 'lead', recent_bookings: [],
    joined_at: isoDaysAgo(2), created_at: isoDaysAgo(2), trial_credits_remaining: null,
  })

  it('places a contact filed at another studio that holds an active link here', async () => {
    const { db, writes } = fakeDb({
      contacts: [lead('home', 'loc-1'), lead('linked', 'loc-2'), lead('elsewhere', 'loc-2')],
      contactStudios: [
        { contact_id: 'home', location_id: 'loc-1', status: 'active' },
        { contact_id: 'linked', location_id: 'loc-1', status: 'active' },
        { contact_id: 'ended', location_id: 'loc-1', status: 'ended' },
        { contact_id: 'elsewhere', location_id: 'loc-2', status: 'active' },
      ],
    })
    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.ok).toBe(true)
    expect(out.contacts_seen).toBe(2)
    const created = writes.dealInserts.map((d) => d.contact_id).sort()
    expect(created).toEqual(['home', 'linked'])
    expect(writes.dealInserts.every((d) => d.location_id === 'loc-1')).toBe(true)
  })

  it('a contact filed here and linked here is read once', async () => {
    const { db, writes } = fakeDb({
      contacts: [lead('home', 'loc-1')],
      contactStudios: [{ contact_id: 'home', location_id: 'loc-1', status: 'active' }],
    })
    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.contacts_seen).toBe(1)
    expect(writes.dealInserts).toHaveLength(1)
  })

  it('an unreadable link fails the run and places nobody', async () => {
    const { db, writes } = fakeDb({
      contacts: [lead('home', 'loc-1')],
      contactStudiosError: { message: 'boom' },
    })
    const out = await reclassifyAllContacts(db, { locationId: 'loc-1' })
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/contact load/)
    expect(writes.dealInserts).toHaveLength(0)
  })
})
