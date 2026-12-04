// REFUNDCANCEL.1 — what a refund form says about the booking, for the Orders
// page (audience 'staff') and the host portal (audience 'host'). Pure and
// client-safe: no server import. The server decides what actually happens
// (src/lib/order-refund.js); this only words it.
//
// Booking states come from src/lib/refund-booking.js; outcomes from the
// refund's answer (data.booking_outcome).

export const CHOICE_REQUIRED_TEXT = 'Choose whether to cancel the booking or keep it.'
export const CANCEL_LABEL = 'Cancel the booking'
export const KEEP_LABEL = 'Keep the booking'

const TEAM = 'this entry is part of a team.'
const teamFix = (audience) => (audience === 'host' ? 'Ask the studio to sort the team.' : 'Sort the team by hand.')

/**
 * What to show beside the amount before the refund is sent.
 * @param {{ bookingState: string|null|undefined, isPartial: boolean, audience?: 'staff'|'host' }} a
 * @returns {{ kind: 'none' } | { kind: 'choice' } | { kind: 'note', text: string }}
 */
export function refundBookingPrompt({ bookingState, isPartial, audience = 'staff' }) {
  if (bookingState === 'team_blocked') return { kind: 'note', text: `The booking will not be cancelled: ${TEAM} ${teamFix(audience)}` }
  if (bookingState !== 'upcoming') return { kind: 'none' }
  return isPartial ? { kind: 'choice' } : { kind: 'note', text: 'This also cancels the booking.' }
}

/** True when the outcome needs a person to act (shown as a warning). */
export function refundOutcomeNeedsAction(bookingOutcome) {
  return bookingOutcome === 'failed' || bookingOutcome === 'team_blocked'
}

/**
 * The line shown once the refund has gone through. null = nothing to say
 * about a booking (not a booking, a past event, a price difference).
 * @param {{ booking_outcome?: string|null, choice_from_earlier?: boolean }} data
 * @param {'staff'|'host'} [audience]
 * @returns {string|null}
 */
export function refundOutcomeText(data, audience = 'staff') {
  if (data?.already_confirmed) {
    // A retry of a refund whose answer was lost, after the provider confirmed it.
    const base = 'This refund had already gone through. Nothing more was refunded.'
    switch (data.booking_outcome) {
      case 'cancelled':
      case 'already_cancelled': return `${base} The booking is cancelled.`
      case 'kept': return `${base} The booking was kept.`
      case 'failed': return `${base} The booking could not be cancelled: ${audience === 'host' ? 'ask the studio to cancel it.' : 'cancel it by hand.'}`
      case 'team_blocked': return `${base} The booking was not cancelled: ${TEAM} ${teamFix(audience)}`
      default: return base
    }
  }
  let text
  switch (data?.booking_outcome) {
    case 'cancelled':
    case 'already_cancelled': text = 'Refunded and booking cancelled.'; break
    case 'kept': text = 'Refunded. Booking kept.'; break
    case 'failed':
      text = audience === 'host'
        ? 'Refunded, but the booking could not be cancelled: ask the studio to cancel it.'
        : 'Refunded, but the booking could not be cancelled: cancel it by hand.'
      break
    case 'team_blocked': text = `Refunded. The booking was not cancelled: ${TEAM} ${teamFix(audience)}`; break
    default: return null
  }
  return data.choice_from_earlier ? `${text} This refund was started earlier; its first choice was used.` : text
}

/**
 * A full-amount click resumes a smaller refund that was still in progress
 * (the database allows one open refund per order), so less can go back than
 * was asked. '' when the amounts agree or the answer carries none.
 * @param {number} askedCents
 * @param {{ refunded_amount_cents?: number|null }} data
 * @param {(cents: number) => string} money
 */
export function refundAmountNote(askedCents, data, money) {
  const got = Number(data?.refunded_amount_cents)
  if (!Number.isFinite(got) || got <= 0 || got === Number(askedCents)) return ''
  return ` ${money(got)} was refunded, not ${money(askedCents)}: an earlier refund of that amount was still in progress. Refund the rest separately.`
}
