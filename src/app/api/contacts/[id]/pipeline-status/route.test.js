// Tests for POST /api/contacts/[id]/pipeline-status (FUNNEL.4 — Cold toggle)
//
// Coverage:
//   - { cold: true }  → sets pipeline_dismissed_at (non-null) + moves the deal
//   - { cold: false } → clears pipeline_dismissed_at (null)
//   - missing `pipeline` permission → 403
//   - contact outside caller's location → 404 (location scope)
//   - missing contact → 404
//   - non-boolean `cold` → 400 (Zod)
//   - a deal-placement throw does not fail the (already-saved) dismissal
//   - actor attribution: timeline activity + audit_events row carry WHO

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(),
  assertLocationAccessOr404: (user, locationId) => {
    if (!user) return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 })
    if (!locationId) return null
    const allowed = (user.locations || []).some((l) => l.id === locationId)
    if (!allowed) return new Response(JSON.stringify({ success: false, error: 'Not found' }), { status: 404 })
    return null
  },
}))

vi.mock('@/lib/permissions', () => {
  // ROLESWEEP.1c — the route asks the any-location pre-check and the
  // at-the-target decision; both follow this file's switch below.
  const hasPermission = vi.fn(() => true)
  return {
    hasPermission,
    hasPermissionAtAnyLocation: (u, k) => hasPermission(u, k),
    hasPermissionForLocation: (u, _loc, k) => hasPermission(u, k),
  }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/glofox-sync', () => ({ ensureDealForContact: vi.fn(() => Promise.resolve({ action: 'move', to_slug: 'cold_lead' })) }))
vi.mock('@/lib/un1t-pipeline-cadence', () => ({ reclassifyUn1tBoardNow: vi.fn(async () => ({ ran: false, reason: 'no_un1t_board' })) }))
vi.mock('@/lib/studio-pipeline-dismissal', () => ({ writeStudioDismissal: vi.fn(async () => ({ error: null })) }))
vi.mock('@/lib/sequences/triggers', () => ({ triggerSequencesForDealPlacement: vi.fn(async () => {}) }))
vi.mock('@/lib/activity-events', () => ({ logPipelineDismissal: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(() => Promise.resolve({ logged: true })) }))

import { POST } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { ensureDealForContact } from '@/lib/glofox-sync'
import { reclassifyUn1tBoardNow } from '@/lib/un1t-pipeline-cadence'
import { writeStudioDismissal } from '@/lib/studio-pipeline-dismissal'
import { triggerSequencesForDealPlacement } from '@/lib/sequences/triggers'
import { logPipelineDismissal } from '@/lib/activity-events'
import { logAuditEvent } from '@/lib/audit'

const CONTACT_ID = 'a0000000-0000-0000-0000-000000000001'
const LOC_ID     = 'c0000000-0000-0000-0000-000000000003'
const OTHER_LOC  = 'd0000000-0000-0000-0000-000000000004'
const CONTACT = { id: CONTACT_ID, location_id: LOC_ID, name: 'Wren', glofox_membership_status: 'lead' }
const STAFF = { id: 'u1', role: 'staff', full_name: 'Sarah Coach', email: 'sarah@un1t.ie', locations: [{ id: LOC_ID }] }

function makeDb(updateSpy, contact = CONTACT, { dealsHere = [], dealsError = null, dealsSpy = vi.fn() } = {}) {
  return {
    from: vi.fn((table) => {
      if (table === 'deals') {
        const chain = {
          select: vi.fn(() => chain),
          eq: vi.fn((col, val) => { dealsSpy(col, val); return chain }),
          limit: vi.fn(() => Promise.resolve({ data: dealsError ? null : dealsHere, error: dealsError })),
        }
        return chain
      }
      if (table === 'contacts') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ single: vi.fn(() => Promise.resolve({ data: contact, error: null })) })),
          })),
          update: vi.fn((payload) => ({
            eq: vi.fn(() => { updateSpy(payload); return Promise.resolve({ error: null }) }),
          })),
        }
      }
      throw new Error(`unexpected table ${table}`)
    }),
  }
}

