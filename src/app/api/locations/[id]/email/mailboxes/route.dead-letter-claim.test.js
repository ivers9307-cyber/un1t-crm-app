// Adding an email account at a studio must not pull in mail that was
// dead-lettered before the account existed. Run against the real re-stamp and
// a fake database: POST adds the account, and the earlier row keeps no studio.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({ logged: true })) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/mail/mailbox-reachability', () => ({ assessMailboxReachability: vi.fn(async () => ({})) }))

import { POST } from './route.js'
import { PATCH } from './[mailboxId]/route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const L_TWO = 'b0000000-0000-0000-0000-000000000002'
const MB_TWO = 'c0000000-0000-0000-0000-0000000000b1'
const ADDRESS = 'billing@studio.example.test'

const OWNER_TWO = {
  id: 'd0000000-0000-0000-0000-000000000009', email: 'owner.two@example.test', full_name: 'Owner Two',
  role: 'owner', profileRole: 'owner', isMaster: false,
  locations: [{ id: L_TWO }], rolesByLocation: { [L_TWO]: 'owner' },
}

const DAY = 24 * 60 * 60 * 1000
const ago = (days) => new Date(Date.now() - days * DAY).toISOString()

const orphan = (id, receivedAt) => ({
  id, provider: 'postmark_inbound', event_type: 'no_matching_mailbox', status: 'pending',
  location_id: null, attempts: 0, received_at: receivedAt,
  payload: { ToFull: [{ Email: ADDRESS, Name: '' }], OriginalRecipient: ADDRESS, Subject: 'dummy', TextBody: 'dummy' },
})

const postReq = (body) => new Request(`http://localhost/api/locations/${L_TWO}/email/mailboxes`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const patchReq = (body) => new Request(`http://localhost/api/locations/${L_TWO}/email/mailboxes/${MB_TWO}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

function useDb(tables) {
  const db = createFakeDb({ tables })
  createServerClient.mockReturnValue(db)
  return db
}
const stampOf = (db, id) => db.tables.webhook_dead_letter.find((r) => r.id === id).location_id

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(OWNER_TWO)
})

describe('POST /api/locations/[id]/email/mailboxes: mail that arrived before the account', () => {
  it('adds the account and leaves the earlier dead-lettered mail with no studio', async () => {
    const db = useDb({ email_mailboxes: [], webhook_dead_letter: [orphan(1, ago(3))] })
    const res = await POST(postReq({ address: ADDRESS, label: 'Billing' }), { params: { id: L_TWO } })
    expect(res.status).toBe(201)
    expect(db.tables.email_mailboxes.map((m) => [m.location_id, m.address])).toEqual([[L_TWO, ADDRESS]])
    expect(stampOf(db, 1)).toBeNull()
  })
})

describe('PATCH /api/locations/[id]/email/mailboxes/[mailboxId]: switching an account back on', () => {
  it('still brings in mail that arrived while the studio held the address, and nothing older', async () => {
    const db = useDb({
      email_mailboxes: [{
        id: MB_TWO, location_id: L_TWO, address: ADDRESS, label: 'Billing',
        is_default: false, active: false, created_at: ago(10), updated_at: ago(5),
      }],
      webhook_dead_letter: [orphan(1, ago(20)), orphan(2, ago(2))],
    })
    const res = await PATCH(patchReq({ active: true }), { params: { id: L_TWO, mailboxId: MB_TWO } })
    expect(res.status).toBe(200)
    expect(stampOf(db, 1)).toBeNull()
    expect(stampOf(db, 2)).toBe(L_TWO)
  })
})
