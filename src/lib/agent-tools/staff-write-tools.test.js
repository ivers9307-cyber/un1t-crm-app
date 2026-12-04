// MCPWRITES.1 — the six staff write tools. The shared functions they call
// (src/lib/contact-update.js, deal-stage-move.js, pipeline-cold.js,
// activity-web-writes.js setTaskStatus, time-off-request.js) are covered by
// the web routes' own tests; here they are mocked and each tool is held to its
// own job: the gate, the studio fence, what it passes on, how it answers.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/contact-studios', async (orig) => ({ ...(await orig()), studiosOfContact: vi.fn(), hasRelationshipAt: vi.fn() }))
vi.mock('@/lib/contact-update', () => ({ updateContact: vi.fn() }))
vi.mock('@/lib/deal-stage-move', () => ({ moveDealStage: vi.fn() }))
vi.mock('@/lib/pipeline-cold', () => ({ setPipelineCold: vi.fn(), PIPELINE_SNAPSHOT_COLS: 'id, name, location_id' }))
vi.mock('@/lib/activity-web-writes', () => ({ setTaskStatus: vi.fn() }))
vi.mock('@/lib/time-off-request', () => ({ fileTimeOffRequest: vi.fn(), decideTimeOffRequest: vi.fn() }))

import { studiosOfContact, hasRelationshipAt } from '@/lib/contact-studios'
import { updateContact } from '@/lib/contact-update'
import { moveDealStage } from '@/lib/deal-stage-move'
import { setPipelineCold } from '@/lib/pipeline-cold'
import { setTaskStatus } from '@/lib/activity-web-writes'
import { fileTimeOffRequest, decideTimeOffRequest } from '@/lib/time-off-request'
import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import updateContactTool from './update-contact.js'
import movePipelineCard from './move-pipeline-card.js'
import setPipelineColdTool from './set-pipeline-cold.js'
import updateTaskStatus from './update-task-status.js'
import requestTimeOff from './request-time-off.js'
import decideTimeOff from './decide-time-off.js'
import getTimeOff from './get-time-off.js'
import listPipeline from './list-pipeline.js'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const SIB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a03'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const THEM = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b02'
const C1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e01'
const D1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f01'
const S1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f02'
const T1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f03'
const R1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f04'
const NOW_MS = Date.UTC(2031, 10, 1, 12, 0, 0)

