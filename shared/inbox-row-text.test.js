import { describe, it, expect } from 'vitest'
import {
  chatDayLabel, chatItems, closedChatText, dayTime, durationLabel, handledLine, rowLabel, rowPreview, rowTimeLabel, snoozeUntilLabel,
} from './inbox-row-text'

const H = 3600_000
const NOW = Date.parse('2026-11-25T12:00:00Z') // a Wednesday
const ago = (ms) => new Date(NOW - ms).toISOString()
const ahead = (ms) => new Date(NOW + ms).toISOString()
const CFG = { quietHours: 48, nudgeEnabled: false }
const wa = { _ch: 'wa', last_message_at: ago(H) }
const phoneIg = { channel: 'instagram', last_message_at: ago(H) }

describe('durationLabel', () => {
  it.each([
    [30_000, '<1m'], [45 * 60_000, '45m'], [2 * H + 10 * 60_000, '2h 10m'], [3 * H, '3h'],
    [24 * H, '1 day'], [50 * H, '2 days'],
  ])('%i ms reads %s', (ms, label) => expect(durationLabel(ms)).toBe(label))
})

describe('rowLabel', () => {
  const label = (conv, zone = 'Europe/Dublin') => rowLabel({ conv: { ...wa, ...conv }, nowMs: NOW, cfg: CFG, zone })
  const theirs = { last_message_direction: 'inbound', window_expires_at: ahead(22 * H + 60_000) }
  const ours = { last_message_direction: 'outbound' }

  it('the time left to reply; nothing once it has run out, or for Instagram', () => {
    expect(label(theirs)).toEqual({ text: '22h left to reply', tone: 'apricot' })
    expect(label({ ...theirs, window_expires_at: ahead(20 * 60_000) }).text).toBe('20m left to reply')
    expect(label({ ...theirs, window_expires_at: ago(H) })).toBeNull()
    expect(rowLabel({ conv: { ...phoneIg, ...theirs }, nowMs: NOW, cfg: CFG })).toBeNull()
  })
  it('a request, then a hand-over, beat the time left', () => {
    expect(label({ ...theirs, handoff_requested_at: ago(H) })).toEqual({ text: 'Mia needs help', tone: 'rose' })
    expect(label({ ...theirs, handoff_requested_at: ago(H), pending_approval: true })).toEqual({ text: 'Request to approve', tone: 'plum' })
  })
  it('snoozed, with and without a note, in the studio zone', () => {
    const snoozed = { snoozed_until: '2026-11-27T09:00:00Z' } // Friday
    expect(label(snoozed).text).toBe('Snoozed until Fri 09:00')
    expect(label({ ...snoozed, snooze_note: ' ring back ' }).text).toBe('Snoozed until Fri 09:00 · ring back')
    expect(label(snoozed, 'America/New_York').text).toBe('Snoozed until Fri 04:00')
  })
  it('why a quiet chat came back', () => {
    const quiet = { ...ours, staff_waiting_since: ago(5 * 24 * H) }
    expect(label(quiet)).toEqual({ text: 'Quiet 5 days', tone: 'neutral' })
    expect(label({ ...quiet, staff_nudged_at: ago(50 * H), staff_nudge_outcome: 'sent' }).text).toBe('No reply after nudge')
    expect(label({ ...ours, snoozed_until: ago(H), snooze_note: 'quote' })).toEqual({ text: 'Snooze ended · quote', tone: 'apricot' })
  })
  it('Mia nudged, while we wait; nothing on an ordinary or finished chat', () => {
    const nudged = { ...ours, staff_waiting_since: ago(5 * H), staff_nudged_at: '2026-11-24T10:02:00Z', staff_nudge_outcome: 'sent' }
    expect(label(nudged).text).toBe('Mia nudged Tue 10:02')
    expect(label(ours)).toBeNull()
    expect(label({ ...theirs, resolved_at: ago(H) })).toBeNull()
  })
  it('dayTime falls back to Dublin for a bad zone', () => {
    expect(dayTime(Date.parse('2026-11-27T09:00:00Z'), 'nope')).toBe('Fri 09:00')
  })
})

