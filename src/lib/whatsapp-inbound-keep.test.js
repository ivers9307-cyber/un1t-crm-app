// MIAKEEP.1 — an inbound WhatsApp message that could not be saved is released,
// parked for replay, and managers are told when replay gives up.
// Fictional ids only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/webhook-events', () => ({
  releaseWebhookEvent: vi.fn(async () => {}),
  WEBHOOK_PROVIDERS: { WHATSAPP: 'whatsapp' },
}))
vi.mock('@/lib/webhook-dead-letter', () => ({ deadLetterWebhook: vi.fn(async () => ({ id: 'dl-1' })) }))
vi.mock('@/lib/push', () => ({ sendPushToRolesAtLocation: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import {
  keepUnsavedInbound, alertInboundGivenUp, tooLateForAgent, inboundEventId,
  WHATSAPP_INBOUND_PROVIDER, REPLAY_AGENT_MAX_AGE_MS,
} from './whatsapp-inbound-keep'
import { releaseWebhookEvent } from '@/lib/webhook-events'
import { deadLetterWebhook } from '@/lib/webhook-dead-letter'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { AGENT_HANDOFF_PUSH_CATEGORY } from '@/lib/agent/core'
import { isReplayable } from '@/lib/webhook-replay'

const db = { marker: 'db' }
const MESSAGE = { id: 'wamid.in.1', from: '353870000001', type: 'text', text: { body: 'hi' } }
const CONTACTS = [{ wa_id: '353870000001', profile: { name: 'Test Member' } }]

beforeEach(() => {
  vi.clearAllMocks()
  deadLetterWebhook.mockResolvedValue({ id: 'dl-1' })
})

describe('keepUnsavedInbound', () => {
  it('releases the claim the webhook made, then parks the whole message for replay', async () => {
    const kept = await keepUnsavedInbound(db, {
      message: MESSAGE, contacts: CONTACTS, locationId: 'loc-1', numberId: 'wn-1', reason: 'insert_failed',
    })

    expect(kept).toBe(true)
    expect(releaseWebhookEvent).toHaveBeenCalledWith({ db, provider: 'whatsapp', eventId: 'msg:wamid.in.1' })
    expect(deadLetterWebhook).toHaveBeenCalledWith(db, {
      provider: WHATSAPP_INBOUND_PROVIDER,
      eventType: 'inbound_message',
      payload: { message: MESSAGE, contacts: CONTACTS, locationId: 'loc-1', numberId: 'wn-1' },
      error: 'insert_failed',
      locationId: 'loc-1',
    })
    expect(releaseWebhookEvent.mock.invocationCallOrder[0]).toBeLessThan(deadLetterWebhook.mock.invocationCallOrder[0])
  })

  it('says so when the message could not be parked, so the webhook can ask Meta to send it again', async () => {
    deadLetterWebhook.mockResolvedValue(null)
    expect(await keepUnsavedInbound(db, { message: MESSAGE, locationId: 'loc-1', reason: 'boom' })).toBe(false)
  })

  it('a message with no id has no claim to release and is still parked', async () => {
    const kept = await keepUnsavedInbound(db, { message: { type: 'text' }, locationId: 'loc-1', reason: 'boom' })
    expect(kept).toBe(true)
    expect(releaseWebhookEvent).not.toHaveBeenCalled()
    expect(deadLetterWebhook).toHaveBeenCalledTimes(1)
  })

  it('uses the claim key the webhook uses', () => {
    expect(inboundEventId('wamid.x')).toBe('msg:wamid.x')
  })

  it('parks under a provider the replay sweep picks up on its own', () => {
    expect(isReplayable(WHATSAPP_INBOUND_PROVIDER)).toBe(true)
  })
})

describe('tooLateForAgent', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  it('a message replayed inside the limit may still be answered by Mia', () => {
    expect(tooLateForAgent(new Date(now - REPLAY_AGENT_MAX_AGE_MS + 1000), now)).toBe(false)
  })
  it('a message older than the limit goes to a person', () => {
    expect(tooLateForAgent(new Date(now - REPLAY_AGENT_MAX_AGE_MS - 1000), now)).toBe(true)
  })
  it('a message with no readable send time goes to a person', () => {
    expect(tooLateForAgent('not a date', now)).toBe(true)
  })
  it('the limit is fifteen minutes', () => {
    expect(REPLAY_AGENT_MAX_AGE_MS).toBe(15 * 60_000)
  })
})

describe('alertInboundGivenUp', () => {
  it('tells the studio managers, on the hand-off category, without naming the customer or quoting the message', async () => {
    await alertInboundGivenUp({ message: { ...MESSAGE, text: { body: 'a private sentence' } }, contacts: CONTACTS, locationId: 'loc-1' })

    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    const [locationId, roles, push] = sendPushToRolesAtLocation.mock.calls[0]
    expect(locationId).toBe('loc-1')
    expect(roles).toBe(MANAGER_ROLES)
    expect(push.category).toBe(AGENT_HANDOFF_PUSH_CATEGORY)
    const shown = `${push.title} ${push.body} ${JSON.stringify(push.data)}`
    expect(shown).not.toContain('a private sentence')
    expect(shown).not.toContain('Test Member')
    expect(shown).not.toContain('353870000001')
  })

  it('sends nothing when the payload names no studio', async () => {
    await alertInboundGivenUp({ message: MESSAGE })
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('never throws when the alert fails', async () => {
    sendPushToRolesAtLocation.mockRejectedValueOnce(new Error('push down'))
    await expect(alertInboundGivenUp({ message: MESSAGE, locationId: 'loc-1' })).resolves.toBeUndefined()
  })
})
