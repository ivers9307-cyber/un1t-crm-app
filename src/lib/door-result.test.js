// DOORMODE.1 — every answer the door can give, in words and a tone.
import { describe, it, expect } from 'vitest'
import { doorResult, PAY_LABEL, PAY_TONE } from './door-result.js'

const ok = (data) => ({ status: 200, json: { success: true, data } })

describe('doorResult', () => {
  it('checked in', () => {
    expect(doorResult(ok({ checked_in: true, name: 'Zoe Example' }))).toMatchObject({ kind: 'checked_in', tone: 'ok', title: 'Zoe Example checked in' })
  })
  it('already checked in, with when', () => {
    expect(doorResult({ ...ok({ already_checked_in: true, name: 'Zoe Example' }), at: 'Sat 14:32' })).toEqual({ kind: 'already', tone: 'warn', title: 'Already checked in', detail: 'Zoe Example · at Sat 14:32' })
    expect(doorResult(ok({ already_checked_in: true })).detail).toBeNull()
  })
  it('not paid, and cancelled', () => {
    expect(doorResult({ status: 409, json: { success: false, code: 'not_checkable', status: 'pending_payment' } })).toMatchObject({ kind: 'not_paid', tone: 'bad', title: 'Not paid' })
    expect(doorResult({ status: 409, json: { success: false, code: 'not_checkable', status: 'cancelled' }, name: 'Bo Second' })).toMatchObject({ kind: 'cancelled', tone: 'bad', title: 'Cancelled', detail: 'Bo Second: this entry was cancelled.' })
    expect(doorResult({ status: 409, json: { success: false, code: 'not_checkable', status: 'placed', error: 'This entry cannot be checked in.' } })).toMatchObject({ kind: 'refused', tone: 'bad' })
  })
  it('not a ticket for this event, and not found', () => {
    expect(doorResult({ status: 404, json: { success: false, code: 'not_a_ticket' } })).toMatchObject({ kind: 'not_a_ticket', tone: 'bad', title: 'Not a ticket for this event' })
    expect(doorResult({ status: 404, json: { success: false, error: 'Not found' } })).toMatchObject({ kind: 'not_found', tone: 'bad', title: 'Not found' })
  })
  it('a view-as refusal', () => {
    expect(doorResult({ status: 403, json: { success: false, code: 'view_as', error: 'Check-in is not available while viewing as a host.' } })).toMatchObject({ kind: 'view_as', tone: 'bad', title: 'Not checked in' })
  })
  it('a failure is never a success', () => {
    expect(doorResult({ network: true })).toMatchObject({ kind: 'failed', tone: 'bad', title: 'Could not check in' })
    expect(doorResult({ status: 500, json: {} })).toMatchObject({ kind: 'failed', tone: 'bad' })
    expect(doorResult({ status: 200, json: { success: false } })).toMatchObject({ kind: 'failed', tone: 'bad' })
    expect(doorResult({ status: 401, json: {} }).detail).toMatch(/signed out/)
    expect(doorResult({})).toMatchObject({ kind: 'failed' })
  })
  it('tells a server that could not take it from no connection', () => {
    expect(doorResult({ queued: true }).detail).toMatch(/^No connection/)
    expect(doorResult({ queued: true, server: true, name: 'Zoe Example' }).detail).toBe('Zoe Example. The server could not take it just now: it will be sent again.')
    expect(doorResult({ server: true })).toMatchObject({ kind: 'failed', tone: 'bad', detail: 'The server could not take it just now. Try again.' })
    expect(doorResult({ network: true }).detail).toBe('No connection. Try again.')
  })
  it('kept for later is said as such, not as sent', () => {
    expect(doorResult({ queued: true, name: 'Zoe Example' })).toMatchObject({ kind: 'queued', tone: 'warn', title: 'Checked in — waiting to send' })
  })
})

describe('payment labels', () => {
  it('has words and a tone for every status the roster hands out', () => {
    for (const s of ['paid', 'free', 'added', 'refunded', 'none', 'pending', 'cancelled']) {
      expect(PAY_LABEL[s]).toBeTruthy()
      expect(PAY_TONE[s]).toBeTruthy()
    }
    expect(PAY_LABEL.added).toBe('Added by host')
  })
})