function req(body) {
  return new Request('http://x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}
const props = { params: Promise.resolve({ id: CONTACT_ID }) }

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(STAFF)
  hasPermission.mockReturnValue(true)
})

describe('POST /api/contacts/[id]/pipeline-status', () => {
  it('cold:true sets pipeline_dismissed_at and moves the deal', async () => {
    const updateSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy))
    const res = await POST(req({ cold: true }), props)
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.success).toBe(true)
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy.mock.calls[0][0].pipeline_dismissed_at).toBeTruthy()
    expect(json.data.cold).toBe(true)
    expect(ensureDealForContact).toHaveBeenCalledTimes(1)
    // the snapshot passed to the classifier carries the fresh dismissal
    expect(ensureDealForContact.mock.calls[0][3].pipeline_dismissed_at).toBeTruthy()
  })

  it('cold:false clears pipeline_dismissed_at (null)', async () => {
    const updateSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy))
    const res = await POST(req({ cold: false }), props)
    expect(res.status).toBe(200)
    expect(updateSpy.mock.calls[0][0].pipeline_dismissed_at).toBeNull()
  })

  // HATCHCOLD.1 — a un1t.online studio's Acquisition board is re-sorted on the spot.
  it('runs the un1t board pass for the contact\'s studio, after the dismissal is saved', async () => {
    const updateSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy))
    reclassifyUn1tBoardNow.mockResolvedValueOnce({ ran: true, result: { ok: true } })
    const res = await POST(req({ cold: true }), props)
    const json = await res.json()
    expect(reclassifyUn1tBoardNow).toHaveBeenCalledWith(expect.anything(), LOC_ID, { userId: STAFF.id })
    expect(updateSpy.mock.invocationCallOrder[0]).toBeLessThan(reclassifyUn1tBoardNow.mock.invocationCallOrder[0])
    expect(json.data.board_pass).toBe('ran')
  })

  it('a failed un1t board pass still returns success (dismissal already saved)', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    reclassifyUn1tBoardNow.mockResolvedValueOnce({ ran: false, reason: 'error' })
    const res = await POST(req({ cold: true }), props)
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.data.board_pass).toBe('error')
  })

  it('missing pipeline permission → 403', async () => {
    hasPermission.mockReturnValue(false)
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const res = await POST(req({ cold: true }), props)
    expect(res.status).toBe(403)
  })

  it('contact outside caller location → 404', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn(), { ...CONTACT, location_id: OTHER_LOC }))
    const res = await POST(req({ cold: true }), props)
    expect(res.status).toBe(404)
  })

  it('non-boolean cold → 400', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const res = await POST(req({ cold: 'yes' }), props)
    expect(res.status).toBe(400)
  })

  it('cold:true logs an attributed timeline activity + audit event', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const res = await POST(req({ cold: true }), props)
    expect(res.status).toBe(200)

    expect(logPipelineDismissal).toHaveBeenCalledTimes(1)
    expect(logPipelineDismissal.mock.calls[0][1]).toMatchObject({
      contactId: CONTACT_ID,
      locationId: LOC_ID,
      cold: true,
      actorName: 'Sarah Coach',
    })

    expect(logAuditEvent).toHaveBeenCalledTimes(1)
    expect(logAuditEvent.mock.calls[0][0]).toMatchObject({
      category: 'business',
      action: 'pipeline.dismiss',
      actor: { id: 'u1', full_name: 'Sarah Coach', email: 'sarah@un1t.ie' },
      target: { label: 'Wren', resource: `contacts/${CONTACT_ID}` },
      locationId: LOC_ID,
      details: { cold: true, deal_action: 'move' },
    })
    // contacts aren't profiles — target.id must stay unset (FK → profiles)
    expect(logAuditEvent.mock.calls[0][0].target.id).toBeUndefined()
  })

  it('cold:false logs pipeline.restore', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const res = await POST(req({ cold: false }), props)
    expect(res.status).toBe(200)
    expect(logPipelineDismissal.mock.calls[0][1].cold).toBe(false)
    expect(logAuditEvent.mock.calls[0][0].action).toBe('pipeline.restore')
  })

  it('actorName falls back to email when full_name is missing', async () => {
    getCurrentUser.mockResolvedValue({ ...STAFF, full_name: null })
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    await POST(req({ cold: true }), props)
    expect(logPipelineDismissal.mock.calls[0][1].actorName).toBe('sarah@un1t.ie')
  })

  it('a deal-placement throw still returns success (dismissal already saved)', async () => {
    const updateSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy))
    ensureDealForContact.mockRejectedValueOnce(new Error('boom'))
    const res = await POST(req({ cold: true }), props)
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.success).toBe(true)
    expect(json.data.deal.action).toBe('error')
  })

  // HATCHPIPE.1 — the sequence fence needs the board the placement used.
  it('Cold route passes the board ensureDealForContact used', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const placed = {
      action: 'move', deal_id: 'd1', from_slug: 'x', to_slug: 'cold_lead',
      pipeline_id: 'pl-1', location_id: LOC_ID,
    }
    ensureDealForContact.mockResolvedValueOnce(placed)
    await POST(req({ cold: true }), props)
    expect(triggerSequencesForDealPlacement).toHaveBeenCalledWith(
      CONTACT_ID, placed, { dealLocationId: LOC_ID, pipelineId: 'pl-1' },
    )
  })

  // PIPEBUILD.3e — a create carries no location_id; the board's studio is named
  // so an offer board's entry stage can fire (the adapter decides by board_type).
  it('a create is passed through with the board\'s studio', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const placed = { action: 'create', deal_id: 'd1', stage_slug: 'corp_new', pipeline_id: 'pl-corp' }
    ensureDealForContact.mockResolvedValueOnce(placed)
    await POST(req({ cold: false }), props)
    expect(triggerSequencesForDealPlacement).toHaveBeenCalledWith(
      CONTACT_ID, placed, { dealLocationId: LOC_ID, pipelineId: 'pl-corp' },
    )
  })

  // PIPEBUILD.5m — a first offer-board placement on a claim older than the
  // board's baseline is written but marked silent: the route starts nothing.
  it('a placement marked silent is not passed to the stage adapter', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn()))
    const placed = { action: 'create', deal_id: 'd1', stage_slug: 'corp_new', pipeline_id: 'pl-corp', silent: true, silent_reason: 'claim_before_baseline' }
    ensureDealForContact.mockResolvedValueOnce(placed)
    const res = await POST(req({ cold: false }), props)
    expect(res.status).toBe(200)
    expect(triggerSequencesForDealPlacement).not.toHaveBeenCalled()
  })

  it('the contact read selects every board module\'s fields (offer boards included)', async () => {
    const db = makeDb(vi.fn())
    createServerClient.mockReturnValue(db)
    await POST(req({ cold: true }), props)
    const i = db.from.mock.calls.findIndex(([t]) => t === 'contacts')
    const cols = db.from.mock.results[i].value.select.mock.calls[0][0].split(', ')
    for (const col of ['last_lead_source', 'last_lead_source_at', 'lead_source', 'glofox_membership_plan', 'pipeline_dismissed_at', 'location_id']) {
      expect(cols).toContain(col)
    }
  })
})

