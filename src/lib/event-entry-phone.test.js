// EVENTFORM.1 — the phone on an event signup: required or not by the event's
// own setting (race_events.phone_required, mig 920); a number that is given
// is held to the same rule either way.
import { describe, it, expect } from 'vitest'
import { eventPhoneRequired, judgeEntryPhone, ENTRY_PHONE_COPY } from './event-entry-phone'

describe('eventPhoneRequired', () => {
  it('only an explicit false makes the phone optional', () => {
    expect(eventPhoneRequired({ phone_required: false })).toBe(false)
    expect(eventPhoneRequired({ phone_required: true })).toBe(true)
    // A row read without the column behaves as every event did before it.
    expect(eventPhoneRequired({})).toBe(true)
    expect(eventPhoneRequired(null)).toBe(true)
  })
})

describe('judgeEntryPhone', () => {
  it('a required phone that is missing or blank is refused', () => {
    for (const raw of [undefined, null, '', '   ']) {
      expect(judgeEntryPhone(raw, { required: true })).toEqual({ ok: false, error: ENTRY_PHONE_COPY.required })
    }
  })
  it('an optional phone that is missing or blank is null', () => {
    for (const raw of [undefined, null, '', '   ']) {
      expect(judgeEntryPhone(raw, { required: false })).toEqual({ ok: true, phone: null })
    }
  })
  it('a phone that is given is trimmed and needs seven digits, required or not', () => {
    for (const required of [true, false]) {
      expect(judgeEntryPhone('  087 000 0000 ', { required })).toEqual({ ok: true, phone: '087 000 0000' })
      expect(judgeEntryPhone('12345', { required })).toEqual({ ok: false, error: ENTRY_PHONE_COPY.invalid })
      expect(judgeEntryPhone('call me', { required })).toEqual({ ok: false, error: ENTRY_PHONE_COPY.invalid })
    }
  })
})
