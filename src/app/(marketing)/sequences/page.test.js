// OPSAUTO.1 — /sequences, the email and WhatsApp flows. The flow-list tests moved
// here from /automations with the list. Fictional values only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

// STUCKRUNS.1 — the attention card has its own tests; keep these to the flow list's reads.
vi.mock('@/lib/sequences/runs-needing-attention', () => ({
  loadRunsNeedingAttention: vi.fn(async () => ({ ok: true, rows: [] })),
  STOPPED_DAYS: 30,
}))
vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/permissions', () => ({ hasPermission: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn((u) => { throw new Error(`NEXT_REDIRECT:${u}`) }) }))
const seen = vi.hoisted(() => ({ flows: null }))
vi.mock('@/components/automations/AutomationsFlowList', () => ({ default: (p) => { seen.flows = p; return null } }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/followup-owned-sequences', () => ({ followupOwnedSequenceIds: vi.fn() }))
vi.mock('@/lib/sequence-access', () => ({ canCloneSequenceAt: vi.fn(() => false) }))

import SequencesPage from './page.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { hasPermission } from '@/lib/permissions'
import { logError } from '@/lib/log'
import { canCloneSequenceAt } from '@/lib/sequence-access'
import { followupOwnedSequenceIds } from '@/lib/followup-owned-sequences'
import { loadRunsNeedingAttention } from '@/lib/sequences/runs-needing-attention'

const LOC = 'a0000000-0000-4000-8000-00000000000a'
const emptyDb = () => {
  const chain = { select: () => chain, eq: () => chain, order: () => chain, then: (r) => r({ data: [], error: null }) }
  return { from: () => chain }
}

beforeEach(() => {
  vi.clearAllMocks()
  followupOwnedSequenceIds.mockResolvedValue({ ok: true, ids: new Set() })
  createServerClient.mockReturnValue(emptyDb())
  getCurrentUser.mockResolvedValue({ id: 'u1', role: 'owner', activeLocation: { id: LOC, name: 'Studio' }, locations: [{ id: LOC, name: 'Studio' }] })
})

describe('/sequences — gate and links (OPSAUTO.1)', () => {
  it('sends a signed-out visitor to /login', async () => {
    getCurrentUser.mockResolvedValue(null)
    await expect(SequencesPage()).rejects.toThrow(/^NEXT_REDIRECT:\/login$/)
  })

  it('refuses a holder of only automations and device_control', async () => {
    hasPermission.mockImplementation((_u, k) => k === 'automations' || k === 'device_control')
    await expect(SequencesPage()).rejects.toThrow(/^NEXT_REDIRECT:\/dashboard$/)
    expect(createServerClient).not.toHaveBeenCalled()
  })

  it('links a run that needs a look to its sequence', async () => {
    hasPermission.mockImplementation((_u, k) => k === 'email')
    loadRunsNeedingAttention.mockResolvedValueOnce({ ok: true, rows: [{ sequence_id: 'seq-1', name: 'Welcome', overdue: 2, stopped: 0 }] })
    expect(renderToStaticMarkup(await SequencesPage())).toContain('href="/sequences/seq-1"')
  })
})

// SEQCOUNTERS.1 — the flow list's enrolled chip is counted from
// sequence_enrollments (an embedded count in the same read). If that read
// fails, the list is read again without the count (no chips); only if the
// plain read fails too is it a notice, never an empty list.
describe('/sequences — flows (SEQCOUNTERS.1)', () => {
  const WITH_COUNT = 'id, name, status, trigger_type, created_at, sequence_steps(id), sequence_enrollments(count)'
  const PLAIN = 'id, name, status, trigger_type, created_at, sequence_steps(id)'
  const ROW = { id: 'a0000000-0000-4000-8000-000000000001', name: 'Welcome', status: 'active', trigger_type: 'manual', created_at: 'T', sequence_steps: [{ id: 's1' }] }
  // resultFor(selectString) → { data, error }; every read is recorded.
  function flowsDb(resultFor) {
    const reads = []
    const from = (table) => {
      const read = { table, select: null, eq: [] }
      reads.push(read)
      const chain = {
        select: (c) => { read.select = c; return chain },
        eq: (...a) => { read.eq.push(a); return chain },
        order: () => chain,
        then: (r, j) => Promise.resolve(resultFor(read.select)).then(r, j),
      }
      return chain
    }
    return { db: { from }, reads }
  }
  const TIMEOUT = { code: '57014', message: 'timeout' }
  beforeEach(() => {
    seen.flows = null
    hasPermission.mockImplementation((_u, k) => k === 'email')
  })

  it('reads named columns with an embedded enrolment count at the active location, and passes enrolled_count', async () => {
    const { db, reads } = flowsDb(() => ({ data: [{ ...ROW, sequence_enrollments: [{ count: 139 }] }], error: null }))
    createServerClient.mockReturnValue(db)
    renderToStaticMarkup(await SequencesPage()) // the flow list mock captures its props on render
    expect(reads.map((r) => r.select)).toEqual([WITH_COUNT])
    expect(reads[0].eq).toEqual([['location_id', LOC]])
    expect(seen.flows.sequences[0].enrolled_count).toBe(139)
    expect(seen.flows.sequences[0]).not.toHaveProperty('sequence_enrollments')
    expect(seen.flows.loadFailed).toBe(false)
    expect(logError).not.toHaveBeenCalled()
  })

  it('a failed count read is logged and retried without the count: the list renders, with no chips', async () => {
    const { db, reads } = flowsDb((sel) => (sel === WITH_COUNT ? { data: null, error: TIMEOUT } : { data: [ROW], error: null }))
    createServerClient.mockReturnValue(db)
    renderToStaticMarkup(await SequencesPage())
    expect(reads.map((r) => r.select)).toEqual([WITH_COUNT, PLAIN])
    expect(reads[1].eq).toEqual([['location_id', LOC]])
    expect(seen.flows.loadFailed).toBe(false)
    expect(seen.flows.sequences).toEqual([{ ...ROW, enrolled_count: null }])
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith('sequences', expect.stringMatching(/enrolment count read failed/), { code: '57014', locationId: LOC })
  })

  it('when the plain read fails too, both are logged and the list is a notice with no rows', async () => {
    const { db, reads } = flowsDb(() => ({ data: null, error: TIMEOUT }))
    createServerClient.mockReturnValue(db)
    renderToStaticMarkup(await SequencesPage())
    expect(reads.map((r) => r.select)).toEqual([WITH_COUNT, PLAIN])
    expect(seen.flows.loadFailed).toBe(true)
    expect(seen.flows.sequences).toEqual([])
    expect(logError).toHaveBeenCalledTimes(2)
    expect(logError).toHaveBeenLastCalledWith('sequences', expect.stringMatching(/sequences read failed/), { code: '57014', locationId: LOC })
  })

  // PIPEBUILD.5g — a sequence a pipeline board's follow-up owns is not listed.
  const OWNED = { ...ROW, id: 'a0000000-0000-4000-8000-0000000000ff', name: 'Board follow-up' }

  it('automationsListHidesFollowupSequences: both the counted and the fallback read drop owned ids', async () => {
    followupOwnedSequenceIds.mockResolvedValue({ ok: true, ids: new Set([OWNED.id]) })
    const { db } = flowsDb(() => ({ data: [{ ...ROW, sequence_enrollments: [{ count: 1 }] }, { ...OWNED, sequence_enrollments: [{ count: 2 }] }], error: null }))
    createServerClient.mockReturnValue(db)
    renderToStaticMarkup(await SequencesPage())
    expect(followupOwnedSequenceIds).toHaveBeenCalledWith(expect.anything(), LOC)
    expect(seen.flows.sequences.map((r) => r.id)).toEqual([ROW.id])

    const fallback = flowsDb((sel) => (sel === WITH_COUNT ? { data: null, error: TIMEOUT } : { data: [ROW, OWNED], error: null }))
    createServerClient.mockReturnValue(fallback.db)
    renderToStaticMarkup(await SequencesPage())
    expect(seen.flows.sequences.map((r) => r.id)).toEqual([ROW.id])
  })

  it('a failed ownership read shows the list unfiltered and logs it', async () => {
    followupOwnedSequenceIds.mockResolvedValue({ ok: false, error: 'boom' })
    const { db } = flowsDb(() => ({ data: [{ ...ROW, sequence_enrollments: [] }, { ...OWNED, sequence_enrollments: [] }], error: null }))
    createServerClient.mockReturnValue(db)
    renderToStaticMarkup(await SequencesPage())
    expect(seen.flows.loadFailed).toBe(false)
    expect(seen.flows.sequences.map((r) => r.id)).toEqual([ROW.id, OWNED.id])
    expect(logError).toHaveBeenCalledWith('sequences', expect.stringMatching(/ownership read failed/), { err: 'boom', locationId: LOC })
  })

  it('a user with no active location reads the nil location, like the page\'s other reads', async () => {
    getCurrentUser.mockResolvedValue({ id: 'u1', role: 'owner', activeLocation: null, locations: [] })
    const { db, reads } = flowsDb(() => ({ data: [], error: null }))
    createServerClient.mockReturnValue(db)
    renderToStaticMarkup(await SequencesPage())
    expect(reads[0].eq).toEqual([['location_id', '00000000-0000-0000-0000-000000000000']])
  })
})

// C123 GATES-4 (b) — the flow list gets canClone from the clone route's rule
// at the ACTIVE studio (the list is that studio's sequences).
describe('/sequences — Clone button gate (C123 b)', () => {
  beforeEach(() => {
    seen.flows = null
    hasPermission.mockImplementation((_u, k) => k === 'whatsapp')
  })
  it('asks canCloneSequenceAt at the active studio and passes its answer', async () => {
    canCloneSequenceAt.mockReturnValue(false)
    renderToStaticMarkup(await SequencesPage())
    expect(canCloneSequenceAt).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), LOC)
    expect(seen.flows.canClone).toBe(false)
    canCloneSequenceAt.mockReturnValue(true)
    renderToStaticMarkup(await SequencesPage())
    expect(seen.flows.canClone).toBe(true)
  })
})
