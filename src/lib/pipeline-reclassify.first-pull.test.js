// FIRSTPULL.1 — an account the CRM itself makes is dated from the moment the
// CRM made it, until a pull brings un1t.online's own date.
//
// The CRM writes a new account's mirror row from the account id alone
// (mirrorCreate), so the row has no sign-up date until the next sync replaces
// it: five to fifteen minutes, longer when the account is made while a sync is
// running. The board puts a person with no sign-up date, no trial and no class
// booked in Dormant. So a board pass in those minutes (the hourly pass straight
// after a sync, or Cold pressed anywhere on the board) put someone who had
// signed up minutes earlier in Dormant: it opened their card there, or moved it
// there from New Leads, and the next hourly pass moved it back. On live this
// happened to two of the first 115 accounts the CRM made at Hatch Street, for
// about an hour each. Nothing was sent, because no sequence there starts on
// Dormant.
//
// These run the REAL pass and the REAL un1t.online read over the schema-checked
// fake database: the date is lost between the mirror write and the read.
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
import { triggerSequencesForPipelineStageChange } from './sequences/triggers.js'

const STUDIO = 'loc-studio' // the un1t.online studio whose board is being placed
const ACQ = 'p-acq'

const NOW = Date.now()
const daysAgo = (d) => new Date(NOW - d * 86_400_000).toISOString()
const minutesAgo = (m) => new Date(NOW - m * 60_000).toISOString()
const PULL = minutesAgo(9) // the latest completed pull began nine minutes ago and stamped every row it returned
const MADE = minutesAgo(4) // the CRM made an account four minutes ago: after that pull began, before the next one

const stageId = (slug) => `s-${slug}`
const contact = (id, over = {}) => ({
  id, name: id, email: `${id}@example.test`, location_id: STUDIO,
  pipeline_dismissed_at: null, last_lead_source_at: null, created_at: daysAgo(400), ...over,
})
// A row as a pull writes it: un1t.online's own sign-up date, and the day the
// mirror first saw the account.
const pulled = (userId, contactId, over = {}) => ({
  id: `cl-${userId}`, location_id: STUDIO, un1t_user_id: userId, contact_id: contactId, credit_balance: 0,
  credit_unlimited: false, last_attended_at: null, remote_created_at: daysAgo(200), synced_at: PULL,
  first_seen_at: daysAgo(56), ...over,
})
// The row the CRM writes for an account it has just made, or has just found by
// email and linked (mirrorCreate): only the id is known. The database stamps
// first_seen_at as the row goes in.
const madeByCrm = (userId, contactId, at = MADE) => ({
  id: `cl-${userId}`, location_id: STUDIO, un1t_user_id: userId, contact_id: contactId,
  synced_at: at, crm_written_at: at, first_seen_at: at,
})
const card = (id, contactId, slug, over = {}) => ({
  id, title: contactId, contact_id: contactId, stage_id: stageId(slug), pipeline_id: ACQ,
  location_id: STUDIO, status: 'open', created_at: daysAgo(200), ...over,
})

const world = () => ({
  pipelines: [
    { id: ACQ, location_id: STUDIO, key: 'acquisition', name: 'Acquisition', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: true },
  ],
  pipeline_stages: UN1T_STAGES.map((s) => ({ id: stageId(s.slug), slug: s.slug, name: s.name, display_order: s.display_order, pipeline_id: ACQ, location_id: STUDIO })),
  contacts: [
    // The CRM made their account four minutes ago (a €39 trial checkout, say):
    // no trial and no class yet, and no card.
    contact('c-new', { created_at: minutesAgo(5), un1t_user_id: 'u-new' }),
    // The CRM made their account a minute ago; the claim that made it opened
    // their card in New Leads a moment before.
    contact('c-claim', { created_at: minutesAgo(2), un1t_user_id: 'u-claim' }),
    // un1t.online dated their account 200 days ago and they have never come;
    // the CRM refreshed the credits on its row two minutes ago.
    contact('c-old', { un1t_user_id: 'u-old' }),
    // An account un1t.online dated 300 days ago, and a second one the CRM made
    // four minutes ago, both linked to the one person.
    contact('c-twice', { un1t_user_id: 'u-twice-1' }),
  ],
  un1t_clients: [
    madeByCrm('u-new', 'c-new'),
    madeByCrm('u-claim', 'c-claim', minutesAgo(1)),
    pulled('u-old', 'c-old', { crm_written_at: minutesAgo(2) }),
    pulled('u-twice-1', 'c-twice', { remote_created_at: daysAgo(300) }),
    madeByCrm('u-twice-2', 'c-twice'),
  ],
  // The sync's own run log: the pull that stamped the pulled rows, and the one before it.
  un1t_sync_runs: [
    { id: 'run-2', location_id: STUDIO, status: 'ok', started_at: PULL, finished_at: minutesAgo(8.7) },
    { id: 'run-1', location_id: STUDIO, status: 'ok', started_at: minutesAgo(24), finished_at: minutesAgo(23.7) },
  ],
  deals: [
    card('d-claim', 'c-claim', 'new_lead', { created_at: minutesAgo(1.1) }),
    card('d-old', 'c-old', 'dormant'),
    card('d-twice', 'c-twice', 'dormant', { created_at: daysAgo(300) }),
  ],
})

const dealOf = (db, contactId) => db.tables.deals.find((d) => d.contact_id === contactId)
const stageOf = (db, contactId) => db.tables.pipeline_stages.find((s) => s.id === dealOf(db, contactId)?.stage_id)?.slug
const run = (db) => reclassifyAllContacts(db, { locationId: STUDIO, source: 'manual' })

beforeEach(() => {
  vi.mocked(loadActiveElsewhere).mockReset()
  vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(), reasons: new Map(), studios: [] })
  vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
})

describe('FIRSTPULL.1 — an account the CRM has just made is dated from the moment the CRM made it', () => {
  it('opens the card of an account the CRM made minutes ago in New Leads, not Dormant', async () => {
    const db = createFakeDb({ tables: world() })
    const out = await run(db)
    expect(out).toMatchObject({ ok: true, errors: 0, contacts_seen: 4, deals_created: 1 })
    expect(stageOf(db, 'c-new')).toBe('new_lead')
  })

  it('leaves a New Leads card where it is when the CRM has just made the account, and starts no follow-up', async () => {
    const db = createFakeDb({ tables: world() })
    const out = await run(db)
    expect(stageOf(db, 'c-claim')).toBe('new_lead')
    expect(out).toMatchObject({ deals_moved: 0, deals_unchanged: 3 })
    expect(triggerSequencesForPipelineStageChange).not.toHaveBeenCalled()
  })

  it('dates the new card from the moment the CRM made the account', async () => {
    const db = createFakeDb({ tables: world() })
    await run(db)
    const deal = dealOf(db, 'c-new')
    expect(Date.parse(deal.created_at)).toBe(Date.parse(MADE))
    expect(Date.parse(deal.stage_entered_at)).toBe(Date.parse(MADE))
  })

  it('keeps un1t.online\'s own date once a pull has brought it: the CRM writing to an old account does not make it new', async () => {
    const db = createFakeDb({ tables: world() })
    await run(db)
    expect(stageOf(db, 'c-old')).toBe('dormant')
  })

  it('a person with an older account is not made new by a second account the CRM has just made', async () => {
    const db = createFakeDb({ tables: world() })
    await run(db)
    expect(stageOf(db, 'c-twice')).toBe('dormant')
  })
})
