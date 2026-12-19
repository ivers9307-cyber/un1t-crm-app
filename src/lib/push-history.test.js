// PUSH-HISTORY.1 — the rows one sent push adds to a person's history, and the
// write that never reaches the sender. sendPush's own use of it is proved in
// push.test.js and push-read-errors.test.js.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./log.js', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { logError } from './log.js'
import {
  PUSH_HISTORY_TABLE, PUSH_HISTORY_DAYS, pushHistoryCutoff, pushHistoryRows, recordPushHistory,
} from './push-history.js'

const LOC = '0a000000-0000-4000-8000-000000000001'
const PAYLOAD = {
  title: 'New lead',
  body: 'A new enquiry came in.',
  category: 'lead',
  data: { type: 'lead_assigned', contact_id: 'c-1' },
  sound: 'default',
  badge: 3,
}

beforeEach(() => { vi.clearAllMocks() })

describe('pushHistoryCutoff', () => {
  it('is PUSH_HISTORY_DAYS (30) before now, as an ISO instant', () => {
    expect(PUSH_HISTORY_DAYS).toBe(30)
    const now = Date.parse('2026-12-13T12:00:00.000Z')
    expect(pushHistoryCutoff(now)).toBe('2026-11-13T12:00:00.000Z')
  })
})

describe('pushHistoryRows', () => {
  it('one row per person, carrying what the phone showed and the push\'s own data', () => {
    expect(pushHistoryRows(['a', 'b'], PAYLOAD, LOC)).toEqual([
      { profile_id: 'a', location_id: LOC, category: 'lead', title: 'New lead', body: 'A new enquiry came in.', data: PAYLOAD.data },
      { profile_id: 'b', location_id: LOC, category: 'lead', title: 'New lead', body: 'A new enquiry came in.', data: PAYLOAD.data },
    ])
  })

  it('stores nothing that only shaped the delivery (sound, badge)', () => {
    const [row] = pushHistoryRows(['a'], PAYLOAD, LOC)
    expect(Object.keys(row).sort()).toEqual(['body', 'category', 'data', 'location_id', 'profile_id', 'title'])
  })

  it('takes a Set and writes each person once', () => {
    expect(pushHistoryRows(new Set(['a', 'b']), PAYLOAD).map(r => r.profile_id)).toEqual(['a', 'b'])
    expect(pushHistoryRows(['a', 'a', 'b', 'a'], PAYLOAD).map(r => r.profile_id)).toEqual(['a', 'b'])
  })

  it('drops an id that is not one', () => {
    expect(pushHistoryRows(['a', null, undefined, '', 7], PAYLOAD).map(r => r.profile_id)).toEqual(['a'])
  })

  it('no studio named is null', () => {
    expect(pushHistoryRows(['a'], PAYLOAD)[0].location_id).toBeNull()
    expect(pushHistoryRows(['a'], PAYLOAD, undefined)[0].location_id).toBeNull()
  })

  it.each([
    ['no title', { body: 'b' }],
    ['an empty title', { title: '' }],
    ['a blank title', { title: '  \n ' }],
    ['a title that is not text', { title: { text: 'x' } }],
    ['no payload', null],
  ])('%s: no rows', (_what, payload) => {
    expect(pushHistoryRows(['a', 'b'], payload, LOC)).toEqual([])
  })

  it('nobody reached: no rows', () => {
    expect(pushHistoryRows([], PAYLOAD)).toEqual([])
    expect(pushHistoryRows(null, PAYLOAD)).toEqual([])
  })

  it('a missing or blank body, a missing category and data that is not an object fall to null, null and {}', () => {
    expect(pushHistoryRows(['a'], { title: 'T' })[0]).toMatchObject({ body: null, category: null, data: {} })
    expect(pushHistoryRows(['a'], { title: 'T', body: '  ', category: '', data: ['x'] })[0])
      .toMatchObject({ body: null, category: null, data: {} })
    expect(pushHistoryRows(['a'], { title: 'T', data: 'text' })[0].data).toEqual({})
  })
})

describe('recordPushHistory', () => {
  const dbWith = (insert) => {
    const from = vi.fn(() => ({ insert }))
    return { from }
  }

  it('writes every row in ONE insert into push_notification_log', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const db = dbWith(insert)

    await recordPushHistory(db, new Set(['a', 'b', 'c']), PAYLOAD, { locationId: LOC })

    expect(PUSH_HISTORY_TABLE).toBe('push_notification_log')
    expect(db.from).toHaveBeenCalledTimes(1)
    expect(db.from).toHaveBeenCalledWith('push_notification_log')
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert.mock.calls[0][0]).toEqual(pushHistoryRows(['a', 'b', 'c'], PAYLOAD, LOC))
    expect(logError).not.toHaveBeenCalled()
  })

  it('touches the database for nothing when there is nothing to write', async () => {
    const db = dbWith(vi.fn())
    await recordPushHistory(db, ['a'], { body: 'no title' })
    await recordPushHistory(db, [], PAYLOAD)
    expect(db.from).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it.each([
    ['an { error } answer', () => dbWith(async () => ({ error: { code: '23503', message: 'violates foreign key' } }))],
    ['a rejected insert', () => dbWith(async () => { throw new Error('timeout') })],
    ['an insert that throws at once', () => dbWith(() => { throw new Error('boom') })],
    ['a client that cannot be used', () => ({ from: () => { throw new Error('no client') } })],
    ['a table with no insert', () => ({ from: () => ({}) })],
    ['no client at all', () => null],
  ])('%s: resolves, and logs once without what the push said', async (_what, makeDb) => {
    await expect(recordPushHistory(makeDb(), ['a', 'b'], PAYLOAD, { locationId: LOC })).resolves.toBeUndefined()

    expect(logError).toHaveBeenCalledTimes(1)
    const [module, message, meta] = vi.mocked(logError).mock.calls[0]
    expect(module).toBe('push')
    expect(message).toBe('notification history write failed; the send is unaffected')
    expect(Object.keys(meta).sort()).toEqual(['category', 'err', 'locationId', 'recipients', 'type'])
    expect(meta).toMatchObject({ recipients: 2, type: 'lead_assigned', category: 'lead', locationId: LOC })
    expect(meta.err).toBeTruthy()
  })

  it('a logger that itself throws still does not reach the caller', async () => {
    vi.mocked(logError).mockImplementationOnce(() => { throw new Error('log down') })
    const db = dbWith(async () => ({ error: { message: 'x' } }))
    await expect(recordPushHistory(db, ['a'], PAYLOAD)).resolves.toBeUndefined()
  })
})