// HATCHCOLD.2 — Cold applies on the board it was pressed from.
describe('POST /api/contacts/[id]/pipeline-status — a board at another studio', () => {
  const HATCH_STAFF = { ...STAFF, locations: [{ id: OTHER_LOC }] }

  it('writes that studio\'s row (not the contacts column), and places on that studio\'s board', async () => {
    getCurrentUser.mockResolvedValue(HATCH_STAFF)
    const updateSpy = vi.fn()
    const dealsSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy, CONTACT, { dealsHere: [{ id: 'd1' }], dealsSpy }))
    const res = await POST(req({ cold: true, location_id: OTHER_LOC }), props)
    expect(res.status).toBe(200)
    expect(updateSpy).not.toHaveBeenCalled()
    expect(writeStudioDismissal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      contactId: CONTACT_ID, locationId: OTHER_LOC, userId: STAFF.id,
    }))
    expect(writeStudioDismissal.mock.calls[0][1].dismissedAt).toBeTruthy()
    expect(dealsSpy).toHaveBeenCalledWith('location_id', OTHER_LOC)
    expect(dealsSpy).toHaveBeenCalledWith('status', 'open')
    expect(ensureDealForContact.mock.calls[0][1]).toBe(OTHER_LOC)
    expect(ensureDealForContact.mock.calls[0][5]).toEqual({ noCreate: true })
    expect(reclassifyUn1tBoardNow).toHaveBeenCalledWith(expect.anything(), OTHER_LOC, { userId: STAFF.id })
    expect(logPipelineDismissal.mock.calls[0][1].locationId).toBe(OTHER_LOC)
  })

  it('Return to pipeline clears that studio\'s row', async () => {
    getCurrentUser.mockResolvedValue(HATCH_STAFF)
    createServerClient.mockReturnValue(makeDb(vi.fn(), CONTACT, { dealsHere: [{ id: 'd1' }] }))
    await POST(req({ cold: false, location_id: OTHER_LOC }), props)
    expect(writeStudioDismissal.mock.calls[0][1].dismissedAt).toBeNull()
  })

  it('no open deal for the contact at that studio → 404, nothing written', async () => {
    getCurrentUser.mockResolvedValue(HATCH_STAFF)
    const updateSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy, CONTACT, { dealsHere: [] }))
    const res = await POST(req({ cold: true, location_id: OTHER_LOC }), props)
    expect(res.status).toBe(404)
    expect(updateSpy).not.toHaveBeenCalled()
    expect(writeStudioDismissal).not.toHaveBeenCalled()
  })

  it('no access at that studio → 404', async () => {
    createServerClient.mockReturnValue(makeDb(vi.fn(), CONTACT, { dealsHere: [{ id: 'd1' }] }))
    const res = await POST(req({ cold: true, location_id: OTHER_LOC }), props)
    expect(res.status).toBe(404)
    expect(writeStudioDismissal).not.toHaveBeenCalled()
  })

  it('a failed deal read → 500, nothing written', async () => {
    getCurrentUser.mockResolvedValue(HATCH_STAFF)
    createServerClient.mockReturnValue(makeDb(vi.fn(), CONTACT, { dealsError: { message: 'down' } }))
    const res = await POST(req({ cold: true, location_id: OTHER_LOC }), props)
    expect(res.status).toBe(500)
    expect(writeStudioDismissal).not.toHaveBeenCalled()
  })

  it('a failed studio write → 500', async () => {
    getCurrentUser.mockResolvedValue(HATCH_STAFF)
    writeStudioDismissal.mockResolvedValueOnce({ error: { message: 'boom' } })
    createServerClient.mockReturnValue(makeDb(vi.fn(), CONTACT, { dealsHere: [{ id: 'd1' }] }))
    const res = await POST(req({ cold: true, location_id: OTHER_LOC }), props)
    expect(res.status).toBe(500)
    expect(ensureDealForContact).not.toHaveBeenCalled()
  })

  it('location_id naming the home studio takes the contacts-column path', async () => {
    const updateSpy = vi.fn()
    createServerClient.mockReturnValue(makeDb(updateSpy))
    const res = await POST(req({ cold: true, location_id: LOC_ID }), props)
    expect(res.status).toBe(200)
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(writeStudioDismissal).not.toHaveBeenCalled()
    expect(ensureDealForContact.mock.calls[0][5]).toEqual({ noCreate: false })
  })
})
