// CLASSPASS-CONSENT.2 — the drift check must report, and must NOT go green
// when it could not actually look. A check that stamps its heartbeat on a
// failed query is worse than no check: it reports health it never measured.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const stampHeartbeat = vi.fn()
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: (...a) => stampHeartbeat(...a) }))

const createServerClient = vi.fn()
vi.mock('@/lib/supabase', () => ({ createServerClient: () => createServerClient() }))

vi.mock('@/lib/postmark-suppressions', () => ({
  suppressAtPostmark: vi.fn(async (emails) => ({ ok: (Array.isArray(emails) ? emails : [emails]).length, failed: [] })),
  unsuppressAtPostmark: vi.fn(async () => ({ ok: 0, failed: [], skipped: [] })),
  listPostmarkSuppressions: vi.fn(async () => ({ suppressions: [], error: null })),
}))

// The shared per-studio consent write and the Postmark notice check have their
// own suites; here only what this job asks of them matters.
vi.mock('@/lib/studio-consent', () => ({ applyStudioPreferenceChange: vi.fn(async () => ({ ok: true, changed: ['email_marketing'] })) }))
vi.mock('@/lib/postmark-account', () => ({ checkServerWebhooks: vi.fn(async () => ({ repaired: [], problems: [] })) }))

const { applyStudioPreferenceChange } = await import('@/lib/studio-consent')
const { checkServerWebhooks } = await import('@/lib/postmark-account')
const { suppressAtPostmark, unsuppressAtPostmark, listPostmarkSuppressions } = await import('@/lib/postmark-suppressions')
const { GET, findConsentDrift, reconcilePostmarkSuppressions, planPostmarkServers, PAGE_SIZE, MAX_SUPPRESSIONS_PER_RUN, MAX_SWITCH_OFFS_PER_RUN, UNSUBSCRIBE_SOURCE } = await import('./route.js')

const req = (auth) => ({ headers: { get: (k) => (k === 'authorization' ? auth : null) } })

// ── supabase double ─────────────────────────────────────────────────
// Chainable + thenable (supabase-js builders are thenables), honours
// .range() so the pagination loop is genuinely exercised, and records every
// statement so a test can prove the report-only direction wrote NOTHING.
//
// It replays `.in()` filters for real, because that is the filter that scopes
// the auto-heal to genuine decisions — a mock that ignored it would let the
// bulk_import test below pass against a broken query. `.eq()/.not()/.is()` are
// recorded but not replayed; the fixtures are already the shape those select.
//
// `consentLog` defaults to one voluntary opt-out per opted-out contact, so the
// tests that are about OTHER axes (pagination, the cap, push failures) do not
// each have to restate the taxonomy.
function makeDb({ rpcRows = [], optedOut = [], mailable = [], consentLog = null, failTable = null, tenantServers = [], locations = [] } = {}) {
  const statements = []
  const log = consentLog || optedOut.map((c, i) => ({
    id: `log-${i}`, contact_id: c.id, channel: 'email_marketing',
    action: 'opt_out', source: 'one_click_unsubscribe',
  }))
  const table = (name) => {
    const state = { table: name, op: 'select', filters: [], range: null }
    statements.push(state)
    const builder = {
      select: (cols) => { state.op = 'select'; state.columns = cols; return builder },
      insert: (rows) => { state.op = 'insert'; state.payload = rows; return builder },
      update: (patch) => { state.op = 'update'; state.payload = patch; return builder },
      eq: (...a) => { state.filters.push(['eq', ...a]); return builder },
      in: (...a) => { state.filters.push(['in', ...a]); return builder },
      not: (...a) => { state.filters.push(['not', ...a]); return builder },
      is: (...a) => { state.filters.push(['is', ...a]); return builder },
      order: (...a) => { state.filters.push(['order', ...a]); return builder },
      range: (from, to) => { state.range = [from, to]; return builder },
      then: (resolve, reject) => Promise.resolve(result(state)).then(resolve, reject),
    }
    return builder
  }
  const result = (state) => {
    if (state.table === failTable) return { data: null, error: { message: `${failTable} query failed` } }
    const source = state.table === 'contacts' ? optedOut
      : state.table === 'contact_location_audience' ? mailable
        : state.table === 'consent_log' ? log
          : state.table === 'tenant_email_domains' ? tenantServers
            : state.table === 'locations' ? locations
              : []
    const rows = state.filters
      .filter(f => f[0] === 'in')
      .reduce((acc, [, col, values]) => acc.filter(r => values.includes(r[col])), source)
    const [from, to] = state.range || [0, rows.length - 1]
    return { data: rows.slice(from, to + 1), error: null }
  }
  return {
    from: vi.fn(table),
    rpc: vi.fn(async () => ({ data: rpcRows, error: null })),
    statements,
  }
}