describe('rowTimeLabel and chatDayLabel, on the studio clock', () => {
  it.each([
    ['2026-11-25T09:05:00Z', '09:05', 'Today'],
    ['2026-11-24T23:30:00Z', 'Yesterday', 'Yesterday'],
    ['2026-11-20T10:00:00Z', '20 Nov', 'Fri 20 Nov'],
    ['2025-12-26T10:00:00Z', '26 Dec 2025', 'Fri 26 Dec 2025'],
  ])('%s', (iso, row, day) => {
    expect(rowTimeLabel(iso, NOW, 'Europe/Dublin')).toBe(row)
    expect(chatDayLabel(iso, NOW, 'Europe/Dublin').replace(',', '')).toBe(day)
  })
  it('empty for no time', () => expect(rowTimeLabel(null, NOW, 'Europe/Dublin')).toBe(''))
})

describe('rowPreview', () => {
  it('names us, never the customer', () => {
    expect(rowPreview({ last_message_direction: 'inbound', last_message_preview: 'Hi', last_sender: 'Mia' })).toBe('Hi')
    expect(rowPreview({ last_message_direction: 'outbound', last_message_preview: 'Hi', last_sender: 'Mia' })).toBe('Mia: Hi')
    expect(rowPreview({ last_message_direction: 'outbound', last_message_preview: 'Hi' })).toBe('Hi')
    expect(rowPreview({})).toBe('No text')
  })
})

describe('chatItems', () => {
  const m = (id, at, extra) => ({ key: id, kind: 'message', ts: at, message: { id, sent_at: at, direction: 'outbound', ...extra } })
  it('a day line on each new day; a name on the first of a run', () => {
    const out = chatItems([
      m('1', '2026-11-24T10:00:00Z', { direction: 'inbound' }),
      m('2', '2026-11-24T10:01:00Z', { source: 'agent' }),
      m('3', '2026-11-24T10:02:00Z', { source: 'agent' }),
      { key: 'a', kind: 'approval', ts: '2026-11-24T10:03:00Z', request: {} },
      m('4', '2026-11-25T09:00:00Z', { source: 'agent' }),
      m('5', '2026-11-25T09:01:00Z', { sender_name: 'You' }),
      m('6', '2026-11-25T09:02:00Z', { sender_name: 'Sam' }),
      m('7', '2026-11-25T09:03:00Z', {}),
    ], { nowMs: NOW, zone: 'Europe/Dublin' })
    expect(out.map(i => i.day)).toEqual(['Yesterday', null, null, null, 'Today', null, null, null])
    expect(out.map(i => i.sender?.name ?? null)).toEqual([null, 'Mia', null, null, 'Mia', 'You', 'Sam', 'Studio'])
    expect(out.map(i => i.by)).toEqual([null, 'mia', 'mia', null, 'mia', 'you', 'colleague', 'studio'])
  })
})

describe('snoozeUntilLabel', () => {
  it('weekday, day, month and time in the studio zone', () => {
    expect(snoozeUntilLabel('2026-11-27T09:00:00Z', 'Europe/Dublin')).toBe('Fri 27 Nov, 09:00')
    expect(snoozeUntilLabel('2026-11-27T09:00:00Z', 'America/New_York')).toBe('Fri 27 Nov, 04:00')
  })
})

describe('the open chat', () => {
  it('says who has it', () => {
    expect(handledLine({ ...wa, staff_owned_since: ago(H), handled_by_name: 'Sam' })).toBe('Sam is handling this')
    expect(handledLine({ ...wa, staff_owned_since: ago(H) })).toBe('A coach is handling this')
    expect(handledLine({ ...wa, handoff_requested_at: ago(H) })).toBe('Not assigned')
    expect(handledLine({ ...wa, agent_paused_at: ago(H) })).toBe('Mia is paused')
    expect(handledLine({ ...wa })).toBe('Mia is handling this')
    expect(handledLine({ ...wa, resolved_at: ago(H) })).toBe('Done')
  })
  it('says when the customer last wrote, from their newest message', () => {
    const messages = [
      { direction: 'inbound', sent_at: ago(20 * 24 * H) }, { direction: 'inbound', sent_at: ago(7 * 24 * H) },
      { direction: 'outbound', sent_at: ago(H) },
    ]
    expect(closedChatText({ firstName: 'Leo', messages, nowMs: NOW })).toBe('Leo last wrote 7 days ago. When they reply, you can type freely again.')
    expect(closedChatText({ firstName: 'Leo', messages: [], nowMs: NOW })).toBe('When they reply, you can type freely again.')
  })
})
