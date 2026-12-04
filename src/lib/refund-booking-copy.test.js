// REFUNDCANCEL.1 — what the refund form says about the booking, in one place
// for the Orders page and the host portal.
import { describe, it, expect } from 'vitest'
import { refundBookingPrompt, refundOutcomeText, refundAmountNote, CHOICE_REQUIRED_TEXT } from './refund-booking-copy.js'

describe('refundBookingPrompt', () => {
  it('a full refund of an upcoming entry says it cancels', () => {
    expect(refundBookingPrompt({ bookingState: 'upcoming', isPartial: false })).toEqual({ kind: 'note', text: 'This also cancels the booking.' })
  })
  it('a partial refund of an upcoming entry asks', () => {
    expect(refundBookingPrompt({ bookingState: 'upcoming', isPartial: true })).toEqual({ kind: 'choice' })
  })
  it('a team entry is never cancelled, and says who sorts it (staff vs host)', () => {
    expect(refundBookingPrompt({ bookingState: 'team_blocked', isPartial: false })).toEqual({ kind: 'note', text: 'The booking will not be cancelled: this entry is part of a team. Sort the team by hand.' })
    expect(refundBookingPrompt({ bookingState: 'team_blocked', isPartial: true, audience: 'host' })).toEqual({ kind: 'note', text: 'The booking will not be cancelled: this entry is part of a team. Ask the studio to sort the team.' })
  })
  it.each([['past'], ['gap'], [null], [undefined]])('state %s says nothing', (bookingState) => {
    expect(refundBookingPrompt({ bookingState, isPartial: true })).toEqual({ kind: 'none' })
    expect(refundBookingPrompt({ bookingState, isPartial: false })).toEqual({ kind: 'none' })
  })
  it('the missing-choice message', () => {
    expect(CHOICE_REQUIRED_TEXT).toBe('Choose whether to cancel the booking or keep it.')
  })
})

describe('refundOutcomeText', () => {
  it.each([
    ['cancelled', 'Refunded and booking cancelled.'],
    ['already_cancelled', 'Refunded and booking cancelled.'],
    ['kept', 'Refunded. Booking kept.'],
    ['failed', 'Refunded, but the booking could not be cancelled: cancel it by hand.'],
    ['team_blocked', 'Refunded. The booking was not cancelled: this entry is part of a team. Sort the team by hand.'],
  ])('%s', (booking_outcome, text) => {
    expect(refundOutcomeText({ booking_outcome })).toBe(text)
  })
  it('a host is told to ask the studio', () => {
    expect(refundOutcomeText({ booking_outcome: 'failed' }, 'host')).toBe('Refunded, but the booking could not be cancelled: ask the studio to cancel it.')
    expect(refundOutcomeText({ booking_outcome: 'team_blocked' }, 'host')).toBe('Refunded. The booking was not cancelled: this entry is part of a team. Ask the studio to sort the team.')
  })
  it.each([['not_upcoming'], ['not_applicable'], [null], [undefined]])('%s has nothing to say', (booking_outcome) => {
    expect(refundOutcomeText({ booking_outcome })).toBeNull()
  })
  it('says when an earlier choice was used', () => {
    expect(refundOutcomeText({ booking_outcome: 'kept', choice_from_earlier: true })).toBe('Refunded. Booking kept. This refund was started earlier; its first choice was used.')
  })
  it('a retry of a refund that had already gone through says nothing more was refunded', () => {
    expect(refundOutcomeText({ already_confirmed: true, booking_outcome: 'cancelled' })).toBe('This refund had already gone through. Nothing more was refunded. The booking is cancelled.')
    expect(refundOutcomeText({ already_confirmed: true, booking_outcome: 'kept' })).toBe('This refund had already gone through. Nothing more was refunded. The booking was kept.')
    expect(refundOutcomeText({ already_confirmed: true, booking_outcome: null })).toBe('This refund had already gone through. Nothing more was refunded.')
    expect(refundOutcomeText({ already_confirmed: true, booking_outcome: 'failed' })).toBe('This refund had already gone through. Nothing more was refunded. The booking could not be cancelled: cancel it by hand.')
  })
})

// A full-amount click can resume a smaller refund that was still in progress:
// the screen must say what was actually refunded.
describe('refundAmountNote', () => {
  const money = (c) => `€${(c / 100).toFixed(2)}`
  it('says nothing when what was refunded is what was asked', () => {
    expect(refundAmountNote(5000, { refunded_amount_cents: 5000 }, money)).toBe('')
    expect(refundAmountNote(5000, {}, money)).toBe('')
  })
  it('says how much went back when it is not what was asked', () => {
    expect(refundAmountNote(5000, { refunded_amount_cents: 2000 }, money)).toBe(' €20.00 was refunded, not €50.00: an earlier refund of that amount was still in progress. Refund the rest separately.')
  })
})