const row = (email, extra = {}) => ({ id: `c-${email}`, email, ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  listPostmarkSuppressions.mockResolvedValue({ suppressions: [], error: null })
  suppressAtPostmark.mockImplementation(async (emails) => ({ ok: (Array.isArray(emails) ? emails : [emails]).length, failed: [] }))
  applyStudioPreferenceChange.mockResolvedValue({ ok: true, changed: ['email_marketing'] })
  checkServerWebhooks.mockResolvedValue({ repaired: [], problems: [] })
  process.env.CRON_SECRET = 'test-secret'
})
afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('findConsentDrift', () => {
  it('returns the drifted rows', async () => {
    const rows = [{ contact_id: 'a', location_id: 'loc-1', email: 'a@x.com' }]
    const db = { rpc: vi.fn(async () => ({ data: rows, error: null })) }
    expect(await findConsentDrift(db)).toEqual({ rows, error: null })
    expect(db.rpc).toHaveBeenCalledWith('consent_drift_rows')
  })

  it('reports the error instead of throwing when the query fails', async () => {
    const db = { rpc: vi.fn(async () => ({ data: null, error: { message: 'boom' } })) }
    expect(await findConsentDrift(db)).toEqual({ rows: [], error: 'boom' })
  })

  it('treats a null data payload as no drift', async () => {
    const db = { rpc: vi.fn(async () => ({ data: null, error: null })) }
    expect(await findConsentDrift(db)).toEqual({ rows: [], error: null })
  })
})

