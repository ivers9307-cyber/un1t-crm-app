// MIABURST.1: may a written reply be held back for a newer message?
import { describe, it, expect } from 'vitest'
import { REDOABLE_TOOLS, mayDropDraft } from './draft-drop'
import { ACTION_TOOLS, UNSTAMPED_TOOLS } from './action-status'

const NOW = Date.parse('2026-06-13T09:00:00Z')
const ok = { seenIso: '2026-06-13T08:59:50Z', toolNames: [], deadlineMs: NOW + 120_000, nowMs: NOW, minLeftMs: 45_000 }

describe('mayDropDraft', () => {
  it('a pass that called no tool, with time left, may be redone', () => {
    expect(mayDropDraft(ok)).toBe(true)
  })

  it('a pass that only read may be redone', () => {
    expect(mayDropDraft({ ...ok, toolNames: ['list_upcoming_classes', 'get_my_membership', 'list_my_upcoming_bookings'] })).toBe(true)
  })

  it.each([
    'book_class', 'cancel_class_booking', 'move_class_booking', 'book_event', 'request_pause', 'request_refund',
    'send_purchase_link', 'send_card_set', 'send_booking_flow', 'verify_identity', 'save_lead_details', 'choose_studio',
    'check_my_purchase', 'a_tool_added_later',
  ])('a pass that called %s is never redone: its reply is sent', (name) => {
    expect(mayDropDraft({ ...ok, toolNames: ['list_upcoming_classes', name] })).toBe(false)
  })

  it('a turn drops one draft at most', () => {
    expect(mayDropDraft({ ...ok, keepDraft: true })).toBe(false)
  })

  it('with no customer message to compare against there is nothing to look for', () => {
    expect(mayDropDraft({ ...ok, seenIso: null })).toBe(false)
    expect(mayDropDraft({ ...ok, seenIso: '' })).toBe(false)
  })

  it('too little of the turn left: the reply in hand is sent', () => {
    expect(mayDropDraft({ ...ok, deadlineMs: NOW + 45_000 })).toBe(true)
    expect(mayDropDraft({ ...ok, deadlineMs: NOW + 44_999 })).toBe(false)
    expect(mayDropDraft({ ...ok, deadlineMs: NOW - 1 })).toBe(false)
    expect(mayDropDraft({ ...ok, deadlineMs: NaN })).toBe(false)
  })

  it('a caller with no deadline is not held to one', () => {
    expect(mayDropDraft({ ...ok, deadlineMs: null })).toBe(true)
    expect(mayDropDraft({ ...ok, deadlineMs: undefined })).toBe(true)
  })

  it('a tool list that is not a list is "do not drop"', () => {
    expect(mayDropDraft({ ...ok, toolNames: null })).toBe(false)
    expect(mayDropDraft({ ...ok, toolNames: 'list_upcoming_classes' })).toBe(false)
    expect(mayDropDraft({ ...ok, toolNames: [undefined] })).toBe(false)
  })

  it('no arguments is "do not drop"', () => {
    expect(mayDropDraft()).toBe(false)
  })
})

describe('REDOABLE_TOOLS', () => {
  it('holds only tools that are not actions and are known to the outcome lists', () => {
    expect(REDOABLE_TOOLS.size).toBe(12)
    for (const name of REDOABLE_TOOLS) {
      expect({ name, action: Object.hasOwn(ACTION_TOOLS, name) }).toEqual({ name, action: false })
      expect({ name, known: UNSTAMPED_TOOLS.has(name) }).toEqual({ name, known: true })
    }
  })

  it('every name is a list or a get: nothing that sends, saves, checks out or chooses', () => {
    for (const name of REDOABLE_TOOLS) expect(name).toMatch(/^(list_|get_my_)/)
  })

  it('check_my_purchase is not in it: it can settle a paid booking', () => {
    expect(REDOABLE_TOOLS.has('check_my_purchase')).toBe(false)
  })
})