/** A person at DUB (default) and SIB, organisation org-1 with MCP on. `perms` are web overrides at DUB. */
function auth(role = 'manager', perms = {}, extra = {}) {
  const loc = (id, name) => ({ id, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(SIB, 'Sibling Studio')]
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', email: 'pat@x.ie', role, isMaster: false,
        locations, activeLocation: locations[0],
        rolesByLocation: Object.fromEntries(locations.map((l) => [l.id, role])),
        assignmentsByLocation: {
          [DUB]: { role, permissions: { mcp_access: true, ...perms } },
          [SIB]: { role, permissions: { mcp_access: true, contacts: true } },
        },
        ...extra,
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}

/** A chainable stand-in for the supabase builder: records every call, answers from `tables`. */
function makeDb(tables = {}) {
  const queries = []
  const db = {
    rpc: vi.fn(async () => ({ data: 1, error: null })),
    from: vi.fn((table) => {
      const q = { table, calls: [] }
      queries.push(q)
      const answer = () => {
        const t = typeof tables[table] === 'function' ? tables[table](q) : tables[table]
        return t ?? { data: [], error: null }
      }
      const b = {}
      for (const m of ['select', 'insert', 'update', 'eq', 'in', 'lt', 'lte', 'gte', 'neq', 'or', 'order', 'limit', 'is']) {
        b[m] = (...args) => { q.calls.push([m, ...args]); return b }
      }
      b.maybeSingle = async () => answer()
      b.single = async () => answer()
      b.then = (res, rej) => Promise.resolve(answer()).then(res, rej)
      return b
    }),
  }
  const on = (table) => queries.filter((q) => q.table === table)
  return { db, on }
}
const used = (q, method, ...args) => q.calls.some((c) => c[0] === method && args.every((a, i) => JSON.stringify(c[i + 1]) === JSON.stringify(a)))
const run = (tool, input, role, db, perms, extra) => runTool(tool, input, auth(role, perms, extra), { db, nowMs: NOW_MS })

const contactRow = (over = {}) => ({ id: C1, location_id: DUB, tags: ['old', 'keep'], email: 'a@x.ie', email_status: 'active', glofox_member_id: null, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  studiosOfContact.mockResolvedValue({ ok: true, rows: [] })
  hasRelationshipAt.mockResolvedValue({ ok: true, at: new Set() })
})

describe('the registry', () => {
  it('lists the six staff write tools once each, all marked as writes', () => {
    const names = ['update_contact', 'move_pipeline_card', 'set_pipeline_cold', 'update_task_status', 'request_time_off', 'decide_time_off']
    for (const name of names) {
      const found = TOOLS.filter((t) => t.name === name)
      expect(found, name).toHaveLength(1)
      expect(found[0].writes, name).toBe(true)
      expect(found[0].description, name).toMatch(/confirm .*with the user first and never retry on your own/)
    }
  })
})

describe('update_contact', () => {
  it('writes only the fields given, through updateContact, and returns named fields', async () => {
    const { db, on } = makeDb({ contacts: { data: contactRow(), error: null } })
    updateContact.mockResolvedValue({ ok: true, data: { ...contactRow(), name: 'Jo Bloggs', annual_secret: 'x' } })
    const r = await run(updateContactTool, { contact_id: C1, name: ' Jo Bloggs ' }, 'manager', db)
    expect(r.ok).toBe(true)
    expect(updateContact).toHaveBeenCalledWith(db, expect.objectContaining({ id: C1, updates: { name: 'Jo Bloggs' } }))
    expect(r.data.contact).not.toHaveProperty('annual_secret')
    expect(r.data.contact).not.toHaveProperty('email_status')
    for (const q of on('contacts')) expect(used(q, 'in', 'id', [C1])).toBe(true)
  })

  it('adds and removes tags against the current list, never replacing it', async () => {
    const { db } = makeDb({ contacts: { data: contactRow(), error: null } })
    updateContact.mockResolvedValue({ ok: true, data: contactRow({ tags: ['keep', 'vip'] }) })
    await run(updateContactTool, { contact_id: C1, add_tags: ['vip', 'x', 'keep'], remove_tags: ['x', 'old'] }, 'manager', db)
    expect(updateContact.mock.calls[0][1].updates).toEqual({ tags: ['keep', 'vip'] })
  })

  it('writes nothing when the tags already stand as asked', async () => {
    const { db } = makeDb({ contacts: { data: contactRow(), error: null } })
    const r = await run(updateContactTool, { contact_id: C1, add_tags: ['keep'], remove_tags: ['gone'] }, 'manager', db)
    expect(r).toMatchObject({ ok: true, data: { changed: false } })
    expect(updateContact).not.toHaveBeenCalled()
  })

  it('answers not_found for a contact that lives only at another studio, a master included', async () => {
    // Homed at SIB (readable there), no row at DUB.
    const { db } = makeDb({ contacts: { data: contactRow({ location_id: SIB }), error: null } })
    expect(await run(updateContactTool, { contact_id: C1, name: 'X' }, 'manager', db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(await run(updateContactTool, { contact_id: C1, name: 'X' }, 'owner', db, {}, { isMaster: true })).toMatchObject({ ok: false, code: 'not_found' })
    expect(hasRelationshipAt).toHaveBeenCalledWith(db, C1, [DUB])
    expect(updateContact).not.toHaveBeenCalled()
  })

  it('edits a sibling-homed contact that holds a row at this studio', async () => {
    const { db } = makeDb({ contacts: { data: contactRow({ location_id: SIB }), error: null } })
    hasRelationshipAt.mockResolvedValue({ ok: true, at: new Set([DUB]) })
    updateContact.mockResolvedValue({ ok: true, data: contactRow({ location_id: SIB, label: 'VIP' }) })
    expect(await run(updateContactTool, { contact_id: C1, label: 'VIP' }, 'manager', db)).toMatchObject({ ok: true })
  })

  it('is for managers with Contacts, needs a field, and reports a duplicate email as a conflict', async () => {
    const { db } = makeDb({ contacts: { data: contactRow(), error: null } })
    expect(await run(updateContactTool, { contact_id: C1, name: 'X' }, 'staff', db, { contacts: true })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await run(updateContactTool, { contact_id: C1, name: 'X' }, 'manager', db, { contacts: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await run(updateContactTool, { contact_id: C1 }, 'manager', db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(updateContactTool, { contact_id: C1, glofox_member_id: 'abc' }, 'manager', db)).toMatchObject({ ok: false, code: 'invalid_input' })
    updateContact.mockResolvedValue({ ok: false, code: 'duplicate_email' })
    const dup = await run(updateContactTool, { contact_id: C1, email: 'b@x.ie' }, 'manager', db)
    expect(dup).toMatchObject({ ok: false, code: 'conflict' })
    expect(dup.message).not.toMatch(/[0-9a-f]{8}-/)
    updateContact.mockResolvedValue({ ok: false, code: 'update_failed' })
    expect(await run(updateContactTool, { contact_id: C1, name: 'X' }, 'manager', db)).toMatchObject({ ok: false, code: 'tool_failed' })
  })
})

describe('move_pipeline_card', () => {
  const deal = { id: D1, location_id: DUB, contact_id: C1, stage_id: 'old', pipeline_id: 'p1' }

  it('reads the deal at this studio and moves it as the caller', async () => {
    const { db, on } = makeDb({ deals: { data: deal, error: null } })
    moveDealStage.mockResolvedValue({ ok: true, moved: true, stage: { id: S1, slug: 'booked' } })
    const r = await run(movePipelineCard, { deal_id: D1, stage_id: S1 }, 'staff', db, { pipeline: true })
    expect(r).toMatchObject({ ok: true, data: { moved: true, stage: { slug: 'booked' } } })
    expect(used(on('deals')[0], 'eq', 'location_id', DUB)).toBe(true)
    expect(moveDealStage).toHaveBeenCalledWith(db, { deal, stageId: S1, actor: { id: ME, full_name: 'Pat', email: 'pat@x.ie' } })
  })

  it('answers not_found for a deal that is not at this studio, and forbidden without Pipeline', async () => {
    const { db } = makeDb({ deals: { data: null, error: null } })
    expect(await run(movePipelineCard, { deal_id: D1, stage_id: S1 }, 'manager', db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(await run(movePipelineCard, { deal_id: D1, stage_id: S1 }, 'manager', db, { pipeline: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(moveDealStage).not.toHaveBeenCalled()
  })

  it('turns the board refusals into answers the client can act on', async () => {
    const { db } = makeDb({ deals: { data: deal, error: null } })
    moveDealStage.mockResolvedValue({ ok: false, code: 'pipeline_is_derived' })
    const derived = await run(movePipelineCard, { deal_id: D1, stage_id: S1 }, 'manager', db)
    expect(derived).toMatchObject({ ok: false, code: 'conflict' })
    expect(derived.message).toContain('set_pipeline_cold')
    // A stage from another board at the same studio.
    moveDealStage.mockResolvedValue({ ok: false, code: 'unknown_stage_for_pipeline' })
    expect(await run(movePipelineCard, { deal_id: D1, stage_id: S1 }, 'manager', db)).toMatchObject({ ok: false, code: 'invalid_input' })
    moveDealStage.mockResolvedValue({ ok: false, code: 'write_failed', message: 'db text' })
    const failed = await run(movePipelineCard, { deal_id: D1, stage_id: S1 }, 'manager', db)
    expect(failed).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(failed.message).not.toContain('db text')
  })

  it('list_pipeline says which boards move by hand', async () => {
    const { db } = makeDb({
      pipelines: { data: [{ id: 'p1', name: 'Trial', module: null, mode: 'manual' }, { id: 'p2', name: 'Main', module: null, mode: 'derived' }], error: null },
      pipeline_stages: { data: [{ id: 's1', name: 'New', slug: 'new', position: 0, pipeline_id: 'p1' }, { id: 's2', name: 'Lead', slug: 'lead', position: 0, pipeline_id: 'p2' }], error: null },
      deals: { data: [], error: null, count: 0 },
    })
    const r = await run(listPipeline, {}, 'manager', db)
    expect(r.data.stages.map((s) => s.pipeline_mode)).toEqual(['manual', 'derived'])
  })
})

describe('set_pipeline_cold', () => {
  it('acts on this studio\'s board for a readable contact', async () => {
    const { db } = makeDb({ contacts: { data: { id: C1, name: 'Jo', location_id: DUB }, error: null } })
    setPipelineCold.mockResolvedValue({ ok: true, data: { cold: true, pipeline_dismissed_at: 'x', deal: { action: 'move', to_slug: 'cold' }, board_pass: 'no_board' } })
    const r = await run(setPipelineColdTool, { contact_id: C1, cold: true }, 'staff', db, { pipeline: true, contacts: true })
    expect(r).toMatchObject({ ok: true, data: { cold: true, deal_action: 'move', stage: 'cold' } })
    expect(setPipelineCold).toHaveBeenCalledWith(db, expect.objectContaining({ boardLocationId: DUB, cold: true, actor: expect.objectContaining({ id: ME }) }))
  })

  it('answers one not_found for an unreadable contact and one not on this board', async () => {
    const hidden = makeDb({ contacts: { data: null, error: null } })
    expect(await run(setPipelineColdTool, { contact_id: C1, cold: true }, 'manager', hidden.db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(setPipelineCold).not.toHaveBeenCalled()
    const { db } = makeDb({ contacts: { data: { id: C1, name: 'Jo', location_id: DUB }, error: null } })
    setPipelineCold.mockResolvedValue({ ok: false, code: 'not_on_board' })
    expect(await run(setPipelineColdTool, { contact_id: C1, cold: false }, 'manager', db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(await run(setPipelineColdTool, { contact_id: C1, cold: false }, 'manager', db, { pipeline: false })).toMatchObject({ ok: false, code: 'forbidden' })
  })
})

describe('update_task_status', () => {
  it('pins the write to this studio and follows the web task rule, not manager-only', async () => {
    const { db } = makeDb()
    setTaskStatus.mockResolvedValue({ ok: true, task: { id: T1, status: 'done' } })
    const r = await run(updateTaskStatus, { task_id: T1, status: 'done' }, 'staff', db, { activities: true, contacts: true })
    expect(r).toMatchObject({ ok: true, data: { task: { id: T1, status: 'done' } } })
    expect(setTaskStatus).toHaveBeenCalledWith(db, { taskId: T1, locationId: DUB, status: 'done' })
  })

  it('answers not_found for a task that is not here, forbidden without Tasks, invalid_input for a bad status', async () => {
    const { db } = makeDb()
    setTaskStatus.mockResolvedValue({ ok: false, code: 'gone' })
    expect(await run(updateTaskStatus, { task_id: T1, status: 'done' }, 'manager', db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(await run(updateTaskStatus, { task_id: T1, status: 'done' }, 'manager', db, { activities: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await run(updateTaskStatus, { task_id: T1, status: 'deleted' }, 'manager', db)).toMatchObject({ ok: false, code: 'invalid_input' })
    setTaskStatus.mockResolvedValue({ ok: false, code: 'write_failed' })
    expect(await run(updateTaskStatus, { task_id: T1, status: 'done' }, 'manager', db)).toMatchObject({ ok: false, code: 'tool_failed' })
  })
})

describe('request_time_off', () => {
  const row = (over = {}) => ({ id: R1, profile_id: ME, type: 'holiday', status: 'pending', start_date: '2031-12-01', end_date: '2031-12-02', total_days: 2, profiles: { id: ME, full_name: 'Pat', role: 'manager' }, ...over })

  it('files the caller\'s own request at this studio, pending', async () => {
    const { db } = makeDb()
    fileTimeOffRequest.mockResolvedValue({ status: 201, body: { success: true, data: row(), data_all: [row()] } })
    const r = await run(requestTimeOff, { type: 'holiday', start: '2031-12-01', end: '2031-12-02' }, 'staff', db)
    expect(fileTimeOffRequest).toHaveBeenCalledWith(db, expect.objectContaining({ id: ME }), {
      type: 'holiday', start_date: '2031-12-01', end_date: '2031-12-02', reason: null, location_id: DUB, profile_id: undefined,
    })
    expect(r.data).toMatchObject({ recorded_for_colleague: false, requests: [{ id: R1, status: 'pending', days: 2 }] })
    expect(JSON.stringify(r.data)).not.toContain('profiles')
  })

  it('passes a colleague on and reports the leave as recorded', async () => {
    const { db } = makeDb()
    fileTimeOffRequest.mockResolvedValue({ status: 201, body: { success: true, data: row({ profile_id: THEM, status: 'approved' }), data_all: [row({ profile_id: THEM, status: 'approved' })], clashes: [{}, {}] } })
    const r = await run(requestTimeOff, { type: 'sick', start: '2031-12-01', end: '2031-12-01', profile_id: THEM }, 'manager', db)
    expect(fileTimeOffRequest.mock.calls[0][2]).toMatchObject({ profile_id: THEM, location_id: DUB })
    expect(r.data).toMatchObject({ recorded_for_colleague: true, roster_clashes: 2, requests: [{ status: 'approved' }] })
  })

  it('does not offer "unavailable" and refuses an impossible date', async () => {
    const { db } = makeDb()
    expect(await run(requestTimeOff, { type: 'unavailable', start: '2031-12-01', end: '2031-12-01' }, 'staff', db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(requestTimeOff, { type: 'holiday', start: '2031-02-30', end: '2031-03-01' }, 'staff', db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(fileTimeOffRequest).not.toHaveBeenCalled()
  })

  it('answers the CRM\'s refusals in its own words and never passes database text on', async () => {
    const { db } = makeDb()
    const answers = [
      [{ status: 400, body: { error: 'Insufficient holiday balance. You have 1 days remaining (including pending requests).' } }, 'invalid_input', 'Insufficient holiday balance'],
      [{ status: 409, body: { error: 'Overlaps your existing request for 2031-12-01' } }, 'conflict', 'Overlaps'],
      [{ status: 403, body: { error: 'Only someone who approves time off at this studio can record leave for a colleague' } }, 'forbidden', 'approves time off'],
      [{ status: 404, body: { error: 'Staff member not found' } }, 'not_found', 'Staff member not found'],
    ]
    for (const [answer, code, words] of answers) {
      fileTimeOffRequest.mockResolvedValue(answer)
      const r = await run(requestTimeOff, { type: 'holiday', start: '2031-12-01', end: '2031-12-02' }, 'staff', db)
      expect(r).toMatchObject({ ok: false, code })
      expect(r.message).toContain(words)
    }
    for (const answer of [{ status: 400, kind: 'raw', body: { error: 'insert or update on table violates' } }, { status: 500, body: { error: 'connection reset' } }]) {
      fileTimeOffRequest.mockResolvedValue(answer)
      const r = await run(requestTimeOff, { type: 'holiday', start: '2031-12-01', end: '2031-12-02' }, 'staff', db)
      expect(r).toMatchObject({ ok: false, code: 'tool_failed' })
      expect(r.message).not.toMatch(/violates|reset/)
    }
  })

  it('reports leave left pending by a failed approval as a conflict naming the request, not a clean failure', async () => {
    const { db } = makeDb()
    fileTimeOffRequest.mockResolvedValue({ status: 500, kind: 'recorded_pending', body: { success: false, error: 'Recorded as pending, but approving it failed. Approve it from the list.', data: { id: R1 } } })
    const r = await run(requestTimeOff, { type: 'sick', start: '2031-12-01', end: '2031-12-01', profile_id: THEM }, 'manager', db)
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toContain('Recorded as pending')
    expect(r.message).toContain(R1)
  })
})

describe('decide_time_off', () => {
  const pending = (over = {}) => ({ id: R1, profile_id: THEM, status: 'pending', ...over })
  const decided = (status) => ({ status: 200, body: { success: true, data: { id: R1, profile_id: THEM, type: 'holiday', status, start_date: '2031-12-01', end_date: '2031-12-02', total_days: 2 }, clashes: [{}] } })

  it('approves a pending request filed here, told to expect it pending', async () => {
    const { db, on } = makeDb({ time_off_requests: { data: pending(), error: null } })
    decideTimeOffRequest.mockResolvedValue(decided('approved'))
    const r = await run(decideTimeOff, { request_id: R1, decision: 'approve', note: 'Enjoy' }, 'manager', db)
    expect(r).toMatchObject({ ok: true, data: { request: { id: R1, status: 'approved' }, roster_clashes: 1 } })
    expect(used(on('time_off_requests')[0], 'eq', 'location_id', DUB)).toBe(true)
    expect(decideTimeOffRequest).toHaveBeenCalledWith(db, expect.objectContaining({ id: ME }), R1,
      { status: 'approved', review_note: 'Enjoy' }, { expectStatus: 'pending' })
  })

  it('answers not_found for a request filed at another studio', async () => {
    const { db } = makeDb({ time_off_requests: { data: null, error: null } })
    expect(await run(decideTimeOff, { request_id: R1, decision: 'approve' }, 'manager', db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(decideTimeOffRequest).not.toHaveBeenCalled()
  })

  it('never lets anyone decide their own request', async () => {
    const { db } = makeDb({ time_off_requests: { data: pending({ profile_id: ME }), error: null } })
    for (const decision of ['approve', 'reject']) {
      expect(await run(decideTimeOff, { request_id: R1, decision }, 'owner', db)).toMatchObject({ ok: false, code: 'forbidden' })
    }
    expect(decideTimeOffRequest).not.toHaveBeenCalled()
  })

  it('needs manager tier AND the approval permission to approve or reject', async () => {
    const { db } = makeDb({ time_off_requests: { data: pending(), error: null } })
    // The permission without manager tier: the request is not shown to exist.
    expect(await run(decideTimeOff, { request_id: R1, decision: 'reject' }, 'staff', db, { approvals_time_off: true })).toMatchObject({ ok: false, code: 'not_found' })
    // Manager tier without the permission.
    expect(await run(decideTimeOff, { request_id: R1, decision: 'reject' }, 'manager', db, { approvals_time_off: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(decideTimeOffRequest).not.toHaveBeenCalled()
  })

  it('acts only on a pending request', async () => {
    for (const status of ['approved', 'rejected', 'cancelled']) {
      const { db } = makeDb({ time_off_requests: { data: pending({ status }), error: null } })
      expect(await run(decideTimeOff, { request_id: R1, decision: 'reject' }, 'manager', db)).toMatchObject({ ok: false, code: 'conflict' })
    }
    expect(decideTimeOffRequest).not.toHaveBeenCalled()
  })

  it('reports a request that changed between the check and the write as a conflict', async () => {
    const { db } = makeDb({ time_off_requests: { data: pending(), error: null } })
    decideTimeOffRequest.mockResolvedValue({ status: 409, body: { success: false, error: 'This leave changed a moment ago. Refresh to see where it stands.' } })
    expect(await run(decideTimeOff, { request_id: R1, decision: 'reject' }, 'manager', db)).toMatchObject({ ok: false, code: 'conflict' })
  })

  it('cancels only the caller\'s own pending request', async () => {
    const mine = makeDb({ time_off_requests: { data: pending({ profile_id: ME }), error: null } })
    decideTimeOffRequest.mockResolvedValue(decided('cancelled'))
    const r = await run(decideTimeOff, { request_id: R1, decision: 'cancel', note: 'ignored' }, 'staff', mine.db)
    expect(r).toMatchObject({ ok: true, data: { request: { status: 'cancelled' } } })
    expect(r.data).not.toHaveProperty('roster_clashes')
    expect(decideTimeOffRequest).toHaveBeenCalledWith(mine.db, expect.anything(), R1, { status: 'cancelled', review_note: null }, { expectStatus: 'pending' })

    decideTimeOffRequest.mockClear()
    const theirs = makeDb({ time_off_requests: { data: pending(), error: null } })
    expect(await run(decideTimeOff, { request_id: R1, decision: 'cancel' }, 'manager', theirs.db)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await run(decideTimeOff, { request_id: R1, decision: 'cancel' }, 'staff', theirs.db)).toMatchObject({ ok: false, code: 'not_found' })
    const approved = makeDb({ time_off_requests: { data: pending({ profile_id: ME, status: 'approved' }), error: null } })
    const own = await run(decideTimeOff, { request_id: R1, decision: 'cancel' }, 'manager', approved.db)
    expect(own).toMatchObject({ ok: false, code: 'conflict' })
    expect(own.message).toContain('Time Off page')
    expect(decideTimeOffRequest).not.toHaveBeenCalled()
  })
})

describe('get_time_off', () => {
  it('filters by status and says whether the caller can decide', async () => {
    const { db, on } = makeDb({ time_off_requests: { data: [], error: null } })
    const r = await run(getTimeOff, { start: '2031-11-01', end: '2031-11-30', status: 'pending' }, 'manager', db)
    expect(used(on('time_off_requests')[0], 'eq', 'status', 'pending')).toBe(true)
    expect(r.data.can_decide).toBe(true)
    const staff = await run(getTimeOff, { start: '2031-11-01', end: '2031-11-30' }, 'staff', db, { approvals_time_off: true })
    expect(staff.data.can_decide).toBe(false)
    const noPerm = await run(getTimeOff, { start: '2031-11-01', end: '2031-11-30' }, 'manager', db, { approvals_time_off: false })
    expect(noPerm.data.can_decide).toBe(false)
  })
})