describe('GET /api/cron/consent-drift-check', () => {
  it('401s without the CRON_SECRET bearer', async () => {
    const res = await GET(req('Bearer wrong'))
    expect(res.status).toBe(401)
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('401s when CRON_SECRET is unset, rather than matching "Bearer undefined"', async () => {
    delete process.env.CRON_SECRET
    const res = await GET(req('Bearer undefined'))
    expect(res.status).toBe(401)
  })

  it('stamps the heartbeat and reports zero drift on a clean run', async () => {
    createServerClient.mockReturnValue(makeDb())
    const res = await GET(req('Bearer test-secret'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { drift: 0, contacts: [] } })
    expect(stampHeartbeat).toHaveBeenCalledWith('consent-drift-check')
  })

  it('reports the drifted contacts and still stamps the heartbeat', async () => {
    const rows = [
      { contact_id: 'a', location_id: 'loc-1', email: 'a@x.com' },
      { contact_id: 'b', location_id: 'loc-1', email: 'b@x.com' },
    ]
    createServerClient.mockReturnValue(makeDb({ rpcRows: rows }))
    const res = await GET(req('Bearer test-secret'))
    const body = await res.json()
    expect(body.data.drift).toBe(2)
    expect(body.data.contacts).toEqual(rows)
    expect(stampHeartbeat).toHaveBeenCalledWith('consent-drift-check')
  })

  it('does NOT stamp the heartbeat when the query failed', async () => {
    const db = makeDb()
    db.rpc = vi.fn(async () => ({ data: null, error: { message: 'boom' } }))
    createServerClient.mockReturnValue(db)
    const res = await GET(req('Bearer test-secret'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ success: false, error: 'Consent drift query failed' })
    expect(JSON.stringify(body)).not.toContain('boom')
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })
})

// ────────────────────────────────────────────────────────────────────
// PMSUPP.1 — the Postmark ↔ database reconciliation.
//
// THE TWO DIRECTIONS ARE TREATED DIFFERENTLY ON PURPOSE, and these tests are
// what hold that apart:
//   • we say opted out, Postmark is NOT suppressed → AUTO-HEAL. Pushing a
//     suppression only ever ADDS a refusal, so it is safe unattended.
//   • Postmark IS suppressed, we say mailable      → REPORT ONLY. Inferring a
//     consent change from a suppression and writing it unattended is exactly
//     the silent write that caused the mig 544 incident.
describe('reconcilePostmarkSuppressions', () => {
  it('pushes a suppression for someone we say is opted out and Postmark does not have', async () => {
    const db = makeDb({ optedOut: [row('gone@x.com')] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(suppressAtPostmark).toHaveBeenCalledWith(['gone@x.com'], { stream: 'broadcast', serverToken: null })
    expect(out.error).toBeNull()
    expect(out.missingSuppression).toBe(1)
    expect(out.suppressed).toBe(1)
  })

  it('pushes only the opt-outs that were a PERSON’S DECISION, by the consent-source taxonomy', async () => {
    // Measured on prod: 5,177 addresses are opted out and unsuppressed, but
    // 3,963 are bulk_import and 1,533 auto_classpass_backfill — imported state
    // and ClassPass relay addresses, never subscribers who left. Only ~132 are
    // somebody's decision. Pushing the rest would turn Postmark's suppression
    // list into a 5,000-row mirror of our database and destroy its forensic
    // value. The set comes from src/lib/consent-sources.js, not a hand-rolled
    // list, so a new source is classified once.
    const db = makeDb({
      optedOut: [row('clicked@x.com'), row('sibling@x.com'), row('imported@x.com'), row('classpass@x.com'), row('bounced@x.com')],
      consentLog: [
        { id: 'l1', contact_id: 'c-clicked@x.com', channel: 'email_marketing', action: 'opt_out', source: 'one_click_unsubscribe' },
        { id: 'l2', contact_id: 'c-sibling@x.com', channel: 'email_marketing', action: 'opt_out', source: 'duplicate_propagation' },
        { id: 'l3', contact_id: 'c-imported@x.com', channel: 'email_marketing', action: 'opt_out', source: 'bulk_import' },
        { id: 'l4', contact_id: 'c-classpass@x.com', channel: 'email_marketing', action: 'opt_out', source: 'auto_classpass' },
        { id: 'l5', contact_id: 'c-bounced@x.com', channel: 'email_marketing', action: 'opt_out', source: 'postmark_hard_bounce' },
      ],
    })
    const out = await reconcilePostmarkSuppressions(db)
    // voluntary + the duplicate_propagation exception; bulk / policy /
    // deliverability all stay out.
    expect(suppressAtPostmark).toHaveBeenCalledWith(['clicked@x.com', 'sibling@x.com'], { stream: 'broadcast', serverToken: null })
    expect(out.missingSuppression).toBe(2)
  })

  it('pushes nothing for an opted-out contact with no consent_log evidence at all', async () => {
    const db = makeDb({ optedOut: [row('mystery@x.com')], consentLog: [] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
    expect(out.missingSuppression).toBe(0)
  })

  it('pushes NOTHING for someone Postmark already refuses', async () => {
    listPostmarkSuppressions.mockResolvedValue({
      suppressions: [{ EmailAddress: 'GONE@x.com', SuppressionReason: 'ManualSuppression' }],
      error: null,
    })
    const db = makeDb({ optedOut: [row('gone@x.com')] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
    expect(out.missingSuppression).toBe(0)
  })

  it('pushes NOTHING for someone opted out globally but still mailable at a location', async () => {
    // The LEADCAP.1 shape — opted out at Stillorgan, opted IN to the Hatch
    // Street waitlist. consent_drift_rows() excludes it for the same reason: a
    // Postmark suppression is server-wide and would kill the mail they asked
    // for.
    const db = makeDb({ optedOut: [row('waitlist@x.com')], mailable: [row('Waitlist@x.com')] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
    expect(out.missingSuppression).toBe(0)
  })

  // PMUNSUB.2 — the one case that is a person's own act: they pressed
  // Unsubscribe and Postmark recorded it, but its notice never reached us.
  const unsubscribed = (email, extra = {}) => ({
    EmailAddress: email, SuppressionReason: 'ManualSuppression', Origin: 'Recipient', CreatedAt: '2026-11-22T10:00:00-05:00', ...extra,
  })
  const onList = (email, loc = 'loc-1', extra = {}) => row(email, { audience_location_id: loc, ...extra })
  const optIn = (contactId, createdAt, extra = {}) => ({
    id: `in-${contactId}`, contact_id: contactId, channel: 'email_marketing', action: 'opt_in', source: 'waitlist_form', created_at: createdAt, ...extra,
  })

  it('switches off someone who pressed Unsubscribe, at every studio list on this server they are still on', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('left@example.test')], error: null })
    const db = makeDb({ mailable: [onList('Left@example.test', 'loc-1'), onList('Left@example.test', 'loc-2'), onList('stays@example.test')] })
    const out = await reconcilePostmarkSuppressions(db)

    expect(applyStudioPreferenceChange.mock.calls.map(([, a]) => [a.contact.id, a.locationId])).toEqual([
      ['c-Left@example.test', 'loc-1'], ['c-Left@example.test', 'loc-2'],
    ])
    expect(applyStudioPreferenceChange.mock.calls[0][1]).toMatchObject({
      changes: { email_marketing: false }, source: UNSUBSCRIBE_SOURCE,
    })
    expect(out).toMatchObject({ error: null, suppressedButMailable: 1, switchedOff: 1, switchOffFailed: 0, switchOffRemaining: 0 })
    expect(out.suppressedButMailableSample).toEqual([])
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it.each([
    ['a hard bounce', { SuppressionReason: 'HardBounce' }],
    ['a spam complaint', { SuppressionReason: 'SpamComplaint' }],
    ['an address our own system added', { Origin: 'Customer' }],
    ['an address Postmark staff added', { Origin: 'Admin' }],
    ['an entry with no origin', { Origin: undefined }],
  ])('only REPORTS %s, and writes nothing', async (_label, extra) => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('left@example.test', extra)], error: null })
    const db = makeDb({ mailable: [onList('Left@example.test')] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(applyStudioPreferenceChange).not.toHaveBeenCalled()
    expect(db.statements.every(s => s.op === 'select')).toBe(true)
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
    expect(out).toMatchObject({ suppressedButMailable: 1, switchedOff: 0 })
    expect(out.suppressedButMailableSample).toHaveLength(1)
    expect(out.suppressedButMailableSample[0].email).toBe('Left@example.test')
  })

  it('leaves someone on who opted back in AFTER they unsubscribed, and reports them', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('back@example.test')], error: null })
    const db = makeDb({
      mailable: [onList('back@example.test')],
      // 10:00-05:00 is 15:00Z.
      consentLog: [optIn('c-back@example.test', '2026-11-22T16:00:00Z')],
    })
    const out = await reconcilePostmarkSuppressions(db)
    expect(applyStudioPreferenceChange).not.toHaveBeenCalled()
    expect(out).toMatchObject({ switchedOff: 0, optedInSince: 1 })
  })

  it('an opt-in from BEFORE the unsubscribe does not keep them on, across time zones', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('left@example.test')], error: null })
    const db = makeDb({ mailable: [onList('left@example.test')], consentLog: [optIn('c-left@example.test', '2026-11-22T15:30:00+01:00')] })
    expect((await reconcilePostmarkSuppressions(db)).switchedOff).toBe(1)
  })

  it('two records with one address: a later opt-in on either keeps both on', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('two@example.test')], error: null })
    const db = makeDb({
      mailable: [{ ...onList('two@example.test'), id: 'c-a' }, { ...onList('two@example.test'), id: 'c-b' }],
      consentLog: [optIn('c-b', '2026-12-01T09:00:00Z')],
    })
    await reconcilePostmarkSuppressions(db)
    expect(applyStudioPreferenceChange).not.toHaveBeenCalled()
  })

  it('leaves someone on when Postmark gives no readable date, and reports them', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('left@example.test', { CreatedAt: null })], error: null })
    const out = await reconcilePostmarkSuppressions(makeDb({ mailable: [onList('left@example.test')] }))
    expect(applyStudioPreferenceChange).not.toHaveBeenCalled()
    expect(out.suppressedButMailableSample).toHaveLength(1)
  })

  it('switches nobody off when the consent history could not be read', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('left@example.test')], error: null })
    const out = await reconcilePostmarkSuppressions(makeDb({ mailable: [onList('left@example.test')], failTable: 'consent_log' }))
    expect(out.error).toContain('consent_log')
    expect(applyStudioPreferenceChange).not.toHaveBeenCalled()
  })

  it('counts a write that failed as failed, never as switched off', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [unsubscribed('a@example.test'), unsubscribed('b@example.test')], error: null })
    applyStudioPreferenceChange.mockResolvedValueOnce({ ok: false, status: 500, error: 'x' }).mockRejectedValueOnce(new Error('boom'))
    const out = await reconcilePostmarkSuppressions(makeDb({ mailable: [onList('a@example.test'), onList('b@example.test')] }))
    expect(out).toMatchObject({ switchedOff: 0, switchOffFailed: 2 })
  })

  it('caps how many people one run switches off and reports the rest', async () => {
    const emails = Array.from({ length: MAX_SWITCH_OFFS_PER_RUN + 3 }, (_, i) => `u${i}@example.test`)
    listPostmarkSuppressions.mockResolvedValue({ suppressions: emails.map(e => unsubscribed(e)), error: null })
    const out = await reconcilePostmarkSuppressions(makeDb({ mailable: emails.map(e => onList(e)) }))
    expect(out).toMatchObject({ switchedOff: MAX_SWITCH_OFFS_PER_RUN, switchOffRemaining: 3 })
  })

  it('paginates past the 1,000-row select cap', async () => {
    const many = Array.from({ length: PAGE_SIZE + 7 }, (_, i) => row(`u${i}@x.com`))
    const db = makeDb({ optedOut: many })
    const out = await reconcilePostmarkSuppressions(db)
    const contactReads = db.statements.filter(s => s.table === 'contacts')
    expect(contactReads.length).toBe(2)
    expect(contactReads[0].range).toEqual([0, PAGE_SIZE - 1])
    expect(contactReads[1].range).toEqual([PAGE_SIZE, PAGE_SIZE * 2 - 1])
    // Every page is ordered, or .range() would slice an unstable set.
    expect(contactReads[0].filters.some(f => f[0] === 'order')).toBe(true)
    expect(out.missingSuppression).toBe(PAGE_SIZE + 7)
  })

  it('caps how many suppressions one run pushes and reports the remainder', async () => {
    const many = Array.from({ length: MAX_SUPPRESSIONS_PER_RUN + 5 }, (_, i) => row(`u${i}@x.com`))
    const db = makeDb({ optedOut: many })
    const out = await reconcilePostmarkSuppressions(db)
    expect(suppressAtPostmark.mock.calls[0][0]).toHaveLength(MAX_SUPPRESSIONS_PER_RUN)
    expect(out.remaining).toBe(5)
  })

  it('reports a partial push failure without pretending it healed', async () => {
    suppressAtPostmark.mockResolvedValue({ ok: 1, failed: [{ email: 'b@x.com', message: 'HTTP 500' }] })
    const db = makeDb({ optedOut: [row('a@x.com'), row('b@x.com')] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(out.suppressed).toBe(1)
    expect(out.suppressFailed).toBe(1)
  })

  it('errors instead of "healing" when Postmark cannot be read', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [], error: 'Bad token' })
    const db = makeDb({ optedOut: [row('gone@x.com')] })
    const out = await reconcilePostmarkSuppressions(db)
    expect(out.error).toContain('Bad token')
    expect(suppressAtPostmark).not.toHaveBeenCalled()
  })

  it('errors instead of "healing" when the database read fails', async () => {
    const db = makeDb({ optedOut: [row('gone@x.com')], failTable: 'contact_location_audience' })
    const out = await reconcilePostmarkSuppressions(db)
    expect(out.error).toContain('contact_location_audience')
    expect(suppressAtPostmark).not.toHaveBeenCalled()
  })
})

