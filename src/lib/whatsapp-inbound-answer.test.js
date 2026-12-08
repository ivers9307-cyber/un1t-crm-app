// MIAFIRST.1 — what happens to a saved WhatsApp message: Mia's turn, the staff
// push, the greeting. The webhook runs this after it has answered Meta; the
// replay and the five-minute check run it inline. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal()), after: vi.fn() }))
vi.mock('@/lib/push', () => ({ sendPush: vi.fn(), sendPushToRolesAtLocation: vi.fn() }))
vi.mock('@/lib/schemas', () => ({ MANAGER_ROLES: ['owner', 'manager', 'head_coach'] }))
vi.mock('@/lib/agent/auto-reply', () => ({
  maybeAutoReply: vi.fn(async () => ({ handled: false })),
  markVoiceNoteForStaff: vi.fn(async () => {}),
  markLateMessageForStaff: vi.fn(async () => {}),
}))
vi.mock('@/lib/agent/welcome-greeting', () => ({ maybeSendWelcomeGreeting: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import { after } from 'next/server'
import { answerSavedInbound, answerAfterResponse } from './whatsapp-inbound-answer'
import { maybeAutoReply, markVoiceNoteForStaff, markLateMessageForStaff } from '@/lib/agent/auto-reply'
import { maybeSendWelcomeGreeting } from '@/lib/agent/welcome-greeting'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'
import { logError } from '@/lib/log'

const CONV = 'conv-1'
const LOC = 'loc-1'
const PHONE = '353870000001'

// One thread row, read by the push step.
function dbWith(conv = { assigned_to: null, location_id: LOC, wa_profile_name: 'Test Member', contacts: null }) {
  const b = {
    select: () => b,
    eq: () => b,
    single: async () => ({ data: conv, error: null }),
  }
  return { from: vi.fn(() => b) }
}

const facts = (extra = {}) => ({
  conversationId: CONV, locationId: LOC, replyTo: PHONE, contactId: 'contact-1',
  messageType: 'text', body: 'Is there a class tonight?', waMessageId: 'wamid.in.1', ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  maybeAutoReply.mockReset().mockResolvedValue({ handled: false })
  after.mockReset()
})
afterEach(() => { vi.restoreAllMocks() })

describe('answerSavedInbound', () => {
  it('hands the message to Mia with where her reply goes', async () => {
    await answerSavedInbound(dbWith(), facts())

    expect(maybeAutoReply).toHaveBeenCalledTimes(1)
    expect(maybeAutoReply.mock.calls[0][1]).toEqual({
      conversationId: CONV, locationId: LOC, senderPhone: PHONE, contactId: 'contact-1',
      messageType: 'text', body: 'Is there a class tonight?', waMessageId: 'wamid.in.1',
    })
  })

  it('pushes the studio when Mia did not engage', async () => {
    await answerSavedInbound(dbWith(), facts())

    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    const [locationId, roles, payload] = sendPushToRolesAtLocation.mock.calls[0]
    expect(locationId).toBe(LOC)
    expect(roles).toEqual(['owner', 'manager', 'head_coach'])
    expect(payload).toMatchObject({ category: 'whatsapp', data: { type: 'whatsapp_inbound', conversation_id: CONV } })
  })

  it('pushes the person the thread is assigned to, not the studio', async () => {
    await answerSavedInbound(dbWith({ assigned_to: 'user-1', location_id: LOC, wa_profile_name: null, contacts: null }), facts())

    expect(sendPush).toHaveBeenCalledWith(['user-1'], expect.any(Object), { locationId: LOC })
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it.each(['reply', 'handoff', 'soft_handoff'])('sends no generic push when Mia engaged (%s)', async (action) => {
    maybeAutoReply.mockResolvedValue({ handled: true, action })
    await answerSavedInbound(dbWith(), facts())

    expect(sendPush).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('a message whose row was not written is not given to Mia, and staff are still pushed', async () => {
    await answerSavedInbound(dbWith(), facts({ stored: false }))

    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the studio question is waiting', { awaitingStudio: true }],
    ['a Flow was submitted', { flowSubmitted: true }],
  ])('Mia does not run while %s', async (_label, extra) => {
    await answerSavedInbound(dbWith(), facts(extra))
    expect(maybeAutoReply).not.toHaveBeenCalled()
  })

  it('a Flow the customer was already acknowledged for sends no push', async () => {
    await answerSavedInbound(dbWith(), facts({ flowSubmitted: true, flowReplied: true }))
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('a late message goes to a person: Mia is not run, and the hand-off alert is the only alert', async () => {
    await answerSavedInbound(dbWith(), facts({ late: true }))

    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(markLateMessageForStaff).toHaveBeenCalledWith(expect.anything(), { conversationId: CONV, locationId: LOC })
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('an opened chat is greeted, never given to Mia', async () => {
    await answerSavedInbound(dbWith(), facts({ messageType: 'request_welcome', body: null }))

    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(maybeSendWelcomeGreeting).toHaveBeenCalledWith(expect.anything(), {
      conversationId: CONV, locationId: LOC, senderPhone: PHONE, contactId: 'contact-1',
    })
  })

  it('passes a voice note to Mia as a transcript, and queues it for staff when it lost its turn', async () => {
    maybeAutoReply.mockResolvedValue({ handled: false, reason: 'in_flight' })
    await answerSavedInbound(dbWith(), facts({ messageType: 'audio', body: null, voiceNote: { status: 'ok', transcript: 'can I book tomorrow' } }))

    expect(maybeAutoReply.mock.calls[0][1].voiceTranscript).toEqual({ status: 'ok', text: 'can I book tomorrow' })
    expect(markVoiceNoteForStaff).toHaveBeenCalledWith(expect.anything(), { conversationId: CONV, locationId: LOC })
  })

  it('never throws: a turn that throws still ends in the staff push', async () => {
    maybeAutoReply.mockRejectedValue(new Error('boom'))
    await expect(answerSavedInbound(dbWith(), facts())).resolves.toBeUndefined()
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
  })

  it('never throws: a push that throws is swallowed', async () => {
    sendPushToRolesAtLocation.mockRejectedValueOnce(new Error('push down'))
    await expect(answerSavedInbound(dbWith(), facts())).resolves.toBeUndefined()
  })
})

describe('answerAfterResponse', () => {
  it('hands the answers to after() and runs none of them itself', () => {
    const one = vi.fn(async () => {})
    const out = answerAfterResponse([one])

    expect(out).toBeUndefined()
    expect(after).toHaveBeenCalledTimes(1)
    expect(one).not.toHaveBeenCalled()
  })

  it('the deferred work runs the answers one at a time, in order', async () => {
    const order = []
    const slow = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); order.push('first') })
    const fast = vi.fn(async () => { order.push('second') })
    answerAfterResponse([slow, fast])
    await after.mock.calls[0][0]()

    expect(order).toEqual(['first', 'second'])
  })

  it('one answer that throws does not stop the next, and is logged', async () => {
    const bad = vi.fn(async () => { throw new Error('boom') })
    const good = vi.fn(async () => {})
    answerAfterResponse([bad, good])
    await after.mock.calls[0][0]()

    expect(good).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('outside a request scope the answers run before the caller goes on', async () => {
    after.mockImplementation(() => { throw new Error('`after` was called outside a request scope') })
    const one = vi.fn(async () => {})
    await answerAfterResponse([one])

    expect(one).toHaveBeenCalledTimes(1)
  })

  it('nothing to answer defers nothing', () => {
    expect(answerAfterResponse([])).toBeUndefined()
    expect(answerAfterResponse(null)).toBeUndefined()
    expect(answerAfterResponse([null, 'x'])).toBeUndefined()
    expect(after).not.toHaveBeenCalled()
  })
})
