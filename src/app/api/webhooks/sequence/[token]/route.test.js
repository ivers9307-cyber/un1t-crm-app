// The inbound sequence webhook's address belongs to the webhook trigger. A
// sequence moved to any other trigger stops answering at its old address, the
// stored token is cleared on that change, and coming back to the webhook
// trigger mints a new one. Runs the real receiver and the real settings PUT on
// the fake database.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(),
  assertLocationAccessOr404: (user, locationId) => {
    const allowed = (user?.locations || []).some((l) => l.id === locationId)
    return allowed ? null : new Response(JSON.stringify({ success: false, error: 'Not found' }), { status: 404 })
  },
}))
vi.mock('@/lib/followup-owned-sequences', async (importOriginal) => ({ ...(await importOriginal()), refuseIfFollowupOwned: async () => null }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/sequences/enrol', () => ({ enrolContacts: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { enrolContacts } = await import('@/lib/sequences/enrol')
const { POST } = await import('./route.js')
const { PUT } = await import('../../../sequences/[id]/route.js')

const SEQ_ID = 'a0000000-0000-4000-8000-000000000001'
const LOC_ID = 'c0000000-0000-4000-8000-000000000003'
const CONTACT_ID = 'd0000000-0000-4000-8000-000000000004'
const OLD_TOKEN = '0123456789abcdef0123456789abcdef'
const MANAGER = { id: 'b0000000-0000-4000-8000-000000000002', role: 'owner', locations: [{ id: LOC_ID, role: 'owner' }] }

function seed(sequence) {
  const db = createFakeDb({
    rpc: { rate_limit_hit: () => 1 },
    tables: {
      email_sequences: [{
        id: SEQ_ID, location_id: LOC_ID, name: 'Hook', status: 'active',
        trigger_type: 'webhook', trigger_config: {}, webhook_token: OLD_TOKEN, webhook_secret: null,
        ...sequence,
      }],
      contacts: [{ id: CONTACT_ID, location_id: LOC_ID, name: 'Casey Example', email: 'casey@example.test' }],
    },
  })
  createServerClient.mockReturnValue(db)
  return db
}

const hook = (token, body = { contact_email: 'casey@example.test' }) => POST(
  new Request(`http://localhost/api/webhooks/sequence/${token}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }),
  { params: Promise.resolve({ token }) },
)
const save = (body) => PUT(
  new Request(`http://localhost/api/sequences/${SEQ_ID}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }),
  { params: Promise.resolve({ id: SEQ_ID }) },
)
const stored = (db) => db.tables.email_sequences[0]

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(MANAGER)
  enrolContacts.mockResolvedValue({ enrolled: 1, skipped: 0 })
})

describe('sequence webhook address', () => {
  it('enrols through the address of an active webhook-triggered sequence', async () => {
    seed()
    const res = await hook(OLD_TOKEN)
    expect(res.status).toBe(200)
    expect(enrolContacts).toHaveBeenCalledWith(expect.objectContaining({
      sequenceId: SEQ_ID, contactIds: [CONTACT_ID], sourceType: 'webhook',
    }))
  })

  it('keeps the address across a save that leaves the trigger alone', async () => {
    const db = seed()
    const res = await save({ name: 'Hook, renamed' })
    expect(res.status).toBe(200)
    expect((await res.json()).sequence.webhook_token).toBe(OLD_TOKEN)
    expect(stored(db).webhook_token).toBe(OLD_TOKEN)
  })

  it('clears the address when the sequence moves to another trigger, and the old one enrols nobody', async () => {
    const db = seed()
    const res = await save({ trigger_type: 'tag_added', trigger_config: { tag: 'vip' } })
    expect(res.status).toBe(200)
    expect((await res.json()).sequence.webhook_token).toBeNull()
    expect(stored(db).trigger_type).toBe('tag_added')
    expect(stored(db).webhook_token).toBeNull()

    const old = await hook(OLD_TOKEN)
    expect(old.status).toBe(404)
    expect(enrolContacts).not.toHaveBeenCalled()
  })

  it('refuses an address still stored on a sequence that is not webhook-triggered', async () => {
    seed({ trigger_type: 'tag_added', trigger_config: { tag: 'vip' } })
    const known = await hook(OLD_TOKEN)
    const unknown = await hook(OLD_TOKEN, { contact_email: 'nobody@example.test' })

    expect(known.status).toBe(404)
    expect(unknown.status).toBe(404)
    // The same answer whether or not the address names a contact of the studio.
    expect(await known.json()).toEqual(await unknown.json())
    expect(enrolContacts).not.toHaveBeenCalled()
  })

  it('mints a new address when a sequence comes back to the webhook trigger', async () => {
    const db = seed({ trigger_type: 'tag_added', trigger_config: { tag: 'vip' } })
    const res = await save({ trigger_type: 'webhook', trigger_config: {} })
    expect(res.status).toBe(200)
    const fresh = (await res.json()).sequence.webhook_token
    expect(fresh).toMatch(/^[0-9a-f]{32}$/)
    expect(fresh).not.toBe(OLD_TOKEN)
    expect(stored(db).webhook_token).toBe(fresh)

    expect((await hook(OLD_TOKEN)).status).toBe(404)
    expect(enrolContacts).not.toHaveBeenCalled()
    expect((await hook(fresh)).status).toBe(200)
  })
})