describe('GET /api/cron/consent-drift-check — Postmark reconciliation (PMSUPP.1)', () => {
  it('reports both directions in the response and stamps the heartbeat', async () => {
    listPostmarkSuppressions.mockResolvedValue({
      suppressions: [{ EmailAddress: 'left@x.com', SuppressionReason: 'ManualSuppression' }],
      error: null,
    })
    createServerClient.mockReturnValue(makeDb({ optedOut: [row('gone@x.com')], mailable: [row('left@x.com')] }))
    const res = await GET(req('Bearer test-secret'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.postmark).toMatchObject({
      missingSuppression: 1,
      suppressed: 1,
      suppressedButMailable: 1,
    })
    expect(stampHeartbeat).toHaveBeenCalledWith('consent-drift-check')
  })

  it('does NOT stamp the heartbeat when the reconciliation could not run', async () => {
    listPostmarkSuppressions.mockResolvedValue({ suppressions: [], error: 'Postmark down' })
    createServerClient.mockReturnValue(makeDb())
    const res = await GET(req('Bearer test-secret'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Postmark reconciliation failed: global')
    expect(body.data.postmark.error).toBe('Postmark reconciliation failed')
    expect(JSON.stringify(body)).not.toContain('Postmark down')
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })
})

// ────────────────────────────────────────────────────────────────────
// W1.E4 — the reconciliation runs PER POSTMARK SERVER: the global server plus
// every LIVE tenant server (tenant_email_domains.status = 'live'). A tenant's
// suppression list lives on its own server, so reconciling the global one
// alone left every tenant unreconciled; and the DB side of each pass is
// scoped to that server's locations, so one tenant's opted-out addresses are
// never pushed onto another tenant's (or UN1T's) Postmark server — a
// cross-tenant address leak into a third party's account.
describe('planPostmarkServers (W1.E4)', () => {
  it('is the global server alone, unscoped, when no tenant has a live server (today)', async () => {
    const db = makeDb()
    expect(await planPostmarkServers(db)).toEqual({
      servers: [{ label: 'global', organizationId: null, serverToken: null, locationIds: null }],
      error: null,
    })
  })

  it('adds one entry per live tenant server, each scoped to its org\'s locations, and scopes the global one to the rest', async () => {
    const db = makeDb({
      tenantServers: [{ organization_id: 'org-t', postmark_server_token: 'tok-t' }],
      locations: [
        { id: 'loc-u1', organization_id: 'org-u' },
        { id: 'loc-t1', organization_id: 'org-t' },
        { id: 'loc-u2', organization_id: 'org-u' },
        { id: 'loc-t2', organization_id: 'org-t' },
        { id: 'loc-none', organization_id: null },
      ],
    })
    const out = await planPostmarkServers(db)
    expect(out.error).toBeNull()
    expect(out.servers).toEqual([
      { label: 'global', organizationId: null, serverToken: null, locationIds: ['loc-u1', 'loc-u2', 'loc-none'] },
      { label: 'tenant:org-t', organizationId: 'org-t', serverToken: 'tok-t', locationIds: ['loc-t1', 'loc-t2'] },
    ])
  })

  it('paginates the locations read past the 1,000-row cap — the 1,001st tenant location never falls into the global pass', async () => {
    const locations = Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: `loc-u-${String(i).padStart(4, '0')}`, organization_id: 'org-u' }))
    locations.push({ id: 'loc-t-last', organization_id: 'org-t' })
    const db = makeDb({ tenantServers: [{ organization_id: 'org-t', postmark_server_token: 'tok-t' }], locations })
    const out = await planPostmarkServers(db)
    expect(out.error).toBeNull()
    expect(out.servers[1].locationIds).toEqual(['loc-t-last'])
    expect(out.servers[0].locationIds).toHaveLength(PAGE_SIZE)
    expect(out.servers[0].locationIds).not.toContain('loc-t-last')
    expect(db.statements.filter(st => st.table === 'locations').map(st => st.range)).toEqual([[0, 999], [1000, 1999]])
  })

  it('reports a failed tenant read instead of silently running global-only', async () => {
    const db = makeDb({ failTable: 'tenant_email_domains' })
    const out = await planPostmarkServers(db)
    expect(out.servers).toEqual([])
    expect(out.error).toContain('tenant_email_domains')
  })

  it('reports a failed locations read (needed to scope every pass) instead of guessing', async () => {
    const db = makeDb({ tenantServers: [{ organization_id: 'org-t', postmark_server_token: 'tok-t' }], failTable: 'locations' })
    const out = await planPostmarkServers(db)
    expect(out.servers).toEqual([])
    expect(out.error).toContain('locations')
  })
})

