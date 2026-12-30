import { describe, it, expect } from 'vitest'
import { rowsForQueue, rowDecor, defaultQueue } from './inbox-list'

const H = 3600_000
const NOW = Date.parse('2026-11-25T12:00:00Z')
const ago = (ms) => new Date(NOW - ms).toISOString()
const CFG = { quietHours: 48, nudgeEnabled: false }

const inbound = (id, waitedH, extra = {}) => ({
  id, channel: 'whatsapp', last_message_direction: 'inbound', window_expires_at: new Date(NOW + (24 - waitedH) * H).toISOString(),
  last_message_at: ago(waitedH * H), customer_waiting_since: ago(waitedH * H), ...extra,
})
const ids = ({ current, older }) => [current.map(c => c.id), older.map(c => c.id)]

describe('rowsForQueue', () => {
  it('Needs reply: the newest first, then the ones past 24 hours', () => {
    const list = [inbound('oldest', 90), inbound('mid', 5), inbound('new', 1), inbound('late', 30), { ...inbound('ig', 40), channel: 'instagram' }]
    expect(ids(rowsForQueue(list, 'needs_reply', NOW, CFG))).toEqual([['new', 'mid'], ['late', 'ig', 'oldest']])
  })
  it('the other tabs: newest message first, nothing set apart', () => {
    const waiting = (id, h) => ({ id, channel: 'whatsapp', last_message_direction: 'outbound', last_message_at: ago(h * H), staff_waiting_since: ago(h * H) })
    expect(ids(rowsForQueue([waiting('old', 20), waiting('new', 2), waiting('mid', 10)], 'waiting', NOW, CFG))).toEqual([['new', 'mid', 'old'], []])
    expect(ids(rowsForQueue([inbound('a', 90), inbound('b', 2)], 'all', NOW, CFG))).toEqual([['b', 'a'], []])
  })
})

describe('rowDecor', () => {
  it('time, last message and one label', () => {
    expect(rowDecor(inbound('a', 2, { last_message_preview: 'Hello' }), NOW, CFG, 'Europe/Dublin'))
      .toEqual({ time: '10:00', preview: 'Hello', label: { text: '22h left to reply', tone: 'apricot' } })
  })
  it('a snoozed row keeps its last message', () => {
    const conv = inbound('b', 1, { last_message_preview: 'Hello', snoozed_until: new Date(NOW + 24 * H).toISOString() })
    expect(rowDecor(conv, NOW, CFG, 'Europe/Dublin')).toMatchObject({ preview: 'Hello', label: { text: 'Snoozed until Thu 12:00' } })
  })
})

describe('defaultQueue', () => {
  it('opens on Needs reply, like the web', () => expect(defaultQueue).toBe('needs_reply'))
})
