// DOORMODE.1 — reading what the door's camera saw. Untrusted text in, a token
// (or nothing) out; nothing here trusts or fetches it.
import { describe, it, expect } from 'vitest'
import { parseDoorCode, peekDoorCode, DOOR_CODE_MAX } from './door-code.js'
import { signCheckinToken } from './event-checkin-tokens.js'

const ids = { eventId: 'e1', registrationId: 'r1', memberId: 'm1' }
const token = signCheckinToken(ids, 'secret')

describe('parseDoorCode', () => {
  it('reads the token from a ticket link, and takes a bare token', () => {
    expect(parseDoorCode(`https://crm.example.test/events/e1/checkin/scan?t=${token}`)).toEqual({ token, eventId: 'e1' })
    expect(parseDoorCode(`  ${token}\n`)).toEqual({ token, eventId: null })
  })

  it('answers null for anything that is not a ticket', () => {
    for (const text of ['', '   ', 'hello', 'https://example.test/menu', 'https://example.test/events/e1/checkin/scan', `https://example.test/events/e1/checkin?t=${token}`, `javascript:alert(1)//events/e1/checkin/scan?t=${token}`, 'https://example.test/events/e1/checkin/scan?t=<script>', null, 42, {}]) {
      expect(parseDoorCode(text)).toBeNull()
    }
    expect(parseDoorCode('a'.repeat(DOOR_CODE_MAX + 1))).toBeNull()
  })
})

describe('peekDoorCode', () => {
  it('says what a token names without verifying it, and null for junk', () => {
    expect(peekDoorCode(token)).toEqual(ids)
    expect(peekDoorCode('not-a-token')).toBeNull()
    expect(peekDoorCode('e30.sig')).toBeNull()
    expect(peekDoorCode('@@@.sig')).toBeNull()
  })
})