describe('reconcilePostmarkSuppressions — per server (W1.E4)', () => {
  const inFilter = (db, table, col) => db.statements.find(st => st.table === table)?.filters.find(f => f[0] === 'in' && f[1] === col)?.[2]

  it('reads and pushes on the given server, and scopes both DB reads to its locations', async () => {
    const db = makeDb({
      optedOut: [row('gone@x.com', { location_id: 'loc-t1' })],
      mailable: [],
    })
    const out = await reconcilePostmarkSuppressions(db, { serverToken: 'tok-t', locationIds: ['loc-t1', 'loc-t2'] })
    expect(out.error).toBeNull()
    expect(listPostmarkSuppressions).toHaveBeenCalledWith({ stream: 'broadcast', serverToken: 'tok-t' })
    expect(suppressAtPostmark).toHaveBeenCalledWith(['gone@x.com'], { stream: 'broadcast', serverToken: 'tok-t' })
    expect(inFilter(db, 'contacts', 'location_id')).toEqual(['loc-t1', 'loc-t2'])
    expect(inFilter(db, 'contact_location_audience', 'audience_location_id')).toEqual(['loc-t1', 'loc-t2'])
  })

  it('never pushes another org\'s opt-outs onto a tenant server', async () => {
    // The double replays .in() for real: a contact filed at a location outside
    // the server's scope must not be read, so it cannot be pushed.
    const db = makeDb({ optedOut: [row('other@x.com', { location_id: 'loc-u1' })] })
    const out = await reconcilePostmarkSuppressions(db, { serverToken: 'tok-t', locationIds: ['loc-t1'] })
    expect(out.missingSuppression).toBe(0)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
  })

  it('with locationIds null (global, no tenants) adds no location filter at all — unchanged behaviour', async () => {
    const db = makeDb({ optedOut: [row('gone@x.com')] })
    await reconcilePostmarkSuppressions(db)
    expect(inFilter(db, 'contacts', 'location_id')).toBeUndefined()
    expect(inFilter(db, 'contact_location_audience', 'audience_location_id')).toBeUndefined()
    expect(suppressAtPostmark).toHaveBeenCalledWith(['gone@x.com'], { stream: 'broadcast', serverToken: null })
  })
})

