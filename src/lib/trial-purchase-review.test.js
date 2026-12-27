// TRIALHAND.1 — the words for a paid trial that could not be put on the
// account. Glofox lets a person buy the trial plan once: that refusal is
// recognised here, in one place, for the card, the staff alert and the check
// before payment.
import { describe, it, expect } from 'vitest'
import { splitReviewError, isBoughtOnceRefusal, reviewAdvice, BOUGHT_ONCE_WHY, BOUGHT_ONCE_ADVICE } from './trial-purchase-review'

describe('TRIALHAND.1 — the once-per-person refusal', () => {
  it("is recognised in Glofox's own spelling, in the corrected one, and whatever the case", () => {
    expect(isBoughtOnceRefusal('grant_refused: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE')).toBe(true)
    expect(isBoughtOnceRefusal('grant_refused: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASED_ONCE')).toBe(true)
    expect(isBoughtOnceRefusal('grant_refused: this_membership_can_only_be_purchases_once')).toBe(true)
  })

  it('another refusal, another stop that quotes the same words, or no error at all is not it', () => {
    expect(isBoughtOnceRefusal('grant_refused: NO_CREDITS')).toBe(false)
    expect(isBoughtOnceRefusal('grant_refused')).toBe(false)
    // Glofox gave no clear answer: the plan may be on the account, so nothing is concluded.
    expect(isBoughtOnceRefusal('grant_unverified: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE')).toBe(false)
    expect(isBoughtOnceRefusal('')).toBe(false)
    expect(isBoughtOnceRefusal(null)).toBe(false)
    expect(isBoughtOnceRefusal(undefined)).toBe(false)
  })

  it('reads a purchase row too: the code may sit on the grant marker while the error is a sentence', () => {
    // As the live rows hold it: the text in last_error and again on grant.error.
    expect(isBoughtOnceRefusal({ last_error: 'grant_refused: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE', grant: { ok: false, error: 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE' } })).toBe(true)
    // Glofox sending a sentence and a code: the sentence is what last_error keeps.
    expect(isBoughtOnceRefusal({ last_error: 'grant_refused: Sorry, not allowed', grant: { ok: false, glofox_message_code: 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE' } })).toBe(true)
    expect(isBoughtOnceRefusal({ last_error: 'grant_refused: This membership can only be purchased once.', grant: null })).toBe(true)
    // A row closed by hand keeps no last_error: nothing is concluded from the marker alone.
    expect(isBoughtOnceRefusal({ last_error: null, grant: { ok: true, error: 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE' } })).toBe(false)
    expect(isBoughtOnceRefusal({ last_error: 'grant_refused: NO_CREDITS', grant: { ok: false, error: 'NO_CREDITS' } })).toBe(false)
    expect(isBoughtOnceRefusal({})).toBe(false)
  })

  it('has advice for that refusal and for no other', () => {
    expect(reviewAdvice('grant_refused: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE')).toBe(BOUGHT_ONCE_ADVICE)
    expect(reviewAdvice('grant_refused: NO_CREDITS')).toBeNull()
    expect(reviewAdvice(null)).toBeNull()
  })

  it('says in plain words why, what will not work and the two ways out', () => {
    expect(BOUGHT_ONCE_WHY).toMatch(/once per person/)
    expect(BOUGHT_ONCE_WHY).not.toMatch(/PURCHASES_ONCE/)
    expect(BOUGHT_ONCE_ADVICE).toMatch(/free trial/)
    expect(BOUGHT_ONCE_ADVICE).toMatch(/refused again/)
    expect(BOUGHT_ONCE_ADVICE).toMatch(/mark it granted/)
    expect(BOUGHT_ONCE_ADVICE).toMatch(/mark it refunded/)
  })
})

describe('splitReviewError', () => {
  it("splits 'reason: detail', and a bare reason has no detail", () => {
    expect(splitReviewError('grant_refused: NO_CREDITS')).toEqual({ reason: 'grant_refused', detail: 'NO_CREDITS' })
    expect(splitReviewError('contact_missing')).toEqual({ reason: 'contact_missing', detail: '' })
    expect(splitReviewError(null)).toEqual({ reason: '', detail: '' })
  })
})
