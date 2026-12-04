// An inbound Instagram event names its studio only by the account id. When two
// active connections hold that id the event is filed at NEITHER studio: it is
// kept in webhook_dead_letter (no studio stamped, so only a master reads it)
// and the webhook still answers 200. If it cannot be kept, the handler throws
// so the webhook releases its claim and Meta sends the event again.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

vi.mock('./auto-reply', () => ({ runChannelAgent: vi.fn(async () => ({ handled: true, action: 'reply' })) }))
vi.mock('@/lib/push', () => ({ sendPush: vi.fn(), sendPushToRolesAtLocation: vi.fn() }))
vi.mock('@/lib/connection-health', () => ({
  stampConnectionOk: vi.fn(), stampConnectionError: vi.fn(), isMetaAuthError: vi.fn(() => false),
}))
vi.mock('@/lib/instagram-media-server', () => ({ ensureInstagramMediaRehosted: vi.fn() }))
vi.mock('@/lib/instagram-contact-link-server', () => ({ resolveContactForInstagramThread: vi.fn(async () => null) }))

import { handleInstagramInbound } from './instagram'
import { runChannelAgent } from './auto-reply'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'

const L_OWNER = 'a0000000-0000-0000-0000-000000000001'
const L_CLAIMER = 'b0000000-0000-0000-0000-000000000002'
const EVENT = { accountId: 'IGACCT1', customerId: 'IGSID9', messageId: 'm1', text: 'hi', type: 'text', isEcho: false }

const conn = (id, locationId, over = {}) => ({
  id, location_id: locationId, platform: 'instagram', external_account_id: 'IGACCT1',
  is_active: true, agent_enabled: true, ...over,
})
const OWNER_ROW = conn('c0000000-0000-0000-0000-0000000000a1', L_OWNER)
const CLAIMER_ROW = conn('c0000000-0000-0000-0000-0000000000b1', L_CLAIMER)

let errSpy
beforeEach(() => {
  vi.clearAllMocks()
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => '', json: async () => ({}) }))
})
afterEach(() => {
  errSpy.mockRestore()
  vi.unstubAllGlobals()
})

describe('handleInstagramInbound: an account id two active connections hold', () => {
  // Either row order: the database promises none.
  for (const [label, rows] of [['owner row first', [OWNER_ROW, CLAIMER_ROW]], ['claimer row first', [CLAIMER_ROW, OWNER_ROW]]]) {
    it(`files the message at neither studio and keeps it for a person (${label})`, async () => {
      const db = createFakeDb({ tables: { channel_connections: rows } })
      const out = await handleInstagramInbound(db, EVENT)

      expect(out).toEqual({ handled: false, reason: 'ambiguous_account' })
      expect(db.tables.instagram_conversations || []).toHaveLength(0)
      expect(db.tables.instagram_messages || []).toHaveLength(0)
      expect(runChannelAgent).not.toHaveBeenCalled()
      expect(sendPush).not.toHaveBeenCalled()
      expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()

      const parked = db.tables.webhook_dead_letter || []
      expect(parked).toHaveLength(1)
      expect(parked[0]).toMatchObject({ provider: 'instagram', event_type: 'ambiguous_account', location_id: null })
      expect(parked[0].payload).toMatchObject({ accountId: 'IGACCT1', customerId: 'IGSID9', messageId: 'm1', text: 'hi' })
    })
  }

  it('throws when the event could not be kept, so the webhook asks Meta to send it again', async () => {
    const db = createFakeDb({
      tables: { channel_connections: [OWNER_ROW, CLAIMER_ROW] },
      errors: { webhook_dead_letter: { insert: { message: 'boom' } } },
    })
    await expect(handleInstagramInbound(db, EVENT)).rejects.toThrow(/could not be kept/)
    expect(db.tables.instagram_conversations || []).toHaveLength(0)
  })

  it('one active holder is routed as before', async () => {
    const db = createFakeDb({ tables: { channel_connections: [OWNER_ROW, { ...CLAIMER_ROW, is_active: false }] } })
    const out = await handleInstagramInbound(db, EVENT)
    expect(out.handled).toBe(true)
    expect(db.tables.instagram_conversations.map((c) => c.location_id)).toEqual([L_OWNER])
    expect(db.tables.instagram_messages.map((m) => m.location_id)).toEqual([L_OWNER])
    expect(db.tables.webhook_dead_letter || []).toHaveLength(0)
  })
})