describe('GET /api/cron/consent-drift-check — per server (W1.E4)', () => {
  const tenantDb = (extra = {}) => makeDb({
    tenantServers: [{ organization_id: 'org-t', postmark_server_token: 'tok-t' }],
    locations: [{ id: 'loc-u1', organization_id: 'org-u' }, { id: 'loc-t1', organization_id: 'org-t' }],
    optedOut: [row('gone@x.com', { location_id: 'loc-u1' }), row('left-t@x.com', { location_id: 'loc-t1' })],
    ...extra,
  })

  it('reconciles the global server AND every live tenant server, reporting each, and never leaks a token', async () => {
    createServerClient.mockReturnValue(tenantDb())
    const res = await GET(req('Bearer test-secret'))
    const body = await res.json()
    expect(res.status).toBe(200)
    // Global: unchanged shape, scoped to the non-tenant locations.
    expect(body.data.postmark).toMatchObject({ missingSuppression: 1, suppressed: 1 })
    expect(body.data.tenants).toEqual([
      expect.objectContaining({ organization_id: 'org-t', missingSuppression: 1, suppressed: 1 }),
    ])
    expect(JSON.stringify(body)).not.toContain('tok-t')
    expect(listPostmarkSuppressions).toHaveBeenCalledWith({ stream: 'broadcast', serverToken: null })
    expect(listPostmarkSuppressions).toHaveBeenCalledWith({ stream: 'broadcast', serverToken: 'tok-t' })
    expect(suppressAtPostmark).toHaveBeenCalledWith(['gone@x.com'], { stream: 'broadcast', serverToken: null })
    expect(suppressAtPostmark).toHaveBeenCalledWith(['left-t@x.com'], { stream: 'broadcast', serverToken: 'tok-t' })
    expect(stampHeartbeat).toHaveBeenCalledWith('consent-drift-check')
  })

  it('does NOT stamp the heartbeat when a tenant server could not be read, and still reports the others', async () => {
    listPostmarkSuppressions.mockImplementation(async ({ serverToken }) =>
      serverToken === 'tok-t' ? { suppressions: [], error: 'tenant server 401' } : { suppressions: [], error: null })
    createServerClient.mockReturnValue(tenantDb())
    const res = await GET(req('Bearer test-secret'))
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error).toBe('Postmark reconciliation failed: tenant:org-t')
    expect(body.data.postmark.error).toBeNull()
    expect(body.data.tenants[0].error).toBe('Postmark reconciliation failed')
    expect(JSON.stringify(body)).not.toContain('tenant server 401')
    expect(JSON.stringify(body)).not.toContain('tok-t')
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it("switches people off at that server's own studios only", async () => {
    listPostmarkSuppressions.mockImplementation(async ({ serverToken }) => ({
      suppressions: serverToken === 'tok-t'
        ? [{ EmailAddress: 'left@example.test', SuppressionReason: 'ManualSuppression', Origin: 'Recipient', CreatedAt: '2026-11-22T10:00:00Z' }] : [],
      error: null,
    }))
    createServerClient.mockReturnValue(tenantDb({
      mailable: [row('left@example.test', { audience_location_id: 'loc-u1' }), row('left@example.test', { audience_location_id: 'loc-t1' })],
    }))
    await GET(req('Bearer test-secret'))
    expect(applyStudioPreferenceChange.mock.calls.map(([, a]) => a.locationId)).toEqual(['loc-t1'])
  })

  // PMUNSUB.2 — the notices themselves, on each organisation's own server.
  it("checks each tenant server's notices, reports a repair and stays healthy", async () => {
    checkServerWebhooks.mockResolvedValue({ repaired: ['broadcast: SubscriptionChange'], problems: [] })
    createServerClient.mockReturnValue(tenantDb())
    const res = await GET(req('Bearer test-secret'))
    const body = await res.json()
    expect(checkServerWebhooks.mock.calls).toEqual([['tok-t']])
    expect(body.data.tenants[0].webhooks).toEqual({ repaired: ['broadcast: SubscriptionChange'], problems: [] })
    expect(stampHeartbeat).toHaveBeenCalled()
  })

  it.each([
    ['are still not arriving', () => checkServerWebhooks.mockResolvedValue({ repaired: [], problems: ['broadcast: SubscriptionChange'] })],
    ['could not be checked', () => checkServerWebhooks.mockRejectedValue(new Error('raw detail'))],
  ])('does NOT stamp the heartbeat when notices %s, but still reconciles', async (_l, arrange) => {
    arrange()
    createServerClient.mockReturnValue(tenantDb())
    const res = await GET(req('Bearer test-secret'))
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.data.tenants[0]).toMatchObject({ error: null, suppressed: 1 })
    expect(JSON.stringify(body)).not.toMatch(/raw detail|tok-t/)
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('does NOT stamp the heartbeat when the server plan itself could not be read', async () => {
    createServerClient.mockReturnValue(makeDb({ failTable: 'tenant_email_domains' }))
    const res = await GET(req('Bearer test-secret'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Could not plan the Postmark servers')
    expect(JSON.stringify(body)).not.toContain('query failed')
    expect(stampHeartbeat).not.toHaveBeenCalled()
    expect(listPostmarkSuppressions).not.toHaveBeenCalled()
  })
})
