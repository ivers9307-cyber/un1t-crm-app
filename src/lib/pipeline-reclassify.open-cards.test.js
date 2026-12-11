// OPENCARD.1 — every open card on a un1t.online studio's running boards is
// placed on every pass.
//
// The pass used to walk two lists only: the people un1t.online returns for the
// studio, and the studio's own website enquiries. A card whose holder was on
// neither list was read and then skipped without a word, so it never moved
// again: not by time, and not when staff pressed Cold on it (10 Dec 2026, a
// Hatch Street card whose contact is filed at the sister studio).
//
// These run the REAL pass and the REAL un1t.online read over the schema-checked
// fake database, so the two halves are tested together: the bug lived in the
// gap between them, where each half's own tests were green.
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
const SISTER = 'loc-sister' // another studio of the same organisation
const ACQ = 'p-acq'
const MANUAL = 'p-manual'

const NOW = Date.now()
const daysAgo = (d) => new Date(NOW - d * 86_400_000).toISOString()
const minutesAgo = (m) => new Date(NOW - m * 60_000).toISOString()
const FRESH = minutesAgo(5) // the latest pull's stamp
const GONE = daysAgo(2) // a row no completed pull has returned for two days

const stageId = (slug) => `s-${slug}`
const pipelines = () => [
  { id: ACQ, location_id: STUDIO, key: 'acquisition', name: 'Acquisition', module: 'acquisition_un1t', mode: 'derived', enabled: true, is_primary: true },
  { id: MANUAL, location_id: STUDIO, key: 'waitlist', name: 'Waitlist', module: null, mode: 'manual', enabled: true, is_primary: false },
]
const pipelineStages = () => [
  ...UN1T_STAGES.map((s) => ({ id: stageId(s.slug), slug: s.slug, name: s.name, display_order: s.display_order, pipeline_id: ACQ, location_id: STUDIO })),
  { id: 's-manual', slug: 'waitlist_new_enquiry', name: 'New enquiry', display_order: 1, pipeline_id: MANUAL, location_id: STUDIO },
]

const contact = (id, over = {}) => ({
  id, name: id, email: `${id}@example.test`, location_id: STUDIO,
  pipeline_dismissed_at: null, last_lead_source_at: null, created_at: daysAgo(400), ...over,
})
const account = (userId, contactId, over = {}) => ({
  id: `cl-${userId}`, location_id: STUDIO, un1t_user_id: userId, contact_id: contactId, credit_balance: 0,
  credit_unlimited: false, last_attended_at: null, remote_created_at: daysAgo(2), synced_at: FRESH, ...over,
})
const card = (id, contactId, slug, over = {}) => ({
  id, title: contactId, contact_id: contactId, stage_id: stageId(slug), pipeline_id: ACQ,
  location_id: STUDIO, status: 'open', created_at: daysAgo(3), ...over,
})

const stageOf = (db, dealId) => {
  const deal = db.tables.deals.find((d) => d.id === dealId)
  return db.tables.pipeline_stages.find((s) => s.id === deal.stage_id)?.slug
}
const run = (db) => reclassifyAllContacts(db, { locationId: STUDIO, source: 'manual' })

beforeEach(() => {
  vi.mocked(loadActiveElsewhere).mockReset()
  vi.mocked(loadActiveElsewhere).mockResolvedValue({ ok: true, contactIds: new Set(), reasons: new Map(), studios: [] })
  vi.mocked(triggerSequencesForPipelineStageChange).mockReset()
})

