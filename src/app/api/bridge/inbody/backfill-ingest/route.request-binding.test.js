// A backfill is for the member staff asked for. The person comes from the
// server's own PENDING request (its phone and its contact), never from a phone
// the bridge sends: a usertoken for a different number is refused, a request
// that is no longer pending is refused, and a scan is linked to the request's
// contact or to nobody.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/bridge-auth', () => ({ verifyBridgeToken: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))

import { POST } from './route.js'
import { createServerClient } from '@/lib/supabase'
import { verifyBridgeToken } from '@/lib/bridge-auth'

const ORG = '0e000000-0000-0000-0000-000000000001'
const LOC_A = 'a0000000-0000-0000-0000-00000000000a'
const LOC_B = 'b0000000-0000-0000-0000-00000000000b'
const X = 'c0000000-0000-0000-0000-0000000000a1'
const Y = 'c0000000-0000-0000-0000-0000000000b1'
const REQ = 'd0000000-0000-0000-0000-000000000001'

const X_PHONE = '+353871111111'
const X_LOCAL = '0871111111'
const Y_PHONE = '+353872222222'

const RAW = { Weight: 150, PercentBodyFat: 20, SkeletalMuscleMass: 40, BMI: 30 }
const SCAN = { datetimes: '20261201120000', raw: RAW }

const request = (over = {}) => ({
  id: REQ, location_id: LOC_A, contact_id: X, phone: X_PHONE, status: 'pending',
  requested_at: '2026-12-01T11:00:00.000Z', ...over,
})

function useDb({ req = request(), contacts } = {}) {
  const db = createFakeDb({ tables: {
    locations: [{ id: LOC_A, organization_id: ORG }, { id: LOC_B, organization_id: ORG }],
    contacts: contacts || [
      { id: X, organization_id: ORG, location_id: LOC_A, phone: X_PHONE, wa_phone: null, weight_kg: 70 },
      { id: Y, organization_id: ORG, location_id: LOC_B, phone: Y_PHONE, wa_phone: null, weight_kg: 60 },
    ],
    inbody_backfill_requests: [req],
    inbody_scans: [],
  } })
  createServerClient.mockReturnValue(db)
  return db
}
const post = (body) => POST({ headers: { get: () => 'Bearer bbr_dummy' }, json: async () => body })
const contact = (db, id) => db.tables.contacts.find((c) => c.id === id)
const theRequest = (db) => db.tables.inbody_backfill_requests[0]

beforeEach(() => {
  vi.clearAllMocks()
  verifyBridgeToken.mockResolvedValue({ bridgeId: 'br-a', locationId: LOC_A })
})

describe('POST /api/bridge/inbody/backfill-ingest: the request decides whose scans these are', () => {
  it('refuses a request that is already done, whatever phone the bridge sends', async () => {
    const db = useDb({ req: request({ status: 'done', scans_found: 2, scans_ingested: 2 }) })
    const res = await post({ request_id: REQ, usertoken: Y_PHONE, scans: [SCAN] })
    expect(res.status).toBe(409)
    expect((await res.json()).ok).toBe(false)
    expect(db.tables.inbody_scans).toHaveLength(0)
    expect(contact(db, Y).weight_kg).toBe(60)
    expect(theRequest(db)).toMatchObject({ status: 'done', scans_found: 2, scans_ingested: 2 })
  })

  it('refuses a done request sent again with the right phone too, and an errored one', async () => {
    const db = useDb({ req: request({ status: 'done' }) })
    expect((await post({ request_id: REQ, usertoken: X_LOCAL, scans: [SCAN] })).status).toBe(409)
    expect(db.tables.inbody_scans).toHaveLength(0)

    const db2 = useDb({ req: request({ status: 'error', error: 'dummy' }) })
    expect((await post({ request_id: REQ, scans: [SCAN] })).status).toBe(409)
    expect(db2.tables.inbody_scans).toHaveLength(0)
    expect(theRequest(db2).status).toBe('error')
  })

  it('does not let a bridge mark a finished request as failed', async () => {
    const db = useDb({ req: request({ status: 'done', scans_found: 2, scans_ingested: 2 }) })
    const res = await post({ request_id: REQ, error: 'dummy failure' })
    expect(res.status).toBe(409)
    expect(theRequest(db)).toMatchObject({ status: 'done', scans_found: 2 })
  })

  it('refuses a usertoken for a different number than the request\'s, and leaves the request pending', async () => {
    const db = useDb()
    const res = await post({ request_id: REQ, usertoken: Y_PHONE, scans: [SCAN] })
    expect(res.status).toBe(400)
    expect(db.tables.inbody_scans).toHaveLength(0)
    expect(contact(db, Y).weight_kg).toBe(60)
    expect(contact(db, X).weight_kg).toBe(70)
    expect(theRequest(db).status).toBe('pending')
  })

  it('never links a scan to a contact other than the request\'s, even when the phone now matches someone else', async () => {
    // The request was made for X; the number on it is now only on Y.
    const db = useDb({ req: request({ phone: Y_PHONE }) })
    const res = await post({ request_id: REQ, scans: [SCAN] })
    expect((await res.json()).ok).toBe(true)
    expect(db.tables.inbody_scans.filter((s) => s.contact_id === Y)).toHaveLength(0)
    expect(contact(db, Y).weight_kg).toBe(60)
  })

  it('still ingests for the request\'s own member: the Pi\'s local-format usertoken', async () => {
    const db = useDb()
    const res = await post({ request_id: REQ, usertoken: X_LOCAL, scans: [SCAN] })
    expect(await res.json()).toMatchObject({ ok: true, found: 1, ingested: 1 })
    expect(db.tables.inbody_scans).toHaveLength(1)
    expect(db.tables.inbody_scans[0]).toMatchObject({ contact_id: X, location_id: LOC_A, matched_phone: X_LOCAL })
    expect(contact(db, X).weight_kg).toBe(150)
    expect(theRequest(db)).toMatchObject({ status: 'done', scans_found: 1, scans_ingested: 1 })
  })

  it('still ingests when the Pi sends no usertoken (the request\'s phone is used)', async () => {
    const db = useDb()
    const res = await post({ request_id: REQ, scans: [SCAN] })
    expect(await res.json()).toMatchObject({ ok: true, found: 1, ingested: 1 })
    expect(db.tables.inbody_scans[0]).toMatchObject({ contact_id: X, matched_phone: X_PHONE })
    expect(contact(db, X).weight_kg).toBe(150)
  })

  it('still records a failure the Pi reports for a pending request', async () => {
    const db = useDb()
    const res = await post({ request_id: REQ, error: 'dummy failure' })
    expect(await res.json()).toMatchObject({ ok: true, found: 0, ingested: 0 })
    expect(theRequest(db)).toMatchObject({ status: 'error', error: 'dummy failure' })
  })
})
