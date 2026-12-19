// PUSH-HISTORY.1 — the phone reads its push history through api(), a page at
// a time, and never names a person or a studio (the route answers the
// caller's own rows).
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))

import { api } from './api'
import { listNotifications } from './notifications-api'

const ROW = {
  id: '00000000-0000-4000-9000-000000000001',
  category: 'time_off',
  title: 'Time off approved',
  body: 'Your leave request has been approved.',
  data: { type: 'time_off_decision', request_id: 'req-1' },
  created_at: '2026-12-13T09:05:00.123456+00:00',
}

beforeEach(() => {
  vi.clearAllMocks()
  api.mockResolvedValue({ success: true, data: { notifications: [], next_before: null } })
})

describe('listNotifications', () => {
  it('GETs the newest page through api(), with no person, studio or option on the call', async () => {
    api.mockResolvedValue({ success: true, data: { notifications: [ROW], next_before: null } })
    expect(await listNotifications()).toEqual({ notifications: [ROW], nextBefore: null })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/mobile/notifications')
  })

  it('hands back the cursor the server gave as nextBefore', async () => {
    api.mockResolvedValue({ success: true, data: { notifications: [ROW], next_before: ROW.created_at } })
    expect((await listNotifications()).nextBefore).toBe(ROW.created_at)
  })

  it('asks for the next page with the cursor ENCODED: its "+" must not arrive as a space', async () => {
    await listNotifications({ before: '2026-12-13T09:05:00.123456+00:00' })
    const [path] = api.mock.calls[0]
    expect(path).toBe('/api/mobile/notifications?before=2026-12-13T09%3A05%3A00.123456%2B00%3A00')
    expect(new URL(`http://x.test${path}`).searchParams.get('before')).toBe('2026-12-13T09:05:00.123456+00:00')
  })

  it('passes a page size when given one, and only a whole positive number', async () => {
    await listNotifications({ limit: 20, before: '2026-12-13T09:05:00Z' })
    expect(api.mock.calls[0][0]).toBe('/api/mobile/notifications?before=2026-12-13T09%3A05%3A00Z&limit=20')
    for (const limit of [0, -1, 2.5, '20', NaN, null]) {
      api.mockClear()
      await listNotifications({ limit })
      expect(api).toHaveBeenCalledWith('/api/mobile/notifications')
    }
  })

  it('an empty or missing cursor asks for the newest page', async () => {
    for (const before of [null, undefined, '', 42]) {
      api.mockClear()
      await listNotifications({ before })
      expect(api).toHaveBeenCalledWith('/api/mobile/notifications')
    }
  })

  it('an answer with no list is an empty page with no cursor', async () => {
    api.mockResolvedValue({ success: true, data: null })
    expect(await listNotifications()).toEqual({ notifications: [], nextBefore: null })
    api.mockResolvedValue({ success: true, data: { notifications: 'nope', next_before: 7 } })
    expect(await listNotifications()).toEqual({ notifications: [], nextBefore: null })
  })

  it('throws the server\'s words on a refusal, with the status', async () => {
    api.mockResolvedValue({ success: false, error: 'Could not load notifications', status: 500 })
    await expect(listNotifications()).rejects.toMatchObject({ message: 'Could not load notifications', status: 500 })
  })

  it('throws its own words when the answer carries none, and marks a dropped connection', async () => {
    api.mockResolvedValue({ success: false, transport: true })
    const err = await listNotifications().catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe('Could not load notifications')
    expect(err.transport).toBe(true)
    api.mockResolvedValue(undefined)
    await expect(listNotifications()).rejects.toThrow('Could not load notifications')
  })
})
