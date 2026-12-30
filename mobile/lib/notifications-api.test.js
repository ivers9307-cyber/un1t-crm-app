// NOTIFCENTRE.1 — the phone reaches the list and the send only through api().
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))

import { api } from './api'
import { listNotifications, listSent, markRead, pathForItem, sendMessage, unreadCount, unreadLabel } from './notifications-api'

const ID = '00000000-0000-4000-8000-000000000301'
beforeEach(() => { vi.clearAllMocks(); api.mockResolvedValue({ success: true, data: { items: [] } }) })

describe('calls', () => {
  it('builds the paths, leaving out what was not given', async () => {
    await listNotifications()
    await listNotifications('2026-12-30T10:00:00+00:00')
    await listSent(ID)
    expect(api.mock.calls.map((c) => c[0])).toEqual(['/api/me/notifications', '/api/me/notifications?before=2026-12-30T10%3A00%3A00%2B00%3A00', `/api/staff-messages?location_id=${ID}`])
  })
  it('a refusal is thrown in the server’s words; a lost answer says it is safe to press again', async () => {
    api.mockResolvedValue({ success: false, error: 'Validation failed', issues: [{ message: 'Choose who gets it.' }] })
    await expect(sendMessage({})).rejects.toThrow('Choose who gets it.')
    api.mockResolvedValue(null)
    await expect(sendMessage({})).rejects.toThrow('will not be sent twice')
  })
  it('a count that could not be read is null, never 0; marking as read never throws', async () => {
    api.mockResolvedValue({ success: false })
    expect(await unreadCount()).toBeNull()
    api.mockRejectedValue(new Error('offline'))
    expect(await markRead({ id: ID })).toBe(false)
  })
})

it('unreadLabel', () => expect([0, 3, 250].map(unreadLabel)).toEqual([null, '3', '99+']))

it('a row opens what the push would open; a manager’s message is all there already', () => {
  expect(pathForItem({ type: 'whatsapp_inbound', data: { conversation_id: ID } })).toBe(`/whatsapp/${ID}`)
  expect(pathForItem({ type: 'team_message', data: {} })).toBeNull()
  expect(pathForItem({ type: 'agent_request_expired', data: {} })).toBeNull()
  expect(pathForItem({ type: null, data: {} })).toBeNull()
})
