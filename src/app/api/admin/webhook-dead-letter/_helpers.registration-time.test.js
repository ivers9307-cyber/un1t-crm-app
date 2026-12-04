// A dead-lettered email with no studio is shown to an owner only when the
// address it was sent to belonged to their studio WHEN THE MAIL ARRIVED. An
// account added afterwards does not make earlier mail theirs to open, resolve
// or replay; a master still reaches every row.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))

import { resolveDeadLetterLocation, canReplayDeadLetter } from './_helpers.js'
import { bestEffortInboundLocation } from '@/app/api/webhooks/postmark-inbound/[token]/route'

const L_TWO = 'b0000000-0000-0000-0000-000000000002'
const L_OTHER = 'a0000000-0000-0000-0000-000000000001'
const ADDRESS = 'billing@studio.example.test'

const REGISTERED = '2026-11-10T09:00:00.000Z'
const BEFORE = '2026-11-01T09:00:00.000Z'
const AFTER = '2026-11-20T09:00:00.000Z'

const OWNER_TWO = { id: 'p-owner', profileRole: 'owner', isMaster: false, rolesByLocation: { [L_TWO]: 'owner' } }
const MASTER = { id: 'p-master', profileRole: 'master', isMaster: true, rolesByLocation: {} }

const PAYLOAD = { ToFull: [{ Email: ADDRESS, Name: '' }], OriginalRecipient: ADDRESS, Subject: 'dummy', TextBody: 'dummy' }
const row = (over = {}) => ({
  id: 7, provider: 'postmark_inbound', status: 'pending', location_id: null,
  received_at: BEFORE, payload: PAYLOAD, ...over,
})

let db
beforeEach(() => {
  vi.clearAllMocks()
  db = createFakeDb({ tables: { email_mailboxes: [{
    id: 'c0000000-0000-0000-0000-0000000000b1', location_id: L_TWO, address: ADDRESS, label: 'Billing',
    is_default: false, active: true, created_at: REGISTERED, updated_at: REGISTERED,
  }] } })
})

describe('resolveDeadLetterLocation: an inbound row with no studio', () => {
  it('has no studio for an owner when it arrived before the account was added', async () => {
    const locationId = await resolveDeadLetterLocation(db, row({ received_at: BEFORE }))
    expect(locationId).toBeNull()
    expect(canReplayDeadLetter(OWNER_TWO, locationId)).toBe(false)
    expect(canReplayDeadLetter(MASTER, locationId)).toBe(true)
  })

  it('follows the account when it arrived after the account was added', async () => {
    const locationId = await resolveDeadLetterLocation(db, row({ received_at: AFTER }))
    expect(locationId).toBe(L_TWO)
    expect(canReplayDeadLetter(OWNER_TWO, locationId)).toBe(true)
  })

  it('has no studio when the arrival time is missing (never a guess)', async () => {
    expect(await resolveDeadLetterLocation(db, row({ received_at: undefined }))).toBeNull()
  })

  it('a stamped row keeps its stamp', async () => {
    expect(await resolveDeadLetterLocation(db, row({ location_id: L_OTHER }))).toBe(L_OTHER)
  })
})

describe('bestEffortInboundLocation', () => {
  it('at capture (no arrival time given) resolves against the accounts as they stand', async () => {
    expect(await bestEffortInboundLocation(db, PAYLOAD)).toBe(L_TWO)
  })

  it('given an arrival time, counts only accounts that existed by then', async () => {
    expect(await bestEffortInboundLocation(db, PAYLOAD, { receivedAt: BEFORE })).toBeNull()
    expect(await bestEffortInboundLocation(db, PAYLOAD, { receivedAt: AFTER })).toBe(L_TWO)
  })
})
