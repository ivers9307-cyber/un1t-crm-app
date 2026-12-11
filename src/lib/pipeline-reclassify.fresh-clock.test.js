// FRESHCLOCK.1 — an account the CRM itself creates must not make the rest of
// the studio's un1t.online accounts look gone.
//
// A client row counts as returned by the latest pull when its sync stamp is
// within ten minutes of the studio's clock. The clock was the newest stamp on
// any row, and the CRM stamps the row of an account it creates with its own
// time. Created more than ten minutes after the last pull began, that one row
// pushed every other row behind the line until the next sync wrote its stamp.
// For those minutes the board pass saw one account: every other card holder
// was left waiting (OPENCARD.1's card_waiting), so Cold pressed on any of them
// was saved and moved nothing until a later pass.
//
// These run the REAL pass and the REAL un1t.online read over the schema-checked
// fake database: the fault lives between the mirror write and the read, where
// each side's own tests were green.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { stages as UN1T_STAGES } from '../../shared/pipelines/acquisition-un1t.js'

vi.mock('./log.js', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('./sequences/triggers.js', () => ({ triggerSequencesForPipelineStageChange: vi.fn() }))
vi.mock('./pipeline-rebook-notes.js', () => ({ writeRebookNotes: vi.fn().mockResolvedValue({ written: 0 }) }))
// Who is active at another studio is its own module with its own tests: nobody here.
vi.mock('./pipeline-other-studio-members.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadActiveElsewhere: vi.fn(),
}))
// The studio's paid-trial products come from settings and the /trial page: none here.
vi.mock('@/lib/paid-trial-products', () => ({ paidTrialProductIdsFor: vi.fn(async () => new Set()) }))
// The seam answers the real un1t.online adapter, as it does at a configured studio.
vi.mock('./membership/reads/index.js', async () => {
  const { un1tOnlineReads } = await import('./membership/reads/un1t-online.js')
  return {
    membershipReadsFor: vi.fn(async () => ({
      source: 'un1t_online', label: 'un1t.online', state: 'configured', reads: un1tOnlineReads, error: null, capabilities: {},
    })),
    supportsRead: (r, key) => typeof r?.reads?.[key] === 'function',
  }
})

import { reclassifyAllContacts } from './pipeline-reclassify.js'
import { loadActiveElsewhere } from './pipeline-other-studio-members.js'

const STUDIO = 'loc-studio' // the un1t.online studio whose board is being placed
const ACQ = 'p-acq'

const NOW = Date.now()
const daysAgo = (d) => new Date(NOW - d * 86_400_000).toISOString()
const minutesAgo = (m) => new Date(NOW - m * 60_000).toISOString()
const PULL = minutesAgo(13) // the latest completed pull began 13 minutes ago and stamped every row it returned
const CREATED = minutesAgo(1) // the CRM created an account a minute ago: 12 minutes after that pull began

const stageId = (slug) => `s-${slug}`
const contact = (id, over = {}) => ({
  id, name: id, email: `${id}@example.test`, location_id: STUDIO,
  pipeline_dismissed_at: null, last_lead_source_at: null, created_at: daysAgo(400), ...over,
})
// A row as a pull writes it.
const account = (userId, contactId, over = {}) => ({
  id: `cl-${userId}`, location_id: STUDIO, un1t_user_id: userId, contact_id: contactId, credit_balance: 0,
  credit_unlimited: false, last_attended_at: null, remote_created_at: daysAgo(2), synced_at: PULL, ...over,
})
// The row the CRM writes for an account it has just created (mirrorCreate):
// only the id is known, and the stamp is the CRM's own clock.
const createdByCrm = (userId, contactId, at) => ({
  id: `cl-${userId}`, location_id: STUDIO, un1t_user_id: userId, contact_id: contactId,
  synced_at: at, crm_written_at: at,
})
const card = (id, contactId, slug) => ({
  id, title: contactId, contact_id: contactId, stage_id: stageId(slug), pipeline_id: ACQ,
  location_id: STUDIO, status: 'open', created_at: daysAgo(2),
})

const world = () => ({
  pipelines: [
    { id: ACQ, location_id: STUDIO, key: 'acquisition', name: 'Acquisition', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: true },
  ],
  pipeline_stages: UN1T_STAGES.map((s) => ({ id: stageId(s.slug), slug: s.slug, name: s.name, display_order: s.display_order, pipeline_id: ACQ, location_id: STUDIO })),
  contacts: [
    contact('c-robin'), // a lead the latest pull returned
    contact('c-casey', { pipeline_dismissed_at: minutesAgo(0.5) }), // another; staff have just pressed Cold on them
    contact('c-new', { created_at: minutesAgo(5), un1t_user_id: 'u-new' }), // the person whose account the CRM has just created
  ],
  un1t_clients: [
    account('u-robin', 'c-robin'),
    account('u-casey', 'c-casey'),
    createdByCrm('u-new', 'c-new', CREATED),
  ],
  // The sync's own run log: the pull that stamped the rows above, and the one before it.
  un1t_sync_runs: [
    { id: 'run-2', location_id: STUDIO, status: 'ok', started_at: PULL, finished_at: minutesAgo(12.7) },
    { id: 'run-1', location_id: STUDIO, status: 'ok', started_at: minutesAgo(28), finished_at: minutesAgo(27.7) },
  ],
  deals: [
    card('d-robin', 'c-robin', 'new_lead'),
    card('d-casey', 'c-casey', 'new_lead'),
  ],
})

const stageOf = (db, dealId) => {
  const deal = db.tables.deals.find((d) => d.id === dealId)
  return db.tables.pipeline_stages.find((s) => s.id === deal?.stage_id)?.slug
}
const run = (db) => reclassifyAllContacts(db, { locationId: STUDIO, source: 'manual' })

beforeEach(() => {
  vi.mocked(loadActiveElsewhere).mockReset()
  vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(), reasons: new Map(), studios: [] })
})

describe('FRESHCLOCK.1 — an account the CRM creates does not hide the studio\'s other accounts from the pass', () => {
  it('Cold pressed in the minutes after the CRM created an account still moves the card', async () => {
    const db = createFakeDb({ tables: world() })
    const out = await run(db)
    expect(out).toMatchObject({ ok: true, errors: 0 })
    expect(stageOf(db, 'd-casey')).toBe('cold_lead')
  })

  it('the pass places everyone the latest pull returned, and the new account too', async () => {
    const db = createFakeDb({ tables: world() })
    const out = await run(db)
    expect(out).toMatchObject({ ok: true, errors: 0, contacts_seen: 3, deals_moved: 1, deals_unchanged: 1, deals_created: 1 })
    // Nobody is left for a later pass because of an account the CRM created.
    expect(out.deals_waiting).toBeUndefined()
    expect(stageOf(db, 'd-robin')).toBe('new_lead')
    // The new account is one of the pass's people. Which column its card opens
    // in is not this rule's business: its sign-up date arrives with the next pull.
    expect(db.tables.deals.filter((d) => d.contact_id === 'c-new')).toHaveLength(1)
  })
})