describe('OPENCARD.1 — every open card on a un1t.online studio\'s running boards is placed', () => {
  // One studio, thirteen people. The first is on the pass's own list; the rest are not.
  const world = () => ({
    pipelines: pipelines(),
    pipeline_stages: pipelineStages(),
    contacts: [
      // On un1t.online's list: the pass has always placed them.
      contact('c-robin'),
      // Filed at the sister studio, no account here: the website form opened a card.
      contact('c-casey', { location_id: SISTER }), // Cold pressed on this board
      contact('c-morgan', { location_id: SISTER }), // the card is 90 days old
      contact('c-alex', { location_id: SISTER }), // the card is 3 days old
      // An account here that un1t.online no longer returns.
      contact('c-jamie', { pipeline_dismissed_at: minutesAgo(60) }), // Cold pressed
      contact('c-sam', { last_lead_source_at: daysAgo(20) }), // a former member
      contact('c-rowan'), // booked a class and never came
      // The mirror cannot be sure about these two yet: left exactly as they are.
      contact('c-quinn', { pipeline_dismissed_at: minutesAgo(60) }), // account missing from the pulls for three hours; Cold pressed
      contact('c-ash', { un1t_user_id: 'u-ash' }), // a member whose client row lost its contact link for one pull
      // Nobody below holds an open card on a running board: never added.
      contact('c-pat', { location_id: SISTER }),
      contact('c-drew'),
      contact('c-lee', { location_id: SISTER }),
      contact('c-kit', { location_id: SISTER }),
    ],
    un1t_clients: [
      account('u-robin', 'c-robin'),
      account('u-jamie', 'c-jamie', { remote_created_at: daysAgo(10), synced_at: GONE }),
      account('u-sam', 'c-sam', { remote_created_at: daysAgo(200), last_attended_at: daysAgo(40), synced_at: GONE }),
      account('u-rowan', 'c-rowan', { remote_created_at: daysAgo(10), synced_at: GONE }),
      account('u-quinn', 'c-quinn', { remote_created_at: daysAgo(10), synced_at: minutesAgo(180) }),
      account('u-ash', null, { remote_created_at: daysAgo(120) }),
      account('u-drew', 'c-drew', { remote_created_at: daysAgo(10), synced_at: GONE }),
    ],
    contact_studios: [
      { contact_id: 'c-sam', location_id: STUDIO, membership_plan: 'Monthly', membership_status: 'ended', membership_since: daysAgo(190), membership_ended_at: daysAgo(30) },
    ],
    // The sync's run log: completed pulls now, a little over a day ago, and before that. An
    // account is gone once the day-ago pull and every completed pull since have not returned it.
    un1t_sync_runs: [
      { id: 'run-3', location_id: STUDIO, status: 'ok', started_at: FRESH },
      { id: 'run-2', location_id: STUDIO, status: 'ok', started_at: minutesAgo(5 + 24 * 60 + 15) },
      { id: 'run-1', location_id: STUDIO, status: 'ok', started_at: minutesAgo(5 + 36 * 60) },
    ],
    // Rowan's one booking: a class three days ago that un1t.online never marked attended.
    un1t_events: [{ id: 'ev-1', location_id: STUDIO, un1t_id: 'ev-1', starts_at: daysAgo(3), ends_at: daysAgo(3), synced_at: FRESH }],
    un1t_bookings: [{ id: 'bk-1', location_id: STUDIO, un1t_id: 'bk-1', un1t_user_id: 'u-rowan', contact_id: 'c-rowan', event_id: 'ev-1', status: 'booked', source: 'direct', credit_charged: false, remote_created_at: daysAgo(5), synced_at: GONE }],
    // Cold pressed on THIS board for a contact filed elsewhere (mig 777).
    contact_pipeline_dismissals: [{ contact_id: 'c-casey', location_id: STUDIO, dismissed_at: minutesAgo(60) }],
    deals: [
      card('d-robin', 'c-robin', 'new_lead'),
      card('d-casey', 'c-casey', 'new_lead'),
      card('d-morgan', 'c-morgan', 'new_lead', { created_at: daysAgo(90) }),
      card('d-alex', 'c-alex', 'new_lead'),
      card('d-jamie', 'c-jamie', 'new_lead', { created_at: daysAgo(10) }),
      card('d-sam', 'c-sam', 'dormant', { created_at: daysAgo(200) }),
      card('d-rowan', 'c-rowan', 'new_lead', { created_at: daysAgo(10) }),
      card('d-quinn', 'c-quinn', 'new_lead', { created_at: daysAgo(10) }),
      card('d-ash', 'c-ash', 'member', { created_at: daysAgo(120) }),
      // c-pat's only card is at the sister studio; c-drew has none at all.
      { id: 'd-pat', title: 'c-pat', contact_id: 'c-pat', stage_id: 's-sister', pipeline_id: 'p-sister', location_id: SISTER, status: 'open', created_at: daysAgo(3) },
      card('d-lee', 'c-lee', 'new_lead', { status: 'lost' }),
      card('d-kit', 'c-kit', 'new_lead', { stage_id: 's-manual', pipeline_id: MANUAL }),
    ],
  })

  it('Cold moves a card whose contact is filed at the sister studio and has no account here', async () => {
    const db = createFakeDb({ tables: world() })
    const out = await run(db)
    expect(out).toMatchObject({ ok: true, errors: 0 })
    expect(stageOf(db, 'd-casey')).toBe('cold_lead')
    expect(triggerSequencesForPipelineStageChange).toHaveBeenCalledWith('c-casey', 'new_lead', 'cold_lead', { locationId: STUDIO })
  })

  it('a card with no account behind it is a new lead for 60 days from the day the card was opened, then dormant', async () => {
    const db = createFakeDb({ tables: world() })
    await run(db)
    expect(stageOf(db, 'd-alex')).toBe('new_lead') // opened 3 days ago, whatever the contact row's age
    expect(stageOf(db, 'd-morgan')).toBe('dormant') // opened 90 days ago
  })

  it('a card whose un1t.online account has gone is judged from the last rows un1t.online gave: Cold moves it, a former member stays dormant', async () => {
    const db = createFakeDb({ tables: world() })
    await run(db)
    expect(stageOf(db, 'd-jamie')).toBe('cold_lead')
    // A former member is never a new lead again, even with an enquiry 20 days ago.
    expect(stageOf(db, 'd-sam')).toBe('dormant')
    // A booked class that passed without them: Rebook, as for a live account.
    expect(stageOf(db, 'd-rowan')).toBe('rebook')
  })

  it('a card whose account has gone moves without starting a follow-up; a card with no account behind it starts one as any card does', async () => {
    const db = createFakeDb({ tables: world() })
    await run(db)
    const started = vi.mocked(triggerSequencesForPipelineStageChange).mock.calls.map(([contactId, from, to]) => `${contactId}: ${from} > ${to}`).sort()
    // Jamie (to Cold) and Rowan (to Rebook) moved too. un1t.online no longer
    // returns their accounts, so nobody is messaged about a class or a trial
    // the CRM can no longer see.
    expect(started).toEqual(['c-casey: new_lead > cold_lead', 'c-morgan: new_lead > dormant'])
  })

  it('a card the mirror cannot be sure about is left exactly where it is: an account missing for hours, a member unlinked for one pull', async () => {
    const db = createFakeDb({ tables: world() })
    const out = await run(db)
    // Quinn's account may be back at the next sync; Cold will move the card once it is back, or once it has been gone a day.
    expect(stageOf(db, 'd-quinn')).toBe('new_lead')
    // Ash is a member. With no client row linked to them this pull they must not be read as a new enquiry.
    expect(stageOf(db, 'd-ash')).toBe('member')
    expect(out).toMatchObject({ ok: true, errors: 0, deals_waiting: 2 })
    expect(out.deals_unplaced).toBeUndefined()
    const started = vi.mocked(triggerSequencesForPipelineStageChange).mock.calls.map(([contactId]) => contactId)
    expect(started).not.toContain('c-quinn')
    expect(started).not.toContain('c-ash')
  })

  it('places every card holder and nobody else: no deal is created, closed, reopened or taken off a manual board', async () => {
    const db = createFakeDb({ tables: world() })
    const before = world().deals
    const out = await run(db)
    expect(out).toMatchObject({
      ok: true, errors: 0, input_source: 'un1t_online',
      contacts_seen: 7, // robin, casey, morgan, alex, jamie, sam, rowan
      deals_moved: 4, // casey and jamie to Cold, morgan to Dormant, rowan to Rebook
      deals_unchanged: 3, // robin, alex, sam
      deals_created: 0,
    })
    expect(db.tables.deals.map((d) => d.id)).toEqual(before.map((d) => d.id))
    const row = (id) => db.tables.deals.find((d) => d.id === id)
    expect(row('d-pat')).toMatchObject({ location_id: SISTER, stage_id: 's-sister', status: 'open' })
    expect(row('d-lee')).toMatchObject({ status: 'lost', stage_id: stageId('new_lead') })
    expect(row('d-kit')).toMatchObject({ pipeline_id: MANUAL, stage_id: 's-manual', status: 'open' })
    expect(stageOf(db, 'd-robin')).toBe('new_lead')
  })

  it('a studio where the only people to place are card holders still places them', async () => {
    const w = world()
    const db = createFakeDb({
      tables: {
        ...w,
        contacts: w.contacts.filter((c) => c.id === 'c-casey'),
        un1t_clients: [],
        contact_studios: [],
        deals: w.deals.filter((d) => d.id === 'd-casey'),
      },
    })
    const out = await run(db)
    expect(out).toMatchObject({ ok: true, errors: 0, contacts_seen: 1, deals_moved: 1, deals_created: 0 })
    expect(stageOf(db, 'd-casey')).toBe('cold_lead')
  })
})
