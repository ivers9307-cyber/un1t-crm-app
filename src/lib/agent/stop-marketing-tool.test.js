// MIASTOP.1: stop_marketing_messages, the customer agent's one consent tool.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/whatsapp-consent', () => ({ applyWhatsappStopRequest: vi.fn(async () => ({ applied: true, scope: 'studio' })) }))
vi.mock('./approval-notify', () => ({ notifyAgentApprovalRequest: vi.fn(async () => {}) }))

import { applyWhatsappStopRequest } from '@/lib/whatsapp-consent'
import { ACCOUNT_TOOLS, ACCOUNT_TOOL_NAMES, executeAccountTool, STOP_MARKETING_TOOL } from './account-tools'
import { ACTION_TOOLS, UNSTAMPED_TOOLS } from './action-status'

// A database that fails the test if the tool touches it: every consent write
// belongs to the one lib function.
const untouchedDb = { from() { throw new Error('the tool must not query the database itself') } }

const ctx = (extra = {}) => ({
  db: untouchedDb,
  conversationId: 'conv-1',
  conversationsTable: 'whatsapp_conversations',
  contactId: 'contact-thread',
  verifiedContactId: null,
  locationId: 'loc-1',
  channel: 'whatsapp',
  senderPhone: '353871234567',
  ...extra,
})

beforeEach(() => { vi.clearAllMocks() })

describe('stop_marketing_messages · the tool as the model sees it', () => {
  const tool = ACCOUNT_TOOLS.find((t) => t.name === STOP_MARKETING_TOOL)

  it('is one of the account tools and takes no input', () => {
    expect(STOP_MARKETING_TOOL).toBe('stop_marketing_messages')
    expect(ACCOUNT_TOOL_NAMES.has(STOP_MARKETING_TOOL)).toBe(true)
    expect(tool.input_schema).toEqual({ type: 'object', properties: {} })
  })

  it('says what it stops, what it does not, and how to get messages back', () => {
    expect(tool.description).toMatch(/marketing messages on WhatsApp/)
    expect(tool.description).toMatch(/does not cancel a class, a booking or a membership/)
    expect(tool.description).toMatch(/confirmations, reminders/)
    expect(tool.description).toMatch(/not clear what they mean: ask first/)
    expect(tool.description).toMatch(/START/)
    expect(tool.description).toMatch(/never say they are unsubscribed/)
  })

  it('has no long dash: the model reads it', () => {
    expect(tool.description).not.toMatch(/[–—]/)
  })

  it('carries its own result words, so it is not stamped as a booking action', () => {
    expect(UNSTAMPED_TOOLS.has(STOP_MARKETING_TOOL)).toBe(true)
    expect(Object.keys(ACTION_TOOLS)).not.toContain(STOP_MARKETING_TOOL)
  })
})

describe('stop_marketing_messages · what it does', () => {
  it('applies the opt-out for the thread\'s contact at the thread\'s studio, with the sender\'s number', async () => {
    const c = ctx()
    const res = await executeAccountTool(STOP_MARKETING_TOOL, {}, c)
    expect(applyWhatsappStopRequest).toHaveBeenCalledTimes(1)
    expect(applyWhatsappStopRequest).toHaveBeenCalledWith({ db: c.db, contactId: 'contact-thread', locationId: 'loc-1', waPhone: '353871234567' })
    expect(res.stopped).toBe(true)
    expect(res.message).toMatch(/START/)
    expect(res.message).not.toMatch(/[–—]/)
  })

  it('needs no verification, and acts for the number that is writing, never the verified account', async () => {
    await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx({ verifiedContactId: 'contact-verified' }))
    expect(applyWhatsappStopRequest.mock.calls[0][0].contactId).toBe('contact-thread')
  })

  it('passes no number when the sender hides theirs', async () => {
    await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx({ senderPhone: null }))
    expect(applyWhatsappStopRequest.mock.calls[0][0].waPhone).toBeNull()
  })

  it('ignores anything the model passes: there is nothing to choose', async () => {
    await executeAccountTool(STOP_MARKETING_TOOL, { contact_id: 'someone-else', location_id: 'loc-2', opt_in: true }, ctx())
    expect(applyWhatsappStopRequest).toHaveBeenCalledWith({ db: untouchedDb, contactId: 'contact-thread', locationId: 'loc-1', waPhone: '353871234567' })
  })

  it('is WhatsApp only: on Instagram nothing is written and she is told to hand off', async () => {
    const res = await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx({ channel: 'instagram', conversationsTable: 'instagram_conversations' }))
    expect(applyWhatsappStopRequest).not.toHaveBeenCalled()
    expect(res).toMatchObject({ stopped: false, reason: 'whatsapp_only' })
    expect(res.message).toMatch(/hand off/i)
  })

  it('a thread with no contact is handed to the team: there is no record to change', async () => {
    const res = await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx({ contactId: null }))
    expect(applyWhatsappStopRequest).not.toHaveBeenCalled()
    expect(res).toMatchObject({ stopped: false, reason: 'no_contact' })
    expect(res.message).toMatch(/hand off/i)
  })

  it('a change that did not land is never reported as done', async () => {
    applyWhatsappStopRequest.mockResolvedValueOnce({ applied: false, reason: 'no_suppression_signal_landed', failures: ['contact_location_preferences.whatsapp_marketing: boom'] })
    const res = await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx())
    expect(res).toMatchObject({ stopped: false, reason: 'not_saved' })
    expect(res.message).toMatch(/Never say they are unsubscribed/)
    expect(res.message).toMatch(/hand off/i)
    // The database's own words stay in the log, not in front of the model.
    expect(JSON.stringify(res)).not.toMatch(/boom|contact_location_preferences/)
  })

  it('a partial save is still a stop: one gate keeps them out of the audience', async () => {
    applyWhatsappStopRequest.mockResolvedValueOnce({ applied: true, scope: 'studio', partial: true, failures: ['consent_log (audit only): down'] })
    const res = await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx())
    expect(res.stopped).toBe(true)
    expect(JSON.stringify(res)).not.toMatch(/consent_log/)
  })

  it('a throw is a change that did not land', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    applyWhatsappStopRequest.mockRejectedValueOnce(new Error('module exploded'))
    const res = await executeAccountTool(STOP_MARKETING_TOOL, {}, ctx())
    expect(res).toMatchObject({ stopped: false, reason: 'not_saved' })
    expect(JSON.stringify(res)).not.toMatch(/exploded/)
    spy.mockRestore()
  })
})
